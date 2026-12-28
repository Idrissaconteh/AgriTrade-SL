import { router, useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { Pressable, View } from "react-native";

import { getNotifications } from "@/api/account";
import { Avatar } from "@/components/Avatar";
import { Badge } from "@/components/Chip";
import { Button } from "@/components/Button";
import { Card } from "@/components/Card";
import { GuestGate } from "@/components/GuestGate";
import { ConfirmSheet } from "@/components/ConfirmSheet";
import { Icon, type IconName } from "@/components/Icon";
import { Screen } from "@/components/Screen";
import { Banner, errorMessage } from "@/components/States";
import { Text } from "@/components/Text";
import { Segmented } from "@/features/orders/OrdersScreen";
import { useApi } from "@/hooks/useApi";
import { t } from "@/lib/strings";
import { useSession } from "@/session/SessionProvider";
import { colors, space } from "@/theme/tokens";

/** One tappable row of a settings list: a round icon, the title, an optional note, and a chevron. */
function Row({ icon, title, note, onPress, last, badge }: { icon: IconName; title: string; note?: string; onPress: () => void; last?: boolean; badge?: string }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={note ? `${title}, ${note}` : title} onPress={onPress}
      style={({ pressed }) => [{ flexDirection: "row", alignItems: "center", gap: space.md, paddingVertical: space.md, borderBottomWidth: last ? 0 : 1, borderBottomColor: colors.border, opacity: pressed ? 0.7 : 1 }]}>
      <View style={{ width: 42, height: 42, borderRadius: 21, backgroundColor: colors.primarySoft, alignItems: "center", justifyContent: "center" }}>
        <Icon name={icon} color={colors.primary} strong />
      </View>
      <View style={{ flex: 1 }}>
        <Text variant="bodyStrong">{title}</Text>
        {note ? <Text variant="muted">{note}</Text> : null}
      </View>
      {badge ? <Badge label={badge} tone="gold" /> : null}
      <Icon name="chevron-right" color={colors.muted} />
    </Pressable>
  );
}

/** The Profile tab for both buyers and vendors: who you are, your role, your settings, log out. */
export function ProfileScreen() {
  const { user, signOut, switchRole, addRole, isGuest } = useSession();
  const notes = useApi<Awaited<ReturnType<typeof getNotifications>>>(isGuest ? null : "/notifications");
  const [confirmOut, setConfirmOut] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const reloadNotes = notes.reload;
  useFocusEffect(useCallback(() => { reloadNotes(); }, [reloadNotes]));
  if (isGuest) return <GuestGate icon="profile" title={t.guest.profileTitle} text={t.guest.profileText} />;
  if (!user) return null;

  const vendor = user.activeRole === "vendor";
  const hasBoth = user.roles.includes("buyer") && user.roles.includes("vendor");
  async function change(role: "buyer" | "vendor") {
    setError(null);
    try { await switchRole(role); router.replace("/"); } catch (e) { setError(e); }
  }
  async function add(role: "buyer" | "vendor") {
    setError(null);
    try { await addRole(role); router.replace("/"); } catch (e) { setError(e); }
  }
  async function out() {
    setBusy(true);
    await signOut();
    router.replace("/");
  }
  const unread = notes.data?.unread ?? 0;

  return (
    <Screen>
      <Text variant="h1">{t.profile.title}</Text>
      {user.email && !user.emailVerified ? (
        <Banner tone="warning" text={t.verify.banner} actionLabel={t.verify.bannerAction} onAction={() => router.push("/confirm-email" as never)} />
      ) : null}
      {error ? <Banner tone="error" text={errorMessage(error)} /> : null}

      <Card style={{ alignItems: "center", gap: space.sm, paddingVertical: space.xl }}>
        <Avatar name={user.displayName} size={76} tone="solid" />
        <Text variant="h2">{user.displayName}</Text>
        <Text variant="muted">{[user.phone, user.email].filter(Boolean).join("  ·  ")}</Text>
        <View style={{ flexDirection: "row", justifyContent: "center" }}><Badge icon={vendor ? "store" : "cart"} label={vendor ? t.profile.vendor : t.profile.buyer} tone="good" /></View>
      </Card>

      {hasBoth ? (
        <View style={{ gap: space.sm }}>
          <Text variant="label">{t.profile.role}</Text>
          <Segmented value={user.activeRole === "vendor" ? "vendor" : "buyer"} onChange={change} items={[["buyer", t.profile.buyer], ["vendor", t.profile.vendor]]} />
        </View>
      ) : (
        <Card onPress={() => add(user.roles.includes("vendor") ? "buyer" : "vendor")} label={user.roles.includes("vendor") ? t.account.alsoBuyer : t.account.alsoVendor} style={{ backgroundColor: colors.primarySoft, borderColor: colors.primarySoft }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: space.md }}>
            <Icon name={user.roles.includes("vendor") ? "cart" : "store"} size="lg" color={colors.primaryDark} />
            <View style={{ flex: 1 }}>
              <Text variant="bodyStrong" style={{ color: colors.primaryDark }}>{user.roles.includes("vendor") ? t.account.alsoBuyer : t.account.alsoVendor}</Text>
              <Text variant="small" style={{ color: colors.primaryDark }}>{user.roles.includes("vendor") ? t.account.alsoBuyerText : t.account.alsoVendorText}</Text>
            </View>
            <Icon name="chevron-right" color={colors.primaryDark} />
          </View>
        </Card>
      )}

      <Card style={{ gap: 0, paddingVertical: space.xs }}>
        {!vendor ? <Row icon="cart" title="Shopping cart" note="Review your produce and check out" onPress={() => router.push("/(buyer)/cart" as never)} /> : null}
        <Row icon="bell" title={t.account.notifications} badge={unread ? t.account.unread(unread) : undefined} onPress={() => router.push("/notifications" as never)} />
        {vendor ? <Row icon="bell" title="Messages & Notices" note="Administrator messages, warnings and appeals" onPress={() => router.push("/vendor/messages" as never)} /> : null}
        <Row icon="help" title="AgriTrade Assistant" note="Get help with orders, payments and technical problems" onPress={() => router.push("/assistant" as never)} />
        <Row icon="trend-up" title={t.prices.open} note="Market prices and alerts" onPress={() => router.push("/prices" as never)} />
        {vendor ? <Row icon="store" title={t.account.editStore} onPress={() => router.push("/vendor/edit-store" as never)} /> : <Row icon="block" title={t.account.blocked} onPress={() => router.push("/account/blocked" as never)} />}
        {vendor ? <Row icon="wallet" title={t.vendor.earningsTitle} onPress={() => router.push("/vendor/earnings" as never)} /> : null}
        <Row icon="lock" title={t.account.password} onPress={() => router.push("/account/password" as never)} last />
      </Card>

      <Button title={t.profile.logout} icon="logout" variant="secondary" onPress={() => setConfirmOut(true)} />
      <ConfirmSheet visible={confirmOut} title={t.profile.logoutTitle} consequence={t.profile.logoutText} confirmLabel={t.profile.logout} busy={busy} onConfirm={out} onCancel={() => setConfirmOut(false)} />
    </Screen>
  );
}
