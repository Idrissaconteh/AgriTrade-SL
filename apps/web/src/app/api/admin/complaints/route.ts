import { z } from 'zod';
import { getAdminUser } from '@/server/auth/guards';
import { handle, json } from '@/server/lib/http';
import { listComplaints } from '@/server/services/ratings';

const status = z.enum(['open', 'upheld', 'dismissed']).default('open');

export const GET = handle(async (req) => {
  await getAdminUser(req, { permission: 'ratings.moderate' });
  return json({ items: await listComplaints(status.parse(new URL(req.url).searchParams.get('status') ?? undefined)) });
});
