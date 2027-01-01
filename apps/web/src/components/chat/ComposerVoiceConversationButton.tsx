import { useAtomValue } from "@effect/atom-react";
import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  ThreadId,
  type EnvironmentId,
  type ModelSelection,
} from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import * as Option from "effect/Option";
import { useGT } from "gt-react";
import { useRef } from "react";

import { useClientSettings, useEnvironmentSettings } from "../../hooks/useSettings";
import { randomUUID } from "../../lib/utils";
import {
  getVoiceConversationSnapshot,
  startVoiceConversation,
  useVoiceConversation,
  type EnsureRealtimeThreadResult,
} from "../../speech/voiceConversation";
import { useVoiceConversationGrant } from "../../speech/voiceConversationConsent";
import {
  realtimeChatVoiceBlocker,
  voiceConversationBlocker,
  voiceConversationStatus,
} from "../../speech/voiceConversationStatus";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentScope, usePreparedConnection } from "../../state/session";
import { SuperbotOpenGlyph } from "../superbot/SuperbotOpenGlyph";
import { popOutSuperbot } from "../superbot/superbotSurfaceStore";
import { isEligibleSuperbotTaskThread, selectSuperbotTask } from "../superbot/superbotTaskContext";
import { useSuperbotThread } from "../superbot/useSuperbotThread";
import { Button } from "../ui/button";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";

/**
 * Single one-action Superbot entry in the composer (replacing the old Talk waveform while
 * leaving dictation untouched).
 * One tap starts or joins Talk (always bound to the durable Super Thread) and immediately
 * opens or focuses the full-size Superbot orb view without intermediate dialogs or duplicates.
 */
export function ComposerVoiceConversationButton(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId?: ThreadId | undefined;
  readonly modelSelection?: ModelSelection | undefined;
  readonly realtimeThreadBlockedReason?: string | undefined;
  readonly ensureRealtimeThread?: (() => Promise<EnsureRealtimeThreadResult>) | undefined;
}) {
  const { environmentId } = props;
  const gt = useGT();
  const navigate = useNavigate();
  const startingRef = useRef(false);
  const supported = useAtomValue(
    serverEnvironment.configValueAtom(environmentId),
    (config) => config?.environment.capabilities.voiceConversation === true,
  );
  const realtimeSupported = useAtomValue(
    serverEnvironment.configValueAtom(environmentId),
    (config) => config?.environment.capabilities.voiceRealtime === true,
  );
  const namedTalkSupported = useAtomValue(
    serverEnvironment.configValueAtom(environmentId),
    (config) => config?.environment.capabilities.voiceNamedTalk === true,
  );
  const elevenLabs = useEnvironmentSettings(environmentId, (settings) => settings.elevenLabs);
  const superbotThreadSettingId = useEnvironmentSettings(
    environmentId,
    (settings) => settings.superbotThreadId,
  );
  const superbotThreadIdsByProject = useEnvironmentSettings(
    environmentId,
    (settings) => settings.superbotThreadIdsByProject,
  );
  const voiceThreadId = useEnvironmentSettings(
    environmentId,
    (settings) => settings.voiceRouterThreadId,
  );
  const prepared = Option.getOrNull(usePreparedConnection(environmentId));
  const canTalk = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const canRead = useEnvironmentScope(environmentId, AuthOrchestrationReadScope);
  const grant = useVoiceConversationGrant();
  const microphoneId = useClientSettings().voiceMicrophone;
  const conversation = useVoiceConversation();
  const initialSuperbot = useSuperbotThread({ environmentId });
  const currentChatProjectId =
    props.threadId !== undefined
      ? (initialSuperbot.activeThreads.find((thread) => thread.id === props.threadId)?.projectId ??
        null)
      : null;
  const scopedProjectId =
    currentChatProjectId !== null &&
    superbotThreadIdsByProject?.[currentChatProjectId] !== undefined
      ? currentChatProjectId
      : null;
  const superbot = useSuperbotThread({ environmentId, projectId: scopedProjectId });
  if (!supported) return null;

  const running = conversation?.phase === "connecting" || conversation?.phase === "live";
  // One conversation per window: while it runs elsewhere, this composer cannot start another.
  const elsewhere = running && conversation.environmentId !== environmentId;
  const useRealtime = realtimeSupported || namedTalkSupported;
  const blocker = useRealtime
    ? realtimeChatVoiceBlocker({
        realtimeSupported: useRealtime,
        namedTalk: namedTalkSupported,
        connected: prepared !== null && canTalk,
        canRead,
        elevenLabsEnabled: elevenLabs.enabled === true,
        keySaved: elevenLabs.apiKey !== "",
        voiceId: elevenLabs.voiceId,
        zeroRetention: elevenLabs.zeroRetention,
        serverLocation: elevenLabs.serverLocation,
        consented: grant?.destination.environmentId === environmentId,
      })
    : voiceConversationBlocker({
        connected: prepared !== null && canTalk,
        elevenLabsEnabled: elevenLabs.enabled === true,
        keySaved: elevenLabs.apiKey !== "",
        voiceId: elevenLabs.voiceId,
        voiceThreadId,
        consented: grant?.destination.environmentId === environmentId,
      });

  const durableSuperbotThreadId =
    superbot.conversationThreadId ?? superbotThreadSettingId ?? voiceThreadId ?? null;
  const label = running
    ? "Open Kilne"
    : blocker === undefined
      ? "Talk"
      : "Set up voice conversation";
  const detail = running
    ? elsewhere
      ? "Running on another environment"
      : voiceConversationStatus(conversation).label
    : conversation?.environmentId === environmentId
      ? (conversation.error?.message ?? blocker)
      : blocker;

  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            type="button"
            size="icon-sm"
            variant={running ? "default" : "ghost"}
            aria-label={label}
            aria-pressed={running}
            onPointerDown={(event) => event.preventDefault()}
            onClick={() => {
              const liveSnapshot = getVoiceConversationSnapshot();
              const alreadyActive =
                running ||
                startingRef.current ||
                liveSnapshot?.phase === "connecting" ||
                liveSnapshot?.phase === "live";
              if (alreadyActive) {
                // Joining or re-tapping focuses/opens the existing Superbot orb view without
                // stopping the active session or starting a duplicate one.
                popOutSuperbot();
                return;
              }
              // Nothing is granted or saved from here: setup and consent stay in Settings.
              if (blocker !== undefined || prepared === null || !grant) {
                return void navigate({
                  to: "/settings/voice",
                  hash: "voice-conversation-section",
                });
              }
              // Launching Talk from an eligible regular task thread carries that chat as
              // Superbot context / possible work target while voice stays bound to Super Thread.
              if (props.threadId !== undefined) {
                const launchContextThread = superbot.activeThreads.find(
                  (thread) =>
                    thread.id === props.threadId &&
                    isEligibleSuperbotTaskThread(
                      thread,
                      environmentId,
                      durableSuperbotThreadId,
                      superbot.configuredSuperbotThreadIds,
                    ),
                );
                if (launchContextThread) {
                  selectSuperbotTask({
                    environmentId,
                    threadId: launchContextThread.id,
                    title: launchContextThread.title.trim() || gt`Untitled thread`,
                  });
                }
              }
              startingRef.current = true;
              const startPromise = !useRealtime
                ? startVoiceConversation({
                    prepared,
                    environmentId,
                    grantId: grant.id,
                    microphoneId,
                  })
                : startVoiceConversation({
                    prepared,
                    environmentId,
                    grantId: grant.id,
                    microphoneId,
                    realtimeThreadId: durableSuperbotThreadId ?? ThreadId.make(randomUUID()),
                    ...(superbot.effectiveModelSelection
                      ? { realtimeModelSelection: superbot.effectiveModelSelection }
                      : {}),
                    ...(namedTalkSupported ? { requireNamedAgent: true } : {}),
                    ...(durableSuperbotThreadId === null
                      ? { ensureRealtimeThread: superbot.ensureRealtimeSuperbotThread }
                      : {}),
                  });
              // Open the full-size Superbot orb view synchronously inside the click gesture so
              // connecting/error state renders directly inside it with zero extra dialogs.
              popOutSuperbot();
              void startPromise.finally(() => {
                startingRef.current = false;
              });
            }}
            className="relative shrink-0"
          >
            <SuperbotOpenGlyph />
          </Button>
        }
      />
      <TooltipPopup side="top">
        {label}
        {detail ? ` · ${detail}` : ""}
      </TooltipPopup>
    </Tooltip>
  );
}
