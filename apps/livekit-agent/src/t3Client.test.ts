import {
  CommandId,
  ORCHESTRATION_V2_WS_METHODS,
  OrchestrationV2DispatchCommandError,
  ProviderInstanceId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import { describe, expect, it, vi } from "vite-plus/test";
import {
  assertAuthorizedThreadId,
  assertLoopbackT3BaseUrl,
  parseAuthorizedThreadIds,
  resolveSpeechProviderConfig,
} from "./config.ts";
import {
  clearRegisteredSecretsForTests,
  DiagnosticTrace,
  redactDiagnosticValue,
  redactSecretText,
  registerRedactedSecret,
} from "./diagnostics.ts";
import { FixtureT3ThreadClient, NativeT3ThreadClient, T3UnauthorizedError } from "./t3Client.ts";
import { isSteerRejected, T3SteerRejectedError } from "./t3ThreadClientTypes.ts";

describe("T3 native adapter security & allowlist", () => {
  it("allows only loopback T3 URLs and rejects remote/wildcard endpoints", () => {
    expect(assertLoopbackT3BaseUrl("http://127.0.0.1:13773")).toBe("http://127.0.0.1:13773");
    expect(assertLoopbackT3BaseUrl("http://localhost:13773/foo")).toBe("http://localhost:13773");
    expect(assertLoopbackT3BaseUrl("http://[::1]:13773")).toBe("http://[::1]:13773");

    expect(() => assertLoopbackT3BaseUrl("http://0.0.0.0:13773")).toThrow(/non-loopback/i);
    expect(() => assertLoopbackT3BaseUrl("https://t3.example.com")).toThrow(/non-loopback/i);
    expect(() => assertLoopbackT3BaseUrl("http://192.168.1.50:13773")).toThrow(/non-loopback/i);
    expect(() => assertLoopbackT3BaseUrl("ws://127.0.0.1:13773")).toThrow(
      /http:\/\/ or https:\/\//i,
    );
  });

  it("enforces fail-closed thread authorization", () => {
    const empty = parseAuthorizedThreadIds(undefined);
    expect(() => assertAuthorizedThreadId("thread-1", empty)).toThrow(/fail-closed/i);

    const allowlist = parseAuthorizedThreadIds("thread-1, thread-2");
    expect(assertAuthorizedThreadId("thread-1", allowlist)).toBe("thread-1");
    expect(() => assertAuthorizedThreadId("thread-999", allowlist)).toThrow(
      /not in the worker's authorized/i,
    );
  });

  it("fails closed when NativeT3ThreadClient targets an unauthorized thread or missing/rejected token", async () => {
    const diagnostics = new DiagnosticTrace({ correlationId: "test-auth" });

    const clientNoAuth = new NativeT3ThreadClient({
      baseUrl: "http://127.0.0.1:13773",
      authToken: "",
      authorizedThreadIds: new Set(["thread-allowed"]),
      diagnostics,
    });

    await expect(clientNoAuth.verifyThreadAccess("thread-other")).rejects.toBeInstanceOf(
      T3UnauthorizedError,
    );
    await expect(clientNoAuth.verifyThreadAccess("thread-allowed")).rejects.toThrow(
      /Missing T3 native bearer auth token/i,
    );

    const client401 = new NativeT3ThreadClient({
      baseUrl: "http://127.0.0.1:13773",
      authToken: "bad-token-123456",
      authorizedThreadIds: new Set(["thread-allowed"]),
      diagnostics,
      fetchImpl: async () => new Response("Unauthorized", { status: 401 }),
    });

    await expect(client401.verifyThreadAccess("thread-allowed")).rejects.toThrow(/401/);
  });

  it("redacts tokens, JWTs, API keys, and query secrets from diagnostics", () => {
    clearRegisteredSecretsForTests();
    const fakeSecret = "super-secret-value-987654321";
    registerRedactedSecret(fakeSecret);

    const raw = `Authorization: Bearer tok_abcdef123456 ws://127.0.0.1:13773/ws?wsTicket=tkt_xyz999 key=sk_live_1234567890abcdef lk=APIABCDEF1234567890 jwt=eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abcdefghijk123456789 raw=${fakeSecret}`;
    const redacted = redactSecretText(raw);

    expect(redacted).not.toContain("tok_abcdef123456");
    expect(redacted).not.toContain("tkt_xyz999");
    expect(redacted).not.toContain("sk_live_1234567890abcdef");
    expect(redacted).not.toContain("APIABCDEF1234567890");
    expect(redacted).not.toContain("eyJhbGciOiJIUzI1NiJ9");
    expect(redacted).not.toContain(fakeSecret);

    const obj = redactDiagnosticValue({
      apiSecret: "should-never-appear",
      nested: { authToken: "also-hidden", safe: "visible-value" },
    }) as Record<string, unknown>;
    expect(obj.apiSecret).toBe("[REDACTED]");
    expect((obj.nested as Record<string, unknown>).authToken).toBe("[REDACTED]");
    expect((obj.nested as Record<string, unknown>).safe).toBe("visible-value");
  });
});

describe("T3 turn streaming & run-specific cancel isolation", () => {
  it("streams incremental deltas using thread model and cancels ONLY its own run", async () => {
    const diagnostics = new DiagnosticTrace({
      correlationId: "corr-cancel-isolation",
      threadId: "thread-alpha",
    });

    const client = new FixtureT3ThreadClient({
      authorizedThreadIds: new Set(["thread-alpha"]),
      threadModelSelection: {
        instanceId: ProviderInstanceId.make("codex-primary"),
        model: "gpt-5.4-thread-owned",
      },
      diagnostics,
      replyBuilder: (text) => ({
        chunks: [
          `Chunk 1 for ${text}. `,
          "Chunk 2 streaming. ",
          "Chunk 3 streaming. ",
          "Chunk 4 final.",
        ],
        chunkDelayMs: 40,
      }),
    });

    // Reject foreign run cancel
    const foreignCancel = await client.cancelOwnedRun({
      threadId: "thread-alpha",
      runId: "run-belonging-to-someone-else",
      reason: "should_not_cancel",
    });
    expect(foreignCancel.cancelled).toBe(false);
    expect(foreignCancel.commandType).toBe("ignored");

    // Start two concurrent runs on the same thread: run A (kept alive) and run B (cancelled by worker)
    let runAId = "";
    let runBId = "";
    const runADeltas: string[] = [];
    const runBDeltas: string[] = [];
    const runBAbort = new AbortController();

    const runAPromise = client.submitTurn({
      threadId: "thread-alpha",
      text: "keep-running",
      onRunCreated: ({ runId }) => {
        runAId = runId;
      },
      onDelta: ({ text }) => {
        runADeltas.push(text);
      },
    });

    const runBPromise = client.submitTurn({
      threadId: "thread-alpha",
      text: "interrupt-me",
      signal: runBAbort.signal,
      onRunCreated: ({ runId }) => {
        runBId = runId;
      },
      onDelta: ({ text }) => {
        runBDeltas.push(text);
        if (runBDeltas.length === 1) {
          runBAbort.abort();
        }
      },
    });

    const [resultA, resultB] = await Promise.all([runAPromise, runBPromise]);

    expect(runAId).not.toBe("");
    expect(runBId).not.toBe("");
    expect(runAId).not.toBe(runBId);

    // Run A completed cleanly with thread's own model and incremental deltas
    expect(resultA.status).toBe("completed");
    expect(resultA.cancelledByWorker).toBe(false);
    expect(resultA.modelSelection.model).toBe("gpt-5.4-thread-owned");
    expect(runADeltas.length).toBe(4);
    expect(client.wasRunCancelled(runAId)).toBe(false);

    // Run B was interrupted after first delta, and ONLY Run B received a cancel command
    expect(resultB.status).toBe("interrupted");
    expect(resultB.cancelledByWorker).toBe(true);
    expect(runBDeltas.length).toBe(1);
    expect(client.wasRunCancelled(runBId)).toBe(true);
    expect(client.cancelCommands).toEqual([
      {
        threadId: "thread-alpha",
        runId: runBId,
        commandType: "run.interrupt",
      },
    ]);

    // Unauthorized thread fails
    await expect(
      client.submitTurn({ threadId: "thread-unauthorized", text: "blocked" }),
    ).rejects.toBeInstanceOf(T3UnauthorizedError);
  });

  it("keeps speech provider selection independent of T3 model selection", () => {
    const defaultSpeech = resolveSpeechProviderConfig({});
    expect(defaultSpeech.provider).toBe("fixture");
    expect(defaultSpeech.allowMeteredSpeech).toBe(false);

    const elevenLabsBlocked = resolveSpeechProviderConfig({
      T3_SPEECH_PROVIDER: "elevenlabs",
    });
    expect(elevenLabsBlocked.provider).toBe("elevenlabs");
    expect(elevenLabsBlocked.allowMeteredSpeech).toBe(false);
  });
});

describe("NativeT3ThreadClient steering", () => {
  type DispatchedMessage = {
    readonly messageId: string;
    readonly commandId: string;
    readonly deliveryIntent?: string;
    readonly dispatchMode: unknown;
  };

  /** Stands in for the RPC connection: the test plays the server's thread events by hand. */
  function connect(dispatch: () => Effect.Effect<unknown, Error> = () => Effect.void) {
    let emit!: (item: unknown) => void;
    let fail!: (cause: Error) => void;
    const items = new ReadableStream<unknown>({
      start: (controller) => {
        emit = (item) => controller.enqueue(item);
        // Erroring a stream discards what it still holds, so "synchronized" never arrives.
        fail = (cause) => controller.error(cause);
      },
    });
    const dispatched: DispatchedMessage[] = [];
    const firstDispatch = Promise.withResolvers<DispatchedMessage>();
    const client = new NativeT3ThreadClient({
      baseUrl: "http://127.0.0.1:13773",
      authToken: "unused",
      authorizedThreadIds: new Set(["thread-1"]),
    });
    Object.assign(client, {
      connection: {
        scope: Scope.makeUnsafe(),
        client: {
          [ORCHESTRATION_V2_WS_METHODS.subscribeThread]: () =>
            Stream.fromAsyncIterable(items, (cause) => cause),
          [ORCHESTRATION_V2_WS_METHODS.dispatchCommand]: (command: DispatchedMessage) =>
            Effect.suspend(() => {
              dispatched.push(command);
              firstDispatch.resolve(command);
              return dispatch();
            }),
        },
      },
    });
    emit({ kind: "synchronized" });
    const event = (type: string, payload: object) =>
      emit({ kind: "event", event: { type, payload } });
    return { client, dispatched, firstDispatch: firstDispatch.promise, event, fail };
  }

  const run = (id: string, status: string, userMessageId: string) => ({
    id,
    status,
    userMessageId,
    providerInstanceId: "codex",
    modelSelection: { instanceId: "codex", model: "selected" },
  });

  it("targets the exact run and reports the correction steered once its message joins that run", async () => {
    using timers = new DisposableStack();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    timers.defer(() => vi.useRealTimers());
    const { client, dispatched, firstDispatch, event } = connect();
    const steered = Promise.withResolvers<void>();
    const created: string[] = [];
    const turn = client.submitTurn({
      threadId: "thread-1",
      text: "Save as revised.txt instead.",
      steerRunId: "run-1",
      onSteered: steered.resolve,
      onRunCreated: (info) => created.push(info.runId),
    });
    const { messageId } = await firstDispatch;
    expect(dispatched[0]).toMatchObject({
      dispatchMode: { type: "steer_active", targetRunId: "run-1" },
    });
    expect(dispatched[0]).not.toHaveProperty("deliveryIntent");

    event("message.updated", { id: messageId, role: "user", runId: "run-1", text: "" });
    await steered.promise;
    event("run.updated", run("run-1", "completed", "msg-original"));
    await vi.waitFor(() => expect(vi.getTimerCount()).toBe(1));
    vi.runAllTimers();
    expect(await turn).toMatchObject({ runId: "run-1", text: "" });
    expect(created).toEqual([]);
    expect(dispatched).toHaveLength(1);
  });

  it("follows the run the server starts when the steer missed its turn", async () => {
    const { client, dispatched, firstDispatch, event } = connect();
    const created = Promise.withResolvers<string>();
    const turn = client.submitTurn({
      threadId: "thread-1",
      text: "Save as revised.txt instead.",
      steerRunId: "run-1",
      onRunCreated: (info) => created.resolve(info.runId),
    });
    const { messageId } = await firstDispatch;
    event("message.updated", { id: messageId, role: "user", runId: "run-1", text: "" });
    event("run.updated", run("run-1", "completed", "msg-original"));
    event("run.created", run("run-2", "starting", messageId));
    expect(await created.promise).toBe("run-2");
    event("message.updated", { id: "a", role: "assistant", runId: "run-2", text: "Saved." });
    event("run.updated", run("run-2", "completed", messageId));

    expect(await turn).toMatchObject({ runId: "run-2", status: "completed", text: "Saved." });
    expect(dispatched).toHaveLength(1);
  });

  it("does not mistake the server's short-lived queue entry for the correction's own run", async () => {
    using timers = new DisposableStack();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    timers.defer(() => vi.useRealTimers());
    const { client, firstDispatch, event } = connect();
    const created: string[] = [];
    const steered = Promise.withResolvers<void>();
    const turn = client.submitTurn({
      threadId: "thread-1",
      text: "Save as revised.txt instead.",
      steerRunId: "run-1",
      onSteered: steered.resolve,
      onRunCreated: (info) => created.push(info.runId),
    });
    const { messageId } = await firstDispatch;
    event("run.created", run("run-queued", "queued", messageId));
    event("message.updated", { id: messageId, role: "user", runId: "run-1", text: "" });
    await steered.promise;
    // The entry can outlive the steered run, and nothing else would settle the turn then.
    event("run.updated", run("run-1", "completed", "msg-original"));
    event("run.updated", run("run-queued", "cancelled", messageId));
    await vi.waitFor(() => expect(vi.getTimerCount()).toBe(1));
    vi.runAllTimers();
    expect(await turn).toMatchObject({ runId: "run-1" });
    expect(created).toEqual([]);
  });

  it.each([
    [
      "a dispatch error does not prove the message was never committed",
      new OrchestrationV2DispatchCommandError({
        commandId: CommandId.make("cmd"),
        commandType: "message.dispatch",
        message: "Target run is stopping.",
      }),
      false,
    ],
    ["a dropped connection is not", new Error("socket closed"), false],
  ] as const)("%s", async (_name, failure, definite) => {
    const { client } = connect(() => Effect.fail(failure));
    const error = await client
      .submitTurn({ threadId: "thread-1", text: "Use tabs instead.", steerRunId: "run-1" })
      .catch((cause: unknown) => cause);
    expect(error).toBeInstanceOf(Error);
    expect(isSteerRejected(error)).toBe(definite);
  });

  it("treats a thread stream that fails before anything is sent as a definite rejection", async () => {
    const { client, dispatched, fail } = connect();
    fail(new Error("socket closed"));
    await expect(
      client.submitTurn({ threadId: "thread-1", text: "Use tabs instead.", steerRunId: "run-1" }),
    ).rejects.toBeInstanceOf(T3SteerRejectedError);
    expect(dispatched).toEqual([]);
  });

  it("queues a follow-up behind the active run instead of letting the server steer it", async () => {
    const { client, dispatched, firstDispatch, event } = connect();
    const turn = client.submitTurn({
      threadId: "thread-1",
      text: "Also check the error logs",
      queueAfterActive: true,
    });
    const { messageId } = await firstDispatch;
    event("run.created", run("run-2", "completed", messageId));
    await turn;
    expect(dispatched[0]).toMatchObject({ dispatchMode: { type: "queue_after_active" } });
    expect(dispatched[0]).not.toHaveProperty("deliveryIntent");
  });
});
