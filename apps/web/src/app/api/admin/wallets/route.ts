import { getAdminUser } from '@/server/auth/guards';
import { handle, json } from '@/server/lib/http';
import { walletReport } from '@/server/services/wallets';

// Each vendor's own Monime wallet: what the ledger says it should hold against what Monime says it holds.
export const GET = handle(async (req) => {
  await getAdminUser(req, { permission: 'orders.manage' });
  return json(await walletReport());
});
