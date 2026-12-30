import type { DateTimePicker as DateTimePickerType } from "@expo/ui/community/datetime-picker";

import { hasExpoNativeModule, isExpoGoRuntime } from "./optionalNative";

function loadOptionalDateTimePicker(): typeof DateTimePickerType | null {
  if (isExpoGoRuntime() || !hasExpoNativeModule("ExpoUI")) return null;
  try {
    const mod =
      require("@expo/ui/community/datetime-picker") as typeof import("@expo/ui/community/datetime-picker");
    return mod.DateTimePicker ?? null;
  } catch {
    return null;
  }
}

export const OptionalDateTimePicker = loadOptionalDateTimePicker();
