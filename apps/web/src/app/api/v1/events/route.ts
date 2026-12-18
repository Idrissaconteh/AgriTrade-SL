import { getAuthUser } from '@/server/auth/guards';
import { handle, json, readJson } from '@/server/lib/http';
import { recordEvent } from '@/server/services/events';

export const POST = handle(async (req) => {
  await recordEvent(await getAuthUser(req), await readJson(req));
  return json({ ok: true }, { status: 201 });
});
