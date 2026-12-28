import { LinearGradient } from "expo-linear-gradient";
import { router, useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import type { NotificationRow } from "@/api/account";
import type { StoreBanner } from "@/api/browse";
import type { OrderView } from "@/api/orders";
import { confirmListing, cropNameOf, salesPath, type Earnings, type OwnerListing, type SalesSummary } from "@/api/vendor";
import { Avatar } from "@/components/Avatar";
import { BarChart } from "@/components/BarChart";
import { Button, IconButton } from "@/components/Button";
import { Badge } from "@/components/Chip";
import { Card } from "@/components/Card";
import { Icon, type IconName } from "@/components/Icon";
import { Screen } from "@/components/Screen";
import { SectionHeader } from "@/components/SectionHeader";
import { Banner, errorMessage, ErrorState, Skeleton } from "@/components/States";
import { Text } from "@/components/Text";
import { Segmented } from "@/features/orders/OrdersScreen";
import { useApi } from "@/hooks/useApi";
import { useOpenedAt } from "@/hooks/useNow";
import { money } from "@/lib/format";
import { t } from "@/lib/strings";
import { useSession } from "@/session/SessionProvider";
import { colors, family, radius, shadow, space } from "@/theme/tokens";
import { optionUnit, qty } from "./parts";

const LOW = 3;           // "few left" starts at 3 units (same rule as the buyer side)
const PROMPT_DAYS = 3;   // the server asks "still available?" after 3 days without a confirmation
const DAY_LETTER = ["S", "M", "T", "W", "T", "F", "S"];

function Stat({ icon, value, label, onPress }: { icon: IconName; value: string; label: string; onPress?: () => void }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={`${label}: ${value}`} onPress={onPress} style={({ pressed }) => [styles.stat, pressed && { opacity: 0.85 }]}>
      <View style={styles.statIcon}><Icon name={icon} size="md" color={colors.primary} strong /></View>
      <Text variant="h2">{value}</Text>
      <Text variant="caption" numberOfLines={1}>{label}</Text>
    </Pressable>
  );
}

function greeting(): string {
  const h = new Date().getHours();
  return h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
}

/** The vendor's home: the money, how sales are going, what needs doing today, and what to look after. */
export function DashboardScreen() {
  const { user, onboarding } = useSession();
  const storeId = onboarding?.store?.id ?? null;
  const [days, setDays] = useState<7 | 30>(7);
  const listings = useApi<{ items: OwnerListing[] }>("/listings/mine?status=active");
  const orders = useApi<{ items: OrderView[] }>("/orders?as=vendor");
  const money_ = useApi<{ balance: Earnings }>("/vendor/balance");
  const sales = useApi<SalesSummary>(salesPath(days));
  const store = useApi<{ store: StoreBanner }>(storeId ? `/stores/${storeId}` : null);
  const notes = useApi<{ items: NotificationRow[]; unread: number }>("/notifications");
  const openedAt = useOpenedAt();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [problem, setProblem] = useState<unknown>(null);
  const [thanks, setThanks] = useState(false);
  const rl = listings.reload; const ro = orders.reload; const rm = money_.reload; const rs = sales.reload; const rst = store.reload; const rn = notes.reload;
  useFocusEffect(useCallback(() => { rl(); ro(); rm(); rs(); rst(); rn(); }, [rl, ro, rm, rs, rst, rn]));

  const live = listings.data?.items ?? [];
  const toDo = (orders.data?.items ?? []).filter((o) => o.status === "paid");
  const low = live.flatMap((l) => l.options.filter((o) => o.status === "active" && o.quantityAvailable <= LOW).map((o) => ({ l, o })));
  const soon = live.filter((l) => l.freshness.label === "sell_soon");
  const ask = live.filter((l) => openedAt - new Date(l.lastConfirmedAt ?? l.publishedAt ?? 0).getTime() > PROMPT_DAYS * 86_400_000);
  const b = money_.data?.balance;
  const first = user?.displayName.split(" ")[0] ?? "";
  const rating = store.data?.store.rating;
  const sr = sales.data;

  async function confirm(id: string) {
    setBusyId(id); setProblem(null);
    try { await confirmListing(id); setThanks(true); rl(); } catch (e) { setProblem(e); }
    setBusyId(null);
  }

  const chart = (sr?.series ?? []).map((d) => ({
    label: days === 7 ? DAY_LETTER[new Date(`${d.date}T00:00:00Z`).getUTCDay()] : String(Number(d.date.slice(8))),
    value: d.salesMinor,
  }));

  return (
    <Screen onRefresh={() => { rl(); ro(); rm(); rs(); rst(); rn(); }} gap={space.xl}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: space.md }}>
        <Avatar name={onboarding?.store?.name ?? user?.displayName ?? "?"} size={48} tone="solid" />
        <View style={{ flex: 1 }}>
          <Text variant="small" style={{ color: colors.muted }}>{greeting()}{first ? `, ${first}` : ""}</Text>
          <Text variant="title" numberOfLines={1}>{onboarding?.store?.name ?? t.vendor.dashboardTitle}</Text>
        </View>
        <IconButton icon="bell" label={notes.data?.unread ? `Notifications, ${notes.data.unread} new` : "Notifications"} badge={notes.data?.unread || undefined} onPress={() => router.push("/notifications" as never)} />
      </View>

      {problem ? <Banner tone="error" text={errorMessage(problem)} /> : null}
      {thanks ? <Banner tone="success" text="Thanks. Buyers see it is still available." /> : null}
      {onboarding?.store && onboarding.store.status !== "active" ? <Banner tone="warning" text={t.vendor.storeStatus[onboarding.store.status]} /> : null}

      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.md }}>
        {[
          { title: 'My Products', icon: 'sprout' as const, href: '/(vendor)/listings' },
          { title: 'New Orders', icon: 'orders' as const, href: '/(vendor)/orders' },
          { title: 'Store Management', icon: 'store' as const, href: '/(vendor)/store' },
          { title: 'Messages & Notices', icon: 'mail' as const, href: '/vendor/messages' },
          { title: 'AI Assistance', icon: 'help' as const, href: '/assistant' },
          { title: 'Switch to Buying', icon: 'cart' as const, href: '/(vendor)/profile' },
        ].map((action) => <Pressable key={action.href} accessibilityRole="button" accessibilityLabel={action.title} onPress={() => router.push(action.href as never)} style={({ pressed }) => ({ flexGrow: 1, flexBasis: '45%', minHeight: 96, padding: space.md, borderRadius: radius.lg, backgroundColor: pressed ? colors.primarySoft : colors.surface, borderWidth: 1, borderColor: colors.border, gap: space.sm })}><Icon name={action.icon} color={colors.primary} size="lg" /><Text variant="bodyStrong">{action.title}</Text></Pressable>)}
      </View>

      <LinearGradient colors={[colors.primary, colors.ink]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.balance}>
        <Text variant="small" style={{ color: "#B9D6C4" }}>{t.vendor.available}</Text>
        {money_.loading ? <Skeleton height={40} width={180} /> : !b ? <Text style={{ color: colors.onPrimary }}>Balance unavailable</Text> : (
          <Text style={styles.balanceAmount} accessibilityLabel={`${t.vendor.available}: ${money(b.availableMinor)}`}>{money(b.availableMinor)}</Text>
        )}
        {b && (b.pendingMinor > 0 || b.inProgressMinor > 0) ? (
          <View style={{ flexDirection: "row", gap: space.sm, flexWrap: "wrap" }}>
            {b.pendingMinor > 0 ? <View style={styles.pill}><Icon name="clock" size="sm" color="#E6F2EA" /><Text variant="caption" style={{ color: "#E6F2EA" }}>{money(b.pendingMinor)} pending</Text></View> : null}
            {b.inProgressMinor > 0 ? <View style={styles.pill}><Icon name="refresh" size="sm" color="#E6F2EA" /><Text variant="caption" style={{ color: "#E6F2EA" }}>{money(b.inProgressMinor)} being paid out</Text></View> : null}
          </View>
        ) : null}
        <View style={{ flexDirection: "row", gap: space.md, marginTop: space.sm }}>
          <Button title="Wallet" icon="wallet" variant="glass" onPress={() => router.push("/vendor/earnings" as never)} style={{ flex: 1, minHeight: 50, paddingHorizontal: space.sm }} />
          <Button title="Add produce" icon="plus" variant="gold" onPress={() => router.push("/vendor/new-listing" as never)} style={{ flex: 1, minHeight: 50, paddingHorizontal: space.sm }} />
        </View>
      </LinearGradient>
      {money_.error ? <Banner tone="warning" text="Could not refresh balance." actionLabel="Retry" onAction={money_.reload} /> : null}
      {listings.error ? <Banner tone="warning" text="Could not refresh your produce." actionLabel="Retry" onAction={listings.reload} /> : null}

      <View style={{ flexDirection: "row", gap: space.sm }}>
        <Stat icon="truck" value={orders.data ? String(toDo.length) : "—"} label="To hand over" onPress={() => router.navigate("/(vendor)/orders" as never)} />
        <Stat icon="sprout" value={listings.data ? String(live.length) : "—"} label="For sale" onPress={() => router.navigate("/(vendor)/listings" as never)} />
        <Stat icon="star" value={rating ? rating.average.toFixed(1) : "—"} label={rating ? `${rating.count} ${rating.count === 1 ? "rating" : "ratings"}` : "No ratings"} onPress={() => router.navigate("/(vendor)/store" as never)} />
      </View>

      <View style={{ gap: space.md }}>
        <SectionHeader title={toDo.length ? `${t.vendor.toHandOver} (${toDo.length})` : t.vendor.toHandOver} action={toDo.length ? "See all" : undefined} onAction={() => router.navigate("/(vendor)/orders" as never)} />
        {orders.loading ? <Skeleton height={80} /> : orders.error ? <ErrorState error={orders.error} onRetry={orders.reload} /> : toDo.length === 0 ? (
          <Card style={{ flexDirection: "row", alignItems: "center", gap: space.md }}>
            <View style={styles.statIcon}><Icon name="check-circle" size="md" color={colors.primary} strong /></View>
            <Text variant="body" style={{ flex: 1, color: colors.muted }}>{t.vendor.toHandOverNone}</Text>
          </Card>
        ) : toDo.slice(0, 3).map((o) => (
          <Card key={o.id} onPress={() => router.push(`/vendor/order/${o.id}` as never)} label={`${o.items.map((i) => i.cropName).join(", ")}, ${money(o.totalMinor)}`}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: space.md }}>
              <View style={styles.statIcon}><Icon name={o.fulfilment.method === "delivery" ? "truck" : "box"} size="md" color={colors.primary} strong /></View>
              <View style={{ flex: 1 }}>
                <Text variant="bodyStrong" numberOfLines={1}>{o.items.map((i) => i.cropName).join(", ")}</Text>
                <Text variant="muted">{o.fulfilment.method === "delivery" ? "Deliver to the buyer" : "Buyer collects"}</Text>
              </View>
              <Text variant="priceSm">{money(o.totalMinor)}</Text>
            </View>
          </Card>
        ))}
      </View>

      {ask.length || low.length || soon.length ? (
        <View style={{ gap: space.md }}>
          <SectionHeader title="Needs your attention" />
          {ask.slice(0, 3).map((l) => (
            <Card key={l.id}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: space.md }}>
                <View style={[styles.statIcon, { backgroundColor: colors.warningBg }]}><Icon name="help" size="md" color={colors.warning} strong /></View>
                <View style={{ flex: 1 }}>
                  <Text variant="bodyStrong" numberOfLines={1}>{cropNameOf(l)}</Text>
                  <Text variant="muted">{t.vendor.stillAvailable}</Text>
                </View>
                <Button title="Yes" variant="soft" compact onPress={() => confirm(l.id)} loading={busyId === l.id} style={{ minHeight: 44, paddingHorizontal: space.xl }} accessibilityLabel={`${t.vendor.yesStillAvailable}: ${cropNameOf(l)}`} />
              </View>
            </Card>
          ))}
          {low.slice(0, 4).map(({ l, o }) => (
            <Card key={o.id} onPress={() => router.push(`/vendor/listing/${l.id}` as never)} label={`${cropNameOf(l)}: ${qty(o.quantityAvailable)} ${optionUnit(o)} left`}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: space.md }}>
                <View style={[styles.statIcon, { backgroundColor: colors.dangerBg }]}><Icon name="warning" size="md" color={colors.danger} strong /></View>
                <View style={{ flex: 1 }}>
                  <Text variant="bodyStrong" numberOfLines={1}>{cropNameOf(l)}</Text>
                  <Text variant="muted">Running low: {qty(o.quantityAvailable)} {optionUnit(o)} left</Text>
                </View>
                <Icon name="chevron-right" color={colors.muted} />
              </View>
            </Card>
          ))}
          {soon.slice(0, 4).map((l) => (
            <Card key={l.id} onPress={() => router.push(`/vendor/listing/${l.id}` as never)} label={`${cropNameOf(l)}: ${t.listing.daysLeft(l.freshness.daysLeft)}`}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: space.md }}>
                <View style={[styles.statIcon, { backgroundColor: colors.warningBg }]}><Icon name="clock" size="md" color={colors.warning} strong /></View>
                <View style={{ flex: 1 }}>
                  <Text variant="bodyStrong" numberOfLines={1}>{cropNameOf(l)}</Text>
                  <Text variant="muted">Sell soon: {t.listing.daysLeft(l.freshness.daysLeft)}</Text>
                </View>
                <Icon name="chevron-right" color={colors.muted} />
              </View>
            </Card>
          ))}
        </View>
      ) : null}

      <Card style={{ gap: space.lg }}>
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: space.md }}>
          <Text variant="h2">Sales</Text>
          <View style={{ width: 150 }}><Segmented value={String(days) as "7" | "30"} onChange={(v) => setDays(v === "7" ? 7 : 30)} items={[["7", "7 days"], ["30", "30 days"]]} /></View>
        </View>
        {sales.loading ? <Skeleton height={150} /> : sales.error && !sr ? <ErrorState error={sales.error} onRetry={sales.reload} /> : sr ? (
          <>
            <View style={{ flexDirection: "row", alignItems: "flex-end", justifyContent: "space-between", gap: space.md }}>
              <View>
                <Text variant="price">{money(sr.totalMinor)}</Text>
                <Text variant="muted">{sr.orders === 0 ? "No sales yet in this period" : `${sr.orders} ${sr.orders === 1 ? "order" : "orders"} · average ${money(sr.averageOrderMinor)}`}</Text>
              </View>
              {sr.changePercent !== null ? <Badge icon={sr.changePercent >= 0 ? "trend-up" : "trend-down"} label={`${sr.changePercent >= 0 ? "+" : ""}${sr.changePercent}%`} tone={sr.changePercent >= 0 ? "good" : "bad"} /> : null}
            </View>
            <BarChart data={chart} summary={`Sales in the last ${days} days: ${money(sr.totalMinor)} from ${sr.orders} orders`} />
          </>
        ) : null}
      </Card>

      <Card onPress={() => router.push("/prices" as never)} label={t.prices.open}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: space.md }}>
          <View style={styles.statIcon}><Icon name="trend-up" size="md" color={colors.primary} strong /></View>
          <View style={{ flex: 1 }}>
            <Text variant="bodyStrong">{t.prices.open}</Text>
            <Text variant="muted">Compare your prices with local markets</Text>
          </View>
          <Icon name="chevron-right" color={colors.muted} />
        </View>
      </Card>

      {listings.data && !listings.error && live.length === 0 ? <Banner tone="info" text={t.vendor.noListingsText} actionLabel={t.vendor.addListing} onAction={() => router.push("/vendor/new-listing" as never)} /> : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  balance: { borderRadius: radius.lg, padding: space.lg, gap: space.sm, ...shadow.md },
  balanceAmount: { fontFamily: family.extrabold, fontSize: 32, lineHeight: 40, color: colors.onPrimary, letterSpacing: -0.5 },
  pill: { flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: space.md, paddingVertical: 6, borderRadius: radius.pill, backgroundColor: "rgba(255,255,255,0.12)" },
  stat: { flex: 1, gap: 4, padding: space.md, borderRadius: radius.lg, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, ...shadow.sm },
  statIcon: { width: 42, height: 42, borderRadius: 21, backgroundColor: colors.primarySoft, alignItems: "center", justifyContent: "center" },
});
