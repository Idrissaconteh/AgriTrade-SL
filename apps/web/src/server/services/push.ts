// server/services/push.ts
// Phone push notifications through Expo's push service (E3). A phone registers its token after sign-in; the job `push-send`
// sends every unpushed notice from the last day to the phones of that user, once (notifications.pushed_at). In-app notices
// stay the source of truth: a failed push never loses anything. The sender is a parameter so tests do not call the internet.
// NOTE: push needs a development build or a standalone app, not Expo Go (Android), see the mobile docs.
import { and, eq, gte, inArray, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '@/server/db';
import { notifications, pushTokens } from '@/server/db/schema';
import { addDays, now } from '@/server/lib/time';
import type { AuthUser } from '@/server/auth/types';

const tokenInput = z.object({
  token: z.string().trim().regex(/^(Expo|Exponent)PushToken\[[A-Za-z0-9_-]{10,100}\]$/, 'That is not an Expo push token'),
  platform: z.enum(['ios', 'android', 'web']).optional(),
}).strict();

export async function registerPushToken(user: AuthUser, raw: unknown) {
  const input = tokenInput.parse(raw);
  // the token belongs to whoever signed in on that phone last
  await db.insert(pushTokens).values({ userId: user.id, token: input.token, platform: input.platform ?? null })
    .onConflictDoUpdate({ target: pushTokens.token, set: { userId: user.id, platform: input.platform ?? null, lastSeenAt: now() } });
  return { ok: true };
}

export async function removePushToken(user: AuthUser, raw: unknown) {
  const input = tokenInput.pick({ token: true }).parse(raw);
  await db.delete(pushTokens).where(and(eq(pushTokens.userId, user.id), eq(pushTokens.token, input.token)));
  return { ok: true };
}

/** A short line for the lock screen. The full sentence is in the app. Unknown kinds get a kind generic line. */
export function pushText(type: string): { title: string; body: string } {
  const t: Record<string, string> = {
    order_paid: 'A buyer paid for an order. Get it ready to hand over.',
    order_paid_buyer: 'Your payment went through.',
    order_fulfilled: 'Your order was handed over. Please confirm you received it.',
    order_disputed: 'A problem was reported on an order.',
    rating_received: 'You got a new rating.',
    refund_paid: 'Your refund was paid.',
    withdrawal_completed: 'Your withdrawal was sent.',
    withdrawal_failed: 'Your withdrawal did not go through.',
    vendor_approved: 'You are approved! Your store is ready.',
    vendor_rejected: 'We need you to fix something.',
    platform_fee_changed: 'The AgriTrade fee for new orders has changed. Open your notifications for the new rate.',
    stock_confirm_prompt: 'Is your produce still available?',
    price_alert: 'A market price you follow has changed.',
    communication_message: 'You have a new private AgriTrade message. Open the app to read it.',
    communication_warning: 'You have an official AgriTrade notice. Open the app to read it.',
    communication_announcement: 'AgriTrade has a new marketplace announcement.',
  };
  return { title: 'AgriTrade', body: t[type] ?? 'You have a new notice.' };
}

export interface PushMessage { to: string; title: string; body: string; data: { notificationId: string; type: string } }
export type PushSender = (messages: PushMessage[]) => Promise<Array<{ status: 'ok' | 'error'; error?: string }>>;

export const expoSender: PushSender = async (messages) => {
  const res = await fetch('https://exp.host/--/api/v2/push/send', {
    method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify(messages),
  });
  if (!res.ok) throw new Error(`push service answered ${res.status}`);
  const body = (await res.json()) as { data?: Array<{ status: 'ok' | 'error'; details?: { error?: string } }> };
  return (body.data ?? []).map((d) => ({ status: d.status, error: d.details?.error }));
};

/** Send unpushed notices (newest day only) to the phones of their users. Returns the number of notices pushed. */
export async function sendPendingPushes(batch = 100, send: PushSender = expoSender): Promise<number> {
  const due = await db.select({ id: notifications.id, userId: notifications.userId, type: notifications.type }).from(notifications)
    .where(and(isNull(notifications.pushedAt), gte(notifications.createdAt, addDays(now(), -1)),
      sql`exists (select 1 from push_tokens pt where pt.user_id = ${notifications.userId})`))
    .orderBy(notifications.createdAt).limit(batch);
  if (!due.length) return 0;
  const tokens = await db.select().from(pushTokens).where(inArray(pushTokens.userId, [...new Set(due.map((d) => d.userId))]));
  const messages: PushMessage[] = [];
  for (const n of due) {
    for (const tk of tokens.filter((t) => t.userId === n.userId)) messages.push({ to: tk.token, ...pushText(n.type), data: { notificationId: n.id, type: n.type } });
  }
  const tickets = await send(messages); // a thrown error leaves the notices unpushed; the next run tries again
  const dead: string[] = [];
  tickets.forEach((t, i) => { if (t.status === 'error' && t.error === 'DeviceNotRegistered') dead.push(messages[i].to); });
  if (dead.length) await db.delete(pushTokens).where(inArray(pushTokens.token, dead));
  await db.update(notifications).set({ pushedAt: now() }).where(inArray(notifications.id, due.map((d) => d.id)));
  return due.length;
}
