import { PortSchema } from "@t3tools/contracts";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { Command, Flag } from "effect/cli";
import { FetchHttpClient } from "effect/http";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ServerConfig from "../config.ts";
import {
  decodeDevNamedTalkProxyIngressConfig,
  DEV_NAMED_TALK_PROXY_INGRESS_SECRET_KEY,
  type DevNamedTalkProxyIngressConfig,
  DevNamedTalkProxyIngressConfigSchema,
} from "../voice/NamedLiveKitTalk.ts";
import {
  createTailscaleTalkIngressServer,
  DEFAULT_TAILSCALE_TALK_INGRESS_PORT,
  parseTailscaleSelfIdentity,
  readTalkServeHandlerStates,
  runTailscale,
  runTailscaleJson,
  TAILSCALE_TALK_ATTESTATION_SECRET_KEY,
  TAILSCALE_TALK_PATHS,
  tailscaleTalkAttestationSha256,
  tailscaleTalkServeArgs,
  tailscaleTalkServeOffArgs,
} from "../voice/tailscaleTalkIngress.ts";
import { baseDirFlag } from "./config.ts";
import { discoverPairTarget, makePairServerConfig } from "./pair.ts";

export class TailscaleTalkIngressError extends Schema.TaggedError<TailscaleTalkIngressError>()(
  "TailscaleTalkIngressError",
  { detail: Schema.String },
) {
  override get message(): string {
    return this.detail;
  }
}

const fail = (detail: string) => Effect.fail(new TailscaleTalkIngressError({ detail }));

const tailscaleJson = (args: ReadonlyArray<string>) =>
  Effect.tryPromise({
    try: () => runTailscaleJson(args),
    catch: () =>
      new TailscaleTalkIngressError({
        detail: `\`tailscale ${args.join(" ")}\` failed. Is tailscaled running?`,
      }),
  });

const tailscaleRun = (args: ReadonlyArray<string>) =>
  Effect.tryPromise({
    try: () => runTailscale(args),
    catch: () =>
      new TailscaleTalkIngressError({ detail: `\`tailscale ${args.join(" ")}\` failed.` }),
  });

const TEXT_ENCODER = new TextEncoder();
const encodeProxyIngressConfig = Schema.encodeEffect(
  Schema.fromJsonString(DevNamedTalkProxyIngressConfigSchema),
);
const TEXT_DECODER = new TextDecoder();

const readProxyConfig = (store: ServerSecretStore.ServerSecretStore["Service"]) =>
  store
    .get(DEV_NAMED_TALK_PROXY_INGRESS_SECRET_KEY)
    .pipe(
      Effect.map((raw) =>
        Option.isSome(raw)
          ? decodeDevNamedTalkProxyIngressConfig(TEXT_DECODER.decode(raw.value))
          : null,
      ),
    );

const listenPortFlag = Flag.Int("listen-port").pipe(
  Flag.withSchema(PortSchema),
  Flag.withDescription("Loopback port for the attested hop that Tailscale Serve forwards Talk to."),
  Flag.withDefault(DEFAULT_TAILSCALE_TALK_INGRESS_PORT),
);

const offFlag = Flag.Boolean("off").pipe(
  Flag.withDescription("Remove the Talk paths from Tailscale Serve and the proxy ingress config."),
  Flag.withDefault(false),
);

/**
 * `t3 named-talk-ingress`: lets paired phones use Named Talk over this node's Tailscale HTTPS
 * name instead of T3 Connect. Runs in the foreground (for launchd) next to a Dev server.
 */
export const namedTalkIngressCommand = Command.make("named-talk-ingress", {
  baseDir: baseDirFlag,
  listenPort: listenPortFlag,
  off: offFlag,
}).pipe(
  Command.withDescription(
    "Serve Named Talk for paired devices over Tailscale HTTPS (dev servers only).",
  ),
  Command.withHandler((flags) =>
    Effect.gen(function* () {
      const target = yield* discoverPairTarget(Option.getOrUndefined(flags.baseDir));
      if (target.state.devUrl === undefined) {
        return yield* fail("Named Talk over Tailscale is only available for a Dev server.");
      }
      const config = yield* makePairServerConfig({ target, logLevel: "Warn" });
      const identity = parseTailscaleSelfIdentity(yield* tailscaleJson(["status", "--json"]));
      if (identity === null) {
        return yield* fail(
          "This node needs a MagicDNS name and a user owner (tagged nodes are not supported).",
        );
      }
      const host = identity.magicDnsName;

      yield* Effect.gen(function* () {
        const store = yield* ServerSecretStore.ServerSecretStore;
        const attestationBytes = yield* store.getOrCreateRandom(
          TAILSCALE_TALK_ATTESTATION_SECRET_KEY,
          32,
        );
        const attestation = Buffer.from(attestationBytes).toString("hex");
        const sha256 = tailscaleTalkAttestationSha256(attestation);
        const ours: DevNamedTalkProxyIngressConfig = {
          version: 1,
          allowedHosts: [host],
          ingressAttestationSha256: sha256,
        };
        const existing = yield* readProxyConfig(store);
        const existingIsOurs =
          existing !== null &&
          existing.ingressAttestationSha256 === sha256 &&
          existing.allowedHosts.length === 1 &&
          existing.allowedHosts[0] === host;
        const serveStates = readTalkServeHandlerStates(
          yield* tailscaleJson(["serve", "status", "--json"]),
          host,
          flags.listenPort,
        );

        if (flags.off) {
          for (const path of TAILSCALE_TALK_PATHS) {
            if (serveStates[path] === "ours") yield* tailscaleRun(tailscaleTalkServeOffArgs(path));
          }
          if (existingIsOurs) yield* store.remove(DEV_NAMED_TALK_PROXY_INGRESS_SECRET_KEY);
          yield* Console.log("Named Talk over Tailscale is off.");
          return;
        }

        if (existing !== null && !existingIsOurs) {
          return yield* fail(
            "Another Named Talk proxy ingress is configured on this server; remove it first.",
          );
        }
        for (const path of TAILSCALE_TALK_PATHS) {
          if (serveStates[path] === "conflict") {
            return yield* fail(`Tailscale Serve already maps https://${host}${path} elsewhere.`);
          }
        }

        const server = createTailscaleTalkIngressServer(
          {
            publicHost: host,
            ownerLogin: identity.ownerLogin,
            attestation,
            upstreamPort: target.state.port,
          },
          (reason) => process.stderr.write(`named-talk-ingress refused a request: ${reason}\n`),
        );
        yield* Effect.acquireRelease(
          Effect.callback<void, TailscaleTalkIngressError>((resume) => {
            server.once("error", () =>
              resume(
                Effect.fail(
                  new TailscaleTalkIngressError({
                    detail: `Could not listen on 127.0.0.1:${String(flags.listenPort)}.`,
                  }),
                ),
              ),
            );
            server.listen(flags.listenPort, "127.0.0.1", () => resume(Effect.void));
          }),
          () => Effect.sync(() => server.close()),
        );
        if (!existingIsOurs) {
          const encoded = yield* encodeProxyIngressConfig(ours).pipe(
            Effect.tapError((cause) =>
              Effect.logDebug("Failed to encode Named Talk proxy ingress config", { cause }),
            ),
            Effect.mapError(
              () =>
                new TailscaleTalkIngressError({ detail: "Could not encode the ingress config." }),
            ),
          );
          yield* store.set(DEV_NAMED_TALK_PROXY_INGRESS_SECRET_KEY, TEXT_ENCODER.encode(encoded));
        }
        for (const path of TAILSCALE_TALK_PATHS) {
          if (serveStates[path] === "missing") {
            yield* tailscaleRun(tailscaleTalkServeArgs(path, flags.listenPort));
          }
        }
        yield* Console.log(
          [
            `Named Talk over Tailscale is on at https://${host} for ${identity.ownerLogin}'s devices.`,
            `Pair a phone with \`t3 pair --named-talk\` and add the environment at https://${host}.`,
            `Stop with \`t3 named-talk-ingress --off\`.`,
          ].join("\n"),
        );
        return yield* Effect.never;
      }).pipe(
        Effect.scoped,
        Effect.provide(ServerSecretStore.layer.pipe(Layer.provide(ServerConfig.layer(config)))),
      );
    }).pipe(Effect.provide(FetchHttpClient.layer)),
  ),
);
