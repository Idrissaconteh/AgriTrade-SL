import * as ExpoLinking from "expo-linking";
import { useFocusEffect, useLocalSearchParams } from "expo-router";
import * as WebBrowser from "expo-web-browser";
import { useCallback, useEffect, useRef, useState } from "react";
import { AppState, Linking, View } from "react-native";

import { ApiError } from "@/api/client";
import { goBack } from "@/lib/navigation";
import {
  cancelOrder, complainNotFresh, confirmReceived, disputeOrder, getOrder, rateOrder, refreshPayment, startPayment, type OrderView, type PaymentOutcome,
} from "@/api/orders";
import { Avatar } from "@/components/Avatar";
import { Button } from "@/components/Button";
import { Card } from "@/components/Card";
import { Icon } from "@/components/Icon";
import { ConfirmSheet } from "@/components/ConfirmSheet";
import { Field } from "@/components/Field";
import { Header } from "@/components/Header";
import { Screen } from "@/components/Screen";
import { Banner, EmptyState, errorMessage, ErrorState, SkeletonList } from "@/components/States";
import { Text } from "@/components/Text";
import { dateTime, money } from "@/lib/format";
import { t } from "@/lib/strings";
import { colors, radius, space } from "@/theme/tokens";
import { StarRow } from "@/features/browse/parts";
import { FormSheet, HoldTimer, ItemLine, ProgressTrack, STATUS_ICON, StarsInput, Timeline } from "./parts";

function Line({ label, value, good }: { label: string; value: string; good?: boolean }) {
  return (
    <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
      <Text variant="body" style={{ color: colors.muted }}>{label}</Text>
      <Text variant="body" style={good ? { color: colors.success } : undefined}>{value}</Text>
    </View>
  );
}

type Msg = { tone: "success" | "error" | "warning" | "info"; text: string } | null;
const OUTCOME_TEXT: Partial<Record<PaymentOutcome, Msg>> = {
  paid: { tone: "success", text: t.orders.paidThanks },
  pending: { tone: "info", text: t.orders.notReceived },
  cancelled: { tone: "warning", text: t.orders.payCancelled },
  expired: { tone: "warning", text: t.orders.payExpired },
  mismatch: { tone: "warning", text: t.orders.payMismatch },
  needs_review: { tone: "warning", text: t.orders.status.paid_needs_review },
};

/** One order: what it is, where it is now, and what you can do next (pay, cancel, confirm, report, rate). */
export default function OrderScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const [order, setOrder] = useState<OrderView | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [msg, setMsg] = useState<Msg>(null);
  const [paying, setPaying] = useState(false);
  const [checking, setChecking] = useState(false);
  const [sheet, setSheet] = useState<null | "cancel" | "confirm" | "problem" | "notfresh" | "rate">(null);
  const [text, setText] = useState("");
  const [stars, setStars] = useState(0);
  const [busy, setBusy] = useState(false);
  const opened = useRef(false);

  const load = useCallback(async () => {
    try { setOrder((await getOrder(id)).order); setError(null); } catch (e) { setError(e); }
  }, [id]);

  useFocusEffect(useCallback(() => { load(); }, [load]));

  /** Ask the server (which asks Monime) whether the order was paid. */
  const check = useCallback(async () => {
    setChecking(true);
    try {
      const r = await refreshPayment(id);
      setOrder(r.order);
      if (r.outcome !== "unchanged") setMsg(OUTCOME_TEXT[r.outcome] ?? null);
    } catch (e) { setMsg({ tone: "error", text: errorMessage(e) }); }
    setChecking(false);
  }, [id]);

  // coming back to the app (for example from the payment page) checks an unpaid order right away
  useEffect(() => {
    const sub = AppState.addEventListener("change", (s) => { if (s === "active" && order?.status === "pending_payment" && opened.current) check(); });
    return () => sub.remove();
  }, [check, order?.status]);

  /** Back from the payment page: Monime can take a few seconds to confirm, so look again a few times before giving up. */
  async function confirmPayment() {
    setChecking(true);
    try {
      for (let i = 0; i < 6; i++) {
        const r = await refreshPayment(id);
        setOrder(r.order);
        if (r.outcome !== "pending" && r.outcome !== "unchanged") { setMsg(OUTCOME_TEXT[r.outcome] ?? null); break; }
        if (i === 5) setMsg(OUTCOME_TEXT.pending ?? null);
        else await new Promise((res) => setTimeout(res, 2000));
      }
    } catch (e) { setMsg({ tone: "error", text: errorMessage(e) }); }
    setChecking(false);
  }

  async function pay() {
    setPaying(true); setMsg(null);
    try {
      // The payment page closes itself and brings the buyer back here as soon as Monime says it is done.
      const returnTo = ExpoLinking.createURL("pay-done");
      const { payment } = await startPayment(id, returnTo);
      if (!payment.redirectUrl) throw new ApiError("NO_URL", 0, "The payment page is not ready. Please try again.");
      opened.current = true;
      await WebBrowser.openAuthSessionAsync(payment.redirectUrl, returnTo);
      await confirmPayment();
    } catch (e) { setMsg({ tone: "error", text: errorMessage(e) }); }
    setPaying(false);
  }

  async function act(fn: () => Promise<{ order: OrderView } | unknown>, done?: string) {
    setBusy(true); setMsg(null);
    try {
      const r = await fn();
      const o = (r as { order?: OrderView }).order;
      if (o) setOrder(o); else await load();
      if (done) setMsg({ tone: "success", text: done });
      setSheet(null);
    } catch (e) { setMsg({ tone: "error", text: errorMessage(e) }); setSheet(null); }
    setBusy(false);
  }

  if (!order && !error) return <Screen><Header /><SkeletonList count={2} /></Screen>;
  if (!order) {
    if (error instanceof ApiError && error.code === "NOT_FOUND") return <Screen><Header /><EmptyState icon="box" title="Order not found" actionLabel={t.common.back} onAction={() => goBack()} /></Screen>;
    return <Screen><Header /><ErrorState error={error} onRetry={load} /></Screen>;
  }

  const s = order.status;
  const canCancel = s === "pending_payment";
  const showContact = !!order.contact && ["paid", "fulfilled", "completed", "disputed", "refund_pending"].includes(s);
  const delivery = order.fulfilment.method === "delivery";
  const f = order.fulfilment;
  const heroTone = s === "completed" || s === "paid" || s === "fulfilled" ? "good" : s === "pending_payment" || s === "refund_pending" || s === "paid_needs_review" ? "warn" : s === "disputed" || s === "expired" ? "bad" : "neutral";
  const heroBg = heroTone === "good" ? colors.primarySoft : heroTone === "warn" ? colors.warningBg : heroTone === "bad" ? colors.dangerBg : colors.skeleton;
  const heroFg = heroTone === "good" ? colors.primaryDark : heroTone === "warn" ? colors.warning : heroTone === "bad" ? colors.danger : colors.muted;
  return (
    <Screen
      onRefresh={load}
      footer={
        s === "pending_payment" ? (
          <View style={{ gap: space.sm }}>
            <Button title={paying ? t.orders.checking : `${t.orders.pay} · ${money(order.totalMinor)}`} icon="card" onPress={pay} loading={paying} />
            <Button title={t.orders.checkAgain} variant="secondary" onPress={check} loading={checking} />
          </View>
        ) : s === "fulfilled" ? (
          <Button title={t.orders.confirm} icon="check-circle" onPress={() => setSheet("confirm")} />
        ) : undefined
      }
    >
      <Header title={order.store.name} />

      <View style={{ gap: space.md, padding: space.lg, borderRadius: radius.xl, backgroundColor: heroBg }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: space.md }}>
          <View style={{ width: 52, height: 52, borderRadius: 26, backgroundColor: colors.surface, alignItems: "center", justifyContent: "center" }}>
            <Icon name={STATUS_ICON[s]} size="lg" color={heroFg} strong />
          </View>
          <View style={{ flex: 1 }}>
            <Text variant="h2" style={{ color: heroFg }}>{t.orders.status[s]}</Text>
            <Text variant="small" style={{ color: heroFg }}>{t.orders.next[s]}</Text>
          </View>
        </View>
        {["paid", "fulfilled", "completed", "disputed", "refund_pending"].includes(s) ? <ProgressTrack status={s} /> : null}
      </View>

      {msg ? <Banner tone={msg.tone} text={msg.text} /> : null}
      {s === "pending_payment" ? <HoldTimer expiresAt={order.expiresAt} /> : null}

      <Card>
        <Text variant="h2">Items</Text>
        {order.items.map((i, k) => (
          <ItemLine key={k} name={i.cropName} unit={i.unit.code === "set" && i.piecesPerSet ? t.listing.setOf(i.piecesPerSet) : i.unit.name.toLowerCase()} qty={i.quantity} total={money(i.lineTotalMinor)} />
        ))}
        <View style={{ gap: space.xs, paddingTop: space.md, borderTopWidth: 1, borderTopColor: colors.border }}>
          <Line label={t.cart.subtotal} value={money(order.subtotalMinor)} />
          {order.discountMinor ? <Line label={t.checkout.discount} value={`-${money(order.discountMinor)}`} good /> : null}
          {delivery ? <Line label="Delivery" value={money(f.deliveryFeeMinor)} /> : null}
          <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", paddingTop: space.xs }}>
            <Text variant="title">{t.orders.total}</Text>
            <Text variant="price">{money(order.totalMinor)}</Text>
          </View>
        </View>
      </Card>

      <Card>
        <View style={{ flexDirection: "row", alignItems: "center", gap: space.md }}>
          <View style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: colors.primarySoft, alignItems: "center", justifyContent: "center" }}>
            <Icon name={delivery ? "truck" : "store"} color={colors.primary} strong />
          </View>
          <View style={{ flex: 1 }}>
            <Text variant="caption">{t.orders.handover}</Text>
            <Text variant="bodyStrong">{delivery ? "Delivery to your door" : "Pick up in person"}</Text>
          </View>
        </View>
        {delivery ? (
          <View style={{ gap: 2 }}>
            <Text variant="body">{f.address ?? "Address given at checkout"}</Text>
            {f.deliveryDistrict ? <Text variant="muted">{f.deliveryDistrict}</Text> : null}
          </View>
        ) : null}
        {f.note ? <Text variant="muted">Note: {f.note}</Text> : null}
      </Card>

      {showContact && order.contact ? (
        <Card>
          <View style={{ flexDirection: "row", alignItems: "center", gap: space.md }}>
            <Avatar name={order.contact.name} size={46} />
            <View style={{ flex: 1 }}>
              <Text variant="caption">{t.orders.contact}</Text>
              <Text variant="bodyStrong">{order.contact.name}</Text>
            </View>
          </View>
          {order.contact.phone ? <Button title={`Call ${order.contact.phone}`} icon="phone" variant="soft" onPress={() => Linking.openURL(`tel:${order.contact!.phone}`)} /> : <Text variant="muted">No phone number on file.</Text>}
        </Card>
      ) : null}

      {s === "fulfilled" && order.autoCompleteAt ? <Text variant="muted">{t.orders.autoComplete(dateTime(order.autoCompleteAt))}</Text> : null}

      {s === "completed" && order.rating ? <Card style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}><Text variant="bodyStrong">{t.orders.rated}</Text><StarRow value={order.rating.stars} /></Card> : null}
      {s === "completed" && order.canRate ? <Button title={t.orders.rate} icon="star" onPress={() => { setStars(0); setText(""); setSheet("rate"); }} /> : null}

      {["fulfilled", "completed"].includes(s) && !order.complaint ? <Button title={t.orders.notFresh} variant="secondary" onPress={() => { setText(""); setSheet("notfresh"); }} /> : null}
      {order.complaint ? <Banner tone="info" text={`${t.orders.notFresh}: ${order.complaint.status === "open" ? "we are looking at it" : order.complaint.status}`} /> : null}
      {s === "fulfilled" ? <Button title={t.orders.problem} variant="secondary" icon="flag" onPress={() => { setText(""); setSheet("problem"); }} /> : null}
      {canCancel ? <Button title={t.orders.cancel} variant="link" onPress={() => setSheet("cancel")} /> : null}

      <Card>
        <Text variant="h2">{t.orders.timeline}</Text>
        <Timeline rows={order.timeline} />
      </Card>

      <ConfirmSheet visible={sheet === "cancel"} title={t.orders.cancelTitle} consequence={t.orders.cancelText} confirmLabel={t.orders.cancel} danger busy={busy} onConfirm={() => act(() => cancelOrder(id))} onCancel={() => setSheet(null)} />
      <ConfirmSheet visible={sheet === "confirm"} title={t.orders.confirmTitle} consequence={t.orders.confirmText} confirmLabel={t.orders.confirm} busy={busy} onConfirm={() => act(() => confirmReceived(id))} onCancel={() => setSheet(null)} />
      {sheet === "problem" ? (
        <FormSheet title={t.orders.problemTitle} intro={t.orders.problemHint} confirmLabel={t.orders.problemSend} danger ready={text.trim().length >= 10} onClose={() => setSheet(null)}
          onSubmit={async () => { await disputeOrder(id, text.trim()); await load(); setMsg({ tone: "success", text: t.orders.problemSent }); }}>
          <Field label={t.orders.problemTitle} value={text} onChangeText={setText} multiline maxLength={500} autoCapitalize="sentences" />
        </FormSheet>
      ) : null}
      {sheet === "notfresh" ? (
        <FormSheet title={t.orders.notFreshTitle} intro={t.orders.notFreshText} confirmLabel={t.orders.problemSend} onClose={() => setSheet(null)}
          onSubmit={async () => { await complainNotFresh(id, text); await load(); setMsg({ tone: "success", text: t.orders.notFreshSent }); }}>
          <Field label={`${t.orders.notFresh} (${t.common.optional})`} value={text} onChangeText={setText} multiline maxLength={500} autoCapitalize="sentences" />
        </FormSheet>
      ) : null}
      {sheet === "rate" ? (
        <FormSheet title={t.orders.rateTitle} confirmLabel={t.orders.rateSend} ready={stars > 0} onClose={() => setSheet(null)}
          onSubmit={async () => { await rateOrder(id, stars, text); await load(); setMsg({ tone: "success", text: t.orders.thanksRated }); }}>
          <StarsInput value={stars} onChange={setStars} />
          <Field label={t.orders.rateComment} value={text} onChangeText={setText} multiline maxLength={500} autoCapitalize="sentences" />
        </FormSheet>
      ) : null}
    </Screen>
  );
}
