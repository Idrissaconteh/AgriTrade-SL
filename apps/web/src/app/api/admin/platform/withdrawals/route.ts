import { getAdminUser } from '@/server/auth/guards';
import { handle, json, readJson, reqMeta } from '@/server/lib/http';
import { requestPlatformWithdrawal } from '@/server/services/platformMoney';

// Take the platform's earnings out to the payout phone set in the settings. Needs an Idempotency-Key header and a reason.
export const POST = handle(async (req) => {
  const admin = await getAdminUser(req, { permission: 'platform.withdraw' });
  return json({ withdrawal: await requestPlatformWithdrawal(admin, await readJson(req), req.headers.get('idempotency-key'), reqMeta(req)) }, { status: 201 });
});
