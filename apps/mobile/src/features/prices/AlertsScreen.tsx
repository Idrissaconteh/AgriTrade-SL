import { useState } from "react";
import { View } from "react-native";

import { deleteAlert, type PriceAlert } from "@/api/prices";
import { Button } from "@/components/Button";
import { Header } from "@/components/Header";
import { Screen } from "@/components/Screen";
import { Banner, EmptyState, ErrorState, SkeletonList, errorMessage } from "@/components/States";
import { Text } from "@/components/Text";
import { useApi } from "@/hooks/useApi";
import { money } from "@/lib/format";
import { t } from "@/lib/strings";
import { colors, radius, space } from "@/theme/tokens";

export default function AlertsScreen() {
  const { data, error, loading, reload } = useApi<{ items: PriceAlert[] }>("/price-alerts");
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<unknown>(null);
  async function remove(id: string) {
    setBusy(id); setProblem(null);
    try { await deleteAlert(id); reload(); } catch (e) { setProblem(e); }
    setBusy(null);
  }
  return (
    <Screen onRefresh={reload}>
      <Header title={t.prices.myAlerts} />
      {problem ? <Banner tone="error" text={errorMessage(problem)} /> : null}
      {loading ? <SkeletonList count={2} /> : error && !data ? <ErrorState error={error} onRetry={reload} /> : !data || data.items.length === 0 ? (
        <EmptyState icon="bell" title={t.prices.noAlerts} text={t.prices.noAlertsText} />
      ) : data.items.map((a) => (
        <View key={a.id} style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: space.md, padding: space.md, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface }}>
          <View style={{ flex: 1, gap: space.xs }}>
            <Text variant="title">{a.cropName}</Text>
            <Text variant="muted">
              {a.direction === "above" ? t.prices.whenAbove(money(a.thresholdMinor), a.unitName.toLowerCase()) : a.direction === "below" ? t.prices.whenBelow(money(a.thresholdMinor), a.unitName.toLowerCase()) : t.prices.whenAny(a.unitName.toLowerCase())}
            </Text>
          </View>
          <Button title={t.prices.remove} variant="secondary" onPress={() => remove(a.id)} loading={busy === a.id} />
        </View>
      ))}
    </Screen>
  );
}
