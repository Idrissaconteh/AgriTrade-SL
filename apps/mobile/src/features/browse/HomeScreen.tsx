import { router } from "expo-router";
import { LinearGradient } from "expo-linear-gradient";
import { useCallback, useState } from "react";
import { Pressable, ScrollView, StyleSheet, useWindowDimensions, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import type { NotificationRow } from "@/api/account";
import { emptyFilters, feedQueryString, getFeed, promoClick, withoutFilter, activeFilterCount, type Category, type FeedFilters, type HomeBanner } from "@/api/browse";
import { Avatar } from "@/components/Avatar";
import { Button, IconButton } from "@/components/Button";
import { Badge } from "@/components/Chip";
import { HeroArt } from "@/components/HeroArt";
import { categoryIcon, Icon } from "@/components/Icon";
import { SectionHeader } from "@/components/SectionHeader";
import { Text } from "@/components/Text";
import { useApi } from "@/hooks/useApi";
import { t } from "@/lib/strings";
import { useSession } from "@/session/SessionProvider";
import { colors, family, radius, shadow, space } from "@/theme/tokens";
import { FeedList } from "./FeedList";
import { FilterSheet } from "./FilterSheet";
import { FiltersBar, FiltersButton } from "./FiltersBar";
import { Photo } from "./parts";

/** Promotions at the top: a swipeable row of large banners. With none running, our own welcome card shows instead. */
function Hero() {
  const { width } = useWindowDimensions();
  const { data } = useApi<{ items: HomeBanner[] }>("/promotions/home");
  const w = width - space.lg * 2;
  const items = data?.items ?? [];
  if (!items.length) {
    return (
      <LinearGradient colors={[colors.primary, colors.primaryDark]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={[styles.hero, { width: w }]}>
        <View style={{ flex: 1, gap: space.sm, justifyContent: "center", paddingRight: w >= 340 ? 108 : 0 }}>
          <Text variant="h2" style={{ color: colors.onPrimary }}>Find local produce</Text>
          <Text variant="small" style={{ color: "#D5E8DC" }}>Browse by crop, price or location.</Text>
          <Button title="Browse crops" variant="gold" compact onPress={() => router.navigate("/(buyer)/search" as never)} style={{ backgroundColor: colors.accent, minHeight: 48, paddingHorizontal: space.lg, marginTop: space.xs }} />
        </View>
        {w >= 340 ? <View pointerEvents="none" style={{ position: "absolute", right: -12, bottom: -8 }}><HeroArt width={132} height={108} /></View> : null}
      </LinearGradient>
    );
  }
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

/** Kinds of produce as round buttons. Tap one to see only that kind; tap again for everything. */
function Categories({ filters, onPick }: { filters: FeedFilters; onPick: (id: string | null) => void }) {
  const { data } = useApi<{ items: Category[] }>("/catalog/categories");
  if (!data?.items.length) return null;
  const active = filters.category[0] ?? null;
  const all = [{ id: null as string | null, key: "all", nameEn: "All" }, ...data.items];
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space.md, paddingVertical: space.xs }}>
      {all.map((c) => {
        const on = (c.id ?? null) === active;
        return (
          <Pressable key={c.key} accessibilityRole="button" accessibilityState={{ selected: on }} accessibilityLabel={c.nameEn} onPress={() => onPick(c.id)} style={{ alignItems: "center", gap: 6, width: 72 }}>
            <View style={[styles.cat, on && { backgroundColor: colors.primary, borderColor: colors.primary }]}>
              <Icon name={c.id === null ? "leaf" : categoryIcon(c.key)} size="lg" color={on ? colors.onPrimary : colors.primary} strong={on} />
            </View>
            <Text variant="caption" numberOfLines={1} style={{ color: on ? colors.primaryDark : colors.text, fontFamily: on ? family.bold : family.medium }}>{c.nameEn}</Text>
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
  const load = useCallback((cursor: string | null) => getFeed(filters, cursor), [filters]);
  const first = user?.displayName.split(" ")[0] ?? "";
  const pickCategory = (id: string | null) => setFilters((f) => ({ ...f, category: id ? [id] : [] }));
  const header = (
    <View style={{ gap: space.lg }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: space.md }}>
        <Avatar name={user?.displayName ?? "?"} size={48} tone="solid" />
        <View style={{ flex: 1 }}>
          <Text variant="small" style={{ color: colors.muted }}>{first ? `Hello, ${first}` : t.tabs.home}</Text>
          <Text variant="title" numberOfLines={1}>{t.feed.greeting}</Text>
        </View>
        <IconButton icon={isGuest ? "profile" : "bell"} label={isGuest ? t.welcome.login : notes.data?.unread ? `Notifications, ${notes.data.unread} new` : "Notifications"} badge={notes.data?.unread || undefined} onPress={() => router.push((isGuest ? "/login" : "/notifications") as never)} />
      </View>

      <View style={{ flexDirection: "row", gap: space.md, alignItems: "center" }}>
        <Pressable accessibilityRole="search" accessibilityLabel={t.feed.searchPlaceholder} onPress={() => router.navigate("/(buyer)/search" as never)} style={styles.search}>
          <Icon name="search" color={colors.muted} />
          <Text variant="body" style={{ color: colors.muted, flex: 1 }} numberOfLines={1}>{t.feed.searchPlaceholder}</Text>
        </Pressable>
        <FiltersButton filters={filters} onOpen={() => setSheet(true)} />
      </View>

      <Categories filters={filters} onPick={pickCategory} />

      <Pressable accessibilityRole="button" accessibilityLabel={t.prices.open} onPress={() => router.push("/prices" as never)} style={styles.priceTile}>
        <View style={styles.priceIcon}><Icon name="trend-up" size="lg" color={colors.primary} strong /></View>
        <View style={{ flex: 1 }}>
          <Text variant="bodyStrong">{t.prices.open}</Text>
          <Text variant="muted">Compare prices by market and unit</Text>
        </View>
        <Icon name="chevron-right" color={colors.muted} />
      </Pressable>

      <Hero />
      <FiltersBar filters={filters} onOpen={() => setSheet(true)} onClear={() => setFilters(emptyFilters)} />
      <SectionHeader title="Produce for sale" />
    </View>
  );
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.bg }} edges={["top", "left", "right"]}>
      <FeedList load={load} listKey={feedQueryString(filters)} header={header} filtersOn={activeFilterCount(filters) > 0} onClearFilters={() => setFilters(emptyFilters)} onRemoveFilter={(n) => setFilters(withoutFilter(filters, n))} />
      {sheet ? <FilterSheet visible value={filters} onApply={(f) => { setFilters(f); setSheet(false); }} onClose={() => setSheet(false)} /> : null}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  search: { flex: 1, flexDirection: "row", alignItems: "center", gap: space.md, minHeight: 52, paddingHorizontal: space.lg, borderRadius: radius.pill, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, ...shadow.sm },
  hero: { minHeight: 152, borderRadius: radius.lg, padding: space.lg, flexDirection: "row", overflow: "hidden", ...shadow.md },
  cat: { width: 62, height: 62, borderRadius: 31, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, alignItems: "center", justifyContent: "center", ...shadow.sm },
  priceTile: { flexDirection: "row", alignItems: "center", gap: space.md, padding: space.md, borderRadius: radius.lg, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, ...shadow.sm },
  priceIcon: { width: 48, height: 48, borderRadius: 24, backgroundColor: colors.primarySoft, alignItems: "center", justifyContent: "center" },
});
