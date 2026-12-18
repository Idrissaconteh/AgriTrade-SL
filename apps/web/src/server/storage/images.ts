// server/storage/images.ts
// Photos are checked on the server (RF-08, RF-36): allow-listed types by file signature (not by name or
// the browser's claim), a size limit, re-encoded to JPEG (this drops hidden data), a thumbnail, random names.
import sharp from 'sharp';
import { randomToken } from '@/server/lib/crypto';
import { Invalid } from '@/server/lib/errors';

export const MAX_PHOTO_BYTES = 2 * 1024 * 1024;   // the phone compresses to about this size first
export const MAX_PHOTOS_PER_LISTING = 5;
const MAX_SIDE = 1280;
const THUMB_SIDE = 320;

function detectType(b: Buffer): 'jpeg' | 'png' | 'webp' | null {
  if (b.length > 12 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpeg';
  if (b.length > 12 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (b.length > 12 && b.subarray(0, 4).toString('ascii') === 'RIFF' && b.subarray(8, 12).toString('ascii') === 'WEBP') return 'webp';
  return null;
}

export interface ProcessedPhoto {
  main: Buffer; thumb: Buffer; width: number; height: number; key: string; thumbKey: string;
}

export async function processPhoto(input: Buffer): Promise<ProcessedPhoto> {
  if (input.length === 0) throw Invalid('The photo is empty.');
  if (input.length > MAX_PHOTO_BYTES) throw Invalid('The photo is too big. Please choose a smaller one.');
  if (!detectType(input)) throw Invalid('Only JPEG, PNG or WebP photos are allowed.');
  try {
    const image = sharp(input, { limitInputPixels: 40_000_000 }).rotate();
    const main = await image.clone().resize(MAX_SIDE, MAX_SIDE, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 78 }).toBuffer({ resolveWithObject: true });
    const thumb = await image.clone().resize(THUMB_SIDE, THUMB_SIDE, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 70 }).toBuffer();
    const id = randomToken(18);
    return { main: main.data, thumb, width: main.info.width, height: main.info.height, key: `${id}.jpg`, thumbKey: `${id}_t.jpg` };
  } catch {
    throw Invalid('That photo could not be read.');
  }
}
