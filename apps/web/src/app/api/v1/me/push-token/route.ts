import { getAuthUser } from '@/server/auth/guards';
import { handle, json, readJson } from '@/server/lib/http';
import { registerPushToken, removePushToken } from '@/server/services/push';

// The phone tells us where to send push notices after sign-in, and removes the token on log out.
export const POST = handle(async (req) => json(await registerPushToken(await getAuthUser(req), await readJson(req)), { status: 201 }));
export const DELETE = handle(async (req) => json(await removePushToken(await getAuthUser(req), await readJson(req))));
