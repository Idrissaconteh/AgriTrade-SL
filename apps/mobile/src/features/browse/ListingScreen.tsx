import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";
import { FlatList, Pressable, ScrollView, StyleSheet, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { addToCart, recordView, type ListingDetail } from "@/api/browse";
import { useGuestCart } from "@/session/guestCart";
import { useSession } from "@/session/SessionProvider";
import { ApiError } from "@/api/client";
import { goBack } from "@/lib/navigation";
import { Avatar } from "@/components/Avatar";
import { Button, IconButton } from "@/components/Button";
import { Card } from "@/components/Card";
import { Icon, type IconName } from "@/components/Icon";
import { Header } from "@/components/Header";
import { Screen } from "@/components/Screen";
import { Banner, EmptyState, ErrorState, errorMessage, SkeletonList } from "@/components/States";
import { Text } from "@/components/Text";
import { decorativeAccessibilityProps } from "@/lib/accessibility";
import { ReportSheet } from "@/features/account/ReportSheet";
import { useApi } from "@/hooks/useApi";
import { money } from "@/lib/format";
import { t } from "@/lib/strings";
import { colors, family, radius, shadow, space } from "@/theme/tokens";
import { Photo, Stars, Stepper } from "./parts";

type Option = ListingDetail["options"][number];
const stepFor = (unit: string) => (unit === "kg" || unit === "lb" ? 0.5 : 1);
const optionName = (o: Option) => (o.unit.code === "set" && o.piecesPerSet ? t.listing.setOf(o.piecesPerSet) : o.unit.name);

/** Photos you swipe through, with the back and report buttons floating on top and dots to show which photo you are on. */
function Hero({ photos, onReport }: { photos: ListingDetail["photos"]; onReport: () => void }) {
  const { width } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const [page, setPage] = useState(0);
  const h = Math.min(width * 0.95, 380);
  return (
    <View>
      {photos.length ? (
        <FlatList
          data={photos}
          horizontal
          pagingEnabled
          showsHorizontalScrollIndicator={false}
          keyExtractor={(p) => p.url}
          onMomentumScrollEnd={(e) => setPage(Math.round(e.nativeEvent.contentOffset.x / width))}
          renderItem={({ item }) => <View style={{ width }}><Photo path={item.url} height={h} rounded={false} /></View>}
        />
      ) : <Photo path={null} height={h} rounded={false} />}
      <View style={[styles.topBar, { top: insets.top + space.sm }]} pointerEvents="box-none">
        <IconButton icon="back" label={t.common.back} onPress={() => goBack()} />
        <IconButton icon="flag" label={t.account.report} onPress={onReport} />
      </View>
      {photos.length > 1 ? (
        <View style={styles.dots} {...decorativeAccessibilityProps()}>
          {photos.map((p, i) => <View key={p.url} style={[styles.dot, i === page && { backgroundColor: colors.onPrimary, width: 20 }]} />)}
        </View>
      ) : null}
    </View>
  );
}

function Tile({ icon, label, value }: { icon: IconName; label: string; value: string }) {
  return (
    <View style={styles.tile}>
      <Icon name={icon} size="md" color={colors.primary} />
      <Text variant="caption">{label}</Text>
      <Text variant="bodyStrong" numberOfLines={1} style={{ fontSize: 14 }}>{value}</Text>
    </View>
  );
}

function Perk({ icon, text }: { icon: IconName; text: string }) {
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: space.md, paddingVertical: 6, borderRadius: radius.pill, backgroundColor: colors.primarySoft }}>
      <Icon name={icon} size="sm" color={colors.primaryDark} strong />
      <Text variant="caption" style={{ color: colors.primaryDark, fontFamily: family.semibold }}>{text}</Text>
    </View>
  );
}

/** Produce detail: photos, price, how fresh, how it is sold, who sells it, and Add to cart. */
export function ListingScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { data, error, loading, reload } = useApi<{ view: "buyer" | "owner"; listing: ListingDetail }>(id ? `/listings/${id}` : null);
  const listing = data?.listing;
  const [optionId, setOptionId] = useState<string | null>(null);
  const [qty, setQty] = useState(1);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: "success" | "error"; text: string; cart?: boolean } | null>(null);
  const [reporting, setReporting] = useState(false);
  const [reported, setReported] = useState(false);
  const { isGuest } = useSession();
  const guestCart = useGuestCart();

  useEffect(() => { if (id && !isGuest) recordView(id); }, [id, isGuest]); // a guest has no account to record it for

  const buyable = listing?.options.filter((o) => o.stockState !== "sold_out") ?? [];
  const chosen = listing?.options.find((o) => o.id === (optionId ?? buyable[0]?.id));

  function choose(o: Option) {
    setOptionId(o.id);
    setQty(Math.max(o.minOrderQty, 1));
    setMsg(null);
  }

  async function add() {
    if (!chosen) return;
    setBusy(true);
    setMsg(null);
    try {
      if (isGuest) {
        // no account yet: the cart is kept on the phone and joins the account at sign in
        if (guestCart.add(chosen.id, qty, chosen.priceMinor) === "full") throw new Error("Your cart is full. Remove something first.");
      } else {
        await addToCart(chosen.id, qty);
      }
      setMsg({ tone: "success", text: t.listing.added, cart: true });
    } catch (e) {
      setMsg({ tone: "error", text: errorMessage(e) });
    }
    setBusy(false);
  }

  if (loading) return <Screen><Header /><SkeletonList count={2} /></Screen>;
  if (error && !listing) {
    if (error instanceof ApiError && error.code === "NOT_FOUND") {
      return <Screen><Header /><EmptyState icon="leaf" title={t.listing.notFound} actionLabel={t.common.back} onAction={() => goBack()} /></Screen>;
    }
    return <Screen><Header /><ErrorState error={error} onRetry={reload} /></Screen>;
  }
  if (!listing) return null;

  const minQty = chosen ? Math.max(chosen.minOrderQty, 1) : 1;
  const total = chosen ? Math.round(chosen.priceMinor * qty) : 0;
  const s = listing.store;
  const stockText = chosen ? t.stock[chosen.stockState] : "";
  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: space.xl }}>
        <Hero photos={listing.photos} onReport={() => (isGuest ? router.push("/login" as never) : setReporting(true))} />
        <View style={styles.sheet}>
          <View style={{ gap: space.sm }}>
            <Text variant="h1">{listing.crop.name}</Text>
            <View style={{ flexDirection: "row", alignItems: "center", gap: space.md, flexWrap: "wrap" }}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
                <Icon name="pin" size="sm" color={colors.muted} />
                <Text variant="muted">{listing.district}</Text>
              </View>
              <Stars rating={s.rating} compact />
            </View>
            {chosen ? (
              <Text style={styles.bigPrice}>{money(chosen.priceMinor)}<Text variant="muted"> / {optionName(chosen).toLowerCase()}</Text></Text>
            ) : null}
          </View>

          <View style={{ flexDirection: "row", gap: space.sm }}>
            <Tile icon="leaf" label="Freshness" value={t.freshness[listing.freshness.label]} />
            <Tile icon="calendar" label="Harvested" value={listing.harvestedDaysAgo === 0 ? "Today" : listing.harvestedDaysAgo === 1 ? "Yesterday" : `${listing.harvestedDaysAgo} days ago`} />
            <Tile icon="clock" label="Time left" value={listing.freshness.daysLeft <= 0 ? "Past its best" : `${listing.freshness.daysLeft} days`} />
          </View>

          <Card onPress={() => router.push(`/store/${s.id}` as never)} label={`${t.listing.store}: ${s.name}`} style={{ gap: space.md }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: space.md }}>
              <Avatar name={s.name} size={48} />
              <View style={{ flex: 1, gap: 2 }}>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
                  <Text variant="bodyStrong" numberOfLines={1} style={{ flexShrink: 1 }}>{s.name}</Text>
                  {s.verified ? <Icon name="verified" size={16} color={colors.primary} strong /> : null}
                </View>
                {s.rating ? <Stars rating={s.rating} /> : <Text variant="muted">New store</Text>}
              </View>
              <Icon name="chevron-right" color={colors.muted} />
            </View>
            <View style={{ flexDirection: "row", gap: space.sm, flexWrap: "wrap" }}>
              {s.offersPickup ? <Perk icon="store" text="Pick up in person" /> : null}
              {s.offersDelivery ? <Perk icon="truck" text="Delivers to you" /> : null}
            </View>
          </Card>

          {buyable.length === 0 ? <Banner tone="warning" text={t.listing.soldOut} /> : null}

          <View style={{ gap: space.md }}>
            <Text variant="h2">{t.listing.option}</Text>
            <View style={{ gap: space.sm }}>
              {listing.options.map((o) => {
                const sold = o.stockState === "sold_out";
                const selected = chosen?.id === o.id;
                return (
                  <Pressable
                    key={o.id}
                    accessibilityRole="radio"
                    accessibilityState={{ selected, disabled: sold }}
                    accessibilityLabel={`${optionName(o)}, ${money(o.priceMinor)}, ${t.stock[o.stockState]}`}
                    disabled={sold}
                    onPress={() => choose(o)}
                    style={[styles.option, selected && { borderColor: colors.primary, backgroundColor: colors.primarySoft }, sold && { opacity: 0.5 }]}
                  >
                    <View style={[styles.radio, selected && { borderColor: colors.primary, backgroundColor: colors.primary }]}>
                      {selected ? <Icon name="check" size={14} color={colors.onPrimary} strong /> : null}
                    </View>
                    <View style={{ flex: 1, gap: 2 }}>
                      <Text variant="bodyStrong">{optionName(o)}</Text>
                      <Text variant="muted">{t.stock[o.stockState]}{o.minOrderQty > 1 ? ` · ${t.listing.minimum(o.minOrderQty, o.unit.name.toLowerCase())}` : ""}{o.note ? ` · ${o.note}` : ""}</Text>
                    </View>
                    <Text variant="priceSm">{money(o.priceMinor)}</Text>
                  </Pressable>
                );
              })}
            </View>
          </View>

          {chosen ? (
            <View style={styles.qtyRow}>
              <View>
                <Text variant="label">{t.listing.quantity}</Text>
                <Text variant="caption">{chosen.unit.name.toLowerCase()} · {stockText}</Text>
              </View>
              <Stepper value={qty} min={minQty} step={stepFor(chosen.unit.code)} onChange={(v) => { setQty(v); setMsg(null); }} label={t.listing.quantity} />
            </View>
          ) : null}

          {msg ? <Banner tone={msg.tone} text={msg.text} actionLabel={msg.cart ? t.listing.viewCart : undefined} onAction={msg.cart ? () => router.dismissTo("/(buyer)/cart" as never) : undefined} /> : null}

          {listing.description ? <View style={{ gap: space.xs }}><Text variant="h2">{t.listing.about}</Text><Text variant="body" style={{ color: colors.muted }}>{listing.description}</Text></View> : null}
          {listing.extras.length ? (
            <View style={{ gap: space.sm }}>
              <Text variant="h2">{t.listing.details}</Text>
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space.sm }}>
                {listing.extras.map((e, i) => (
                  <View key={i} style={styles.extra}><Text variant="caption">{e.field}</Text><Text variant="bodyStrong" style={{ fontSize: 14 }}>{e.value}</Text></View>
                ))}
              </View>
            </View>
          ) : null}
          {reported ? <Banner tone="success" text={t.account.reportDone} /> : null}
        </View>
      </ScrollView>

      {buyable.length ? (
        <View style={styles.footer}>
          <View>
            <Text variant="caption">{t.listing.total}</Text>
            <Text variant="price">{money(total)}</Text>
          </View>
          <View style={{ flex: 1 }}>
            <Button title={busy ? t.listing.adding : t.listing.addToCart} icon="cart" onPress={add} loading={busy} disabled={!chosen} />
          </View>
        </View>
      ) : null}
      {reporting ? <ReportSheet targetType="listing" targetId={listing.id} onClose={() => setReporting(false)} onSent={() => setReported(true)} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  topBar: { position: "absolute", left: space.lg, right: space.lg, flexDirection: "row", justifyContent: "space-between" },
  dots: { position: "absolute", bottom: 40, alignSelf: "center", flexDirection: "row", gap: 6 },
  dot: { width: 8, height: 8, borderRadius: 4, backgroundColor: "rgba(255,255,255,0.6)" },
  sheet: { marginTop: -28, padding: space.lg, paddingTop: space.xl, gap: space.xl, backgroundColor: colors.bg, borderTopLeftRadius: radius.xl, borderTopRightRadius: radius.xl },
  bigPrice: { fontFamily: family.extrabold, fontSize: 30, lineHeight: 36, color: colors.primaryDark },
  tile: { flex: 1, gap: 2, padding: space.md, borderRadius: radius.lg, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, alignItems: "flex-start" },
  option: { flexDirection: "row", alignItems: "center", gap: space.md, padding: space.md, minHeight: 68, borderRadius: radius.lg, borderWidth: 2, borderColor: colors.border, backgroundColor: colors.surface },
  radio: { width: 24, height: 24, borderRadius: 12, borderWidth: 2, borderColor: colors.borderStrong, alignItems: "center", justifyContent: "center" },
  qtyRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: space.md, padding: space.md, borderRadius: radius.lg, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
  extra: { paddingHorizontal: space.md, paddingVertical: space.sm, borderRadius: radius.md, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
  footer: { flexDirection: "row", alignItems: "center", gap: space.lg, padding: space.lg, paddingBottom: space.xl, backgroundColor: colors.surface, borderTopLeftRadius: radius.xl, borderTopRightRadius: radius.xl, ...shadow.lg },
});
