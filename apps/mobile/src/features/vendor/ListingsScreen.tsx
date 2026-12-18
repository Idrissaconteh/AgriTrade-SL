import { router, useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { FlatList, RefreshControl, ScrollView, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { cropNameOf, type ListingStatus, type OwnerListing } from "@/api/vendor";
import { Button } from "@/components/Button";
import { Card } from "@/components/Card";
import { Chip } from "@/components/Chip";
import { EmptyState, ErrorState, SkeletonList } from "@/components/States";
import { Text } from "@/components/Text";
import { FreshnessBadge, Photo } from "@/features/browse/parts";
import { useApi } from "@/hooks/useApi";
import { money } from "@/lib/format";
import { t } from "@/lib/strings";
import { colors, space } from "@/theme/tokens";
import { ListingStatusBadge, optionUnit, qty } from "./parts";

type Filter = "all" | ListingStatus;
const FILTERS: Filter[] = ["all", "active", "draft", "paused", "sold_out", "expired"];

export function ListingRow({ l }: { l: OwnerListing }) {
  return (
    <Card onPress={() => router.push(`/vendor/listing/${l.id}` as never)} label={`${cropNameOf(l)}, ${t.vendor.status[l.status]}`} style={{ flexDirection: "row", gap: space.md }}>
      <View style={{ width: 92 }}><Photo path={l.photos[0]?.thumbUrl} aspect={1} radiusSize={16} /></View>
      <View style={{ flex: 1, gap: space.xs, justifyContent: "center" }}>
        <Text variant="bodyStrong" numberOfLines={1}>{cropNameOf(l)}</Text>
        <View style={{ flexDirection: "row", gap: space.xs, flexWrap: "wrap" }}>
          <ListingStatusBadge status={l.status} />
          {l.status === "active" ? <FreshnessBadge label={l.freshness.label} daysLeft={l.freshness.daysLeft} /> : null}
        </View>
        {l.options.slice(0, 2).map((o) => (
          <Text key={o.id} variant="small">{money(o.priceMinor)} / {optionUnit(o)} · <Text variant="muted">{qty(o.quantityAvailable)} left</Text></Text>
        ))}
        {l.options.length > 2 ? <Text variant="caption">+{l.options.length - 2} more</Text> : null}
      </View>
    </Card>
  );
}

/** The vendor's produce: filter by status, tap one to manage it, or add something new. */
export function ListingsScreen() {
  const { data, error, loading, refreshing, reload } = useApi<{ items: OwnerListing[] }>("/listings/mine");
  const [filter, setFilter] = useState<Filter>("all");
  useFocusEffect(useCallback(() => { reload(); }, [reload]));
  const all = (data?.items ?? []).filter((l) => l.status !== "removed");
  const rows = filter === "all" ? all : all.filter((l) => l.status === filter);

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.bg }} edges={["top", "left", "right"]}>
      <FlatList
        data={rows}
        keyExtractor={(l) => l.id}
        renderItem={({ item }) => <ListingRow l={item} />}
        ItemSeparatorComponent={() => <View style={{ height: space.md }} />}
        contentContainerStyle={{ padding: space.lg, flexGrow: 1 }}
        showsVerticalScrollIndicator={false}
        ListHeaderComponent={
          <View style={{ gap: space.lg, marginBottom: space.lg }}>
            <Text variant="h1">{t.vendor.listingsTitle}</Text>
            <Button title={t.vendor.addListing} icon="plus" onPress={() => router.push("/vendor/new-listing" as never)} />
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space.sm }}>
              {FILTERS.map((f) => <Chip key={f} label={f === "all" ? t.vendor.filterAll : t.vendor.status[f]} selected={filter === f} onPress={() => setFilter(f)} />)}
            </ScrollView>
          </View>
        }
        ListEmptyComponent={
          loading ? <SkeletonList count={2} />
            : error && !data ? <ErrorState error={error} onRetry={reload} />
            : <EmptyState icon="sprout" title={t.vendor.noListingsTitle} text={t.vendor.noListingsText} actionLabel={t.vendor.addListing} onAction={() => router.push("/vendor/new-listing" as never)} />
        }
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={reload} tintColor={colors.primary} colors={[colors.primary]} />}
      />
    </SafeAreaView>
  );
}
