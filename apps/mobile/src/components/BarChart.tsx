import { View } from "react-native";

import { colors, family, space } from "@/theme/tokens";
import { Text } from "./Text";

/**
 * A simple bar chart drawn with plain views (no chart library, so it adds nothing to the download and works on every phone).
 * The newest bar is the strong green one. A text summary is read out to screen readers instead of every bar.
 */
export function BarChart({ data, height = 120, summary }: { data: { label: string; value: number }[]; height?: number; summary: string }) {
  const max = Math.max(...data.map((d) => d.value), 1);
  const every = data.length > 12 ? 5 : 1;
  return (
    <View accessible accessibilityLabel={summary} style={{ gap: space.sm }}>
      <View style={{ height, flexDirection: "row", alignItems: "flex-end", gap: data.length > 12 ? 3 : 8 }}>
        {data.map((d, i) => {
          const last = i === data.length - 1;
          const h = d.value > 0 ? Math.max(8, Math.round((d.value / max) * height)) : 4;
          return <View key={i} style={{ flex: 1, height: h, borderRadius: 6, backgroundColor: last ? colors.primary : d.value > 0 ? "#B9D6C4" : colors.border }} />;
        })}
      </View>
      <View style={{ flexDirection: "row", gap: data.length > 12 ? 3 : 8 }}>
        {data.map((d, i) => (
          <View key={i} style={{ flex: 1, alignItems: "center" }}>
            {i % every === 0 || i === data.length - 1 ? <Text style={{ fontFamily: family.medium, fontSize: 11, lineHeight: 14, color: colors.muted }} numberOfLines={1}>{d.label}</Text> : null}
          </View>
        ))}
      </View>
    </View>
  );
}
