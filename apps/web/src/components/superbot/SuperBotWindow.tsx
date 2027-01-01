import { useAtomValue } from "@effect/atom-react";
import { deadlineStore } from "@t3tools/client-runtime/clock";
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import {
  entireTrailHandoffLabel,
  entireTrailStatus,
  executionHarnessStatus,
  PROVIDER_CHECK_STALE_MS,
  type StatusReport,
} from "@t3tools/client-runtime/superbot/status";
import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  AuthSettingsWriteScope,
  type EnvironmentId,
  MessageId,
} from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import * as Option from "effect/Option";
import { msg, T, useGT, useMessages, Var } from "gt-react";
import { ArrowRightLeftIcon, MonitorIcon } from "lucide-react";
import { lazy, Suspense, useState, useSyncExternalStore } from "react";

import { isElectron } from "../../env";
import {
  useClientSettings,
  useEnvironmentSettings,
  useUpdateEnvironmentSettings,
} from "../../hooks/useSettings";
import { randomUUID } from "../../lib/utils";
import {
  interruptVoiceConversation,
  selectRealtimeVoiceThread,
  setVoiceConversationMicMuted,
  startVoiceConversation,
  stopVoiceConversation,
  useOtherWindowVoiceActive,
  useVoiceConversation,
} from "../../speech/voiceConversation";
import { useVoiceConversationGrant } from "../../speech/voiceConversationConsent";
import { realtimeChatVoiceBlocker } from "../../speech/voiceConversationStatus";
import {
  useQuietThreadProjection,
  useQuietThreadShells,
  useThreadVisibleTurnItems,
} from "../../state/entities";
import { useEnvironment, useEnvironmentProviders } from "../../state/environments";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentScope, usePreparedConnection } from "../../state/session";
import { sourceControlEnvironment } from "../../state/sourceControl";
import { threadEnvironment, useEnvironmentThread } from "../../state/threads";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { VoiceConversationPanel } from "../settings/VoiceConversationPanel";
import { Button } from "../ui/button";
import { Switch } from "../ui/switch";
import { Textarea } from "../ui/textarea";
import { VoiceAgentDock } from "./beui/components/premium/voice-agent/voice-agent-dock";
import { motion, useReducedMotion } from "./beui/lib/motion";
import { superBotVoiceControl } from "./SuperBotWindow.logic";
import {
  mapSnapshotToVoiceAgentStatus,
  resolveSuperbotTransportBadge,
  useSuperbotActivityValue,
} from "./superbotSurfaceStore";

const ComputerSpaceViewer = lazy(() =>
  import("../computer/ComputerSpaceViewer").then((module) => ({
    default: module.ComputerSpaceViewer,
  })),
);

const pendingSends = new Set<string>();
const sendListeners = new Set<() => void>();
const sendErrors = new Map<string, string>();

function notifyComposers() {
  for (const listener of sendListeners) listener();
}

function writeDraft(key: string, value: string) {
  localStorage.setItem(key, value);
  notifyComposers();
}

function markSending(key: string, sending: boolean) {
  if (sending) pendingSends.add(key);
  else pendingSends.delete(key);
  notifyComposers();
}

function subscribeSends(listener: () => void) {
  sendListeners.add(listener);
  window.addEventListener("storage", listener);
  return () => {
    window.removeEventListener("storage", listener);
    sendListeners.delete(listener);
  };
}

const keyFor = (thread: EnvironmentThreadShell) =>
  scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id));

export function SuperBotWindow() {
  const gt = useGT();
  const voice = useVoiceConversation();
  const threads = useQuietThreadShells().filter((thread) => thread.archivedAt === null);
  const [selectedKey, setSelectedKey] = useState<string | null>(() =>
    localStorage.getItem("t3.superbot.selected"),
  );
  const [computerOpen, setComputerOpen] = useState(false);
  const selected = threads.find((thread) => keyFor(thread) === selectedKey);

  function select(key: string) {
    setSelectedKey(key);
    localStorage.setItem("t3.superbot.selected", key);
  }

  const active = threads.filter(
    (thread) =>
      thread.runtime?.activeRunId ||
      ["preparing", "queued", "starting", "running"].includes(thread.latestRun?.status ?? "") ||
      keyFor(thread) === selectedKey,
  );

  return (
    <main className="flex h-dvh flex-col gap-4 overflow-auto bg-background p-4 text-foreground">
      <header className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <h1 className="text-lg font-semibold">
            <T>Super Bot</T>
          </h1>
          <Button
            type="button"
            size="sm"
            variant={computerOpen ? "secondary" : "outline"}
            data-slot="superbot-window-computer-toggle"
            aria-pressed={computerOpen}
            aria-label={computerOpen ? gt`Hide Computer viewer` : gt`Show Computer viewer`}
            onClick={() => setComputerOpen((prev) => !prev)}
          >
            <MonitorIcon className="size-3.5" aria-hidden="true" />
            <span>
              <T>Computer</T>
            </span>
          </Button>
        </div>
        <select
          aria-label={gt`Target chat`}
          className="max-w-64 rounded-lg border bg-background p-2 text-sm"
          value={selectedKey ?? ""}
          onChange={(event) => select(event.target.value)}
        >
          <option value="">
            <T>Choose a chat</T>
          </option>
          {threads.map((thread) => (
            <option key={keyFor(thread)} value={keyFor(thread)}>
              {thread.title} · {thread.environmentId}
            </option>
          ))}
        </select>
      </header>
      <VoiceConversationPanel snapshot={voice} onStop={stopVoiceConversation} />
      {computerOpen ? (
        <section
          data-slot="superbot-window-computer-pane"
          aria-label={gt`Computer viewer`}
          className="min-h-[380px] overflow-hidden rounded-xl border border-border/70"
        >
          <Suspense fallback={null}>
            <ComputerSpaceViewer
              environmentId={selected?.environmentId ?? null}
              visible={computerOpen}
              surfaceTone="t3"
            />
          </Suspense>
        </section>
      ) : null}
      {selected ? <RuntimeStatus thread={selected} /> : null}
      <section
        aria-label={gt`Live thread streams`}
        className="grid flex-1 content-start gap-3 sm:grid-cols-2"
      >
        {active.map((thread) => (
          <ThreadStream
            key={keyFor(thread)}
            thread={thread}
            onSelect={() => select(keyFor(thread))}
          />
        ))}
        {active.length === 0 ? (
          <p>
            <T>No active threads. Choose a chat to start a turn.</T>
          </p>
        ) : null}
      </section>
      {selected ? (
        <TargetComposer key={selectedKey} thread={selected} />
      ) : (
        <p>
          <T>Select the chat that should receive your message and voice.</T>
        </p>
      )}
    </main>
  );
}

function ThreadStream({
  thread,
  onSelect,
}: {
  thread: EnvironmentThreadShell;
  onSelect: () => void;
}) {
  const gt = useGT();
  const ref = scopeThreadRef(thread.environmentId, thread.id);
  const state = useEnvironmentThread(thread.environmentId, thread.id);
  const items = useThreadVisibleTurnItems(ref);
  const projection = useQuietThreadProjection(ref);
  const reduce = useReducedMotion();
  const runProviderById = new Map(
    (projection?.projection.runs ?? []).map((run) => [run.id, run.providerInstanceId]),
  );
  const messages = items
    .filter(
      ({ item }) =>
        item.type === "assistant_message" ||
        item.type === "user_message" ||
        item.type === "reasoning",
    )
    .slice(-8);

  return (
    <article
      className="min-w-0 rounded-xl border bg-card p-3"
      aria-label={gt`Stream: ${{ title: thread.title }}`}
    >
      <button type="button" onClick={onSelect} className="w-full text-left">
        <strong>{thread.title}</strong>
        <span className="block truncate text-xs text-muted-foreground">
          {thread.environmentId} · {thread.providerInstanceId} · {thread.modelSelection.model}
        </span>
      </button>
      <p className="my-2 text-xs text-muted-foreground">
        {state.status} · {thread.latestRun?.status ?? "idle"}
      </p>
      {thread.runtime?.activeRunId ? (
        <p
          key={thread.runtime.activeRunId}
          role="status"
          aria-label={gt`Working on ${{ title: thread.title }}`}
          className="mb-2 flex items-center gap-1.5 text-xs text-muted-foreground"
        >
          <span aria-hidden="true" className="size-1.5 rounded-full bg-primary" />
          <span>
            <T>Working</T>
          </span>
        </p>
      ) : null}
      <div
        className="max-h-64 space-y-3 overflow-auto"
        role="log"
        aria-label={gt`Output from ${{ title: thread.title }}`}
      >
        {messages.map(({ item, sourceThreadId }) => {
          const itemRunId = "runId" in item && typeof item.runId === "string" ? item.runId : null;
          const assistantProvider =
            (itemRunId ? runProviderById.get(itemRunId) : undefined) ?? thread.providerInstanceId;
          return (
            <motion.div
              key={item.id}
              initial={reduce ? false : { opacity: 0, y: 3 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.15 }}
            >
              <p className="text-xs text-muted-foreground">
                {item.type === "user_message"
                  ? gt`You`
                  : item.type === "reasoning"
                    ? gt`Reasoning`
                    : assistantProvider}
                {sourceThreadId !== thread.id ? gt` · inherited from ${{ sourceThreadId }}` : ""}
              </p>
              <p className="whitespace-pre-wrap break-words text-sm">
                {"text" in item ? item.text : ""}
              </p>
            </motion.div>
          );
        })}
      </div>
    </article>
  );
}

function TargetComposer({ thread }: { thread: EnvironmentThreadShell }) {
  const gt = useGT();
  const draftKey = `t3.superbot.draft.${keyFor(thread)}`;
  const draft = useSyncExternalStore(subscribeSends, () => localStorage.getItem(draftKey) ?? "");
  const sending = useSyncExternalStore(subscribeSends, () => pendingSends.has(draftKey));
  const error = useSyncExternalStore(subscribeSends, () => sendErrors.get(draftKey) ?? null);
  const send = useOrchestrationCommand(threadEnvironment.startTurn, { reportFailure: false });
  const navigate = useNavigate();
  const conversation = useVoiceConversation();
  const otherWindowVoice = useOtherWindowVoiceActive();
  const activity = useSuperbotActivityValue();
  const voice =
    conversation?.environmentId === thread.environmentId &&
    conversation.realtimeTarget?.threadId === thread.id
      ? conversation
      : null;
  const control = superBotVoiceControl(conversation, {
    environmentId: thread.environmentId,
    threadId: thread.id,
  });
  const canSend = useEnvironmentScope(thread.environmentId, AuthOrchestrationOperateScope);
  const canRead = useEnvironmentScope(thread.environmentId, AuthOrchestrationReadScope);
  const realtimeSupported = useAtomValue(
    serverEnvironment.configValueAtom(thread.environmentId),
    (config) => config?.environment.capabilities.voiceRealtime === true,
  );
  const namedTalkSupported = useAtomValue(
    serverEnvironment.configValueAtom(thread.environmentId),
    (config) => config?.environment.capabilities.voiceNamedTalk === true,
  );
  const elevenLabs = useEnvironmentSettings(
    thread.environmentId,
    (settings) => settings.elevenLabs,
  );
  const prepared = Option.getOrNull(usePreparedConnection(thread.environmentId));
  const grant = useVoiceConversationGrant();
  const microphoneId = useClientSettings().voiceMicrophone;
  const voiceBlocker = realtimeChatVoiceBlocker({
    realtimeSupported,
    namedTalk: namedTalkSupported,
    connected: prepared !== null && canSend,
    canRead,
    elevenLabsEnabled: elevenLabs.enabled === true,
    keySaved: elevenLabs.apiKey !== "",
    voiceId: elevenLabs.voiceId,
    zeroRetention: elevenLabs.zeroRetention,
    serverLocation: elevenLabs.serverLocation,
    consented: grant?.destination.environmentId === thread.environmentId,
  });

  function activateVoice() {
    if (otherWindowVoice !== null && voice === null) return;
    if (control.kind === "switch") {
      selectRealtimeVoiceThread(thread.id, thread.modelSelection);
      return;
    }
    if (control.kind !== "dock") return;
    if (voice && (voice.phase === "live" || voice.phase === "connecting")) {
      stopVoiceConversation();
      return;
    }
    if (voiceBlocker !== undefined || prepared === null || !grant) {
      if (isElectron) {
        void navigate({
          to: "/settings/voice",
          hash: "voice-conversation-section",
        });
      } else {
        window.open("/settings/voice#voice-conversation-section", "_blank", "noopener,noreferrer");
      }
      return;
    }
    void startVoiceConversation({
      prepared,
      environmentId: thread.environmentId,
      grantId: grant.id,
      microphoneId,
      realtimeThreadId: thread.id,
      realtimeModelSelection: thread.modelSelection,
    });
  }

  function updateDraft(value: string) {
    writeDraft(draftKey, value);
  }

  async function submit() {
    if (pendingSends.has(draftKey) || !draft.trim() || !canSend) return;
    const submitted = draft;
    sendErrors.delete(draftKey);
    markSending(draftKey, true);
    try {
      const result = await send({
        environmentId: thread.environmentId,
        input: {
          threadId: thread.id,
          message: {
            messageId: MessageId.make(randomUUID()),
            role: "user",
            text: submitted,
            attachments: [],
          },
          modelSelection: thread.modelSelection,
          runtimeMode: thread.runtimeMode,
          interactionMode: thread.interactionMode,
          dispatchMode: "auto",
        },
      });
      if (result._tag === "Failure") {
        sendErrors.set(draftKey, "Message was not accepted. Your draft is preserved.");
      } else if (localStorage.getItem(draftKey) === submitted) {
        updateDraft("");
      }
    } catch {
      sendErrors.set(draftKey, "Could not send. Your draft is preserved.");
    }
    markSending(draftKey, false);
  }

  return (
    <footer className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p>
          <T>
            To:{" "}
            <Var>
              <strong>{thread.title}</strong>
            </Var>{" "}
            · <Var>{thread.environmentId}</Var>
          </T>
        </p>
        <CrossAgentUpdatesToggle environmentId={thread.environmentId} />
      </div>
      {voice?.error ? <p role="alert">{voice.error.message}</p> : null}
      {otherWindowVoice !== null && voice === null ? (
        <p>
          <T>
            Voice is active in another window
            <Var>{otherWindowVoice.targetTitle ? ` (${otherWindowVoice.targetTitle})` : ""}</Var>.
            End it there to talk with this chat.
          </T>
        </p>
      ) : control.kind === "switch" ? (
        <div className="flex flex-wrap items-center gap-2">
          <p>
            <T>
              Microphone is connected to <Var>{control.from}</Var>.
            </T>
          </p>
          <Button type="button" size="sm" onClick={activateVoice}>
            <T>Use this chat for voice</T>
          </Button>
        </div>
      ) : control.kind === "switch-after-connect" ? (
        <div className="flex flex-wrap items-center gap-2">
          <p>
            <T>
              Microphone is connecting to <Var>{control.from}</Var>. You can switch once it is live.
            </T>
          </p>
          <Button type="button" size="sm" disabled>
            <T>Use this chat for voice</T>
          </Button>
        </div>
      ) : control.kind === "other-environment" ? (
        <p>
          <T>
            Voice is running on <Var>{control.environmentId}</Var>. End it there to talk with this
            chat.
          </T>
        </p>
      ) : control.kind === "voice-thread-session" ? (
        <p>
          <T>Voice is talking with the voice thread. End it to talk with this chat.</T>
        </p>
      ) : (
        <VoiceAgentDock
          title={voice?.realtimeTarget?.title ?? thread.title}
          status={mapSnapshotToVoiceAgentStatus(voice)}
          transport={resolveSuperbotTransportBadge(voice)}
          muted={voice?.micMuted ?? false}
          activity={activity}
          error={voice?.error?.message}
          onMutedChange={setVoiceConversationMicMuted}
          onInterrupt={interruptVoiceConversation}
          onStart={activateVoice}
          onEnd={stopVoiceConversation}
          orbOptions={{ speed: 0 }}
          transcript={
            <>
              <p>
                <T>
                  You: <Var>{voice?.heard ?? ""}</Var>
                </T>
              </p>
              <p>
                <T>
                  Bot: <Var>{voice?.speaking?.text ?? ""}</Var>
                </T>
              </p>
            </>
          }
          showTranscript
        />
      )}
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
      <form
        className="rounded-2xl border border-border bg-card p-2 shadow-xs"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <Textarea
          aria-label={gt`Agent prompt`}
          unstyled
          rows={1}
          value={draft}
          disabled={!canSend || sending}
          placeholder={gt`Message ${{ title: thread.title }}`}
          onChange={(event) => updateDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              void submit();
            }
          }}
        />
        <div className="flex items-center justify-between gap-2 px-1 pt-1">
          <span className="text-xs text-muted-foreground">{thread.modelSelection.model}</span>
          <Button
            type="submit"
            aria-label={gt`Send message`}
            size="sm"
            disabled={!canSend || sending || !draft.trim()}
          >
            <T>Send</T>
          </Button>
        </div>
      </form>
    </footer>
  );
}

function CrossAgentUpdatesToggle({ environmentId }: { environmentId: EnvironmentId }) {
  const gt = useGT();
  const announceAll = useEnvironmentSettings(
    environmentId,
    (settings) => settings.voiceAnnounceAllThreads,
  );
  const update = useUpdateEnvironmentSettings(environmentId);
  const canManage = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  return (
    <label className="flex items-center gap-2 text-xs text-muted-foreground">
      <Switch
        aria-label={gt`Cross-agent updates`}
        checked={announceAll}
        disabled={!canManage}
        onCheckedChange={(voiceAnnounceAllThreads) => void update({ voiceAnnounceAllThreads })}
      />
      <T>Cross-agent updates</T>
    </label>
  );
}

const LEVEL_LABEL: Record<StatusReport["level"], string> = {
  verified: msg("Verified"),
  configured: msg("Configured"),
  unverified: msg("Unverified"),
  disconnected: msg("Disconnected"),
  error: msg("Error"),
  not_configured: msg("Not configured"),
};

function useProviderCheckNowMs(checkedAt: string | undefined): number {
  const checkedAtMs = checkedAt ? Date.parse(checkedAt) : Number.NaN;
  const reachedStore = deadlineStore(Number.isFinite(checkedAtMs) ? checkedAtMs : null);
  const expiredStore = deadlineStore(
    Number.isFinite(checkedAtMs) ? checkedAtMs + PROVIDER_CHECK_STALE_MS + 1 : null,
  );
  const reached = useSyncExternalStore(
    reachedStore.subscribe,
    reachedStore.getSnapshot,
    reachedStore.getSnapshot,
  );
  const expired = useSyncExternalStore(
    expiredStore.subscribe,
    expiredStore.getSnapshot,
    expiredStore.getSnapshot,
  );
  if (!Number.isFinite(checkedAtMs)) return 0;
  if (!reached) return checkedAtMs - 1;
  if (expired) return checkedAtMs + PROVIDER_CHECK_STALE_MS + 1;
  return checkedAtMs;
}

function RuntimeStatus({ thread }: { thread: EnvironmentThreadShell }) {
  const gt = useGT();
  const m = useMessages();
  const environment = useEnvironment(thread.environmentId);
  const providers = useEnvironmentProviders().get(thread.environmentId);
  const provider = providers?.find((entry) => entry.instanceId === thread.providerInstanceId);
  const discovery = useEnvironmentQuery(
    sourceControlEnvironment.discovery({ environmentId: thread.environmentId, input: {} }),
  );
  const nowMs = useProviderCheckNowMs(provider?.checkedAt);
  const projection = useQuietThreadProjection(scopeThreadRef(thread.environmentId, thread.id));
  const connection = environment?.connection ?? { phase: "offline", error: null, traceId: null };
  const harness = executionHarnessStatus({
    connection,
    nowMs,
    thread,
    runs: projection?.projection.runs ?? null,
    provider,
  });
  const entireTrail = entireTrailStatus({
    connection,
    discovery: discovery.data,
    error: discovery.error,
  });
  const handoffLabel = thread.entireTrailHandoff
    ? entireTrailHandoffLabel(thread.entireTrailHandoff)
    : null;
  const rows: ReadonlyArray<{
    readonly title: string;
    readonly report: StatusReport;
    readonly handoffLabel?: string | null;
  }> = [
    { title: gt`Kilne Harness`, report: harness.configured },
    { title: gt`Last execution`, report: harness.lastExecution },
    { title: gt`Current activity`, report: harness.current },
    { title: gt`Entire trail`, report: entireTrail, handoffLabel },
  ];

  return (
    <section aria-label={gt`Runtime status`} className="grid gap-2 sm:grid-cols-2">
      {rows.map(({ title, report, handoffLabel: rowHandoffLabel }) => (
        <article key={title} aria-label={title} className="rounded-xl border bg-card p-3 text-sm">
          <p className="flex justify-between gap-2">
            <strong>{title}</strong>
            <span className="text-xs text-muted-foreground">{m(LEVEL_LABEL[report.level])}</span>
          </p>
          <p>{report.summary}</p>
          <ul className="mt-1 text-xs text-muted-foreground">
            {report.evidence.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
          {rowHandoffLabel ? (
            <div className="mt-2 text-xs">
              <div className="flex min-w-0 items-center gap-2">
                <ArrowRightLeftIcon className="size-3 shrink-0 stroke-muted-foreground" />
                <div className="min-w-0 truncate text-foreground/75">{rowHandoffLabel}</div>
              </div>
            </div>
          ) : null}
        </article>
      ))}
    </section>
  );
}
