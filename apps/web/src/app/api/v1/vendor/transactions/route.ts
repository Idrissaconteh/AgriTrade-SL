import { getAuthUser } from '@/server/auth/guards';
import { handle, json } from '@/server/lib/http';
import { vendorTransactions } from '@/server/services/withdrawals';

// The vendor's statement, newest first. Page with ?before=<seq of the last row>.
export const GET = handle(async (req) => {
  const q = new URL(req.url).searchParams;
  const limit = q.get('limit'); const before = q.get('before');
  const items = await vendorTransactions(await getAuthUser(req), {
    limit: limit ? Number(limit) : undefined, beforeSeq: before ? Number(before) : undefined,
  });
  return json({ items, next: items.length ? items[items.length - 1].seq : null });
});
