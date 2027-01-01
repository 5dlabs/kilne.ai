import { useAtomValue } from "@effect/atom-react";
import type { ProjectId, ServerSettings } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";
import { T, useGT } from "gt-react";
import { ExternalLink, Minimize2, PhoneOff } from "lucide-react";
import { useEffect, useRef } from "react";
import { serverEnvironment } from "../../state/server";
import {
  interruptVoiceConversation,
  setVoiceConversationMicMuted,
  stopVoiceConversation,
  useVoiceConversation,
} from "../../speech/voiceConversation";
import { VoiceAgentDock } from "../superbot/beui/components/premium/voice-agent/voice-agent-dock";
import { VoiceAgentTransportBadge } from "../superbot/beui/components/premium/voice-agent/voice-agent-shared";
import {
  dockBackSuperbot,
  mapSnapshotToVoiceAgentStatus,
  popOutSuperbot,
  registerDockFocusTarget,
  resolveSuperbotTransportBadge,
  useSuperbotActivityValue,
  useSuperbotSurface,
} from "../superbot/superbotSurfaceStore";
import { useSuperbotThread } from "../superbot/useSuperbotThread";
import { Button } from "../ui/button";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";

function openSuperbot() {
  popOutSuperbot({ autoStartTalk: true });
}

/**
 * Docked Superbot Voice Dock (beUI Pro Voice Dock + Halo Orb) and standalone Super Bot launcher.
 * Always keeps a live microphone visible and one click from mute, interrupt, Pop out, or Stop,
 * while hiding the realtime transcript until the Superbot conversation window is opened.
 */
const EMPTY_SERVER_SETTINGS_ATOM = Atom.make<ServerSettings | null>(null);

export function SidebarVoiceConversation() {
  const gt = useGT();
  const snapshot = useVoiceConversation();
  const surfaceState = useSuperbotSurface();
  const activity = useSuperbotActivityValue();
  const primaryActionRef = useRef<HTMLButtonElement | null>(null);
  const environmentId = snapshot?.environmentId ?? null;
  const serverSettingsRaw = useAtomValue(
    environmentId === null
      ? EMPTY_SERVER_SETTINGS_ATOM
      : serverEnvironment.settingsValueAtom(environmentId),
  );
  const superbotThreadIdsByProject =
    serverSettingsRaw &&
    typeof serverSettingsRaw === "object" &&
    "superbotThreadIdsByProject" in serverSettingsRaw
      ? serverSettingsRaw.superbotThreadIdsByProject
      : undefined;
  const voiceTargetProjectId: ProjectId | null = (() => {
    const targetThreadId = snapshot?.realtimeTarget?.threadId;
    if (!targetThreadId || !superbotThreadIdsByProject) return null;
    for (const [projectId, threadId] of Object.entries(superbotThreadIdsByProject)) {
      if (threadId === targetThreadId) return projectId as ProjectId;
    }
    return null;
  })();
  const superbot = useSuperbotThread({
    environmentId: snapshot?.environmentId ?? null,
    projectId: voiceTargetProjectId,
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Registers the docked button focus target in the surface store while mounted.
  useEffect(() => {
    registerDockFocusTarget(() => primaryActionRef.current?.focus());
    return () => registerDockFocusTarget(null);
  }, []);

  const openTrigger = (
    <Button
      type="button"
      variant="ghost-muted"
      size="xs"
      className="w-full justify-start"
      onClick={openSuperbot}
    >
      <ExternalLink aria-hidden="true" className="size-3.5" />
      <span>
        <T>Open Kilne</T>
      </span>
    </Button>
  );

  if (!snapshot || snapshot.phase === "ended") return openTrigger;

  const status = mapSnapshotToVoiceAgentStatus(snapshot);
  const transport = resolveSuperbotTransportBadge(snapshot);
  const subtitle = snapshot.realtimeTarget?.title
    ? gt`Thread: ${{ title: snapshot.realtimeTarget.title }}`
    : snapshot.acknowledged
      ? gt`Waiting for reply…`
      : undefined;

  // When popped out into the standalone Orb Session window, keep a lightweight mic-active
  // bar in T3 so the user can Dock back or Stop from T3 in one click without dual controls.
  if (surfaceState.surface === "popout") {
    return (
      <div className="space-y-1.5">
        {openTrigger}
        <div
          data-slot="superbot-docked-placeholder"
          className="flex items-center justify-between gap-2 rounded-2xl border border-border bg-card px-2.5 py-2 text-xs text-foreground"
        >
          <div className="min-w-0">
            <p className="truncate font-medium">
              <T>Kilne popped out</T>
            </p>
            <p className="truncate text-2xs text-muted-foreground">
              {status === "connecting"
                ? gt`Connecting…`
                : status === "error"
                  ? gt`Needs attention`
                  : snapshot.micMuted
                    ? gt`Mic muted`
                    : status === "speaking"
                      ? gt`Speaking`
                      : gt`Mic live`}
            </p>
            <div className="mt-1 flex items-center">
              <VoiceAgentTransportBadge transport={transport} compact />
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    ref={primaryActionRef}
                    type="button"
                    variant="outline"
                    size="icon-sm-pill"
                    aria-label={gt`Dock back Voice Assistant`}
                    onClick={() => dockBackSuperbot({ focusDock: true })}
                  >
                    <Minimize2 aria-hidden="true" className="size-3" />
                  </Button>
                }
              />
              <TooltipPopup side="top">
                <T>Dock back Voice Assistant</T>
              </TooltipPopup>
            </Tooltip>
            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    type="button"
                    variant="destructive"
                    size="icon-sm-pill"
                    aria-label={gt`End voice conversation`}
                    onClick={stopVoiceConversation}
                  >
                    <PhoneOff aria-hidden="true" className="size-3" />
                  </Button>
                }
              />
              <TooltipPopup side="top">
                <T>End voice conversation</T>
              </TooltipPopup>
            </Tooltip>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-1.5">
      {openTrigger}
      <VoiceAgentDock
        title={gt`Kilne`}
        subtitle={subtitle}
        transport={transport}
        status={status}
        muted={snapshot.micMuted ?? false}
        activity={activity}
        showTranscript={false}
        transcript={undefined}
        error={snapshot.error?.message}
        onStart={() => {
          superbot.startSuperbotVoice();
        }}
        onEnd={stopVoiceConversation}
        onMutedChange={setVoiceConversationMicMuted}
        onInterrupt={interruptVoiceConversation}
        onPopOut={popOutSuperbot}
        primaryActionRef={primaryActionRef}
      />
    </div>
  );
}
