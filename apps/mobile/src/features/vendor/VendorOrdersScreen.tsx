import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { useCallback, useState } from "react";
import { FlatList, Linking, RefreshControl, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { fulfilOrder } from "@/api/vendor";
import { ApiError } from "@/api/client";
import { getOrder, type OrderView } from "@/api/orders";
import { Avatar } from "@/components/Avatar";
import { Button } from "@/components/Button";
import { Card } from "@/components/Card";
import { ConfirmSheet } from "@/components/ConfirmSheet";
import { Header } from "@/components/Header";
import { Icon } from "@/components/Icon";
import { Screen } from "@/components/Screen";
import { Banner, EmptyState, errorMessage, ErrorState, SkeletonList } from "@/components/States";
import { Text } from "@/components/Text";
import { ReportSheet } from "@/features/account/ReportSheet";
import { Segmented } from "@/features/orders/OrdersScreen";
import { ItemLine, OrderStatusBadge, ProgressTrack, Timeline } from "@/features/orders/parts";
import { useApi } from "@/hooks/useApi";
import { ago, dateTime, money } from "@/lib/format";
import { goBack } from "@/lib/navigation";
import { t } from "@/lib/strings";
import { colors, space } from "@/theme/tokens";

type Tab = "todo" | "progress" | "past";
const bucket = (o: OrderView): Tab => (o.status === "paid" ? "todo" : ["fulfilled", "disputed", "refund_pending", "paid_needs_review", "pending_payment"].includes(o.status) ? "progress" : "past");

/** The vendor's Orders tab: what to hand over first, then what is in progress, then past orders. */
export function VendorOrdersScreen() {
  const { data, error, loading, refreshing, reload } = useApi<{ items: OrderView[] }>("/orders?as=vendor");
  const [tab, setTab] = useState<Tab>("todo");
  useFocusEffect(useCallback(() => { reload(); }, [reload]));
  const rows = (data?.items ?? []).filter((o) => bucket(o) === tab).filter((o) => o.status !== "pending_payment");
  const toDo = (data?.items ?? []).filter((o) => bucket(o) === "todo").length;

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.bg }} edges={["top", "left", "right"]}>
      <FlatList
        data={rows}
        keyExtractor={(o) => o.id}
        ItemSeparatorComponent={() => <View style={{ height: space.md }} />}
        contentContainerStyle={{ padding: space.lg, flexGrow: 1 }}
        showsVerticalScrollIndicator={false}
        ListHeaderComponent={
          <View style={{ gap: space.lg, marginBottom: space.lg }}>
            <Text variant="h1">{t.vendor.ordersTitle}</Text>
            <Segmented value={tab} onChange={setTab} items={[["todo", toDo ? `${t.vendor.tabToDo} (${toDo})` : t.vendor.tabToDo], ["progress", t.vendor.tabProgress], ["past", t.vendor.tabPast]]} />
          </View>
        }
        renderItem={({ item: o }) => (
          <Card onPress={() => router.push(`/vendor/order/${o.id}` as never)} label={`${o.items.map((i) => i.cropName).join(", ")}, ${t.orders.status[o.status]}`}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: space.md }}>
              <View style={{ width: 46, height: 46, borderRadius: 23, backgroundColor: colors.primarySoft, alignItems: "center", justifyContent: "center" }}>
                <Icon name={o.fulfilment.method === "delivery" ? "truck" : "box"} color={colors.primary} strong />
              </View>
              <View style={{ flex: 1 }}>
                <Text variant="bodyStrong" numberOfLines={1}>{o.items.map((i) => i.cropName).join(", ")}</Text>
                <Text variant="muted">{o.fulfilment.method === "delivery" ? "Deliver to the buyer" : "Buyer collects"} · {ago(o.paidAt ?? o.createdAt)}</Text>
              </View>
              <Text variant="priceSm">{money(o.totalMinor)}</Text>
            </View>
            <OrderStatusBadge status={o.status} />
          </Card>
        )}
        ListEmptyComponent={loading ? <SkeletonList count={2} /> : error && !data ? <ErrorState error={error} onRetry={reload} /> : <EmptyState icon="box" title={tab === "todo" ? t.vendor.emptyToDo : "Nothing here"} text={tab === "todo" ? t.vendor.toHandOverNone : undefined} />}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={reload} tintColor={colors.primary} colors={[colors.primary]} />}
      />
    </SafeAreaView>
  );
}

/** One order from the vendor's side: items, the buyer's contact and address (after payment), what you earn, and "I handed it over". */
export function VendorOrderScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const [order, setOrder] = useState<OrderView | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [msg, setMsg] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [reportBuyer, setReportBuyer] = useState(false);
  const [reported, setReported] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => { try { setOrder((await getOrder(id)).order); setError(null); } catch (e) { setError(e); } }, [id]);
  useFocusEffect(useCallback(() => { load(); }, [load]));

  async function handOver() {
    setBusy(true); setMsg(null);
    try { setOrder((await fulfilOrder(id)).order); setMsg({ tone: "success", text: t.vendor.handedOver }); } catch (e) { setMsg({ tone: "error", text: errorMessage(e) }); }
    setConfirm(false); setBusy(false);
  }

  if (!order && !error) return <Screen><Header /><SkeletonList count={2} /></Screen>;
  if (!order) return <Screen><Header />{error instanceof ApiError && error.code === "NOT_FOUND" ? <EmptyState icon="box" title="Order not found" actionLabel={t.common.back} onAction={() => goBack()} /> : <ErrorState error={error} onRetry={load} />}</Screen>;

  const e = order.earnings;
  const f = order.fulfilment;
  const delivery = f.method === "delivery";
  return (
    <Screen onRefresh={load} footer={order.status === "paid" ? <Button title={t.vendor.handover} icon="check-circle" onPress={() => setConfirm(true)} /> : undefined}>
      <Header title="Order" />
      <View style={{ gap: space.sm }}>
        <Text variant="h1">{order.items.map((i) => i.cropName).join(", ")}</Text>
        <View style={{ flexDirection: "row", alignItems: "center", gap: space.sm }}>
          <OrderStatusBadge status={order.status} />
          <Text variant="muted">{dateTime(order.createdAt)}</Text>
        </View>
      </View>
      {["paid", "fulfilled", "completed", "disputed", "refund_pending"].includes(order.status) ? <Card><ProgressTrack status={order.status} /></Card> : null}
      {msg ? <Banner tone={msg.tone} text={msg.text} /> : null}
      {order.status === "fulfilled" ? <Banner tone="info" text={t.vendor.waitingBuyer} /> : null}

      <Card>
        <Text variant="h2">Items</Text>
        {order.items.map((i, k) => <ItemLine key={k} name={i.cropName} unit={i.unit.code === "set" && i.piecesPerSet ? t.listing.setOf(i.piecesPerSet) : i.unit.name.toLowerCase()} qty={i.quantity} total={money(i.lineTotalMinor)} />)}
      </Card>

      <Card>
        <View style={{ flexDirection: "row", alignItems: "center", gap: space.md }}>
          <View style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: colors.primarySoft, alignItems: "center", justifyContent: "center" }}>
            <Icon name={delivery ? "truck" : "store"} color={colors.primary} strong />
          </View>
          <View style={{ flex: 1 }}>
            <Text variant="caption">{t.orders.handover}</Text>
            <Text variant="bodyStrong">{delivery ? "You deliver to the buyer" : "Buyer collects in person"}</Text>
          </View>
        </View>
        {delivery ? (
          f.address ? (
            <View style={{ gap: 2 }}>
              <Text variant="body">{f.address}</Text>
              {f.deliveryDistrict ? <Text variant="muted">{f.deliveryDistrict}</Text> : null}
            </View>
          ) : <Text variant="muted">The address shows here once the buyer has paid.</Text>
        ) : null}
        {f.note ? <Text variant="muted">Note: {f.note}</Text> : null}
      </Card>

      {e ? (
        <Card>
          <Text variant="h2">What you earn</Text>
          <ItemLine name={t.vendor.saleAmount} unit="" qty={1} total={money(e.saleMinor)} />
          {e.deliveryMinor ? <ItemLine name="Delivery fee" unit="" qty={1} total={money(e.deliveryMinor)} /> : null}
          <ItemLine name={t.vendor.ourFee} unit="" qty={1} total={`-${money(e.platformFeeMinor)}`} />
          {e.monimeFeeMinor ? <ItemLine name={t.vendor.monimeFee} unit="" qty={1} total={`-${money(e.monimeFeeMinor)}`} /> : null}
          <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", paddingTop: space.md, borderTopWidth: 1, borderTopColor: colors.border }}>
            <Text variant="title">{t.vendor.youEarn}</Text>
            <Text variant="price">{e.netMinor === null ? "—" : money(e.netMinor)}</Text>
          </View>
        </Card>
      ) : null}

      {order.contact ? (
        <Card>
          <View style={{ flexDirection: "row", alignItems: "center", gap: space.md }}>
            <Avatar name={order.contact.name} size={46} />
            <View style={{ flex: 1 }}>
              <Text variant="caption">{t.vendor.buyer}</Text>
              <Text variant="bodyStrong">{order.contact.name}</Text>
            </View>
          </View>
          {order.contact.phone ? <Button title={`Call ${order.contact.phone}`} icon="phone" variant="soft" onPress={() => Linking.openURL(`tel:${order.contact!.phone}`)} /> : null}
          {order.buyerUserId ? (reported ? <Banner tone="success" text={t.account.reportDone} /> : <Button title={t.account.reportBuyer} icon="flag" variant="link" onPress={() => setReportBuyer(true)} />) : null}
          {reportBuyer && order.buyerUserId ? <ReportSheet targetType="buyer" targetId={order.buyerUserId} onClose={() => setReportBuyer(false)} onSent={() => setReported(true)} /> : null}
        </Card>
      ) : null}

      <Card>
        <Text variant="h2">{t.orders.timeline}</Text>
        <Timeline rows={order.timeline} />
      </Card>
      <ConfirmSheet visible={confirm} title={t.vendor.handoverTitle} consequence={t.vendor.handoverText} confirmLabel={t.vendor.handover} busy={busy} onConfirm={handOver} onCancel={() => setConfirm(false)} />
    </Screen>
  );
}
