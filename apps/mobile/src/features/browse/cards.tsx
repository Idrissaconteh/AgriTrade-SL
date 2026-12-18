import { router } from "expo-router";
import { Pressable, StyleSheet, View } from "react-native";

import { promoClick, type ListingCardData, type PromoCardData } from "@/api/browse";
import { Badge } from "@/components/Chip";
import { Icon } from "@/components/Icon";
import { Text } from "@/components/Text";
import { decorativeAccessibilityProps } from "@/lib/accessibility";
import { money } from "@/lib/format";
import { t } from "@/lib/strings";
import { colors, family, radius, shadow, space } from "@/theme/tokens";
import { FreshnessBadge, Photo, Stars } from "./parts";

export const unitName = (code: string, pieces: number | null) => (code === "set" && pieces ? t.listing.setOf(pieces) : code === "kg" ? "kg" : code === "lb" ? "lb" : code === "bag" ? "bag" : code);

/** One produce card in the two-column feed: a big photo with the freshness on it, the crop, the store, and the cheapest price. */
export function ListingCard({ card, sponsored, onOpen }: { card: ListingCardData; sponsored?: boolean; onOpen?: () => void }) {
  const open = () => { onOpen?.(); router.push(`/listing/${card.id}` as never); };
  const soldOut = card.cheapest.stockState === "sold_out";
  const unit = unitName(card.cheapest.unit, card.cheapest.piecesPerSet);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${sponsored ? t.feed.sponsored + ", " : ""}${card.crop.name}, ${money(card.cheapest.priceMinor)} per ${unit}, ${t.freshness[card.freshness.label]}, from ${card.store.name}${soldOut ? ", sold out" : ""}`}
      onPress={open}
      style={({ pressed }) => [styles.card, pressed && { transform: [{ scale: 0.98 }] }]}
    >
      <Photo path={card.photoThumbUrl} aspect={1.08} radiusSize={radius.md}>
        <View style={styles.topLeft}><FreshnessBadge label={card.freshness.label} daysLeft={card.freshness.daysLeft} /></View>
      </Photo>
      {sponsored ? <Badge label={t.feed.sponsored} tone="gold" /> : null}
      <View style={{ gap: 2, paddingHorizontal: space.xs }}>
        <Text variant="bodyStrong" numberOfLines={2}>{card.crop.name}</Text>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
          {card.store.verified ? <Icon name="verified" size={14} color={colors.primary} strong /> : null}
          <Text variant="muted" numberOfLines={1} style={{ flexShrink: 1 }}>{card.store.name}</Text>
        </View>
        <Stars rating={card.store.rating} compact />
      </View>
      <View style={styles.bottom}>
        <View style={{ flex: 1 }}>
          <Text style={[styles.price, soldOut && { color: colors.muted }]}>
            {money(card.cheapest.priceMinor)}
          </Text>
          <Text variant="muted">{soldOut ? "Sold out" : `per ${unit}`}</Text>
        </View>
        <View style={styles.plus} {...decorativeAccessibilityProps()}>
          <Icon name={soldOut ? "close" : "chevron-right"} size="md" color={colors.onPrimary} strong />
        </View>
      </View>
    </Pressable>
  );
}

/** A promo in the feed. Always labelled "Sponsored". A sponsored listing looks like a listing card; a store spotlight is a store card. */
export function PromoCard({ promo }: { promo: PromoCardData }) {
  if (promo.listing) {
    return <ListingCard card={promo.listing} sponsored onOpen={() => promoClick(promo.promoId)} />;
  }
  if (promo.store) {
    const s = promo.store;
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${t.feed.sponsored}: ${s.name}`}
        onPress={() => { promoClick(promo.promoId); router.push(`/store/${s.id}` as never); }}
        style={({ pressed }) => [styles.card, styles.spotlight, pressed && { transform: [{ scale: 0.98 }] }]}
      >
        <Badge label={t.feed.sponsored} tone="gold" />
        <View style={styles.storeIcon}><Icon name="store" size={30} color={colors.primary} /></View>
        <View style={{ gap: 2 }}>
          <Text variant="bodyStrong" numberOfLines={2}>{s.name}</Text>
          <Stars rating={s.rating} compact />
          <Text variant="muted" numberOfLines={2}>{promo.title}</Text>
        </View>
      </Pressable>
    );
  }
  return null;
}

const styles = StyleSheet.create({
  card: { flex: 1, gap: space.sm, padding: space.sm, borderRadius: radius.lg, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, ...shadow.sm },
  spotlight: { backgroundColor: colors.primarySoft, borderColor: colors.primarySoft, padding: space.md, justifyContent: "space-between" },
  storeIcon: { width: 60, height: 60, borderRadius: 30, backgroundColor: colors.surface, alignItems: "center", justifyContent: "center" },
  topLeft: { position: "absolute", top: space.sm, left: space.sm },
  bottom: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: space.sm, paddingHorizontal: space.xs, paddingBottom: space.xs },
  price: { fontFamily: family.extrabold, fontSize: 16, lineHeight: 22, color: colors.primary },
  plus: { width: 34, height: 34, borderRadius: 17, backgroundColor: colors.primary, alignItems: "center", justifyContent: "center" },
});
