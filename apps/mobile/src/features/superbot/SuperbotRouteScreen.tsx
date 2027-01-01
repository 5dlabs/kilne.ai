import { threadErrorText } from "@t3tools/client-runtime/state/threads";
import { useNavigation } from "@react-navigation/native";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { AuthOrchestrationOperateScope, AuthOrchestrationReadScope } from "@t3tools/contracts/auth";
import { type EnvironmentId, type ProjectId } from "@t3tools/contracts/baseSchemas";
import { type ModelSelection } from "@t3tools/contracts/modelSelection";
import { type ScopedThreadRef } from "@t3tools/contracts/environment";
import * as Option from "effect/Option";
import { T, Var, msg, part, plural, useGT, useMessages } from "gt-react-native";
import { useMemo, useState, useSyncExternalStore } from "react";
import { Pressable, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { SymbolView, type AppSymbolName } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { IconButton } from "../../components/ui/IconButton";
import { ListSection } from "../../components/ui/ListSection";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { useNowMinuteMs } from "../../lib/clock";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { uuidv4 } from "../../lib/uuid";
import {
  useEnvironmentServerConfig,
  useProjects,
  useServerConfigs,
  useThreadShells,
} from "../../state/entities";
import { useEnvironments } from "../../state/environments";
import { useEnvironmentQuery } from "../../state/query";
import { useEnvironmentScope, usePreparedConnection } from "../../state/session";
import { sourceControlEnvironment } from "../../state/sourceControl";
import { selectThreadModel } from "../../state/thread-model-selection";
import { enqueueThreadOutboxMessage } from "../../state/thread-outbox";
import { useEnvironmentThread } from "../../state/threads";
import { useComposerDraftSettings } from "../../state/use-composer-drafts";
import { useQuietThreadStructure } from "../../state/use-thread-detail";
import { SettingsScreen } from "../settings/components/SettingsScreen";
import { m } from "../../i18n/messages";
import {
  createSuperbotDraftStore,
  sendSuperbotDraft,
  superbotDraftKey,
} from "./superbotDrafts.logic";
import { SuperbotModelSelector } from "./SuperbotModelSelector";
import { SuperbotDialogueEntriesView, SuperbotReadOnlyTaskPane } from "./SuperbotReadOnlyTaskPane";
import {
  resolveDedicatedSuperbotOwner,
  resolveProjectIdForSuperbotThread,
  resolveScopedSuperbotProjectId,
  resolveSuperbotModelSelection,
} from "./superbotSession.logic";
import {
  entireTrailStatus,
  executionHarnessStatus,
  type StatusReport,
} from "./superbotStatus.logic";
import { superbotSendBlock } from "./superbotTarget.logic";
import { SuperbotTaskPickerSection } from "./SuperbotTaskPickerSection";
import { summarizeWatchedThreadProgress, type WatchedThreadPhase } from "./superbotWorkspace.logic";
import { liveKitTalkAvailable } from "./talk/liveKitTalkRoom";
import { SUPERBOT_TALK_DEV_NOTE, superbotTalkBlock } from "./talk/superbotTalk.logic";
import { SuperbotTalkControl } from "./talk/SuperbotTalkControl";
import { createSuperbotTalkPorts } from "./talk/superbotTalkPorts";

const OFFLINE = { phase: "offline", error: null, traceId: null } as const;
const TARGET_LIMIT = 30;
// Outlives the screen so leaving the page or switching tasks keeps Superbot's unsent draft.
const drafts = createSuperbotDraftStore();

type SuperbotPaneTab = "superbot" | "task";

const keyFor = (thread: EnvironmentThreadShell) => scopedThreadKey(thread.environmentId, thread.id);

function isThreadLive(thread: EnvironmentThreadShell): boolean {
  const status = thread.runtime?.status ?? thread.latestRun?.status ?? "idle";
  return (
    thread.hasPendingApprovals ||
    thread.hasPendingUserInput ||
    status === "waiting" ||
    status === "running" ||
    status === "starting" ||
    status === "preparing" ||
    status === "queued"
  );
}

function phaseTextClass(phase: WatchedThreadPhase): string {
  switch (phase) {
    case "failed":
      return "text-danger-foreground";
    case "waiting":
    case "running":
    case "starting":
    case "queued":
      return "text-foreground";
    case "completed":
    case "idle":
      return "text-foreground-muted";
  }
}

export function SuperbotRouteScreen() {
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const gt = useGT();
  const nowMs = useNowMinuteMs();
  const { presentationById } = useEnvironments();
  const projects = useProjects();
  const threads = useThreadShells();
  const serverConfigs = useServerConfigs();
  const [watchedKey, setWatchedKey] = useState<string | null>(null);
  const [selectedProjectId, setSelectedProjectId] = useState<ProjectId | "all" | null>(null);
  const [activeTab, setActiveTab] = useState<SuperbotPaneTab>("superbot");

  const environmentLabelById = useMemo(() => {
    const map = new Map<EnvironmentId, string>();
    for (const [envId, presentation] of presentationById) {
      map.set(envId, presentation.entry.target.label);
    }
    return map;
  }, [presentationById]);

  const effectiveProjectId = useMemo(() => {
    if (selectedProjectId === "all") return null;
    if (
      selectedProjectId !== null &&
      projects.some((project) => project.id === selectedProjectId)
    ) {
      return selectedProjectId;
    }
    const defaultSuperbot = resolveDedicatedSuperbotOwner({
      threads,
      serverConfigs,
      projectId: null,
    }).superbotThread;
    const defaultSuperbotProjectId =
      defaultSuperbot === null
        ? null
        : resolveProjectIdForSuperbotThread({
            settings: serverConfigs.get(defaultSuperbot.environmentId)?.settings,
            threadId: defaultSuperbot.id,
          });
    if (
      defaultSuperbotProjectId !== null &&
      projects.some((project) => project.id === defaultSuperbotProjectId)
    ) {
      return defaultSuperbotProjectId;
    }
    const hasGlobalSuperbot = defaultSuperbot !== null && defaultSuperbotProjectId === null;
    if (!hasGlobalSuperbot) {
      for (const project of projects) {
        const scopedProjectId = resolveScopedSuperbotProjectId({
          environmentId: project.environmentId,
          projectId: project.id,
          settings: serverConfigs.get(project.environmentId)?.settings,
          threads,
        });
        if (scopedProjectId === project.id) {
          const hasLiveProjectThread =
            resolveDedicatedSuperbotOwner({
              threads,
              serverConfigs,
              projectId: project.id,
            }).superbotThread !== null;
          if (hasLiveProjectThread) return project.id;
        }
      }
    }
    if (projects.length === 1) {
      const onlyProject = projects[0]!;
      const hasPerProject =
        serverConfigs.get(onlyProject.environmentId)?.settings.superbotThreadIdsByProject?.[
          onlyProject.id
        ] !== undefined;
      if (hasPerProject) return onlyProject.id;
    }
    return null;
  }, [projects, selectedProjectId, serverConfigs, threads]);

  const { superbotThread, watchableThreads: allWatchableThreads } = useMemo(
    () =>
      resolveDedicatedSuperbotOwner({
        threads,
        serverConfigs,
        projectId: effectiveProjectId,
      }),
    [threads, serverConfigs, effectiveProjectId],
  );

  const watchableThreads = useMemo(
    () =>
      effectiveProjectId === null
        ? allWatchableThreads
        : allWatchableThreads.filter((thread) => thread.projectId === effectiveProjectId),
    [allWatchableThreads, effectiveProjectId],
  );

  const watchedThread =
    watchedKey !== null
      ? (watchableThreads.find((thread) => keyFor(thread) === watchedKey) ?? null)
      : null;

  const watchedThreadState = useEnvironmentThread(
    activeTab === "task" && watchedThread ? watchedThread.environmentId : null,
    activeTab === "task" && watchedThread ? watchedThread.id : null,
  );

  const activeCount = watchableThreads.filter(isThreadLive).length;

  const computerEnvironmentId =
    superbotThread?.environmentId ??
    projects.find((project) => project.id === effectiveProjectId)?.environmentId ??
    projects[0]?.environmentId ??
    null;

  return (
    <SettingsScreen
      // oxlint-disable-next-line t3code/no-untranslated-copy -- product name
      title="Kilne"
      actions={
        computerEnvironmentId
          ? [
              {
                accessibilityLabel: gt`Open computer`,
                icon: "desktopcomputer",
                onPress: () => {
                  navigation.navigate("ComputerSpace", {
                    environmentId: computerEnvironmentId,
                  });
                },
              },
            ]
          : undefined
      }
    >
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
        className="flex-1"
        contentContainerClassName="gap-5 px-5 pt-4"
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 18 }}
      >
        {projects.length > 0 ? (
          <View className="flex-row flex-wrap gap-2">
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ selected: effectiveProjectId === null }}
              onPress={() => {
                setSelectedProjectId("all");
                setWatchedKey(null);
              }}
              className={`rounded-full border px-3 py-1 ${
                effectiveProjectId === null
                  ? "border-accent bg-accent/15"
                  : "border-border-subtle bg-grouped-card"
              }`}
            >
              <Text textRole="caption" className="font-t3-medium text-foreground">
                <T>All projects</T>
              </Text>
            </Pressable>
            {projects.map((project) => {
              const selected = effectiveProjectId === project.id;
              return (
                <Pressable
                  key={`${project.environmentId}:${project.id}`}
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                  onPress={() => {
                    setSelectedProjectId(project.id);
                    setWatchedKey(null);
                  }}
                  className={`rounded-full border px-3 py-1 ${
                    selected ? "border-accent bg-accent/15" : "border-border-subtle bg-grouped-card"
                  }`}
                >
                  <Text textRole="caption" className="font-t3-medium text-foreground">
                    {project.title}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        ) : null}

        <SuperbotPaneTabs
          activeTab={activeTab}
          hasWatchedTask={watchedThread !== null}
          onChangeTab={setActiveTab}
        />

        {/* Kept stably mounted so Superbot's main draft, Talk session ref, and thread identity
            survive tab switches and watched task target changes without dropping state. */}
        <View style={activeTab === "superbot" ? undefined : { display: "none" }} className="gap-5">
          <Text textRole="footnote" className="text-foreground-muted">
            {superbotThread
              ? gt`Dedicated ${{ product: "Kilne" }} conversation (${{ title: superbotThread.title }}) is the only place to send text or voice. Selecting a task focuses context without mirroring transcripts.`
              : gt`${{ product: "Kilne" }}'s dedicated conversation owns voice transcripts and replies. Configure ${{ product: "Kilne" }} on a connected environment; selecting a task below only inspects it read-only.`}
          </Text>

          {superbotThread ? (
            <SuperbotSessionPanel
              key={keyFor(superbotThread)}
              thread={superbotThread}
              watchedThread={watchedThread}
              nowMs={nowMs}
              environmentLabel={
                presentationById.get(superbotThread.environmentId)?.entry.target.label ?? null
              }
            />
          ) : (
            <ListSection title={gt`${{ product: "Kilne" }} conversation`}>
              <View className="gap-1 px-4 py-3">
                <Text textRole="body" className="font-t3-medium text-foreground">
                  <T>
                    No dedicated <Var>{"Kilne"}</Var> conversation configured
                  </T>
                </Text>
                <Text textRole="footnote" className="text-foreground-muted">
                  <T>
                    Connect an environment with a dedicated <Var>{"Kilne"}</Var> thread configured
                    so <Var>{"Kilne"}</Var> owns voice transcripts and replies separately from
                    ordinary task chats.
                  </T>
                </Text>
              </View>
            </ListSection>
          )}

          <WatchedThreadProgressSection
            watchedThread={watchedThread}
            watchableCount={watchableThreads.length}
            activeCount={activeCount}
            onClear={() => setWatchedKey(null)}
            onOpenReadOnlyDialogue={() => setActiveTab("task")}
          />

          {superbotThread ? (
            <RuntimeStatus
              thread={superbotThread}
              connection={presentationById.get(superbotThread.environmentId)?.connection ?? OFFLINE}
            />
          ) : null}
        </View>

        {activeTab === "task" ? (
          <SuperbotReadOnlyTaskPane
            watchedThread={watchedThread}
            superbotThreadId={superbotThread?.id ?? null}
            threadState={watchedThreadState}
            nowMs={nowMs}
            onClear={() => setWatchedKey(null)}
          />
        ) : null}

        <SuperbotTaskPickerSection
          watchableThreads={watchableThreads}
          projects={projects}
          watchedKey={watchedKey}
          onSelectWatchedKey={setWatchedKey}
          environmentLabelById={environmentLabelById}
          targetLimit={TARGET_LIMIT}
        />
      </ScrollView>
    </SettingsScreen>
  );
}

function SuperbotPaneTabs(props: {
  readonly activeTab: SuperbotPaneTab;
  readonly hasWatchedTask: boolean;
  readonly onChangeTab: (tab: SuperbotPaneTab) => void;
}) {
  const gt = useGT();
  const tabs: ReadonlyArray<{
    readonly id: SuperbotPaneTab;
    readonly icon: AppSymbolName;
    readonly label: string;
    readonly accessibilityLabel: string;
  }> = [
    {
      id: "superbot",
      icon: "bolt.circle",
      // oxlint-disable-next-line t3code/no-untranslated-copy -- product name
      label: "Kilne",
      accessibilityLabel: gt`${{ product: "Kilne" }} conversation (send text or voice)`,
    },
    {
      id: "task",
      icon: "eye",
      label: props.hasWatchedTask ? gt`Task · Read-only` : gt`Task dialogue`,
      accessibilityLabel: gt`Selected task dialogue (read-only)`,
    },
  ];

  return (
    <View
      accessibilityRole="tablist"
      className="flex-row rounded-xl border border-border-subtle bg-grouped-card p-1"
    >
      {tabs.map((tab) => {
        const selected = props.activeTab === tab.id;
        return (
          <Pressable
            key={tab.id}
            accessibilityRole="tab"
            accessibilityLabel={tab.accessibilityLabel}
            accessibilityState={{ selected }}
            onPress={() => props.onChangeTab(tab.id)}
            className={`flex-1 flex-row items-center justify-center gap-1.5 rounded-lg px-3 py-2 ${
              selected ? "bg-primary-subtle" : ""
            }`}
          >
            <SymbolView
              name={tab.icon}
              size={14}
              tintColorClassName={selected ? "accent-primary-text" : "accent-foreground-muted"}
            />
            <Text
              textRole="caption"
              numberOfLines={1}
              className={
                selected
                  ? "font-t3-medium text-primary-text"
                  : "font-t3-medium text-foreground-muted"
              }
            >
              {tab.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

function WatchedThreadProgressSection(props: {
  readonly watchedThread: EnvironmentThreadShell | null;
  readonly watchableCount: number;
  readonly activeCount: number;
  readonly onClear: () => void;
  readonly onOpenReadOnlyDialogue: () => void;
}) {
  const { watchedThread, watchableCount, activeCount, onClear, onOpenReadOnlyDialogue } = props;
  const gt = useGT();
  const nowMs = useNowMinuteMs();
  const watchedRef = useMemo<ScopedThreadRef | null>(
    () =>
      watchedThread
        ? { environmentId: watchedThread.environmentId, threadId: watchedThread.id }
        : null,
    [watchedThread],
  );
  const structure = useQuietThreadStructure(watchedRef);

  if (!watchedThread) {
    return (
      <ListSection title={gt`Task context`}>
        <View className="gap-1 px-4 py-3">
          <Text textRole="body" className="font-t3-medium text-foreground">
            {activeCount > 0
              ? gt`${plural(
                  { count: activeCount },
                  {
                    one: part`${{ count: activeCount }} active thread`,
                    other: part`${{ count: activeCount }} active threads`,
                  },
                )}`
              : gt`All threads`}
          </Text>
          <Text textRole="footnote" className="text-foreground-muted">
            {watchableCount === 0
              ? gt`No other ${{ product: "Kilne" }} threads yet. ${{ product: "Kilne" }} has full workspace context.`
              : gt`Select a task thread below to inspect its read-only dialogue and focus ${{ product: "Kilne" }}'s context.`}
          </Text>
        </View>
      </ListSection>
    );
  }

  const livePendingCount =
    structure?.projection.runtimeRequests.filter((req) => req.status === "pending").length ?? 0;
  const shellNeedsInput = watchedThread.hasPendingApprovals || watchedThread.hasPendingUserInput;
  const progress = summarizeWatchedThreadProgress({
    thread: watchedThread,
    runs: structure?.projection.runs ?? null,
    messages: structure?.projection.messages ?? null,
    pendingRequestCount: Math.max(livePendingCount, shellNeedsInput ? 1 : 0),
    nowMs,
  });

  const metaParts = [
    gt`Watched task context (separate from ${{ product: "Kilne" }} transcript)`,
    progress.providerLabel,
    ...(progress.queuedCount > 0 ? [gt`${{ count: progress.queuedCount }} queued`] : []),
    ...(progress.updatedLabel ? [progress.updatedLabel] : []),
  ];

  return (
    <ListSection title={gt`Task context`}>
      <View
        accessibilityLabel={gt`Watching ${{ title: watchedThread.title }}: ${{ phase: progress.phaseLabel }}. ${{ headline: progress.headline }}`}
        className="gap-1.5 px-4 py-3"
      >
        <View className="flex-row items-center justify-between gap-2">
          <Text textRole="body" className="flex-1 font-t3-medium text-foreground">
            {watchedThread.title.trim() || gt`Untitled thread`}
          </Text>
          <Text textRole="label" className={phaseTextClass(progress.phase)}>
            {progress.phaseLabel}
          </Text>
          <IconButton
            icon="eye"
            variant="standard"
            tintColorClassName="accent-foreground-muted"
            accessibilityLabel={gt`Open read-only task dialogue`}
            onPress={onOpenReadOnlyDialogue}
          />
          <IconButton
            icon="xmark.circle.fill"
            variant="standard"
            tintColorClassName="accent-foreground-muted"
            accessibilityLabel={gt`Clear focused task`}
            onPress={onClear}
          />
        </View>
        <Text textRole="footnote" className="text-foreground">
          {progress.headline}
        </Text>
        <Text textRole="caption" className="text-foreground-muted">
          {metaParts.join(" · ")}
        </Text>
      </View>
    </ListSection>
  );
}

function SuperbotSessionPanel(props: {
  readonly thread: EnvironmentThreadShell;
  readonly watchedThread: EnvironmentThreadShell | null;
  readonly nowMs: number;
  readonly environmentLabel: string | null;
}) {
  const { thread, watchedThread, nowMs } = props;
  const gt = useGT();
  const connection =
    useEnvironments().presentationById.get(thread.environmentId)?.connection ?? OFFLINE;
  const canOperate = useEnvironmentScope(thread.environmentId, AuthOrchestrationOperateScope);
  const serverConfig = useEnvironmentServerConfig(thread.environmentId);
  const superbotThreadState = useEnvironmentThread(thread.environmentId, thread.id);
  const superbotProjection = Option.getOrNull(superbotThreadState.data);
  const superbotError = Option.getOrNull(superbotThreadState.error);
  const key = superbotDraftKey(thread);
  const draftSettings = useComposerDraftSettings(key);
  const activeModelSelection = resolveSuperbotModelSelection({
    superbotThread: thread,
    draftModelSelection: draftSettings.modelSelection,
  });
  const draft = useSyncExternalStore(drafts.subscribe, () => drafts.draft(key));
  const sending = useSyncExternalStore(drafts.subscribe, () => drafts.isSending(key));
  const [notice, setNotice] = useState<{ tone: "error" | "info"; text: string } | null>(null);
  const block = superbotSendBlock({ text: draft, connection, canOperate });

  const watchedDifferentFromTarget =
    watchedThread !== null &&
    (watchedThread.environmentId !== thread.environmentId || watchedThread.id !== thread.id);
  async function send() {
    if (block !== null || sending) return;
    setNotice(null);
    const result = await sendSuperbotDraft({
      store: drafts,
      thread,
      watched: watchedThread
        ? {
            environmentId: watchedThread.environmentId,
            threadId: watchedThread.id,
            title: watchedThread.title,
          }
        : null,
      modelSelection: activeModelSelection,
      enqueue: enqueueThreadOutboxMessage,
      newId: uuidv4,
      now: () => new Date().toISOString(),
    });
    if (result === null) return;
    setNotice(
      result.ok
        ? {
            tone: "info",
            text: watchedDifferentFromTarget
              ? m(
                  msg`Sent to ${{ targetTitle: thread.title }} with context for ${{ watchedTitle: watchedThread.title }}.`,
                )
              : m(msg`Sent to ${{ targetTitle: thread.title }}.`),
          }
        : {
            tone: "error",
            text: m(msg`Not sent. Your draft is kept. ${{ error: result.error }}`).trim(),
          },
    );
  }

  const sectionTitle = gt`${{ product: "Kilne" }} · ${{ title: thread.title }}${
    props.environmentLabel ? ` · ${props.environmentLabel}` : ""
  }`;

  const placeholder = watchedDifferentFromTarget
    ? gt`Ask ${{ product: "Kilne" }} about ${{ title: watchedThread.title.trim() || gt`this thread` }}…`
    : gt`Message ${{ title: thread.title }}`;

  return (
    <>
      <SuperbotTalk
        thread={thread}
        modelSelection={activeModelSelection}
        connected={connection.phase === "connected"}
      />
      <ListSection title={sectionTitle}>
        <SuperbotModelSelector
          selection={activeModelSelection}
          providers={serverConfig?.providers}
          disabled={!canOperate}
          onSelect={(nextSelection) =>
            selectThreadModel(
              { environmentId: thread.environmentId, threadId: thread.id },
              nextSelection,
              m,
            )
          }
        />
        <View className="border-b border-border-subtle">
          <SuperbotDialogueEntriesView
            messages={superbotProjection?.messages}
            status={superbotThreadState.status}
            error={superbotError === null ? null : threadErrorText(superbotError, m)}
            mode="superbot"
            superbotThreadId={thread.id}
            nowMs={nowMs}
            maxMessages={12}
            loadingText={gt`Loading ${{ product: "Kilne" }} conversation…`}
            emptyText={gt`No ${{ product: "Kilne" }} messages yet. Send a message or start Talk above.`}
          />
        </View>
        <View className="gap-2 px-4 py-3">
          <View className="flex-row items-end gap-2">
            <TextInput
              accessibilityLabel={gt`Message ${{ product: "Kilne" }}`}
              className="min-h-12 flex-1 rounded-lg border border-border-subtle px-3 py-2 text-base text-foreground"
              placeholderTextColorClassName="accent-foreground-muted"
              placeholder={placeholder}
              multiline
              editable={!sending}
              value={draft}
              onChangeText={(text) => drafts.setDraft(key, text)}
            />
            <IconButton
              icon="arrow.up"
              variant="primary"
              accessibilityLabel={
                sending
                  ? gt`Sending message to ${{ product: "Kilne" }}`
                  : gt`Send message to ${{ product: "Kilne" }}`
              }
              disabled={sending || block !== null}
              onPress={() => void send()}
            />
          </View>
          {block !== null && draft.trim().length > 0 ? (
            <Text textRole="footnote" className="text-foreground-muted">
              {block}
            </Text>
          ) : null}
          {notice ? (
            <Text
              accessibilityLiveRegion="polite"
              textRole="footnote"
              className={
                notice.tone === "error" ? "text-danger-foreground" : "text-foreground-muted"
              }
            >
              {notice.text}
            </Text>
          ) : null}
        </View>
      </ListSection>
    </>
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

function RuntimeStatus(props: {
  readonly thread: EnvironmentThreadShell;
  readonly connection: Parameters<typeof executionHarnessStatus>[0]["connection"];
}) {
  const { thread, connection } = props;
  const gt = useGT();
  const resolve = useMessages();
  const ref: ScopedThreadRef = { environmentId: thread.environmentId, threadId: thread.id };
  const structure = useQuietThreadStructure(ref);
  const serverConfig = useEnvironmentServerConfig(thread.environmentId);
  const draftSettings = useComposerDraftSettings(keyFor(thread));
  const activeModelSelection = resolveSuperbotModelSelection({
    superbotThread: thread,
    draftModelSelection: draftSettings.modelSelection,
  });
  const discovery = useEnvironmentQuery(
    sourceControlEnvironment.discovery({ environmentId: thread.environmentId, input: {} }),
  );
  const nowMs = useNowMinuteMs();
  const harness = executionHarnessStatus({
    connection,
    nowMs,
    thread: {
      ...thread,
      providerInstanceId: activeModelSelection.instanceId,
    },
    runs: structure?.projection.runs ?? null,
    provider: serverConfig?.providers.find(
      (provider) => provider.instanceId === activeModelSelection.instanceId,
    ),
  });
  const rows = [
    { title: gt`${{ product: "Kilne" }} Harness`, report: harness.configured },
    { title: gt`Last execution`, report: harness.lastExecution },
    { title: gt`Current activity`, report: harness.current },
    {
      title: gt`Entire trail`,
      report: entireTrailStatus({ connection, discovery: discovery.data, error: discovery.error }),
    },
  ];
  return (
    <ListSection title={gt`Status · ${{ title: thread.title }}`}>
      {rows.map(({ title, report }, index) => (
        <View
          key={title}
          accessibilityLabel={`${title}: ${resolve(LEVEL_LABEL[report.level])}. ${report.summary}`}
          className={`gap-1 px-4 py-3 ${index > 0 ? "border-t border-border-subtle" : ""}`}
        >
          <View className="flex-row items-center justify-between gap-3">
            <Text textRole="body" className="font-t3-medium text-foreground">
              {title}
            </Text>
            <Text
              textRole="label"
              className={
                report.level === "error" ? "text-danger-foreground" : "text-foreground-muted"
              }
            >
              {resolve(LEVEL_LABEL[report.level])}
            </Text>
          </View>
          <Text textRole="footnote" className="text-foreground">
            {report.summary}
          </Text>
          {report.evidence.map((line) => (
            <Text key={line} textRole="caption" className="text-foreground-muted">
              {line}
            </Text>
          ))}
        </View>
      ))}
    </ListSection>
  );
}

/**
 * Turns, replies, interrupts and recovery run in the shared realtime engine; this stays off until
 * a real iPhone build has completed a turn over the environment's hosted LiveKit route.
 */
export const LIVE_TALK_VERIFIED = false;

function SuperbotTalk(props: {
  readonly thread: EnvironmentThreadShell;
  readonly modelSelection: ModelSelection;
  readonly connected: boolean;
}) {
  const { thread, modelSelection } = props;
  const canOperate = useEnvironmentScope(thread.environmentId, AuthOrchestrationOperateScope);
  const canRead = useEnvironmentScope(thread.environmentId, AuthOrchestrationReadScope);
  const serverConfig = useEnvironmentServerConfig(thread.environmentId);
  const capabilities = serverConfig?.environment.capabilities;
  const provider = serverConfig?.providers.find(
    (candidate) => candidate.instanceId === modelSelection.instanceId,
  );
  const prepared = Option.getOrNull(usePreparedConnection(thread.environmentId));
  const block = superbotTalkBlock({
    connected: props.connected && prepared !== null,
    canOperate,
    canRead,
    serverRealtime: capabilities?.voiceRealtime === true,
    serverLiveKit: capabilities?.liveKitVoiceRuntime === true,
    modelAvailable: provider !== undefined && provider.enabled && provider.status !== "disabled",
    nativeLiveKit: liveKitTalkAvailable(),
    liveVerified: LIVE_TALK_VERIFIED,
    devLiveTalkOverride: __DEV__,
  });
  return (
    <SuperbotTalkControl
      target={{
        environmentId: thread.environmentId,
        threadId: thread.id,
        modelSelection,
      }}
      targetTitle={thread.title}
      footer={__DEV__ && !LIVE_TALK_VERIFIED ? SUPERBOT_TALK_DEV_NOTE : undefined}
      block={block}
      createPorts={
        prepared === null
          ? null
          : () => createSuperbotTalkPorts(thread.environmentId, thread.id, prepared)
      }
    />
  );
}
