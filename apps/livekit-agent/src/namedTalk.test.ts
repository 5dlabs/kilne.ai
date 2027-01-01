import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodeTls from "node:tls";
import * as NodeNet from "node:net";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import { ProviderInstanceId } from "@t3tools/contracts";
import { afterEach, describe, expect, it } from "vite-plus/test";
import { validateWorkerStartup } from "./cli.ts";
import {
  assertAuthorizedThreadId,
  isNamedDevTalkEnv,
  resolveSpeechProviderConfig,
} from "./config.ts";
import { redactSecretText } from "./diagnostics.ts";
import { connectNamedTalkWorker, NAMED_TALK_PROTOCOL, parseNowFrame } from "./namedTalkClient.ts";
import { createSpeechProviders, MeteredSpeechBlockedError } from "./speechProviders.ts";

const VALID_WORKER_KEY = "c".repeat(64);
const BASE_NAMED_ENV: NodeJS.ProcessEnv = {
  T3_DEV_NAMED_TALK_SOCKET_DIR: "/tmp/t3-named-talk-test",
  T3_DEV_NAMED_TALK_ENVIRONMENT_ID: "dev-env-1",
  T3_DEV_NAMED_TALK_WORKER_KEY: VALID_WORKER_KEY,
  SUPERBOT_ALLOW_METERED_SPEECH: "1",
};

const cleanupPaths: string[] = [];

afterEach(async () => {
  while (cleanupPaths.length > 0) {
    const target = cleanupPaths.pop()!;
    await NodeFSP.rm(target, { recursive: true, force: true }).catch(() => undefined);
  }
});

describe("Named Dev Talk Gemini Live worker config and dynamic session binding", () => {
  it("rejects cross-project jobs before opening a cluster connection", async () => {
    const correlationId = NodeCrypto.randomUUID();
    await expect(
      connectNamedTalkWorker(
        {
          protocol: NAMED_TALK_PROTOCOL,
          environmentId: "dev-env-1",
          threadId: "another",
          correlationId,
        },
        "t3-talk-" + correlationId,
        {
          ...BASE_NAMED_ENV,
          T3_CLUSTER_VOICE_HOST: "omarchy.internal",
          T3_CLUSTER_VOICE_THREAD_ID: "correct",
          T3_GOOGLE_SPEECH_API_KEY: "AIza" + "a".repeat(35),
          LIVEKIT_AGENT_NAME: "kilne-cluster-dev-env-1",
        },
      ),
    ).rejects.toThrow("provisioned project");
  });

  it("allows gemini-live on a named Dev Talk worker without a fixed T3_AUTHORIZED_THREAD_IDS pilot pin", () => {
    expect(isNamedDevTalkEnv(BASE_NAMED_ENV)).toBe(true);
    const speech = resolveSpeechProviderConfig({
      ...BASE_NAMED_ENV,
      T3_SPEECH_PROVIDER: "gemini-live",
    });
    expect(speech.provider).toBe("gemini-live");
    expect(speech.allowMeteredSpeech).toBe(true);
  });

  it("validates named Dev Talk worker startup without T3_GOOGLE_SPEECH_API_KEY or 1Password CLI (op) on PATH", () => {
    const startupEnv: NodeJS.ProcessEnv = {
      ...BASE_NAMED_ENV,
      T3_SPEECH_PROVIDER: "gemini-live",
      LIVEKIT_URL: "wss://fixture.livekit.cloud",
      LIVEKIT_API_KEY: "API_FIXTURE_KEY",
      LIVEKIT_API_SECRET: "API_FIXTURE_SECRET",
    };
    const startup = validateWorkerStartup(startupEnv);
    expect(startup.namedDevTalk).toBe(true);
    expect(startup.geminiKeySource).toBe("t3-settings-grant");
    expect(startup.config.speech.provider).toBe("gemini-live");

    const cluster = {
      ...startupEnv,
      T3_CLUSTER_VOICE_HOST: "omarchy.internal",
      T3_CLUSTER_VOICE_THREAD_ID: "superbot:project:test",
      LIVEKIT_AGENT_NAME: "kilne-cluster-dev-env-1",
      T3_GOOGLE_SPEECH_API_KEY: "AIza" + "a".repeat(35),
    };
    expect(validateWorkerStartup(cluster).geminiKeySource).toBe("env");
    expect(() => validateWorkerStartup({ ...cluster, LIVEKIT_AGENT_NAME: "another" })).toThrow(
      "environment-specific",
    );
    expect(() => validateWorkerStartup({ ...cluster, T3_GOOGLE_SPEECH_API_KEY: "" })).toThrow(
      "approved Gemini",
    );
    // Verify in a clean subprocess with PATH stripped so `op` is completely unavailable.
    const cliUrl = new URL("./cli.ts", import.meta.url).href;
    const nodeBinDir = NodePath.dirname(process.execPath);
    const child = NodeChildProcess.spawnSync(
      process.execPath,
      [
        "--input-type=module",
        "-e",
        `import { validateWorkerStartup } from ${JSON.stringify(cliUrl)}; const r = validateWorkerStartup(process.env); process.stdout.write(JSON.stringify({ namedDevTalk: r.namedDevTalk, geminiKeySource: r.geminiKeySource, provider: r.config.speech.provider }));`,
      ],
      {
        cwd: NodePath.dirname(NodeURL.fileURLToPath(import.meta.url)),
        env: {
          PATH: nodeBinDir,
          ...startupEnv,
        },
        encoding: "utf8",
      },
    );
    expect(child.status).toBe(0);
    expect(JSON.parse(child.stdout)).toEqual({
      namedDevTalk: true,
      geminiKeySource: "t3-settings-grant",
      provider: "gemini-live",
    });
  });

  it("forbids Chirp (google-split), fixture, unset, and removed ElevenLabs speech providers whenever named Dev Talk env is configured", () => {
    for (const provider of [undefined, "fixture", "google-split"] as const) {
      const env: NodeJS.ProcessEnv = {
        ...BASE_NAMED_ENV,
        ...(provider ? { T3_SPEECH_PROVIDER: provider } : {}),
      };
      expect(() => resolveSpeechProviderConfig(env)).toThrow(
        /Named Dev Talk only supports T3_SPEECH_PROVIDER="gemini-live"/i,
      );
    }
    expect(() =>
      resolveSpeechProviderConfig({
        ...BASE_NAMED_ENV,
        T3_SPEECH_PROVIDER: "elevenlabs",
      }),
    ).toThrow(/Unsupported speech provider/i);
  });

  it("fails closed for gemini-live when metered speech, socket dir, env id, worker key, or no-token invariant is violated", () => {
    expect(() =>
      resolveSpeechProviderConfig({
        ...BASE_NAMED_ENV,
        SUPERBOT_ALLOW_METERED_SPEECH: "0",
        T3_SPEECH_PROVIDER: "gemini-live",
      }),
    ).toThrow("Google speech requires an explicitly authorized named Dev Talk worker.");

    expect(() =>
      resolveSpeechProviderConfig({
        ...BASE_NAMED_ENV,
        T3_DEV_NAMED_TALK_SOCKET_DIR: "relative/dir",
        T3_SPEECH_PROVIDER: "gemini-live",
      }),
    ).toThrow("Google speech requires an explicitly authorized named Dev Talk worker.");

    expect(() =>
      resolveSpeechProviderConfig({
        ...BASE_NAMED_ENV,
        T3_DEV_NAMED_TALK_WORKER_KEY: "not-a-64-hex-key",
        T3_SPEECH_PROVIDER: "gemini-live",
      }),
    ).toThrow("Google speech requires an explicitly authorized named Dev Talk worker.");

    expect(() =>
      resolveSpeechProviderConfig({
        ...BASE_NAMED_ENV,
        T3_AUTH_TOKEN: "should-not-exist-on-named-worker",
        T3_SPEECH_PROVIDER: "gemini-live",
      }),
    ).toThrow("Google speech requires an explicitly authorized named Dev Talk worker.");
  });

  it("consumes explicit grant Gemini key, preserves metered guard, and never falls back to ambient env credentials", () => {
    const previousEnv = {
      T3_GOOGLE_SPEECH_API_KEY: process.env.T3_GOOGLE_SPEECH_API_KEY,
      GEMINI_API_KEY: process.env.GEMINI_API_KEY,
      GOOGLE_API_KEY: process.env.GOOGLE_API_KEY,
    };
    const ambientKey = `AIza${"z".repeat(35)}`;
    const grantKey = `AIza${"g".repeat(35)}`;
    process.env.T3_GOOGLE_SPEECH_API_KEY = ambientKey;
    process.env.GEMINI_API_KEY = ambientKey;
    process.env.GOOGLE_API_KEY = ambientKey;
    try {
      const meteredConfig = resolveSpeechProviderConfig({
        ...BASE_NAMED_ENV,
        T3_SPEECH_PROVIDER: "gemini-live",
      });

      // Missing grant key fails closed even when ambient env keys are populated.
      expect(() =>
        createSpeechProviders(meteredConfig, undefined, {
          geminiApiKey: undefined,
          requireExplicitGeminiApiKey: true,
        }),
      ).toThrow("Google speech requires the approved Gemini key.");

      // Metered-call guard remains enforced even when a valid grant key is provided.
      expect(() =>
        createSpeechProviders({ ...meteredConfig, allowMeteredSpeech: false }, undefined, {
          geminiApiKey: grantKey,
          requireExplicitGeminiApiKey: true,
        }),
      ).toThrow(MeteredSpeechBlockedError);

      // Valid grant key succeeds and is immediately registered for redaction.
      const bundle = createSpeechProviders(meteredConfig, undefined, {
        geminiApiKey: grantKey,
        requireExplicitGeminiApiKey: true,
      });
      expect(bundle.provider).toBe("gemini-live");
      expect(bundle.metered).toBe(true);
      expect(redactSecretText(`leak check ${grantKey}`)).not.toContain(grantKey);
    } finally {
      for (const [k, v] of Object.entries(previousEnv)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
  });

  it("keeps static thread allowlist fail-closed for standalone non-named mode", () => {
    expect(() => assertAuthorizedThreadId("thread-any", new Set())).toThrow(
      /empty \(fail-closed\)/,
    );
  });

  it("dynamically binds multiple different authorized threads, models, and rotated Gemini keys while redacting secrets and denying cross-thread access", async () => {
    const dir = await NodeFSP.mkdtemp("/tmp/t3-nt-");
    cleanupPaths.push(dir);
    await NodeFSP.chmod(dir, 0o700);
    const environmentId = "dev-env-dynamic";
    const env: NodeJS.ProcessEnv = {
      T3_DEV_NAMED_TALK_SOCKET_DIR: dir,
      T3_DEV_NAMED_TALK_ENVIRONMENT_ID: environmentId,
      T3_DEV_NAMED_TALK_WORKER_KEY: VALID_WORKER_KEY,
    };

    const runOneDynamicSession = async (
      threadId: string,
      model: string,
      otherThreadId: string,
      geminiApiKey: string,
      remote = false,
    ) => {
      const correlationId = NodeCrypto.randomUUID();
      const room = `t3-talk-${correlationId}`;
      const socketPath = NodePath.join(dir, correlationId);
      const receivedReady = Promise.withResolvers<Record<string, unknown>>();
      const accept = (socket: NodeNet.Socket) => {
        let buffer = "";
        socket.setEncoding("utf8").on("data", (chunk: string) => {
          buffer += chunk;
          let idx: number;
          while ((idx = buffer.indexOf("\n")) >= 0) {
            const line = buffer.slice(0, idx);
            buffer = buffer.slice(idx + 1);
            const frame = JSON.parse(line) as Record<string, unknown>;
            if (frame.type === "claim") {
              expect(frame.environmentId).toBe(environmentId);
              expect(frame.threadId).toBe(threadId);
              expect(frame.key).toBe(VALID_WORKER_KEY);
              socket.write(
                JSON.stringify({
                  type: "grant",
                  browserIdentity: `talk-${correlationId}`,
                  environmentId,
                  threadId,
                  title: `Title for ${threadId}`,
                  modelSelection: {
                    instanceId: ProviderInstanceId.make("provider-a"),
                    model,
                  },
                  ...(!remote ? { geminiApiKey } : {}),
                }) + "\n",
              );
            } else if (frame.type === "ready") {
              receivedReady.resolve(frame);
            }
          }
        });
      };
      const fixture = (name: string) =>
        NodeFSP.readFile(
          new URL("../../server/src/peer/fixtures/localhost-" + name + ".pem", import.meta.url),
        );
      const server = remote
        ? NodeTls.createServer(
            {
              ca: await fixture("cert"),
              cert: await fixture("cert"),
              key: await fixture("key"),
              requestCert: true,
              rejectUnauthorized: true,
              minVersion: "TLSv1.3",
            },
            accept,
          )
        : NodeNet.createServer(accept);
      await new Promise<void>((resolve, reject) => {
        server.once("error", reject);
        if (remote) server.listen(0, "127.0.0.1", resolve);
        else server.listen(socketPath, resolve);
      });
      const address = server.address();
      const jobEnv = { ...env };
      if (remote && address && typeof address !== "string") {
        for (const name of ["ca.crt", "tls.crt", "tls.key"]) {
          await NodeFSP.writeFile(
            NodePath.join(dir, name),
            await fixture(name.endsWith("key") ? "key" : "cert"),
            { mode: 0o600 },
          );
        }
        Object.assign(jobEnv, {
          T3_CLUSTER_VOICE_HOST: "localhost",
          T3_CLUSTER_VOICE_PORT: String(address.port),
          T3_CLUSTER_VOICE_THREAD_ID: threadId,
          T3_GOOGLE_SPEECH_API_KEY: geminiApiKey,
          LIVEKIT_AGENT_NAME: "kilne-cluster-" + environmentId,
        });
      }
      let job: Awaited<ReturnType<typeof connectNamedTalkWorker>> | undefined;
      try {
        job = await connectNamedTalkWorker(
          {
            protocol: NAMED_TALK_PROTOCOL,
            correlationId,
            environmentId,
            threadId,
          },
          room,
          jobEnv,
        );
        expect(job.threadId).toBe(threadId);
        expect(job.geminiApiKey).toBe(geminiApiKey);
        expect(redactSecretText(`grant secret ${geminiApiKey}`)).not.toContain(geminiApiKey);
        const verified = await job.client.verifyThreadAccess(threadId);
        expect(verified.threadId).toBe(threadId);
        expect(verified.modelSelection.model).toBe(model);
        await expect(job.client.verifyThreadAccess(otherThreadId)).rejects.toThrow("unavailable");
        await expect(
          job.client.submitTurn({ threadId: otherThreadId, text: "Cross-thread probe" }),
        ).rejects.toThrow("unavailable");
        job.ready(
          () => undefined,
          () => undefined,
          "gemini-live",
        );
        expect(await receivedReady.promise).toEqual({ type: "ready", speechMode: "gemini-live" });
      } finally {
        await job?.client.close().catch(() => undefined);
        await new Promise<void>((resolve) => server.close(() => resolve()));
      }
    };

    await runOneDynamicSession(
      "thread-first-session",
      "gemini-4-neon",
      "thread-second-session",
      `AIza${"m".repeat(35)}`,
    );
    await runOneDynamicSession(
      "thread-second-session",
      "claude-sonnet-4-6",
      "thread-first-session",
      `AQ.Ab8RN6${"n".repeat(44)}`,
    );

    await runOneDynamicSession(
      "superbot:project:fixture",
      "selected-model",
      "wrong-thread",
      "AIza" + "v".repeat(35),
      true,
    );

    // Rejects wrong environmentId and malformed/empty threadId before connecting.
    const corr = NodeCrypto.randomUUID();
    await expect(
      connectNamedTalkWorker(
        {
          protocol: NAMED_TALK_PROTOCOL,
          correlationId: corr,
          environmentId: "wrong-env",
          threadId: "thread-any",
        },
        `t3-talk-${corr}`,
        env,
      ),
    ).rejects.toThrow("binding");
    await expect(
      connectNamedTalkWorker(
        {
          protocol: NAMED_TALK_PROTOCOL,
          correlationId: corr,
          environmentId,
          threadId: "   ",
        },
        `t3-talk-${corr}`,
        env,
      ),
    ).rejects.toThrow("binding");
  });

  it("receives initial grant geminiVoice and updates getGeminiVoice() live on voice frames", async () => {
    const dir = await NodeFSP.mkdtemp("/tmp/t3-nt-voice-");
    cleanupPaths.push(dir);
    await NodeFSP.chmod(dir, 0o700);
    const environmentId = "dev-env-voice";
    const threadId = "thread-voice-live";
    const correlationId = NodeCrypto.randomUUID();
    const room = `t3-talk-${correlationId}`;
    const socketPath = NodePath.join(dir, correlationId);
    const env: NodeJS.ProcessEnv = {
      T3_DEV_NAMED_TALK_SOCKET_DIR: dir,
      T3_DEV_NAMED_TALK_ENVIRONMENT_ID: environmentId,
      T3_DEV_NAMED_TALK_WORKER_KEY: VALID_WORKER_KEY,
    };

    let acceptedSocket: NodeNet.Socket | undefined;
    const readyReceived = Promise.withResolvers<void>();
    const server = NodeNet.createServer((socket) => {
      acceptedSocket = socket;
      let buffer = "";
      socket.setEncoding("utf8").on("data", (chunk: string) => {
        buffer += chunk;
        let idx: number;
        while ((idx = buffer.indexOf("\n")) >= 0) {
          const line = buffer.slice(0, idx);
          buffer = buffer.slice(idx + 1);
          const frame = JSON.parse(line) as Record<string, unknown>;
          if (frame.type === "claim") {
            socket.write(
              JSON.stringify({
                type: "grant",
                browserIdentity: `talk-${correlationId}`,
                environmentId,
                threadId,
                title: "Superbot",
                modelSelection: {
                  instanceId: ProviderInstanceId.make("provider-a"),
                  model: "gemini-4-neon",
                },
                geminiApiKey: `AIza${"v".repeat(35)}`,
                geminiVoice: "Aoede",
              }) + "\n",
            );
          } else if (frame.type === "ready") {
            readyReceived.resolve();
          }
        }
      });
    });
    await new Promise<void>((resolve) => server.listen(socketPath, resolve));
    let job: Awaited<ReturnType<typeof connectNamedTalkWorker>> | undefined;
    try {
      job = await connectNamedTalkWorker(
        {
          protocol: NAMED_TALK_PROTOCOL,
          correlationId,
          environmentId,
          threadId,
        },
        room,
        env,
      );
      expect(job.geminiVoice).toBe("Aoede");
      expect(job.getGeminiVoice()).toBe("Aoede");

      const observed: Array<string | undefined> = [];
      let waitChange = Promise.withResolvers<void>();
      job.ready(
        () => undefined,
        () => undefined,
        "gemini-live",
        (voice) => {
          observed.push(voice);
          waitChange.resolve();
        },
      );
      await readyReceived.promise;

      acceptedSocket!.write(JSON.stringify({ type: "voice", voice: "Kore" }) + "\n");
      await waitChange.promise;
      expect(job.getGeminiVoice()).toBe("Kore");

      waitChange = Promise.withResolvers<void>();
      acceptedSocket!.write(JSON.stringify({ type: "voice", voice: "" }) + "\n");
      await waitChange.promise;
      expect(job.getGeminiVoice()).toBeUndefined();
      expect(observed).toEqual(["Kore", undefined]);
    } finally {
      await job?.client.close().catch(() => undefined);
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it("keeps the newest now map, settles commands on command-result, and sends local turns and effort", async () => {
    const dir = await NodeFSP.mkdtemp("/tmp/t3-nt-now-");
    cleanupPaths.push(dir);
    await NodeFSP.chmod(dir, 0o700);
    const environmentId = "dev-env-now";
    const threadId = "thread-now";
    const correlationId = NodeCrypto.randomUUID();
    const env: NodeJS.ProcessEnv = {
      T3_DEV_NAMED_TALK_SOCKET_DIR: dir,
      T3_DEV_NAMED_TALK_ENVIRONMENT_ID: environmentId,
      T3_DEV_NAMED_TALK_WORKER_KEY: VALID_WORKER_KEY,
    };
    const nowFrame = (version: number, text: string) => ({
      type: "now",
      version,
      builtAt: 1_000,
      text,
      sections: [{ name: "who", asOf: 900 }],
      tasks: [{ threadId: "thread-task", title: "Task", status: "running", runId: "run-9" }],
    });
    const received: Array<Record<string, unknown>> = [];
    const frameWaiters: Array<{ type: string; resolve: (frame: Record<string, unknown>) => void }> =
      [];
    const nextFrame = (type: string) => {
      const found = received.find((frame) => frame.type === type);
      if (found) {
        received.splice(received.indexOf(found), 1);
        return Promise.resolve(found);
      }
      const waiter = Promise.withResolvers<Record<string, unknown>>();
      frameWaiters.push({ type, resolve: waiter.resolve });
      return waiter.promise;
    };
    let serverSocket: NodeNet.Socket | undefined;
    const server = NodeNet.createServer((socket) => {
      serverSocket = socket;
      let buffer = "";
      socket.setEncoding("utf8").on("data", (chunk: string) => {
        buffer += chunk;
        let idx: number;
        while ((idx = buffer.indexOf("\n")) >= 0) {
          const frame = JSON.parse(buffer.slice(0, idx)) as Record<string, unknown>;
          buffer = buffer.slice(idx + 1);
          if (frame.type === "claim") {
            socket.write(
              JSON.stringify({
                type: "grant",
                browserIdentity: `talk-${correlationId}`,
                environmentId,
                threadId,
                title: "Superbot",
                modelSelection: { instanceId: ProviderInstanceId.make("provider-a"), model: "m" },
              }) + "\n",
            );
            continue;
          }
          const waiter = frameWaiters.find((entry) => entry.type === frame.type);
          if (waiter) {
            frameWaiters.splice(frameWaiters.indexOf(waiter), 1);
            waiter.resolve(frame);
          } else {
            received.push(frame);
          }
        }
      });
    });
    await new Promise<void>((resolve) => server.listen(NodePath.join(dir, correlationId), resolve));
    let job: Awaited<ReturnType<typeof connectNamedTalkWorker>> | undefined;
    try {
      job = await connectNamedTalkWorker(
        { protocol: NAMED_TALK_PROTOCOL, correlationId, environmentId, threadId },
        `t3-talk-${correlationId}`,
        env,
      );
      expect(await job.interruptTask({ turnId: "early", threadId: "t", runId: "r" })).toBe(false);
      job.ready(
        () => undefined,
        () => undefined,
        "gemini-live",
      );
      await nextFrame("ready");

      // Frames on one socket arrive in order, so the command-result proves the maps were read.
      serverSocket!.write(JSON.stringify(nowFrame(2, "newer")) + "\n");
      serverSocket!.write(JSON.stringify(nowFrame(1, "older")) + "\n");
      const result = job.interruptTask({ turnId: "c1", threadId: "thread-task", runId: "run-9" });
      expect(await nextFrame("command")).toEqual({
        type: "command",
        action: "interrupt-task",
        turnId: "c1",
        threadId: "thread-task",
        runId: "run-9",
      });
      serverSocket!.write(
        JSON.stringify({ type: "command-result", turnId: "c1", ok: true }) + "\n",
      );
      expect(await result).toBe(true);
      expect(job.getNowMap()).toMatchObject({ version: 2, text: "newer" });

      job.reportLocalTurn({ turnId: "l1", route: "answer", text: "what model", answer: "m" });
      expect(await nextFrame("local-turn")).toEqual({
        type: "local-turn",
        turnId: "l1",
        route: "answer",
        text: "what model",
        answer: "m",
      });

      const turn = job.client.submitTurn({
        threadId,
        text: "fix it",
        turnId: "t1",
        effort: "heavy",
      });
      expect(await nextFrame("turn")).toEqual({
        type: "turn",
        text: "fix it",
        turnId: "t1",
        effort: "heavy",
      });
      serverSocket!.write(
        JSON.stringify({ type: "result", status: "ignored", turnId: "t1", text: "" }) + "\n",
      );
      await expect(turn).resolves.toMatchObject({ text: "" });
    } finally {
      await job?.client.close().catch(() => undefined);
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it.each([
    ["a valid frame", {}, true],
    ["an unknown section", { sections: [{ name: "secrets", asOf: 1 }] }, false],
    [
      "a task without a run id field",
      { tasks: [{ threadId: "t", title: "x", status: "running" }] },
      false,
    ],
    ["a fractional version", { version: 1.5 }, false],
    ["missing text", { text: undefined }, false],
    [
      "structured where and who",
      {
        where: {
          environment: "local",
          project: "acme/app",
          thread: "T",
          branch: null,
          worktree: null,
        },
        who: {
          superbot: { provider: "Codex", model: "gpt-6-luna" },
          workers: [{ threadId: "t1", title: "Fix", provider: "Codex", model: "gpt-6-luna" }],
        },
      },
      true,
    ],
    [
      "a where without a thread",
      { where: { environment: "local", project: "p", branch: null, worktree: null } },
      false,
    ],
    [
      "a who without a superbot model",
      { who: { superbot: { provider: "Codex" }, workers: [] } },
      false,
    ],
  ])("parses now frames: %s", (_name, patch, valid) => {
    const frame = {
      type: "now",
      version: 1,
      builtAt: 1,
      text: "x".repeat(7000),
      sections: [{ name: "work", asOf: 1 }],
      tasks: Array.from({ length: 10 }, (_, index) => ({
        threadId: `t${index}`,
        title: "x",
        status: "running",
        runId: null,
      })),
      ...patch,
    };
    const parsed = parseNowFrame(frame);
    expect(parsed !== null).toBe(valid);
    if (parsed && Object.keys(patch).length === 0) {
      expect(parsed.text).toHaveLength(6000);
      expect(parsed.tasks).toHaveLength(8);
    }
  });
});
