import { router, useLocalSearchParams } from "expo-router";
import { useCallback, useState } from "react";
import { FlatList, RefreshControl, StyleSheet, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { emptyFilters, getStoreFeed, getStoreRatings, type RatingRow, type StoreBanner } from "@/api/browse";
import { blockStore } from "@/api/account";
import { Button } from "@/components/Button";
import { Avatar } from "@/components/Avatar";
import { Badge } from "@/components/Chip";
import { Card } from "@/components/Card";
import { Icon } from "@/components/Icon";
import { Segmented } from "@/features/orders/OrdersScreen";
import { ConfirmSheet } from "@/components/ConfirmSheet";
import { ReportSheet } from "@/features/account/ReportSheet";
import { Header } from "@/components/Header";
import { Banner, EmptyState, ErrorState, errorMessage, SkeletonList } from "@/components/States";
import { Text } from "@/components/Text";
import { useApi } from "@/hooks/useApi";
import { dateTime } from "@/lib/format";
import { goBack } from "@/lib/navigation";
import { useSession } from "@/session/SessionProvider";
import { t } from "@/lib/strings";
import { colors, radius, space } from "@/theme/tokens";
import { FeedList } from "./FeedList";
import { StarRow, Stars, TrustTags } from "./parts";
import { OpenStreetMapPreview } from "@/components/OpenStreetMapPreview";

function Ratings({ storeId }: { storeId: string }) {
  const { isGuest } = useSession();
  const { data, error, loading, reload } = useApi<{ items: RatingRow[]; next: string | null }>(`/stores/${storeId}/ratings`);
  const [more, setMore] = useState<{ items: RatingRow[]; next: string | null } | null>(null);
  const [busy, setBusy] = useState(false);
  const [reportId, setReportId] = useState<string | null>(null);
  const [sent, setSent] = useState<string[]>([]);
  const rows = [...(data?.items ?? []), ...(more?.items ?? [])];
  const next = more ? more.next : data?.next;

  async function loadMore() {
    if (!next || busy) return;
    setBusy(true);
    try {
      const r = await getStoreRatings(storeId, next);
      setMore({ items: [...(more?.items ?? []), ...r.items], next: r.next });
    } catch { /* the Retry below handles it */ }
    setBusy(false);
  }

  if (loading) return <View style={{ padding: space.lg }}><SkeletonList count={2} /></View>;
  if (error && !data) return <ErrorState error={error} onRetry={reload} />;
  return (
    <>
    <FlatList
      data={rows}
      keyExtractor={(r) => r.id}
      contentContainerStyle={{ padding: space.lg, gap: space.md, flexGrow: 1 }}
      ListEmptyComponent={<EmptyState icon="star" title={t.store.noRatings} text={t.store.noRatingsText} />}
      refreshControl={<RefreshControl refreshing={false} onRefresh={() => { setMore(null); reload(); }} tintColor={colors.primary} colors={[colors.primary]} />}
      onEndReached={loadMore}
      onEndReachedThreshold={0.5}
      renderItem={({ item }) => (
        <Card>
          <View style={{ flexDirection: "row", alignItems: "center", gap: space.md }}>
            <Avatar name={item.buyerName} size={40} />
            <View style={{ flex: 1 }}>
              <Text variant="bodyStrong">{item.buyerName}</Text>
              <Text variant="caption">{dateTime(item.createdAt)}</Text>
            </View>
            <StarRow value={item.stars} />
          </View>
          {item.comment ? <Text variant="body">{item.comment}</Text> : null}
          {item.reply ? <View style={{ padding: space.md, borderRadius: radius.md, backgroundColor: colors.surfaceAlt, gap: 2 }}><Text variant="label">{t.store.reply}</Text><Text variant="small">{item.reply.text}</Text></View> : null}
          {sent.includes(item.id) ? <Text variant="muted">{t.account.reportDone}</Text> : <Button title={t.account.reportRating} variant="link" onPress={() => (isGuest ? router.push("/login" as never) : setReportId(item.id))} />}
        </Card>
      )}
    />
    {reportId ? <ReportSheet targetType="rating" targetId={reportId} onClose={() => setReportId(null)} onSent={() => setSent((x) => [...x, reportId])} /> : null}
    </>
  );
}

/** A store: its banner (rating, Verified, Top Seller) and two tabs, Produce and Ratings. */
export function StoreScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const [tab, setTab] = useState<"produce" | "ratings">("produce");
  const { data, error, loading } = useApi<{ store: StoreBanner }>(id ? `/stores/${id}` : null);
  const load = useCallback((cursor: string | null) => getStoreFeed(id, emptyFilters, cursor), [id]);
  const s = data?.store;
  const { isGuest } = useSession();
  const [reporting, setReporting] = useState(false);
  const [reported, setReported] = useState(false);
  const [blocking, setBlocking] = useState(false);
  const needAccount = (fn: () => void) => () => (isGuest ? router.push("/login" as never) : fn()); // report and block need an account
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<unknown>(null);
  async function block() {
    setBusy(true); setProblem(null);
    try { await blockStore(id); setBlocking(false); goBack(); } catch (e) { setProblem(e); setBusy(false); setBlocking(false); }
  }

  if (loading) return <SafeAreaView style={{ flex: 1, backgroundColor: colors.bg, padding: space.lg }}><Header /><SkeletonList count={2} /></SafeAreaView>;
  if (error && !s) {
    return (
      <SafeAreaView style={{ flex: 1, backgroundColor: colors.bg, padding: space.lg }}>
        <Header />
        <EmptyState icon="store" title={t.store.notFound} actionLabel={t.common.back} onAction={() => goBack()} />
      </SafeAreaView>
    );
  }
  if (!s) return null;
  const banner = (
    <View style={{ gap: space.lg }}>
      <Card style={{ gap: space.md, alignItems: "center", paddingVertical: space.xl }}>
        <Avatar name={s.name} size={72} tone="solid" />
        <View style={{ alignItems: "center", gap: 4 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
            <Text variant="h2" style={{ textAlign: "center" }}>{s.name}</Text>
            {s.verified ? <Icon name="verified" size={20} color={colors.primary} strong /> : null}
          </View>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
            <Icon name="pin" size="sm" color={colors.muted} />
            <Text variant="muted">{s.district}</Text>
          </View>
        </View>
        <Stars rating={s.rating} />
        <TrustTags store={s} />
        <View style={{ flexDirection: "row", gap: space.sm, alignSelf: "stretch" }}>
          <View style={styles.stat}><Text variant="bodyStrong">{String(s.completedSales)}</Text><Text variant="caption">{t.store.sales}</Text></View>
          <View style={styles.stat}><Text variant="bodyStrong">{new Date(s.memberSince).toLocaleDateString(undefined, { month: "short", year: "numeric" })}</Text><Text variant="caption">{t.store.memberSince}</Text></View>
        </View>
        <View style={{ flexDirection: "row", gap: space.sm, flexWrap: "wrap", justifyContent: "center" }}>
          {s.offersPickup ? <Badge icon="store" label="Pick up in person" tone="good" /> : null}
          {s.offersDelivery ? <Badge icon="truck" label="Delivers to you" tone="good" /> : null}
        </View>
        {s.description ? <Text variant="body" style={{ color: colors.muted, textAlign: "center" }}>{s.description}</Text> : null}
        {s.location ? <OpenStreetMapPreview latitude={s.location.latitude} longitude={s.location.longitude} label={s.location.label} /> : <Text variant="caption" style={{ color: colors.muted, textAlign: "center" }}>The store location will appear after it has been verified.</Text>}
      </Card>
      {problem ? <Banner tone="error" text={errorMessage(problem)} /> : null}
      {reported ? <Banner tone="success" text={t.account.reportDone} /> : null}
      <View style={{ flexDirection: "row", gap: space.lg, justifyContent: "center" }}>
        {reported ? null : <Button title={t.account.report} icon="flag" variant="link" onPress={needAccount(() => setReporting(true))} />}
        <Button title={t.account.block} icon="block" variant="link" onPress={needAccount(() => setBlocking(true))} />
      </View>
      {reporting ? <ReportSheet targetType="vendor" targetId={id} onClose={() => setReporting(false)} onSent={() => setReported(true)} /> : null}
      <ConfirmSheet visible={blocking} title={t.account.blockTitle} consequence={t.account.blockText} confirmLabel={t.account.block} danger busy={busy} onConfirm={block} onCancel={() => setBlocking(false)} />
    </View>
  );
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.bg }} edges={["top", "left", "right"]}>
      <View style={{ paddingHorizontal: space.lg }}><Header title={s.name} /></View>
      {tab === "produce" ? (
        <FeedList
          load={load}
          listKey={`store-${id}`}
          emptyIcon="carrot"
          header={<View style={{ gap: space.md }}>{banner}<Tabs tab={tab} setTab={setTab} /></View>}
        />
      ) : (
        <>
          <View style={{ paddingHorizontal: space.lg, gap: space.md }}>{banner}<Tabs tab={tab} setTab={setTab} /></View>
          <Ratings storeId={id} />
        </>
      )}
    </SafeAreaView>
  );
}

function Tabs({ tab, setTab }: { tab: "produce" | "ratings"; setTab: (t: "produce" | "ratings") => void }) {
  return <Segmented value={tab} onChange={setTab} items={[["produce", t.store.produce], ["ratings", t.store.ratings]]} />;
}

const styles = StyleSheet.create({
  stat: { flex: 1, alignItems: "center", gap: 2, padding: space.md, borderRadius: radius.md, backgroundColor: colors.surfaceAlt },
});
