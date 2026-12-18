import { getAdminUser } from '@/server/auth/guards';
import { handle, json } from '@/server/lib/http';
import { platformOverview } from '@/server/services/platformMoney';

// The platform's own money: earned, costs, taken, what can be withdrawn now, and the latest withdrawals.
export const GET = handle(async (req) => {
  await getAdminUser(req, { permission: 'platform.withdraw' });
  return json(await platformOverview());
});
