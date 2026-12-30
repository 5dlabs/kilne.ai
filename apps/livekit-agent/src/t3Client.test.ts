import { ProviderInstanceId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";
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

    expect(() =>
      resolveSpeechProviderConfig({
        T3_SPEECH_PROVIDER: "elevenlabs",
      }),
    ).toThrow(/Unsupported speech provider/);
  });
});
