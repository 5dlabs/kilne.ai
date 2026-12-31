import type { IndirectUploadRoute } from "@t3tools/client-runtime/connection";
import {
  SuperbotAttachmentComposer,
  type SuperbotDraftAttachment,
} from "./SuperbotAttachmentComposer";
import type { GeminiLiveVoiceSetting } from "@t3tools/contracts/voiceSession";
import type { ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { GEMINI_LIVE_VOICES } from "@t3tools/contracts/voiceSession";
import type { SuperbotTaskOption, SuperbotTaskSelection } from "@t3tools/shared/superbotTaskPicker";
import {
  CheckIcon,
  ChevronRightIcon,
  MicIcon,
  MicOffIcon,
  Minimize2Icon,
  MonitorIcon,
  RotateCwIcon,
  Volume2Icon,
  VolumeXIcon,
  XIcon,
} from "lucide-react";
import { type ReactNode, type RefObject, useEffect, useRef, useState } from "react";
import { T, useGT, Var } from "gt-react";
import type { MotionValue } from "./beui/lib/motion";
import { SuperbotOpenGlyph } from "./SuperbotOpenGlyph";
import { SuperbotThreadUpdatesFeed } from "./SuperbotThreadUpdatesFeed";
import { SuperbotVisualPresence } from "./SuperbotVisualPresence";
import {
  classifyNonHumanTranscriptBlockReason,
  type SuperbotApprovedConversationItem,
  type SuperbotProjectScopeSummary,
  type SuperbotThreadUpdateTile,
} from "./superbotApprovedFlowProjection";
import type { SuperbotLifecycleStatus, SuperbotPresenceAppearance } from "./superbotSurfaceStore";
import { useFollowLatestScroll } from "./useFollowLatestScroll";
import "./superbot-approved-flow.css";

export interface SuperbotHarnessOptionItem {
  readonly key: string;
  readonly label: string;
}

export interface SuperbotApprovedSessionProps {
  readonly status: SuperbotLifecycleStatus;
  readonly appearance: SuperbotPresenceAppearance;
  readonly activity: MotionValue<number>;
  readonly micMuted: boolean;
  readonly speakerMuted: boolean;
  readonly error?: string | undefined;
  readonly speakingCaption?: string | undefined;
  readonly conversationItems: ReadonlyArray<SuperbotApprovedConversationItem>;
  readonly conversationScopeKey: string;
  readonly conversationThreadId: ThreadId | null;
  readonly projectScope: SuperbotProjectScopeSummary;
  readonly selectedTask: SuperbotTaskOption | null;
  readonly selectedTaskLoading: boolean;
  readonly threadUpdateTiles: ReadonlyArray<SuperbotThreadUpdateTile>;
  readonly harnessOptions: ReadonlyArray<SuperbotHarnessOptionItem>;
  readonly selectedHarnessKey: string | null;
  readonly canOperateHarness: boolean;
  readonly showVoiceSelector: boolean;
  readonly effectiveGeminiVoice: GeminiLiveVoiceSetting;
  readonly canChangeVoice: boolean;
  readonly textInputDisabled: boolean;
  readonly primaryActionRef?: RefObject<HTMLButtonElement | null>;
  readonly onAppearanceChange: (next: SuperbotPresenceAppearance) => void;
  readonly onProjectScopeChange: (projectId: ProjectId | null) => void;
  readonly onSelectTask: (next: SuperbotTaskSelection | null) => void;
  readonly onHarnessChange: (key: string) => void;
  readonly onVoiceChange: (voice: string) => void;
  readonly onStartTalk: () => void;
  readonly onEndTalk: () => void;
  readonly onMicMutedChange: (muted: boolean) => void;
  readonly onSpeakerMutedChange: (muted: boolean) => void;
  readonly onInterrupt: () => void;
  readonly onDockBack: () => void;
  readonly onSendText: (
    text: string,
    attachments: ReadonlyArray<SuperbotDraftAttachment>,
  ) => Promise<void>;
  readonly fileStagingLimit: number | null;
  readonly indirectUploadRoute: IndirectUploadRoute | null;
  readonly allowAttachments: boolean;
  readonly computerOpen?: boolean;
  readonly computerLayout?: "split" | "focus";
  readonly onToggleComputer?: () => void;
  readonly onComputerLayoutChange?: (layout: "split" | "focus") => void;
  readonly computerPane?: ReactNode;
}

function progressToneAttr(status: SuperbotTaskOption["progress"]["status"]): string {
  if (status === "running") return "running";
  if (status === "completed") return "done";
  if (status === "failed") return "failed";
  return "neutral";
}

/**
 * Approved warm graphite/ivory desktop Superbot surface.
 * Preserves persistent Superbot conversation independently of optional Talk audio,
 * scopes work-thread updates strictly to the selected thread, and supports cosmetic
 * Orb/Mascot switching without restarting audio.
 */
export function SuperbotApprovedSession({
  status,
  appearance,
  activity,
  micMuted,
  speakerMuted,
  error,
  speakingCaption,
  conversationItems,
  conversationScopeKey,
  conversationThreadId,
  projectScope,
  selectedTask,
  selectedTaskLoading,
  threadUpdateTiles,
  harnessOptions,
  selectedHarnessKey,
  canOperateHarness,
  showVoiceSelector,
  effectiveGeminiVoice,
  canChangeVoice,
  textInputDisabled,
  primaryActionRef,
  onAppearanceChange,
  onProjectScopeChange,
  onSelectTask,
  onHarnessChange,
  onVoiceChange,
  onStartTalk,
  onEndTalk,
  onMicMutedChange,
  onSpeakerMutedChange,
  onInterrupt,
  onDockBack,
  onSendText,
  fileStagingLimit,
  indirectUploadRoute,
  allowAttachments,
  computerOpen = false,
  computerLayout = "split",
  onToggleComputer,
  onComputerLayoutChange,
  computerPane,
}: SuperbotApprovedSessionProps) {
  const gt = useGT();
  const [threadsPopoverOpen, setThreadsPopoverOpen] = useState(false);
  const threadsPopoverRef = useRef<HTMLDivElement | null>(null);
  const isComputerVisible = Boolean(computerOpen && computerPane);

  const isTalkActive =
    status === "connecting" ||
    status === "listening" ||
    status === "thinking" ||
    status === "speaking";

  const lastMessage = conversationItems.at(-1);
  const { ref: conversationScrollRef, onScroll: handleConversationScroll } = useFollowLatestScroll({
    scopeKey: conversationScopeKey,
    contentSignature: `${conversationItems.length}:${lastMessage?.id ?? ""}:${lastMessage?.text.length ?? 0}:${speakingCaption?.length ?? 0}`,
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Closes the project threads popover on outside click or Escape inside the owning document (including about:blank popouts).
  useEffect(() => {
    if (!threadsPopoverOpen) return;
    const ownerDoc = threadsPopoverRef.current?.ownerDocument ?? document;
    const handlePointerDown = (event: MouseEvent) => {
      const target = event.target as Node | null;
      if (target && threadsPopoverRef.current?.contains(target)) return;
      setThreadsPopoverOpen(false);
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        setThreadsPopoverOpen(false);
      }
    };
    ownerDoc.addEventListener("mousedown", handlePointerDown);
    ownerDoc.addEventListener("keydown", handleKeyDown);
    return () => {
      ownerDoc.removeEventListener("mousedown", handlePointerDown);
      ownerDoc.removeEventListener("keydown", handleKeyDown);
    };
  }, [threadsPopoverOpen]);

  const handleSelectThreadId = (nextThreadId: string) => {
    if (!nextThreadId) {
      onSelectTask(null);
      return;
    }
    const matched =
      projectScope.scopedThreads.find((option) => option.threadId === nextThreadId) ??
      (selectedTask?.threadId === nextThreadId ? selectedTask : undefined);
    if (!matched) return;
    onSelectTask({
      environmentId: matched.environmentId,
      threadId: matched.threadId,
      title: matched.title,
    });
  };

  const trimmedCaption = speakingCaption?.trim() ?? "";
  const showLiveSpeakingCaption =
    trimmedCaption.length > 0 &&
    !classifyNonHumanTranscriptBlockReason(trimmedCaption) &&
    !conversationItems.some(
      (item) => item.speakerKind === "superbot" && item.text.trim() === trimmedCaption,
    );

  // Ensure the currently selected work thread stays selectable in the Thread dropdown even if
  // the user switched the project filter to inspect another project.
  const threadDropdownOptions: ReadonlyArray<SuperbotTaskOption> =
    selectedTask !== null &&
    !projectScope.scopedThreads.some((option) => option.threadId === selectedTask.threadId)
      ? [selectedTask, ...projectScope.scopedThreads]
      : projectScope.scopedThreads;

  return (
    <div
      data-slot="superbot-approved-session"
      data-voice-status={status}
      className="flex h-full min-h-0 w-full flex-col overflow-hidden"
    >
      {/* Top bar: Superbot title, optional Computer toggle, Harness, Thread, optional Voice, and Dock */}
      <header data-slot="superbot-approved-header" className="w-full shrink-0">
        <div
          className={`mx-auto flex w-full ${isComputerVisible ? "max-w-none" : "max-w-3xl"} flex-wrap items-center justify-between gap-2 px-5 py-2.5 sm:flex-nowrap`}
        >
          <div className="flex min-w-0 shrink-0 items-center gap-2">
            <h1 data-slot="superbot-title" className="text-sm font-semibold tracking-tight">
              <T>Kilne</T>
            </h1>
            {onToggleComputer ? (
              <button
                type="button"
                data-slot="superbot-computer-toggle"
                aria-pressed={Boolean(computerOpen)}
                aria-label={computerOpen ? gt`Hide Computer viewer` : gt`Show Computer viewer`}
                onClick={onToggleComputer}
                className="inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1 text-2xs font-medium"
              >
                <MonitorIcon className="size-3" aria-hidden="true" />
                <span>
                  <T>Computer</T>
                </span>
              </button>
            ) : null}
          </div>

          <div className="flex min-w-0 flex-wrap items-center justify-end gap-1.5 sm:flex-nowrap">
            {harnessOptions.length > 0 && selectedHarnessKey !== null ? (
              <label
                data-slot="superbot-select-pill"
                className="inline-flex max-w-44 items-center gap-1 rounded-full px-2.5 py-1 text-2xs"
              >
                <span className="shrink-0 font-medium">
                  <T>Harness</T>
                </span>
                <select
                  data-slot="superbot-model-selector"
                  aria-label={gt`Kilne harness and model`}
                  value={selectedHarnessKey}
                  disabled={!canOperateHarness}
                  onChange={(event) => onHarnessChange(event.target.value)}
                  className="min-w-0 max-w-28 truncate text-2xs font-medium"
                >
                  {harnessOptions.map((option) => (
                    <option key={option.key} value={option.key}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </label>
            ) : null}

            <label
              data-slot="superbot-select-pill"
              className="inline-flex max-w-48 items-center gap-1 rounded-full px-2.5 py-1 text-2xs"
            >
              <span className="shrink-0 font-medium">
                <T>Thread</T>
              </span>
              <select
                data-slot="superbot-thread-selector"
                aria-label={gt`Selected work thread`}
                value={selectedTask?.threadId ?? ""}
                onChange={(event) => handleSelectThreadId(event.target.value)}
                className="min-w-0 max-w-32 truncate text-2xs font-medium"
              >
                <option value="">
                  <T>None</T>
                </option>
                {threadDropdownOptions.map((option) => (
                  <option key={option.threadId} value={option.threadId}>
                    {option.title}
                  </option>
                ))}
              </select>
            </label>

            {showVoiceSelector ? (
              <label
                data-slot="superbot-select-pill"
                className="inline-flex max-w-40 items-center gap-1 rounded-full px-2.5 py-1 text-2xs"
              >
                <span className="shrink-0 font-medium">
                  <T>Voice</T>
                </span>
                <select
                  data-slot="superbot-voice-selector"
                  aria-label={gt`Kilne Gemini Live voice`}
                  value={effectiveGeminiVoice}
                  disabled={!canChangeVoice}
                  onChange={(event) => onVoiceChange(event.target.value)}
                  className="min-w-0 max-w-24 truncate text-2xs font-medium"
                >
                  <option value="">
                    <T>Default (Puck)</T>
                  </option>
                  {GEMINI_LIVE_VOICES.map((voice) => (
                    <option key={voice.name} value={voice.name}>
                      {voice.name} · {voice.style}
                    </option>
                  ))}
                </select>
              </label>
            ) : null}

            <button
              type="button"
              data-slot="superbot-icon-button"
              aria-label={gt`Dock back into Kilne`}
              onClick={onDockBack}
              className="inline-flex size-7 shrink-0 items-center justify-center rounded-full"
            >
              <Minimize2Icon className="size-3.5" aria-hidden="true" />
            </button>
          </div>
        </div>
      </header>

      {/* Project scope bar: 01 Open mark, Project selector, and <N> threads running popover */}
      <div data-slot="superbot-scope-bar" className="w-full shrink-0">
        <div
          className={`mx-auto flex w-full ${isComputerVisible ? "max-w-none" : "max-w-3xl"} items-center justify-between gap-2 px-5 py-2`}
        >
          <div className="flex min-w-0 items-center gap-2">
            <span className="inline-flex shrink-0 items-center justify-center opacity-90">
              <SuperbotOpenGlyph className="size-4" />
            </span>
            <label
              data-slot="superbot-project-pill"
              className="inline-flex min-w-0 max-w-52 items-center gap-1 rounded-full px-2.5 py-1 text-2xs"
            >
              <span className="shrink-0">
                <T>Project ·</T>
              </span>
              <select
                data-slot="superbot-project-selector"
                aria-label={gt`Active project scope`}
                value={projectScope.activeProjectId ?? ""}
                onChange={(event) => {
                  const nextVal = event.target.value;
                  onProjectScopeChange(nextVal ? (nextVal as ProjectId) : null);
                }}
                className="min-w-0 truncate text-2xs font-medium"
              >
                <option value="">
                  <T>All projects</T>
                </option>
                {projectScope.projects.map((project) => (
                  <option key={project.id} value={project.id}>
                    {project.name}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div ref={threadsPopoverRef} className="relative shrink-0">
            <button
              type="button"
              data-slot="superbot-running-threads-trigger"
              data-running-count={String(projectScope.runningCount)}
              aria-haspopup="menu"
              aria-expanded={threadsPopoverOpen}
              onClick={() => setThreadsPopoverOpen((prev) => !prev)}
              className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-2xs font-medium"
            >
              <span>{projectScope.runningLabel}</span>
              <ChevronRightIcon className="size-3" aria-hidden="true" />
            </button>

            {threadsPopoverOpen ? (
              <div
                role="menu"
                aria-label={gt`Threads in ${{ activeProjectName: projectScope.activeProjectName }}`}
                data-slot="superbot-running-threads-popover"
                className="absolute top-9 right-0 w-64 overflow-hidden rounded-2xl py-1"
              >
                <div
                  data-slot="superbot-popover-title"
                  className="px-3.5 py-2 text-2xs font-medium"
                >
                  <T>
                    Threads in <Var>{projectScope.activeProjectName}</Var>
                  </T>
                </div>
                {projectScope.scopedThreads.length === 0 ? (
                  <p data-slot="superbot-popover-meta" className="px-3.5 py-3 text-xs">
                    <T>No active threads in this project.</T>
                  </p>
                ) : (
                  <div className="max-h-60 overflow-y-auto py-1">
                    {projectScope.scopedThreads.map((option) => {
                      const isSelected = selectedTask?.threadId === option.threadId;
                      return (
                        <button
                          key={option.threadId}
                          type="button"
                          role="menuitemradio"
                          aria-checked={isSelected}
                          data-slot="superbot-popover-item"
                          data-thread-id={option.threadId}
                          data-selected={isSelected ? "true" : "false"}
                          onClick={() => {
                            onSelectTask({
                              environmentId: option.environmentId,
                              threadId: option.threadId,
                              title: option.title,
                            });
                            setThreadsPopoverOpen(false);
                          }}
                          className="flex w-full items-center justify-between gap-2 px-3.5 py-2 text-left"
                        >
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-xs font-medium">{option.title}</p>
                            <p
                              data-slot="superbot-popover-meta"
                              data-tone={progressToneAttr(option.progress.status)}
                              className="mt-0.5 text-2xs"
                            >
                              {option.progress.label}
                            </p>
                          </div>
                          {isSelected ? (
                            <CheckIcon className="size-3.5 shrink-0" aria-hidden="true" />
                          ) : null}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            ) : null}
          </div>
        </div>
      </div>

      <div
        data-slot="superbot-workspace"
        data-computer-open={isComputerVisible ? "true" : "false"}
        data-computer-layout={computerLayout}
        className="flex min-h-0 w-full flex-1 overflow-hidden"
      >
        <div
          data-slot="superbot-chat-column"
          className={
            isComputerVisible
              ? "flex min-h-0 w-[min(420px,42%)] shrink-0 flex-col"
              : "mx-auto flex min-h-0 w-full max-w-xl flex-1 flex-col"
          }
        >
          {/* Presence stage: Warm radial Orb / optional Mascot + quiet Appearance overlay */}
          <SuperbotVisualPresence
            status={status}
            appearance={appearance}
            activity={activity}
            micMuted={micMuted}
            speakerMuted={speakerMuted}
            onAppearanceChange={onAppearanceChange}
            onInterrupt={onInterrupt}
            onPrimaryAction={isTalkActive ? undefined : onStartTalk}
          />

          {error ? (
            <div
              role="alert"
              data-slot="superbot-error-banner"
              className="mx-4 mb-2 flex shrink-0 items-center justify-between gap-2 rounded-xl px-3 py-2 text-xs"
            >
              <span className="min-w-0 break-words">{error}</span>
              {status === "error" ? (
                <button
                  type="button"
                  data-slot="superbot-pause-toggle"
                  onClick={onStartTalk}
                  className="shrink-0 text-xs font-medium"
                >
                  <T>Retry</T>
                </button>
              ) : null}
            </div>
          ) : null}

          {/* Always-visible conversation transcript with preserved speaker attribution */}
          <div
            ref={conversationScrollRef}
            onScroll={handleConversationScroll}
            data-slot="superbot-conversation-pane"
            aria-label={gt`Superbot conversation`}
            className="min-h-0 flex-1 space-y-3.5 overflow-y-auto px-4 py-2"
          >
            {conversationItems.length === 0 && !showLiveSpeakingCaption ? (
              <p data-slot="superbot-message-empty" className="py-6 text-center text-xs">
                <T>
                  Start Talk or type below to message Superbot. Your conversation stays here even
                  after Talk ends.
                </T>
              </p>
            ) : (
              <>
                {conversationItems.map((item) => {
                  const headerLabel = item.timestampLabel
                    ? `${item.speakerLabel} · ${item.timestampLabel}`
                    : item.speakerLabel;
                  return (
                    <article
                      key={item.id}
                      data-slot="superbot-conversation-item"
                      data-speaker-kind={item.speakerKind}
                      data-origin-thread-id={item.originThreadId ?? ""}
                      className="space-y-1"
                    >
                      <div
                        data-slot="superbot-speaker-label"
                        data-speaker-kind={item.speakerKind}
                        className="flex items-center gap-1.5 text-2xs font-medium"
                      >
                        <span>{headerLabel}</span>
                        {item.status === "streaming" ? (
                          <span>
                            <T>· live</T>
                          </span>
                        ) : null}
                      </div>
                      <p
                        data-slot="superbot-message-text"
                        className="min-w-0 whitespace-pre-wrap break-words text-sm leading-relaxed"
                      >
                        {item.text}
                      </p>
                    </article>
                  );
                })}

                {showLiveSpeakingCaption ? (
                  <article
                    data-slot="superbot-conversation-item"
                    data-speaker-kind="superbot"
                    className="space-y-1"
                  >
                    <div
                      data-slot="superbot-speaker-label"
                      data-speaker-kind="superbot"
                      className="text-2xs font-medium"
                    >
                      <T>Kilne · speaking</T>
                    </div>
                    <p
                      data-slot="superbot-message-text"
                      className="min-w-0 whitespace-pre-wrap break-words text-sm leading-relaxed"
                    >
                      {trimmedCaption}
                    </p>
                  </article>
                ) : null}
              </>
            )}
          </div>

          {/* Lower control stack: Collapsible Thread updates + Composer + 3-control audio bar */}
          <div className="shrink-0 space-y-2.5 px-4 pt-2 pb-4">
            <SuperbotThreadUpdatesFeed
              selectedTask={selectedTask}
              isLoading={selectedTaskLoading}
              tiles={threadUpdateTiles}
            />

            <SuperbotAttachmentComposer
              threadId={conversationThreadId}
              disabled={textInputDisabled}
              allowAttachments={allowAttachments}
              fileStagingLimit={fileStagingLimit}
              indirectUploadRoute={indirectUploadRoute}
              onSend={onSendText}
            />

            {/* Bottom 3-control audio bar: Prominent Speaker mute, End/Start Talk, Prominent Mic mute */}
            <div
              data-slot="superbot-audio-bar"
              role="group"
              aria-label={gt`Talk audio controls`}
              className="flex items-center justify-center gap-3 pt-1"
            >
              <button
                type="button"
                data-slot="superbot-audio-control"
                data-control="speaker"
                aria-label={speakerMuted ? gt`Unmute speaker` : gt`Mute speaker`}
                aria-pressed={speakerMuted}
                disabled={!isTalkActive}
                onClick={() => onSpeakerMutedChange(!speakerMuted)}
                className="inline-flex h-11 min-w-32 items-center justify-center gap-2 rounded-full px-4 text-xs font-medium"
              >
                {speakerMuted ? (
                  <VolumeXIcon className="size-4 shrink-0" aria-hidden="true" />
                ) : (
                  <Volume2Icon className="size-4 shrink-0" aria-hidden="true" />
                )}
                <span>{speakerMuted ? <T>Speaker muted</T> : <T>Mute speaker</T>}</span>
              </button>

              {isTalkActive ? (
                <button
                  ref={primaryActionRef}
                  type="button"
                  data-slot="superbot-end-talk-button"
                  aria-label={status === "connecting" ? gt`Cancel connection` : gt`End Talk`}
                  onClick={onEndTalk}
                  className="inline-flex size-12 shrink-0 items-center justify-center rounded-full"
                >
                  <XIcon className="size-5" aria-hidden="true" />
                </button>
              ) : (
                <button
                  ref={primaryActionRef}
                  type="button"
                  data-slot="superbot-start-talk-button"
                  aria-label={status === "error" ? gt`Retry Talk` : gt`Start Talk`}
                  onClick={onStartTalk}
                  className="inline-flex size-12 shrink-0 items-center justify-center rounded-full"
                >
                  {status === "error" ? (
                    <RotateCwIcon className="size-5" aria-hidden="true" />
                  ) : (
                    <SuperbotOpenGlyph className="size-5" />
                  )}
                </button>
              )}

              <button
                type="button"
                data-slot="superbot-audio-control"
                data-control="mic"
                aria-label={micMuted ? gt`Unmute microphone` : gt`Mute microphone`}
                aria-pressed={micMuted}
                disabled={!isTalkActive}
                onClick={() => onMicMutedChange(!micMuted)}
                className="inline-flex h-11 min-w-32 items-center justify-center gap-2 rounded-full px-4 text-xs font-medium"
              >
                {micMuted ? (
                  <MicOffIcon className="size-4 shrink-0" aria-hidden="true" />
                ) : (
                  <MicIcon className="size-4 shrink-0" aria-hidden="true" />
                )}
                <span>{micMuted ? <T>Mic muted</T> : <T>Mute mic</T>}</span>
              </button>
            </div>
          </div>
        </div>

        {isComputerVisible ? (
          <section
            data-slot="superbot-computer-pane"
            aria-label={gt`Superbot computer viewer`}
            className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
          >
            {computerLayout === "focus" && onComputerLayoutChange ? (
              <div
                data-slot="superbot-computer-focus-bar"
                className="flex shrink-0 items-center justify-between gap-2 px-3 py-1.5 text-2xs"
              >
                <span className="font-medium">
                  <T>Computer focus view</T>
                </span>
                <button
                  type="button"
                  data-slot="superbot-computer-layout-toggle"
                  onClick={() => onComputerLayoutChange("split")}
                  className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-2xs font-medium"
                >
                  <T>Back to Chat</T>
                </button>
              </div>
            ) : null}
            <div className="flex min-h-0 flex-1 flex-col overflow-hidden">{computerPane}</div>
          </section>
        ) : null}
      </div>
    </div>
  );
}
