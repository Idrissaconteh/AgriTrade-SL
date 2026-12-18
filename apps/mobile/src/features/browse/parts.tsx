// Small pieces used on cards and detail screens. Every status carries a WORD and an icon, never colour alone.
import { Image } from "expo-image";
import { Pressable, StyleSheet, View, type DimensionValue } from "react-native";

import { assetUrl, type FreshnessLabel, type Rating, type StockState, type StoreMini } from "@/api/browse";
import { Badge } from "@/components/Chip";
import { Icon } from "@/components/Icon";
import { Text } from "@/components/Text";
import { decorativeAccessibilityProps } from "@/lib/accessibility";
import { t } from "@/lib/strings";
import { colors, family, radius, shadow, space } from "@/theme/tokens";

export function Stars({ rating, compact }: { rating: Rating | null; compact?: boolean }) {
  if (!rating) return compact ? null : <Text variant="muted">No ratings yet</Text>;
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 3 }} accessible accessibilityLabel={`${t.store.stars(rating.average)}, ${t.store.reviews(rating.count)}`}>
      <Icon name="star" size={14} color={colors.accent} filled />
      <Text variant="small" style={{ fontFamily: family.bold }}>{rating.average.toFixed(1)}</Text>
      <Text variant="muted">({rating.count})</Text>
    </View>
  );
}

/** Five small stars for a rating someone gave (filled gold up to the value). */
export function StarRow({ value }: { value: number }) {
  return (
    <View style={{ flexDirection: "row", gap: 2 }} accessible accessibilityLabel={t.store.stars(value)}>
      {[1, 2, 3, 4, 5].map((n) => <Icon key={n} name="star" size={16} color={n <= value ? colors.accent : colors.borderStrong} filled={n <= value} />)}
    </View>
  );
}

const FRESH_TONE: Record<FreshnessLabel, "good" | "warn" | "bad"> = { fresh: "good", good: "good", sell_soon: "warn", expired: "bad" };

export function FreshnessBadge({ label, daysLeft }: { label: FreshnessLabel; daysLeft?: number }) {
  const text = t.freshness[label];
  return <Badge icon={label === "sell_soon" ? "clock" : label === "expired" ? "x-circle" : "leaf"} label={daysLeft !== undefined && label !== "expired" ? `${text} · ${daysLeft}d` : text} tone={FRESH_TONE[label]} />;
}

export function StockBadge({ state }: { state: StockState }) {
  return <Badge icon={state === "in_stock" ? "check-circle" : state === "few_left" ? "warning" : "x-circle"} label={state === "in_stock" ? t.stock.in_stock : state === "few_left" ? t.stock.few_left : t.stock.sold_out} tone={state === "in_stock" ? "good" : state === "few_left" ? "warn" : "bad"} />;
}

export function TrustTags({ store }: { store: Pick<StoreMini, "verified" | "topSeller"> }) {
  if (!store.verified && !store.topSeller) return null;
  return (
    <View style={{ flexDirection: "row", gap: space.xs, flexWrap: "wrap" }}>
      {store.verified ? <Badge icon="verified" label={t.store.verified} tone="good" /> : null}
      {store.topSeller ? <Badge icon="star" label={t.store.topSeller} tone="gold" /> : null}
    </View>
  );
}

/**
 * A photo, or a calm green panel with a leaf when there is none. The photo may be our own file or a link the vendor gave.
 * `children` are drawn on top (badges in the corners). Thumbnails are small, so lists stay light on slow data.
 */
export function Photo({ path, height = 140, aspect, rounded = true, radiusSize, children }: {
  path: string | null | undefined; height?: number; aspect?: number; rounded?: boolean; radiusSize?: number; children?: React.ReactNode;
}) {
  const uri = assetUrl(path);
  const r = rounded ? radiusSize ?? radius.md : 0;
  const size = aspect ? { width: "100%" as DimensionValue, aspectRatio: aspect } : { width: "100%" as DimensionValue, height };
  return (
    <View style={[size, { borderRadius: r, overflow: "hidden", backgroundColor: colors.surfaceAlt }]}>
      {uri ? (
        <Image source={{ uri }} style={StyleSheet.absoluteFill} contentFit="cover" transition={150} accessibilityIgnoresInvertColors />
      ) : (
        <View style={[StyleSheet.absoluteFill, { alignItems: "center", justifyContent: "center" }]} {...decorativeAccessibilityProps()}>
          <Icon name="leaf" size={36} color={colors.primary} />
        </View>
      )}
      {children}
    </View>
  );
}

/** Plus and minus in round buttons instead of typing. Both are 48 px. */
export function Stepper({ value, min, step, max, onChange, label, small }: { value: number; min: number; step: number; max?: number; onChange: (v: number) => void; label: string; small?: boolean }) {
  const round = (n: number) => Math.round(n * 100) / 100;
  const dec = () => onChange(Math.max(min, round(value - step)));
  const inc = () => onChange(max !== undefined ? Math.min(max, round(value + step)) : round(value + step));
  const size = small ? 38 : 48;
  const atMin = value <= min;
  const atMax = max !== undefined && value >= max;
  return (
    <View style={styles.stepper} accessibilityRole="adjustable" accessibilityLabel={`${label}: ${value}`}>
      <Pressable accessibilityRole="button" accessibilityLabel="Less" onPress={dec} disabled={atMin} hitSlop={small ? 6 : 0} style={[styles.stepBtn, { width: size, height: size, borderRadius: size / 2 }, atMin && { opacity: 0.4 }]}>
        <Icon name="minus" color={colors.text} strong />
      </Pressable>
      <Text variant={small ? "bodyStrong" : "title"} style={{ minWidth: small ? 34 : 52, textAlign: "center" }}>{value}</Text>
      <Pressable accessibilityRole="button" accessibilityLabel="More" onPress={inc} disabled={atMax} hitSlop={small ? 6 : 0} style={[styles.stepBtn, { width: size, height: size, borderRadius: size / 2, backgroundColor: colors.primary, borderColor: colors.primary }, atMax && { opacity: 0.4 }]}>
        <Icon name="plus" color={colors.onPrimary} strong />
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  stepper: { flexDirection: "row", alignItems: "center", gap: space.sm },
  stepBtn: { borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, alignItems: "center", justifyContent: "center", ...shadow.sm },
});
