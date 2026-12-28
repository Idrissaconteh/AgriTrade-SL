import { getAdminUser } from '@/server/auth/guards';
import { handle, json, reqMeta } from '@/server/lib/http';
import { AppError, Invalid } from '@/server/lib/errors';
import { addCommunicationEvidence } from '@/server/services/communication';
import { MAX_PHOTO_BYTES } from '@/server/storage/images';

// Bound multipart data before parsing it, including when Content-Length is missing or false.
export const POST = handle(async (req, ctx: { params: Promise<{ id: string }> }) => {
  const admin = await getAdminUser(req, { permission: 'vendors.review' });
  const max = MAX_PHOTO_BYTES + 32 * 1024;
  if (Number(req.headers.get('content-length')) > max) throw new AppError('PAYLOAD_TOO_LARGE', 413, 'Evidence is too large.');
  const reader = req.body?.getReader();
  if (!reader) throw Invalid('Choose an evidence image.');
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > max) { await reader.cancel(); throw new AppError('PAYLOAD_TOO_LARGE', 413, 'Evidence is too large.'); }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  let form: FormData;
  try { form = await new Response(Buffer.concat(chunks), { headers: { 'content-type': req.headers.get('content-type') ?? '' } }).formData(); }
  catch { throw Invalid('Choose a JPEG, PNG or WebP evidence image.'); }
  const file = form.get('file');
  if (!(file instanceof Blob)) throw Invalid('Choose an evidence image.');
  return json(await addCommunicationEvidence(admin, (await ctx.params).id, file, reqMeta(req)), { status: 201 });
});
