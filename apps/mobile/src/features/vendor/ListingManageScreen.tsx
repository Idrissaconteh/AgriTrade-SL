import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";
import { useOpenedAt } from "@/hooks/useNow";
import { StyleSheet, View } from "react-native";

import { assetUrl } from "@/api/browse";
import { ApiError } from "@/api/client";
import {
  addPhotoLink, confirmListing, cropNameOf, duplicateListing, getMine, pauseListing, publishListing, removeListing, removePhoto, resumeListing, setStock, soldOutListing,
  updateListing, updateOption, uploadPhoto, type OwnerListing, type OwnerOption,
} from "@/api/vendor";
import { Button } from "@/components/Button";
import { Card } from "@/components/Card";
import { Icon } from "@/components/Icon";
import { ConfirmSheet } from "@/components/ConfirmSheet";
import { Field } from "@/components/Field";
import { Header } from "@/components/Header";
import { Screen } from "@/components/Screen";
import { Banner, EmptyState, errorMessage, ErrorState, SkeletonList } from "@/components/States";
import { Text } from "@/components/Text";
import { FreshnessBadge, Photo, Stepper } from "@/features/browse/parts";
import { FormSheet } from "@/features/orders/parts";
import { dateTime, money, toMinor } from "@/lib/format";
import { goBack } from "@/lib/navigation";
import { t } from "@/lib/strings";
import { colors, radius, space } from "@/theme/tokens";
import { ListingStatusBadge, optionUnit, qty } from "./parts";
import { PhotoStrip } from "./PhotoStrip";

type Sheet = null | { kind: "price" | "stock"; option: OwnerOption } | { kind: "description" } | { kind: "harvest" } | { kind: "remove" | "soldout" };

/** Manage one produce listing: photos, prices, amounts, harvest date, and the actions (publish, pause, sold out, sell again, remove). */
export default function ListingManageScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const [listing, setListing] = useState<OwnerListing | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [msg, setMsg] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [sheet, setSheet] = useState<Sheet>(null);
  const [text, setText] = useState("");
  const [days, setDays] = useState(0);
  const openedAt = useOpenedAt();

  useEffect(() => {
    let live = true;
    getMine(id).then((r) => { if (live) { if (r.view !== "owner") setError(new ApiError("NOT_FOUND", 404, "Not found")); else setListing(r.listing); } }).catch((e) => { if (live) setError(e); });
    return () => { live = false; };
  }, [id]);

  /** Run an action that returns the updated listing. */
  async function act(fn: () => Promise<{ listing: OwnerListing }>, done: string = t.vendor.saved) {
    setBusy(true); setMsg(null);
    try { const r = await fn(); setListing(r.listing); setMsg({ tone: "success", text: done }); setSheet(null); } catch (e) { setMsg({ tone: "error", text: errorMessage(e) }); setSheet(null); }
    setBusy(false);
  }

  if (!listing && !error) return <Screen><Header /><SkeletonList count={2} /></Screen>;
  if (!listing) return <Screen><Header />{error instanceof ApiError && error.code === "NOT_FOUND" ? <EmptyState icon="carrot" title="This produce was not found" actionLabel={t.common.back} onAction={() => goBack()} /> : <ErrorState error={error} onRetry={() => router.replace(`/vendor/listing/${id}` as never)} />}</Screen>;

  const l = listing;
  const editable = l.status !== "removed" && l.status !== "hidden_by_admin" && l.status !== "expired";
  const canRelist = l.status !== "removed" && l.status !== "hidden_by_admin";
  // The harvest date is locked one hour after publishing (the server refuses later changes), so do not offer it then.
  const harvestEditable = editable && (!l.publishedAt || openedAt <= new Date(l.publishedAt).getTime() + 3_600_000);
  const photos = l.photos.map((p) => ({ key: p.id, uri: assetUrl(p.thumbUrl) ?? "" }));
  return (
    <Screen
      footer={l.status === "draft" ? <Button title={busy ? t.vendor.publishing : t.vendor.publish} icon="check-circle" onPress={() => act(() => publishListing(id), "Your produce is on sale!")} loading={busy} /> : l.status === "paused" ? <Button title={t.vendor.resume} icon="play" onPress={() => act(() => resumeListing(id), "Back on sale.")} loading={busy} /> : undefined}
    >
      <Header title={cropNameOf(l)} />
      {photos[0]?.uri ? <Photo path={photos[0].uri} aspect={1.7} radiusSize={radius.xl} /> : null}
      <View style={{ gap: space.sm }}>
        <View style={{ flexDirection: "row", gap: space.sm, flexWrap: "wrap" }}>
          <ListingStatusBadge status={l.status} />
          <FreshnessBadge label={l.freshness.label} daysLeft={l.freshness.daysLeft} />
        </View>
        <Text variant="muted">{l.district.name} · {t.listing.harvested(Math.max(0, Math.round((openedAt - new Date(`${l.harvestedOn}T00:00:00Z`).getTime()) / 86_400_000)))}</Text>
      </View>

      {msg ? <Banner tone={msg.tone} text={msg.text} /> : null}
      {l.priceFlag ? <Banner tone="warning" text={t.vendor.priceFlag} /> : null}
      {l.status === "expired" ? <Banner tone="warning" text="This produce has expired, so it cannot be changed. Tap Re-list to put it on sale again with a new harvest date." /> : null}
      {l.status === "hidden_by_admin" ? <Banner tone="error" text={t.vendor.hiddenByAdmin} /> : null}

      <Card>
        <Text variant="h2">{t.vendor.photos}</Text>
        {editable ? (
          <PhotoStrip photos={photos} busy={busy}
            onAdd={async (uri) => { setMsg(null); try { setListing((await uploadPhoto(id, uri)).listing); } catch (e) { setMsg({ tone: "error", text: errorMessage(e) }); } }}
            onAddLink={async (url) => { setMsg(null); setListing((await addPhotoLink(id, url)).listing); }}
            onRemove={async (key) => { try { setListing((await removePhoto(id, key)).listing); } catch (e) { setMsg({ tone: "error", text: errorMessage(e) }); } }} />
        ) : null}
      </Card>

      <View style={{ gap: space.md }}>
        <Text variant="h2">{t.vendor.wizard.options}</Text>
        {l.options.map((o) => (
          <Card key={o.id}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: space.sm }}>
              <View style={{ width: 36, height: 36, borderRadius: 18, backgroundColor: colors.primarySoft, alignItems: "center", justifyContent: "center" }}><Icon name="tag" size="md" color={colors.primary} /></View>
              <Text variant="title">{optionUnit(o)}</Text>
            </View>
            <View style={{ flexDirection: "row", gap: space.sm }}>
              <View style={styles.box}>
                <Text variant="caption">{t.vendor.price}</Text>
                <Text variant="priceSm" style={{ fontSize: 20 }}>{money(o.priceMinor)}</Text>
                {editable ? <Button title="Change" variant="link" onPress={() => { setText(String(o.priceMinor / 100)); setSheet({ kind: "price", option: o }); }} style={{ alignSelf: "flex-start", paddingHorizontal: 0, minHeight: 36 }} accessibilityLabel={`${t.vendor.editPrice}: ${optionUnit(o)}`} /> : null}
              </View>
              <View style={styles.box}>
                <Text variant="caption">{t.vendor.stock}</Text>
                <Text variant="priceSm" style={{ fontSize: 20 }}>{qty(o.quantityTotal)} {optionUnit(o)}</Text>
                {o.quantityHeld > 0 ? <Text variant="caption">{t.vendor.held(o.quantityHeld)}</Text> : null}
                {editable ? <Button title="Change" variant="link" onPress={() => { setText(String(o.quantityTotal)); setSheet({ kind: "stock", option: o }); }} style={{ alignSelf: "flex-start", paddingHorizontal: 0, minHeight: 36 }} accessibilityLabel={`${t.vendor.editStock}: ${optionUnit(o)}`} /> : null}
              </View>
            </View>
          </Card>
        ))}
      </View>

      <Card>
        <Text variant="h2">{t.vendor.description}</Text>
        <Text variant="body" style={{ color: colors.muted }}>{l.description || "—"}</Text>
        {editable ? <Button title="Edit description" variant="soft" compact onPress={() => { setText(l.description ?? ""); setSheet({ kind: "description" }); }} style={{ minHeight: 44 }} /> : null}
      </Card>

      {harvestEditable ? (
        <Card>
          <Text variant="h2">{t.vendor.harvestLabel}</Text>
          <View style={{ flexDirection: "row", alignItems: "center", gap: space.sm }}>
            <Icon name="calendar" color={colors.primary} />
            <Text variant="body">{dateTime(`${l.harvestedOn}T00:00:00Z`)} · {t.listing.daysLeft(l.freshness.daysLeft)}</Text>
          </View>
          <Button title="Change harvest date" variant="soft" compact onPress={() => { setDays(Math.max(0, Math.round((openedAt - new Date(`${l.harvestedOn}T00:00:00Z`).getTime()) / 86_400_000))); setSheet({ kind: "harvest" }); }} style={{ minHeight: 44 }} />
        </Card>
      ) : null}

      {canRelist ? (
        <View style={{ gap: space.sm }}>
          {l.status === "active" ? <Button title={t.vendor.yesStillAvailable} icon="check-circle" variant="soft" onPress={() => act(() => confirmListing(id), "Thanks. Buyers see it is still available.")} disabled={busy} /> : null}
          {l.status === "active" ? <Button title={t.vendor.pause} icon="pause" variant="secondary" onPress={() => act(() => pauseListing(id), "Paused. Buyers cannot see it now.")} disabled={busy} /> : null}
          {["active", "paused"].includes(l.status) ? <Button title={t.vendor.soldOut} icon="x-circle" variant="secondary" onPress={() => setSheet({ kind: "soldout" })} disabled={busy} /> : null}
          <Button title={t.vendor.relist} icon="copy" variant="secondary" disabled={busy} onPress={async () => { setBusy(true); try { const r = await duplicateListing(id); router.replace(`/vendor/listing/${r.listing.id}` as never); } catch (e) { setMsg({ tone: "error", text: errorMessage(e) }); setBusy(false); } }} />
          <Button title={t.vendor.remove} icon="trash" variant="link" onPress={() => setSheet({ kind: "remove" })} disabled={busy} />
        </View>
      ) : null}

      {sheet?.kind === "price" ? (
        <FormSheet title={`${t.vendor.editPrice}: ${optionUnit(sheet.option)}`} confirmLabel={t.common.save} ready={toMinor(text) !== null && (toMinor(text) ?? 0) > 0} onClose={() => setSheet(null)}
          onSubmit={async () => { setListing((await updateOption(id, sheet.option.id, { priceMinor: toMinor(text)! })).listing); setMsg({ tone: "success", text: t.vendor.saved }); }}>
          <Field label={t.vendor.wizard.pricePer(optionUnit(sheet.option))} value={text} onChangeText={setText} keyboardType="decimal-pad" />
        </FormSheet>
      ) : null}
      {sheet?.kind === "stock" ? (
        <FormSheet title={`${t.vendor.editStock}: ${optionUnit(sheet.option)}`} intro={t.vendor.stockHint} confirmLabel={t.common.save} ready={text.trim() !== "" && Number(text) >= 0 && Number.isFinite(Number(text))} onClose={() => setSheet(null)}
          onSubmit={async () => { setListing((await setStock(id, sheet.option.id, Number(text))).listing); setMsg({ tone: "success", text: t.vendor.saved }); }}>
          <Stepper value={Number(text) || 0} min={0} step={sheet.option.unit.scale > 1 ? 0.5 : 1} onChange={(v) => setText(String(v))} label={t.vendor.stock} />
          <Field label={t.vendor.wizard.amount(optionUnit(sheet.option))} value={text} onChangeText={setText} keyboardType="decimal-pad" />
        </FormSheet>
      ) : null}
      {sheet?.kind === "description" ? (
        <FormSheet title={t.vendor.description} confirmLabel={t.common.save} onClose={() => setSheet(null)}
          onSubmit={async () => { setListing((await updateListing(id, { description: text.trim() || null })).listing); setMsg({ tone: "success", text: t.vendor.saved }); }}>
          <Field label={t.vendor.description} hint={t.vendor.descriptionHint} value={text} onChangeText={setText} multiline maxLength={1000} autoCapitalize="sentences" />
        </FormSheet>
      ) : null}
      {sheet?.kind === "harvest" ? (
        <FormSheet title={t.vendor.harvestLabel} confirmLabel={t.common.save} onClose={() => setSheet(null)}
          onSubmit={async () => { setListing((await updateListing(id, { harvestedDaysAgo: days })).listing); setMsg({ tone: "success", text: t.vendor.saved }); }}>
          <Stepper value={days} min={0} step={1} max={30} onChange={setDays} label="Days ago" />
          <Text variant="muted">{days === 0 ? t.vendor.wizard.harvestToday : t.vendor.wizard.harvestAgo(days)}</Text>
        </FormSheet>
      ) : null}
      <ConfirmSheet visible={sheet?.kind === "remove"} title={t.vendor.removeTitle} consequence={t.vendor.removeText} confirmLabel={t.vendor.remove} danger busy={busy}
        onConfirm={async () => { setBusy(true); try { await removeListing(id); goBack(); } catch (e) { setMsg({ tone: "error", text: errorMessage(e) }); setSheet(null); setBusy(false); } }} onCancel={() => setSheet(null)} />
      <ConfirmSheet visible={sheet?.kind === "soldout"} title={t.vendor.soldOutTitle} consequence={t.vendor.soldOutText} confirmLabel={t.vendor.soldOut} busy={busy}
        onConfirm={() => act(() => soldOutListing(id), "Marked as sold out.")} onCancel={() => setSheet(null)} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  box: { flex: 1, gap: 2, padding: space.md, borderRadius: radius.md, backgroundColor: colors.surfaceAlt },
});
