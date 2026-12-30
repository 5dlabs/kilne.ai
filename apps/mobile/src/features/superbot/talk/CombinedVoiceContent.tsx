import { StackActions, useNavigation } from "@react-navigation/native";
import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  AuthSettingsWriteScope,
  GEMINI_LIVE_VOICES,
  type GeminiLiveVoiceSetting,
  type ThreadId,
} from "@t3tools/contracts";
import type { SuperbotConversationEntry } from "@t3tools/shared/superbotConversationProjection";
import * as Option from "effect/Option";
import { T, useGT } from "gt-react-native";
import { useMemo, useState } from "react";
import { Pressable, ScrollView, View } from "react-native";

import { AppText as Text } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import { ListChoiceRow } from "../../../components/ui/ListChoiceRow";
import { useNowMinuteMs } from "../../../lib/clock";
import { scopedThreadKey } from "../../../lib/scopedEntities";
import { appAtomRegistry } from "../../../state/atom-registry";
import { useEnvironmentServerConfig, useProjects, useThreadShells } from "../../../state/entities";
import { serverEnvironment } from "../../../state/server";
import { readEnvironmentScope, useEnvironmentScope } from "../../../state/session";
import { useEnvironmentThread } from "../../../state/threads";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import { SuperbotTaskPickerSection } from "../SuperbotTaskPickerSection";
import {
  resolveDedicatedSuperbotOwner,
  resolveProjectIdForSuperbotThread,
} from "../superbotSession.logic";
import { queueTalkVoice, usePendingTalkVoice } from "./mobileTalkVoicePreference";
import {
  MOBILE_SUPERBOT_CONVERSATION_MAX_ENTRIES,
  projectMobileSuperbotConversation,
} from "./superbotMobileConversation.logic";
import type { SuperbotTalkTarget } from "./superbotTalkConversation";
import { deriveSuperbotThreadUpdateFeed } from "./superbotThreadFeed.logic";

export function CombinedVoiceContent(props: {
  readonly target: SuperbotTalkTarget;
  readonly openSettings: (open: () => void) => void;
  readonly harnessLabel: string;
  readonly onOpenHarness: () => void;
  readonly watchedKey: string | null;
  readonly onSelectWatchedKey: (key: string | null) => void;
  readonly showCards: boolean;
  readonly onToggleCards: () => void;
}) {
  const { target, openSettings, watchedKey, showCards } = props;
  const navigation = useNavigation();
  const gt = useGT();
  const config = useEnvironmentServerConfig(target.environmentId);
  const threads = useThreadShells();
  const projects = useProjects();
  const canRead = useEnvironmentScope(target.environmentId, AuthOrchestrationReadScope);
  const canOperate = useEnvironmentScope(target.environmentId, AuthOrchestrationOperateScope);
  const canSetVoice = useEnvironmentScope(target.environmentId, AuthSettingsWriteScope);
  const nowMs = useNowMinuteMs();
  const [panel, setPanel] = useState<"tasks" | "voices" | null>(null);
  const targetProjectId = useMemo(
    () =>
      resolveProjectIdForSuperbotThread({
        settings: config?.settings,
        threadId: target.threadId,
      }),
    [config?.settings, target.threadId],
  );
  const watchable = useMemo(() => {
    if (!config || !canRead) return [];
    const { watchableThreads } = resolveDedicatedSuperbotOwner({
      threads: threads.filter(
        (thread) => thread.environmentId === target.environmentId && thread.id !== target.threadId,
      ),
      serverConfigs: new Map([[target.environmentId, config]]),
      projectId: targetProjectId,
    });
    return targetProjectId === null
      ? watchableThreads
      : watchableThreads.filter((thread) => thread.projectId === targetProjectId);
  }, [canRead, config, target.environmentId, target.threadId, targetProjectId, threads]);
  const watched = watchable.find(
    (thread) => scopedThreadKey(thread.environmentId, thread.id) === watchedKey,
  );
  const task = useEnvironmentThread(
    canRead && watched ? watched.environmentId : null,
    canRead && watched ? watched.id : null,
  );
  const conversation = useEnvironmentThread(
    canRead ? target.environmentId : null,
    canRead ? target.threadId : null,
  );
  const conversationData = Option.getOrNull(conversation.data);
  const taskData = Option.getOrNull(task.data);

  const knownThreadTitlesById = useMemo(() => {
    const map = new Map<ThreadId, string>();
    for (const thread of watchable) {
      const title = thread.title.trim();
      if (title.length > 0) {
        map.set(thread.id, title);
      }
    }
    return map;
  }, [watchable]);

  const [retainedByScope, setRetainedByScope] = useState<{
    scopeKey: string | null;
    entries: ReadonlyArray<SuperbotConversationEntry>;
  }>({ scopeKey: null, entries: [] });

  const scopeKey = `${target.environmentId}:${target.threadId}`;
  const priorEntries = retainedByScope.scopeKey === scopeKey ? retainedByScope.entries : undefined;

  // Uses the exact same clean three-speaker projection as New Chat one-tap and desktop 5ae4666:
  // unabridged You, Superbot's actual reply, and the named work thread's actual reply.
  const projection = useMemo(
    () =>
      projectMobileSuperbotConversation({
        superbotThread:
          canRead && conversationData
            ? {
                environmentId: target.environmentId,
                threadId: target.threadId,
                // oxlint-disable-next-line t3code/no-untranslated-copy -- product name
                label: "Kilne",
                messages: conversationData.messages,
                visibleTurnItems: conversationData.visibleTurnItems,
              }
            : null,
        taskThreads:
          canRead && watched && taskData
            ? [
                {
                  environmentId: watched.environmentId,
                  threadId: watched.id,
                  label: watched.title.trim() || gt`Work thread`,
                  messages: taskData.messages,
                  visibleTurnItems: taskData.visibleTurnItems,
                },
              ]
            : undefined,
        knownThreadTitlesById,
        priorEntries,
        maxEntries: MOBILE_SUPERBOT_CONVERSATION_MAX_ENTRIES,
      }),
    [
      canRead,
      conversationData,
      gt,
      knownThreadTitlesById,
      priorEntries,
      target.environmentId,
      target.threadId,
      taskData,
      watched,
    ],
  );
  if (
    conversationData !== null &&
    (retainedByScope.scopeKey !== scopeKey ||
      retainedByScope.entries.length !== projection.durableEntries.length ||
      retainedByScope.entries.some(
        (entry, index) =>
          entry.id !== projection.durableEntries[index]?.id ||
          entry.text !== projection.durableEntries[index]?.text ||
          entry.speakerLabel !== projection.durableEntries[index]?.speakerLabel,
      ))
  ) {
    setRetainedByScope({ scopeKey, entries: projection.durableEntries });
  }
  const entries = projection.entries;

  // Selected-thread raw reports, tool logs, and actions live only behind collapsed Thread updates.
  const threadUpdatesFeed = useMemo(
    () =>
      deriveSuperbotThreadUpdateFeed({
        watchedThread: watched ?? null,
        projection: taskData,
        nowMs,
        maxEvents: 8,
      }),
    [nowMs, taskData, watched],
  );

  const configured = config?.settings.liveKitVoice.geminiVoice;
  const pendingVoice = usePendingTalkVoice(target.environmentId);
  const voiceLabel = configured === undefined ? gt`Unavailable` : configured || gt`Model default`;

  const selectVoice = (value: GeminiLiveVoiceSetting) => {
    if (!canSetVoice || configured === undefined) return;
    if (configured === value) queueTalkVoice(target.environmentId, null);
    else
      queueTalkVoice(target.environmentId, {
        value,
        apply: async () => {
          if (!readEnvironmentScope(target.environmentId, AuthSettingsWriteScope)) {
            throw new Error("Settings write access was lost.");
          }
          const result = await runAtomCommand(
            appAtomRegistry,
            serverEnvironment.updateSettings,
            {
              environmentId: target.environmentId,
              input: { patch: { liveKitVoice: { geminiVoice: value } } },
            },
            { label: "update Gemini Live voice" },
          );
          if (result._tag !== "Success" || result.value.liveKitVoice.geminiVoice !== value) {
            throw new Error("Voice setting was not saved.");
          }
        },
      });
    setPanel(null);
  };

  return (
    <ScrollView className="flex-1" keyboardShouldPersistTaps="handled">
      <View className="gap-2 pb-2">
        <Button
          label={watched?.title ?? gt`Select a ${{ product: "Kilne" }} thread`}
          accessibilityLabel={
            watched
              ? gt`Selected ${{ product: "Kilne" }} thread: ${{ title: watched.title }}`
              : gt`Select a ${{ product: "Kilne" }} thread`
          }
          size="compact"
          disabled={!canRead}
          onPress={() => setPanel(panel === "tasks" ? null : "tasks")}
        />
        {panel === "tasks" ? (
          <SuperbotTaskPickerSection
            watchableThreads={watchable}
            projects={projects.filter((project) => project.environmentId === target.environmentId)}
            watchedKey={watchedKey}
            environmentLabelById={new Map()}
            onSelectWatchedKey={(key) => {
              props.onSelectWatchedKey(key);
              setPanel(null);
            }}
          />
        ) : null}
        {watched ? (
          <View className="flex-row flex-wrap gap-2">
            <Button
              label={gt`Task model`}
              size="compact"
              disabled={!canOperate}
              onPress={() =>
                openSettings(() => {
                  navigation.dispatch(
                    StackActions.push("ThreadSettingsSheet", {
                      environmentId: watched.environmentId,
                      threadId: watched.id,
                      draftKey: scopedThreadKey(watched.environmentId, watched.id),
                    }),
                  );
                })
              }
            />
          </View>
        ) : null}
        <View className="flex-row flex-wrap gap-2">
          <Button
            label={gt`Harness · ${{ label: props.harnessLabel }}`}
            size="compact"
            disabled={!canOperate}
            onPress={() => openSettings(props.onOpenHarness)}
          />
          <Button
            label={gt`Voice · ${{ voice: pendingVoice === null ? voiceLabel : pendingVoice || gt`Model default` }}`}
            size="compact"
            disabled={!canSetVoice || configured === undefined}
            onPress={() => setPanel(panel === "voices" ? null : "voices")}
          />
        </View>
        <Text textRole="caption" className="text-foreground-muted">
          {pendingVoice === null
            ? gt`Current Talk voice unconfirmed.`
            : gt`Pending. This environment will save the choice when you next start Talk on this device. Current Talk voice unconfirmed.`}
        </Text>
        {panel === "voices" && canSetVoice && configured !== undefined ? (
          <View className="gap-1">
            <ListChoiceRow
              label={gt`Model default`}
              selected={(pendingVoice ?? configured) === ""}
              onPress={() => selectVoice("")}
            />
            {GEMINI_LIVE_VOICES.map((voice) => (
              <ListChoiceRow
                key={voice.name}
                label={`${voice.name} · ${voice.style}`}
                selected={(pendingVoice ?? configured) === voice.name}
                onPress={() => selectVoice(voice.name)}
              />
            ))}
          </View>
        ) : null}
      </View>
      {canRead ? (
        <View className="gap-2 px-4 py-3">
          {entries.length ? (
            entries.map((entry) => (
              <View
                key={entry.id}
                className="gap-1 rounded-lg border border-border-subtle bg-grouped-card px-3 py-2"
              >
                <Text textRole="caption" className="font-t3-medium text-foreground">
                  {entry.speaker === "human" ? gt`You` : entry.speakerLabel}
                </Text>
                <Text textRole="footnote" className="text-foreground">
                  {entry.text}
                </Text>
              </View>
            ))
          ) : (
            <Text textRole="footnote" className="text-foreground-muted">
              {Option.getOrNull(conversation.error) ??
                (conversation.status === "empty" || conversation.status === "synchronizing"
                  ? gt`Loading ${{ product: "Kilne" }} conversation…`
                  : gt`No ${{ product: "Kilne" }} messages yet.`)}
            </Text>
          )}
        </View>
      ) : null}
      {watched ? (
        <View
          key={watchedKey}
          className="mx-4 mb-2 rounded-2xl border border-border-subtle bg-surface-subtle p-3"
        >
          {!showCards ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={
                threadUpdatesFeed.events.length > 0
                  ? gt`Thread updates, ${{ count: threadUpdatesFeed.events.length }} updates`
                  : gt`Thread updates`
              }
              accessibilityState={{ expanded: false }}
              onPress={props.onToggleCards}
              className="flex-row items-center justify-between gap-2"
            >
              <Text textRole="footnote" className="font-t3-semibold text-foreground">
                <T>Thread updates</T>
              </Text>
              <Text
                textRole="caption"
                className="min-w-0 flex-1 text-foreground-muted"
                numberOfLines={1}
              >
                {threadUpdatesFeed.headline}
              </Text>
            </Pressable>
          ) : (
            <View accessibilityLabel={gt`Thread updates panel`} className="gap-2">
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={gt`Collapse thread updates`}
                accessibilityState={{ expanded: true }}
                onPress={props.onToggleCards}
                className="flex-row items-center justify-between gap-2"
              >
                <Text textRole="footnote" className="font-t3-semibold text-foreground">
                  <T>Thread updates</T>
                </Text>
                <Text textRole="caption" className="text-foreground-muted">
                  <T>Hide</T>
                </Text>
              </Pressable>
              <Text textRole="footnote" className="font-t3-medium text-foreground">
                {threadUpdatesFeed.headline}
              </Text>
              {threadUpdatesFeed.events.length > 0 ? (
                <View className="gap-2 pt-1">
                  {threadUpdatesFeed.events.map((event) => (
                    <View key={event.id} className="gap-0.5">
                      <Text textRole="caption" className="font-t3-medium text-foreground-muted">
                        {event.badge}
                      </Text>
                      <Text textRole="caption" className="text-foreground">
                        {event.summary}
                      </Text>
                      {event.detail ? (
                        <Text textRole="caption" className="text-foreground-muted">
                          {event.detail}
                        </Text>
                      ) : null}
                    </View>
                  ))}
                </View>
              ) : (
                <Text textRole="caption" className="text-foreground-muted">
                  {Option.getOrNull(task.error) ??
                    (task.status === "empty" || task.status === "synchronizing"
                      ? gt`Loading thread updates…`
                      : gt`No tool or execution events recorded for this thread yet.`)}
                </Text>
              )}
            </View>
          )}
        </View>
      ) : null}
    </ScrollView>
  );
}
