import type { MenuView as MenuViewType } from "@react-native-menu/menu";
import { useGT } from "gt-react-native";
import type { ReactElement } from "react";
import { Platform, View, type PressableProps, type StyleProp, type ViewStyle } from "react-native";

import { isExpoGoRuntime } from "../native/optionalNative";
import type { useMediaActions } from "../state/mediaActions";
import { SymbolView } from "./ui/AppSymbol";
import { Menu } from "./ui/Menu";

const NativeAndroidMenuView: typeof MenuViewType | null = (() => {
  if (Platform.OS !== "android" || isExpoGoRuntime()) return null;
  try {
    const mod = require("@react-native-menu/menu") as typeof import("@react-native-menu/menu");
    return mod.MenuView ?? null;
  } catch {
    return null;
  }
})();

export function MediaActionsMenu(props: {
  readonly media: ReturnType<typeof useMediaActions>;
  readonly inModal?: boolean;
  readonly openOnLongPress?: boolean;
  readonly children?: ReactElement<PressableProps> | ReactElement;
  readonly style?: StyleProp<ViewStyle>;
}) {
  const gt = useGT();
  if (props.media.actions.length === 0) return props.children ?? null;
  // Android's normal anchored menu lives in the app-root portal, behind native modals.
  const nativeAndroidMenu = props.inModal && Platform.OS === "android";
  const MediaMenu = nativeAndroidMenu && NativeAndroidMenuView ? NativeAndroidMenuView : Menu;
  return (
    <MediaMenu
      title={props.media.title}
      style={props.style}
      shouldOpenOnLongPress={props.openOnLongPress ?? props.children !== undefined}
      actions={props.media.actions.map(({ id, title, disabled }) => ({
        id,
        title,
        attributes: { disabled: disabled ?? false },
      }))}
      onPressAction={({ nativeEvent }) => {
        props.media.actions.find(({ id }) => id === nativeEvent.event)?.run();
      }}
    >
      {props.children ?? (
        <View
          accessible
          accessibilityRole="button"
          accessibilityLabel={gt`Media actions`}
          className="min-h-[44px] min-w-[44px] items-center justify-center rounded-md bg-black/60 android:min-h-[48px] android:min-w-[48px]"
        >
          <SymbolView name="ellipsis" size={20} tintColor="#ffffff" type="monochrome" />
        </View>
      )}
    </MediaMenu>
  );
}
