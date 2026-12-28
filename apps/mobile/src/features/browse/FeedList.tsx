import { useCallback, type ReactElement } from "react";
import { ActivityIndicator, FlatList, RefreshControl, View } from "react-native";

import type { FeedItem, FeedPage } from "@/api/browse";
import { Chip } from "@/components/Chip";
import type { IconName } from "@/components/Icon";
import { EmptyState, ErrorState, Skeleton } from "@/components/States";
import { Text } from "@/components/Text";
import { useFeedList } from "@/hooks/useFeedList";
import { t } from "@/lib/strings";
import { colors, space } from "@/theme/tokens";
import { ListingCard, PromoCard } from "./cards";

const FILTER_NAMES: Record<string, string> = {
  category: "kind of produce", freshness: "freshness", unit: "how it is sold", minPrice: "lowest price", maxPrice: "highest price", district: "where",
  minRating: "rating", topSeller: "Top Seller", verified: "Verified", q: "search words", province: "province",
};

/**
 * The shared list of produce cards (Home, Search, a store's produce). Paged with the server cursor; pull to refresh;
 * all five states: loading skeleton, empty, error with retry, no connection (inside the error), and a quiet end.
 */
export function FeedList({ load, listKey, header, footer, filtersOn, onClearFilters, onRemoveFilter, emptyIcon }: {
  load: (cursor: string | null) => Promise<FeedPage>;
  /** changes whenever the filters or search change, so the list starts again */
  listKey: string;
  header?: ReactElement | null;
  footer?: ReactElement | null;
  filtersOn?: boolean;
  onClearFilters?: () => void;
  onRemoveFilter?: (serverName: string) => void;
  emptyIcon?: IconName;
}) {
  const feed = useFeedList(load, listKey);
  type Row = FeedItem | { type: "spacer" };
  const render = useCallback(({ item }: { item: Row }) => (item.type === "spacer" ? <View style={{ flex: 1 }} /> : item.type === "promo" ? <PromoCard promo={item} /> : <ListingCard card={item} />), []);
  // an odd last card would stretch across the whole row, so a blank cell keeps it the same width as the others
  const data: Row[] = feed.items.length % 2 === 1 ? [...feed.items, { type: "spacer" }] : feed.items;

  let body: ReactElement | null = null;
  if (feed.loading) {
    body = (
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space.md }}>
        {[0, 1, 2, 3].map((i) => <View key={i} style={{ width: "47.5%", gap: space.sm }}><Skeleton height={150} /><Skeleton height={16} width="70%" /><Skeleton height={14} width="50%" /></View>)}
      </View>
    );
  }
  else if (feed.error && feed.items.length === 0) body = <ErrorState error={feed.error} onRetry={feed.reload} />;
  else if (feed.items.length === 0) {
    body = (
      <View style={{ gap: space.md }}>
        <EmptyState icon={emptyIcon ?? "leaf"} title={t.feed.emptyTitle} text={filtersOn ? t.feed.emptyFilteredText : t.feed.emptyText} actionLabel={filtersOn ? t.feed.clearFilters : t.common.refresh} onAction={filtersOn ? onClearFilters : feed.reload} />
        {feed.suggestions?.length && onRemoveFilter ? (
          <View style={{ gap: space.sm, paddingHorizontal: space.lg }}>
            <Text variant="label">{t.feed.youMayRemove}</Text>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space.sm }}>
              {feed.suggestions.map((s) => <Chip key={s.remove} label={`${FILTER_NAMES[s.remove] ?? s.remove} (${s.count})`} onPress={() => onRemoveFilter(s.remove)} />)}
            </View>
          </View>
        ) : null}
      </View>
    );
  }

  return (
    <FlatList
      data={data}
      keyExtractor={(i) => (i.type === "spacer" ? "spacer" : i.type === "promo" ? `p-${i.promoId}` : i.id)}
      renderItem={render}
      numColumns={2}
      columnWrapperStyle={{ gap: space.md }}
      ItemSeparatorComponent={() => <View style={{ height: space.md }} />}
      contentContainerStyle={{ padding: space.lg, gap: 0, flexGrow: 1 }}
      showsVerticalScrollIndicator={false}
      ListHeaderComponent={<View style={{ gap: space.md, marginBottom: space.md }}>{header}{feed.error && feed.items.length > 0 ? <ErrorState error={feed.error} onRetry={feed.reload} /> : null}</View>}
      ListEmptyComponent={body ?? undefined}
      ListFooterComponent={<View>{footer}{
        feed.items.length ? (
          <View style={{ paddingVertical: space.xl, alignItems: "center", gap: space.sm }}>
            {feed.loadingMore ? <ActivityIndicator color={colors.primary} /> : feed.moreError ? <ErrorState error={feed.moreError} onRetry={feed.loadMore} /> : !feed.hasMore ? <Text variant="muted">{t.feed.endOfList}</Text> : null}
          </View>
        ) : undefined
      }</View>}
      onEndReachedThreshold={0.6}
      onEndReached={feed.loadMore}
      refreshControl={<RefreshControl refreshing={feed.refreshing} onRefresh={feed.reload} tintColor={colors.primary} colors={[colors.primary]} />}
      keyboardShouldPersistTaps="handled"
    />
  );
}
