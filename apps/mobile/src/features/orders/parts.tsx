import { useEffect, useState } from "react";
import { Modal, Pressable, ScrollView, StyleSheet, View } from "react-native";

import type { OrderStatus, OrderView } from "@/api/orders";
import { Button } from "@/components/Button";
import { Badge } from "@/components/Chip";
import { Icon, type IconName } from "@/components/Icon";
import { Banner, errorMessage } from "@/components/States";
import { Text } from "@/components/Text";
import { dateTime } from "@/lib/format";
import { t } from "@/lib/strings";
import { colors, family, radius, space } from "@/theme/tokens";

const TONE: Record<OrderStatus, "good" | "warn" | "bad" | "neutral"> = {
  pending_payment: "warn", paid: "good", fulfilled: "good", completed: "good", expired: "bad", cancelled: "neutral",
  disputed: "bad", refund_pending: "warn", refunded: "neutral", paid_needs_review: "warn",
};
export const STATUS_ICON: Record<OrderStatus, IconName> = {
  pending_payment: "clock", paid: "check-circle", fulfilled: "box", completed: "check-circle", expired: "x-circle", cancelled: "x-circle",
  disputed: "warning", refund_pending: "refresh", refunded: "refresh", paid_needs_review: "help",
};

/** The order status as a word with an icon and a colour (never colour alone). */
export function OrderStatusBadge({ status }: { status: OrderStatus }) {
  return <Badge icon={STATUS_ICON[status]} label={t.orders.status[status]} tone={TONE[status]} />;
}

/** Re-renders every second while mounted. */
function useNow(active: boolean) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [active]);
  return now;
}

/** Counts down the 15 minutes the produce is held while the buyer pays. */
export function HoldTimer({ expiresAt }: { expiresAt: string | null }) {
  const now = useNow(!!expiresAt);
  if (!expiresAt) return null;
  const left = Math.max(0, Math.floor((new Date(expiresAt).getTime() - now) / 1000));
  const mm = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`;
  return left > 0 ? <Banner tone={left < 120 ? "warning" : "info"} text={t.orders.holdLeft(mm)} /> : <Banner tone="error" text={t.orders.holdOver} />;
}

/** How far the order has got on the happy path: Paid, Handed over, Done. Shown as a track with a tick on every finished step. */
export function ProgressTrack({ status }: { status: OrderStatus }) {
  const steps = ["Paid", "Handed over", "Done"];
  const done = status === "paid" || status === "disputed" || status === "refund_pending" ? 1 : status === "fulfilled" ? 2 : status === "completed" ? 3 : 0;
  return (
    <View style={{ flexDirection: "row", alignItems: "flex-start" }} accessible accessibilityLabel={`Progress: ${done} of 3 steps done`}>
      {steps.map((label, i) => {
        const on = i < done;
        const current = i === done;
        return (
          <View key={label} style={{ flex: 1, alignItems: "center", gap: 6 }}>
            <View style={{ flexDirection: "row", alignItems: "center", width: "100%" }}>
              <View style={{ flex: 1, height: 3, backgroundColor: i === 0 ? "transparent" : on || current ? colors.primary : colors.border }} />
              <View style={[styles.node, on && { backgroundColor: colors.primary, borderColor: colors.primary }, current && { borderColor: colors.primary }]}>
                {on ? <Icon name="check" size={14} color={colors.onPrimary} strong /> : null}
              </View>
              <View style={{ flex: 1, height: 3, backgroundColor: i === steps.length - 1 ? "transparent" : on ? colors.primary : colors.border }} />
            </View>
            <Text variant="caption" style={{ color: on || current ? colors.text : colors.muted, fontFamily: on || current ? family.semibold : family.medium }}>{label}</Text>
          </View>
        );
      })}
    </View>
  );
}

export function Timeline({ rows }: { rows: OrderView["timeline"] }) {
  return (
    <View>
      {rows.map((r, i) => {
        const last = i === rows.length - 1;
        return (
          <View key={i} style={{ flexDirection: "row", gap: space.md }}>
            <View style={{ alignItems: "center", width: 18 }}>
              <View style={[styles.dot, last && { backgroundColor: colors.primary, borderColor: colors.primary }]} />
              {!last ? <View style={{ flex: 1, width: 2, backgroundColor: colors.border }} /> : null}
            </View>
            <View style={{ flex: 1, paddingBottom: last ? 0 : space.lg }}>
              <Text variant="bodyStrong">{t.orders.status[r.to as OrderStatus] ?? r.to}</Text>
              <Text variant="muted">{dateTime(r.at)}</Text>
            </View>
          </View>
        );
      })}
    </View>
  );
}

/** One row per item: name, quantity and the line total. */
export function ItemLine({ name, unit, qty, total }: { name: string; unit: string; qty: number; total: string }) {
  return (
    <View style={{ flexDirection: "row", justifyContent: "space-between", gap: space.md }}>
      <Text variant="body" style={{ flex: 1 }}>{name}{unit ? ` (${unit})` : ""}{qty !== 1 || unit ? ` × ${qty}` : ""}</Text>
      <Text variant="bodyStrong">{total}</Text>
    </View>
  );
}

/** A bottom sheet with its own fields. The server checks everything again; this keeps the person informed and stops double taps. */
export function FormSheet({ title, intro, confirmLabel, ready = true, danger, onSubmit, onClose, children }: {
  title: string; intro?: string; confirmLabel: string; ready?: boolean; danger?: boolean; onSubmit: () => Promise<void>; onClose: () => void; children?: React.ReactNode;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  async function go() {
    setBusy(true); setError(null);
    try { await onSubmit(); onClose(); } catch (e) { setError(e); setBusy(false); }
  }
  return (
    <Modal transparent animationType="slide" onRequestClose={busy ? undefined : onClose}>
      <View style={styles.back}>
        <Pressable
          style={StyleSheet.absoluteFill}
          onPress={busy ? undefined : onClose}
          accessibilityRole="button"
          accessibilityLabel={t.common.cancel}
        />
        <View style={styles.sheet}>
          <View style={styles.handle} />
          <ScrollView keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false} contentContainerStyle={{ gap: space.lg }}>
            <Text variant="h2">{title}</Text>
            {intro ? <Text variant="body" style={{ color: colors.muted }}>{intro}</Text> : null}
            {error ? <Banner tone="error" text={errorMessage(error)} /> : null}
            {children}
            <View style={{ gap: space.sm }}>
              <Button title={confirmLabel} variant={danger ? "danger" : "primary"} onPress={go} loading={busy} disabled={!ready} />
              <Button title={t.common.cancel} variant="secondary" onPress={onClose} disabled={busy} />
            </View>
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

/** Five stars to tap. Big targets, a word for the choice, and screen reader text. */
export function StarsInput({ value, onChange }: { value: number; onChange: (n: number) => void }) {
  const words = ["", "Very bad", "Bad", "OK", "Good", "Very good"];
  return (
    <View style={{ gap: space.sm, alignItems: "center" }}>
      <View style={{ flexDirection: "row", gap: space.xs }}>
        {[1, 2, 3, 4, 5].map((n) => (
          <Pressable key={n} accessibilityRole="button" accessibilityLabel={`${n} ${n === 1 ? "star" : "stars"}`} accessibilityState={{ selected: value === n }} onPress={() => onChange(n)} style={styles.star}>
            <Icon name="star" size={36} color={n <= value ? colors.accent : colors.borderStrong} filled={n <= value} />
          </Pressable>
        ))}
      </View>
      <Text variant="small">{value ? words[value] : "Tap a star"}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  back: { flex: 1, backgroundColor: "rgba(16,35,26,0.45)", justifyContent: "flex-end" },
  sheet: { backgroundColor: colors.surface, padding: space.xl, paddingTop: space.md, borderTopLeftRadius: radius.xl, borderTopRightRadius: radius.xl, maxHeight: "88%" },
  handle: { alignSelf: "center", width: 44, height: 5, borderRadius: 3, backgroundColor: colors.borderStrong, marginBottom: space.md },
  star: { width: 52, height: 52, alignItems: "center", justifyContent: "center" },
  node: { width: 26, height: 26, borderRadius: 13, borderWidth: 2, borderColor: colors.border, backgroundColor: colors.surface, alignItems: "center", justifyContent: "center" },
  dot: { width: 14, height: 14, borderRadius: 7, borderWidth: 2, borderColor: colors.borderStrong, backgroundColor: colors.surface, marginTop: 4 },
});
