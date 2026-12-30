import { getTranslationsSnapshot, GTProvider } from "gt-react";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement, type ReactElement } from "react";
import { INITIAL_VOICE_CONVERSATION_STATE } from "@t3tools/client-runtime/voice-conversation";
import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { initializeI18n } from "../../i18n/initializeI18n";
import { DEFAULT_LOCALE } from "../../i18n/locales";
import type { VoiceConversationSnapshot } from "../../speech/voiceConversation";
import { VoiceAgentDock } from "./beui/components/premium/voice-agent/voice-agent-dock";
import { VoiceAgentSession } from "./beui/components/premium/voice-agent/voice-agent-session";
import { SuperbotOpenGlyph } from "./SuperbotOpenGlyph";
import {
  dockBackSuperbot,
  getSuperbotAppearance,
  getSuperbotSurfaceSnapshot,
  mapSnapshotToVoiceAgentStatus,
  nextSuperbotVoiceContextSeq,
  popOutSuperbot,
  registerDockFocusTarget,
  registerPopoutHostController,
  resetSuperbotSurfaceStoreForTests,
  resolveSuperbotTransportBadge,
  setSuperbotAppearance,
} from "./superbotSurfaceStore";

afterEach(() => {
  resetSuperbotSurfaceStoreForTests();
});

initializeI18n();
await getTranslationsSnapshot(DEFAULT_LOCALE);

function renderStatic(element: ReactElement): string {
  return renderToStaticMarkup(
    createElement(GTProvider, { locale: DEFAULT_LOCALE, translations: {} }, element),
  );
}

function makeSnapshot(
  overrides: Partial<VoiceConversationSnapshot> = {},
): VoiceConversationSnapshot {
  return {
    ...INITIAL_VOICE_CONVERSATION_STATE,
    environmentId: EnvironmentId.make("env:dev"),
    phase: "live",
    micMuted: false,
    acknowledged: false,
    realtimeTarget: { threadId: ThreadId.make("thread:main"), title: "Superbot Main" },
    transcript: [
      { id: "u1", role: "user", text: "Check the build status.", final: true, timestamp: 1 },
      { id: "a1", role: "assistant", text: "The build is green.", final: true, timestamp: 2 },
    ],
    ...overrides,
  };
}

describe("Superbot Voice Dock & Orb Session surface continuity", () => {
  it("renders Halo Orb in both Voice Dock and standalone Orb Session", () => {
    const dockHtml = renderStatic(
      createElement(VoiceAgentDock, {
        title: "Superbot",
        subtitle: "Thread: Superbot Main",
        status: "listening",
        muted: false,
        showTranscript: true,
        transcript: "You: Check the build status.",
        onStart: () => undefined,
        onEnd: () => undefined,
        onMutedChange: () => undefined,
        onPopOut: () => undefined,
      }),
    );
    expect(dockHtml).toContain('data-slot="voice-agent-dock"');
    expect(dockHtml).toContain('data-appearance="halo"');
    expect(dockHtml).toContain('data-slot="halo-orb-glow"');
    expect(dockHtml).toContain('data-slot="halo-orb-rim"');
    expect(dockHtml).toContain("Pop out Voice Assistant");
    expect(dockHtml).toContain('aria-label="End call"');
    expect(dockHtml).not.toContain(">Stop</span>");

    const sessionHtml = renderStatic(
      createElement(VoiceAgentSession, {
        title: "Superbot",
        subtitle: "Talking in Superbot Main",
        status: "speaking",
        muted: false,
        transcriptItems: [
          { id: "u1", role: "user", text: "Check the build status.", status: "final" },
          { id: "a1", role: "assistant", text: "The build is green.", status: "final" },
        ],
        onStart: () => undefined,
        onEnd: () => undefined,
        onMutedChange: () => undefined,
        onInterrupt: () => undefined,
        onDockBack: () => undefined,
        onSendText: () => undefined,
      }),
    );
    expect(sessionHtml).toContain('data-slot="voice-agent-session"');
    expect(sessionHtml).toContain('data-appearance="halo"');
    expect(sessionHtml).toContain('data-slot="halo-orb-glow"');
    expect(sessionHtml).toContain('aria-label="Dock back into Kilne"');
    expect(sessionHtml).toContain('aria-label="Stop speaking"');
    expect(sessionHtml).toContain('aria-label="End call"');
    expect(sessionHtml).not.toContain(">Dock back</span>");
    expect(sessionHtml).not.toContain(">Stop speaking</span>");
    expect(sessionHtml).not.toContain(">End call</span>");
    expect(sessionHtml).toContain("Check the build status.");
    expect(sessionHtml).toContain("The build is green.");
    expect(sessionHtml).toContain('aria-label="Send a text message to Kilne"');

    const idleSessionHtml = renderStatic(
      createElement(VoiceAgentSession, {
        title: "Superbot",
        status: "idle",
        onStart: () => undefined,
        onEnd: () => undefined,
        onDockBack: () => undefined,
      }),
    );
    expect(idleSessionHtml).toContain('aria-label="Talk"');
    expect(idleSessionHtml).not.toContain('title="');
    expect(idleSessionHtml).not.toContain(">Talk</span>");

    const openGlyphHtml = renderToStaticMarkup(createElement(SuperbotOpenGlyph));
    expect(openGlyphHtml).toContain('data-slot="superbot-open-glyph"');
    expect(openGlyphHtml).toContain('data-glyph="superbot-01-open"');
    expect(openGlyphHtml).toContain('aria-hidden="true"');
  });

  it("maps live, speaking, thinking, connecting, error, and ended snapshots accurately", () => {
    expect(mapSnapshotToVoiceAgentStatus(null)).toBe("idle");
    expect(mapSnapshotToVoiceAgentStatus(makeSnapshot({ phase: "connecting" }))).toBe("connecting");
    expect(mapSnapshotToVoiceAgentStatus(makeSnapshot({ phase: "live" }))).toBe("listening");
    expect(mapSnapshotToVoiceAgentStatus(makeSnapshot({ phase: "live", acknowledged: true }))).toBe(
      "thinking",
    );
    expect(
      mapSnapshotToVoiceAgentStatus(
        makeSnapshot({
          phase: "live",
          speaking: { text: "Reading logs...", priority: "reply" },
        }),
      ),
    ).toBe("speaking");
    expect(mapSnapshotToVoiceAgentStatus(makeSnapshot({ phase: "failed" }))).toBe("error");
    expect(mapSnapshotToVoiceAgentStatus(makeSnapshot({ phase: "ended" }))).toBe("ended");
  });

  it("transfers active surface cleanly across rapid Pop out and Dock back transitions without duplicating ownership and restores keyboard focus", async () => {
    const dockFocus = vi.fn();
    const openOrFocus = vi.fn();
    const focus = vi.fn();
    registerDockFocusTarget(dockFocus);
    registerPopoutHostController({ openOrFocus, focus });

    expect(getSuperbotSurfaceSnapshot().surface).toBe("docked");

    // Rapid Pop out -> Dock back -> Pop out -> Dock back
    popOutSuperbot();
    expect(getSuperbotSurfaceSnapshot()).toMatchObject({
      surface: "popout",
      popOutCount: 1,
      dockBackCount: 0,
    });
    expect(openOrFocus).toHaveBeenCalledTimes(1);
    expect(focus).not.toHaveBeenCalled();

    // Idempotent second popOut call focuses the existing popout without incrementing or duplicating
    popOutSuperbot();
    expect(getSuperbotSurfaceSnapshot().popOutCount).toBe(1);
    expect(openOrFocus).toHaveBeenCalledTimes(1);
    expect(focus).toHaveBeenCalledTimes(1);

    dockBackSuperbot();
    expect(getSuperbotSurfaceSnapshot()).toMatchObject({
      surface: "docked",
      popOutCount: 1,
      dockBackCount: 1,
    });
    await Promise.resolve();
    expect(dockFocus).toHaveBeenCalledTimes(1);

    popOutSuperbot();
    expect(openOrFocus).toHaveBeenCalledTimes(2);
    dockBackSuperbot();
    await Promise.resolve();
    expect(getSuperbotSurfaceSnapshot()).toMatchObject({
      surface: "docked",
      popOutCount: 2,
      dockBackCount: 2,
    });
    expect(dockFocus).toHaveBeenCalledTimes(2);
  });

  it("derives transport badge strictly from server-confirmed effectiveTransport and never infers from unconfirmed state", () => {
    // Null or ended snapshot shows no active route.
    expect(resolveSuperbotTransportBadge(null)).toEqual({
      state: "none",
      label: "No active route",
    });
    expect(resolveSuperbotTransportBadge(makeSnapshot({ phase: "ended" }))).toEqual({
      state: "none",
      label: "No active route",
    });

    // Connecting before server confirmation shows pending state even if legacy transport field is set.
    expect(
      resolveSuperbotTransportBadge(
        makeSnapshot({
          phase: "connecting",
          realtimeTransport: "livekit",
        }),
      ),
    ).toEqual({
      state: "pending",
      label: "Connecting route…",
    });

    // Pre-route server error (routeConfirmed not true) must NOT claim an active LiveKit or Direct route.
    expect(
      resolveSuperbotTransportBadge(
        makeSnapshot({
          phase: "failed",
          realtimeTransport: "livekit",
          realtimeDiagnostic: {
            attemptId: "attempt-pre-route",
            stage: "thread-resolution",
            category: "thread-not-found",
            selectedTransport: "livekit",
            effectiveTransport: "livekit",
          },
        }),
      ),
    ).toEqual({
      state: "none",
      label: "No active route",
      attemptId: "attempt-pre-route",
      diagnosticSummary: "thread-resolution · thread-not-found · attempt attempt-pre-route",
    });

    // Server-confirmed LiveKit route.
    const livekitBadge = resolveSuperbotTransportBadge(
      makeSnapshot({
        phase: "live",
        realtimeDiagnostic: {
          attemptId: "attempt-lk-1",
          stage: "livekit-room-join",
          selectedTransport: "livekit",
          effectiveTransport: "livekit",
          routeConfirmed: true,
        },
      }),
    );
    expect(livekitBadge).toEqual({
      state: "livekit",
      label: "LiveKit Cloud · ElevenLabs voice",
      effectiveTransport: "livekit",
      attemptId: "attempt-lk-1",
      diagnosticSummary: "livekit-room-join · attempt attempt-lk-1",
    });

    const named = {
      attemptId: "attempt-google",
      namedAgent: true,
      namedSpeechMode: "google-split",
      effectiveTransport: "livekit",
      routeConfirmed: true,
    } as const;
    expect(
      resolveSuperbotTransportBadge(makeSnapshot({ phase: "live", realtimeDiagnostic: named })),
    ).toMatchObject({
      label: "Named worker · Google speech configured",
      diagnosticSummary: "attempt attempt-google",
    });
    expect(
      resolveSuperbotTransportBadge(
        makeSnapshot({
          phase: "live",
          realtimeDiagnostic: { ...named, browserAudioPlaying: true },
        }),
      ).diagnosticSummary,
    ).toContain("Browser received and started room audio");

    const geminiLive = {
      attemptId: "attempt-gemini",
      namedAgent: true,
      namedSpeechMode: "gemini-live",
      effectiveTransport: "livekit",
      routeConfirmed: true,
    } as const;
    expect(
      resolveSuperbotTransportBadge(
        makeSnapshot({ phase: "live", realtimeDiagnostic: geminiLive }),
      ),
    ).toMatchObject({
      state: "livekit",
      label: "t3-superbot-local · Gemini 3.8 Live configured",
      diagnosticSummary: "attempt attempt-gemini",
    });
    expect(
      resolveSuperbotTransportBadge(
        makeSnapshot({
          phase: "live",
          realtimeDiagnostic: { ...geminiLive, browserAudioPlaying: true },
        }),
      ).diagnosticSummary,
    ).toContain("Browser received and started room audio");

    // Server-confirmed Direct ElevenLabs route with mid-session provider error + providerCode.
    const directErrorBadge = resolveSuperbotTransportBadge(
      makeSnapshot({
        phase: "failed",
        realtimeDiagnostic: {
          attemptId: "attempt-direct-2",
          stage: "provider-ws",
          category: "provider-rejected",
          providerCode: "invalid_request_error",
          selectedTransport: "livekit",
          effectiveTransport: "direct-elevenlabs",
          routeConfirmed: true,
        },
      }),
    );
    expect(directErrorBadge).toEqual({
      state: "direct",
      label: "Direct ElevenLabs",
      effectiveTransport: "direct-elevenlabs",
      attemptId: "attempt-direct-2",
      diagnosticSummary:
        "provider-ws · provider-rejected · invalid_request_error · attempt attempt-direct-2",
    });

    // Both Dock and Pop-out Orb Session render the exact badge & redacted diagnostic slot.
    const dockHtml = renderStatic(
      createElement(VoiceAgentDock, {
        title: "Superbot",
        subtitle: "Thread: Superbot Main",
        status: "error",
        muted: false,
        error: "ElevenLabs rejected a voice request.",
        transport: directErrorBadge,
        onStart: () => undefined,
        onEnd: () => undefined,
        onMutedChange: () => undefined,
      }),
    );
    expect(dockHtml).toContain('data-slot="voice-agent-transport"');
    expect(dockHtml).toContain('data-transport-state="direct"');
    expect(dockHtml).toContain('data-effective-transport="direct-elevenlabs"');
    expect(dockHtml).toContain('data-attempt-id="attempt-direct-2"');
    expect(dockHtml).toContain("Direct ElevenLabs");
    expect(dockHtml).toContain('data-slot="voice-agent-diagnostic"');
    expect(dockHtml).toContain(
      "provider-ws · provider-rejected · invalid_request_error · attempt attempt-direct-2",
    );

    const sessionHtml = renderStatic(
      createElement(VoiceAgentSession, {
        title: "Superbot",
        subtitle: "Talking in Superbot Main",
        status: "listening",
        muted: false,
        transport: livekitBadge,
        transcriptItems: [],
        onStart: () => undefined,
        onEnd: () => undefined,
        onMutedChange: () => undefined,
      }),
    );
    expect(sessionHtml).toContain('data-slot="voice-agent-transport"');
    expect(sessionHtml).toContain('data-transport-state="livekit"');
    expect(sessionHtml).toContain('data-effective-transport="livekit"');
    expect(sessionHtml).toContain("LiveKit Cloud · ElevenLabs voice");
  });

  it("defaults presence appearance to orb, switches to mascot without disturbing surface state, and increments contextSeq monotonically", () => {
    expect(getSuperbotAppearance()).toBe("orb");
    const before = getSuperbotSurfaceSnapshot();
    setSuperbotAppearance("mascot");
    expect(getSuperbotAppearance()).toBe("mascot");
    expect(getSuperbotSurfaceSnapshot()).toEqual(before);

    setSuperbotAppearance("orb");
    expect(getSuperbotAppearance()).toBe("orb");

    expect(nextSuperbotVoiceContextSeq()).toBe(1);
    expect(nextSuperbotVoiceContextSeq()).toBe(2);
    resetSuperbotSurfaceStoreForTests();
    expect(getSuperbotAppearance()).toBe("orb");
    expect(nextSuperbotVoiceContextSeq()).toBe(1);
  });
});
