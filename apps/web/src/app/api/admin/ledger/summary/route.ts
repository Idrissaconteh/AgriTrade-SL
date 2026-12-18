import { getAdminUser } from '@/server/auth/guards';
import { handle, json } from '@/server/lib/http';
import { ledgerSummary } from '@/server/services/ledgerAdmin';

// Trial balance, who is owed what, payments that need a decision. Add ?compare=1 to compare with the real Monime balance.
export const GET = handle(async (req) => {
  await getAdminUser(req, { permission: 'orders.manage' });
  return json({ summary: await ledgerSummary({ compare: new URL(req.url).searchParams.get('compare') === '1' }) });
});
