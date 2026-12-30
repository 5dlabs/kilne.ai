import * as NodeCrypto from "node:crypto";
import { AgentDispatchClient } from "livekit-server-sdk";
import {
  DEFAULT_AGENT_NAME,
  loadLiveKitCredentials,
  resolveSpeechProviderConfig,
  type SpeechProviderKind,
} from "./config.ts";
import { redactDiagnosticValue } from "./diagnostics.ts";

function parseArgs(argv: ReadonlyArray<string>): Map<string, string> {
  const args = new Map<string, string>();
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token?.startsWith("--")) continue;
    const eqIndex = token.indexOf("=");
    if (eqIndex > 2) {
      args.set(token.slice(2, eqIndex), token.slice(eqIndex + 1));
    } else {
      const next = argv[i + 1];
      if (next && !next.startsWith("--")) {
        args.set(token.slice(2), next);
        i += 1;
      } else {
        args.set(token.slice(2), "1");
      }
    }
  }
  return args;
}

function toHttpUrl(wsUrl: string): string {
  const parsed = new URL(wsUrl);
  if (parsed.protocol === "wss:") parsed.protocol = "https:";
  if (parsed.protocol === "ws:") parsed.protocol = "http:";
  return parsed.origin;
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const credentials = loadLiveKitCredentials(process.env);
  const agentName =
    args.get("agent") || process.env.LIVEKIT_AGENT_NAME?.trim() || DEFAULT_AGENT_NAME;
  const roomName = args.get("room") || `t3-superbot-test-${Date.now()}`;
  const threadId = args.get("thread") || process.env.T3_DEFAULT_THREAD_ID?.trim();
  if (!threadId) {
    throw new Error("Missing --thread <threadId> (or T3_DEFAULT_THREAD_ID).");
  }

  const rawSpeech = args.get("speech") as SpeechProviderKind | undefined;
  const speechConfig = resolveSpeechProviderConfig(process.env, rawSpeech);
  const correlationId =
    args.get("correlation-id") || `disp-${NodeCrypto.randomUUID().slice(0, 12)}`;

  const metadata = JSON.stringify({
    threadId,
    speechProvider: speechConfig.provider,
    correlationId,
  });

  const client = new AgentDispatchClient(
    toHttpUrl(credentials.wsUrl),
    credentials.apiKey,
    credentials.apiSecret,
  );
  const dispatch = await client.createDispatch(roomName, agentName, { metadata });

  const summary = redactDiagnosticValue({
    ok: true,
    dispatchId: dispatch.id,
    roomName: dispatch.room,
    agentName: dispatch.agentName,
    threadId,
    speechProvider: speechConfig.provider,
    speechMetered: speechConfig.provider !== "fixture",
    correlationId,
    livekitProject: credentials.projectName,
    livekitUrl: credentials.wsUrl,
  });
  process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
}

void main().catch((error) => {
  process.stderr.write(
    `${JSON.stringify({
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    })}\n`,
  );
  process.exit(1);
});
