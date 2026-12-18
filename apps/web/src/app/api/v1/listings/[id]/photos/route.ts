import { getAuthUser } from '@/server/auth/guards';
import { AppError, Invalid } from '@/server/lib/errors';
import { handle, json } from '@/server/lib/http';
import { addPhoto } from '@/server/services/listings';
import { MAX_PHOTO_BYTES } from '@/server/storage/images';

// multipart/form-data with one field named "file". The phone compresses first; the server checks everything again.
export const POST = handle(async (req, ctx: { params: Promise<{ id: string }> }) => {
  const user = await getAuthUser(req);
  const length = Number(req.headers.get('content-length') ?? 0);
  if (length > MAX_PHOTO_BYTES + 64 * 1024) throw new AppError('PAYLOAD_TOO_LARGE', 413, 'The photo is too big. Please choose a smaller one.');
  // refuse a huge upload before reading it (the form adds a little overhead to the photo itself)
  if (Number(req.headers.get('content-length') ?? 0) > MAX_PHOTO_BYTES + 64 * 1024) throw new AppError('PAYLOAD_TOO_LARGE', 413, 'The photo is too big. Please choose a smaller one.');
  const form = await req.formData();
  const file = form.get('file');
  if (!(file instanceof File)) throw Invalid('Send the photo in a field named file.');
  if (file.size > MAX_PHOTO_BYTES) throw new AppError('PAYLOAD_TOO_LARGE', 413, 'The photo is too big. Please choose a smaller one.');
  const listing = await addPhoto(user, (await ctx.params).id, Buffer.from(await file.arrayBuffer()));
  return json({ listing }, { status: 201 });
});
