import { getAdminUser } from '@/server/auth/guards';
import { handle, json } from '@/server/lib/http';
import { listAudit } from '@/server/services/audit';

export const GET = handle(async (req) => {
  await getAdminUser(req, { permission: 'audit.view' });
  const q = new URL(req.url).searchParams;
  return json({
    items: await listAudit({
      action: q.get('action') ?? undefined, adminUserId: q.get('adminUserId') ?? undefined,
      targetType: q.get('targetType') ?? undefined, before: q.get('before') ?? undefined,
      limit: q.get('limit') ? Number(q.get('limit')) : undefined,
    }),
  });
});
