import { getAuthUser } from '@/server/auth/guards';
import { handle, json, readJson } from '@/server/lib/http';
import { createReport } from '@/server/services/reports';

export const POST = handle(async (req) => json({ report: await createReport(await getAuthUser(req), await readJson(req)) }, { status: 201 }));
