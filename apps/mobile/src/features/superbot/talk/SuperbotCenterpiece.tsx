import { T, useGT } from "gt-react-native";
import { useEffect, useState } from "react";
import { Pressable, View } from "react-native";
import Animated, {
  Easing,
  ReduceMotion,
  cancelAnimation,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withSequence,
  withTiming,
} from "react-native-reanimated";
import Svg, { Circle, Defs, Ellipse, Path, RadialGradient, Rect, Stop } from "react-native-svg";

import { SymbolView } from "../../../components/ui/AppSymbol";
import { AppText as Text } from "../../../components/ui/AppText";
import { SUPERBOT_PALETTE } from "./SuperbotPalette";
import type { SuperbotTalkPhase } from "./superbotTalk.logic";

export type SuperbotAppearanceMode = "orb" | "mascot";

const GEAR_FADE_DELAY_MS = 4_000;
const GEAR_IDLE_OPACITY = 0.42;

function OrbGraphic(props: { readonly size: number; readonly phase: SuperbotTalkPhase }) {
  const { size, phase } = props;
  const isSpeaking = phase === "speaking";
  const isInactive = phase === "stopped" || phase === "error";

  return (
    <Svg
      width={size}
      height={size}
      viewBox="0 0 144 144"
      accessible={false}
      importantForAccessibility="no-hide-descendants"
    >
      <Defs>
        <RadialGradient id="orbBase" cx="44%" cy="38%" r="62%">
          <Stop offset="0%" stopColor={isInactive ? "#8A6C5C" : "#F5DFC9"} stopOpacity="0.96" />
          <Stop offset="34%" stopColor={isSpeaking ? "#E8A26D" : "#D48857"} stopOpacity="0.95" />
          <Stop offset="68%" stopColor="#934B4E" stopOpacity="0.96" />
          <Stop offset="100%" stopColor="#3B2326" stopOpacity="1" />
        </RadialGradient>
        <RadialGradient id="orbCloudUpper" cx="62%" cy="28%" r="54%">
          <Stop offset="0%" stopColor="#F8E9D8" stopOpacity={isSpeaking ? "0.72" : "0.52"} />
          <Stop offset="55%" stopColor="#D78E5D" stopOpacity="0.28" />
          <Stop offset="100%" stopColor="#6D383D" stopOpacity="0" />
        </RadialGradient>
        <RadialGradient id="orbCloudLower" cx="30%" cy="74%" r="52%">
          <Stop offset="0%" stopColor="#C46B65" stopOpacity={isSpeaking ? "0.68" : "0.48"} />
          <Stop offset="60%" stopColor="#5D2D32" stopOpacity="0.34" />
          <Stop offset="100%" stopColor="#26181A" stopOpacity="0" />
        </RadialGradient>
      </Defs>
      <Circle cx="72" cy="72" r="66" fill="url(#orbBase)" />
      <Ellipse cx="82" cy="52" rx="46" ry="34" fill="url(#orbCloudUpper)" />
      <Ellipse cx="56" cy="96" rx="48" ry="32" fill="url(#orbCloudLower)" />
      <Circle
        cx="72"
        cy="72"
        r="65.5"
        fill="none"
        stroke="rgba(243, 235, 225, 0.16)"
        strokeWidth="1"
      />
    </Svg>
  );
}

function MascotGraphic(props: { readonly size: number; readonly phase: SuperbotTalkPhase }) {
  const { size, phase } = props;
  const isSpeaking = phase === "speaking";
  const isInactive = phase === "stopped" || phase === "error";
  const eyeHeight = isSpeaking ? 13 : isInactive ? 7 : 10.5;
  const eyeY = isSpeaking ? 67 : isInactive ? 71 : 68.5;

  return (
    <Svg
      width={size}
      height={size}
      viewBox="0 0 144 144"
      accessible={false}
      importantForAccessibility="no-hide-descendants"
    >
      <Path
        d="M28 76 C28 42 50 24 76 24 C104 24 120 44 120 75 C120 100 104 114 78 114 C48 114 28 100 28 76 Z"
        fill={isInactive ? "#4D393B" : SUPERBOT_PALETTE.plumRose}
      />
      <Path
        d="M52 76 C52 58 66 47 85 47 C103 47 115 58 115 76 C115 95 103 108 84 108 C65 108 52 95 52 76 Z"
        fill={isInactive ? "#CFC5BA" : SUPERBOT_PALETTE.ivory}
      />
      <Rect x="73" y={eyeY} width="6.5" height={eyeHeight} rx="3.25" fill="#2C2220" />
      <Rect x="92" y={eyeY} width="6.5" height={eyeHeight} rx="3.25" fill="#2C2220" />
    </Svg>
  );
}

function MiniAppearanceThumb(props: { readonly mode: SuperbotAppearanceMode }) {
  return props.mode === "orb" ? (
    <OrbGraphic size={22} phase="listening" />
  ) : (
    <MascotGraphic size={22} phase="listening" />
  );
}

export interface SuperbotCenterpieceProps {
  readonly appearance: SuperbotAppearanceMode;
  readonly onChangeAppearance: (next: SuperbotAppearanceMode) => void;
  readonly phase: SuperbotTalkPhase;
  readonly onInterrupt: () => void;
  readonly compact?: boolean;
}

/**
 * Default warm copper/rose Orb and optional cosmetic/secondary Mascot.
 * The appearance gear button is an absolute overlay with zero layout footprint and stays
 * interactive and VoiceOver-accessible even after fading. Respects Reduce Motion.
 */
export function SuperbotCenterpiece(props: SuperbotCenterpieceProps) {
  const { appearance, onChangeAppearance, phase, onInterrupt, compact = false } = props;
  const gt = useGT();
  const reducedMotion = useReducedMotion();
  const [menuOpen, setMenuOpen] = useState(false);
  const [gearDimmed, setGearDimmed] = useState(false);

  const pulse = useSharedValue(1);
  const size = compact ? 104 : 136;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- drives Reanimated breathing pulse from live Talk phase while honoring Reduce Motion
  useEffect(() => {
    cancelAnimation(pulse);
    if (reducedMotion || phase === "stopped" || phase === "error") {
      pulse.set(withTiming(1, { duration: 160, reduceMotion: ReduceMotion.System }));
      return;
    }
    const targetScale = phase === "speaking" ? 1.055 : phase === "connecting" ? 1.025 : 1.028;
    const duration = phase === "speaking" ? 680 : 1450;
    pulse.set(
      withRepeat(
        withSequence(
          withTiming(targetScale, {
            duration,
            easing: Easing.inOut(Easing.cubic),
            reduceMotion: ReduceMotion.System,
          }),
          withTiming(0.985, {
            duration,
            easing: Easing.inOut(Easing.cubic),
            reduceMotion: ReduceMotion.System,
          }),
        ),
        -1,
        false,
      ),
    );
    return () => cancelAnimation(pulse);
  }, [phase, pulse, reducedMotion]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- softly fades the appearance overlay after idle while keeping it accessible and interactive
  useEffect(() => {
    if (menuOpen || reducedMotion) {
      return;
    }
    const timer = setTimeout(() => setGearDimmed(true), GEAR_FADE_DELAY_MS);
    return () => clearTimeout(timer);
  }, [menuOpen, reducedMotion]);

  const effectiveGearDimmed = gearDimmed && !menuOpen && !reducedMotion;

  const animatedGraphicStyle = useAnimatedStyle(() => ({
    transform: [{ scale: pulse.value }],
  }));

  const canInterrupt = phase === "speaking";

  return (
    <View className="relative items-center justify-center py-2">
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={
          canInterrupt
            ? gt`${{ product: "Kilne" }} ${{ appearance }}. Speaking. Tap to interrupt`
            : gt`${{ product: "Kilne" }} ${{ appearance }}`
        }
        accessibilityHint={
          canInterrupt ? gt`Stops ${{ product: "Kilne" }}'s current spoken reply` : undefined
        }
        onPress={() => {
          if (menuOpen) {
            setMenuOpen(false);
            return;
          }
          if (canInterrupt) onInterrupt();
        }}
        className="items-center justify-center active:opacity-90"
        style={{ width: size + 8, height: size + 8 }}
      >
        <Animated.View style={animatedGraphicStyle}>
          {appearance === "orb" ? (
            <OrbGraphic size={size} phase={phase} />
          ) : (
            <MascotGraphic size={size} phase={phase} />
          )}
        </Animated.View>
      </Pressable>

      {/* Absolute zero-footprint overlay: never reserves vertical or horizontal layout space. */}
      <View
        pointerEvents="box-none"
        style={{
          position: "absolute",
          top: 2,
          right: 16,
          zIndex: 20,
          alignItems: "flex-end",
        }}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt`${{ product: "Kilne" }} appearance`}
          accessibilityHint={gt`Switch between Orb and Mascot appearance`}
          accessibilityState={{ expanded: menuOpen }}
          onPress={() => {
            setGearDimmed(false);
            setMenuOpen((current) => !current);
          }}
          className="size-[44px] items-center justify-center rounded-full active:opacity-80"
          style={{
            backgroundColor: SUPERBOT_PALETTE.surfaceElevated,
            borderWidth: 1,
            borderColor: SUPERBOT_PALETTE.border,
            opacity: effectiveGearDimmed ? GEAR_IDLE_OPACITY : 1,
          }}
        >
          <SymbolView
            name="gearshape"
            size={18}
            tintColor={SUPERBOT_PALETTE.ivory}
            type="monochrome"
          />
        </Pressable>

        {menuOpen ? (
          <View
            accessibilityLabel={gt`Appearance options`}
            style={{
              marginTop: 8,
              minWidth: 168,
              borderRadius: 16,
              borderWidth: 1,
              borderColor: SUPERBOT_PALETTE.border,
              backgroundColor: SUPERBOT_PALETTE.surfaceElevated,
              padding: 8,
              shadowColor: "#000000",
              shadowOffset: { width: 0, height: 10 },
              shadowOpacity: 0.42,
              shadowRadius: 20,
            }}
          >
            <Text
              textRole="caption"
              style={{
                color: SUPERBOT_PALETTE.sand,
                paddingHorizontal: 8,
                paddingTop: 4,
                paddingBottom: 6,
              }}
              className="font-t3-medium"
            >
              <T>Appearance</T>
            </Text>
            {(
              [
                { id: "orb", label: gt`Orb` },
                { id: "mascot", label: gt`Mascot` },
              ] as const
            ).map((option) => {
              const selected = appearance === option.id;
              return (
                <Pressable
                  key={option.id}
                  accessibilityRole="radio"
                  accessibilityLabel={gt`Use ${{ label: option.label }} appearance`}
                  accessibilityState={{ checked: selected }}
                  onPress={() => {
                    onChangeAppearance(option.id);
                    setMenuOpen(false);
                  }}
                  style={{
                    minHeight: 44,
                    borderRadius: 12,
                    paddingHorizontal: 10,
                    backgroundColor: selected ? SUPERBOT_PALETTE.copperTint : "transparent",
                  }}
                  className="flex-row items-center justify-between gap-2.5 active:opacity-80"
                >
                  <View className="flex-row items-center gap-2.5">
                    <MiniAppearanceThumb mode={option.id} />
                    <Text
                      textRole="footnote"
                      style={{
                        color: selected ? SUPERBOT_PALETTE.ember : SUPERBOT_PALETTE.ivory,
                      }}
                      className="font-t3-medium"
                    >
                      {option.label}
                    </Text>
                  </View>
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
          </View>
        ) : null}
      </View>
    </View>
  );
}
