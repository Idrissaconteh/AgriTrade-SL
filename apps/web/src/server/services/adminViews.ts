// server/services/adminViews.ts
// Read-only lists for the money pages (permission orders.manage): payments, and what every vendor is owed.
import { desc, eq, inArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '@/server/db';
import { orders, payments, users } from '@/server/db/schema';
import { Forbidden } from '@/server/lib/errors';
import type { AdminUser } from '@/server/auth/types';
import { owed } from './ledger';

const needs = (a: AdminUser) => {
  if (a.adminLevel !== 'super_admin' && !a.permissions.includes('orders.manage')) throw Forbidden('You need the orders.manage permission.');
};

const PAYMENT_STATUSES = ['created', 'pending', 'succeeded', 'failed', 'expired', 'cancelled', 'mismatch', 'needs_review'] as const;
export const paymentListQuery = z.object({
  status: z.enum(PAYMENT_STATUSES).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
}).strict();

/** Payments, newest first. Default view for the "needs a decision" page is status=needs_review or mismatch. */
export async function listPayments(admin: AdminUser, raw: unknown) {
  needs(admin);
  const q = paymentListQuery.parse(raw);
  return db.select({
    id: payments.id, orderId: payments.orderId, status: payments.status, amountMinor: payments.amountMinor, receivedMinor: payments.receivedMinor,
    monimeFeeMinor: payments.monimeFeeMinor, createdAt: payments.createdAt, confirmedAt: payments.confirmedAt, orderStatus: orders.status, buyerEmail: users.email,
  }).from(payments).innerJoin(orders, eq(orders.id, payments.orderId)).innerJoin(users, eq(users.id, orders.buyerUserId))
    .where(q.status ? eq(payments.status, q.status) : inArray(payments.status, [...PAYMENT_STATUSES]))
    .orderBy(desc(payments.createdAt)).limit(q.limit);
}

/** What each vendor is owed right now, from the ledger, with their withdrawals. Biggest balance first. */
export async function vendorBalances(admin: AdminUser) {
  needs(admin);
  const rows = await db.execute<{
    store_id: string; store_name: string; owner_name: string; owner_status: string; pending: string; available: string; in_progress: string; withdrawn: string;
  }>(sql`
    select s.id as store_id, s.name as store_name, p.display_name as owner_name, u.status as owner_status,
      coalesce(sum(case when a.kind = 'vendor_pending' then e.amount_minor else 0 end), 0)::text as pending,
      coalesce(sum(case when a.kind = 'vendor_available' then e.amount_minor else 0 end), 0)::text as available,
      coalesce((select sum(r.amount_minor) from payout_requests r where r.store_id = s.id and r.status in ('requested', 'processing')), 0)::text as in_progress,
      coalesce((select sum(r.amount_minor) from payout_requests r where r.store_id = s.id and r.status = 'completed'), 0)::text as withdrawn
    from stores s
    join profiles p on p.id = s.vendor_profile_id
    join users u on u.id = p.user_id
    join ledger_accounts a on a.store_id = s.id
    join ledger_entries e on e.account_id = a.id
    group by s.id, s.name, p.display_name, u.status
    order by sum(case when a.kind = 'vendor_available' then e.amount_minor else 0 end) asc
    limit 200`);
  return rows.rows.map((r) => ({
    storeId: r.store_id, storeName: r.store_name, ownerName: r.owner_name, ownerStatus: r.owner_status,
    pendingMinor: owed(Number(r.pending)), availableMinor: owed(Number(r.available)), inProgressMinor: Number(r.in_progress), withdrawnMinor: Number(r.withdrawn),
  }));
}

