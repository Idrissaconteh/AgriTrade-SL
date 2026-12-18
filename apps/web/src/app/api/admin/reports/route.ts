import { z } from 'zod';
import { getAdminUser } from '@/server/auth/guards';
import { handle, json } from '@/server/lib/http';
import { listReports } from '@/server/services/reports';

const status = z.enum(['open', 'actioned', 'dismissed']).default('open');

export const GET = handle(async (req) => {
  await getAdminUser(req, { permission: 'ratings.moderate' });
  return json({ items: await listReports(status.parse(new URL(req.url).searchParams.get('status') ?? undefined)) });
});
