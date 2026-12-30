import { StackActions, useNavigation } from "@react-navigation/native";
import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  type EnvironmentId,
  type ProjectId,
  type ServerConfig as T3ServerConfig,
  type ThreadId,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import { T, useGT } from "gt-react-native";
import { useEffect, useMemo } from "react";
import { Modal, Pressable, View } from "react-native";

import { AppActivityIndicator } from "../../../components/ui/AppActivityIndicator";
import { SymbolView } from "../../../components/ui/AppSymbol";
import { AppText as Text } from "../../../components/ui/AppText";
import * as Dialog from "../../../components/ui/Dialog";
import { useAndroidControlSizing } from "../../../components/ui/useAndroidControlSizing";
import { cn } from "../../../lib/cn";
import { useServerConfigs, useThreadShell, useThreadShells } from "../../../state/entities";
import { useEnvironmentScope, usePreparedConnection } from "../../../state/session";
import { LIVE_TALK_VERIFIED } from "../SuperbotRouteScreen";
import {
  resolveDedicatedSuperbotOwner,
  resolveScopedSuperbotProjectId,
  resolveSuperbotModelSelection,
} from "../superbotSession.logic";
import { liveKitTalkAvailable } from "./liveKitTalkRoom";
import {
  closeMobileTalkView,
  dismissMobileTalkError,
  ensureMobileTalkSession,
  getMobileTalkSnapshot,
  isMobileTalkActive,
  openMobileTalkView,
  setMobileTalkModelSelection,
  startMobileTalk,
  stopMobileTalk,
  useMobileTalk,
  useMobileTalkPresentation,
  type MobileTalkRetryOverride,
} from "./mobileTalkSession";
import { SuperbotFullScreenExperience } from "./SuperbotFullScreenExperience";
import { SuperbotOpenGlyph } from "./SuperbotOpenGlyph";
import { SUPERBOT_PALETTE } from "./SuperbotPalette";
import {
  SUPERBOT_TALK_DEV_NOTE,
  superbotTalkBlock,
  superbotTalkPresentation,
} from "./superbotTalk.logic";
import { ComposerTalkVoiceMode, type CombinedVoiceComposer } from "./ComposerTalkVoiceMode";
import { createSuperbotTalkPorts } from "./superbotTalkPorts";

function isOneTapSuperbotEntry(isDraft: boolean | undefined): boolean {
  return isDraft === true;
}

export function ComposerTalkBanner(props: {
  readonly environmentId: EnvironmentId;
  readonly projectId?: ProjectId | null;
  readonly threadId?: ThreadId;
  readonly isDraft?: boolean;
  readonly composer?: CombinedVoiceComposer;
}) {
  const navigation = useNavigation();
  const gt = useGT();
  const talk = useMobileTalk();
  const modalState = useMobileTalkPresentation();
  const active = isMobileTalkActive(talk.state);
  const { target } = talk;
  const ownsTarget =
    target?.environmentId === props.environmentId && target.threadId === props.threadId;
  const committedModel = useThreadShell(ownsTarget ? target : null)?.modelSelection;
  const oneTapEntry = isOneTapSuperbotEntry(props.isDraft);
  const controlledOpen = oneTapEntry && modalState.openEnvironmentId === props.environmentId;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps the dedicated Talk session on the main chat's real model selection
  useEffect(() => {
    if (target && committedModel) {
      setMobileTalkModelSelection(target, committedModel);
    }
  }, [committedModel, target]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears the draft modal presentation on unmount without ending an active Talk session
  useEffect(
    () => () => {
      if (controlledOpen) {
        closeMobileTalkView();
      }
    },
    [controlledOpen],
  );

  const isError =
    talk.state.phase === "error" && talk.target?.environmentId === props.environmentId;

  if (!active && !isError && !controlledOpen) return null;

  const collapseOneTapModal = () => {
    closeMobileTalkView();
    if (getMobileTalkSnapshot().state.phase === "error") {
      dismissMobileTalkError();
    }
  };

  if (oneTapEntry) {
    const targetTitle = talk.targetTitle ?? "Kilne";
    const presentation = superbotTalkPresentation(talk.state, targetTitle);

    return (
      <>
        <Modal
          visible={controlledOpen}
          animationType="slide"
          presentationStyle="fullScreen"
          onRequestClose={collapseOneTapModal}
        >
          {controlledOpen ? (
            <SuperbotFullScreenExperience
              environmentId={props.environmentId}
              initialProjectId={props.projectId ?? null}
              talk={talk}
              unavailableError={modalState.unavailableError}
              onCollapse={collapseOneTapModal}
              onStartOrRetryTalk={modalState.onRetry}
              onOpenComputer={() => {
                closeMobileTalkView();
                navigation.navigate("ComputerSpace", {
                  environmentId: props.environmentId,
                  returnToSuperbot: true,
                });
              }}
            />
          ) : null}
        </Modal>
        {!controlledOpen && isError ? (
          <View className="min-w-0 flex-row items-center gap-2 px-4 py-3">
            <Text
              accessibilityRole="alert"
              className="min-w-0 flex-1 text-sm text-danger-foreground"
            >
              {talk.state.error ?? gt`Voice conversation stopped.`}
            </Text>
            <Pressable
              accessibilityLabel={gt`Dismiss voice conversation error`}
              accessibilityRole="button"
              className="size-7 items-center justify-center active:opacity-70"
              hitSlop={8}
              onPress={dismissMobileTalkError}
            >
              <SymbolView
                name="xmark"
                size={12}
                tintColorClassName="accent-icon-muted"
                type="monochrome"
              />
            </Pressable>
          </View>
        ) : null}
        {!controlledOpen && active ? (
          <View className="min-w-0 flex-row items-center gap-2 border-b border-border-subtle px-4 py-2">
            <Pressable
              accessibilityHint={gt`Reopens the full-screen ${{ product: "Kilne" }} voice view`}
              accessibilityLabel={gt`Return to ${{ targetTitle }}. ${{ status: presentation.status }}`}
              accessibilityRole="button"
              className="min-w-0 flex-1 flex-row items-center gap-2 active:opacity-70"
              onPress={() => openMobileTalkView({ environmentId: props.environmentId })}
            >
              <View
                className="size-2 shrink-0 rounded-full"
                style={{
                  backgroundColor:
                    talk.state.phase === "speaking"
                      ? SUPERBOT_PALETTE.copper
                      : SUPERBOT_PALETTE.coralRose,
                }}
              />
              <View className="min-w-0 flex-1">
                <Text
                  accessibilityLiveRegion="polite"
                  className="text-xs font-t3-medium text-foreground"
                  numberOfLines={1}
                >
                  {presentation.status} · {targetTitle}
                </Text>
                {__DEV__ && !LIVE_TALK_VERIFIED ? (
                  <Text textRole="caption" className="text-foreground-muted">
                    {SUPERBOT_TALK_DEV_NOTE}
                  </Text>
                ) : null}
              </View>
            </Pressable>
            <Pressable
              accessibilityLabel={presentation.accessibilityLabel}
              accessibilityRole="button"
              className="rounded-full px-2.5 py-1 active:opacity-70"
              style={{ backgroundColor: SUPERBOT_PALETTE.coralRose }}
              hitSlop={6}
              onPress={stopMobileTalk}
            >
              <Text className="text-xs font-t3-semibold" style={{ color: SUPERBOT_PALETTE.ivory }}>
                <T>End Talk</T>
              </Text>
            </Pressable>
          </View>
        ) : null}
      </>
    );
  }

  if (isError) {
    return (
      <View className="min-w-0 flex-row items-center gap-2 px-4 py-3">
        <Text accessibilityRole="alert" className="min-w-0 flex-1 text-sm text-danger-foreground">
          {talk.state.error ?? gt`Voice conversation stopped.`}
        </Text>
        <Pressable
          accessibilityLabel={gt`Dismiss voice conversation error`}
          accessibilityRole="button"
          className="size-7 items-center justify-center active:opacity-70"
          hitSlop={8}
          onPress={dismissMobileTalkError}
        >
          <SymbolView
            name="xmark"
            size={12}
            tintColorClassName="accent-icon-muted"
            type="monochrome"
          />
        </Pressable>
      </View>
    );
  }

  const targetTitle = talk.targetTitle ?? "Kilne";
  const presentation = superbotTalkPresentation(talk.state, targetTitle);

  return (
    <View className="min-w-0 flex-row items-center gap-2 border-b border-border-subtle px-4 py-2">
      <View
        className={cn(
          "size-2 shrink-0 rounded-full",
          talk.state.phase === "speaking" ? "bg-primary" : "bg-danger",
        )}
      />
      <View className="min-w-0 flex-1">
        <Text
          accessibilityLiveRegion="polite"
          className="text-xs font-t3-medium text-foreground"
          numberOfLines={1}
        >
          {presentation.status} · {targetTitle}
        </Text>
        {__DEV__ && !LIVE_TALK_VERIFIED ? (
          <Text textRole="caption" className="text-foreground-muted">
            {SUPERBOT_TALK_DEV_NOTE}
          </Text>
        ) : null}
      </View>
      {active && target?.environmentId === props.environmentId ? (
        ownsTarget && props.composer ? (
          <ComposerTalkVoiceMode talk={talk} composer={props.composer} />
        ) : props.threadId === undefined ? (
          <ComposerTalkVoiceMode talk={talk} />
        ) : !ownsTarget ? (
          <ComposerTalkVoiceMode
            talk={talk}
            onOpenConversation={() =>
              navigation.dispatch(
                StackActions.push("Thread", {
                  environmentId: target.environmentId,
                  threadId: target.threadId,
                }),
              )
            }
          />
        ) : null
      ) : null}
      <Pressable
        accessibilityLabel={presentation.accessibilityLabel}
        accessibilityRole="button"
        className="rounded-full bg-danger px-2.5 py-1 active:opacity-70"
        hitSlop={6}
        onPress={stopMobileTalk}
      >
        <Text className="text-xs font-t3-semibold text-danger-foreground">
          <T context="verb, stops talk">Stop</T>
        </Text>
      </Pressable>
    </View>
  );
}

export function ComposerTalkButton(props: {
  readonly environmentId: EnvironmentId;
  readonly projectId?: ProjectId | null;
  readonly serverConfig: T3ServerConfig | null;
  readonly connected: boolean;
  readonly isDraft?: boolean;
  readonly disabled?: boolean;
  readonly size?: "regular" | "large";
  readonly onBeforeOpen?: () => void | Promise<void>;
}) {
  const { scale } = useAndroidControlSizing();
  const gt = useGT();
  const talk = useMobileTalk();
  const canOperate = useEnvironmentScope(props.environmentId, AuthOrchestrationOperateScope);
  const canRead = useEnvironmentScope(props.environmentId, AuthOrchestrationReadScope);
  const prepared = Option.getOrNull(usePreparedConnection(props.environmentId));
  const capabilities = props.serverConfig?.environment.capabilities;
  const threads = useThreadShells();
  const serverConfigs = useServerConfigs();
  const { environmentId, projectId = null } = props;
  const superbotThread = useMemo(() => {
    const config = serverConfigs.get(environmentId) ?? props.serverConfig;
    if (!config) return null;
    const envThreads = threads.filter((thread) => thread.environmentId === environmentId);
    const scopedProjectId = resolveScopedSuperbotProjectId({
      environmentId,
      projectId,
      settings: config.settings,
      threads: envThreads,
    });
    return resolveDedicatedSuperbotOwner({
      threads: envThreads,
      serverConfigs: new Map([[environmentId, config]]),
      projectId: scopedProjectId,
    }).superbotThread;
  }, [environmentId, projectId, props.serverConfig, serverConfigs, threads]);
  const superbotModelSelection =
    superbotThread === null ? null : resolveSuperbotModelSelection({ superbotThread });
  const provider = props.serverConfig?.providers.find(
    (candidate) => candidate.instanceId === superbotModelSelection?.instanceId,
  );
  const active = isMobileTalkActive(talk.state);
  const isConnecting = talk.state.phase === "connecting" || talk.state.phase === "reconnecting";
  const oneTapEntry = isOneTapSuperbotEntry(props.isDraft);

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
    hasDedicatedThread: superbotThread !== null,
  });
  const unavailable = !active && block !== null;
  const showAccessInfo = (!canOperate || !canRead) && (__DEV__ || LIVE_TALK_VERIFIED);
  if (unavailable && props.isDraft && !showAccessInfo) return null;

  const targetTitle = (active ? talk.targetTitle : superbotThread?.title) || "Kilne";
  const presentation = superbotTalkPresentation(talk.state, targetTitle);
  const large = props.size === "large";
  const circleSize = Math.round((large ? 44 : 30) * scale);
  const iconSize = Math.round(
    (oneTapEntry ? (large ? 24 : 20) : active ? (large ? 18 : 14) : large ? 24 : 20) * scale,
  );
  const disabled = !active && props.disabled === true;

  const startOrJoinOneTap = () => {
    void props.onBeforeOpen?.();
    const currentSnapshot = getMobileTalkSnapshot();
    const canJoinExisting =
      isMobileTalkActive(currentSnapshot.state) &&
      (superbotThread === null ||
        (currentSnapshot.target?.environmentId === superbotThread.environmentId &&
          currentSnapshot.target.threadId === superbotThread.id));

    const canStartTalk =
      block === null &&
      prepared !== null &&
      superbotThread !== null &&
      superbotModelSelection !== null;

    const launch = canStartTalk
      ? (override?: MobileTalkRetryOverride) => {
          const overrideTarget =
            override &&
            typeof override === "object" &&
            override.target &&
            typeof override.target === "object" &&
            "environmentId" in override.target
              ? override.target
              : undefined;
          const talkTarget = overrideTarget ?? {
            environmentId: superbotThread.environmentId,
            threadId: superbotThread.id,
            modelSelection: superbotModelSelection,
          };
          const resolvedTitle = override?.targetTitle ?? (superbotThread.title || "Kilne");
          ensureMobileTalkSession({
            target: talkTarget,
            targetTitle: resolvedTitle,
            createPorts: () =>
              createSuperbotTalkPorts(talkTarget.environmentId, talkTarget.threadId, prepared),
          });
          openMobileTalkView({
            environmentId: props.environmentId,
            unavailableError: null,
            onRetry: launch,
          });
        }
      : null;

    if (canJoinExisting) {
      openMobileTalkView({
        environmentId: props.environmentId,
        unavailableError: null,
        ...(launch ? { onRetry: launch } : {}),
      });
      return;
    }

    if (!launch) {
      openMobileTalkView({
        environmentId: props.environmentId,
        unavailableError: block ?? "The dedicated Kilne conversation is unavailable.",
        onRetry: null,
      });
      return;
    }

    launch();
  };

  const handlePress = () => {
    if (oneTapEntry) {
      startOrJoinOneTap();
      return;
    }
    if (isMobileTalkActive(getMobileTalkSnapshot().state)) {
      stopMobileTalk();
      return;
    }
    if (
      block !== null ||
      prepared === null ||
      superbotThread === null ||
      superbotModelSelection === null
    ) {
      Dialog.alert(
        gt`Talk unavailable`,
        block ?? gt`The dedicated ${{ product: "Kilne" }} conversation is unavailable.`,
      );
      return;
    }
    startMobileTalk({
      target: {
        environmentId: superbotThread.environmentId,
        threadId: superbotThread.id,
        modelSelection: superbotModelSelection,
      },
      // oxlint-disable-next-line t3code/no-untranslated-copy -- product name
      targetTitle: superbotThread.title || "Kilne",
      ports: createSuperbotTalkPorts(superbotThread.environmentId, superbotThread.id, prepared),
    });
  };

  const accessibilityLabel = oneTapEntry
    ? unavailable
      ? gt`Open ${{ product: "Kilne" }}. Unavailable`
      : active
        ? gt`Open ${{ product: "Kilne" }}. ${{ status: presentation.status }}`
        : gt`Open ${{ product: "Kilne" }}`
    : unavailable
      ? gt`Why Talk is unavailable`
      : presentation.accessibilityLabel;

  const accessibilityHint = oneTapEntry
    ? unavailable
      ? (block ?? undefined)
      : active
        ? gt`Reopens the active ${{ product: "Kilne" }} voice view`
        : __DEV__ && !LIVE_TALK_VERIFIED
          ? SUPERBOT_TALK_DEV_NOTE
          : gt`Starts ${{ product: "Kilne" }} voice and opens the full-screen view`
    : active
      ? undefined
      : (block ?? (__DEV__ && !LIVE_TALK_VERIFIED ? SUPERBOT_TALK_DEV_NOTE : undefined));

  return (
    <Pressable
      accessibilityLabel={accessibilityLabel}
      accessibilityRole="button"
      accessibilityHint={accessibilityHint}
      accessibilityState={{ busy: isConnecting, disabled, selected: active }}
      className="size-[44px] shrink-0 items-center justify-center active:opacity-70"
      disabled={disabled}
      onPress={handlePress}
      style={{ opacity: disabled || unavailable ? 0.45 : 1 }}
    >
      <View
        className={cn(
          "items-center justify-center",
          active ? (oneTapEntry ? "rounded-full" : "rounded-full bg-danger") : "size-[44px]",
        )}
        style={
          active
            ? {
                width: circleSize,
                height: circleSize,
                ...(oneTapEntry ? { backgroundColor: SUPERBOT_PALETTE.copper } : {}),
              }
            : undefined
        }
      >
        {oneTapEntry || (!isConnecting && !active && !unavailable) ? (
          <SuperbotOpenGlyph
            size={iconSize}
            color={active ? SUPERBOT_PALETTE.canvas : undefined}
            colorClassName={active ? undefined : "accent-icon"}
          />
        ) : isConnecting ? (
          <AppActivityIndicator size="small" colorClassName="accent-danger-foreground" />
        ) : (
          <SymbolView
            name={active ? "stop.fill" : "info.circle"}
            size={iconSize}
            weight={active ? "semibold" : "regular"}
            tintColorClassName={active ? "accent-danger-foreground" : "accent-icon"}
            type="monochrome"
          />
        )}
      </View>
    </Pressable>
  );
}
