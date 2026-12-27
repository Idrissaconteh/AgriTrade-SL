import { getAuthUser } from '@/server/auth/guards';
import { handle, json, readJson } from '@/server/lib/http';
import { geocodePreview } from '@/server/services/locationAssist';

export const POST = handle(async (req) => {
  await getAuthUser(req);
  const body = await readJson(req) as { address?: unknown; districtId?: unknown };
  return json(await geocodePreview(body.address, body.districtId));
});
