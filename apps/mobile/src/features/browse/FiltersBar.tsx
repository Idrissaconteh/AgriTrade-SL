import { View } from "react-native";

import { activeFilterCount, type FeedFilters } from "@/api/browse";
import { Button, IconButton } from "@/components/Button";
import { t } from "@/lib/strings";
import { space } from "@/theme/tokens";

/** The round Filters button with a count on it, and a quick way to clear. */
export function FiltersButton({ filters, onOpen }: { filters: FeedFilters; onOpen: () => void }) {
  const n = activeFilterCount(filters);
  return <IconButton icon="filters" tone="dark" label={n ? `${t.feed.filters}, ${n} on` : t.feed.filters} onPress={onOpen} badge={n || undefined} size={52} />;
}

/** Shown under the search box while any filter is on. */
export function FiltersBar({ filters, onOpen, onClear }: { filters: FeedFilters; onOpen: () => void; onClear: () => void }) {
  const n = activeFilterCount(filters);
  if (!n) return null;
  return (
    <View style={{ flexDirection: "row", gap: space.sm, alignItems: "center" }}>
      <Button title={`${t.feed.filters} (${n})`} icon="filters" variant="soft" compact onPress={onOpen} style={{ minHeight: 44 }} />
      <Button title={t.feed.clearFilters} variant="link" onPress={onClear} />
    </View>
  );
}
