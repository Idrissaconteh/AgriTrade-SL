import { router, useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { FlatList, Pressable, RefreshControl, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { ACTIVE_STATUSES, type OrderView } from "@/api/orders";
import { Avatar } from "@/components/Avatar";
import { GuestGate } from "@/components/GuestGate";
import { Card } from "@/components/Card";
import { Icon } from "@/components/Icon";
import { EmptyState, ErrorState, SkeletonList } from "@/components/States";
import { Text } from "@/components/Text";
import { useApi } from "@/hooks/useApi";
import { ago, money } from "@/lib/format";
import { t } from "@/lib/strings";
import { useSession } from "@/session/SessionProvider";
import { colors, family, radius, space } from "@/theme/tokens";
import { OrderStatusBadge } from "./parts";

/** Two tabs in one soft pill: the selected one is white and raised. */
export function Segmented<T extends string>({ value, onChange, items }: { value: T; onChange: (v: T) => void; items: [T, string][] }) {
  return (
    <View style={{ flexDirection: "row", padding: 4, borderRadius: radius.pill, backgroundColor: colors.skeleton }} accessibilityRole="tablist">
      {items.map(([key, label]) => {
        const on = key === value;
        return (
          <Pressable key={key} accessibilityRole="tab" accessibilityState={{ selected: on }} onPress={() => onChange(key)}
            style={{ flex: 1, minHeight: 44, borderRadius: radius.pill, alignItems: "center", justifyContent: "center", backgroundColor: on ? colors.surface : "transparent" }}>
            <Text variant="small" style={{ fontFamily: on ? family.bold : family.medium, color: on ? colors.text : colors.muted }}>{label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

function OrderRow({ o }: { o: OrderView }) {
  const delivery = o.fulfilment.method === "delivery";
  return (
    <Card onPress={() => router.push(`/order/${o.id}` as never)} label={`${o.store.name}, ${t.orders.status[o.status]}, ${money(o.totalMinor)}`}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: space.md }}>
        <Avatar name={o.store.name} size={46} />
        <View style={{ flex: 1 }}>
          <Text variant="bodyStrong" numberOfLines={1}>{o.store.name}</Text>
          <Text variant="muted" numberOfLines={2}>{o.items.map((i) => i.cropName).join(", ")}</Text>
        </View>
        <Text variant="priceSm" style={{ color: colors.primary, flexShrink: 1 }}>{money(o.totalMinor)}</Text>
      </View>
      <View style={{ flexDirection: "row", justifyContent: "space-between", flexWrap: "wrap", alignItems: "center", gap: space.sm }}>
        <OrderStatusBadge status={o.status} />
        <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
          <Icon name={delivery ? "truck" : "store"} size="sm" color={colors.muted} />
          <Text variant="caption">{delivery ? "Delivery" : "Pickup"} · {ago(o.createdAt)}</Text>
        </View>
      </View>
      {o.status === "pending_payment" || o.status === "fulfilled" ? (
        <View style={{ flexDirection: "row", alignItems: "center", gap: space.sm, padding: space.sm + 2, borderRadius: radius.md, backgroundColor: colors.warningBg }}>
          <Icon name="clock" size="sm" color={colors.warning} />
          <Text variant="small" style={{ color: colors.warning, flex: 1 }}>{o.status === "pending_payment" ? t.orders.next.pending_payment : t.orders.next.fulfilled}</Text>
        </View>
      ) : null}
    </Card>
  );
}

/** The Orders tab: active orders first, then past ones. Tap an order to follow it, pay, confirm or report a problem. */
export function OrdersScreen() {
  const { isGuest } = useSession();
  const { data, error, loading, refreshing, reload } = useApi<{ items: OrderView[] }>(isGuest ? null : "/orders?as=buyer");
  const [tab, setTab] = useState<"active" | "past">("active");
  useFocusEffect(useCallback(() => { reload(); }, [reload]));
  if (isGuest) return <GuestGate icon="orders" title={t.guest.ordersTitle} text={t.guest.ordersText} />;
  const all = data?.items ?? [];
  const rows = all.filter((o) => (ACTIVE_STATUSES.includes(o.status) ? tab === "active" : tab === "past"));

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.bg }} edges={["top", "left", "right"]}>
      <FlatList
        data={rows}
        keyExtractor={(o) => o.id}
        renderItem={({ item }) => <OrderRow o={item} />}
        ItemSeparatorComponent={() => <View style={{ height: space.md }} />}
        contentContainerStyle={{ padding: space.lg, flexGrow: 1 }}
        showsVerticalScrollIndicator={false}
        ListHeaderComponent={
          <View style={{ gap: space.lg, marginBottom: space.lg }}>
            <Text variant="h1">{t.orders.title}</Text>
            <Segmented value={tab} onChange={setTab} items={[["active", t.orders.active], ["past", t.orders.past]]} />
          </View>
        }
        ListEmptyComponent={
          loading ? <SkeletonList count={2} />
            : error && !data ? <ErrorState error={error} onRetry={reload} />
            : tab === "active" ? <EmptyState icon="box" title={t.orders.emptyActive} text={t.orders.emptyActiveText} actionLabel={t.cart.browse} onAction={() => router.navigate("/(buyer)/home" as never)} />
            : <EmptyState icon="list" title={t.orders.emptyPast} />
        }
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={reload} tintColor={colors.primary} colors={[colors.primary]} />}
      />
    </SafeAreaView>
  );
}
