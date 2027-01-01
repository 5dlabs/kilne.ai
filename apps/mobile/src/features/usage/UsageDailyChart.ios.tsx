import type { ChartDataPoint } from "@expo/ui/swift-ui";
import { T } from "gt-react-native";
import { View } from "react-native";

import type { DailyTotals } from "@t3tools/shared/usageMerge";

import { AppText } from "../../components/ui/AppText";
import { expoSwiftUI } from "../../native/expoSwiftUI";
import { buildChartDays, type UsageChartMetric } from "./usageChartData";
import { useProviderColors } from "./usageProviders";

export interface UsageDailyChartProps {
  readonly days: readonly string[];
  readonly daily: readonly DailyTotals[];
  readonly metric: UsageChartMetric;
  readonly height: number;
}

export function UsageDailyChart({ days, daily, metric, height }: UsageDailyChartProps) {
  const colors = useProviderColors();
  const swiftUI = expoSwiftUI;

  if (!swiftUI) {
    return (
      <View
        style={{ height, width: "100%" }}
        className="items-center justify-center rounded-xl bg-subtle px-4"
      >
        <AppText className="text-xs text-foreground-muted">
          <T>Native usage chart requires the Kilne iOS build.</T>
        </AppText>
      </View>
    );
  }

  const data: ChartDataPoint[] = buildChartDays(days, daily, metric).flatMap((day) =>
    day.values.map((entry) => ({
      x: day.day,
      y: entry.value,
      color: colors[entry.provider],
    })),
  );

  const { Chart, Host } = swiftUI.ui;
  const { frame } = swiftUI.modifiers;

  return (
    // SwiftUI would push the fixed-height chart down by any safe area the host overlaps (the header).
    <Host ignoreSafeArea="all" style={{ height, width: "100%" }}>
      <Chart
        type="bar"
        data={data}
        animate
        showGrid={false}
        barStyle={{ cornerRadius: 2 }}
        modifiers={[frame({ height })]}
      />
    </Host>
  );
}
