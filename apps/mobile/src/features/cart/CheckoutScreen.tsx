import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { Pressable, View } from "react-native";

import { ApiError, newKey } from "@/api/client";
import { quotePath, type DeliveryQuote } from "@/api/delivery";
import { checkout, previewDiscount, type Cart, type DiscountPreview } from "@/api/orders";
import { Button } from "@/components/Button";
import { Card } from "@/components/Card";
import { Field } from "@/components/Field";
import { Header } from "@/components/Header";
import { Icon, type IconName } from "@/components/Icon";
import { Screen } from "@/components/Screen";
import { Banner, EmptyState, errorMessage, ErrorState, SkeletonList } from "@/components/States";
import { Text } from "@/components/Text";
import { Photo } from "@/features/browse/parts";
import { DistrictPicker } from "@/features/onboarding/DistrictPicker";
import { useApi } from "@/hooks/useApi";
import { money } from "@/lib/format";
import { goBack } from "@/lib/navigation";
import { t } from "@/lib/strings";
import { colors, family, radius, space } from "@/theme/tokens";

type Method = "pickup" | "delivery";

/** A big tappable choice with an icon, a title, a line of help and the price on the right. */
function Choice({ icon, title, text, price, selected, onPress, disabled }: { icon: IconName; title: string; text: string; price: string; selected: boolean; onPress: () => void; disabled?: boolean }) {
  return (
    <Pressable accessibilityRole="radio" accessibilityState={{ selected, disabled }} accessibilityLabel={`${title}. ${text}. ${price}`} onPress={onPress} disabled={disabled}
      style={[{ flexDirection: "row", alignItems: "center", gap: space.md, padding: space.md, borderRadius: radius.lg, borderWidth: 2, borderColor: selected ? colors.primary : colors.border, backgroundColor: selected ? colors.primarySoft : colors.surface }, disabled && { opacity: 0.6 }]}>
      <View style={{ width: 46, height: 46, borderRadius: 23, backgroundColor: selected ? colors.primary : colors.surfaceAlt, alignItems: "center", justifyContent: "center" }}>
        <Icon name={icon} size="md" color={selected ? colors.onPrimary : colors.primary} strong />
      </View>
      <View style={{ flex: 1 }}>
        <Text variant="bodyStrong">{title}</Text>
        <Text variant="muted">{text}</Text>
      </View>
      <Text variant="priceSm" style={{ color: selected ? colors.primaryDark : colors.text }}>{price}</Text>
    </Pressable>
  );
}

/** One store's part of the cart becomes one order. Choose pickup or delivery, see exactly what you pay, then place the order. */
export default function CheckoutScreen() {
  const { storeId } = useLocalSearchParams<{ storeId: string }>();
  const { data, error, loading, reload } = useApi<Cart>("/cart");
  const [districtChoice, setDistrictChoice] = useState<string | null>(null);
  const quote = useApi<DeliveryQuote>(quotePath(storeId, districtChoice));
  const [methodChoice, setMethodChoice] = useState<Method | null>(null);
  const [changing, setChanging] = useState(false);
  const [address, setAddress] = useState("");
  const [note, setNote] = useState("");
  const [code, setCode] = useState("");
  const [preview, setPreview] = useState<DiscountPreview | null>(null);
  const [codeError, setCodeError] = useState("");
  const [applying, setApplying] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>("");
  // one key per checkout attempt: a retry after a bad connection returns the SAME order, never a second one
  const [key] = useState(() => newKey());
  const districts = useApi<{ items: { id: string; name: string }[] }>("/catalog/districts");

  const group = data?.groups.find((g) => g.store.id === storeId);
  const q = quote.data;
  // pickup is the default; only when the store does not offer it does delivery become the choice
  const method: Method = methodChoice ?? (q && !q.offersPickup ? "delivery" : "pickup");
  const districtId = districtChoice ?? q?.districtId ?? null;
  const districtName = districts.data?.items.find((d) => d.id === districtId)?.name ?? null;
  const fee = method === "delivery" ? q?.deliveryFeeMinor ?? 0 : 0;
  const addressOk = address.trim().length >= 5;
  const deliveryReady = method !== "delivery" || (!!districtId && addressOk && q?.deliveryFeeMinor !== null && q?.deliveryFeeMinor !== undefined);

  async function apply() {
    setApplying(true); setCodeError(""); setPreview(null);
    try { setPreview(await previewDiscount(storeId, code.trim())); } catch (e) { setCodeError(errorMessage(e)); }
    setApplying(false);
  }

  async function place() {
    if (!group) return;
    setBusy(true); setProblem("");
    try {
      const r = await checkout({
        storeId, fulfilmentMethod: method, expectedSubtotalMinor: group.subtotalMinor,
        ...(note.trim() ? { fulfilmentNote: note.trim() } : {}), ...(preview && code.trim() ? { discountCode: code.trim() } : {}),
        ...(method === "delivery" && districtId ? { deliveryDistrictId: districtId, deliveryAddress: address.trim(), expectedDeliveryFeeMinor: fee } : {}),
      }, key);
      router.replace(`/order/${r.order.id}` as never);
    } catch (e) {
      if (e instanceof ApiError && e.code === "PRICE_CHANGED") setProblem(t.checkout.priceChanged);
      else if (e instanceof ApiError && e.code === "DELIVERY_FEE_CHANGED") setProblem("The delivery fee changed. Please check the total below and place the order again.");
      else if (e instanceof ApiError && e.code === "DELIVERY_NOT_OFFERED") setProblem("This store does not deliver any more. Please choose pickup.");
      else if (e instanceof ApiError && e.code === "PICKUP_NOT_OFFERED") setProblem("This store only delivers now. Please choose delivery.");
      else if (e instanceof ApiError && e.code === "ITEMS_UNAVAILABLE") setProblem(t.checkout.itemsUnavailable);
      else if (e instanceof ApiError && e.code === "CART_EMPTY") setProblem(t.checkout.empty);
      else setProblem(errorMessage(e));
      reload(); quote.reload();
      setBusy(false);
    }
  }

  if (loading || quote.loading) return <Screen><Header title={t.checkout.title} /><SkeletonList count={2} /></Screen>;
  if (error && !data) return <Screen><Header title={t.checkout.title} /><ErrorState error={error} onRetry={reload} /></Screen>;
  if (!group) return <Screen><Header title={t.checkout.title} /><EmptyState icon="cart" title={t.checkout.empty} actionLabel={t.common.back} onAction={() => goBack()} /></Screen>;

  const discount = preview?.discountMinor ?? 0;
  const total = group.subtotalMinor - discount + fee;
  return (
    <Screen footer={<Button title={busy ? t.checkout.placing : `${t.checkout.place} · ${money(total)}`} onPress={place} loading={busy} disabled={group.subtotalMinor <= 0 || !deliveryReady} />}>
      <Header title={t.checkout.title} />
      {problem ? <Banner tone="error" text={problem} actionLabel={t.cart.title} onAction={() => goBack()} /> : null}

      <Card>
        <View style={{ flexDirection: "row", alignItems: "center", gap: space.sm }}>
          <Icon name="store" color={colors.primary} />
          <Text variant="title" style={{ flex: 1 }} numberOfLines={1}>{group.store.name}</Text>
        </View>
        {group.items.map((i) => (
          <View key={i.id} style={{ flexDirection: "row", alignItems: "center", gap: space.md }}>
            <View style={{ width: 52 }}><Photo path={i.photoThumbUrl} aspect={1} radiusSize={12} /></View>
            <View style={{ flex: 1 }}>
              <Text variant="bodyStrong" numberOfLines={1}>{i.cropName}</Text>
              <Text variant="muted">{i.quantity} × {i.unit.code === "set" && i.piecesPerSet ? t.listing.setOf(i.piecesPerSet) : i.unit.name.toLowerCase()}</Text>
            </View>
            <Text variant="priceSm">{money(i.lineTotalMinor)}</Text>
          </View>
        ))}
      </Card>

      <View style={{ gap: space.sm }}>
        <Text variant="h2">How do you want to receive it?</Text>
        {q?.offersPickup !== false ? (
          <Choice icon="store" title="Pick up in person" text="Collect it from the vendor yourself" price="Free" selected={method === "pickup"} onPress={() => setMethodChoice("pickup")} disabled={q?.offersDelivery === false} />
        ) : null}
        {q?.offersDelivery ? (
          <Choice icon="truck" title="Delivery" text={q.sameDistrict ? "The vendor brings it to you, same district" : "The vendor brings it to your district"} price={q.deliveryFeeMinor !== null ? money(q.deliveryFeeMinor) : "Choose district"} selected={method === "delivery"} onPress={() => setMethodChoice("delivery")} disabled={q.offersPickup === false} />
        ) : null}
      </View>

      {method === "delivery" ? (
        <Card style={{ gap: space.lg }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: space.md }}>
            <Icon name="pin" color={colors.primary} />
            <View style={{ flex: 1 }}>
              <Text variant="caption">Deliver to district</Text>
              <Text variant="bodyStrong">{districtName ?? "Choose a district"}</Text>
            </View>
            <Button title={changing ? "Done" : "Change"} variant="soft" compact onPress={() => setChanging((c) => !c)} style={{ minHeight: 40, paddingHorizontal: space.lg }} />
          </View>
          {changing ? <DistrictPicker label="Choose your district" value={districtId} onChange={(id) => { setDistrictChoice(id); setChanging(false); }} /> : null}
          <Field icon="pin" label="Address or landmark" hint="So the vendor can find you. The vendor sees it only after you pay." value={address} onChangeText={setAddress} multiline maxLength={200} autoCapitalize="sentences" error={address.length > 0 && !addressOk ? "Add a little more, for example a street or a landmark." : undefined} />
        </Card>
      ) : null}

      <Field icon="list" label={t.checkout.note} hint={t.checkout.noteHint} value={note} onChangeText={setNote} maxLength={200} autoCapitalize="sentences" />

      <Card>
        <Field icon="tag" label={`${t.checkout.discountCode} (${t.common.optional})`} value={code} onChangeText={(v) => { setCode(v.toUpperCase()); setPreview(null); setCodeError(""); }} autoCapitalize="characters" error={codeError || undefined} />
        <Button title={t.checkout.apply} variant="soft" onPress={apply} loading={applying} disabled={code.trim().length < 4} />
        {preview ? <Banner tone="success" text={t.checkout.codeApplied(money(preview.discountMinor))} /> : null}
      </Card>

      <Card style={{ gap: space.sm }}>
        <Text variant="title">Order summary</Text>
        <Row label={t.cart.subtotal} value={money(group.subtotalMinor)} />
        {discount ? <Row label={t.checkout.discount} value={`-${money(discount)}`} good /> : null}
        {method === "delivery" ? <Row label="Delivery" value={q?.deliveryFeeMinor !== null && q?.deliveryFeeMinor !== undefined ? money(fee) : "Choose district"} /> : null}
        <View style={{ height: 1, backgroundColor: colors.border, marginVertical: space.xs }} />
        <Row label={t.checkout.total} value={money(total)} big />
      </Card>
      <Text variant="muted">{t.checkout.holdInfo}</Text>
    </Screen>
  );
}

function Row({ label, value, big, good }: { label: string; value: string; big?: boolean; good?: boolean }) {
  return (
    <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: space.sm }}>
      <Text variant={big ? "title" : "body"} style={big ? undefined : { color: colors.muted }}>{label}</Text>
      <Text variant={big ? "price" : "body"} style={big ? { color: colors.primary } : good ? { color: colors.success, fontFamily: family.semibold } : undefined}>{value}</Text>
    </View>
  );
}
