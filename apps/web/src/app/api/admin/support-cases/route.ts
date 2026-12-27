import { z } from 'zod';
import { getAdminUser } from '@/server/auth/guards';
import { handle, json } from '@/server/lib/http';
import { listSupportCases } from '@/server/services/assistant';

const status = z.enum(['open', 'in_progress', 'resolved', 'closed']).default('open');
export const GET = handle(async (req) => {
  await getAdminUser(req, { permission: 'orders.manage' });
  return json({ items: await listSupportCases(status.parse(new URL(req.url).searchParams.get('status') ?? undefined)) });
});
