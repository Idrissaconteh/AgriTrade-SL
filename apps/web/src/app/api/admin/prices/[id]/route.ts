import { getAdminUser } from '@/server/auth/guards';
import { handle, json, readJson, reqMeta } from '@/server/lib/http';
import { deletePrice, updatePrice } from '@/server/services/prices';

// PUT body: { marketId, cropId, unitId, lowMinor, highMinor, observedOn, reason } (reason: at least 10 characters).
// The old values stay in the audit log. A second price for the same market, crop, unit and day is refused (409 PRICE_EXISTS).
export const PUT = handle(async (req, ctx: { params: Promise<{ id: string }> }) => {
  const admin = await getAdminUser(req, { permission: 'prices.manage' });
  return json({ item: await updatePrice(admin, (await ctx.params).id, await readJson(req), reqMeta(req)) });
});

// DELETE body: { reason } (at least 10 characters). The deletion is audited.
export const DELETE = handle(async (req, ctx: { params: Promise<{ id: string }> }) => {
  const admin = await getAdminUser(req, { permission: 'prices.manage' });
  const body = (await readJson(req)) as { reason?: unknown };
  return json(await deletePrice(admin, (await ctx.params).id, body.reason, reqMeta(req)));
});
