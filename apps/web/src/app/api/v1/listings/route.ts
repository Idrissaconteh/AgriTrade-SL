import { getAuthUser } from '@/server/auth/guards';
import { handle, json, readJson } from '@/server/lib/http';
import { createListing } from '@/server/services/listings';

export const POST = handle(async (req) => json({ listing: await createListing(await getAuthUser(req), await readJson(req)) }, { status: 201 }));
