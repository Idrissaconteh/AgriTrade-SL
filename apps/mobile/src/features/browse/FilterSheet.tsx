import { useState } from "react";
import { Modal, ScrollView, StyleSheet, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { emptyFilters, type Category, type FeedFilters, type UnitInfo } from "@/api/browse";
import { Button, IconButton } from "@/components/Button";
import { Chip } from "@/components/Chip";
import { Field } from "@/components/Field";
import { ErrorState, SkeletonList } from "@/components/States";
import { Text } from "@/components/Text";
import { DistrictPicker } from "@/features/onboarding/DistrictPicker";
import { useApi } from "@/hooks/useApi";
import { toMinor } from "@/lib/format";
import { t } from "@/lib/strings";
import { colors, space, TAP } from "@/theme/tokens";

const SORTS = ["recommended", "newest", "freshest", "price_low", "price_high", "nearest", "top_rated"] as const;
const FRESH = ["fresh", "good", "sell_soon"] as const;

/** Choose filters by tapping chips; prices are the only typing. Applies when the person taps "Show results". */
export function FilterSheet({ visible, value, onApply, onClose }: { visible: boolean; value: FeedFilters; onApply: (f: FeedFilters) => void; onClose: () => void }) {
  const [draft, setDraft] = useState<FeedFilters>(value);
  const [minText, setMinText] = useState(value.minPriceMinor ? String(value.minPriceMinor / 100) : "");
  const [maxText, setMaxText] = useState(value.maxPriceMinor ? String(value.maxPriceMinor / 100) : "");
  const cats = useApi<{ items: Category[] }>(visible ? "/catalog/categories" : null);
  const units = useApi<{ items: UnitInfo[] }>(visible ? "/catalog/units" : null);
  const set = (patch: Partial<FeedFilters>) => setDraft((d) => ({ ...d, ...patch }));

  const min = minText.trim() ? toMinor(minText) : undefined;
  const max = maxText.trim() ? toMinor(maxText) : undefined;
  const priceBad = min === null || max === null || (min != null && max != null && min > max);

  function apply() {
    onApply({ ...draft, minPriceMinor: draft.unit && min ? min : undefined, maxPriceMinor: draft.unit && max ? max : undefined });
  }
  const sortNeedsUnit = (draft.sort === "price_low" || draft.sort === "price_high") && !draft.unit;

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <SafeAreaView style={{ flex: 1, backgroundColor: colors.bg }}>
        <View style={styles.top}>
          <Text variant="h2">{t.filter.title}</Text>
          <IconButton icon="close" label={t.common.close} onPress={onClose} />
        </View>
        <ScrollView contentContainerStyle={{ padding: space.lg, gap: space.xl }} keyboardShouldPersistTaps="handled">
          <Section title={t.filter.category}>
            {cats.loading ? <SkeletonList count={1} /> : cats.error || !cats.data ? <ErrorState error={cats.error} onRetry={cats.reload} /> : (
              <Wrap>{cats.data.items.map((c) => (
                <Chip key={c.id} label={c.nameEn} selected={draft.category.includes(c.id)} onPress={() => set({ category: draft.category.includes(c.id) ? draft.category.filter((x) => x !== c.id) : [...draft.category, c.id] })} />
              ))}</Wrap>
            )}
          </Section>

          <Section title={t.filter.freshness}>
            <Wrap>{FRESH.map((f) => <Chip key={f} label={t.freshness[f]} selected={draft.freshness.includes(f)} onPress={() => set({ freshness: draft.freshness.includes(f) ? draft.freshness.filter((x) => x !== f) : [...draft.freshness, f] })} />)}</Wrap>
          </Section>

          <Section title={t.filter.unit}>
            {units.loading ? <SkeletonList count={1} /> : units.error || !units.data ? <ErrorState error={units.error} onRetry={units.reload} /> : (
              <Wrap>{units.data.items.map((u) => <Chip key={u.id} label={u.name} selected={draft.unit === u.code} onPress={() => set({ unit: draft.unit === u.code ? undefined : u.code })} />)}</Wrap>
            )}
          </Section>

          <Section title={t.filter.price}>
            {draft.unit ? (
              <View style={{ flexDirection: "row", gap: space.md }}>
                <View style={{ flex: 1 }}><Field label={t.filter.min} value={minText} onChangeText={setMinText} keyboardType="decimal-pad" /></View>
                <View style={{ flex: 1 }}><Field label={t.filter.max} value={maxText} onChangeText={setMaxText} keyboardType="decimal-pad" /></View>
              </View>
            ) : <Text variant="muted">{t.filter.priceNeedsUnit}</Text>}
            {priceBad ? <Text variant="error">Check the prices: use numbers like 250 or 12.50, lowest first.</Text> : null}
          </Section>

          <Section title={t.filter.district}>
            <Chip label={t.filter.anyDistrict} selected={!draft.districtId} onPress={() => set({ districtId: undefined })} />
            <DistrictPicker label="" value={draft.districtId ?? null} onChange={(id) => set({ districtId: id })} />
          </Section>

          <Section title={t.filter.rating}>
            <Wrap>
              <Chip label={t.filter.anyRating} selected={!draft.minRating} onPress={() => set({ minRating: undefined })} />
              <Chip label={t.filter.rating4} selected={draft.minRating === 4} onPress={() => set({ minRating: 4 })} />
              <Chip label={t.filter.rating45} selected={draft.minRating === 4.5} onPress={() => set({ minRating: 4.5 })} />
            </Wrap>
          </Section>

          <Section title={t.filter.trust}>
            <Wrap>
              <Chip label={t.filter.topSeller} selected={!!draft.topSeller} onPress={() => set({ topSeller: draft.topSeller ? undefined : true })} />
              <Chip label={t.filter.verified} selected={!!draft.verified} onPress={() => set({ verified: draft.verified ? undefined : true })} />
            </Wrap>
          </Section>

          <Section title={t.filter.sort}>
            <Wrap>{SORTS.map((s) => <Chip key={s} label={t.filter.sorts[s]} selected={draft.sort === s} onPress={() => set({ sort: s })} />)}</Wrap>
            {sortNeedsUnit ? <Text variant="error">Choose how it is sold (above) to sort by price.</Text> : null}
          </Section>
        </ScrollView>
        <View style={styles.footer}>
          <Button title={t.filter.clear} variant="secondary" onPress={() => { setDraft({ ...emptyFilters, q: value.q, store: value.store }); setMinText(""); setMaxText(""); }} style={{ flex: 1 }} />
          <Button title={t.filter.apply} onPress={apply} disabled={priceBad || sortNeedsUnit} style={{ flex: 2 }} />
        </View>
      </SafeAreaView>
    </Modal>
  );
}

const Section = ({ title, children }: { title: string; children: React.ReactNode }) => (
  <View style={{ gap: space.sm }}>
    <Text variant="label">{title}</Text>
    {children}
  </View>
);
const Wrap = ({ children }: { children: React.ReactNode }) => <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space.sm }}>{children}</View>;

const styles = StyleSheet.create({
  top: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: space.lg, minHeight: TAP + 8, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
  close: { width: TAP, height: TAP, alignItems: "center", justifyContent: "center" },
  footer: { flexDirection: "row", gap: space.md, padding: space.lg, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border, backgroundColor: colors.surface },
});
