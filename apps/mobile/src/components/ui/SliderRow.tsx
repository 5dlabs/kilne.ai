import * as Haptics from "expo-haptics";
import { useGT } from "gt-react-native";
import { useRef } from "react";
import { Pressable, View } from "react-native";

import { expoSwiftUI } from "../../native/expoSwiftUI";
import { AppText } from "./AppText";
import { SymbolView } from "./AppSymbol";
import { NativeThemeHost } from "./NativeThemeHost";
import type { SliderRowProps } from "./SliderRow.types";
import { useControlTheme } from "./useControlTheme";

export type { SliderRowProps } from "./SliderRow.types";

export function SliderRow(props: SliderRowProps) {
  const gt = useGT();
  const { colors } = useControlTheme();
  const swiftUI = expoSwiftUI;
  // The value of the drag in progress; null until the drag moves.
  const draft = useRef<number | null>(null);
  const editing = useRef(false);
  const commit = (value: number) => {
    if (props.disabled) return;
    const next = Math.min(
      props.max,
      Math.max(props.min, props.min + Math.round((value - props.min) / props.step) * props.step),
    );
    if (next === props.value) return;
    void Haptics.selectionAsync().catch(() => undefined);
    props.onChange(next);
  };
  return (
    <View className={props.disabled ? "gap-1 p-4 opacity-[0.45]" : "gap-1 p-4"}>
      <View className="flex-row items-center gap-4">
        <SymbolView name={props.icon} size={22} tintColorClassName="accent-icon" />
        <AppText className="flex-1 text-lg text-foreground">{props.label}</AppText>
        <AppText className="text-base font-t3-medium text-foreground-muted">
          {props.valueLabel}
        </AppText>
      </View>
      <View className="flex-row items-center gap-3">
        {props.minimumIcon ? (
          <SymbolView name={props.minimumIcon} size={15} tintColorClassName="accent-icon-muted" />
        ) : null}
        {swiftUI ? (
          <NativeThemeHost style={{ flex: 1, height: 44 }}>
            <swiftUI.ui.Slider
              min={props.min}
              max={props.max}
              step={props.step}
              value={props.value}
              modifiers={[
                swiftUI.modifiers.tint(colors["--color-primary"]),
                swiftUI.modifiers.disabled(Boolean(props.disabled)),
                swiftUI.modifiers.accessibilityLabel(props.label),
                swiftUI.modifiers.accessibilityValue(props.valueLabel),
              ]}
              onValueChange={(value) => {
                // Accessibility adjustments do not begin a touch editing session.
                if (editing.current) draft.current = value;
                else commit(value);
              }}
              onEditingChanged={(isEditing) => {
                editing.current = isEditing;
                const value = draft.current;
                draft.current = null;
                if (!isEditing && value !== null) commit(value);
              }}
            />
          </NativeThemeHost>
        ) : (
          <View className="flex-1 flex-row items-center justify-end gap-2 py-1">
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt`Decrease ${{ label: props.label }}`}
              disabled={props.disabled || props.value <= props.min}
              onPress={() => commit(props.value - props.step)}
              className="rounded-lg bg-subtle px-3 py-1.5"
            >
              <AppText className="text-base font-t3-medium text-foreground">−</AppText>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt`Increase ${{ label: props.label }}`}
              disabled={props.disabled || props.value >= props.max}
              onPress={() => commit(props.value + props.step)}
              className="rounded-lg bg-subtle px-3 py-1.5"
            >
              <AppText className="text-base font-t3-medium text-foreground">+</AppText>
            </Pressable>
          </View>
        )}
        {props.maximumIcon ? (
          <SymbolView name={props.maximumIcon} size={22} tintColorClassName="accent-icon-muted" />
        ) : null}
      </View>
    </View>
  );
}
