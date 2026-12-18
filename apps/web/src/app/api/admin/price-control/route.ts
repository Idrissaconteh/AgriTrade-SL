import { getAdminUser } from '@/server/auth/guards';
import { handle, json, readJson, reqMeta } from '@/server/lib/http';
import { listLimits, setLimit } from '@/server/services/priceControl';

// GET: every active crop with each unit of sale it can be sold in and its price limit (lowest and highest allowed price).
export const GET = handle(async (req) => {
  await getAdminUser(req, { permission: 'prices.manage' });
  return json({ items: await listLimits() });
});

// PUT body: { cropId, unitId, minMinor, maxMinor, reason? }. Send minMinor and maxMinor as null to remove the limit.
// Listings of that crop are re-checked at once; the response says how many were flagged and cleared.
export const PUT = handle(async (req) => {
  const admin = await getAdminUser(req, { permission: 'prices.manage' });
  return json(await setLimit(admin, await readJson(req), reqMeta(req)));
});
