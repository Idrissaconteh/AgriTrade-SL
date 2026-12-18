// Monime tells us a checkout finished. We NEVER trust the message itself: it only makes the server ask Monime straight away
// (checkPayment reads the real session and payment), so the buyer sees "paid" in seconds instead of waiting for the next job run.
// If MONIME_WEBHOOK_SECRET is set the signature is checked first (header Monime-Signature: t=<unix>,v1=<base64 HMAC-SHA256 of "t_" + body>).
import { createHmac, timingSafeEqual } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { db } from '@/server/db';
import { payments } from '@/server/db/schema';
import { checkPayment } from '@/server/services/payments';

function signatureOk(secret: string, header: string | null, raw: string): boolean {
  const parts = Object.fromEntries((header ?? '').split(',').map((p) => p.trim().split('=', 2) as [string, string]));
  const t = Number(parts.t);
  if (!parts.v1 || !Number.isFinite(t) || Math.abs(Date.now() / 1000 - t) > 300) return false;
  const want = createHmac('sha256', secret).update(`${parts.t}_${raw}`).digest();
  const got = Buffer.from(parts.v1, 'base64');
  return got.length === want.length && timingSafeEqual(got, want);
}

export async function POST(req: Request) {
  const raw = await req.text();
  const secret = (process.env.MONIME_WEBHOOK_SECRET ?? '').trim();
  if (secret && !signatureOk(secret, req.headers.get('monime-signature'), raw)) return new Response('bad signature', { status: 401 });
  try {
    const event = JSON.parse(raw) as { event?: { name?: string }; object?: { id?: string; type?: string } };
    const name = event.event?.name ?? '';
    if (name.startsWith('checkout_session.') && typeof event.object?.id === 'string') {
      const [p] = await db.select({ id: payments.id }).from(payments).where(eq(payments.providerSessionId, event.object.id));
      if (p) await checkPayment(p.id); // asks Monime; books the sale only if Monime says it is paid
    }
  } catch (err) {
    console.error('monime webhook: could not process', err instanceof Error ? err.message : err);
    return new Response('retry', { status: 500 }); // Monime retries later
  }
  return new Response('ok', { status: 200 });
}
