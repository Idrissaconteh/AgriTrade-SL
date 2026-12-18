// server/lib/crypto.ts
import crypto from 'node:crypto';

/** Random URL-safe token (default 32 bytes = 256 bits). */
export const randomToken = (bytes = 32) => crypto.randomBytes(bytes).toString('base64url');

export const sha256Hex = (value: string) => crypto.createHash('sha256').update(value).digest('hex');

export const hmacHex = (key: string | Buffer, value: string) =>
  crypto.createHmac('sha256', key).update(value).digest('hex');

/** Constant-time string comparison. */
export function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ab.length !== bb.length) {
    crypto.timingSafeEqual(ab, ab); // keep timing similar
    return false;
  }
  return crypto.timingSafeEqual(ab, bb);
}

export function requireEnv(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`Missing server environment variable ${name}`);
  return v;
}
