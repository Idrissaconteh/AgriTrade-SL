import { router, useFocusEffect } from "expo-router";
import { LinearGradient } from "expo-linear-gradient";
import { Image } from "expo-image";
import { useCallback, useState } from "react";
import { Pressable, ScrollView, StyleSheet, useWindowDimensions, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import type { NotificationRow } from "@/api/account";
import type { Cart } from "@/api/orders";
import { emptyFilters, feedQueryString, getFeed, promoClick, withoutFilter, activeFilterCount, type Category, type FeedFilters, type HomeBanner } from "@/api/browse";
import { BrandMark } from "@/components/BrandMark";
import { IconButton } from "@/components/Button";
import { Badge } from "@/components/Chip";
import { Icon } from "@/components/Icon";
import { SectionHeader } from "@/components/SectionHeader";
import { Text } from "@/components/Text";
import { useApi } from "@/hooks/useApi";
import { t } from "@/lib/strings";
import { useSession } from "@/session/SessionProvider";
import { useGuestCart } from "@/session/guestCart";
import { colors, family, radius, shadow, space } from "@/theme/tokens";
import { FeedList } from "./FeedList";
import { FilterSheet } from "./FilterSheet";
import { FiltersBar, FiltersButton } from "./FiltersBar";
import { Photo } from "./parts";

/** The welcome stays in place even when paid promotions are running. */
function Hero() {
  const { width } = useWindowDimensions();
  const w = width - space.lg * 2;
    return (
      <LinearGradient colors={[colors.primary, colors.primaryDark]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={[styles.hero, { width: w }]}>
        <Image source={require("../../../assets/images/marketplace/farmer.webp")} contentFit="cover" contentPosition="right top" style={StyleSheet.absoluteFill} accessible={false} />
        <LinearGradient colors={["#052B22F5", "#052B2290", "#052B2200"]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={StyleSheet.absoluteFill} />
        <View style={{ maxWidth: "60%", paddingVertical: space.md, gap: space.sm }}><Text variant="h2" style={{ color: colors.onPrimary }}>Fresh from the farm.</Text><Text variant="small" style={{ color: "#E4F3E9" }}>Buy local. Support farmers.</Text></View>
      </LinearGradient>
    );
}

function Promotions() {
  const { width } = useWindowDimensions();
  const { data } = useApi<{ items: HomeBanner[] }>("/promotions/home");
  const w = width - space.lg * 2;
  const items = data?.items ?? [];
  if (!items.length) return null;
  return (
    <ScrollView horizontal pagingEnabled={false} snapToInterval={w + space.md} decelerationRate="fast" showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space.md }}>
      {items.map((b) => (
        <Pressable key={b.promoId} accessibilityRole="button" accessibilityLabel={`${t.feed.sponsored}: ${b.title}`} onPress={() => promoClick(b.promoId)} style={[styles.hero, { width: w, padding: 0, overflow: "hidden" }]}>
          <Photo path={b.imageUrl} height={170} rounded={false} />
          <LinearGradient colors={["rgba(16,35,26,0)", "rgba(16,35,26,0.78)"]} style={StyleSheet.absoluteFill} />
          <View style={{ position: "absolute", left: space.lg, right: space.lg, bottom: space.lg, gap: space.sm }}>
            <Badge label={t.feed.sponsored} tone="gold" />
            <Text variant="h2" style={{ color: colors.onPrimary }} numberOfLines={2}>{b.title}</Text>
          </View>
        </Pressable>
      ))}
    </ScrollView>
  );
}

/** Decorative category thumbnails, never substitutes for a vendor's product photo. */
function categoryPhoto(key: string) {
  if (/leaf/i.test(key)) return require("../../../assets/images/marketplace/vegetables.webp");
  if (/veg/i.test(key)) return require("../../../assets/images/marketplace/vegetables.webp");
  if (/fruit/i.test(key)) return require("../../../assets/images/marketplace/fruits.webp");
  if (/grain|cereal|rice/i.test(key)) return require("../../../assets/images/marketplace/grains.webp");
  if (/root|tuber/i.test(key)) return require("../../../assets/images/marketplace/tubers.webp");
  if (/legume|bean|pulse|groundnut/i.test(key)) return require("../../../assets/images/marketplace/legumes.webp");
  if (/spice|pepper|herb/i.test(key)) return require("../../../assets/images/marketplace/spices.webp");
  if (/tree|cash|cocoa|coffee/i.test(key)) return require("../../../assets/images/marketplace/tree-crops.webp");
  return require("../../../assets/images/marketplace/other-crops.webp");
}

/** Live categories with local produce photography; all additional categories stay accessible. */
function Categories({ filters, onPick }: { filters: FeedFilters; onPick: (id: string | null) => void }) {
  const { data } = useApi<{ items: Category[] }>("/catalog/categories");
  if (!data?.items.length) return null;
  const active = filters.category[0] ?? null;
  const order = (key: string) => /leaf/i.test(key) ? 4 : /veg/i.test(key) ? 0 : /fruit/i.test(key) ? 1 : /grain|cereal/i.test(key) ? 2 : /tuber|root/i.test(key) ? 3 : 4;
  const label = (category: Category) => ['Vegetables', 'Fruits', 'Grains', 'Tubers'][order(category.key)] ?? category.nameEn;
  const all = [...data.items].sort((a, b) => order(a.key) - order(b.key));
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space.md, paddingVertical: space.xs }}>
      {all.map((c) => {
        const on = (c.id ?? null) === active;
        const photo = categoryPhoto(c.key);
        return (
          <Pressable key={c.key} accessibilityRole="button" accessibilityState={{ selected: on }} accessibilityLabel={label(c)} onPress={() => onPick(c.id)} style={{ alignItems: "center", gap: 6, width: 72 }}>
            <View style={[styles.cat, on && { borderColor: colors.primary, borderWidth: 2 }]}>
              <Image source={photo} contentFit="cover" style={{ width: "100%", height: "100%" }} accessible={false} />
            </View>
            <Text variant="caption" numberOfLines={2} style={{ textAlign: "center", color: on ? colors.primaryDark : colors.text, fontFamily: on ? family.bold : family.medium }}>{label(c)}</Text>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

/** The buyer's Home tab: greeting, search, banners, kinds of produce and the ranked feed of fresh produce. */
export function HomeScreen() {
  const { user, isGuest } = useSession();
  const [filters, setFilters] = useState<FeedFilters>(emptyFilters);
  const [sheet, setSheet] = useState(false);
  const notes = useApi<{ items: NotificationRow[]; unread: number }>(isGuest ? null : "/notifications"); // a guest has no notices
  const guestCart = useGuestCart();
  const cart = useApi<Cart>(!isGuest && user?.activeRole === 'buyer' ? '/cart' : null);
  const cartCount = isGuest ? guestCart.count : cart.data?.groups.reduce((sum, group) => sum + group.items.length, 0);
  const reloadNotes = notes.reload;
  const reloadCart = cart.reload;
  useFocusEffect(useCallback(() => { reloadNotes(); reloadCart(); }, [reloadNotes, reloadCart]));
  const load = useCallback((cursor: string | null) => getFeed(filters, cursor), [filters]);
  const pickCategory = (id: string | null) => setFilters((f) => ({ ...f, category: id ? [id] : [] }));
  const header = (
    <View style={{ gap: space.lg }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: space.sm, backgroundColor: colors.surface, marginHorizontal: -space.lg, marginTop: -space.lg, paddingHorizontal: space.lg, paddingVertical: space.sm }}>
        <BrandMark size={34} tile={false} tint={colors.primary} />
        <Text variant="title" style={{ flex: 1, color: colors.primaryDark }} numberOfLines={1}>AgriTrade SL</Text>
        <IconButton icon="bell" label={isGuest ? t.welcome.login : notes.data?.unread ? `Notifications, ${notes.data.unread} new` : "Notifications"} badge={notes.data?.unread || undefined} onPress={() => router.push((isGuest ? "/login" : "/notifications") as never)} />
        <IconButton icon="cart" label={cartCount ? `Shopping cart, ${cartCount} items` : "Shopping cart"} badge={cartCount || undefined} onPress={() => router.navigate("/(buyer)/cart" as never)} />
      </View>
      <Hero />
      <View style={{ flexDirection: "row", gap: space.md, alignItems: "center" }}>
        <Pressable accessibilityRole="search" accessibilityLabel="Search rice, cassava, vegetables" onPress={() => router.navigate("/(buyer)/search" as never)} style={styles.search}>
          <Icon name="search" color={colors.muted} />
          <Text variant="small" style={{ color: colors.muted, flex: 1 }} numberOfLines={1}>Search rice, cassava, vegetables...</Text>
        </Pressable>
        <FiltersButton filters={filters} onOpen={() => setSheet(true)} />
      </View>

      <View style={{ flexDirection: "row", gap: space.md }}>
        <Pressable accessibilityRole="button" onPress={() => router.navigate("/(buyer)/search" as never)} style={({ pressed }) => [styles.action, { backgroundColor: colors.primarySoft, opacity: pressed ? 0.8 : 1 }]}><Icon name="cart" size={30} color={colors.primary} /><Text variant="bodyStrong">Buy Produce</Text></Pressable>
        <Pressable accessibilityRole="button" onPress={() => router.push((isGuest ? "/signup" : user?.activeRole === "vendor" ? "/(vendor)/dashboard" : "/(buyer)/profile") as never)} style={({ pressed }) => [styles.action, { backgroundColor: colors.accentSoft, opacity: pressed ? 0.8 : 1 }]}><Icon name="store" size={30} color={colors.warning} /><Text variant="bodyStrong">Sell Produce</Text></Pressable>
      </View>
      <SectionHeader title="Shop by category" action="See all" onAction={() => router.navigate("/(buyer)/search" as never)} />
      <Categories filters={filters} onPick={pickCategory} />

      <FiltersBar filters={filters} onOpen={() => setSheet(true)} onClear={() => setFilters(emptyFilters)} />
      <SectionHeader title="Fresh produce" />
    </View>
  );
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.bg }} edges={["top", "left", "right"]}>
      <FeedList load={load} listKey={feedQueryString(filters)} header={header} footer={<View style={{ gap: space.md, paddingTop: space.lg }}>
        <Pressable accessibilityRole="button" onPress={() => router.push((isGuest ? "/login" : "/assistant") as never)} style={[styles.priceTile, { backgroundColor: colors.primarySoft }]}><View style={styles.priceIcon}><Icon name="help" size="lg" color={colors.primary} /></View><View style={{ flex: 1 }}><Text variant="bodyStrong">Need help?</Text><Text variant="small">Ask your AgriTrade AI assistant</Text></View><Icon name="chevron-right" color={colors.primary} /></Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel={t.prices.open} onPress={() => router.push("/prices" as never)} style={styles.priceTile}><Icon name="trend-up" color={colors.primary} /><View style={{ flex: 1 }}><Text variant="bodyStrong">{t.prices.open}</Text><Text variant="muted">Compare prices by market and unit</Text></View><Icon name="chevron-right" /></Pressable>
        <Promotions />
      </View>} filtersOn={activeFilterCount(filters) > 0} onClearFilters={() => setFilters(emptyFilters)} onRemoveFilter={(n) => setFilters(withoutFilter(filters, n))} />
      {sheet ? <FilterSheet visible value={filters} onApply={(f) => { setFilters(f); setSheet(false); }} onClose={() => setSheet(false)} /> : null}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  search: { flex: 1, flexDirection: "row", alignItems: "center", gap: space.md, minHeight: 52, paddingHorizontal: space.lg, borderRadius: radius.pill, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, ...shadow.sm },
  hero: { minHeight: 152, borderRadius: radius.lg, padding: space.lg, flexDirection: "row", overflow: "hidden", ...shadow.md },
  cat: { width: 68, height: 68, borderRadius: radius.md, overflow: "hidden", backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, alignItems: "center", justifyContent: "center", ...shadow.sm },
  action: { flex: 1, minHeight: 96, alignItems: "center", justifyContent: "center", gap: space.sm, padding: space.md, borderRadius: radius.lg },
  priceTile: { flexDirection: "row", alignItems: "center", gap: space.md, padding: space.md, borderRadius: radius.lg, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, ...shadow.sm },
  priceIcon: { width: 48, height: 48, borderRadius: 24, backgroundColor: colors.primarySoft, alignItems: "center", justifyContent: "center" },
});
