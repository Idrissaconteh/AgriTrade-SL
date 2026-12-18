import { LinearGradient } from "expo-linear-gradient";
import { useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { View } from "react-native";

import { newKey } from "@/api/client";
import { getStatement, requestWithdrawal, type Earnings, type StatementRow, type Withdrawal } from "@/api/vendor";
import { Badge, Chip } from "@/components/Chip";
import { Card } from "@/components/Card";
import { Button } from "@/components/Button";
import { Field } from "@/components/Field";
import { Header } from "@/components/Header";
import { Screen } from "@/components/Screen";
import { Banner, ErrorState, SkeletonList } from "@/components/States";
import { Text } from "@/components/Text";
import { FormSheet } from "@/features/orders/parts";
import { useApi } from "@/hooks/useApi";
import { dateTime, money, tidyPhone, toMinor } from "@/lib/format";
import { t } from "@/lib/strings";
import { colors, family, radius, space } from "@/theme/tokens";

const WD_TONE = { requested: "warn", processing: "warn", completed: "good", failed: "bad" } as const;

/** What the vendor has earned, what can be withdrawn, every movement of the money, and the cash-out form. */
export default function EarningsScreen() {
  const bal = useApi<{ balance: Earnings }>("/vendor/balance");
  const wds = useApi<{ items: Withdrawal[] }>("/vendor/withdrawals");
  const stmt = useApi<{ items: StatementRow[]; next: number | null }>("/vendor/transactions?limit=20");
  const [older, setOlder] = useState<{ items: StatementRow[]; next: number | null } | null>(null);
  const [sheet, setSheet] = useState(false);
  const [amount, setAmount] = useState("");
  const [network, setNetwork] = useState<"m17" | "m18">("m17");
  const [phone, setPhone] = useState("");
  const [key, setKey] = useState(() => newKey());
  const [submitted, setSubmitted] = useState<Withdrawal | null>(null);
  const latest = wds.data?.items.find((item) => item.id === submitted?.id) ?? submitted;

  const reloadStmt = stmt.reload;
  async function loadOlder() {
    const cursor = older ? older.next : stmt.data?.next;
    if (!cursor) return;
    try {
      const r = await getStatement(cursor);
      setOlder({ items: [...(older?.items ?? []), ...r.items], next: r.items.length >= 20 ? r.next : null });
    } catch { /* the list stays as it is */ }
  }
  const rows: StatementRow[] = [...(stmt.data?.items ?? []), ...(older?.items ?? [])];
  const next = older ? older.next : (stmt.data && stmt.data.items.length >= 20 ? stmt.data.next : null);
  const refreshAll = () => { setOlder(null); bal.reload(); wds.reload(); reloadStmt(); };
  const reloadBal = bal.reload; const reloadWds = wds.reload;
  useFocusEffect(useCallback(() => { reloadBal(); reloadWds(); reloadStmt(); }, [reloadBal, reloadWds, reloadStmt]));

  const b = bal.data?.balance;
  const minor = toMinor(amount);
  const tooLow = !!b && minor !== null && minor < b.fees.minWithdrawalMinor;
  const tooHigh = !!b && minor !== null && minor > b.availableMinor;
  const phoneOk = /^\+?\d{8,15}$/.test(tidyPhone(phone));

  return (
    <Screen onRefresh={refreshAll}>
      <Header />
      <Text variant="h1">{t.vendor.earningsTitle}</Text>
      {latest ? (
        <Banner
          tone={latest.status === "failed" ? "error" : latest.status === "completed" ? "success" : "info"}
          text={`Withdrawal · ${money(latest.amountMinor)} · ${latest.phone} · ${t.vendor.wd[latest.status]}`}
        />
      ) : null}
      {bal.loading ? <SkeletonList count={1} /> : bal.error && !b ? <ErrorState error={bal.error} onRetry={bal.reload} /> : b ? (
        <>
          <LinearGradient colors={[colors.primary, colors.ink]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={{ gap: space.xs, padding: space.lg, borderRadius: radius.lg }}>
            <Text variant="small" style={{ color: "#B9D6C4" }}>{t.vendor.earningsNow}</Text>
            <Text style={{ fontFamily: family.extrabold, fontSize: 32, lineHeight: 40, color: colors.onPrimary }}>{money(b.availableMinor)}</Text>
            <Text variant="small" style={{ color: "#B9D6C4" }}>{t.vendor.pending}: {money(b.pendingMinor)}</Text>
            {b.inProgressMinor ? <Text variant="small" style={{ color: "#B9D6C4" }}>{t.vendor.inProgress}: {money(b.inProgressMinor)}</Text> : null}
          </LinearGradient>
          <Button title={t.vendor.withdraw} icon="wallet" onPress={() => { setSubmitted(null); setKey(newKey()); setAmount(""); setSheet(true); }} disabled={b.availableMinor < b.fees.minWithdrawalMinor} />
          {b.availableMinor < b.fees.minWithdrawalMinor ? <Text variant="muted">{t.vendor.withdrawIntro(money(b.fees.minWithdrawalMinor))}</Text> : null}

          <Card style={{ gap: space.xs }}>
            <Row label={t.vendor.lifetimeSales} value={money(b.lifetime.salesMinor)} />
            {b.lifetime.deliveryMinor ? <Row label="Delivery fees (all yours)" value={money(b.lifetime.deliveryMinor)} /> : null}
            <Row label={t.vendor.ourFees} value={`-${money(b.lifetime.platformFeesMinor)}`} />
            {b.lifetime.monimeFeesMinor ? <Row label={t.vendor.monimeFee} value={`-${money(b.lifetime.monimeFeesMinor)}`} /> : null}
            <Row label={t.vendor.youEarn} value={money(b.lifetime.netEarnedMinor)} bold />
            <Row label={t.vendor.withdrawn} value={money(b.withdrawnMinor)} />
            <Text variant="muted" style={{ marginTop: space.xs }}>{t.vendor.feeNote(b.fees.platformFeePercent, b.fees.monimeFeeBorneBy === "vendor" ? t.vendor.feeVendor : t.vendor.feePlatform)}</Text>
          </Card>
        </>
      ) : null}

      <View style={{ gap: space.sm }}>
        <Text variant="h2">{t.vendor.withdrawals}</Text>
        {wds.error ? <Banner tone="warning" text="Could not refresh withdrawals." actionLabel="Retry" onAction={reloadWds} /> : null}
        {wds.loading ? <SkeletonList count={2} /> : !wds.data ? null : wds.data.items.length === 0 ? <Text variant="muted">Your withdrawals will appear here.</Text> : wds.data.items.map((w) => (
          <View key={w.id} style={{ gap: space.xs, paddingVertical: space.sm, borderBottomWidth: 1, borderBottomColor: colors.border }}>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space.sm, justifyContent: "space-between" }}>
              <Text variant="title">{money(w.amountMinor)}</Text>
              <Badge label={t.vendor.wd[w.status]} tone={WD_TONE[w.status]} />
            </View>
            <Text variant="muted">{w.providerId === "m17" ? t.vendor.orange : t.vendor.afrimoney} {w.phone} · {dateTime(w.createdAt)}</Text>
            {w.failureMessage ? <Text variant="error">{w.failureMessage}</Text> : null}
          </View>
        ))}
      </View>

      <View style={{ gap: space.sm }}>
        <Text variant="h2">{t.vendor.statement}</Text>
        {stmt.loading ? <SkeletonList count={1} /> : stmt.error && !stmt.data ? <ErrorState error={stmt.error} onRetry={reloadStmt} /> : rows.length === 0 ? <Text variant="muted">{t.vendor.noStatement}</Text> : rows.map((r) => {
          const change = r.availableChangeMinor !== 0 ? r.availableChangeMinor : r.pendingChangeMinor;
          return (
            <View key={r.id} style={{ flexDirection: "row", justifyContent: "space-between", gap: space.md, paddingVertical: space.sm, borderBottomWidth: 1, borderBottomColor: colors.border }}>
              <View style={{ flex: 1 }}>
                <Text variant="body">{(t.vendor.row as Record<string, string>)[r.type] ?? r.type}</Text>
                <Text variant="muted">{dateTime(r.at)}{r.availableChangeMinor === 0 && r.pendingChangeMinor !== 0 ? " · pending" : ""}</Text>
              </View>
              <View style={{ alignItems: "flex-end" }}>
                <Text variant="title" style={{ color: change < 0 ? colors.danger : colors.success }}>{change > 0 ? "+" : ""}{money(change)}</Text>
                <Text variant="muted">Balance {money(r.availableAfterMinor)}</Text>
              </View>
            </View>
          );
        })}
        {next ? <Button title={t.vendor.loadMore} variant="secondary" onPress={loadOlder} /> : null}
      </View>

      {sheet && b ? (
        <FormSheet title={t.vendor.withdrawTitle} intro={t.vendor.withdrawIntro(money(b.fees.minWithdrawalMinor))} confirmLabel={t.vendor.withdraw} onClose={() => setSheet(false)}
          ready={minor !== null && minor > 0 && !tooLow && !tooHigh && phoneOk}
          onSubmit={async () => {
            const { withdrawal } = await requestWithdrawal({ amountMinor: minor!, providerId: network, phoneNumber: tidyPhone(phone) }, key);
            setSubmitted(withdrawal);
            refreshAll();
          }}>
          <Text variant="label">{t.vendor.network}</Text>
          <View style={{ flexDirection: "row", gap: space.sm }}>
            <Chip label={t.vendor.orange} selected={network === "m17"} onPress={() => setNetwork("m17")} />
            <Chip label={t.vendor.afrimoney} selected={network === "m18"} onPress={() => setNetwork("m18")} />
          </View>
          <Field label={t.vendor.phone} hint="For example 076 123 456" value={phone} onChangeText={setPhone} keyboardType="phone-pad" error={phone && !phoneOk ? "Check the phone number." : undefined} />
          <Field label={t.vendor.amount} hint={`You can withdraw up to ${money(b.availableMinor)}`} value={amount} onChangeText={setAmount} keyboardType="decimal-pad" error={tooLow ? t.vendor.withdrawIntro(money(b.fees.minWithdrawalMinor)) : tooHigh ? "That is more than you can withdraw." : undefined} />
          <Button title={t.vendor.all} variant="link" onPress={() => setAmount(String(b.availableMinor / 100))} />
        </FormSheet>
      ) : null}
    </Screen>
  );
}

function Row({ label, value, bold }: { label: string; value: string; bold?: boolean }) {
  return (
    <View style={{ flexDirection: "row", justifyContent: "space-between", gap: space.md }}>
      <Text variant={bold ? "title" : "body"}>{label}</Text>
      <Text variant={bold ? "title" : "body"}>{value}</Text>
    </View>
  );
}
