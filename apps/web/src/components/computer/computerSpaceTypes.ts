/**
 * Shared types for the Computer Space viewer, transport, codec, and input layers.
 * Designed so the backend wire framing can snap into `computerSpaceCodec.ts` without
 * modifying React viewer components.
 */

export type ComputerSpaceConfigState = "configured" | "unconfigured" | "unavailable";

export interface ComputerSpaceResolution {
  readonly width: number;
  readonly height: number;
}

export interface ComputerSpaceStatusResponse {
  readonly state: ComputerSpaceConfigState;
  readonly spaceId?: string;
  readonly name?: string;
  readonly codec?: string;
  readonly resolution?: ComputerSpaceResolution;
  readonly message?: string;
  readonly wsPath?: string;
  readonly webrtc?: boolean;
}

export interface ComputerSpaceMetadata {
  readonly spaceId?: string;
  readonly name?: string;
  readonly codec?: string;
  readonly resolution?: ComputerSpaceResolution;
}

export type ComputerSpaceConnectionPhase =
  | "unconfigured"
  | "connecting"
  | "live"
  | "reconnecting"
  | "error";

export interface ComputerSpaceStreamStats {
  readonly width: number;
  readonly height: number;
  readonly fps: number;
  readonly latencyMs: number | null;
  readonly codec: string | null;
  readonly frameCount: number;
}

export type ComputerMouseButton = "left" | "middle" | "right" | "back" | "forward";

export interface ComputerKeyModifiers {
  readonly ctrl: boolean;
  readonly alt: boolean;
  readonly shift: boolean;
  readonly meta: boolean;
}

export type ComputerSpaceInputEvent =
  | {
      readonly type: "pointer_move";
      readonly x: number;
      readonly y: number;
      readonly buttons?: number;
    }
  | {
      readonly type: "pointer_down";
      readonly x: number;
      readonly y: number;
      readonly button: ComputerMouseButton;
      readonly clickCount?: number;
      readonly modifiers?: ComputerKeyModifiers;
    }
  | {
      readonly type: "pointer_up";
      readonly x: number;
      readonly y: number;
      readonly button: ComputerMouseButton;
      readonly modifiers?: ComputerKeyModifiers;
    }
  | {
      readonly type: "wheel";
      readonly x: number;
      readonly y: number;
      readonly deltaX: number;
      readonly deltaY: number;
      readonly deltaMode?: "pixel" | "line" | "page";
      readonly modifiers?: ComputerKeyModifiers;
    }
  | {
      readonly type: "key_down";
      readonly key: string;
      readonly code: string;
      readonly modifiers: ComputerKeyModifiers;
      readonly repeat: boolean;
      readonly text?: string;
    }
  | {
      readonly type: "key_up";
      readonly key: string;
      readonly code: string;
      readonly modifiers: ComputerKeyModifiers;
    }
  | {
      readonly type: "text";
      readonly text: string;
    }
  | {
      readonly type: "request_keyframe";
    }
  | {
      readonly type: "resize_hint";
      readonly width: number;
      readonly height: number;
      readonly dpr?: number;
    }
  | {
      readonly type: "ping";
      readonly ts: number;
    };

export type ComputerSpaceWireFrame =
  | {
      readonly kind: "video-chunk";
      readonly codec: "h264" | "vp8";
      readonly keyframe: boolean;
      readonly timestampUs: number;
      readonly data: Uint8Array;
      readonly sequence?: number;
      readonly width?: number;
      readonly height?: number;
      readonly sentAtMs?: number;
    }
  | {
      readonly kind: "image";
      readonly mimeType: "image/jpeg" | "image/png" | "image/webp";
      readonly data: Uint8Array;
      readonly width?: number;
      readonly height?: number;
      readonly sentAtMs?: number;
    }
  | {
      readonly kind: "raw-rgba";
      readonly width: number;
      readonly height: number;
      readonly data: Uint8ClampedArray;
      readonly sentAtMs?: number;
    };

export interface ComputerSpaceDecodedFrame {
  readonly source: VideoFrame | ImageBitmap | ImageData | HTMLCanvasElement | HTMLVideoElement;
  readonly width: number;
  readonly height: number;
  readonly codec: string;
  readonly sequence?: number;
  readonly sentAtMs?: number;
  readonly close?: () => void;
}

export interface ComputerSpaceTransportCallbacks {
  readonly onPhaseChange: (phase: ComputerSpaceConnectionPhase, detail?: string) => void;
  readonly onFrame: (frame: ComputerSpaceDecodedFrame) => void;
  readonly onMetadata?: (metadata: ComputerSpaceMetadata) => void;
  readonly onLatency?: (latencyMs: number) => void;
  readonly onUnauthorized?: () => void;
}

export interface ComputerSpaceTransport {
  connect(callbacks: ComputerSpaceTransportCallbacks): void;
  disconnect(): void;
  reconnect(): void;
  sendInput(event: ComputerSpaceInputEvent): boolean;
  /** Lets go of every held key and button, for when the viewer loses focus. */
  releaseInput?(): void;
}
