import { useCallback, useState } from "react";
import { router } from "expo-router";
import { View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { activeFilterCount, emptyFilters, feedQueryString, getFeed, withoutFilter, type FeedFilters } from "@/api/browse";
import { Field } from "@/components/Field";
import { Button, IconButton } from "@/components/Button";
import { Text } from "@/components/Text";
import { t } from "@/lib/strings";
import { colors, space } from "@/theme/tokens";
import { FeedList } from "./FeedList";
import { FilterSheet } from "./FilterSheet";
import { FiltersBar, FiltersButton } from "./FiltersBar";

/** The Search tab: type a crop or store name, or use the filters. Results are the same cards as Home. */
export function SearchScreen() {
  const [text, setText] = useState("");
  const [filters, setFilters] = useState<FeedFilters>(emptyFilters);
  const [sheet, setSheet] = useState(false);
  const load = useCallback((cursor: string | null) => getFeed(filters, cursor), [filters]);
  const submit = () => setFilters((f) => ({ ...f, q: text.trim() || undefined }));
  const header = (
    <View style={{ gap: space.md }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.md }}><Text variant="h1" style={{ flex: 1 }}>{t.feed.searchTitle}</Text><IconButton icon="cart" label="Shopping cart" onPress={() => router.navigate('/(buyer)/cart' as never)} /></View>
      <View style={{ flexDirection: "row", gap: space.md, alignItems: "flex-end" }}>
        <View style={{ flex: 1 }}>
          <Field icon="search" label={t.feed.searchPlaceholder} value={text} onChangeText={setText} returnKeyType="search" onSubmitEditing={submit} autoCapitalize="none" placeholder="Tomato, cassava, a store name…" />
        </View>
        <Button title="Search" icon="search" variant="secondary" compact onPress={submit} style={{ minHeight: 52 }} />
        <FiltersButton filters={filters} onOpen={() => setSheet(true)} />
      </View>
      <FiltersBar filters={filters} onOpen={() => setSheet(true)} onClear={() => setFilters((f) => ({ ...emptyFilters, q: f.q }))} />
    </View>
  );
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.bg }} edges={["top", "left", "right"]}>
      <FeedList
        load={load}
        listKey={feedQueryString(filters)}
        header={header}
        filtersOn={activeFilterCount(filters) > 0 || !!filters.q}
        emptyIcon="search"
        onClearFilters={() => { setText(""); setFilters(emptyFilters); }}
        onRemoveFilter={(n) => { if (n === "q") setText(""); setFilters(withoutFilter(filters, n)); }}
      />
      {sheet ? <FilterSheet visible value={filters} onApply={(f) => { setFilters(f); setSheet(false); }} onClose={() => setSheet(false)} /> : null}
    </SafeAreaView>
  );
}
