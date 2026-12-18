import { safeEqual } from '@/server/lib/crypto';
import { NotFound, Unauthorized } from '@/server/lib/errors';
import { handle, json } from '@/server/lib/http';
import { JOBS, runJob } from '@/server/services/jobs';

// Protected by CRON_SECRET (server-only). Wrong or missing secret: 401 and one log line, nothing else happens (RF-18).
export const POST = handle(async (req, ctx: { params: Promise<{ name: string }> }) => {
  const secret = process.env.CRON_SECRET;
  const header = req.headers.get('authorization') ?? '';
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  if (!secret || !token || !safeEqual(token, secret)) {
    console.warn('[jobs] rejected a call with a bad or missing secret');
    throw Unauthorized('Unauthorized');
  }
  const { name } = await ctx.params;
  if (!Object.hasOwn(JOBS, name)) throw NotFound('Unknown job.');
  return json(await runJob(name, { ifDue: new URL(req.url).searchParams.get('ifDue') === '1' }));
});
