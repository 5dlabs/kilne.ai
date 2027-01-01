import { useAtomValue } from "@effect/atom-react";
import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  AuthSettingsWriteScope,
} from "@t3tools/contracts/auth";
import { GEMINI_LIVE_VOICES, type GeminiLiveVoiceSetting } from "@t3tools/contracts/voiceSession";
import { type EnvironmentId, type ProjectId } from "@t3tools/contracts/baseSchemas";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import type { SuperbotConversationEntry } from "@t3tools/shared/superbotConversationProjection";
import { buildSuperbotTurnPayload } from "@t3tools/shared/superbotTaskPicker";
import { msg } from "gt-react-native";
import * as Option from "effect/Option";
import { T, Var, useGT, useMessages } from "gt-react-native";
import { useMemo, useState } from "react";
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import Svg, { Line, Path } from "react-native-svg";

import { AppActivityIndicator } from "../../../components/ui/AppActivityIndicator";
import { SymbolView } from "../../../components/ui/AppSymbol";
import { AppText as Text } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import { m } from "../../../i18n/messages";
import { useNowMinuteMs } from "../../../lib/clock";
import { composerAttachmentUploadKey } from "../../../lib/composerAttachmentUploadQueue";
import { composerStripAttachments } from "../../../lib/composerImages";
import { scopedThreadKey } from "../../../lib/scopedEntities";
import { uuidv4 } from "../../../lib/uuid";
import { appAtomRegistry } from "../../../state/atom-registry";
import { composerAttachmentUploadsAtom } from "../../../state/composer-attachment-uploads";
import { useEnvironmentServerConfig, useProjects, useThreadShells } from "../../../state/entities";
import { useEnvironments } from "../../../state/environments";
import { serverEnvironment } from "../../../state/server";
import { readEnvironmentScope, useEnvironmentScope } from "../../../state/session";
import { selectThreadModel } from "../../../state/thread-model-selection";
import { enqueueThreadOutboxMessage } from "../../../state/thread-outbox";
import { useEnvironmentThread } from "../../../state/threads";
import { useComposerAttachmentActions } from "../../../state/use-composer-attachment-actions";
import {
  clearComposerDraft,
  removeComposerDraftAttachment,
  setComposerDraftText,
  useComposerDraft,
  useComposerDraftSettings,
} from "../../../state/use-composer-drafts";
import { useSoftKeyboardShowing } from "../../keyboard/useSoftKeyboardShowing";
import { ComposerAttachmentStrip } from "../../../components/ComposerAttachmentStrip";
import { ComposerAttachmentButton } from "../../threads/ComposerAttachmentButton";
import {
  deriveSuperbotHarnessModelOptions,
  formatSuperbotModelLabel,
  isSameSuperbotModelSelection,
  resolveDedicatedSuperbotOwner,
  resolveScopedSuperbotProjectId,
  resolveSuperbotModelSelection,
} from "../superbotSession.logic";
import { superbotQueuedMessage, superbotSendBlock } from "../superbotTarget.logic";
import {
  endMobileTalkAudio,
  interruptMobileTalk,
  isMobileTalkActive,
  setMobileTalkMicMuted,
  setMobileTalkModelSelection,
  setMobileTalkSpeakerMuted,
  type MobileTalkRetryOverride,
  type MobileTalkSnapshot,
} from "./mobileTalkSession";
import { queueTalkVoice, usePendingTalkVoice } from "./mobileTalkVoicePreference";
import { SuperbotCenterpiece, type SuperbotAppearanceMode } from "./SuperbotCenterpiece";
import {
  classifyNonHumanTranscriptBlockReason,
  MOBILE_SUPERBOT_CONVERSATION_MAX_ENTRIES,
  projectMobileSuperbotConversation,
} from "./superbotMobileConversation.logic";
import { SuperbotOpenGlyph } from "./SuperbotOpenGlyph";
import { SUPERBOT_PALETTE } from "./SuperbotPalette";
import { superbotTalkStatusLabel } from "./superbotTalk.logic";
import {
  createPausedThreadFeedState,
  deriveSuperbotProjectScope,
  deriveSuperbotThreadUpdateFeed,
  resolveDisplayedThreadFeed,
  UNPAUSED_THREAD_FEED,
  type PausedThreadFeedState,
  type SuperbotFeedEventTone,
  type SuperbotProjectThreadEntry,
} from "./superbotThreadFeed.logic";

type OpenPopover = "project" | "harness" | "thread" | "running" | "voice" | null;

const OFFLINE = { phase: "offline", error: null, traceId: null } as const;

function SpeakerIcon(props: {
  readonly muted: boolean;
  readonly color: string;
  readonly size?: number;
}) {
  const size = props.size ?? 22;
  return (
    <Svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      accessible={false}
      importantForAccessibility="no-hide-descendants"
    >
      <Path
        d="M11 5.5 6.8 9H4a1 1 0 0 0-1 1v4a1 1 0 0 0 1 1h2.8L11 18.5V5.5Z"
        stroke={props.color}
        strokeWidth={1.8}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {props.muted ? (
        <>
          <Line
            x1="15.5"
            y1="9.2"
            x2="20.5"
            y2="14.8"
            stroke={props.color}
            strokeWidth={1.8}
            strokeLinecap="round"
          />
          <Line
            x1="20.5"
            y1="9.2"
            x2="15.5"
            y2="14.8"
            stroke={props.color}
            strokeWidth={1.8}
            strokeLinecap="round"
          />
        </>
      ) : (
        <>
          <Path
            d="M15.4 8.8a4.5 4.5 0 0 1 0 6.4"
            stroke={props.color}
            strokeWidth={1.8}
            strokeLinecap="round"
          />
          <Path
            d="M18.2 6.2a8.2 8.2 0 0 1 0 11.6"
            stroke={props.color}
            strokeWidth={1.8}
            strokeLinecap="round"
          />
        </>
      )}
    </Svg>
  );
}

function MicIcon(props: {
  readonly muted: boolean;
  readonly color: string;
  readonly size?: number;
}) {
  const size = props.size ?? 22;
  return (
    <Svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      accessible={false}
      importantForAccessibility="no-hide-descendants"
    >
      <Path
        d="M12 3.5a3 3 0 0 0-3 3v5.2a3 3 0 0 0 6 0V6.5a3 3 0 0 0-3-3Z"
        stroke={props.color}
        strokeWidth={1.8}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <Path
        d="M6.2 11.5a5.8 5.8 0 0 0 11.6 0M12 17.3V20.5M9.2 20.5h5.6"
        stroke={props.color}
        strokeWidth={1.8}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {props.muted ? (
        <Line
          x1="4.5"
          y1="4.5"
          x2="19.5"
          y2="19.5"
          stroke={props.color}
          strokeWidth={1.9}
          strokeLinecap="round"
        />
      ) : null}
    </Svg>
  );
}

function formatMessageTime(iso: string): string {
  const parsed = Date.parse(iso);
  if (!Number.isFinite(parsed) || parsed <= 60_000) return "";
  const date = new Date(parsed);
  const hours = date.getHours();
  const minutes = String(date.getMinutes()).padStart(2, "0");
  const displayHour = hours % 12 || 12;
  return `${displayHour}:${minutes}`;
}

function conversationSpeakerLabel(
  entry: SuperbotConversationEntry,
  gt: ReturnType<typeof useGT>,
): string {
  if (entry.speaker === "human") return gt`You`;
  if (entry.kind === "t3bot_reply") return entry.provenance.label;
  if (entry.kind === "superbot_to_t3bot" && entry.targetProvenance) {
    return gt`${{ product: "Kilne" }} → ${{ target: entry.targetProvenance.label }}`;
  }
  // oxlint-disable-next-line t3code/no-untranslated-copy -- product name
  return "Kilne";
}

function toneColor(tone: SuperbotFeedEventTone): string {
  switch (tone) {
    case "error":
      return SUPERBOT_PALETTE.coralRose;
    case "warning":
      return SUPERBOT_PALETTE.ember;
    case "active":
      return SUPERBOT_PALETTE.copper;
    case "neutral":
      return SUPERBOT_PALETTE.sand;
  }
}

function statusDotColor(entry: SuperbotProjectThreadEntry): string {
  if (entry.phase === "failed") return SUPERBOT_PALETTE.coralRose;
  if (entry.isRunning) return SUPERBOT_PALETTE.copper;
  return SUPERBOT_PALETTE.muted;
}

export interface SuperbotFullScreenExperienceProps {
  readonly environmentId: EnvironmentId;
  readonly initialProjectId?: ProjectId | null;
  readonly talk: MobileTalkSnapshot;
  readonly unavailableError: string | null;
  readonly onCollapse: () => void;
  readonly onStartOrRetryTalk: ((override?: MobileTalkRetryOverride) => void) | null;
  readonly onOpenComputer?: () => void;
}

/**
 * Full-screen iPhone-first Superbot experience anchored on the persistent dedicated Superbot thread.
 * Talk audio is optional and orthogonal: changing project/harness/work-thread/appearance/feed never
 * restarts Talk, and End Talk stops audio only while preserving conversation history and composer.
 */
export function SuperbotFullScreenExperience(props: SuperbotFullScreenExperienceProps) {
  const {
    environmentId,
    initialProjectId = null,
    talk,
    unavailableError,
    onCollapse,
    onStartOrRetryTalk,
    onOpenComputer,
  } = props;

  const gt = useGT();
  const resolve = useMessages();
  const nowMs = useNowMinuteMs();
  const keyboardShowing = useSoftKeyboardShowing();
  const serverConfig = useEnvironmentServerConfig(environmentId);
  const projects = useProjects();
  const threads = useThreadShells();
  const { presentationById } = useEnvironments();
  const connection = presentationById.get(environmentId)?.connection ?? OFFLINE;
  const canRead = useEnvironmentScope(environmentId, AuthOrchestrationReadScope);
  const canOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const canSetVoice = useEnvironmentScope(environmentId, AuthSettingsWriteScope);

  const [appearance, setAppearance] = useState<SuperbotAppearanceMode>("orb");
  const [selectedProjectId, setSelectedProjectId] = useState<ProjectId | null>(initialProjectId);
  const [watchedKey, setWatchedKey] = useState<string | null>(null);
  const [openPopover, setOpenPopover] = useState<OpenPopover>(null);
  const [feedExpanded, setFeedExpanded] = useState(false);
  const [pauseState, setPauseState] = useState<PausedThreadFeedState>(UNPAUSED_THREAD_FEED);
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);

  const envProjects = useMemo(
    () => projects.filter((project) => project.environmentId === environmentId),
    [environmentId, projects],
  );
  const envThreads = useMemo(
    () => threads.filter((thread) => thread.environmentId === environmentId),
    [environmentId, threads],
  );

  const requestedProjectId = selectedProjectId ?? initialProjectId ?? null;
  const scopedProjectId = useMemo(
    () =>
      serverConfig
        ? resolveScopedSuperbotProjectId({
            environmentId,
            projectId: requestedProjectId,
            settings: serverConfig.settings,
            threads: envThreads,
          })
        : requestedProjectId,
    [environmentId, envThreads, requestedProjectId, serverConfig],
  );
  const { superbotThread, watchableThreads } = useMemo(() => {
    if (!serverConfig) {
      return { superbotThread: null, watchableThreads: [] };
    }
    return resolveDedicatedSuperbotOwner({
      threads: envThreads,
      serverConfigs: new Map([[environmentId, serverConfig]]),
      projectId: scopedProjectId,
    });
  }, [environmentId, envThreads, scopedProjectId, serverConfig]);

  const projectScope = useMemo(
    () =>
      deriveSuperbotProjectScope({
        projects: envProjects,
        watchableThreads,
        selectedProjectId,
        fallbackProjectId: initialProjectId,
        watchedKey,
        nowMs,
      }),
    [envProjects, initialProjectId, nowMs, selectedProjectId, watchableThreads, watchedKey],
  );

  const watchedEntry = projectScope.selectedEntry;
  const watchedThread = watchedEntry?.thread ?? null;
  const effectiveWatchedKey = watchedEntry?.key ?? null;

  // Persistent dedicated Superbot thread conversation (exists independently of Talk audio).
  const superbotThreadState = useEnvironmentThread(
    canRead && superbotThread ? superbotThread.environmentId : null,
    canRead && superbotThread ? superbotThread.id : null,
  );
  const watchedThreadState = useEnvironmentThread(
    canRead && watchedThread ? watchedThread.environmentId : null,
    canRead && watchedThread ? watchedThread.id : null,
  );

  const superbotProjectionData = Option.getOrNull(superbotThreadState.data);
  const watchedProjectionData = Option.getOrNull(watchedThreadState.data);

  const knownThreadTitlesById = useMemo(() => {
    const map = new Map<(typeof envThreads)[number]["id"], string>();
    for (const thread of watchableThreads) {
      const title = thread.title.trim();
      if (title.length > 0) {
        map.set(thread.id, title);
      }
    }
    return map;
  }, [watchableThreads]);

  // Retain durable conversation entries across work-thread switches so earlier work-thread
  // replies keep their exact original thread labels while re-validating every retained entry.
  const [retainedByScope, setRetainedByScope] = useState<{
    scopeKey: string | null;
    entries: ReadonlyArray<SuperbotConversationEntry>;
  }>({ scopeKey: null, entries: [] });

  const scopeKey = superbotThread ? `${superbotThread.environmentId}:${superbotThread.id}` : null;
  const priorEntries =
    scopeKey !== null && retainedByScope.scopeKey === scopeKey
      ? retainedByScope.entries
      : undefined;

  const conversationProjection = useMemo(
    () =>
      projectMobileSuperbotConversation({
        superbotThread:
          canRead && superbotThread && superbotProjectionData
            ? {
                environmentId: superbotThread.environmentId,
                threadId: superbotThread.id,
                // oxlint-disable-next-line t3code/no-untranslated-copy -- product name
                label: "Kilne",
                messages: superbotProjectionData.messages,
                visibleTurnItems: superbotProjectionData.visibleTurnItems,
              }
            : null,
        taskThreads:
          canRead && watchedThread && watchedProjectionData
            ? [
                {
                  environmentId: watchedThread.environmentId,
                  threadId: watchedThread.id,
                  label: watchedThread.title.trim() || gt`Work thread`,
                  messages: watchedProjectionData.messages,
                  visibleTurnItems: watchedProjectionData.visibleTurnItems,
                },
              ]
            : undefined,
        knownThreadTitlesById,
        priorEntries,
        maxEntries: MOBILE_SUPERBOT_CONVERSATION_MAX_ENTRIES,
      }),
    [
      canRead,
      gt,
      knownThreadTitlesById,
      priorEntries,
      superbotProjectionData,
      superbotThread,
      watchedProjectionData,
      watchedThread,
    ],
  );
  if (
    scopeKey !== null &&
    superbotProjectionData !== null &&
    (retainedByScope.scopeKey !== scopeKey ||
      retainedByScope.entries.length !== conversationProjection.durableEntries.length ||
      retainedByScope.entries.some(
        (entry, index) =>
          entry.id !== conversationProjection.durableEntries[index]?.id ||
          entry.text !== conversationProjection.durableEntries[index]?.text ||
          entry.speakerLabel !== conversationProjection.durableEntries[index]?.speakerLabel,
      ))
  ) {
    setRetainedByScope({ scopeKey, entries: conversationProjection.durableEntries });
  }

  // Selected-thread tile feed (real turn items only, with independent feed-only pause buffer).
  const liveFeed = useMemo(
    () =>
      deriveSuperbotThreadUpdateFeed({
        watchedThread,
        projection: watchedProjectionData,
        nowMs,
        maxEvents: 8,
      }),
    [nowMs, watchedProjectionData, watchedThread],
  );

  const effectivePauseState =
    pauseState.paused && pauseState.threadKey === effectiveWatchedKey
      ? pauseState
      : UNPAUSED_THREAD_FEED;

  const displayedFeed = useMemo(
    () => resolveDisplayedThreadFeed({ live: liveFeed, pauseState: effectivePauseState }),
    [effectivePauseState, liveFeed],
  );

  // Superbot execution harness & model selection (updates future turns live, never restarts Talk).
  const superbotDraftKey = superbotThread
    ? scopedThreadKey(superbotThread.environmentId, superbotThread.id)
    : null;
  const superbotDraftSettings = useComposerDraftSettings(superbotDraftKey);
  const superbotDraft = useComposerDraft(superbotDraftKey);
  const activeModelSelection = superbotThread
    ? resolveSuperbotModelSelection({
        superbotThread,
        draftModelSelection: superbotDraftSettings.modelSelection,
      })
    : null;
  const retryOverride = useMemo<MobileTalkRetryOverride | undefined>(() => {
    if (!superbotThread || !activeModelSelection) return undefined;
    return {
      target: {
        environmentId: superbotThread.environmentId,
        threadId: superbotThread.id,
        modelSelection: activeModelSelection,
      },
      // oxlint-disable-next-line t3code/no-untranslated-copy -- product name
      targetTitle: superbotThread.title || "Kilne",
    };
  }, [activeModelSelection, superbotThread]);
  const harnessOptions = useMemo(
    () => deriveSuperbotHarnessModelOptions(serverConfig?.providers),
    [serverConfig?.providers],
  );
  const harnessShortLabel = useMemo(() => {
    if (!activeModelSelection) return gt`Harness`;
    const provider = serverConfig?.providers.find(
      (candidate) => candidate.instanceId === activeModelSelection.instanceId,
    );
    return (
      provider?.displayName ??
      formatSuperbotModelLabel(activeModelSelection, serverConfig?.providers).split(" · ")[0] ??
      activeModelSelection.instanceId
    );
  }, [activeModelSelection, gt, serverConfig?.providers]);

  const { onPickDraftMedia, onPickDraftFiles } = useComposerAttachmentActions({
    draftKey: superbotDraftKey,
    serverConfig,
    locked: sending || !canOperate || !superbotThread,
  });

  const uploadStates = useAtomValue(composerAttachmentUploadsAtom);
  const stripAttachments = useMemo(
    () =>
      composerStripAttachments(
        superbotDraft.attachments,
        (attachment) => uploadStates[composerAttachmentUploadKey(environmentId, attachment.id)],
      ),
    [environmentId, superbotDraft.attachments, uploadStates],
  );
  const sendBlock = superbotThread
    ? superbotSendBlock({
        text: superbotDraft.text,
        hasAttachments: superbotDraft.attachments.length > 0,
        connection,
        canOperate,
      })
    : gt`No dedicated ${{ product: "Kilne" }} conversation configured.`;
  const canSend = !sending && sendBlock === null;

  const handleSend = async () => {
    if (!superbotThread || !superbotDraftKey || !canSend) return;
    const submittedText = superbotDraft.text;
    const submittedAttachments = superbotDraft.attachments;
    setSending(true);
    setSendError(null);
    const validWatched =
      watchedThread &&
      watchedThread.environmentId === superbotThread.environmentId &&
      watchedThread.id !== superbotThread.id
        ? watchedThread
        : null;
    const { text, context } = buildSuperbotTurnPayload({
      text: submittedText.trim(),
      selection: validWatched
        ? {
            kind: "selected",
            option: {
              environmentId: validWatched.environmentId,
              threadId: validWatched.id,
              projectId: validWatched.projectId,
              projectName: projectScope.activeProjectName,
              title: validWatched.title,
              updatedAt: validWatched.updatedAt,
              // oxlint-disable-next-line t3code/no-untranslated-copy -- payload context metadata sent to agent
              progress: { status: "idle", label: "Idle", tone: "idle" },
            },
          }
        : { kind: "none" },
    });
    const queuedMessage = superbotQueuedMessage({
      thread: superbotThread,
      text,
      attachments: submittedAttachments,
      ...(context ? { context } : {}),
      ...(activeModelSelection ? { modelSelection: activeModelSelection } : {}),
      messageId: uuidv4(),
      commandId: uuidv4(),
      createdAt: new Date().toISOString(),
    });
    try {
      await enqueueThreadOutboxMessage(queuedMessage);
      clearComposerDraft(superbotDraftKey);
    } catch (error) {
      setSendError(
        error instanceof Error && error.message.trim().length > 0
          ? error.message
          : m(msg`Could not send message to ${{ product: "Kilne" }}. Your draft is kept.`),
      );
    }
    setSending(false);
  };

  // Optional Talk audio state & controls.
  const talkActive = isMobileTalkActive(talk.state);
  // The phone shows Talk's words as well as its voice: the last few live transcript lines.
  const liveTranscript = talk.transcript
    .filter((entry) => classifyNonHumanTranscriptBlockReason(entry.text) === null)
    .slice(-3);
  const isConnecting =
    unavailableError === null &&
    (talk.state.phase === "connecting" || talk.state.phase === "reconnecting");
  const activeError =
    unavailableError ??
    (talk.state.phase === "error" ? (talk.state.error ?? gt`Voice conversation stopped.`) : null);
  const stateLabel =
    unavailableError !== null
      ? gt`Talk unavailable`
      : superbotTalkStatusLabel(talk.state, {
          micMuted: talk.micMuted,
          speakerMuted: talk.speakerMuted,
        });

  const configuredVoice = serverConfig?.settings.liveKitVoice.geminiVoice;
  const pendingVoice = usePendingTalkVoice(environmentId);
  const selectVoice = (value: GeminiLiveVoiceSetting) => {
    if (!canSetVoice || configuredVoice === undefined) return;
    if (configuredVoice === value) queueTalkVoice(environmentId, null);
    else {
      queueTalkVoice(environmentId, {
        value,
        apply: async () => {
          if (!readEnvironmentScope(environmentId, AuthSettingsWriteScope)) {
            throw new Error("Settings write access was lost.");
          }
          const result = await runAtomCommand(
            appAtomRegistry,
            serverEnvironment.updateSettings,
            {
              environmentId,
              input: { patch: { liveKitVoice: { geminiVoice: value } } },
            },
            { label: "update Gemini Live voice" },
          );
          if (result._tag !== "Success" || result.value.liveKitVoice.geminiVoice !== value) {
            throw new Error("Voice setting was not saved.");
          }
        },
      });
    }
    setOpenPopover(null);
  };

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: SUPERBOT_PALETTE.canvas }}>
      <KeyboardAvoidingView
        className="flex-1"
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        {/* Top Navigation Bar */}
        <View className="flex-row items-center justify-between px-4 pb-2 pt-1">
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt`Back to ${{ product: "Kilne" }}`}
            accessibilityHint={gt`Collapses ${{ product: "Kilne" }} without ending active Talk audio`}
            onPress={onCollapse}
            className="min-h-[44px] flex-row items-center gap-1.5 pr-3 active:opacity-75"
          >
            <SymbolView
              name="chevron.left"
              size={18}
              tintColor={SUPERBOT_PALETTE.ivory}
              type="monochrome"
            />
            <Text
              textRole="body"
              style={{ color: SUPERBOT_PALETTE.ivory }}
              className="font-t3-semibold text-[18px]"
            >
              {/* oxlint-disable-next-line t3code/no-untranslated-copy -- product name */}
              Kilne
            </Text>
          </Pressable>

          <View className="flex-row items-center gap-1">
            {onOpenComputer ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={gt`Open computer`}
                accessibilityHint={gt`Opens the environment's Computer Space full screen`}
                onPress={onOpenComputer}
                className="min-h-[36px] flex-row items-center gap-1.5 rounded-full border px-3 py-1.5 active:opacity-75"
                style={{
                  backgroundColor: SUPERBOT_PALETTE.surface,
                  borderColor: SUPERBOT_PALETTE.border,
                }}
              >
                <SymbolView
                  name="desktopcomputer"
                  size={15}
                  tintColor={SUPERBOT_PALETTE.ivory}
                  type="monochrome"
                />
                <Text
                  textRole="caption"
                  style={{ color: SUPERBOT_PALETTE.ivory }}
                  className="font-t3-medium"
                >
                  <T>Computer</T>
                </Text>
              </Pressable>
            ) : null}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt`${{ product: "Kilne" }} voice options`}
              accessibilityState={{ expanded: openPopover === "voice" }}
              onPress={() => setOpenPopover((cur) => (cur === "voice" ? null : "voice"))}
              className="size-[44px] items-center justify-center rounded-full active:opacity-75"
            >
              <SymbolView
                name="ellipsis"
                size={19}
                tintColor={SUPERBOT_PALETTE.ivory}
                type="monochrome"
              />
            </Pressable>
          </View>
        </View>

        {/* Scope Bar: Harness + Work Thread + Project + Running Count */}
        <View className="gap-2 px-4 pb-2">
          <View className="flex-row items-stretch gap-2.5">
            {/* Harness selector */}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt`Harness: ${{ label: harnessShortLabel }}`}
              accessibilityState={{ expanded: openPopover === "harness", disabled: !canOperate }}
              disabled={!canOperate || harnessOptions.length === 0}
              onPress={() => setOpenPopover((cur) => (cur === "harness" ? null : "harness"))}
              className="flex-1 justify-center rounded-xl px-3 py-1.5 active:opacity-80 disabled:opacity-50"
              style={{
                minHeight: 44,
                backgroundColor: SUPERBOT_PALETTE.surface,
                borderWidth: 1,
                borderColor:
                  openPopover === "harness"
                    ? SUPERBOT_PALETTE.copperBorder
                    : SUPERBOT_PALETTE.border,
              }}
            >
              <Text textRole="caption" style={{ color: SUPERBOT_PALETTE.muted }} numberOfLines={1}>
                <T>Harness</T>
              </Text>
              <View className="flex-row items-center justify-between gap-1">
                <Text
                  textRole="footnote"
                  style={{ color: SUPERBOT_PALETTE.ivory }}
                  className="flex-1 font-t3-medium"
                  numberOfLines={1}
                >
                  {harnessShortLabel}
                </Text>
                <SymbolView
                  name="chevron.down"
                  size={11}
                  tintColor={SUPERBOT_PALETTE.sand}
                  type="monochrome"
                />
              </View>
            </Pressable>

            {/* Work Thread selector */}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={
                watchedEntry
                  ? gt`Work thread: ${{ title: watchedEntry.title }}`
                  : gt`Select work thread`
              }
              accessibilityState={{ expanded: openPopover === "thread", disabled: !canRead }}
              disabled={!canRead}
              onPress={() => setOpenPopover((cur) => (cur === "thread" ? null : "thread"))}
              className="flex-[1.35] justify-center rounded-xl px-3 py-1.5 active:opacity-80 disabled:opacity-50"
              style={{
                minHeight: 44,
                backgroundColor: SUPERBOT_PALETTE.surface,
                borderWidth: 1,
                borderColor:
                  openPopover === "thread"
                    ? SUPERBOT_PALETTE.copperBorder
                    : SUPERBOT_PALETTE.border,
              }}
            >
              <Text textRole="caption" style={{ color: SUPERBOT_PALETTE.muted }} numberOfLines={1}>
                <T>Thread</T>
              </Text>
              <View className="flex-row items-center justify-between gap-1">
                <Text
                  textRole="footnote"
                  style={{ color: SUPERBOT_PALETTE.ivory }}
                  className="flex-1 font-t3-medium"
                  numberOfLines={1}
                >
                  {watchedEntry?.title ?? gt`No work thread`}
                </Text>
                <SymbolView
                  name="chevron.down"
                  size={11}
                  tintColor={SUPERBOT_PALETTE.sand}
                  type="monochrome"
                />
              </View>
            </Pressable>
          </View>

          {/* Context strip: Project switcher + Project-scoped running count pill */}
          <View className="flex-row items-center justify-between gap-2">
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt`Project: ${{ name: projectScope.activeProjectName }}`}
              accessibilityState={{ expanded: openPopover === "project" }}
              onPress={() => setOpenPopover((cur) => (cur === "project" ? null : "project"))}
              className="min-h-[44px] flex-1 flex-row items-center gap-2 pr-2 active:opacity-75"
            >
              <SuperbotOpenGlyph size={18} color={SUPERBOT_PALETTE.sand} />
              <Text
                textRole="footnote"
                style={{ color: SUPERBOT_PALETTE.sand }}
                className="flex-shrink font-t3-medium"
                numberOfLines={1}
              >
                {gt`Project · ${{ name: projectScope.activeProjectName }}`}
              </Text>
              <SymbolView
                name="chevron.down"
                size={11}
                tintColor={SUPERBOT_PALETTE.sand}
                type="monochrome"
              />
            </Pressable>

            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt`${{ summary: projectScope.runningSummaryLabel }} in ${{ project: projectScope.activeProjectName }}`}
              accessibilityHint={gt`Shows status list for threads in this project`}
              accessibilityState={{ expanded: openPopover === "running" }}
              onPress={() => setOpenPopover((cur) => (cur === "running" ? null : "running"))}
              className="min-h-[36px] flex-row items-center gap-1 rounded-full px-3 py-1.5 active:opacity-80"
              style={{
                backgroundColor:
                  projectScope.runningCount > 0
                    ? SUPERBOT_PALETTE.copperTint
                    : SUPERBOT_PALETTE.surface,
                borderWidth: 1,
                borderColor:
                  projectScope.runningCount > 0
                    ? SUPERBOT_PALETTE.copperBorder
                    : SUPERBOT_PALETTE.border,
              }}
            >
              <Text
                textRole="caption"
                style={{
                  color:
                    projectScope.runningCount > 0 ? SUPERBOT_PALETTE.ember : SUPERBOT_PALETTE.sand,
                  fontVariant: ["tabular-nums"],
                }}
                className="font-t3-medium"
              >
                {projectScope.runningSummaryLabel}
              </Text>
              <SymbolView
                name="chevron.right"
                size={10}
                tintColor={
                  projectScope.runningCount > 0 ? SUPERBOT_PALETTE.ember : SUPERBOT_PALETTE.sand
                }
                type="monochrome"
              />
            </Pressable>
          </View>
        </View>

        {/* Inline Anchored Scope Popovers (never restart Talk) */}
        {openPopover === "project" ? (
          <View
            accessibilityLabel={gt`Projects`}
            className="mx-4 mb-2 rounded-2xl p-2"
            style={{
              backgroundColor: SUPERBOT_PALETTE.surfaceElevated,
              borderWidth: 1,
              borderColor: SUPERBOT_PALETTE.border,
            }}
          >
            <Text
              textRole="caption"
              style={{ color: SUPERBOT_PALETTE.sand }}
              className="px-2 pb-1.5 pt-1 font-t3-medium"
            >
              <T>Project scope</T>
            </Text>
            {projectScope.projects.length === 0 ? (
              <Text
                textRole="footnote"
                style={{ color: SUPERBOT_PALETTE.muted }}
                className="px-2 py-2"
              >
                <T>No projects on this environment.</T>
              </Text>
            ) : (
              projectScope.projects.map((project) => {
                const selected = projectScope.activeProject?.id === project.id;
                return (
                  <Pressable
                    key={project.id}
                    accessibilityRole="radio"
                    accessibilityState={{ checked: selected }}
                    onPress={() => {
                      const nextScopedProjectId = serverConfig
                        ? resolveScopedSuperbotProjectId({
                            environmentId,
                            projectId: project.id,
                            settings: serverConfig.settings,
                            threads: envThreads,
                          })
                        : project.id;
                      const nextSuperbotThread = serverConfig
                        ? resolveDedicatedSuperbotOwner({
                            threads: envThreads,
                            serverConfigs: new Map([[environmentId, serverConfig]]),
                            projectId: nextScopedProjectId,
                          }).superbotThread
                        : null;
                      if (
                        isMobileTalkActive(talk.state) &&
                        talk.target?.environmentId === environmentId &&
                        nextSuperbotThread &&
                        talk.target.threadId !== nextSuperbotThread.id
                      ) {
                        endMobileTalkAudio();
                      }
                      setSelectedProjectId(project.id);
                      setOpenPopover(null);
                    }}
                    className="min-h-[44px] flex-row items-center justify-between rounded-xl px-2.5 py-2 active:opacity-80"
                    style={{
                      backgroundColor: selected ? SUPERBOT_PALETTE.copperTint : "transparent",
                    }}
                  >
                    <Text
                      textRole="footnote"
                      style={{
                        color: selected ? SUPERBOT_PALETTE.ember : SUPERBOT_PALETTE.ivory,
                      }}
                      className="flex-1 font-t3-medium"
                      numberOfLines={1}
                    >
                      {project.title}
                    </Text>
                    {selected ? (
                      <SymbolView
                        name="checkmark"
                        size={13}
                        tintColor={SUPERBOT_PALETTE.copper}
                        type="monochrome"
                      />
                    ) : null}
                  </Pressable>
                );
              })
            )}
          </View>
        ) : null}

        {openPopover === "harness" ? (
          <View
            accessibilityLabel={gt`${{ product: "Kilne" }} harness options`}
            className="mx-4 mb-2 rounded-2xl p-2"
            style={{
              backgroundColor: SUPERBOT_PALETTE.surfaceElevated,
              borderWidth: 1,
              borderColor: SUPERBOT_PALETTE.border,
            }}
          >
            <Text
              textRole="caption"
              style={{ color: SUPERBOT_PALETTE.sand }}
              className="px-2 pb-1.5 pt-1 font-t3-medium"
            >
              <T>
                <Var>{"Kilne"}</Var> harness
              </T>
            </Text>
            <ScrollView style={{ maxHeight: 220 }}>
              {harnessOptions.map((option) => {
                const selected =
                  activeModelSelection !== null &&
                  isSameSuperbotModelSelection(option.selection, activeModelSelection);
                return (
                  <Pressable
                    key={option.key}
                    accessibilityRole="radio"
                    accessibilityState={{ checked: selected }}
                    onPress={() => {
                      if (superbotThread) {
                        selectThreadModel(
                          {
                            environmentId: superbotThread.environmentId,
                            threadId: superbotThread.id,
                          },
                          option.selection,
                          resolve,
                        );
                        setMobileTalkModelSelection(
                          {
                            environmentId: superbotThread.environmentId,
                            threadId: superbotThread.id,
                          },
                          option.selection,
                        );
                      }
                      setOpenPopover(null);
                    }}
                    className="min-h-[44px] flex-row items-center justify-between rounded-xl px-2.5 py-2 active:opacity-80"
                    style={{
                      backgroundColor: selected ? SUPERBOT_PALETTE.copperTint : "transparent",
                    }}
                  >
                    <Text
                      textRole="footnote"
                      style={{
                        color: selected ? SUPERBOT_PALETTE.ember : SUPERBOT_PALETTE.ivory,
                      }}
                      className="flex-1 font-t3-medium"
                      numberOfLines={1}
                    >
                      {`${option.providerLabel} · ${option.modelLabel}`}
                    </Text>
                    {selected ? (
                      <SymbolView
                        name="checkmark"
                        size={13}
                        tintColor={SUPERBOT_PALETTE.copper}
                        type="monochrome"
                      />
                    ) : null}
                  </Pressable>
                );
              })}
            </ScrollView>
          </View>
        ) : null}

        {openPopover === "thread" || openPopover === "running" ? (
          <View
            accessibilityLabel={gt`Threads in ${{ project: projectScope.activeProjectName }}`}
            className="mx-4 mb-2 rounded-2xl p-2.5"
            style={{
              backgroundColor: SUPERBOT_PALETTE.surfaceElevated,
              borderWidth: 1,
              borderColor: SUPERBOT_PALETTE.border,
            }}
          >
            <Text
              textRole="footnote"
              style={{ color: SUPERBOT_PALETTE.ivory }}
              className="px-2 pb-2 pt-0.5 font-t3-semibold"
            >
              {gt`Threads in ${{ project: projectScope.activeProjectName }}`}
            </Text>
            {projectScope.threads.length === 0 ? (
              <Text
                textRole="footnote"
                style={{ color: SUPERBOT_PALETTE.muted }}
                className="px-2 py-2"
              >
                <T>No work threads in this project yet.</T>
              </Text>
            ) : (
              <ScrollView style={{ maxHeight: 220 }}>
                {projectScope.threads.map((entry) => {
                  const selected = entry.key === effectiveWatchedKey;
                  return (
                    <Pressable
                      key={entry.key}
                      accessibilityRole="radio"
                      accessibilityLabel={`${entry.title}, ${entry.phaseLabel}`}
                      accessibilityState={{ checked: selected }}
                      onPress={() => {
                        setWatchedKey(entry.key);
                        setOpenPopover(null);
                      }}
                      className="min-h-[44px] flex-row items-center justify-between gap-2 rounded-xl px-2.5 py-2 active:opacity-80"
                      style={{
                        backgroundColor: selected ? SUPERBOT_PALETTE.copperTint : "transparent",
                      }}
                    >
                      <View className="flex-1 flex-row items-center gap-2.5">
                        {selected ? (
                          <SymbolView
                            name="checkmark"
                            size={13}
                            tintColor={SUPERBOT_PALETTE.copper}
                            type="monochrome"
                          />
                        ) : (
                          <View
                            className="size-2.5 rounded-full"
                            style={{
                              borderWidth: 1.5,
                              borderColor: statusDotColor(entry),
                            }}
                          />
                        )}
                        <Text
                          textRole="footnote"
                          style={{
                            color: selected ? SUPERBOT_PALETTE.ivory : SUPERBOT_PALETTE.sand,
                          }}
                          className="flex-1 font-t3-medium"
                          numberOfLines={1}
                        >
                          {entry.title}
                        </Text>
                      </View>
                      <Text
                        textRole="caption"
                        style={{
                          color: entry.isRunning
                            ? SUPERBOT_PALETTE.ember
                            : entry.phase === "failed"
                              ? SUPERBOT_PALETTE.coralRose
                              : SUPERBOT_PALETTE.muted,
                        }}
                        className="font-t3-medium"
                      >
                        {entry.phaseLabel}
                      </Text>
                    </Pressable>
                  );
                })}
              </ScrollView>
            )}
          </View>
        ) : null}

        {openPopover === "voice" ? (
          <View
            accessibilityLabel={gt`Voice options`}
            className="mx-4 mb-2 rounded-2xl p-2.5"
            style={{
              backgroundColor: SUPERBOT_PALETTE.surfaceElevated,
              borderWidth: 1,
              borderColor: SUPERBOT_PALETTE.border,
            }}
          >
            <Text
              textRole="footnote"
              style={{ color: SUPERBOT_PALETTE.ivory }}
              className="px-2 pb-1.5 pt-0.5 font-t3-semibold"
            >
              <T>
                <Var>{"Kilne"}</Var> voice
              </T>
            </Text>
            {canSetVoice && configuredVoice !== undefined ? (
              <ScrollView style={{ maxHeight: 200 }}>
                <Pressable
                  accessibilityRole="radio"
                  accessibilityState={{ checked: (pendingVoice ?? configuredVoice) === "" }}
                  onPress={() => selectVoice("")}
                  className="min-h-[44px] flex-row items-center justify-between rounded-xl px-2.5 py-2 active:opacity-80"
                >
                  <Text textRole="footnote" style={{ color: SUPERBOT_PALETTE.ivory }}>
                    <T>Model default</T>
                  </Text>
                  {(pendingVoice ?? configuredVoice) === "" ? (
                    <SymbolView
                      name="checkmark"
                      size={13}
                      tintColor={SUPERBOT_PALETTE.copper}
                      type="monochrome"
                    />
                  ) : null}
                </Pressable>
                {GEMINI_LIVE_VOICES.map((voice) => {
                  const selected = (pendingVoice ?? configuredVoice) === voice.name;
                  return (
                    <Pressable
                      key={voice.name}
                      accessibilityRole="radio"
                      accessibilityState={{ checked: selected }}
                      onPress={() => selectVoice(voice.name)}
                      className="min-h-[44px] flex-row items-center justify-between rounded-xl px-2.5 py-2 active:opacity-80"
                    >
                      <Text textRole="footnote" style={{ color: SUPERBOT_PALETTE.ivory }}>
                        {`${voice.name} · ${voice.style}`}
                      </Text>
                      {selected ? (
                        <SymbolView
                          name="checkmark"
                          size={13}
                          tintColor={SUPERBOT_PALETTE.copper}
                          type="monochrome"
                        />
                      ) : null}
                    </Pressable>
                  );
                })}
              </ScrollView>
            ) : (
              <Text
                textRole="caption"
                style={{ color: SUPERBOT_PALETTE.muted }}
                className="px-2 py-2"
              >
                <T>Voice preference requires settings write access on this environment.</T>
              </Text>
            )}
          </View>
        ) : null}

        {/* Centerpiece (Orb default / optional Mascot) + Zero-Footprint Appearance Overlay */}
        {!keyboardShowing ? (
          <View className="shrink-0">
            <SuperbotCenterpiece
              appearance={appearance}
              onChangeAppearance={setAppearance}
              phase={talk.state.phase}
              onInterrupt={interruptMobileTalk}
              compact={feedExpanded}
            />
            <View className="flex-row items-center justify-center gap-2 pb-1">
              {isConnecting ? (
                <AppActivityIndicator size="small" colorClassName="accent-icon" />
              ) : null}
              <Text
                accessibilityLiveRegion="polite"
                textRole="body"
                style={{ color: SUPERBOT_PALETTE.ivory }}
                className="font-t3-semibold text-[18px]"
              >
                {stateLabel}
              </Text>
            </View>
            {liveTranscript.length > 0 ? (
              <View
                accessibilityLiveRegion="polite"
                className="gap-0.5 px-6 pb-1"
                testID="superbot-talk-live-transcript"
              >
                {liveTranscript.map((entry) => (
                  <Text
                    key={entry.id}
                    textRole="footnote"
                    style={{
                      color: entry.role === "user" ? SUPERBOT_PALETTE.muted : SUPERBOT_PALETTE.sand,
                    }}
                    className="text-center"
                    numberOfLines={entry.role === "assistant" ? 3 : 2}
                  >
                    {entry.role === "user" ? gt`You: ${{ text: entry.text }}` : entry.text}
                  </Text>
                ))}
              </View>
            ) : talk.caption && classifyNonHumanTranscriptBlockReason(talk.caption) === null ? (
              <Text
                accessibilityLiveRegion="polite"
                textRole="footnote"
                style={{ color: SUPERBOT_PALETTE.sand }}
                className="px-6 pb-1 text-center"
                numberOfLines={2}
              >
                {talk.caption}
              </Text>
            ) : null}
          </View>
        ) : null}

        {/* In-view Talk error card with Try again recovery */}
        {activeError !== null ? (
          <View
            className="mx-4 my-1.5 items-center gap-2.5 rounded-2xl px-4 py-3"
            style={{
              backgroundColor: SUPERBOT_PALETTE.roseTint,
              borderWidth: 1,
              borderColor: "rgba(217, 78, 74, 0.36)",
            }}
          >
            <Text
              accessibilityRole="alert"
              textRole="footnote"
              style={{ color: SUPERBOT_PALETTE.ivory }}
              className="text-center"
              selectable
            >
              {activeError}
            </Text>
            {unavailableError === null && onStartOrRetryTalk ? (
              <Button
                label={gt`Try again`}
                size="compact"
                tone="secondary"
                onPress={() => onStartOrRetryTalk(retryOverride)}
              />
            ) : null}
          </View>
        ) : null}

        {/* Always-visible three-speaker conversation: You, Superbot, and the named work thread. */}
        <ScrollView
          className="flex-1"
          contentContainerClassName="gap-3 px-4 py-2"
          keyboardShouldPersistTaps="handled"
        >
          {conversationProjection.entries.length > 0 ? (
            conversationProjection.entries.map((entry) => {
              const speaker = conversationSpeakerLabel(entry, gt);
              const time = formatMessageTime(entry.createdAt);
              return (
                <View
                  key={entry.id}
                  accessibilityLabel={`${speaker}${time ? `, ${time}` : ""}: ${entry.text}`}
                  className="gap-0.5"
                >
                  <View className="flex-row items-center gap-1.5">
                    <Text
                      textRole="caption"
                      style={{
                        color:
                          entry.speaker === "t3bot"
                            ? SUPERBOT_PALETTE.ember
                            : entry.speaker === "superbot"
                              ? SUPERBOT_PALETTE.copper
                              : SUPERBOT_PALETTE.sand,
                      }}
                      className="font-t3-medium"
                    >
                      {speaker}
                    </Text>
                    {time ? (
                      <Text
                        textRole="caption"
                        style={{
                          color: SUPERBOT_PALETTE.muted,
                          fontVariant: ["tabular-nums"],
                        }}
                      >
                        {`· ${time}`}
                      </Text>
                    ) : null}
                  </View>
                  <Text
                    textRole="body"
                    style={{ color: SUPERBOT_PALETTE.ivory }}
                    className="text-[15px] leading-[21px]"
                  >
                    {entry.text}
                  </Text>
                </View>
              );
            })
          ) : (
            <Text textRole="footnote" style={{ color: SUPERBOT_PALETTE.muted }} className="py-2">
              {Option.getOrNull(superbotThreadState.error) ??
                (superbotThreadState.status === "empty" ||
                superbotThreadState.status === "synchronizing"
                  ? gt`Loading ${{ product: "Kilne" }} conversation…`
                  : gt`Start speaking or message ${{ product: "Kilne" }} below. Conversation stays here even when Talk is off.`)}
            </Text>
          )}
        </ScrollView>

        {/* Selected-Thread Tile Feed (Collapsed summary + Expanded real detail + Pause tile feed only) */}
        <View className="mx-4 mb-2 shrink-0">
          {!feedExpanded ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={
                displayedFeed.events.length > 0
                  ? displayedFeed.paused
                    ? gt`Thread updates, ${{ count: displayedFeed.events.length }} updates, paused`
                    : gt`Thread updates, ${{ count: displayedFeed.events.length }} updates`
                  : displayedFeed.paused
                    ? gt`Thread updates, paused`
                    : gt`Thread updates`
              }
              accessibilityState={{ expanded: false }}
              onPress={() => setFeedExpanded(true)}
              className="min-h-[44px] flex-row items-center justify-between gap-2 rounded-2xl px-4 py-2.5 active:opacity-80"
              style={{
                backgroundColor: SUPERBOT_PALETTE.surface,
                borderWidth: 1,
                borderColor: SUPERBOT_PALETTE.border,
              }}
            >
              <View className="min-w-0 flex-1 flex-row items-center gap-2">
                <Text
                  textRole="footnote"
                  style={{ color: SUPERBOT_PALETTE.ivory }}
                  className="font-t3-semibold"
                >
                  <T>Thread updates</T>
                </Text>
                <Text
                  textRole="caption"
                  style={{ color: SUPERBOT_PALETTE.sand }}
                  className="min-w-0 flex-1"
                  numberOfLines={1}
                >
                  {displayedFeed.paused
                    ? displayedFeed.pendingNewCount > 0
                      ? gt`Paused · ${{ count: displayedFeed.pendingNewCount }} new`
                      : gt`Paused`
                    : displayedFeed.headline}
                </Text>
              </View>
              <SymbolView
                name="chevron.right"
                size={12}
                tintColor={SUPERBOT_PALETTE.sand}
                type="monochrome"
              />
            </Pressable>
          ) : (
            <View
              accessibilityLabel={gt`Thread updates panel`}
              className="gap-2 rounded-2xl p-3"
              style={{
                backgroundColor: SUPERBOT_PALETTE.surface,
                borderWidth: 1,
                borderColor: SUPERBOT_PALETTE.border,
              }}
            >
              <View className="flex-row items-center justify-between gap-2">
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={gt`Collapse thread updates`}
                  accessibilityState={{ expanded: true }}
                  onPress={() => setFeedExpanded(false)}
                  className="min-h-[36px] flex-1 flex-row items-center gap-2 active:opacity-80"
                >
                  <Text
                    textRole="footnote"
                    style={{ color: SUPERBOT_PALETTE.ivory }}
                    className="font-t3-semibold"
                  >
                    <T>Thread updates</T>
                  </Text>
                  <SymbolView
                    name="chevron.up"
                    size={12}
                    tintColor={SUPERBOT_PALETTE.sand}
                    type="monochrome"
                  />
                </Pressable>

                {displayedFeed.paused ? (
                  <View className="flex-row items-center gap-2">
                    <Text
                      textRole="caption"
                      style={{
                        color: SUPERBOT_PALETTE.ember,
                        fontVariant: ["tabular-nums"],
                      }}
                      className="font-t3-medium"
                    >
                      {displayedFeed.pendingNewCount > 0
                        ? gt`Paused · ${{ count: displayedFeed.pendingNewCount }} new`
                        : gt`Paused`}
                    </Text>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={gt`Resume thread updates feed`}
                      onPress={() => setPauseState(UNPAUSED_THREAD_FEED)}
                      className="min-h-[32px] justify-center rounded-full px-2.5 py-1 active:opacity-75"
                      style={{ backgroundColor: SUPERBOT_PALETTE.copperTint }}
                    >
                      <Text
                        textRole="caption"
                        style={{ color: SUPERBOT_PALETTE.ember }}
                        className="font-t3-semibold"
                      >
                        <T>Resume</T>
                      </Text>
                    </Pressable>
                  </View>
                ) : (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={gt`Pause thread updates feed`}
                    accessibilityHint={gt`Pauses only the thread updates tile feed without affecting Talk audio`}
                    onPress={() => setPauseState(createPausedThreadFeedState(liveFeed))}
                    className="min-h-[32px] flex-row items-center gap-1 rounded-full px-2.5 py-1 active:opacity-75"
                    style={{
                      backgroundColor: SUPERBOT_PALETTE.surfaceElevated,
                      borderWidth: 1,
                      borderColor: SUPERBOT_PALETTE.border,
                    }}
                  >
                    <SymbolView
                      name="pause"
                      size={10}
                      tintColor={SUPERBOT_PALETTE.sand}
                      type="monochrome"
                    />
                    <Text
                      textRole="caption"
                      style={{ color: SUPERBOT_PALETTE.sand }}
                      className="font-t3-medium"
                    >
                      <T>Pause</T>
                    </Text>
                  </Pressable>
                )}
              </View>

              {/* Selected thread summary header */}
              <View className="gap-0.5">
                <Text
                  textRole="footnote"
                  style={{ color: SUPERBOT_PALETTE.ivory }}
                  className="font-t3-medium"
                  numberOfLines={2}
                >
                  {displayedFeed.headline}
                </Text>
                {liveFeed.threadTitle ? (
                  <Text textRole="caption" style={{ color: SUPERBOT_PALETTE.muted }}>
                    {[liveFeed.threadTitle, displayedFeed.latestTimeLabel]
                      .filter(Boolean)
                      .join(" · ")}
                  </Text>
                ) : null}
              </View>

              {/* Actual selected-thread turn-item tiles */}
              {displayedFeed.events.length > 0 ? (
                <ScrollView style={{ maxHeight: 136 }}>
                  <View className="gap-2 pt-1">
                    {displayedFeed.events.map((event) => (
                      <View
                        key={event.id}
                        accessibilityLabel={`${event.badge}: ${event.summary}${
                          event.detail ? `, ${event.detail}` : ""
                        }`}
                        className="flex-row items-start gap-2"
                      >
                        <View
                          className="mt-0.5 rounded-md px-2 py-0.5"
                          style={{ backgroundColor: SUPERBOT_PALETTE.surfaceElevated }}
                        >
                          <Text
                            textRole="caption"
                            style={{ color: toneColor(event.tone) }}
                            className="font-t3-medium"
                          >
                            {event.badge}
                          </Text>
                        </View>
                        <View className="min-w-0 flex-1">
                          <Text
                            textRole="caption"
                            style={{ color: SUPERBOT_PALETTE.ivory }}
                            numberOfLines={2}
                          >
                            {event.summary}
                          </Text>
                          {event.detail ? (
                            <Text
                              textRole="caption"
                              style={{ color: SUPERBOT_PALETTE.muted }}
                              numberOfLines={event.badge === "report" ? undefined : 2}
                            >
                              {event.detail}
                            </Text>
                          ) : null}
                        </View>
                      </View>
                    ))}
                  </View>
                </ScrollView>
              ) : (
                <Text textRole="caption" style={{ color: SUPERBOT_PALETTE.muted }}>
                  <T>No tool or execution events recorded for this thread yet.</T>
                </Text>
              )}
            </View>
          )}
        </View>

        {/* Dedicated Superbot Composer (+ attachments & up-arrow send, works with or without Talk audio) */}
        <View className="shrink-0 px-4 pb-2">
          {stripAttachments.length > 0 && superbotDraftKey ? (
            <View className="pb-2">
              <ComposerAttachmentStrip
                environmentId={environmentId}
                attachments={stripAttachments}
                onRemove={(attachmentId) =>
                  removeComposerDraftAttachment(superbotDraftKey, attachmentId)
                }
              />
            </View>
          ) : null}
          {sendError ? (
            <Text
              accessibilityRole="alert"
              textRole="caption"
              style={{ color: SUPERBOT_PALETTE.coralRose }}
              className="pb-1.5"
            >
              {sendError}
            </Text>
          ) : null}
          <View
            className="flex-row items-center gap-2 rounded-full px-1.5 py-1"
            style={{
              backgroundColor: SUPERBOT_PALETTE.surface,
              borderWidth: 1,
              borderColor: SUPERBOT_PALETTE.border,
            }}
          >
            <ComposerAttachmentButton
              supportsFiles={serverConfig !== null}
              disabled={sending || !canOperate || !superbotThread}
              onPickMedia={onPickDraftMedia}
              onPickFiles={onPickDraftFiles}
            />
            <TextInput
              accessibilityLabel={gt`Message ${{ product: "Kilne" }}`}
              placeholder={gt`Message ${{ product: "Kilne" }}`}
              placeholderTextColor={SUPERBOT_PALETTE.muted}
              multiline
              editable={!sending && Boolean(superbotThread)}
              value={superbotDraft.text}
              onChangeText={(nextText) => {
                if (superbotDraftKey) setComposerDraftText(superbotDraftKey, nextText);
              }}
              style={{
                flex: 1,
                color: SUPERBOT_PALETTE.ivory,
                fontSize: 16,
                maxHeight: 96,
                paddingVertical: 8,
              }}
            />
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={
                sending
                  ? gt`Sending message to ${{ product: "Kilne" }}`
                  : gt`Send message to ${{ product: "Kilne" }}`
              }
              accessibilityState={{ disabled: !canSend }}
              disabled={!canSend}
              onPress={() => void handleSend()}
              className="size-[40px] items-center justify-center rounded-full active:opacity-80 disabled:opacity-40"
              style={{
                backgroundColor: canSend
                  ? SUPERBOT_PALETTE.copper
                  : SUPERBOT_PALETTE.surfaceElevated,
              }}
            >
              <SymbolView
                name="arrow.up"
                size={18}
                tintColor={canSend ? SUPERBOT_PALETTE.canvas : SUPERBOT_PALETTE.sand}
                type="monochrome"
              />
            </Pressable>
          </View>
        </View>

        {/* Bottom 3-Control Audio Dock: Speaker Mute | End Talk / Start Talk | Mic Mute */}
        <View className="flex-row items-center justify-evenly px-6 pb-3 pt-1">
          {/* Speaker Mute */}
          <View className="items-center gap-1">
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={
                talk.speakerMuted
                  ? gt`Unmute ${{ product: "Kilne" }} speaker`
                  : gt`Mute ${{ product: "Kilne" }} speaker`
              }
              accessibilityState={{ selected: talk.speakerMuted, disabled: !talkActive }}
              disabled={!talkActive}
              onPress={() => setMobileTalkSpeakerMuted(!talk.speakerMuted)}
              className="size-[52px] items-center justify-center rounded-full active:opacity-80 disabled:opacity-40"
              style={{
                backgroundColor: talk.speakerMuted
                  ? SUPERBOT_PALETTE.roseTint
                  : SUPERBOT_PALETTE.surfaceElevated,
                borderWidth: 1,
                borderColor: talk.speakerMuted
                  ? "rgba(217, 78, 74, 0.45)"
                  : SUPERBOT_PALETTE.border,
              }}
            >
              <SpeakerIcon
                muted={talk.speakerMuted}
                color={talk.speakerMuted ? SUPERBOT_PALETTE.coralRose : SUPERBOT_PALETTE.ivory}
              />
            </Pressable>
            <Text
              textRole="caption"
              style={{
                color: talk.speakerMuted ? SUPERBOT_PALETTE.coralRose : SUPERBOT_PALETTE.sand,
              }}
            >
              {talk.speakerMuted ? gt`Muted` : gt`Speaker`}
            </Text>
          </View>

          {/* Center: End Talk (audio-only) when active, or Start Talk when stopped */}
          <View className="items-center gap-1">
            {talkActive ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={gt`End Talk`}
                accessibilityHint={gt`Ends Talk audio while keeping ${{ product: "Kilne" }} conversation open`}
                onPress={endMobileTalkAudio}
                className="size-[58px] items-center justify-center rounded-full active:opacity-85"
                style={{ backgroundColor: SUPERBOT_PALETTE.coralRose }}
              >
                <SymbolView
                  name="xmark"
                  size={22}
                  tintColor={SUPERBOT_PALETTE.ivory}
                  type="monochrome"
                />
              </Pressable>
            ) : (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={gt`Start Talk`}
                accessibilityHint={gt`Starts ${{ product: "Kilne" }} Talk audio in this conversation`}
                accessibilityState={{ disabled: onStartOrRetryTalk === null }}
                disabled={onStartOrRetryTalk === null}
                onPress={() => onStartOrRetryTalk?.(retryOverride)}
                className="size-[58px] items-center justify-center rounded-full active:opacity-85 disabled:opacity-45"
                style={{ backgroundColor: SUPERBOT_PALETTE.copper }}
              >
                <SuperbotOpenGlyph size={26} color={SUPERBOT_PALETTE.canvas} />
              </Pressable>
            )}
            <Text textRole="caption" style={{ color: SUPERBOT_PALETTE.sand }}>
              {talkActive ? gt`End Talk` : gt`Start Talk`}
            </Text>
          </View>

          {/* Mic Mute */}
          <View className="items-center gap-1">
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={talk.micMuted ? gt`Unmute microphone` : gt`Mute microphone`}
              accessibilityState={{ selected: talk.micMuted, disabled: !talkActive }}
              disabled={!talkActive}
              onPress={() => setMobileTalkMicMuted(!talk.micMuted)}
              className="size-[52px] items-center justify-center rounded-full active:opacity-80 disabled:opacity-40"
              style={{
                backgroundColor: talk.micMuted
                  ? SUPERBOT_PALETTE.roseTint
                  : SUPERBOT_PALETTE.surfaceElevated,
                borderWidth: 1,
                borderColor: talk.micMuted ? "rgba(217, 78, 74, 0.45)" : SUPERBOT_PALETTE.border,
              }}
            >
              <MicIcon
                muted={talk.micMuted}
                color={talk.micMuted ? SUPERBOT_PALETTE.coralRose : SUPERBOT_PALETTE.ivory}
              />
            </Pressable>
            <Text
              textRole="caption"
              style={{
                color: talk.micMuted ? SUPERBOT_PALETTE.coralRose : SUPERBOT_PALETTE.sand,
              }}
            >
              {talk.micMuted ? gt`Mic off` : gt`Mic`}
            </Text>
          </View>
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
