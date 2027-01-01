// oxlint-disable-next-line effecttsgo/node-builtin-import -- Effect's Crypto has no createHmac.
import * as NodeCrypto from "node:crypto";

export const LIVEKIT_VOICE_INPUT_TRACK = "t3-voice-input";
export const LIVEKIT_VOICE_OUTPUT_TRACK = "t3-voice-output";

const DEFAULT_TOKEN_TTL_SECONDS = 120;
const CLOCK_SKEW_LEEWAY_SECONDS = 5;

function encodeBase64UrlJson(value: object): string {
  return Buffer.from(JSON.stringify(value), "utf8").toString("base64url");
}

export interface LiveKitTokenInput {
  readonly apiKey: string;
  readonly apiSecret: string;
  readonly room: string;
  readonly identity: string;
  readonly nowSeconds: number;
  readonly ttlSeconds?: number;
  readonly canPublish?: boolean;
  readonly canSubscribe?: boolean;
  readonly canPublishData?: boolean;
  readonly canPublishSources?: ReadonlyArray<"microphone" | "screen_share">;
}

/**
 * Signs a short-lived, room-scoped LiveKit HS256 access token without pulling in a full JWT package.
 * Grants are restricted to joining a single ephemeral room and, unless `canPublishSources` says otherwise, microphone audio.
 */
export function mintLiveKitAccessToken(input: LiveKitTokenInput): string {
  const now = Math.floor(input.nowSeconds);
  const ttl = Math.max(10, Math.floor(input.ttlSeconds ?? DEFAULT_TOKEN_TTL_SECONDS));
  const header = encodeBase64UrlJson({ alg: "HS256", typ: "JWT" });
  const payload = encodeBase64UrlJson({
    iss: input.apiKey,
    sub: input.identity,
    jti: NodeCrypto.randomUUID(),
    nbf: now - CLOCK_SKEW_LEEWAY_SECONDS,
    exp: now + ttl,
    video: {
      roomJoin: true,
      room: input.room,
      roomCreate: false,
      roomAdmin: false,
      roomRecord: false,
      hidden: false,
      recorder: false,
      canPublish: input.canPublish ?? true,
      canSubscribe: input.canSubscribe ?? true,
      canPublishData: input.canPublishData ?? false,
      canPublishSources: input.canPublishSources ?? ["microphone"],
    },
  });
  const signingInput = `${header}.${payload}`;
  const signature = NodeCrypto.createHmac("sha256", input.apiSecret)
    .update(signingInput)
    .digest("base64url");
  return `${signingInput}.${signature}`;
}

export interface LiveKitRoomCredentials {
  readonly room: string;
  readonly browserIdentity: string;
  readonly peerIdentity: string;
  readonly browserToken: string;
  readonly peerToken: string;
  readonly inputTrack: string;
  readonly outputTrack: string;
}

export function createLiveKitRoomCredentials(input: {
  readonly apiKey: string;
  readonly apiSecret: string;
  readonly nowSeconds: number;
  readonly ttlSeconds?: number;
}): LiveKitRoomCredentials {
  const room = `t3-voice-${NodeCrypto.randomUUID()}`;
  const browserIdentity = `t3-browser-${NodeCrypto.randomUUID().slice(0, 12)}`;
  const peerIdentity = `t3-peer-${NodeCrypto.randomUUID().slice(0, 12)}`;
  return {
    room,
    browserIdentity,
    peerIdentity,
    browserToken: mintLiveKitAccessToken({
      apiKey: input.apiKey,
      apiSecret: input.apiSecret,
      room,
      identity: browserIdentity,
      nowSeconds: input.nowSeconds,
      ...(input.ttlSeconds === undefined ? {} : { ttlSeconds: input.ttlSeconds }),
    }),
    peerToken: mintLiveKitAccessToken({
      apiKey: input.apiKey,
      apiSecret: input.apiSecret,
      room,
      identity: peerIdentity,
      nowSeconds: input.nowSeconds,
      ...(input.ttlSeconds === undefined ? {} : { ttlSeconds: input.ttlSeconds }),
    }),
    inputTrack: LIVEKIT_VOICE_INPUT_TRACK,
    outputTrack: LIVEKIT_VOICE_OUTPUT_TRACK,
  };
}
