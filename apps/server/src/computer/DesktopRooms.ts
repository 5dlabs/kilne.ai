import { isSecretReference, LiveKitProjectUrl } from "@t3tools/contracts";
import { SecretResolver } from "@t3tools/secret-provider-core/server/SecretResolver";
// @effect-diagnostics-next-line nodeBuiltinImport:off -- Room names must be unguessable.
import * as NodeCrypto from "node:crypto";
import * as Clock from "effect/Clock";
import * as Config from "effect/Config";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { ServerSettingsService } from "../serverSettings.ts";
import { mintLiveKitAccessToken } from "../voice/LiveKitToken.ts";

export interface DesktopRoom {
  readonly url: string;
  readonly publisherIdentity: string;
  readonly publisherToken: string;
  readonly viewerIdentity: string;
  readonly viewerToken: string;
}

/** Issues one-viewer LiveKit rooms. Off unless a layer says otherwise. */
export const DesktopRooms = Context.Reference<{
  readonly configured: Effect.Effect<boolean>;
  /** None when WebRTC is off or its credentials cannot be read. */
  readonly open: (input: {
    readonly canOperate: boolean;
  }) => Effect.Effect<Option.Option<DesktopRoom>>;
}>("t3/computer/DesktopRooms", {
  defaultValue: () => ({
    configured: Effect.succeed(false),
    open: () => Effect.succeedNone,
  }),
});

const isProjectUrl = Schema.is(LiveKitProjectUrl);

export const makeDesktopRoom = (input: {
  readonly url: string;
  readonly apiKey: string;
  readonly apiSecret: string;
  readonly canOperate: boolean;
  readonly nowSeconds: number;
}): DesktopRoom => {
  const { url, apiKey, apiSecret, nowSeconds } = input;
  const room = `t3-desktop-${NodeCrypto.randomUUID()}`;
  const publisherIdentity = `t3-desktop-publisher-${NodeCrypto.randomUUID()}`;
  const viewerIdentity = `t3-desktop-viewer-${NodeCrypto.randomUUID()}`;
  const shared = { apiKey, apiSecret, room, nowSeconds };
  return {
    url,
    publisherIdentity,
    publisherToken: mintLiveKitAccessToken({
      ...shared,
      identity: publisherIdentity,
      canPublishData: true,
      canPublishSources: ["screen_share"],
    }),
    viewerIdentity,
    viewerToken: mintLiveKitAccessToken({
      ...shared,
      identity: viewerIdentity,
      canPublish: false,
      canPublishData: input.canOperate,
      canPublishSources: [],
    }),
  };
};

/**
 * Reuses the voice LiveKit project, but only with `T3CODE_COMPUTER_SPACE_WEBRTC=1`: configuring
 * voice is not consent to send the desktop through LiveKit Cloud.
 */
export const layer = Layer.effect(
  DesktopRooms,
  Effect.gen(function* () {
    const enabled = yield* Config.String("T3CODE_COMPUTER_SPACE_WEBRTC").pipe(
      Config.withDefault(""),
      Effect.map((value) => value.trim() === "1"),
      Effect.orElseSucceed(() => false),
    );
    const settings = yield* ServerSettingsService;
    const secrets = yield* SecretResolver;
    const credentials = settings.getSettings.pipe(
      Effect.map(({ liveKitVoice }) => {
        const values = [liveKitVoice.projectUrl, liveKitVoice.apiKey, liveKitVoice.apiSecret];
        return values.every((value) => isSecretReference(value) || value.trim() !== "")
          ? Option.some(values)
          : Option.none();
      }),
      Effect.orElseSucceed(() => Option.none()),
    );
    return {
      configured: enabled ? Effect.map(credentials, Option.isSome) : Effect.succeed(false),
      open: Effect.fn("DesktopRooms.open")(function* ({ canOperate }) {
        const configured = enabled ? yield* credentials : Option.none();
        if (Option.isNone(configured)) return Option.none();
        const values = yield* Effect.forEach(configured.value, (value) =>
          isSecretReference(value)
            ? Effect.map(secrets.read([value]), ([read]) => read ?? "")
            : Effect.succeed(value),
        );
        const [rawUrl = "", apiKey = "", apiSecret = ""] = values.map((value) => value.trim());
        const url = rawUrl.replace(/\/$/, "");
        if (!isProjectUrl(url) || apiKey === "" || apiSecret === "") return Option.none();
        const nowSeconds = (yield* Clock.currentTimeMillis) / 1000;
        return Option.some(makeDesktopRoom({ url, apiKey, apiSecret, canOperate, nowSeconds }));
      }),
    };
  }),
);
