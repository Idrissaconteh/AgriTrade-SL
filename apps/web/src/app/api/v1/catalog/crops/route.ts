import { z } from 'zod';
import { getOptionalAuthUser } from '@/server/auth/guards';
import { handle, json } from '@/server/lib/http';
import { idSchema } from '@/server/lib/schemas';
import { listCrops } from '@/server/services/catalog';

const query = z.object({ categoryId: idSchema.optional(), q: z.string().trim().max(60).optional() }).strict();

export const GET = handle(async (req) => {
  await getOptionalAuthUser(req); // public: a guest may browse
  const sp = new URL(req.url).searchParams;
  const q = query.parse({ ...(sp.get('categoryId') ? { categoryId: sp.get('categoryId') } : {}), ...(sp.get('q') ? { q: sp.get('q') } : {}) });
  return json({ items: await listCrops(q) }, { headers: { 'cache-control': 'private, max-age=300' } });
});
