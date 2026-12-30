import type { ModelSelection, ServerProvider } from "@t3tools/contracts";
import { T, useGT } from "gt-react-native";
import { useMemo, useState } from "react";
import { Pressable, View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { ListChoiceRow } from "../../components/ui/ListChoiceRow";
import {
  deriveSuperbotHarnessModelOptions,
  formatSuperbotModelLabel,
  isSameSuperbotModelSelection,
} from "./superbotSession.logic";

export interface SuperbotModelSelectorProps {
  readonly selection: ModelSelection;
  readonly providers: ReadonlyArray<ServerProvider> | null | undefined;
  readonly disabled?: boolean;
  readonly onSelect: (selection: ModelSelection) => void;
}

/**
 * Compact selector for Superbot's independent T3 execution harness and model.
 * Updates only Superbot's dedicated thread selection (never speech provider or watched task model).
 */
export function SuperbotModelSelector(props: SuperbotModelSelectorProps) {
  const gt = useGT();
  const { selection, providers, disabled = false, onSelect } = props;
  const [expanded, setExpanded] = useState(false);

  const options = useMemo(() => deriveSuperbotHarnessModelOptions(providers), [providers]);
  const activeLabel = useMemo(
    () => formatSuperbotModelLabel(selection, providers),
    [selection, providers],
  );
  const canOpen = !disabled && options.length > 0;

  return (
    <View className="border-b border-border-subtle">
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={gt`Kilne model: ${{ label: activeLabel }}`}
        accessibilityHint={
          canOpen
            ? gt`Choose Kilne's execution harness and model independently of watched tasks.`
            : undefined
        }
        accessibilityState={{ expanded: canOpen && expanded, disabled: !canOpen }}
        disabled={!canOpen}
        onPress={() => setExpanded((current) => !current)}
        className="flex-row items-center justify-between gap-2 px-4 py-2.5"
      >
        <View className="flex-1 flex-row items-center gap-2">
          <SymbolView
            name="slider.horizontal.3"
            size={15}
            tintColorClassName="accent-foreground-muted"
          />
          <Text textRole="caption" className="text-foreground-muted">
            <T>Model</T>
          </Text>
          <Text
            textRole="caption"
            numberOfLines={1}
            className="flex-1 font-t3-medium text-foreground"
          >
            {activeLabel}
          </Text>
        </View>
        {canOpen ? (
          <SymbolView
            name={expanded ? "chevron.up" : "chevron.down"}
            size={13}
            tintColorClassName="accent-foreground-muted"
          />
        ) : null}
      </Pressable>

      {canOpen && expanded ? (
        <View
          accessibilityLabel={gt`Kilne harness and model options`}
          className="border-t border-border-subtle bg-surface-subtle"
        >
          {options.map((option, index) => (
            <ListChoiceRow
              key={option.key}
              label={`${option.providerLabel} · ${option.modelLabel}`}
              selected={isSameSuperbotModelSelection(option.selection, selection)}
              separated={index > 0}
              onPress={() => {
                onSelect(option.selection);
                setExpanded(false);
              }}
            />
          ))}
        </View>
      ) : null}
    </View>
  );
}
