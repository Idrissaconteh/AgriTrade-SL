// server/services/notifications.ts
// In-app notifications only in this release. Create them inside the caller's transaction.
import { and, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { db, type DbOrTx } from '@/server/db';
import { notifications } from '@/server/db/schema';
import { now } from '@/server/lib/time';

export async function notify(conn: DbOrTx, userId: string, type: string, payload: Record<string, unknown> = {}) {
  await conn.insert(notifications).values({ userId, type, payload, channel: 'in_app' });
}

export async function listMine(userId: string, limit = 30) {
  return db.select({ id: notifications.id, type: notifications.type, payload: notifications.payload, readAt: notifications.readAt, createdAt: notifications.createdAt })
    .from(notifications).where(eq(notifications.userId, userId)).orderBy(desc(notifications.createdAt)).limit(Math.min(limit, 50));
}

export async function unreadCount(userId: string): Promise<number> {
  const [r] = await db.select({ n: sql<number>`count(*)::int` }).from(notifications)
    .where(and(eq(notifications.userId, userId), isNull(notifications.readAt)));
  return r.n;
}

export async function markRead(userId: string, ids?: string[]) {
  const where = ids?.length
    ? and(eq(notifications.userId, userId), isNull(notifications.readAt), inArray(notifications.id, ids))
    : and(eq(notifications.userId, userId), isNull(notifications.readAt));
  await db.update(notifications).set({ readAt: now() }).where(where);
}
