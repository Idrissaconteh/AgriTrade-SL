import { getAdminUser } from '@/server/auth/guards';
import { handle, json, readJson, reqMeta } from '@/server/lib/http';
import { updateSetting } from '@/server/services/settings';

// Change one setting. Body: { "value": ..., "reason": "why" }. The old and new value are written to the audit log.
export const PUT = handle(async (req, ctx: { params: Promise<{ key: string }> }) => {
  const admin = await getAdminUser(req, { permission: 'settings.manage' });
  return json(await updateSetting(admin, (await ctx.params).key, await readJson(req), reqMeta(req)));
});
