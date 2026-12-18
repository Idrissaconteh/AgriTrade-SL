import { router, useFocusEffect } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { View } from "react-native";

import { previewGuestCart, removeCartItem, updateCartItem, type Cart, type CartGroup, type CartItem } from "@/api/orders";
import { Button, IconButton } from "@/components/Button";
import { Card } from "@/components/Card";
import { Icon } from "@/components/Icon";
import { Screen } from "@/components/Screen";
import { Banner, EmptyState, errorMessage, ErrorState, SkeletonList } from "@/components/States";
import { Text } from "@/components/Text";
import { Photo, Stepper } from "@/features/browse/parts";
import { useApi } from "@/hooks/useApi";
import { money } from "@/lib/format";
import { t } from "@/lib/strings";
import { useGuestCart } from "@/session/guestCart";
import { useSession } from "@/session/SessionProvider";
import { colors, space } from "@/theme/tokens";

const stepFor = (unit: string) => (unit === "kg" || unit === "lb" ? 0.5 : 1);
const unitLabel = (i: CartItem) => (i.unit.code === "set" && i.piecesPerSet ? t.listing.setOf(i.piecesPerSet) : i.unit.name.toLowerCase());

function Line({ item, busy, onQty, onRemove }: { item: CartItem; busy: boolean; onQty: (q: number) => void; onRemove: () => void }) {
  return (
    <View style={{ gap: space.sm }}>
      <View style={{ flexDirection: "row", gap: space.md }}>
        <View style={{ width: 84 }}><Photo path={item.photoThumbUrl} aspect={1} radiusSize={16} /></View>
        <View style={{ flex: 1, justifyContent: "space-between", gap: space.xs }}>
          <View style={{ flexDirection: "row", justifyContent: "space-between", gap: space.sm }}>
            <View style={{ flex: 1 }}>
              <Text variant="bodyStrong" numberOfLines={1}>{item.cropName}</Text>
              <Text variant="muted">{money(item.priceMinor)} / {unitLabel(item)}</Text>
            </View>
            <IconButton icon="trash" tone="ghost" size={40} label={`${t.cart.remove} ${item.cropName}`} onPress={onRemove} disabled={busy} />
          </View>
          <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
            {item.status === "not_available" ? <View /> : <Stepper small value={item.quantity} min={stepFor(item.unit.code)} step={stepFor(item.unit.code)} onChange={(q) => !busy && onQty(q)} label={item.cropName} />}
            <Text variant="priceSm">{money(item.lineTotalMinor)}</Text>
          </View>
        </View>
      </View>
      {item.priceChanged ? <Banner tone="warning" text={t.cart.priceChanged(money(item.priceSeenMinor), money(item.priceMinor))} /> : null}
      {item.status === "not_available" ? <Banner tone="error" text={t.cart.notAvailable} /> : null}
      {item.status === "insufficient_stock" ? <Banner tone="error" text={t.cart.insufficient(item.available)} /> : null}
      {item.status === "below_minimum" ? <Banner tone="error" text={t.cart.belowMinimum} /> : null}
    </View>
  );
}

interface GroupProps {
  group: CartGroup;
  busy: boolean;
  onQty: (item: CartItem, q: number) => void;
  onRemove: (item: CartItem) => void;
  onCheckout: (group: CartGroup) => void;
  checkoutLabel: string;
}

function Group({ group, busy, onQty, onRemove, onCheckout, checkoutLabel }: GroupProps) {
  const blocked = group.items.some((i) => i.status !== "ok");
  return (
    <Card style={{ gap: space.lg }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: space.sm }}>
        <View style={{ width: 36, height: 36, borderRadius: 18, backgroundColor: colors.primarySoft, alignItems: "center", justifyContent: "center" }}>
          <Icon name="store" size="md" color={colors.primary} />
        </View>
        <View style={{ flex: 1 }}>
          <Text variant="caption">{t.cart.fromStore}</Text>
          <Text variant="title" numberOfLines={1}>{group.store.name}</Text>
        </View>
      </View>
      {group.items.map((i, n) => (
        <View key={i.id} style={n ? { borderTopWidth: 1, borderTopColor: colors.border, paddingTop: space.lg } : undefined}>
          <Line item={i} busy={busy} onQty={(q) => onQty(i, q)} onRemove={() => onRemove(i)} />
        </View>
      ))}
      <View style={{ gap: space.xs, paddingTop: space.md, borderTopWidth: 1, borderTopColor: colors.border }}>
        <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
          <Text variant="body">{t.cart.subtotal}</Text>
          <Text variant="price">{money(group.subtotalMinor)}</Text>
        </View>
        <View style={{ flexDirection: "row", alignItems: "center", gap: space.xs }}>
          <Icon name="truck" size="sm" color={colors.muted} />
          <Text variant="muted">Delivery, if you choose it, is added at checkout.</Text>
        </View>
      </View>
      {blocked ? <Text variant="error">{t.cart.fixFirst}</Text> : null}
      <Button title={checkoutLabel} iconRight="forward" onPress={() => onCheckout(group)} disabled={blocked || busy || group.subtotalMinor <= 0} />
    </Card>
  );
}

/** The Cart tab: for a guest the cart kept on the phone, for a signed in buyer the account cart. */
export function CartScreen() {
  const { isGuest } = useSession();
  return isGuest ? <GuestCart /> : <AccountCart />;
}

/** The account cart: items grouped by store, change amounts, remove, then check out one store at a time. */
function AccountCart() {
  const { data, error, loading, reload } = useApi<Cart>("/cart");
  const { cartNote, dismissCartNote, consumeLanding } = useSession();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<unknown>(null);
  useFocusEffect(useCallback(() => { reload(); }, [reload]));
  useEffect(() => { consumeLanding(); }, [consumeLanding]); // arrived here after sign in: done

  function run(fn: () => Promise<unknown>) {
    setBusy(true); setProblem(null);
    fn().then(() => reload()).catch((e) => { setProblem(e); reload(); }).finally(() => setBusy(false));
  }

  if (loading) return <Screen><Text variant="h1">{t.cart.title}</Text><SkeletonList count={2} /></Screen>;
  if (error && !data) return <Screen><Text variant="h1">{t.cart.title}</Text><ErrorState error={error} onRetry={reload} /></Screen>;
  const groups = data?.groups ?? [];
  return (
    <Screen onRefresh={reload}>
      <Text variant="h1">{t.cart.title}</Text>
      {cartNote ? <Banner tone="warning" text={cartNote} actionLabel={t.common.done} onAction={dismissCartNote} /> : null}
      {problem ? <Banner tone="error" text={errorMessage(problem)} /> : null}
      {groups.length === 0 ? (
        <EmptyState icon="cart" title={t.cart.emptyTitle} text={t.cart.emptyText} actionLabel={t.cart.browse} onAction={() => router.navigate("/(buyer)/home" as never)} />
      ) : (
        <>
          {groups.length > 1 ? <Text variant="muted">{t.cart.oneOrderPerVendor}</Text> : null}
          {groups.map((g) => (
            <Group key={g.store.id} group={g} busy={busy} checkoutLabel={t.cart.checkout}
              onQty={(i, q) => run(() => updateCartItem(i.id, q))} onRemove={(i) => run(() => removeCartItem(i.id))}
              onCheckout={(grp) => router.push(`/checkout/${grp.store.id}` as never)} />
          ))}
        </>
      )}
    </Screen>
  );
}

/**
 * A guest's cart. The items are only on this phone; the server prices them (current price and stock) so the screen looks like the
 * account cart. Checkout asks the person to sign in, and the cart then joins their account.
 */
function GuestCart() {
  const { ready, items, remove, setQuantity } = useGuestCart();
  const [data, setData] = useState<Awaited<ReturnType<typeof previewGuestCart>> | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [loading, setLoading] = useState(true);
  const latest = useRef(0);

  const load = useCallback(async () => {
    if (!ready) return;
    const lines = items;
    const mine = ++latest.current;
    if (!lines.length) { setData({ groups: [], missing: [] }); setError(null); setLoading(false); return; }
    try {
      const r = await previewGuestCart(lines.map((i) => ({ optionId: i.optionId, quantity: i.quantity, priceSeenMinor: i.priceSeenMinor })));
      if (mine !== latest.current) return; // a newer answer is on its way
      setData(r); setError(null);
      r.missing.forEach(remove); // gone from the market: drop it from the phone cart
    } catch (e) {
      if (mine === latest.current) setError(e);
    } finally {
      if (mine === latest.current) setLoading(false);
    }
  }, [ready, items, remove]);

  // runs when the screen is shown and again whenever the phone cart changes (load follows the items)
  useFocusEffect(useCallback(() => { void load(); }, [load]));

  if (!ready || (loading && !data)) return <Screen><Text variant="h1">{t.cart.title}</Text><SkeletonList count={2} /></Screen>;
  if (error && !data) return <Screen><Text variant="h1">{t.cart.title}</Text><ErrorState error={error} onRetry={load} /></Screen>;
  const groups = data?.groups ?? [];
  return (
    <Screen onRefresh={load}>
      <Text variant="h1">{t.cart.title}</Text>
      {groups.length === 0 ? (
        <EmptyState icon="cart" title={t.cart.emptyTitle} text={t.cart.emptyText} actionLabel={t.cart.browse} onAction={() => router.navigate("/(buyer)/home" as never)} />
      ) : (
        <>
          <Banner tone="success" text={t.cart.guestNote} />
          {groups.length > 1 ? <Text variant="muted">{t.cart.oneOrderPerVendor}</Text> : null}
          {groups.map((g) => (
            <Group key={g.store.id} group={g} busy={false} checkoutLabel={t.cart.signInToCheckout}
              onQty={(i, q) => setQuantity(i.optionId, q, i.priceMinor)} onRemove={(i) => remove(i.optionId)}
              onCheckout={() => router.push("/login" as never)} />
          ))}
          <Button title={t.cart.newHere} variant="link" onPress={() => router.push("/signup" as never)} />
        </>
      )}
    </Screen>
  );
}
