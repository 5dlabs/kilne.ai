import { useGT } from "gt-react-native";
import { useRef, useState, type ReactNode } from "react";
import { KeyboardAvoidingView, Modal, Platform, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { AppActivityIndicator } from "../../../components/ui/AppActivityIndicator";
import { AppText as Text } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import { useSoftKeyboardShowing } from "../../keyboard/useSoftKeyboardShowing";
import { CombinedVoiceContent } from "./CombinedVoiceContent";
import {
  interruptMobileTalk,
  isMobileTalkActive,
  stopMobileTalk,
  type MobileTalkSnapshot,
} from "./mobileTalkSession";
import { classifyNonHumanTranscriptBlockReason } from "./superbotMobileConversation.logic";
import { SuperbotOpenGlyph } from "./SuperbotOpenGlyph";
import { superbotTalkPresentation } from "./superbotTalk.logic";
import {
  hasVoiceModeVendor,
  VoiceModeComposerVendor,
  VoiceModeVendor,
  type VoiceModeComposerProps,
} from "./voiceModeVendor";

export interface CombinedVoiceComposer extends VoiceModeComposerProps {
  readonly attachments: ReactNode;
  readonly modelLabel: string;
  readonly onModelPress: () => void;
  readonly onExpand: () => Promise<void>;
  readonly sendBlockedReason: string | null;
}

export function ComposerTalkVoiceMode({
  talk,
  composer,
  onOpenConversation,
  controlledOpen,
  onControlledCollapse,
  hideTriggerButton = false,
  unavailableError = null,
  onRetry,
}: {
  readonly talk: MobileTalkSnapshot;
  readonly composer?: CombinedVoiceComposer;
  readonly onOpenConversation?: () => void;
  readonly controlledOpen?: boolean;
  readonly onControlledCollapse?: () => void;
  readonly hideTriggerButton?: boolean;
  readonly unavailableError?: string | null;
  readonly onRetry?: (() => void) | null;
}) {
  const [expanded, setExpanded] = useState(false);
  const afterDismiss = useRef<(() => void) | null>(null);
  const [appearance, setAppearance] = useState<"orb" | "mascot">("orb");
  const [watchedKey, setWatchedKey] = useState<string | null>(null);
  const [showCards, setShowCards] = useState(false);
  const keyboardShowing = useSoftKeyboardShowing();
  const gt = useGT();
  const hasVendor = hasVoiceModeVendor();
  const isControlled = controlledOpen !== undefined;
  if (!hasVendor && !isControlled) return null;
  if (!hideTriggerButton && !composer && onOpenConversation) {
    return (
      <Button
        label={gt`Open ${{ product: "Kilne" }}`}
        size="compact"
        tone="secondary"
        onPress={onOpenConversation}
      />
    );
  }

  const visible = isControlled ? controlledOpen : expanded;
  const collapse = () => {
    if (isControlled) onControlledCollapse?.();
    else setExpanded(false);
  };
  const openSettings = (open: () => void) => {
    if (Platform.OS === "ios") afterDismiss.current = open;
    collapse();
    if (Platform.OS !== "ios") open();
  };
  const { target } = talk;
  const active = isMobileTalkActive(talk.state);
  const isConnecting =
    unavailableError === null &&
    (talk.state.phase === "connecting" || talk.state.phase === "reconnecting");
  const activeError =
    unavailableError ??
    (talk.state.phase === "error" ? (talk.state.error ?? gt`Voice conversation stopped.`) : null);
  const presentation = superbotTalkPresentation(talk.state, talk.targetTitle ?? "Kilne");
  const statusLabel = unavailableError !== null ? gt`Unavailable` : presentation.status;

  return (
    <>
      {!hideTriggerButton ? (
        <Button
          label={gt`Expand voice mode`}
          size="compact"
          tone="secondary"
          onPress={() => {
            if (composer) void composer.onExpand().then(() => setExpanded(true));
            else setExpanded(true);
          }}
        />
      ) : null}
      <Modal
        visible={visible}
        animationType="slide"
        presentationStyle="fullScreen"
        onRequestClose={collapse}
        onDismiss={() => {
          const open = afterDismiss.current;
          afterDismiss.current = null;
          open?.();
        }}
      >
        <SafeAreaView className="flex-1 bg-background px-4">
          <KeyboardAvoidingView
            className="flex-1"
            behavior={Platform.OS === "ios" ? "padding" : undefined}
          >
            <View className="flex-row items-center justify-between">
              <Button
                label={gt`Collapse`}
                accessibilityLabel={gt`Collapse voice mode`}
                size="compact"
                onPress={collapse}
              />
              {active || !isControlled ? (
                <Button
                  label={gt({ context: "verb, stops voice session" })`Stop`}
                  size="compact"
                  tone="danger"
                  onPress={() => {
                    collapse();
                    stopMobileTalk();
                  }}
                />
              ) : null}
            </View>
            <View className="flex-row items-center justify-center gap-2 py-1">
              {isConnecting ? (
                <AppActivityIndicator size="small" colorClassName="accent-icon" />
              ) : null}
              <Text accessibilityLiveRegion="polite" className="text-center text-foreground">
                {statusLabel}
              </Text>
            </View>
            {activeError !== null ? (
              <View className="my-2 items-center gap-3 rounded-2xl border border-border-subtle bg-surface-subtle px-4 py-3">
                <Text
                  accessibilityRole="alert"
                  className="text-center text-sm text-danger-foreground"
                  selectable
                >
                  {activeError}
                </Text>
                {unavailableError === null && onRetry ? (
                  <Button
                    label={gt`Try again`}
                    size="compact"
                    tone="secondary"
                    onPress={() => onRetry()}
                  />
                ) : null}
              </View>
            ) : null}
            {composer && target ? (
              <CombinedVoiceContent
                target={target}
                openSettings={openSettings}
                harnessLabel={composer.modelLabel}
                onOpenHarness={composer.onModelPress}
                watchedKey={watchedKey}
                onSelectWatchedKey={setWatchedKey}
                showCards={showCards}
                onToggleCards={() => setShowCards(!showCards)}
              />
            ) : null}
            {!keyboardShowing ? (
              <View className={composer ? "min-h-[150px] shrink-0" : "flex-1"}>
                {(() => {
                  const safeCaption =
                    talk.caption && classifyNonHumanTranscriptBlockReason(talk.caption) === null
                      ? talk.caption
                      : null;
                  return hasVendor ? (
                    <>
                      <VoiceModeVendor
                        phase={talk.state.phase}
                        caption={safeCaption}
                        onInterrupt={interruptMobileTalk}
                        appearance={appearance}
                      />
                      <Button
                        label={appearance === "orb" ? gt`Use Mascot` : gt`Use Orb`}
                        size="compact"
                        tone="text"
                        onPress={() => setAppearance(appearance === "orb" ? "mascot" : "orb")}
                      />
                    </>
                  ) : (
                    <View className="flex-1 items-center justify-center gap-4 px-6">
                      <SuperbotOpenGlyph size={56} colorClassName="accent-icon" />
                      {safeCaption ? (
                        <Text
                          accessibilityLiveRegion="polite"
                          className="text-center text-base text-foreground"
                        >
                          {safeCaption}
                        </Text>
                      ) : null}
                      {talk.state.phase === "speaking" ? (
                        <Button
                          label={gt`Interrupt`}
                          size="compact"
                          tone="secondary"
                          onPress={interruptMobileTalk}
                        />
                      ) : null}
                    </View>
                  );
                })()}
              </View>
            ) : null}
            {composer ? (
              <View className="shrink-0 pb-2">
                {composer.attachments}
                {composer.sendBlockedReason ? (
                  <Text
                    accessibilityLiveRegion="polite"
                    textRole="caption"
                    className="text-foreground-muted"
                  >
                    {composer.sendBlockedReason}
                  </Text>
                ) : null}
                <VoiceModeComposerVendor {...composer} />
              </View>
            ) : null}
          </KeyboardAvoidingView>
        </SafeAreaView>
      </Modal>
    </>
  );
}
