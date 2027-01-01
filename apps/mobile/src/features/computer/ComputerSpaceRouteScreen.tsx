import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { EnvironmentId } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useEffect, useRef, useState } from "react";
import { Pressable, StatusBar, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { useHardwareBack } from "../../lib/backHandler";
import { uuidv4 } from "../../lib/uuid";
import { useComputerSpaceAccess } from "../../state/computerSpace";
import {
  isMobileTalkActive,
  openMobileTalkView,
  setMobileTalkMicMuted,
  useMobileTalk,
} from "../superbot/talk/mobileTalkSession";
import { SUPERBOT_PALETTE } from "../superbot/talk/SuperbotPalette";
import type { ComputerSpaceViewerPhase } from "./computer-space-document";
import {
  ComputerSpaceWebView,
  type ComputerSpaceMetadataState,
  type ComputerSpaceWebViewRef,
} from "./ComputerSpaceWebView";

type ComputerOrientationPreference = "all" | "landscape";

type ComputerSpaceRouteScreenProps = StaticScreenProps<{
  readonly environmentId: string;
  readonly returnToSuperbot?: boolean;
}>;

export function ComputerSpaceRouteScreen({ route }: ComputerSpaceRouteScreenProps) {
  const navigation = useNavigation();
  const { environmentId: rawEnvironmentId, returnToSuperbot = false } = route.params;
  const isBlankLink = rawEnvironmentId.trim().length === 0;

  const onClose = () => {
    navigation.goBack();
    if (returnToSuperbot && !isBlankLink) {
      openMobileTalkView({ environmentId: EnvironmentId.make(rawEnvironmentId) });
    }
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- pops a malformed deep-linked route with an empty environmentId
  useEffect(() => {
    if (isBlankLink) navigation.goBack();
  }, [isBlankLink, navigation]);

  if (isBlankLink) return null;

  return (
    <ComputerSpaceScreen
      environmentId={EnvironmentId.make(rawEnvironmentId)}
      returnToSuperbot={returnToSuperbot}
      onClose={onClose}
    />
  );
}

function ComputerSpaceScreen({
  environmentId,
  returnToSuperbot,
  onClose,
}: {
  readonly environmentId: EnvironmentId;
  readonly returnToSuperbot: boolean;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const isLandscape = width > height;
  const [viewerId] = useState(() => uuidv4());
  const { access, error, refresh } = useComputerSpaceAccess(environmentId, viewerId);
  const webViewRef = useRef<ComputerSpaceWebViewRef>(null);
  const [controlsVisible, setControlsVisible] = useState(true);
  const [phase, setPhase] = useState<ComputerSpaceViewerPhase>("connecting");
  const [metadata, setMetadata] = useState<ComputerSpaceMetadataState>({});
  const [orientationPreference, setOrientationPreference] =
    useState<ComputerOrientationPreference>("all");
  const talk = useMobileTalk();
  const talkActive = isMobileTalkActive(talk.state);

  const toggleOrientationPreference = () => {
    const next: ComputerOrientationPreference =
      orientationPreference === "all" ? "landscape" : "all";
    setOrientationPreference(next);
    navigation.setOptions({ orientation: next });
  };

  useHardwareBack(!controlsVisible, () => {
    setControlsVisible(true);
    return true;
  });

  const statusColor =
    phase === "live"
      ? "#34D399"
      : phase === "connecting" || phase === "reconnecting"
        ? SUPERBOT_PALETTE.copper
        : SUPERBOT_PALETTE.coralRose;

  const spaceTitle = metadata.label ?? "Computer";
  const resolutionText =
    metadata.width !== undefined && metadata.height !== undefined
      ? `${metadata.width}×${metadata.height}`
      : null;

  return (
    <View className="flex-1 bg-black">
      <StatusBar hidden animated />

      {access ? (
        <ComputerSpaceWebView
          ref={webViewRef}
          access={access}
          background="#000000"
          maxFps={30}
          onUnauthorized={async () => {
            refresh();
          }}
          onPhaseChange={setPhase}
          onMetadataChange={(next) => setMetadata((prev) => ({ ...prev, ...next }))}
        />
      ) : (
        <View className="flex-1 items-center justify-center gap-4 px-6">
          {error === null ? <AppActivityIndicator colorClassName="accent-icon" /> : null}
          <Text className="text-center text-sm text-foreground-muted">
            {error === null
              ? gt`Connecting to Computer Space…`
              : gt`Could not authorize Computer Space on this environment.`}
          </Text>
          {error !== null ? (
            <Button label={gt`Retry`} size="compact" tone="secondary" onPress={refresh} />
          ) : null}
        </View>
      )}

      {controlsVisible ? (
        <View
          pointerEvents="box-none"
          style={{
            position: "absolute",
            top: Math.max(insets.top, 8) + 4,
            left: Math.max(insets.left, 12),
            right: Math.max(insets.right, 12),
          }}
          className="flex-row items-center justify-between gap-2"
        >
          <View
            className="min-w-0 shrink flex-row items-center gap-2 rounded-full border px-3 py-1.5"
            style={{
              backgroundColor: "rgba(18, 18, 20, 0.84)",
              borderColor: "rgba(255, 255, 255, 0.14)",
            }}
          >
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={returnToSuperbot ? gt`Back to Superbot` : gt`Close computer`}
              onPress={onClose}
              hitSlop={8}
              className="size-7 items-center justify-center rounded-full active:opacity-70"
            >
              <SymbolView name="xmark" size={14} tintColor="#FFFFFF" type="monochrome" />
            </Pressable>
            <View className="size-2 rounded-full" style={{ backgroundColor: statusColor }} />
            <Text
              textRole="caption"
              numberOfLines={1}
              style={{ color: "#FFFFFF" }}
              className="shrink font-t3-medium"
            >
              {spaceTitle}
              {resolutionText && isLandscape ? ` · ${resolutionText}` : ""}
            </Text>
          </View>

          <View
            className="flex-row items-center gap-1.5 rounded-full border px-2 py-1"
            style={{
              backgroundColor: "rgba(18, 18, 20, 0.84)",
              borderColor: "rgba(255, 255, 255, 0.14)",
            }}
          >
            {talkActive ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={
                  talk.micMuted ? gt`Unmute Superbot microphone` : gt`Mute Superbot microphone`
                }
                onPress={() => setMobileTalkMicMuted(!talk.micMuted)}
                className="min-h-[32px] flex-row items-center gap-1 rounded-full px-2.5 py-1 active:opacity-75"
                style={{
                  backgroundColor: talk.micMuted
                    ? "rgba(217, 78, 74, 0.25)"
                    : "rgba(255, 255, 255, 0.08)",
                }}
              >
                <SymbolView
                  name="mic"
                  size={13}
                  tintColor={talk.micMuted ? SUPERBOT_PALETTE.coralRose : "#FFFFFF"}
                  type="monochrome"
                />
                <Text
                  textRole="caption"
                  style={{ color: talk.micMuted ? SUPERBOT_PALETTE.coralRose : "#FFFFFF" }}
                  className="font-t3-medium"
                >
                  {talk.micMuted ? gt`Muted` : gt`Live`}
                </Text>
              </Pressable>
            ) : null}

            <Pressable
              accessibilityRole="button"
              accessibilityLabel={
                orientationPreference === "landscape"
                  ? gt`Allow automatic rotation`
                  : gt`Lock landscape orientation`
              }
              onPress={toggleOrientationPreference}
              className="min-h-[32px] flex-row items-center gap-1 rounded-full px-2.5 py-1 active:opacity-75"
              style={{
                backgroundColor:
                  orientationPreference === "landscape"
                    ? "rgba(255, 255, 255, 0.18)"
                    : "rgba(255, 255, 255, 0.08)",
              }}
            >
              <Text textRole="caption" style={{ color: "#FFFFFF" }} className="font-t3-medium">
                {orientationPreference === "landscape"
                  ? gt`Landscape`
                  : isLandscape
                    ? gt`Wide`
                    : gt`Auto`}
              </Text>
            </Pressable>

            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt`Show keyboard`}
              onPress={() => webViewRef.current?.focusKeyboard()}
              hitSlop={6}
              className="size-8 items-center justify-center rounded-full active:opacity-70"
            >
              <SymbolView name="keyboard" size={15} tintColor="#FFFFFF" type="monochrome" />
            </Pressable>

            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt`Refresh frame`}
              onPress={() => webViewRef.current?.requestKeyframe()}
              hitSlop={6}
              className="size-8 items-center justify-center rounded-full active:opacity-70"
            >
              <SymbolView name="arrow.clockwise" size={14} tintColor="#FFFFFF" type="monochrome" />
            </Pressable>

            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt`Hide controls`}
              onPress={() => setControlsVisible(false)}
              hitSlop={6}
              className="size-8 items-center justify-center rounded-full active:opacity-70"
            >
              <SymbolView name="eye.slash" size={14} tintColor="#FFFFFF" type="monochrome" />
            </Pressable>
          </View>
        </View>
      ) : (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt`Show computer controls`}
          onPress={() => setControlsVisible(true)}
          style={{
            position: "absolute",
            top: Math.max(insets.top, 8) + 4,
            right: Math.max(insets.right, 12),
            backgroundColor: "rgba(18, 18, 20, 0.65)",
            borderColor: "rgba(255, 255, 255, 0.14)",
          }}
          className="size-9 items-center justify-center rounded-full border active:opacity-75"
        >
          <SymbolView name="eye" size={15} tintColor="#FFFFFF" type="monochrome" />
        </Pressable>
      )}
    </View>
  );
}
