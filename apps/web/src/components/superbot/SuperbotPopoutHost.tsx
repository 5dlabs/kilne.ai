import { readPreparedConnection, usePreparedConnection } from "../../state/session";
import * as Option from "effect/Option";
import { ATTACHMENT_ONLY_BOOTSTRAP_PROMPT } from "@t3tools/shared/composerContextReferences";
import { modelSelectionsEqual } from "@t3tools/shared/model";
import {
  readAttachmentUpload,
  retryAttachmentUpload,
  startAttachmentUpload,
} from "../../lib/attachmentUploadQueue";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { environmentServerConfigsAtom, serverEnvironment } from "../../state/server";
import { prepareTurnAttachments } from "../chat/chatViewSend";
import {
  environmentFileUploadLimit,
  fileAttachmentCapabilityBlockReason,
  fileAttachmentStagingLimit,
} from "../chat/composerAttachmentFiles";
import { getComposerSubmissionValidationMessage } from "../chat/composerSubmission";
import type { SuperbotDraftAttachment } from "./SuperbotAttachmentComposer";
import "../computer/computer-space.css";
import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import {
  isValidGeminiLiveVoice,
  type GeminiLiveVoiceSetting,
} from "@t3tools/contracts/voiceSession";
import { MessageId, type ProjectId, type ThreadId } from "@t3tools/contracts/baseSchemas";
import { type ModelSelection } from "@t3tools/contracts/modelSelection";
import { type ServerProvider } from "@t3tools/contracts/server";
import { type ServerSettings } from "@t3tools/contracts/settings";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { useGT } from "gt-react";
import {
  lazy,
  type RefObject,
  Suspense,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { createPortal } from "react-dom";
import { useUpdateEnvironmentSettings } from "../../hooks/useSettings";
import { useStableCallback } from "../../hooks/useStableCallback";
import { randomUUID } from "../../lib/utils";
import {
  interruptVoiceConversation,
  setRealtimeVoiceGeminiVoice,
  setVoiceConversationMicMuted,
  setVoiceConversationSpeakerMuted,
  stopVoiceConversation,
  syncRealtimeVoiceModelSelection,
  useVoiceConversation,
} from "../../speech/voiceConversation";
import { useThreadProjection, useVisibleThreadShells } from "../../state/entities";
import { primaryEnvironmentIdAtom } from "../../state/primaryEnvironment";
import { useEnvironmentShellStatus } from "../../state/shell";
import { threadEnvironment } from "../../state/threads";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { TooltipPortalContainerProvider, TooltipProvider } from "../ui/tooltip";
import { SuperbotApprovedSession } from "./SuperbotApprovedSession";
import {
  deriveProjectScopeSummary,
  projectApprovedConversationItems,
  projectSelectedThreadUpdates,
} from "./superbotApprovedFlowProjection";
import {
  dockBackSuperbot,
  mapSnapshotToVoiceAgentStatus,
  markSuperbotPopupBlocked,
  popOutSuperbot,
  registerPopoutHostController,
  setSuperbotAppearance,
  setSuperbotComputerLayout,
  toggleSuperbotComputerPane,
  useSuperbotActivityValue,
  useSuperbotAppearance,
  useSuperbotComputerPane,
  useSuperbotSurface,
} from "./superbotSurfaceStore";
import {
  buildSuperbotTurnPayload,
  resolveSuperbotTaskPickerState,
  selectSuperbotTask,
  useSelectedSuperbotTask,
} from "./superbotTaskContext";
import { useSuperbotThread } from "./useSuperbotThread";

const POPOUT_WINDOW_NAME = "t3-superbot-voice";
const POPOUT_FEATURES = "popup=yes,width=840,height=680,resizable=yes,scrollbars=yes";
const ComputerSpaceViewer = lazy(() =>
  import("../computer/ComputerSpaceViewer").then((module) => ({
    default: module.ComputerSpaceViewer,
  })),
);
const EMPTY_SCOPE_SERVER_SETTINGS_ATOM = Atom.make<ServerSettings | null>(null);

interface SuperbotHarnessOption {
  readonly key: string;
  readonly label: string;
  readonly selection: ModelSelection;
}

function encodeModelSelectionKey(selection: ModelSelection): string {
  return `${selection.instanceId}::${selection.model}`;
}

function buildSuperbotHarnessOptions(
  providers: ReadonlyArray<ServerProvider>,
  currentSelection: ModelSelection | null,
): ReadonlyArray<SuperbotHarnessOption> {
  const options: Array<SuperbotHarnessOption> = [];
  const seen = new Set<string>();
  for (const provider of providers) {
    if (!provider.enabled) continue;
    const providerLabel = provider.displayName ?? provider.driver;
    for (const model of provider.models) {
      const selection: ModelSelection = {
        instanceId: provider.instanceId,
        model: model.slug,
      };
      const key = encodeModelSelectionKey(selection);
      if (seen.has(key)) continue;
      seen.add(key);
      options.push({
        key,
        label: `${providerLabel} · ${model.name || model.slug}`,
        selection,
      });
    }
  }
  if (currentSelection) {
    const currentKey = encodeModelSelectionKey(currentSelection);
    if (!seen.has(currentKey)) {
      options.unshift({
        key: currentKey,
        label: `${currentSelection.instanceId} · ${currentSelection.model}`,
        selection: currentSelection,
      });
    }
  }
  return options;
}

let currentPortalTarget: HTMLElement | null = null;
const portalTargetListeners = new Set<() => void>();

function setSharedPortalTarget(target: HTMLElement | null): void {
  if (currentPortalTarget === target) return;
  currentPortalTarget = target;
  for (const listener of portalTargetListeners) listener();
}

function subscribePortalTarget(listener: () => void): () => void {
  portalTargetListeners.add(listener);
  return () => {
    portalTargetListeners.delete(listener);
  };
}

function getPortalTargetSnapshot(): HTMLElement | null {
  return currentPortalTarget;
}

function cloneDocumentStyles(sourceDoc: Document, targetDoc: Document): void {
  targetDoc.documentElement.className = sourceDoc.documentElement.className;
  targetDoc.documentElement.style.cssText = sourceDoc.documentElement.style.cssText;
  targetDoc.body.className = sourceDoc.body.className;
  targetDoc.body.style.margin = "0";
  targetDoc.body.style.height = "100vh";
  targetDoc.body.style.overflow = "hidden";

  for (const node of sourceDoc.querySelectorAll('style, link[rel="stylesheet"]')) {
    const clone = targetDoc.importNode(node, true);
    if (
      node.tagName === "LINK" &&
      "href" in node &&
      typeof node.href === "string" &&
      node.href.length > 0 &&
      "setAttribute" in clone &&
      typeof clone.setAttribute === "function"
    ) {
      clone.setAttribute("href", node.href);
    }
    targetDoc.head.appendChild(clone);
  }
}

export interface SuperbotPopoutHostProps {
  /** Optional handler to send an alternate typed message to the active Superbot thread. */
  readonly onSendText?: ((text: string) => void | Promise<void>) | undefined;
  /** Optional handler to restart a voice session from the standalone window. */
  readonly onStart?: (() => void) | undefined;
}

/**
 * Same-realm standalone Voice Assistant (Orb Session) host.
 * Uses window.open + ReactDOM.createPortal so popping out and docking back keep the exact
 * same LiveKit session, single microphone publisher, single audio receiver, and
 * live transcript without reconnecting.
 */
export function SuperbotPopoutHost(props: SuperbotPopoutHostProps) {
  const surfaceState = useSuperbotSurface();
  const popupRef = useRef<Window | null>(null);
  const syncOpenAttemptedRef = useRef(false);
  const fallbackFocusRef = useRef<(() => void) | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Registers the popout window controller in the surface store so one-tap clicks can open or focus synchronously inside the user gesture.
  useEffect(() => {
    registerPopoutHostController({
      openOrFocus: () => {
        const existing = popupRef.current;
        if (existing && !existing.closed) {
          existing.focus();
          return;
        }
        if (window.desktopBridge) return;
        syncOpenAttemptedRef.current = true;
        const opened =
          typeof window !== "undefined" && typeof window.open === "function"
            ? window.open("about:blank", POPOUT_WINDOW_NAME, POPOUT_FEATURES)
            : null;
        if (opened && opened.document) {
          popupRef.current = opened;
          opened.focus();
        } else {
          popupRef.current = null;
        }
      },
      focus: () => {
        const existing = popupRef.current;
        if (existing && !existing.closed) {
          existing.focus();
          return;
        }
        fallbackFocusRef.current?.();
      },
    });

    const unsubscribeMenu = window.desktopBridge?.onMenuAction((action) => {
      if (action === "open-super-bot") {
        popOutSuperbot({ autoStartTalk: true });
      }
    });

    return () => {
      unsubscribeMenu?.();
      registerPopoutHostController(null);
      syncOpenAttemptedRef.current = false;
      const existing = popupRef.current;
      popupRef.current = null;
      if (existing && !existing.closed) {
        existing.close();
      }
    };
  }, []);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Opens or adopts, styles, and closes the external browser popup window while the popout surface is active.
  useEffect(() => {
    if (surfaceState.surface !== "popout") {
      syncOpenAttemptedRef.current = false;
      setSharedPortalTarget(null);
      const existing = popupRef.current;
      popupRef.current = null;
      if (existing && !existing.closed) {
        existing.close();
      }
      return;
    }

    const hadSyncAttempt = syncOpenAttemptedRef.current;
    syncOpenAttemptedRef.current = false;
    const adopt = () => {
      const existing = popupRef.current;
      const popup =
        existing && !existing.closed
          ? existing
          : !hadSyncAttempt && !window.desktopBridge && typeof window.open === "function"
            ? window.open("about:blank", POPOUT_WINDOW_NAME, POPOUT_FEATURES)
            : null;
      if (!popup || !popup.document) {
        // Popup blocked by browser policy: stay in standalone Orb Session overlay fallback
        // without disconnecting the live voice session.
        markSuperbotPopupBlocked(true);
        setSharedPortalTarget(null);
        return;
      }

      popupRef.current = popup;
      popup.document.head.replaceChildren();
      popup.document.body.replaceChildren();
      popup.document.title = "Kilne: Voice Assistant";
      cloneDocumentStyles(document, popup.document);

      const mount = popup.document.createElement("div");
      mount.id = "t3-superbot-popout-root";
      mount.style.height = "100%";
      mount.style.width = "100%";
      popup.document.body.appendChild(mount);
      setSharedPortalTarget(mount);

      // Closing the standalone window docks back cleanly without stopping the live voice session.
      const handleUnload = () => {
        if (popupRef.current === popup) {
          popupRef.current = null;
        }
        setSharedPortalTarget(null);
        dockBackSuperbot({ focusDock: true });
      };
      const handleKeyDown = (event: KeyboardEvent) => {
        if (event.key === "Escape" && (event.metaKey || event.ctrlKey)) {
          event.preventDefault();
          dockBackSuperbot({ focusDock: true });
        }
      };

      popup.addEventListener("beforeunload", handleUnload);
      popup.addEventListener("pagehide", handleUnload);
      popup.addEventListener("keydown", handleKeyDown);
      popup.focus();

      return () => {
        popup.removeEventListener("beforeunload", handleUnload);
        popup.removeEventListener("pagehide", handleUnload);
        popup.removeEventListener("keydown", handleKeyDown);
        if (popupRef.current === popup) {
          popupRef.current = null;
        }
        setSharedPortalTarget(null);
        if (!popup.closed) {
          popup.close();
        }
      };
    };
    if (!window.desktopBridge || (popupRef.current && !popupRef.current.closed)) return adopt();
    // Electron accepts only the next blank window authorized by the app renderer.
    const name = POPOUT_WINDOW_NAME + ":" + randomUUID();
    let disposed = false;
    let cleanup: (() => void) | undefined;
    void window.desktopBridge.allowThreadPopout(name).then(
      () => {
        if (disposed) return;
        popupRef.current = window.open("about:blank", name, POPOUT_FEATURES);
        cleanup = adopt();
      },
      () => {
        if (!disposed) markSuperbotPopupBlocked(true);
      },
    );
    return () => {
      disposed = true;
      cleanup?.();
    };
  }, [surfaceState.surface]);

  if (surfaceState.surface !== "popout") return null;

  return (
    <SuperbotPopoutContent
      onSendText={props.onSendText}
      onStart={props.onStart}
      fallbackFocusRef={fallbackFocusRef}
      autoStartTalkSeq={surfaceState.autoStartTalkSeq}
    />
  );
}

interface SuperbotPopoutContentProps extends SuperbotPopoutHostProps {
  readonly fallbackFocusRef: RefObject<(() => void) | null>;
  readonly autoStartTalkSeq: number;
}

function SuperbotPopoutContent({
  onSendText,
  onStart,
  fallbackFocusRef,
  autoStartTalkSeq,
}: SuperbotPopoutContentProps) {
  const gt = useGT();
  const primaryActionRef = useRef<HTMLButtonElement | null>(null);
  const snapshot = useVoiceConversation();
  const activity = useSuperbotActivityValue();
  const portalTarget = useSyncExternalStore(
    subscribePortalTarget,
    getPortalTargetSnapshot,
    () => null,
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Registers the fallback focus callback on the host ref while mounted.
  useEffect(() => {
    fallbackFocusRef.current = () => {
      primaryActionRef.current?.focus();
    };
    return () => {
      fallbackFocusRef.current = null;
    };
  }, [fallbackFocusRef]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Moves focus onto the standalone voice action button once the popout or fallback mounts.
  useEffect(() => {
    const targetDoc = portalTarget?.ownerDocument ?? document;
    queueMicrotask(() => {
      if (targetDoc.activeElement !== primaryActionRef.current) {
        primaryActionRef.current?.focus();
      }
    });
  }, [portalTarget]);
  const primaryEnvironmentId = useAtomValue(primaryEnvironmentIdAtom);
  const activeEnvironmentId = snapshot?.environmentId ?? primaryEnvironmentId;
  const shellStatus = useEnvironmentShellStatus(activeEnvironmentId);
  const configs = useAtomValue(environmentServerConfigsAtom);
  const config = activeEnvironmentId === null ? undefined : configs.get(activeEnvironmentId);
  const limit = environmentFileUploadLimit(
    config ?? null,
    Option.getOrNull(usePreparedConnection(activeEnvironmentId)),
  );
  const fileStagingLimit = fileAttachmentStagingLimit({
    attachmentUploadsCapabilityKnown: config !== undefined,
    supportsAttachmentUploads: config !== undefined,
    ...limit,
  });
  const selectedTask = useSelectedSuperbotTask();
  const appearance = useSuperbotAppearance();
  const computerPane = useSuperbotComputerPane();
  const serverSettingsForScopeRaw = useAtomValue(
    activeEnvironmentId === null
      ? EMPTY_SCOPE_SERVER_SETTINGS_ATOM
      : serverEnvironment.settingsValueAtom(activeEnvironmentId),
  );
  const serverSettingsForScope =
    serverSettingsForScopeRaw &&
    typeof serverSettingsForScopeRaw === "object" &&
    "elevenLabs" in serverSettingsForScopeRaw
      ? serverSettingsForScopeRaw
      : null;
  const superbotThreadIdsByProject = serverSettingsForScope?.superbotThreadIdsByProject;
  const visibleThreadsForScope = useVisibleThreadShells(activeEnvironmentId !== null);
  const projectScopeStorageKey =
    activeEnvironmentId !== null ? `t3:superbot:projectScope:${activeEnvironmentId}` : null;
  const [preferredProjectScope, setPreferredProjectScope] = useState<ProjectId | "all" | null>(
    () => {
      if (projectScopeStorageKey === null || typeof window === "undefined") return null;
      try {
        const stored = window.localStorage.getItem(projectScopeStorageKey);
        if (stored === "all") return "all";
        return stored ? (stored as ProjectId) : null;
      } catch {
        return null;
      }
    },
  );
  const voiceTargetProjectId: ProjectId | null = (() => {
    const targetThreadId = snapshot?.realtimeTarget?.threadId;
    if (!targetThreadId || !superbotThreadIdsByProject) return null;
    for (const [projectId, threadId] of Object.entries(superbotThreadIdsByProject)) {
      if (threadId === targetThreadId) return projectId as ProjectId;
    }
    return null;
  })();
  const selectedTaskProjectId =
    selectedTask !== null
      ? (visibleThreadsForScope.find((thread) => thread.id === selectedTask.threadId)?.projectId ??
        null)
      : null;
  const selectedTaskConfiguredProjectId: ProjectId | null =
    selectedTaskProjectId !== null && superbotThreadIdsByProject?.[selectedTaskProjectId]
      ? selectedTaskProjectId
      : null;
  const fallbackActiveProjectId: ProjectId | null = (() => {
    if (!superbotThreadIdsByProject) return null;
    const activeIds = new Set(visibleThreadsForScope.map((thread) => thread.id));
    const legacyGlobalId =
      serverSettingsForScope?.superbotThreadId ??
      serverSettingsForScope?.voiceRouterThreadId ??
      null;
    if (legacyGlobalId !== null && activeIds.has(legacyGlobalId)) return null;
    for (const [projectId, threadId] of Object.entries(superbotThreadIdsByProject)) {
      if (activeIds.has(threadId)) return projectId as ProjectId;
    }
    return null;
  })();
  const effectiveProjectId: ProjectId | null =
    preferredProjectScope === "all"
      ? null
      : (preferredProjectScope ??
        voiceTargetProjectId ??
        selectedTaskConfiguredProjectId ??
        fallbackActiveProjectId);
  const [sendError, setSendError] = useState<string | null>(null);
  const [selectedModelOverride, setSelectedModelOverride] = useState<ModelSelection | null>(null);
  const [pendingGeminiVoice, setPendingGeminiVoice] = useState<{
    readonly voice: GeminiLiveVoiceSetting;
    readonly base: GeminiLiveVoiceSetting;
  } | null>(null);

  const {
    canRead,
    canOperate,
    canWriteSettings,
    hasShellSnapshot,
    shellSnapshot,
    serverSettings,
    providers,
    activeThreads,
    archivedThreadIds,
    configuredSuperbotThreadIds,
    conversationThreadId,
    conversationProjection,
    conversationShell,
    effectiveModelSelection,
    ensureSuperbotThread,
    startSuperbotVoice,
  } = useSuperbotThread({
    environmentId: activeEnvironmentId,
    projectId: effectiveProjectId,
    selectedModelOverride,
    onError: setSendError,
  });

  const updateEnvironmentSettings = useUpdateEnvironmentSettings(activeEnvironmentId);
  const updateThreadMetadata = useOrchestrationCommand(threadEnvironment.updateMetadata, {
    reportFailure: false,
  });
  const startThreadTurn = useOrchestrationCommand(threadEnvironment.startTurn, {
    reportFailure: false,
  });

  const harnessOptions = buildSuperbotHarnessOptions(providers, effectiveModelSelection);
  const persistedGeminiVoice: GeminiLiveVoiceSetting =
    serverSettings?.liveKitVoice?.geminiVoice ?? "";
  const effectiveGeminiVoice: GeminiLiveVoiceSetting =
    pendingGeminiVoice !== null && pendingGeminiVoice.base === persistedGeminiVoice
      ? pendingGeminiVoice.voice
      : persistedGeminiVoice;

  const handleModelSelectionChange = async (encodedValue: string) => {
    const matched = harnessOptions.find((option) => option.key === encodedValue);
    if (!matched) return;
    setSendError(null);
    setSelectedModelOverride(matched.selection);
    if (activeEnvironmentId !== null && conversationThreadId !== null && canOperate) {
      syncRealtimeVoiceModelSelection(conversationThreadId, {
        modelSelection: matched.selection,
      });
      const result = await updateThreadMetadata({
        environmentId: activeEnvironmentId,
        input: {
          threadId: conversationThreadId,
          modelSelection: matched.selection,
        },
      });
      if (AsyncResult.isFailure(result)) {
        const failure = squashAtomCommandFailure(result);
        setSelectedModelOverride(null);
        setSendError(
          failure instanceof Error && failure.message.trim().length > 0
            ? failure.message
            : gt`Could not update Kilne's harness/model.`,
        );
      }
    }
  };

  const handleGeminiVoiceChange = (rawValue: string) => {
    const nextVoice: GeminiLiveVoiceSetting =
      rawValue === "" ? "" : isValidGeminiLiveVoice(rawValue) ? rawValue : "";
    setSendError(null);
    setPendingGeminiVoice({ voice: nextVoice, base: persistedGeminiVoice });
    setRealtimeVoiceGeminiVoice(nextVoice);
    if (activeEnvironmentId !== null && canWriteSettings) {
      updateEnvironmentSettings({ liveKitVoice: { geminiVoice: nextVoice } });
    }
  };

  const pickerState = resolveSuperbotTaskPickerState({
    environmentId: activeEnvironmentId,
    canRead,
    shellStatus,
    hasShellSnapshot,
    activeThreads,
    projects: (shellSnapshot?.projects ?? []).map((project) => ({
      id: project.id,
      name: project.title,
    })),
    archivedThreadIds,
    selected: selectedTask,
    conversationThreadId,
    excludedThreadIds: configuredSuperbotThreadIds,
  });

  const selectedRegularTask =
    pickerState.selection.kind === "selected" ? pickerState.selection.option : null;
  const selectedTaskRef =
    selectedRegularTask !== null
      ? {
          environmentId: selectedRegularTask.environmentId,
          threadId: selectedRegularTask.threadId,
        }
      : null;
  const selectedTaskProjection = useThreadProjection(selectedTaskRef);

  // Capture the resolved selection at submit time so concurrent header switches
  // never mutate or retarget an in-flight turn.
  const defaultSendText = async (
    text: string,
    draftAttachments: ReadonlyArray<SuperbotDraftAttachment>,
  ) => {
    const capturedEnvironmentId = activeEnvironmentId;
    if (capturedEnvironmentId === null || !canOperate) throw new Error("Kilne is unavailable.");
    const capturedConversationThreadId = conversationThreadId;
    setSendError(null);
    const capturedPayload = buildSuperbotTurnPayload({
      text: text || ATTACHMENT_ONLY_BOOTSTRAP_PROMPT,
      selection: pickerState.selection,
    });
    const validation = getComposerSubmissionValidationMessage({
      prompt: text,
      providerInput: capturedPayload.text,
      submissionTarget: "provider-turn",
    });
    if (validation) throw new Error(validation);
    const files = draftAttachments.filter((attachment) => attachment.type === "file");
    const checkCapabilities = () => {
      const config = appAtomRegistry.get(environmentServerConfigsAtom).get(capturedEnvironmentId);
      const blockReason = fileAttachmentCapabilityBlockReason({
        files,
        environmentId: capturedEnvironmentId,
        attachmentUploadsCapabilityKnown: config !== undefined,
        supportsAttachmentUploads: config !== undefined,
        ...environmentFileUploadLimit(
          config ?? null,
          readPreparedConnection(capturedEnvironmentId),
        ),
      });
      if (blockReason) throw new Error(blockReason);
      return config !== undefined;
    };
    const usesAttachmentUploads = checkCapabilities();
    const targetThreadId = capturedConversationThreadId ?? (await ensureSuperbotThread());
    if (targetThreadId === null) throw new Error("Could not open the Kilne conversation.");
    checkCapabilities();
    const draftTarget = scopeThreadRef(capturedEnvironmentId, targetThreadId);
    if (usesAttachmentUploads) {
      for (const attachment of draftAttachments) {
        const upload =
          readAttachmentUpload(attachment.id)?.status === "failed"
            ? retryAttachmentUpload
            : startAttachmentUpload;
        upload({ environmentId: capturedEnvironmentId, image: attachment, draftTarget });
      }
    }
    const attachments = await prepareTurnAttachments({
      environmentId: capturedEnvironmentId,
      attachments: draftAttachments,
      usesAttachmentUploads,
      draftTarget,
    });
    const result = await startThreadTurn({
      environmentId: capturedEnvironmentId,
      input: {
        threadId: targetThreadId,
        runtimeMode: conversationProjection?.projection.thread.runtimeMode ?? "full-access",
        interactionMode: conversationProjection?.projection.thread.interactionMode ?? "default",
        ...(effectiveModelSelection ? { modelSelection: effectiveModelSelection } : {}),
        message: {
          messageId: MessageId.make(randomUUID()),
          role: "user",
          text: capturedPayload.text,
          attachments,
          ...(capturedPayload.context ? { context: capturedPayload.context } : {}),
        },
        dispatchMode: "auto",
      },
    });
    if (AsyncResult.isFailure(result)) {
      const failure = squashAtomCommandFailure(result);
      throw new Error(
        failure instanceof Error && failure.message.trim().length > 0
          ? failure.message
          : "Could not send message to Kilne.",
      );
    }
  };

  const defaultStartVoice = () => {
    setSendError(null);
    const persistedModel =
      conversationProjection?.projection?.thread?.modelSelection ??
      conversationShell?.modelSelection ??
      null;
    if (
      activeEnvironmentId !== null &&
      conversationThreadId !== null &&
      canOperate &&
      selectedModelOverride !== null &&
      (persistedModel === null || !modelSelectionsEqual(persistedModel, selectedModelOverride))
    ) {
      void (async () => {
        const result = await updateThreadMetadata({
          environmentId: activeEnvironmentId,
          input: {
            threadId: conversationThreadId,
            modelSelection: selectedModelOverride,
          },
        });
        if (AsyncResult.isFailure(result)) {
          const failure = squashAtomCommandFailure(result);
          setSelectedModelOverride(null);
          setSendError(
            failure instanceof Error && failure.message.trim().length > 0
              ? failure.message
              : gt`Could not save Kilne's selected model before starting Talk.`,
          );
          return;
        }
        startSuperbotVoice();
      })();
      return;
    }
    startSuperbotVoice();
  };

  const canSendDefaultText =
    activeEnvironmentId !== null &&
    canOperate &&
    (conversationThreadId !== null || (serverSettings !== null && hasShellSnapshot));

  const lastAutoStartTalkSeqRef = useRef(0);
  const triggerAutoStartTalk = useStableCallback(() => {
    (onStart ?? defaultStartVoice)();
  });
  const canAutoStartTalk = onStart !== undefined || canSendDefaultText;
  const voiceAlreadyActive =
    snapshot !== null && snapshot.phase !== "ended" && snapshot.phase !== "failed";

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Automatically starts listening once per explicit Open Superbot action so Superbot opens ready to hear the user.
  useEffect(() => {
    if (autoStartTalkSeq <= lastAutoStartTalkSeqRef.current) return;
    if (voiceAlreadyActive) {
      lastAutoStartTalkSeqRef.current = autoStartTalkSeq;
      return;
    }
    if (!canAutoStartTalk) return;
    lastAutoStartTalkSeqRef.current = autoStartTalkSeq;
    triggerAutoStartTalk();
  }, [autoStartTalkSeq, canAutoStartTalk, triggerAutoStartTalk, voiceAlreadyActive]);

  const effectiveSendText = async (
    text: string,
    attachments: ReadonlyArray<SuperbotDraftAttachment>,
  ) => {
    if (onSendText) {
      await onSendText(text);
      return;
    }
    await defaultSendText(text, attachments);
  };

  const status = mapSnapshotToVoiceAgentStatus(snapshot);
  const voiceTargetsSuperbot =
    snapshot?.realtimeTarget == null ||
    (conversationThreadId !== null && snapshot.realtimeTarget.threadId === conversationThreadId);

  const knownThreadTitlesById = new Map<ThreadId, string>();
  for (const thread of activeThreads) {
    const trimmed = thread.title.trim();
    if (trimmed.length > 0) {
      knownThreadTitlesById.set(thread.id, trimmed);
    }
  }
  for (const option of pickerState.options) {
    if (!knownThreadTitlesById.has(option.threadId)) {
      knownThreadTitlesById.set(option.threadId, option.title);
    }
  }

  const conversationItems = projectApprovedConversationItems({
    durableMessages: conversationProjection?.projection.messages ?? [],
    conversationThreadId,
    knownThreadTitlesById,
    voiceTargetsSuperbot,
    liveTranscript: snapshot?.transcript,
    provisionalHeard: snapshot?.heard,
    heardFinal: snapshot?.heardFinal,
  });

  const projectScope = deriveProjectScopeSummary({
    pickerState,
    preferredProjectId: effectiveProjectId,
  });

  const [relativeTimeNowMs, setRelativeTimeNowMs] = useState<number>(() => Date.now());

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Periodically advances the clock snapshot used to format relative tile ages while keeping render pure.
  useEffect(() => {
    const timer = window.setInterval(() => {
      setRelativeTimeNowMs(Date.now());
    }, 30_000);
    return () => window.clearInterval(timer);
  }, []);

  const threadUpdateTiles = projectSelectedThreadUpdates({
    selectedTask: selectedRegularTask,
    projection: selectedTaskProjection?.projection,
    nowMs: relativeTimeNowMs,
  });

  const canChangeVoice = canWriteSettings || (snapshot?.phase === "live" && canOperate);
  const selectedHarnessKey =
    effectiveModelSelection !== null ? encodeModelSelectionKey(effectiveModelSelection) : null;

  const sessionElement = (
    <TooltipProvider>
      <TooltipPortalContainerProvider value={portalTarget}>
        <div
          data-slot="superbot-session-container"
          data-superbot-thread-id={conversationThreadId ?? ""}
          className="h-full min-h-0"
        >
          <SuperbotApprovedSession
            status={status}
            appearance={appearance}
            activity={activity}
            micMuted={snapshot?.micMuted ?? false}
            speakerMuted={snapshot?.speakerMuted ?? false}
            error={snapshot?.error?.message ?? sendError ?? undefined}
            speakingCaption={voiceTargetsSuperbot ? snapshot?.speaking?.text : undefined}
            conversationItems={conversationItems}
            conversationThreadId={conversationThreadId}
            conversationScopeKey={`${conversationThreadId ?? "none"}:${portalTarget ? "popup" : "fallback"}`}
            projectScope={projectScope}
            selectedTask={selectedRegularTask}
            selectedTaskLoading={selectedRegularTask !== null && selectedTaskProjection === null}
            threadUpdateTiles={threadUpdateTiles}
            harnessOptions={harnessOptions}
            selectedHarnessKey={selectedHarnessKey}
            canOperateHarness={canOperate}
            showVoiceSelector={activeEnvironmentId !== null}
            effectiveGeminiVoice={effectiveGeminiVoice}
            canChangeVoice={canChangeVoice}
            textInputDisabled={onSendText === undefined && !canSendDefaultText}
            primaryActionRef={primaryActionRef}
            onAppearanceChange={setSuperbotAppearance}
            onProjectScopeChange={(nextProjectId) => {
              const nextScope: ProjectId | "all" = nextProjectId ?? "all";
              setPreferredProjectScope(nextScope);
              if (projectScopeStorageKey !== null && typeof window !== "undefined") {
                try {
                  window.localStorage.setItem(projectScopeStorageKey, nextScope);
                } catch {
                  // Ignore storage quota or private browsing errors.
                }
              }
              setSelectedModelOverride(null);
              if (
                nextProjectId !== null &&
                selectedRegularTask !== null &&
                selectedRegularTask.projectId !== nextProjectId
              ) {
                selectSuperbotTask(null);
              }
              if (snapshot && (snapshot.phase === "live" || snapshot.phase === "connecting")) {
                const nextThreadId =
                  nextProjectId !== null
                    ? (serverSettings?.superbotThreadIdsByProject?.[nextProjectId] ?? null)
                    : (serverSettings?.superbotThreadId ??
                      serverSettings?.voiceRouterThreadId ??
                      null);
                if (
                  snapshot.realtimeTarget?.threadId !== undefined &&
                  snapshot.realtimeTarget.threadId !== nextThreadId
                ) {
                  stopVoiceConversation();
                }
              }
            }}
            onSelectTask={(next) => {
              setSendError(null);
              selectSuperbotTask(next);
            }}
            onHarnessChange={(key) => {
              void handleModelSelectionChange(key);
            }}
            onVoiceChange={handleGeminiVoiceChange}
            onStartTalk={onStart ?? defaultStartVoice}
            onEndTalk={stopVoiceConversation}
            onMicMutedChange={setVoiceConversationMicMuted}
            onSpeakerMutedChange={setVoiceConversationSpeakerMuted}
            onInterrupt={interruptVoiceConversation}
            onDockBack={() => dockBackSuperbot({ focusDock: true })}
            onSendText={effectiveSendText}
            allowAttachments={onSendText === undefined && canSendDefaultText}
            fileStagingLimit={fileStagingLimit}
            indirectUploadRoute={limit.indirectRoute}
            computerOpen={computerPane.open}
            computerLayout={computerPane.layout}
            onToggleComputer={toggleSuperbotComputerPane}
            onComputerLayoutChange={setSuperbotComputerLayout}
            computerPane={
              <Suspense fallback={null}>
                <ComputerSpaceViewer
                  environmentId={activeEnvironmentId}
                  visible={computerPane.open}
                  surfaceTone="superbot"
                  expanded={computerPane.layout === "focus"}
                  onToggleExpanded={() =>
                    setSuperbotComputerLayout(computerPane.layout === "focus" ? "split" : "focus")
                  }
                />
              </Suspense>
            }
          />
        </div>
      </TooltipPortalContainerProvider>
    </TooltipProvider>
  );

  if (portalTarget) {
    return createPortal(sessionElement, portalTarget);
  }

  // Graceful fallback when browser blocks window.open popups.
  return (
    <div
      role="dialog"
      aria-label={gt`Kilne Voice Assistant`}
      data-slot="superbot-popout-fallback"
      data-superbot-thread-id={conversationThreadId ?? ""}
      style={{
        width: "min(440px, calc(100vw - 2rem))",
        height: "min(740px, calc(100vh - 2rem))",
        maxHeight: "calc(100vh - 2rem)",
        maxWidth: "calc(100vw - 2rem)",
      }}
      className="fixed right-4 bottom-4 z-50 overflow-hidden rounded-3xl shadow-2xl"
    >
      {sessionElement}
    </div>
  );
}
