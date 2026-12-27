import { router, useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { Pressable, Switch, View } from "react-native";

import { getStoreRatings, type RatingRow, type StoreBanner } from "@/api/browse";
import { setFulfilment, type Fulfilment, type FulfilmentPatch } from "@/api/delivery";
import { replyToRating } from "@/api/vendor";
import { Avatar } from "@/components/Avatar";
import { Button } from "@/components/Button";
import { Card } from "@/components/Card";
import { Field } from "@/components/Field";
import { Icon, type IconName } from "@/components/Icon";
import { Screen } from "@/components/Screen";
import { Banner, EmptyState, errorMessage, ErrorState, SkeletonList } from "@/components/States";
import { Text } from "@/components/Text";
import { StarRow, Stars, TrustTags } from "@/features/browse/parts";
import { OpenStreetMapPreview } from "@/components/OpenStreetMapPreview";
import { FormSheet } from "@/features/orders/parts";
import { useApi } from "@/hooks/useApi";
import { dateTime, money, toMinor } from "@/lib/format";
import { t } from "@/lib/strings";
import { useSession } from "@/session/SessionProvider";
import { colors, radius, space } from "@/theme/tokens";

/** A switch with an icon, a title and a line saying what it means. */
function ToggleRow({ icon, title, text, value, onChange, busy }: { icon: IconName; title: string; text: string; value: boolean; onChange: (v: boolean) => void; busy?: boolean }) {
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: space.md }}>
      <View style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: value ? colors.primarySoft : colors.skeleton, alignItems: "center", justifyContent: "center" }}>
        <Icon name={icon} color={value ? colors.primary : colors.muted} strong />
      </View>
      <View style={{ flex: 1 }}>
        <Text variant="bodyStrong">{title}</Text>
        <Text variant="muted">{text}</Text>
      </View>
      <Switch value={value} onValueChange={onChange} disabled={busy} accessibilityLabel={title} trackColor={{ false: colors.borderStrong, true: colors.primary }} thumbColor={colors.surface} />
    </View>
  );
}

function Shortcut({ icon, title, onPress }: { icon: IconName; title: string; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={title} onPress={onPress} style={({ pressed }) => [{ flex: 1, alignItems: "center", gap: space.sm, padding: space.md, borderRadius: radius.lg, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border }, pressed && { opacity: 0.8 }]}>
      <View style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: colors.primarySoft, alignItems: "center", justifyContent: "center" }}><Icon name={icon} color={colors.primary} strong /></View>
      <Text variant="caption" style={{ textAlign: "center", color: colors.text }}>{title}</Text>
    </Pressable>
  );
}

/** The vendor's Store tab: how buyers see the store, how they can receive their produce, the ratings with a reply button, and shortcuts. */
export function VendorStoreScreen() {
  const { onboarding } = useSession();
  const storeId = onboarding?.store?.id ?? null;
  const store = useApi<{ store: StoreBanner }>(storeId ? `/stores/${storeId}` : null);
  const ratings = useApi<{ items: RatingRow[]; next: string | null }>(storeId ? `/stores/${storeId}/ratings` : null);
  const fulfilment = useApi<Fulfilment>(storeId ? "/vendor/fulfilment" : null);
  const [more, setMore] = useState<RatingRow[]>([]);
  const [reply, setReply] = useState<RatingRow | null>(null);
  const [text, setText] = useState("");
  const [done, setDone] = useState(false);
  const [switching, setSwitching] = useState(false);
  const [switchError, setSwitchError] = useState<unknown>(null);
  const [local, setLocal] = useState<Fulfilment | null>(null);
  const [feeText, setFeeText] = useState<string | null>(null); // what the vendor is typing; null = show the saved fee
  const reloadStore = store.reload;
  const reloadRatings = ratings.reload;
  const reloadFul = fulfilment.reload;
  useFocusEffect(useCallback(() => { reloadStore(); reloadRatings(); reloadFul(); }, [reloadStore, reloadRatings, reloadFul]));

  const s = store.data?.store;
  const f = local ?? fulfilment.data;
  const feeShown = feeText ?? (f?.deliveryFeeMinor != null ? String(f.deliveryFeeMinor / 100) : "");
  const feeMinor = toMinor(feeShown);
  const rows = [...(ratings.data?.items ?? []), ...more];
  const next = more.length ? null : ratings.data?.next;

  async function loadMore() {
    if (!next) return;
    try { const r = await getStoreRatings(storeId!, next); setMore(r.items); } catch { /* the list stays as it is */ }
  }

  async function flip(patch: FulfilmentPatch) {
    setSwitching(true); setSwitchError(null);
    try { setLocal(await setFulfilment(patch)); } catch (e) { setSwitchError(e); }
    setSwitching(false);
  }

  return (
    <Screen onRefresh={() => { setMore([]); setLocal(null); reloadStore(); reloadRatings(); reloadFul(); }}>
      <Text variant="h1">{t.vendor.storeTitle}</Text>
      {!storeId ? <EmptyState icon="store" title="No store yet" text="Finish your vendor sign up first." /> : store.loading ? <SkeletonList count={1} /> : store.error && !s ? (
        <>
          {onboarding?.store && onboarding.store.status !== "active" ? <Banner tone="warning" text={t.vendor.storeStatus[onboarding.store.status]} /> : <ErrorState error={store.error} onRetry={store.reload} />}
        </>
      ) : s ? (
        <Card style={{ alignItems: "center", gap: space.sm, paddingVertical: space.xl }}>
          <Avatar name={s.name} size={72} tone="solid" />
          <Text variant="h2">{s.name}</Text>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
            <Icon name="pin" size="sm" color={colors.muted} />
            <Text variant="muted">{s.district}</Text>
          </View>
          <Stars rating={s.rating} />
          <TrustTags store={s} />
          {s.description ? <Text variant="body" style={{ color: colors.muted, textAlign: "center" }}>{s.description}</Text> : null}
          {s.location ? <OpenStreetMapPreview latitude={s.location.latitude} longitude={s.location.longitude} label={s.location.label} /> : <Text variant="caption" style={{ color: colors.muted, textAlign: "center" }}>Add your store address so buyers can find you on the map.</Text>}
        </Card>
      ) : null}

      {storeId ? (
        <Card style={{ gap: space.lg }}>
          <View>
            <Text variant="h2">How buyers get their produce</Text>
            <Text variant="muted">Buyers choose from what you switch on. Pickup is on by default.</Text>
          </View>
          {fulfilment.loading && !f ? <SkeletonList count={1} /> : f ? (
            <>
              <ToggleRow icon="store" title="Pickup in person" text="The buyer collects from you. No fee." value={f.offersPickup} onChange={(v) => flip({ offersPickup: v })} busy={switching} />
              <ToggleRow icon="truck" title="Delivery" text="You bring it to the buyer. They pay the delivery fee you set below, and you receive all of it." value={f.offersDelivery} onChange={(v) => flip({ offersDelivery: v })} busy={switching} />
              <View style={{ gap: space.sm }}>
                <Field label="Your delivery fee (SLE)" keyboardType="decimal-pad" placeholder="For example 50" value={feeShown} onChangeText={setFeeText}
                  hint={f.deliveryFeeMinor === null ? "Set this before you turn delivery on." : `Buyers pay ${money(f.deliveryFeeMinor)} when you deliver.`} error={feeShown !== "" && feeMinor === null ? "Enter an amount like 50 or 12.50" : undefined} />
                <Button title="Save delivery fee" variant="secondary" loading={switching} disabled={feeMinor === null || feeMinor === f.deliveryFeeMinor} onPress={async () => { await flip({ deliveryFeeMinor: feeMinor! }); setFeeText(null); }} />
              </View>
              <View style={{ padding: space.md, borderRadius: radius.md, backgroundColor: colors.surfaceAlt, flexDirection: "row", gap: space.sm }}>
                <Icon name="info" size="md" color={colors.primary} />
                <Text variant="small" style={{ flex: 1, color: colors.muted }}>Your delivery fee is one flat price for every order you deliver. Use 0 for free delivery. The 1% platform fee is taken from the produce only, never from the delivery fee.</Text>
              </View>
            </>
          ) : fulfilment.error ? <ErrorState error={fulfilment.error} onRetry={fulfilment.reload} /> : null}
          {switchError ? <Banner tone="error" text={errorMessage(switchError)} /> : null}
        </Card>
      ) : null}

      <View style={{ flexDirection: "row", gap: space.sm }}>
        <Shortcut icon="store" title={t.account.editStore} onPress={() => router.push("/vendor/edit-store" as never)} />
        <Shortcut icon="wallet" title={t.vendor.earningsTitle} onPress={() => router.push("/vendor/earnings" as never)} />
        <Shortcut icon="sprout" title="Request a crop" onPress={() => router.push("/vendor/request-crop" as never)} />
      </View>
      <Card style={{ flexDirection: "row", alignItems: "center", gap: space.md, backgroundColor: colors.primarySoft }}>
        <View style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: colors.surface, alignItems: "center", justifyContent: "center" }}><Icon name="help" color={colors.primary} strong /></View>
        <View style={{ flex: 1, gap: 2 }}><Text variant="bodyStrong">Store troubleshooting</Text><Text variant="muted">Send a store, map or listing problem to AgriTrade support.</Text></View>
        <Button title="Get help" variant="secondary" compact onPress={() => router.push("/assistant" as never)} />
      </Card>

      {storeId ? (
        <View style={{ gap: space.md }}>
          <Text variant="h2">{t.vendor.myRatings}</Text>
          {done ? <Banner tone="success" text={t.vendor.saved} /> : null}
          {ratings.loading ? <SkeletonList count={1} /> : rows.length === 0 ? <Text variant="muted">{t.store.noRatings} {t.store.noRatingsText}</Text> : rows.map((r) => (
            <Card key={r.id}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: space.md }}>
                <Avatar name={r.buyerName} size={40} />
                <View style={{ flex: 1 }}>
                  <Text variant="bodyStrong">{r.buyerName}</Text>
                  <Text variant="caption">{dateTime(r.createdAt)}</Text>
                </View>
                <StarRow value={r.stars} />
              </View>
              {r.comment ? <Text variant="body">{r.comment}</Text> : null}
              {r.reply ? <View style={{ padding: space.md, borderRadius: radius.md, backgroundColor: colors.surfaceAlt, gap: 2 }}><Text variant="label">{t.store.reply}</Text><Text variant="small">{r.reply.text}</Text></View> : <Button title={t.vendor.replyTo} icon="mail" variant="soft" compact onPress={() => { setText(""); setReply(r); }} style={{ minHeight: 44 }} />}
            </Card>
          ))}
          {next ? <Button title={t.vendor.loadMore} variant="secondary" onPress={loadMore} /> : null}
        </View>
      ) : null}

      {reply ? (
        <FormSheet title={`${t.vendor.replyTo} ${reply.buyerName}`} intro={t.vendor.replyHint} confirmLabel={t.vendor.replySend} ready={text.trim().length >= 1} onClose={() => setReply(null)}
          onSubmit={async () => { await replyToRating(reply.id, text.trim()); setDone(true); setMore([]); ratings.reload(); }}>
          <Field label={t.vendor.replyTo} value={text} onChangeText={setText} multiline maxLength={500} autoCapitalize="sentences" />
        </FormSheet>
      ) : null}
    </Screen>
  );
}
