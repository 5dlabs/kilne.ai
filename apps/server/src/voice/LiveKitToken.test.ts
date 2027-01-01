// oxlint-disable-next-line effecttsgo/node-builtin-import -- Effect's Crypto has no createHmac.
import * as NodeCrypto from "node:crypto";
import { describe, expect, it } from "vite-plus/test";
import {
  createLiveKitRoomCredentials,
  LIVEKIT_VOICE_INPUT_TRACK,
  LIVEKIT_VOICE_OUTPUT_TRACK,
  mintLiveKitAccessToken,
} from "./LiveKitToken.ts";

function verifyHs256Jwt(token: string, secret: string) {
  const parts = token.split(".");
  expect(parts).toHaveLength(3);
  const [headerB64, payloadB64, signature] = parts as [string, string, string];
  const expectedSig = NodeCrypto.createHmac("sha256", secret)
    .update(`${headerB64}.${payloadB64}`)
    .digest("base64url");
  expect(signature).toBe(expectedSig);
  return {
    header: JSON.parse(Buffer.from(headerB64, "base64url").toString("utf8")),
    payload: JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf8")),
  };
}

describe("LiveKitToken", () => {
  it("signs a short-lived room-scoped HS256 access token with microphone-only publish grants", () => {
    const token = mintLiveKitAccessToken({
      apiKey: "APIKeyFixture",
      apiSecret: "APISecretFixtureValue",
      room: "t3-voice-room-1",
      identity: "t3-browser-1",
      ttlSeconds: 90,
      nowSeconds: 1_700_000_000,
    });

    const { header, payload } = verifyHs256Jwt(token, "APISecretFixtureValue");
    expect(header).toEqual({ alg: "HS256", typ: "JWT" });
    expect(payload).toMatchObject({
      iss: "APIKeyFixture",
      sub: "t3-browser-1",
      nbf: 1_699_999_995,
      exp: 1_700_000_090,
      video: {
        roomJoin: true,
        room: "t3-voice-room-1",
        roomCreate: false,
        roomAdmin: false,
        roomRecord: false,
        hidden: false,
        recorder: false,
        canPublish: true,
        canSubscribe: true,
        canPublishData: false,
        canPublishSources: ["microphone"],
      },
    });
    expect(payload.roomConfig).toBeUndefined();
    expect(typeof payload.jti).toBe("string");
  });

  it("creates unique room credentials with matching room and distinct browser/peer identities", () => {
    const first = createLiveKitRoomCredentials({
      apiKey: "APIKeyFixture",
      apiSecret: "APISecretFixtureValue",
      nowSeconds: 1_700_000_000,
    });
    const second = createLiveKitRoomCredentials({
      apiKey: "APIKeyFixture",
      apiSecret: "APISecretFixtureValue",
      nowSeconds: 1_700_000_000,
    });

    expect(first.room).not.toBe(second.room);
    expect(first.browserIdentity).not.toBe(first.peerIdentity);
    expect(first.inputTrack).toBe(LIVEKIT_VOICE_INPUT_TRACK);
    expect(first.outputTrack).toBe(LIVEKIT_VOICE_OUTPUT_TRACK);

    const browserClaims = verifyHs256Jwt(first.browserToken, "APISecretFixtureValue").payload;
    const peerClaims = verifyHs256Jwt(first.peerToken, "APISecretFixtureValue").payload;
    expect(browserClaims.video.room).toBe(first.room);
    expect(peerClaims.video.room).toBe(first.room);
    expect(browserClaims.sub).toBe(first.browserIdentity);
    expect(peerClaims.sub).toBe(first.peerIdentity);
  });
});
