import { Platform, Text } from "react-native";
import { useState } from "react";
import { useGT } from "gt-react-native";
import type { AssistantCitation } from "@t3tools/contracts/assistantCitations";
import { parseAssistantCitationHref } from "@t3tools/shared/assistantCitations";
import { AssistantCitationSheet } from "../components/AssistantCitationSheet";
import { copyTextWithHaptic } from "../lib/copyTextWithHaptic";
import type { SelectableMarkdownTextProps } from "./SelectableMarkdownText.types";

import { themeColorWithAlpha } from "../lib/mobileTheme";
import { useUniwindTheme } from "../lib/useUniwindTheme";
import { hasTurboModule, isExpoGoRuntime } from "./optionalNative";

export type {
  MarkdownFileContextMenu,
  MarkdownFileContextMenuAction,
  MarkdownImageRenderer,
  MarkdownImageRequest,
  MarkdownImageSourceResolver,
  MarkdownLinkCustomization,
  NativeMarkdownTextStyle,
  SelectableMarkdownSkill,
} from "./SelectableMarkdownText.types";

type EnrichedMarkdownComponent = typeof import("./EnrichedMarkdownText").MobileEnrichedMarkdownText;

const NativeEnrichedMarkdownText: EnrichedMarkdownComponent | null = (() => {
  if (
    isExpoGoRuntime() ||
    !hasTurboModule("EnrichedMarkdownParser", { fallbackWhenUnshimmed: true })
  ) {
    return null;
  }
  try {
    const mod = require("./EnrichedMarkdownText") as typeof import("./EnrichedMarkdownText");
    return mod.MobileEnrichedMarkdownText ?? null;
  } catch {
    return null;
  }
})();

export function SelectableMarkdownText(props: SelectableMarkdownTextProps) {
  const [citation, setCitation] = useState<AssistantCitation | null>(null);
  const gt = useGT();
  const hasCitations = props.markdown.includes("t3-citation:");
  const theme = useUniwindTheme();
  const selectionColor = themeColorWithAlpha(theme["--color-focus"], 0.32);
  const selectionHandleColor = theme["--color-focus"];
  const textStyle =
    Platform.OS === "android"
      ? { selectionColor, selectionHandleColor, ...props.textStyle }
      : props.textStyle;
  if (!NativeEnrichedMarkdownText) {
    return (
      <Text
        selectable
        style={{
          color: textStyle.color,
          fontSize: textStyle.fontSize,
          lineHeight: textStyle.lineHeight,
          fontFamily: textStyle.fontFamily,
          marginTop: props.marginTop,
          marginBottom: props.marginBottom,
          writingDirection: props.writingDirection,
          textAlign: props.textAlign,
        }}
      >
        {props.markdown}
      </Text>
    );
  }

  return (
    <>
      <NativeEnrichedMarkdownText
        {...props}
        textStyle={textStyle}
        onLinkPress={
          hasCitations
            ? (href) => {
                const quote = parseAssistantCitationHref(href);
                if (quote) setCitation(quote);
                else props.onLinkPress?.(href);
              }
            : props.onLinkPress
        }
        fileContextMenu={
          hasCitations
            ? (href) =>
                parseAssistantCitationHref(href)
                  ? {
                      title: gt`Assistant quote`,
                      actions: [
                        { id: "open-quote", title: gt`Open quote` },
                        { id: "copy-quote", title: gt`Copy quote` },
                      ],
                    }
                  : props.fileContextMenu?.(href)
            : props.fileContextMenu
        }
        onFileContextMenuAction={
          hasCitations
            ? (href, actionId) => {
                const quote = parseAssistantCitationHref(href);
                if (quote) {
                  if (actionId === "open-quote") setCitation(quote);
                  else if (actionId === "copy-quote") copyTextWithHaptic(quote.text);
                } else props.onFileContextMenuAction?.(href, actionId);
              }
            : props.onFileContextMenuAction
        }
      />
      {citation ? (
        <AssistantCitationSheet citation={citation} onClose={() => setCitation(null)} />
      ) : null}
    </>
  );
}
