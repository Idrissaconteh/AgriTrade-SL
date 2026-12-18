import { getAuthUser } from '@/server/auth/guards';
import { handle, json, readJson } from '@/server/lib/http';
import { updateMyStore } from '@/server/services/storeProfile';

// A vendor edits their own store profile. Body: any of { name, description, districtId }.
export const PATCH = handle(async (req) => json({ store: await updateMyStore(await getAuthUser(req), await readJson(req)) }));
