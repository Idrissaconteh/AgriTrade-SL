import { getAuthUser } from '@/server/auth/guards';
import { handle, json, readJson } from '@/server/lib/http';
import { vendorOnboarding } from '@/server/services/onboarding';

export const POST = handle(async (req) => json(await vendorOnboarding(await getAuthUser(req), await readJson(req))));
