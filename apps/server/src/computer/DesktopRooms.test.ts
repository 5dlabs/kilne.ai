import { expect, it } from "vite-plus/test";

import { makeDesktopRoom } from "./DesktopRooms.ts";

const claims = (token: string) =>
  JSON.parse(Buffer.from(token.split(".")[1]!, "base64url").toString());

it.each([true, false])("grants data only to an operating viewer (canOperate %s)", (canOperate) => {
  const room = makeDesktopRoom({
    url: "wss://fixture.livekit.cloud",
    apiKey: "key",
    apiSecret: "secret",
    canOperate,
    nowSeconds: 1_700_000_000,
  });
  const viewer = claims(room.viewerToken);
  const publisher = claims(room.publisherToken);
  expect(viewer.sub).toBe(room.viewerIdentity);
  expect(viewer.video).toMatchObject({
    canPublish: false,
    canPublishSources: [],
    canPublishData: canOperate,
    canSubscribe: true,
  });
  expect(publisher.video).toMatchObject({
    canPublish: true,
    canPublishSources: ["screen_share"],
    room: viewer.video.room,
  });
});
