import { router, useFocusEffect } from "expo-router";
import { useCallback } from "react";
import { Pressable, View } from "react-native";

import { markNotificationsRead, type NotificationRow } from "@/api/account";
import { Button } from "@/components/Button";
import { Header } from "@/components/Header";
import { Icon } from "@/components/Icon";
import { Screen } from "@/components/Screen";
import { EmptyState, ErrorState, SkeletonList } from "@/components/States";
import { Text } from "@/components/Text";
import { useApi } from "@/hooks/useApi";
import { ago } from "@/lib/format";
import { describe } from "@/lib/notices";
import { t } from "@/lib/strings";
import { useSession } from "@/session/SessionProvider";
import { colors, radius, space } from "@/theme/tokens";

/** Where tapping a notice goes, if anywhere. */
function target(n: NotificationRow, role: string | undefined): string | null {
  const p = n.payload as Record<string, string | undefined>;
  if (['communication_message', 'communication_warning', 'communication_announcement'].includes(n.type)) {
    return role === 'vendor' && typeof p.threadId === 'string'
      && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(p.threadId)
      ? `/vendor/messages?threadId=${encodeURIComponent(p.threadId)}` : null;
  }
  if (p.orderId) return role === "vendor" ? `/vendor/order/${p.orderId}` : `/order/${p.orderId}`;
  if (n.type === "price_alert") return "/prices";
  if (p.listingId && role === "vendor") return `/vendor/listing/${p.listingId}`;
  if ((n.type.startsWith("withdrawal_") || n.type === "platform_fee_changed") && role === "vendor") return "/vendor/earnings";
  return null;
}

export default function NotificationsScreen({ title = t.account.notifications }: { title?: string } = {}) {
  const { user } = useSession();
  const { data, error, loading, reload } = useApi<{ items: NotificationRow[]; unread: number }>("/notifications");
  useFocusEffect(useCallback(() => { reload(); }, [reload]));

  async function readAll() { try { await markNotificationsRead(); reload(); } catch { /* the list stays as it is */ } }
  async function open(n: NotificationRow) {
    if (!n.readAt) { try { await markNotificationsRead([n.id]); } catch { /* not important */ } }
    const to = target(n, user?.activeRole);
    if (to) router.push(to as never); else reload();
  }

  return (
    <Screen onRefresh={reload}>
      <Header title={title} />
      {loading ? <SkeletonList count={3} /> : error && !data ? <ErrorState error={error} onRetry={reload} /> : !data || data.items.length === 0 ? (
        <EmptyState icon="bell" title={t.account.notificationsNone} text={t.account.notificationsNoneText} />
      ) : (
        <View style={{ gap: space.sm }}>
          {data.unread > 0 ? <Button title={t.account.markAllRead} variant="link" onPress={readAll} /> : null}
          {data.items.map((n) => {
            const d = describe(n);
            return (
              <Pressable key={n.id} accessibilityRole="button" accessibilityLabel={d.text} onPress={() => open(n)}
                style={{ flexDirection: "row", gap: space.md, padding: space.md, borderRadius: radius.md, borderWidth: 1, borderColor: n.readAt ? colors.border : colors.primary, backgroundColor: n.readAt ? colors.surface : colors.successBg }}>
                <View style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: n.readAt ? colors.surfaceAlt : colors.surface, alignItems: "center", justifyContent: "center" }}><Icon name={d.icon} color={colors.primary} strong={!n.readAt} /></View>
                <View style={{ flex: 1, gap: space.xs }}>
                  <Text variant="body" style={{ fontWeight: n.readAt ? "400" : "700" }}>{d.text}</Text>
                  <Text variant="muted">{ago(n.createdAt)}</Text>
                </View>
              </Pressable>
            );
          })}
        </View>
      )}
    </Screen>
  );
}
