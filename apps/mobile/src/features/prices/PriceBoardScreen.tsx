import { router } from "expo-router";
import { useState } from "react";
import { Pressable, View } from "react-native";

import { boardPath, type BoardRow } from "@/api/prices";
import { Badge, Chip } from "@/components/Chip";
import { Header } from "@/components/Header";
import { Icon } from "@/components/Icon";
import { Screen } from "@/components/Screen";
import { EmptyState, ErrorState, SkeletonList } from "@/components/States";
import { Text } from "@/components/Text";
import { useApi } from "@/hooks/useApi";
import { useSession } from "@/session/SessionProvider";
import { money } from "@/lib/format";
import { t } from "@/lib/strings";
import { colors, radius, space } from "@/theme/tokens";

interface District { id: string; name: string }

/** What crops cost in the markets: the latest low and high per crop, market and unit. Tap a row for the history and alerts. */
export default function PriceBoardScreen() {
  const { isGuest } = useSession();
  const [districtId, setDistrictId] = useState<string | null>(null);
  const districts = useApi<{ items: District[] }>("/catalog/districts");
  const board = useApi<{ items: BoardRow[] }>(boardPath(null));
  const all = board.data?.items ?? [];
  const withPrices = new Set(all.map((r) => r.districtId));
  const chips = (districts.data?.items ?? []).filter((d) => withPrices.has(d.id));
  const rows = districtId ? all.filter((r) => r.districtId === districtId) : all;

  return (
    <Screen onRefresh={board.reload}>
      <Header title={t.prices.title} right={<Pressable accessibilityRole="button" accessibilityLabel={t.prices.myAlerts} onPress={() => router.push((isGuest ? "/login" : "/prices/alerts") as never)} hitSlop={8}><Text variant="body" style={{ fontWeight: "600", color: colors.primary }}>{t.prices.myAlerts}</Text></Pressable>} />
      <Text variant="muted">{t.prices.intro}</Text>
      {districts.data ? (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space.sm }}>
          <Chip label={t.prices.allDistricts} selected={!districtId} onPress={() => setDistrictId(null)} />
          {chips.map((d) => <Chip key={d.id} label={d.name} selected={districtId === d.id} onPress={() => setDistrictId(d.id)} />)}
        </View>
      ) : null}
      {board.loading ? <SkeletonList count={3} /> : board.error && !board.data ? <ErrorState error={board.error} onRetry={board.reload} /> : rows.length === 0 ? (
        <EmptyState icon="trend-up" title={t.prices.none} text={t.prices.noneText} />
      ) : rows.map((r) => (
        <Pressable key={`${r.cropId}${r.marketId}${r.unitId}`} accessibilityRole="button" accessibilityLabel={`${r.cropName}, ${r.marketName}, ${money(r.lowMinor)} to ${money(r.highMinor)} per ${r.unitName}, typical ${money(r.typicalMinor)}, ${r.observedOn}${r.stale ? ", old price" : ""}`}
          onPress={() => router.push(`/prices/${r.cropId}?unitId=${r.unitId}&marketId=${r.marketId}` as never)}
          style={{ gap: space.xs, padding: space.md, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface }}>
          <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: space.sm }}>
            <Text variant="title" style={{ flex: 1 }}>{r.cropName}</Text>
            {r.stale ? <Badge label={t.prices.old} tone="warn" /> : null}
          </View>
          <Text variant="price" style={{ color: colors.primary }}>{money(r.typicalMinor)} <Text variant="muted">per {r.unitName.toLowerCase()}</Text></Text>
          <Text variant="muted">Typical price · Range {money(r.lowMinor)} – {money(r.highMinor)}</Text>
          <View style={{ flexDirection: "row", justifyContent: "space-between", gap: space.sm }}>
            <Text variant="muted" style={{ flex: 1 }}>{r.marketName}, {r.district} · {r.observedOn}</Text>
            {r.changePct !== null && r.changePct !== 0 ? (
              <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}><Icon name={r.changePct > 0 ? "trend-up" : "trend-down"} size="sm" color={r.changePct > 0 ? colors.danger : colors.success} strong /><Text variant="small" style={{ color: r.changePct > 0 ? colors.danger : colors.success }}>{r.changePct > 0 ? "+" : ""}{r.changePct}%</Text></View>
            ) : null}
          </View>
        </Pressable>
      ))}
    </Screen>
  );
}
