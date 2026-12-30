// @effect-diagnostics globalTimers:off -- Plain Node livekit-agent publisher, not an Effect runtime.
import {
  COMPUTER_SPACE_LIVEKIT_TOPICS,
  type ComputerSpaceGeometry,
  type ComputerSpaceLiveKitStatePacket,
} from "@t3tools/contracts";
import {
  LocalVideoTrack,
  RoomEvent,
  TrackPublishOptions,
  TrackSource,
  VideoCodec,
  VideoFrame,
  VideoSource,
} from "@livekit/rtc-node";
import {
  createDesktopDataChannelRouter,
  encodeDesktopPacket,
  type DesktopLatencySample,
} from "./desktopDataChannel.ts";
import type {
  DesktopActionExecutor,
  DesktopFrameCapture,
  DesktopInputAdapter,
  DesktopStateReader,
} from "./hyprlandDesktopAdapter.ts";

export interface DesktopPublisherLocalParticipant {
  publishTrack(
    track: LocalVideoTrack,
    options: TrackPublishOptions,
  ): Promise<{ readonly sid?: string }>;
  unpublishTrack(trackSid: string): Promise<void>;
  publishData(
    payload: Uint8Array,
    options: { readonly reliable: boolean; readonly topic: string },
  ): Promise<void>;
}

export interface DesktopPublisherRoom {
  readonly localParticipant: DesktopPublisherLocalParticipant;
  on(
    event: typeof RoomEvent.DataReceived,
    listener: (
      payload: Uint8Array,
      participant: { readonly identity?: string } | undefined,
      kind: unknown,
      topic?: string,
    ) => void,
  ): unknown;
  off(
    event: typeof RoomEvent.DataReceived,
    listener: (
      payload: Uint8Array,
      participant: { readonly identity?: string } | undefined,
      kind: unknown,
      topic?: string,
    ) => void,
  ): unknown;
}

export interface DesktopVideoSink {
  readonly publish: () => Promise<string | undefined>;
  readonly capture: (frame: {
    readonly data: Uint8Array;
    readonly width: number;
    readonly height: number;
    readonly bufferType: number;
  }) => void;
  readonly close: (trackSid?: string) => Promise<void>;
}

/** Wraps `@livekit/rtc-node` `VideoSource` + `LocalVideoTrack` as one `SOURCE_SCREENSHARE` track. */
export function createLiveKitScreenShareSink(options: {
  readonly room: DesktopPublisherRoom;
  readonly width: number;
  readonly height: number;
  readonly trackName?: string;
  readonly videoCodec?: VideoCodec;
}): DesktopVideoSink {
  const source = new VideoSource(options.width, options.height);
  const track = LocalVideoTrack.createVideoTrack(options.trackName ?? "omarchy-desktop", source);
  const publishOptions = new TrackPublishOptions();
  publishOptions.source = TrackSource.SOURCE_SCREENSHARE;
  publishOptions.videoCodec = options.videoCodec ?? VideoCodec.H264;

  return {
    async publish() {
      const publication = await options.room.localParticipant.publishTrack(track, publishOptions);
      return publication.sid;
    },
    capture(frame) {
      source.captureFrame(new VideoFrame(frame.data, frame.width, frame.height, frame.bufferType));
    },
    async close(trackSid) {
      if (trackSid) {
        await options.room.localParticipant.unpublishTrack(trackSid).catch(() => undefined);
      }
      await source.close();
    },
  };
}

export interface OmarchyDesktopPublisherOptions {
  readonly room: DesktopPublisherRoom;
  readonly capture: DesktopFrameCapture;
  readonly stateReader: DesktopStateReader;
  readonly inputAdapter: DesktopInputAdapter;
  readonly actionExecutor: DesktopActionExecutor;
  /** Must fail closed: returns true ONLY for participants authorized to operate the VM. */
  readonly canOperate: (senderIdentity: string) => boolean;
  /** Injectable sink for tests or alternate native pipelines (PipeWire/VA-API). */
  readonly videoSink?: DesktopVideoSink;
  readonly fps?: number;
  readonly statePollMs?: number;
  readonly stateHeartbeatMs?: number;
  readonly now?: () => number;
  readonly onLatencySample?: (sample: DesktopLatencySample) => void;
  readonly onError?: (stage: "capture" | "state" | "input" | "action", error: unknown) => void;
  readonly onStateChange?: (state: ComputerSpaceLiveKitStatePacket) => void;
}

export interface OmarchyDesktopPublisher {
  readonly start: () => Promise<void>;
  readonly stop: () => Promise<void>;
  readonly getGeometry: () => ComputerSpaceGeometry;
  readonly getLatestState: () => ComputerSpaceLiveKitStatePacket | null;
  readonly captureOnce: () => Promise<boolean>;
  readonly publishStateOnce: (force?: boolean) => Promise<boolean>;
}

const stateFingerprint = (state: ComputerSpaceLiveKitStatePacket): string =>
  JSON.stringify({
    workspace: state.workspace,
    geometry: state.geometry,
    activeWindowId: state.activeWindowId,
    windows: state.windows,
  });

/**
 * Publishes one `SOURCE_SCREENSHARE` track plus `desktop.state` snapshots and routes
 * `desktop.*` DataChannel inputs through fail-closed `canOperate` gating.
 */
export function createOmarchyDesktopPublisher(
  options: OmarchyDesktopPublisherOptions,
): OmarchyDesktopPublisher {
  const fps = Math.max(1, Math.min(60, Math.round(options.fps ?? 15)));
  const statePollMs = Math.max(100, options.statePollMs ?? 500);
  const stateHeartbeatMs = Math.max(100, options.stateHeartbeatMs ?? 5000);
  const now = options.now ?? (() => Date.now());

  const videoSink =
    options.videoSink ??
    createLiveKitScreenShareSink({
      room: options.room,
      width: options.capture.width,
      height: options.capture.height,
    });

  let publication: Promise<string | undefined> | undefined;
  let closing: Promise<void> | undefined;
  const abortController = new AbortController();
  let captureTimer: ReturnType<typeof setInterval> | undefined;
  let stateTimer: ReturnType<typeof setInterval> | undefined;
  let captureInFlight = false;
  let stateInFlight = false;
  let latestState: ComputerSpaceLiveKitStatePacket | null = null;
  let lastFingerprint = "";
  let lastPublishedAt = 0;

  const router = createDesktopDataChannelRouter({
    canOperate: options.canOperate,
    now,
    ...(options.onLatencySample ? { onLatencySample: options.onLatencySample } : {}),
    onPointer(packet) {
      void options.inputAdapter.applyPointer(packet).catch((error) => {
        options.onError?.("input", error);
      });
    },
    onInput(packet) {
      void options.inputAdapter.applyInputEvents(packet.events).catch((error) => {
        options.onError?.("input", error);
      });
    },
    onAction(packet) {
      void options.actionExecutor
        .execute(packet.action, abortController.signal)
        .then((result) => {
          if (!result.ok) {
            options.onError?.("action", new Error(result.error ?? "Desktop action refused."));
          }
        })
        .catch((error) => {
          options.onError?.("action", error);
        });
    },
  });

  const handleDataReceived = (
    payload: Uint8Array,
    participant: { readonly identity?: string } | undefined,
    _kind: unknown,
    topic?: string,
  ) => {
    const senderIdentity = participant?.identity?.trim();
    if (!senderIdentity) {
      // Fail closed on anonymous/missing participant identity.
      return;
    }
    router.dispatch(payload, senderIdentity, topic);
  };

  const captureOnce = async (): Promise<boolean> => {
    if (captureInFlight || abortController.signal.aborted) return false;
    captureInFlight = true;
    try {
      const frame = await options.capture.captureFrame(abortController.signal);
      if (abortController.signal.aborted) return false;
      videoSink.capture(frame);
      return true;
    } catch (error) {
      if (!abortController.signal.aborted) options.onError?.("capture", error);
      return false;
    } finally {
      captureInFlight = false;
    }
  };

  const publishStateOnce = async (force = false): Promise<boolean> => {
    if (stateInFlight || abortController.signal.aborted) return false;
    stateInFlight = true;
    try {
      const state = await options.stateReader.readState(abortController.signal);
      if (abortController.signal.aborted) return false;
      latestState = state;
      options.onStateChange?.(state);
      const fingerprint = stateFingerprint(state);
      const timestamp = now();
      if (
        !force &&
        fingerprint === lastFingerprint &&
        timestamp - lastPublishedAt < stateHeartbeatMs
      ) {
        return false;
      }
      const bytes = encodeDesktopPacket(COMPUTER_SPACE_LIVEKIT_TOPICS.state, state);
      await options.room.localParticipant.publishData(bytes, {
        reliable: true,
        topic: COMPUTER_SPACE_LIVEKIT_TOPICS.state,
      });
      lastFingerprint = fingerprint;
      lastPublishedAt = timestamp;
      return true;
    } catch (error) {
      if (!abortController.signal.aborted) options.onError?.("state", error);
      return false;
    } finally {
      stateInFlight = false;
    }
  };

  const close = async () => {
    abortController.abort();
    clearInterval(captureTimer);
    clearInterval(stateTimer);
    options.room.off(RoomEvent.DataReceived, handleDataReceived);
    const sid = await publication?.catch(() => undefined);
    try {
      await videoSink.close(sid);
    } finally {
      await options.capture.close?.();
    }
  };

  const stop = () => (closing ??= close());

  return {
    async start() {
      if (abortController.signal.aborted) throw new Error("Desktop publisher is closed.");
      if (publication) return;
      try {
        publication = videoSink.publish();
        await publication;
      } catch (error) {
        await stop();
        throw error;
      }
      if (abortController.signal.aborted) return;
      options.room.on(RoomEvent.DataReceived, handleDataReceived);
      await publishStateOnce(true);
      await captureOnce();
      if (abortController.signal.aborted) return;
      captureTimer = setInterval(
        () => {
          void captureOnce();
        },
        Math.round(1000 / fps),
      );
      stateTimer = setInterval(() => {
        void publishStateOnce(false);
      }, statePollMs);
    },
    stop,
    getGeometry() {
      return (
        latestState?.geometry ?? {
          width_px: options.capture.width,
          height_px: options.capture.height,
        }
      );
    },
    getLatestState() {
      return latestState;
    },
    captureOnce,
    publishStateOnce,
  };
}
