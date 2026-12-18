import { getAuthUser } from '@/server/auth/guards';
import { handle, json } from '@/server/lib/http';
import { vendorOverview } from '@/server/services/withdrawals';

export const GET = handle(async (req) => json({ balance: await vendorOverview(await getAuthUser(req)) }));
