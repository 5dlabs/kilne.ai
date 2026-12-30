import { T, useGT } from "gt-react-native";
import { useId, useState } from "react";
import { Modal, Platform, Pressable, View } from "react-native";
import { ScreenStackHeaderRightView, FormSheet, ScreenStack } from "react-native-screens";
import { useResolveClassNames } from "uniwind";

import { AppText as Text } from "./AppText";
import { hasV5ScreensSupport } from "../../native/optionalNative";
import { nativeHeaderScrollEdgeEffects } from "../../native/StackHeader";
import { formSheetDetents } from "../../native/sheet-surface";
import { NativeHeader, NativeScreen } from "../../native/ThemedScreenStack";
import type { AppBarConfirm } from "./AppBar.types";
import { AppActivityIndicator } from "./AppActivityIndicator";
import { SheetOpenContext } from "./SheetOpenContext";

const HEADER_SCROLL_EDGE_EFFECTS = nativeHeaderScrollEdgeEffects(Platform.OS, Platform.Version);

const HEADER_PROPS = {
  backgroundColor: "rgba(0,0,0,0)",
  tintColorClassName: "accent-foreground",
  hideShadow: false,
  titleColorClassName: "accent-foreground",
  titleFontSize: 18,
  titleFontWeight: "800",
  translucent: true,
} as const;

export type { SheetProps } from "./Sheet.types";
import type { SheetProps } from "./Sheet.types";
import { useControlTheme } from "./useControlTheme";

/** Native presentation. Scrollable children use automatic insets beneath the iOS header. */
export function Sheet(props: SheetProps) {
  const gt = useGT();
  const containerStyle = useResolveClassNames("bg-sheet");
  const { colors } = useControlTheme();
  const screenId = useId();
  const [kept, setKept] = useState(true);
  const isOpen = kept && props.open !== false;
  const close = () => {
    if (props.dismissDisabled) return;
    if (props.onCloseRequest) props.onCloseRequest();
    else setKept(false);
  };

  const { confirm, pages = [] } = props;
  const confirmItems = (action: AppBarConfirm, id: string) =>
    action.loading
      ? undefined
      : [
          {
            type: "button" as const,
            icon: {
              name: action.forward ? ("arrow.right" as const) : ("checkmark" as const),
              type: "sfSymbol" as const,
            },
            variant: "prominent" as const,
            tintColor: colors["--color-prominent-action"],
            accessibilityLabel: action.label,
            identifier: `app-sheet-confirm-${id}`,
            disabled: action.disabled,
            onPress: action.onPress,
          },
        ];
  const closeItem = {
    type: "button" as const,
    icon: { name: "xmark" as const, type: "sfSymbol" as const },
    accessibilityLabel: confirm ? gt`Cancel` : gt`Close ${{ title: props.title }}`,
    identifier: `app-sheet-close-${screenId}`,
    disabled: props.dismissDisabled,
    onPress: close,
  };

  if (!hasV5ScreensSupport()) {
    return (
      <Modal
        visible={isOpen}
        animationType="slide"
        presentationStyle="pageSheet"
        onRequestClose={() => {
          if (!props.dismissDisabled) {
            setIsOpen(false);
            props.onClose();
          }
        }}
      >
        <View className="flex-1 bg-sheet">
          <View className="flex-row items-center justify-between border-b border-border px-4 py-3">
            <Text className="text-base font-bold text-foreground">{props.title}</Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt`Close ${{ title: props.title }}`}
              disabled={props.dismissDisabled}
              onPress={() => {
                if (!props.dismissDisabled) {
                  setIsOpen(false);
                  props.onClose();
                }
              }}
              className="rounded-full bg-surface-muted px-3 py-1.5"
            >
              <Text className="text-sm font-medium text-foreground">
                <T>Close</T>
              </Text>
            </Pressable>
          </View>
          <View className="flex-1">{props.children}</View>
        </View>
      </Modal>
    );
  }

  return (
    <FormSheet
      isOpen={isOpen}
      detents={props.fullHeight ? [1] : formSheetDetents(0.5, 0.9)}
      prefersGrabberVisible
      preventNativeDismiss={props.dismissDisabled || props.onCloseRequest !== undefined}
      onNativeDismissPrevented={props.dismissDisabled ? undefined : props.onCloseRequest}
      // The header holds the close button, so the Duo needs no rail inside this sheet.
      prefersHorizontalBars
      nativeContainerStyle={containerStyle}
      onDidAppear={props.onShown}
      onDismiss={props.onClose}
      onNativeDismiss={props.onClose}
    >
      {/* Flex children are not bounded by the FormSheet host, so pin to its edges. */}
      <View collapsable={false} className="absolute inset-0 bg-sheet">
        <ScreenStack style={{ flex: 1 }}>
          <NativeScreen
            activityState={2}
            enabled
            isNativeStack
            screenId={`app-sheet-${screenId}`}
            scrollEdgeEffects={HEADER_SCROLL_EDGE_EFFECTS}
            className="flex-1 bg-sheet"
          >
            <SheetOpenContext value={isOpen}>{props.children}</SheetOpenContext>
            <NativeHeader
              {...HEADER_PROPS}
              hideBackButton
              title={props.title}
              headerLeftBarButtonItems={confirm ? [closeItem] : undefined}
              headerRightBarButtonItems={confirm ? confirmItems(confirm, screenId) : [closeItem]}
            >
              <ConfirmProgress confirm={confirm} />
            </NativeHeader>
          </NativeScreen>
          {pages.map((page) => (
            <NativeScreen
              key={page.key}
              activityState={2}
              enabled
              isNativeStack
              screenId={`app-sheet-page-${screenId}-${page.key}`}
              scrollEdgeEffects={HEADER_SCROLL_EDGE_EFFECTS}
              className="absolute inset-0 bg-sheet"
              onDismissed={page.onBack}
            >
              <SheetOpenContext value={isOpen}>{page.children}</SheetOpenContext>
              <NativeHeader
                {...HEADER_PROPS}
                title={page.title}
                backButtonDisplayMode="minimal"
                headerRightBarButtonItems={
                  page.confirm ? confirmItems(page.confirm, `${screenId}-${page.key}`) : undefined
                }
              >
                <ConfirmProgress confirm={page.confirm} />
              </NativeHeader>
            </NativeScreen>
          ))}
        </ScreenStack>
      </View>
    </FormSheet>
  );
}

/** Takes the confirm button's place while its action runs. */
function ConfirmProgress({ confirm }: { readonly confirm: AppBarConfirm | undefined }) {
  if (!confirm?.loading) return null;
  return (
    <ScreenStackHeaderRightView>
      <View
        className="size-11 items-center justify-center"
        accessible
        accessibilityLabel={confirm.label}
        accessibilityState={{ busy: true }}
      >
        <AppActivityIndicator colorClassName="accent-prominent-action" />
      </View>
    </ScreenStackHeaderRightView>
  );
}
