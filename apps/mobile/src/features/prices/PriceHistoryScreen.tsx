import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { View } from "react-native";

import { createAlert, historyPath, boardPath, type BoardRow, type HistoryPoint } from "@/api/prices";
import { Button } from "@/components/Button";
import { Chip } from "@/components/Chip";
import { Field } from "@/components/Field";
import { Header } from "@/components/Header";
import { Screen } from "@/components/Screen";
import { Banner, EmptyState, ErrorState, SkeletonList } from "@/components/States";
import { Text } from "@/components/Text";
import { FormSheet } from "@/features/orders/parts";
import { useApi } from "@/hooks/useApi";
import { useSession } from "@/session/SessionProvider";
import { money, toMinor } from "@/lib/format";
import { t } from "@/lib/strings";
import { colors, radius, space } from "@/theme/tokens";

const CHART_H = 150;

/** Bars from the low to the high price of each day, with the typical price as a dot. Drawn with plain views (no chart library). */
function Chart({ points }: { points: HistoryPoint[] }) {
  const last = points.slice(-30);
  const lo = Math.min(...last.map((p) => p.lowMinor));
  const hi = Math.max(...last.map((p) => p.highMinor));
  const span = Math.max(hi - lo, 1);
  const y = (v: number) => ((v - lo) / span) * (CHART_H - 12);
  return (
    <View accessible accessibilityLabel={`${t.prices.chart}: ${money(last[0].typicalMinor)} to ${money(last[last.length - 1].typicalMinor)}`} style={{ gap: space.xs }}>
      <View style={{ flexDirection: "row", justifyContent: "space-between" }}><Text variant="small">{money(hi)}</Text></View>
      <View style={{ height: CHART_H, flexDirection: "row", alignItems: "flex-end", gap: 3, paddingVertical: 6, borderRadius: radius.md, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, paddingHorizontal: 6 }}>
        {last.map((p) => (
          <View key={p.id} style={{ flex: 1, height: CHART_H - 12, justifyContent: "flex-end" }}>
            <View style={{ position: "absolute", left: 0, right: 0, bottom: y(p.lowMinor), height: Math.max(y(p.highMinor) - y(p.lowMinor), 3), backgroundColor: colors.successBg, borderRadius: 2 }} />
            <View style={{ position: "absolute", left: 0, right: 0, bottom: y(p.typicalMinor) - 1, height: 3, backgroundColor: colors.primary }} />
          </View>
        ))}
      </View>
      <View style={{ flexDirection: "row", justifyContent: "space-between" }}><Text variant="small">{money(lo)}</Text><Text variant="small">{last[0].observedOn} to {last[last.length - 1].observedOn}</Text></View>
    </View>
  );
}

/** One crop's prices over time, per market, and a button to be told when the price moves. */
export default function PriceHistoryScreen() {
  const { isGuest } = useSession();
  const { cropId, unitId, marketId } = useLocalSearchParams<{ cropId: string; unitId: string; marketId?: string }>();
  const [market, setMarket] = useState<string | null>(marketId ?? null);
  const hist = useApi<{ items: HistoryPoint[] }>(historyPath(cropId, unitId, market));
  const board = useApi<{ items: BoardRow[] }>(boardPath(null));
  const [alert, setAlert] = useState(false);
  const [saved, setSaved] = useState(false);
  const [dir, setDir] = useState<"above" | "below" | null>("below");
  const [price, setPrice] = useState("");

  const options = (board.data?.items ?? []).filter((r) => r.cropId === cropId && r.unitId === unitId);
  const head = options[0];
  const pts = hist.data?.items ?? [];
  const minor = toMinor(price);

  return (
    <Screen onRefresh={hist.reload}>
      <Header />
      <Text variant="h1">{head?.cropName ?? t.prices.title}</Text>
      {head ? <Text variant="muted">{t.prices.per} {head.unitName.toLowerCase()}</Text> : null}
      {options.length > 1 ? (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space.sm }}>
          <Chip label={t.prices.allMarkets} selected={!market} onPress={() => setMarket(null)} />
          {options.map((o) => <Chip key={o.marketId} label={o.marketName} selected={market === o.marketId} onPress={() => setMarket(o.marketId)} />)}
        </View>
      ) : null}
      {saved ? <Banner tone="success" text={t.prices.alertSaved} /> : null}
      {hist.loading ? <SkeletonList count={2} /> : hist.error && !hist.data ? <ErrorState error={hist.error} onRetry={hist.reload} /> : pts.length === 0 ? (
        <EmptyState icon="trend-up" title={t.prices.noHistory} />
      ) : (
        <>
          <Chart points={pts} />
          <View style={{ gap: space.xs }}>
            {[...pts].reverse().slice(0, 15).map((p) => (
              <View key={p.id} style={{ flexDirection: "row", justifyContent: "space-between", gap: space.md, paddingVertical: space.sm, borderBottomWidth: 1, borderBottomColor: colors.border }}>
                <View style={{ flex: 1 }}><Text variant="body">{p.observedOn}</Text><Text variant="muted">{p.marketName}</Text></View>
                <Text variant="title">{money(p.lowMinor)} – {money(p.highMinor)}</Text>
              </View>
            ))}
          </View>
        </>
      )}
      <Button title={t.prices.alertMe} variant="secondary" onPress={() => { if (isGuest) { router.push("/login" as never); return; } setSaved(false); setPrice(""); setAlert(true); }} />
      {alert ? (
        <FormSheet title={t.prices.alertTitle} intro={t.prices.alertIntro} confirmLabel={t.prices.alertSave} ready={dir === null || (minor !== null && minor > 0)} onClose={() => setAlert(false)}
          onSubmit={async () => { await createAlert({ cropId, unitId, direction: dir, thresholdMinor: dir ? minor : null }); setSaved(true); }}>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space.sm }}>
            <Chip label={t.prices.below} selected={dir === "below"} onPress={() => setDir("below")} />
            <Chip label={t.prices.above} selected={dir === "above"} onPress={() => setDir("above")} />
            <Chip label={t.prices.anyChange} selected={dir === null} onPress={() => setDir(null)} />
          </View>
          {dir ? <Field label={t.prices.alertPrice} hint={t.prices.alertPriceHint} value={price} onChangeText={setPrice} keyboardType="decimal-pad" /> : null}
        </FormSheet>
      ) : null}
    </Screen>
  );
}
