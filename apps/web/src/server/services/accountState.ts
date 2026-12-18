// server/services/accountState.ts
// What happens to a vendor's store when their account is taken out of service, and when it comes back.
// Kept in its own small file so both services/users.ts and services/auth.ts (lazy end of a suspension at login) can use it.
import { sql } from 'drizzle-orm';
import type { DbOrTx } from '@/server/db';
import { now } from '@/server/lib/time';

/** Hide every store of this user: it leaves the feed, search, promos and store pages at once. */
export async function hideStoresOf(conn: DbOrTx, userId: string): Promise<number> {
  const r = await conn.execute(sql`
    update stores set status = 'suspended', updated_at = ${now()}
    where status <> 'suspended' and vendor_profile_id in (select id from profiles where user_id = ${userId})
    returning id`);
  return r.rows.length;
}

/** Bring the stores back, but only those that were approved by an admin. */
export async function restoreStoresOf(conn: DbOrTx, userId: string): Promise<number> {
  const r = await conn.execute(sql`
    update stores set status = 'active', updated_at = ${now()}
    where status = 'suspended'
      and vendor_profile_id in (select id from profiles where user_id = ${userId})
      and vendor_profile_id in (select profile_id from vendor_profiles where review_status = 'approved')
    returning id`);
  return r.rows.length;
}
