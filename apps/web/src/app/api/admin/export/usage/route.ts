import { getAdminUser } from '@/server/auth/guards';
import { handle, reqMeta } from '@/server/lib/http';
import { exportUsageCsv } from '@/server/services/usage';

// The anonymised study export (CSV). Pseudonyms only. Every download is audited.
export const GET = handle(async (req) => {
  const admin = await getAdminUser(req, { permission: 'data.export' });
  const q = new URL(req.url).searchParams;
  const csv = await exportUsageCsv(admin, { from: q.get('from') ?? undefined, to: q.get('to') ?? undefined }, reqMeta(req));
  return new Response(csv, { headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': 'attachment; filename="agritrade-usage.csv"', 'cache-control': 'no-store' } });
});
