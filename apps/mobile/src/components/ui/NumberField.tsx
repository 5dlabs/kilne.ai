import { useGT } from "gt-react-native";
import { useState } from "react";
import { Pressable, View } from "react-native";

import { expoSwiftUI } from "../../native/expoSwiftUI";
import { AppText } from "./AppText";
import { NativeThemeHost } from "./NativeThemeHost";
import { useControlTheme } from "./useControlTheme";
import type { NumberFieldProps } from "./NumberField.types";

export function NumberField(props: NumberFieldProps) {
  const gt = useGT();
  const { colors, fontSize } = useControlTheme();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(props.value);
  const swiftUI = expoSwiftUI;
  if (!swiftUI) {
    return (
      <View className="flex-row items-center gap-2">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt`Decrease ${{ label: props.label }}`}
          disabled={props.disabled || props.value <= props.min}
          onPress={() => props.onValueChange(Math.max(props.min, props.value - 1))}
          className="rounded-lg bg-subtle px-2.5 py-1.5"
        >
          <AppText className="text-sm font-t3-medium text-foreground">−</AppText>
        </Pressable>
        <AppText className="min-w-[28px] text-center text-sm font-t3-medium text-foreground">
          {String(props.value)}
        </AppText>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt`Increase ${{ label: props.label }}`}
          disabled={props.disabled || props.value >= props.max}
          onPress={() => props.onValueChange(Math.min(props.max, props.value + 1))}
          className="rounded-lg bg-subtle px-2.5 py-1.5"
        >
          <AppText className="text-sm font-t3-medium text-foreground">+</AppText>
        </Pressable>
      </View>
    );
  }
  const { Button, HStack, Picker, Popover, Spacer, Text, VStack } = swiftUI.ui;
  const {
    accessibilityLabel,
    buttonBorderShape,
    buttonStyle,
    disabled,
    font,
    foregroundStyle,
    frame,
    labelStyle,
    padding,
    pickerStyle,
    presentationBackground,
    tag,
    tint,
  } = swiftUI.modifiers;
  const values = Array.from({ length: props.max - props.min + 1 }, (_, index) => props.min + index);
  if (!values.includes(draft)) values.push(draft);
  values.sort((a, b) => a - b);
  return (
    <NativeThemeHost matchContents>
      <Popover isPresented={open} onIsPresentedChange={setOpen}>
        <Popover.Trigger>
          <Button
            onPress={() => {
              if (props.disabled) return;
              setDraft(props.value);
              setOpen(true);
            }}
            modifiers={[
              buttonStyle("bordered"),
              disabled(props.disabled),
              accessibilityLabel(
                `${props.label}: ${props.formatValue?.(props.value) ?? props.value}`,
              ),
              frame({ minWidth: 64, minHeight: 44 }),
              foregroundStyle(colors["--color-primary-text"]),
              font({ size: fontSize }),
            ]}
          >
            <Text>{String(props.value)}</Text>
          </Button>
        </Popover.Trigger>
        <Popover.Content>
          <VStack
            modifiers={[
              padding({ all: 12 }),
              frame({ width: 240 }),
              presentationBackground(colors["--color-sheet-solid"]),
            ]}
          >
            <Picker
              label={props.label}
              selection={draft}
              onSelectionChange={setDraft}
              modifiers={[pickerStyle("wheel"), frame({ height: 180 })]}
            >
              {values.map((value) => (
                <Text
                  key={value}
                  modifiers={[tag(value), foregroundStyle(colors["--color-foreground"])]}
                >
                  {props.formatValue?.(value) ?? String(value)}
                </Text>
              ))}
            </Picker>
            <HStack>
              <Button
                label={gt`Cancel`}
                systemImage="xmark"
                onPress={() => setOpen(false)}
                modifiers={[
                  labelStyle("iconOnly"),
                  buttonStyle("bordered"),
                  buttonBorderShape("circle"),
                  tint(colors["--color-foreground"]),
                ]}
              />
              <Spacer />
              <Button
                label={gt`Done`}
                systemImage="checkmark"
                onPress={() => {
                  setOpen(false);
                  if (!props.disabled && draft !== props.value) props.onValueChange(draft);
                }}
                modifiers={[
                  labelStyle("iconOnly"),
                  buttonStyle("borderedProminent"),
                  buttonBorderShape("circle"),
                  tint(colors["--color-prominent-action"]),
                  foregroundStyle(colors["--color-prominent-action-foreground"]),
                ]}
              />
            </HStack>
          </VStack>
        </Popover.Content>
      </Popover>
    </NativeThemeHost>
  );
}

export type { NumberFieldProps } from "./NumberField.types";
