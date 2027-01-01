import { msg } from "gt-react";
import { m } from "~/i18n/messages";
import { COMPUTER_SPACE_REVOKED_CLOSE_CODE } from "@t3tools/contracts";

import { type ComputerSpaceAccess, withComputerSpaceQuery } from "~/state/computerSpace";

import {
  type ComputerSpaceFrameDecoder,
  type ComputerSpaceFrameDecoderOptions,
  createComputerSpaceFrameDecoder,
  parseWireMessage,
  serializeInputEvent,
} from "./computerSpaceCodec";
import { toWireInputEvent } from "./computerSpaceRcdpInput";
import {
  type ComputerSpaceWebRtcSession,
  type ConnectComputerSpaceRoom,
  openComputerSpaceWebRtcSession,
} from "./computerSpaceWebRtcSession";
import type {
  ComputerSpaceInputEvent,
  ComputerSpaceMetadata,
  ComputerSpaceStatusResponse,
  ComputerSpaceTransport,
  ComputerSpaceTransportCallbacks,
} from "./computerSpaceTypes";

const DEFAULT_PING_INTERVAL_MS = 5_000;
const DEFAULT_INITIAL_BACKOFF_MS = 1_000;
const DEFAULT_MAX_BACKOFF_MS = 10_000;
const DEFAULT_MAX_RECONNECT_ATTEMPTS = 5;
const DEFAULT_MAX_UNAUTHORIZED_RETRIES = 2;
const WS_OPEN_STATE = 1;

export interface ComputerSpaceTransportOptions {
  readonly fetchImpl?: typeof globalThis.fetch;
  readonly WebSocketImpl?: typeof globalThis.WebSocket;
  readonly pingIntervalMs?: number;
  readonly initialBackoffMs?: number;
  readonly maxBackoffMs?: number;
  readonly maxReconnectAttempts?: number;
  readonly maxUnauthorizedRetries?: number;
  readonly decoderFactory?: (
    options: ComputerSpaceFrameDecoderOptions,
  ) => ComputerSpaceFrameDecoder;
  /** Loaded only when the server offers WebRTC, so other viewers never fetch the LiveKit client. */
  readonly loadWebRtcRoom?: () => Promise<ConnectComputerSpaceRoom>;
  /** The document the viewer is rendered in, which differs from the global one in a popout. */
  readonly ownerDocument?: () => Document;
}

const loadLiveKitRoom = () =>
  import("./computerSpaceLiveKitRoom").then((module) => module.connectComputerSpaceLiveKitRoom);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readOptionalMessage(body: unknown): string | undefined {
  if (!isRecord(body)) return undefined;
  if (typeof body.message === "string" && body.message.trim().length > 0) {
    return body.message.trim();
  }
  if (typeof body.error === "string" && body.error.trim().length > 0) {
    return body.error.trim();
  }
  return undefined;
}

function parseStatusResponse(body: unknown): ComputerSpaceStatusResponse | null {
  if (!isRecord(body)) return null;
  const state =
    body.state ??
    (body.health === "ok"
      ? "configured"
      : body.health === "not-configured"
        ? "unconfigured"
        : body.health === "unreachable" || body.health === "unauthorized"
          ? "unavailable"
          : undefined);
  if (state !== "configured" && state !== "unconfigured" && state !== "unavailable") {
    return null;
  }

  const spaceId = typeof body.spaceId === "string" ? body.spaceId : undefined;
  const name = typeof body.name === "string" ? body.name : undefined;
  const codec = typeof body.codec === "string" ? body.codec : undefined;
  const message = readOptionalMessage(body);
  const wsPath =
    typeof body.wsPath === "string" && body.wsPath.length > 0 ? body.wsPath : undefined;

  let resolution: { readonly width: number; readonly height: number } | undefined;
  if (
    isRecord(body.resolution) &&
    typeof body.resolution.width === "number" &&
    typeof body.resolution.height === "number" &&
    body.resolution.width > 0 &&
    body.resolution.height > 0
  ) {
    resolution = {
      width: Math.round(body.resolution.width),
      height: Math.round(body.resolution.height),
    };
  }

  return {
    state,
    ...(spaceId !== undefined ? { spaceId } : {}),
    ...(name !== undefined ? { name } : {}),
    ...(codec !== undefined ? { codec } : {}),
    ...(resolution !== undefined ? { resolution } : {}),
    ...(message !== undefined ? { message } : {}),
    ...(wsPath !== undefined ? { wsPath } : {}),
    ...(body.webrtc === true ? { webrtc: true } : {}),
    ...(isRecord(body.target) && typeof body.target.id === "string"
      ? { spaceId: body.target.id }
      : {}),
    ...(isRecord(body.target) && typeof body.target.label === "string"
      ? { name: body.target.label }
      : {}),
    ...(body.health === "unauthorized"
      ? { message: m(msg("Computer Space authorization failed.")) }
      : {}),
    ...(body.health === "unreachable" ? { message: m(msg("Computer Space is unreachable.")) } : {}),
  };
}

function resolveMediaWebSocketUrl(access: ComputerSpaceAccess, wsPath?: string): string {
  if (!wsPath) {
    return withComputerSpaceQuery(access.mediaWsUrl, access.query);
  }
  if (/^wss?:\/\//i.test(wsPath)) {
    return withComputerSpaceQuery(wsPath, access.query);
  }
  if (/^https?:\/\//i.test(wsPath)) {
    return withComputerSpaceQuery(wsPath.replace(/^http/i, "ws"), access.query);
  }
  // Resolve relative wsPath against the absolute environment WebSocket origin — never pass relative URLs.
  const baseAsHttp = access.wsBaseUrl.replace(/^ws/i, "http");
  const resolved = new URL(wsPath, baseAsHttp.endsWith("/") ? baseAsHttp : `${baseAsHttp}/`)
    .toString()
    .replace(/^http/i, "ws");
  return withComputerSpaceQuery(resolved, access.query);
}

function buildMetadataFromStatus(status: ComputerSpaceStatusResponse): ComputerSpaceMetadata {
  return {
    ...(status.spaceId !== undefined ? { spaceId: status.spaceId } : {}),
    ...(status.name !== undefined ? { name: status.name } : {}),
    ...(status.codec !== undefined ? { codec: status.codec } : {}),
    ...(status.resolution !== undefined ? { resolution: status.resolution } : {}),
  };
}

export function createDefaultComputerSpaceTransport(
  accessOrGetter: ComputerSpaceAccess | null | (() => ComputerSpaceAccess | null),
  options: ComputerSpaceTransportOptions = {},
): ComputerSpaceTransport {
  const resolveAccess = () =>
    typeof accessOrGetter === "function" ? accessOrGetter() : accessOrGetter;
  const fetchFn = options.fetchImpl ?? globalThis.fetch;
  const WebSocketCtor = options.WebSocketImpl ?? globalThis.WebSocket;
  const pingIntervalMs = options.pingIntervalMs ?? DEFAULT_PING_INTERVAL_MS;
  const initialBackoffMs = options.initialBackoffMs ?? DEFAULT_INITIAL_BACKOFF_MS;
  const maxBackoffMs = options.maxBackoffMs ?? DEFAULT_MAX_BACKOFF_MS;
  const maxReconnectAttempts = Math.max(
    0,
    options.maxReconnectAttempts ?? DEFAULT_MAX_RECONNECT_ATTEMPTS,
  );
  const maxUnauthorizedRetries = Math.max(
    0,
    options.maxUnauthorizedRetries ?? DEFAULT_MAX_UNAUTHORIZED_RETRIES,
  );
  const createDecoder = options.decoderFactory ?? createComputerSpaceFrameDecoder;

  let callbacks: ComputerSpaceTransportCallbacks | null = null;
  let disconnected = true;
  let stopReconnecting = false;
  let backoffAttempt = 0;
  let unauthorizedAttempts = 0;
  let fetchAbortController: AbortController | null = null;
  let socket: WebSocket | null = null;
  let decoder: ComputerSpaceFrameDecoder | null = null;
  let pingTimer: ReturnType<typeof setInterval> | null = null;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let webRtcSession: ComputerSpaceWebRtcSession | null = null;
  /** Set once WebRTC fails, so automatic retries stay on the relay until the user reconnects. */
  let webRtcFailed = false;
  let inputSequence = 0;
  let inputAllowed = false;
  let frameWidth = 1;
  let frameHeight = 1;

  const clearTimers = () => {
    if (pingTimer !== null) {
      clearInterval(pingTimer);
      pingTimer = null;
    }
    if (reconnectTimer !== null) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
  };

  const teardownActiveConnection = () => {
    clearTimers();
    if (fetchAbortController !== null) {
      fetchAbortController.abort();
      fetchAbortController = null;
    }
    inputAllowed = false;
    if (webRtcSession !== null) {
      webRtcSession.close();
      webRtcSession = null;
    }
    if (socket !== null) {
      const current = socket;
      socket = null;
      current.onopen = null;
      current.onmessage = null;
      current.onerror = null;
      current.onclose = null;
      try {
        current.close();
      } catch {
        // Ignore close errors on already-closed sockets.
      }
    }
    if (decoder !== null) {
      decoder.close();
      decoder = null;
    }
  };

  const sendRawEvent = (event: ComputerSpaceInputEvent): boolean => {
    if (socket === null || socket.readyState !== WS_OPEN_STATE) {
      return false;
    }
    try {
      if (event.type === "request_keyframe") {
        socket.send(JSON.stringify({ type: "request_keyframe", payload: {} }));
      } else if (event.type === "ping") {
        socket.send(JSON.stringify({ type: "get_stats", payload: {} }));
      } else if (event.type === "resize_hint") {
        return false;
      } else {
        if (!inputAllowed) return false;
        const wireEvent = toWireInputEvent(event, { width: frameWidth, height: frameHeight });
        if (wireEvent === null) return false;
        socket.send(
          serializeInputEvent({
            type: "interactive_input",
            payload: {
              first_sequence: inputSequence++,
              events: [wireEvent],
            },
          }),
        );
      }
      return true;
    } catch {
      return false;
    }
  };

  const scheduleReconnect = (detail: string, exhaustedDetail?: string) => {
    if (disconnected || stopReconnecting || callbacks === null) return;
    if (backoffAttempt >= maxReconnectAttempts) {
      stopReconnecting = true;
      callbacks.onPhaseChange(
        "error",
        exhaustedDetail ?? `${detail} Retry limit reached (${maxReconnectAttempts} attempts).`,
      );
      return;
    }
    const delayMs = Math.min(initialBackoffMs * 2 ** backoffAttempt, maxBackoffMs);
    backoffAttempt += 1;
    callbacks.onPhaseChange("reconnecting", detail);
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      if (disconnected || stopReconnecting) return;
      void startAttempt(true);
    }, delayMs);
  };

  const handleUnauthorizedFailure = (
    activeCallbacks: ComputerSpaceTransportCallbacks,
    detail: string,
    terminalError: string,
  ) => {
    if (unauthorizedAttempts >= maxUnauthorizedRetries) {
      stopReconnecting = true;
      activeCallbacks.onPhaseChange("error", terminalError);
      return;
    }
    unauthorizedAttempts += 1;
    activeCallbacks.onUnauthorized?.();
    scheduleReconnect(detail, terminalError);
  };

  const handleParsedPayload = (payload: string | ArrayBuffer | Uint8Array) => {
    if (disconnected || callbacks === null) return;
    const message = parseWireMessage(payload);
    if (message === null) return;

    switch (message.type) {
      case "frame":
        decoder?.decode(message.frame);
        break;
      case "metadata":
        callbacks.onMetadata?.(message.metadata);
        break;
      case "pong": {
        const rtt = Math.max(0, Math.round(Date.now() - message.ts));
        callbacks.onLatency?.(rtt);
        break;
      }
      case "status":
        if (message.metadata) {
          callbacks.onMetadata?.(message.metadata);
        }
        if (message.state === "unconfigured") {
          stopReconnecting = true;
          teardownActiveConnection();
          callbacks.onPhaseChange(
            "unconfigured",
            message.message ?? "Computer Space is not configured on this environment.",
          );
        } else if (message.state === "unavailable") {
          stopReconnecting = true;
          teardownActiveConnection();
          callbacks.onPhaseChange(
            "error",
            message.message ?? "Computer Space is currently unavailable.",
          );
        } else if (message.phase !== undefined) {
          callbacks.onPhaseChange(message.phase, message.message);
        }
        break;
      case "error":
        callbacks.onPhaseChange("error", message.message);
        break;
      case "unknown":
        break;
    }
  };

  const openWebSocket = (wsUrl: string) => {
    if (disconnected || callbacks === null) return;
    const activeCallbacks = callbacks;

    decoder = createDecoder({
      onFrame: (frame) => {
        if (disconnected) {
          frame.close?.();
          return;
        }
        frameWidth = frame.width;
        frameHeight = frame.height;
        if (frame.sequence !== undefined && socket?.readyState === WS_OPEN_STATE) {
          try {
            socket.send(
              JSON.stringify({ type: "frame_ack", payload: { sequence: frame.sequence } }),
            );
          } catch {
            /* The close handler will reconnect if the socket has gone away. */
          }
        }
        activeCallbacks.onFrame(frame);
      },
      onError: () => {
        // Request a fresh keyframe on decode errors so the stream self-heals.
        sendRawEvent({ type: "request_keyframe" });
      },
    });

    let ws: WebSocket;
    try {
      ws = new WebSocketCtor(wsUrl, "rcdp.v2");
    } catch (err) {
      const detail = err instanceof Error ? err.message : "Failed to open Computer Space stream.";
      scheduleReconnect(detail);
      return;
    }

    ws.binaryType = "arraybuffer";
    socket = ws;

    ws.onopen = () => {
      if (disconnected || socket !== ws) return;
      backoffAttempt = 0;
      unauthorizedAttempts = 0;
      activeCallbacks.onPhaseChange("live");
      sendRawEvent({ type: "request_keyframe" });
      if (pingIntervalMs > 0) {
        pingTimer = setInterval(() => {
          sendRawEvent({ type: "ping", ts: Date.now() });
        }, pingIntervalMs);
      }
    };

    ws.onmessage = (event: MessageEvent) => {
      if (disconnected || socket !== ws) return;
      const data: unknown = event.data;
      if (typeof data === "string") {
        try {
          const parsed: unknown = JSON.parse(data);
          if (isRecord(parsed) && parsed.type === "session_opened" && isRecord(parsed.payload)) {
            inputAllowed =
              parsed.payload.policy === "allow_activation" ||
              parsed.payload.policy === "ALLOW_ACTIVATION";
            const geometry = parsed.payload.geometry;
            if (
              isRecord(geometry) &&
              typeof geometry.width_px === "number" &&
              typeof geometry.height_px === "number"
            ) {
              frameWidth = geometry.width_px;
              frameHeight = geometry.height_px;
            }
          }
        } catch {
          /* Ignore non-JSON stream messages. */
        }
      }
      if (typeof data === "string" || data instanceof ArrayBuffer) {
        handleParsedPayload(data);
        return;
      }
      if (data instanceof Uint8Array) {
        handleParsedPayload(data);
        return;
      }
      if (typeof Blob !== "undefined" && data instanceof Blob) {
        void data.arrayBuffer().then((buffer) => {
          if (!disconnected && socket === ws) {
            handleParsedPayload(buffer);
          }
        });
      }
    };

    ws.onerror = () => {
      // Close handler manages reconnect scheduling cleanly.
    };

    ws.onclose = (event: CloseEvent) => {
      if (socket === ws) {
        socket = null;
      }
      if (pingTimer !== null) {
        clearInterval(pingTimer);
        pingTimer = null;
      }
      if (decoder !== null) {
        decoder.reset();
      }
      if (disconnected || stopReconnecting) return;

      if (event.code === 4403) {
        stopReconnecting = true;
        activeCallbacks.onPhaseChange(
          "error",
          event.reason.trim() || "Computer Space access was denied (code 4403).",
        );
        return;
      }
      if (event.code === 4401) {
        handleUnauthorizedFailure(
          activeCallbacks,
          "Session credentials expired. Reconnecting...",
          event.reason.trim() || "Computer Space authentication failed (code 4401).",
        );
        return;
      }
      if (event.code === 4503) {
        stopReconnecting = true;
        activeCallbacks.onPhaseChange(
          "unconfigured",
          event.reason.trim() || "Computer Space is unavailable.",
        );
        return;
      }

      const reason =
        event.reason && event.reason.trim().length > 0
          ? event.reason.trim()
          : "Stream connection closed. Reconnecting...";
      scheduleReconnect(reason);
    };
  };

  const openWebRtc = (access: ComputerSpaceAccess) => {
    if (disconnected || callbacks === null) return;
    const activeCallbacks = callbacks;
    const fallBack = () => {
      webRtcFailed = true;
      // Checks status again: a ticket that worked at the start may have expired since.
      void startAttempt(true);
    };
    try {
      webRtcSession = openComputerSpaceWebRtcSession({
        url: withComputerSpaceQuery(`${access.wsBaseUrl}/webrtc`, access.query),
        WebSocketImpl: WebSocketCtor,
        loadRoom: options.loadWebRtcRoom ?? loadLiveKitRoom,
        ownerDocument: options.ownerDocument ?? (() => document),
        onLive: () => {
          backoffAttempt = 0;
          unauthorizedAttempts = 0;
          activeCallbacks.onPhaseChange("live");
        },
        onInterrupted: () => {
          activeCallbacks.onPhaseChange("reconnecting", "Reconnecting to the desktop video...");
        },
        onFrame: (frame) => activeCallbacks.onFrame(frame),
        onEnded: ({ detail, code }) => {
          webRtcSession = null;
          if (disconnected || stopReconnecting) return;
          if (code === 4403) {
            stopReconnecting = true;
            activeCallbacks.onPhaseChange("error", detail);
            return;
          }
          if (code === COMPUTER_SPACE_REVOKED_CLOSE_CODE) {
            handleUnauthorizedFailure(
              activeCallbacks,
              "Session credentials expired. Reconnecting...",
              detail,
            );
            return;
          }
          fallBack();
        },
      });
    } catch {
      fallBack();
    }
  };

  const startAttempt = async (isRetry: boolean) => {
    if (disconnected || callbacks === null) return;
    const activeCallbacks = callbacks;
    const access = resolveAccess();

    if (access === null) {
      stopReconnecting = true;
      activeCallbacks.onPhaseChange("unconfigured", "No active environment connection.");
      return;
    }

    teardownActiveConnection();
    activeCallbacks.onPhaseChange(
      isRetry ? "reconnecting" : "connecting",
      isRetry ? "Reconnecting to Computer Space..." : "Checking Computer Space status...",
    );

    const abortController = new AbortController();
    fetchAbortController = abortController;

    const statusUrl = withComputerSpaceQuery(access.statusUrl, access.query);

    let response: Response;
    try {
      response = await fetchFn(statusUrl, {
        method: "GET",
        credentials: access.credentials ? "include" : "omit",
        headers: { Accept: "application/json" },
        signal: abortController.signal,
      });
    } catch (err) {
      if (disconnected || abortController.signal.aborted) return;
      const detail = err instanceof Error ? err.message : "Network error checking Computer Space.";
      scheduleReconnect(detail);
      return;
    }

    if (disconnected || fetchAbortController !== abortController) return;
    fetchAbortController = null;

    let body: unknown = null;
    try {
      body = await response.json();
    } catch {
      body = null;
    }

    if (disconnected) return;

    if (response.status === 403) {
      stopReconnecting = true;
      activeCallbacks.onPhaseChange(
        "error",
        readOptionalMessage(body) ?? "Computer Space access was denied (HTTP 403).",
      );
      return;
    }

    if (response.status === 401) {
      const serverMessage = readOptionalMessage(body);
      handleUnauthorizedFailure(
        activeCallbacks,
        serverMessage ?? "Refreshing environment credentials...",
        serverMessage
          ? `${serverMessage} (HTTP 401)`
          : "Computer Space authentication failed (HTTP 401).",
      );
      return;
    }

    if (response.status === 404 || response.status === 501) {
      stopReconnecting = true;
      activeCallbacks.onPhaseChange(
        "unconfigured",
        readOptionalMessage(body) ?? "Computer Space is not configured on this environment.",
      );
      return;
    }

    if (!response.ok) {
      stopReconnecting = true;
      activeCallbacks.onPhaseChange(
        "error",
        readOptionalMessage(body) ??
          `Computer Space status check failed (HTTP ${response.status}).`,
      );
      return;
    }

    const status = parseStatusResponse(body);
    if (status === null) {
      stopReconnecting = true;
      activeCallbacks.onPhaseChange(
        "error",
        "Computer Space returned an unexpected status response.",
      );
      return;
    }

    if (status.state === "unconfigured") {
      stopReconnecting = true;
      activeCallbacks.onPhaseChange(
        "unconfigured",
        status.message ?? "Computer Space is not configured on this environment.",
      );
      return;
    }

    if (status.state === "unavailable") {
      stopReconnecting = true;
      activeCallbacks.onPhaseChange(
        "error",
        status.message ?? "Computer Space is currently unavailable.",
      );
      return;
    }

    activeCallbacks.onMetadata?.(buildMetadataFromStatus(status));
    if (status.webrtc === true && !webRtcFailed && typeof RTCPeerConnection !== "undefined") {
      openWebRtc(access);
      return;
    }
    const wsUrl = resolveMediaWebSocketUrl(access, status.wsPath);
    openWebSocket(wsUrl);
  };

  return {
    connect(nextCallbacks) {
      callbacks = nextCallbacks;
      disconnected = false;
      stopReconnecting = false;
      backoffAttempt = 0;
      unauthorizedAttempts = 0;
      inputSequence = 0;
      webRtcFailed = false;
      void startAttempt(false);
    },
    disconnect() {
      disconnected = true;
      stopReconnecting = true;
      teardownActiveConnection();
    },
    reconnect() {
      if (callbacks === null) return;
      disconnected = false;
      stopReconnecting = false;
      backoffAttempt = 0;
      unauthorizedAttempts = 0;
      webRtcFailed = false;
      void startAttempt(false);
    },
    sendInput(event) {
      return webRtcSession !== null ? webRtcSession.sendInput(event) : sendRawEvent(event);
    },
    releaseInput() {
      webRtcSession?.releaseInput();
    },
  };
}
