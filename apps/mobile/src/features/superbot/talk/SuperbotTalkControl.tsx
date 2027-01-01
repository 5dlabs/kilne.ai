import { useGT } from "gt-react-native";
import { useEffect, useRef } from "react";
import { View } from "react-native";

import { AppText as Text } from "../../../components/ui/AppText";
import { IconButton } from "../../../components/ui/IconButton";
import { ListSection } from "../../../components/ui/ListSection";
import {
  getMobileTalkSnapshot,
  isMobileTalkActive,
  setMobileTalkModelSelection,
  startMobileTalk,
  stopMobileTalk,
  useMobileTalk,
} from "./mobileTalkSession";
import { superbotTalkPresentation, SUPERBOT_TALK_STOPPED } from "./superbotTalk.logic";
import type { SuperbotTalkPorts, SuperbotTalkTarget } from "./superbotTalkConversation";

export function SuperbotTalkControl(props: {
  readonly target: SuperbotTalkTarget;
  readonly targetTitle: string;
  /** Why Talk can't start, or null. A running session can always be stopped. */
  readonly block: string | null;
  readonly footer?: string | undefined;
  /** Null until the environment connection is prepared; Talk can't start without it. */
  readonly createPorts: (() => SuperbotTalkPorts) | null;
}) {
  const gt = useGT();
  const talk = useMobileTalk();
  const stopOwnedSession = useRef<(() => void) | null>(null);
  const { environmentId, threadId, modelSelection } = props.target;
  const ownsTarget =
    talk.target?.environmentId === environmentId && talk.target.threadId === threadId;
  const active = isMobileTalkActive(talk.state);
  const state = active || ownsTarget ? talk.state : SUPERBOT_TALK_STOPPED;
  const title = (active ? talk.targetTitle : null) ?? props.targetTitle;
  const presentation = superbotTalkPresentation(state, title);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- releases the Talk session when its thread-keyed control unmounts
  useEffect(
    () => () => {
      stopOwnedSession.current?.();
      stopOwnedSession.current = null;
    },
    [],
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tells the live voice session which model the chat now uses
  useEffect(() => {
    setMobileTalkModelSelection({ environmentId, threadId }, modelSelection);
  }, [environmentId, modelSelection, threadId]);

  function toggle() {
    if (isMobileTalkActive(getMobileTalkSnapshot().state)) {
      stopMobileTalk();
      stopOwnedSession.current = null;
      return;
    }
    if (props.block !== null || props.createPorts === null) return;
    stopOwnedSession.current = startMobileTalk({
      target: props.target,
      targetTitle: props.targetTitle,
      ports: props.createPorts(),
    });
  }

  return (
    <ListSection
      title={gt`Talk`}
      footer={
        props.block ??
        props.footer ??
        gt`Two-way voice with ${{ product: "Kilne" }}'s dedicated conversation over hosted LiveKit.`
      }
    >
      <View className="flex-row items-center justify-between gap-3 px-4 py-3">
        <View className="flex-1 gap-0.5">
          <Text textRole="body" className="font-t3-medium text-foreground">
            {title}
          </Text>
          <Text
            accessibilityLiveRegion="polite"
            textRole="footnote"
            className={state.phase === "error" ? "text-danger-foreground" : "text-foreground-muted"}
          >
            {presentation.status}
          </Text>
        </View>
        <IconButton
          icon={active ? "stop.fill" : "waveform"}
          variant={active ? "danger" : "primary"}
          accessibilityLabel={presentation.accessibilityLabel}
          disabled={!active && (props.block !== null || props.createPorts === null)}
          onPress={toggle}
        />
      </View>
    </ListSection>
  );
}
