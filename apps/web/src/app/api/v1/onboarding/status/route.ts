import { getAuthUser } from '@/server/auth/guards';
import { handle, json } from '@/server/lib/http';
import { onboardingStatus } from '@/server/services/onboarding';

export const GET = handle(async (req) => json(await onboardingStatus(await getAuthUser(req))));
