// server/lib/nin.ts
// The NIN is the most sensitive data we hold (RF-10, RF-12).
// - Encrypted with AES-256-GCM (key NIN_ENCRYPTION_KEY, 32 bytes, base64).
// - Duplicate check uses a blind index: HMAC-SHA256(nin, NIN_HASH_KEY). The hash cannot be reversed.
// - Never returned by normal APIs, never logged. Admins see the last 3 characters; a full reveal is audited.
import crypto from 'node:crypto';
import { eq } from 'drizzle-orm';
import { db } from '@/server/db';
import { appSettings } from '@/server/db/schema';
import { hmacHex, requireEnv } from './crypto';
import { Invalid } from './errors';

const encKey = () => {
  const key = Buffer.from(requireEnv('NIN_ENCRYPTION_KEY'), 'base64');
  if (key.length !== 32) throw new Error('NIN_ENCRYPTION_KEY must be 32 bytes, base64 encoded');
  return key;
};

/** Upper case, no spaces or dashes. */
export const normalizeNin = (raw: string) => raw.toUpperCase().replace(/[\s-]/g, '');

export const hashNin = (nin: string) => hmacHex(Buffer.from(requireEnv('NIN_HASH_KEY'), 'base64'), normalizeNin(nin));

export const ninLast3 = (nin: string) => normalizeNin(nin).slice(-3);

export function encryptNin(nin: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', encKey(), iv);
  const ct = Buffer.concat([cipher.update(normalizeNin(nin), 'utf8'), cipher.final()]);
  return ['v1', iv.toString('base64url'), cipher.getAuthTag().toString('base64url'), ct.toString('base64url')].join('.');
}

export function decryptNin(stored: string): string {
  const [version, iv, tag, ct] = stored.split('.');
  if (version !== 'v1' || !iv || !tag || !ct) throw new Error('Unknown NIN format');
  const decipher = crypto.createDecipheriv('aes-256-gcm', encKey(), Buffer.from(iv, 'base64url'));
  decipher.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([decipher.update(Buffer.from(ct, 'base64url')), decipher.final()]).toString('utf8');
}

interface NinRule { min: number; max: number; pattern: string }
const FALLBACK: NinRule = { min: 5, max: 30, pattern: '^[A-Z0-9]+$' };

/** The NIN format is NOT confirmed (Q20). The rule lives in app_settings key "nin_rule", not in code. */
export async function assertValidNin(raw: string): Promise<string> {
  const [row] = await db.select().from(appSettings).where(eq(appSettings.key, 'nin_rule'));
  const rule = { ...FALLBACK, ...((row?.value as Partial<NinRule> | undefined) ?? {}) };
  const nin = normalizeNin(raw);
  if (nin.length < rule.min || nin.length > rule.max || !new RegExp(rule.pattern).test(nin)) {
    throw Invalid('That ID number is not in the expected format.');
  }
  return nin;
}
