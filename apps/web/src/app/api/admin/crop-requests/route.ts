import { z } from 'zod';
import { getAdminUser } from '@/server/auth/guards';
import { handle, json } from '@/server/lib/http';
import { listCropRequests } from '@/server/services/cropRequests';

const status = z.enum(['pending', 'approved', 'rejected', 'duplicate']).default('pending');

export const GET = handle(async (req) => {
  await getAdminUser(req, { permission: 'catalog.manage' });
  const s = status.parse(new URL(req.url).searchParams.get('status') ?? undefined);
  return json({ items: await listCropRequests(s) });
});
