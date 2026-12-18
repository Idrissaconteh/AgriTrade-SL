// server/lib/schemas.ts
// Shared Zod building blocks (RF-29, RF-44). Where these live long term is open (Q16, packages/contracts).
import { z } from 'zod';
import { MAX_MONEY_MINOR } from './money';
import { MAX_QUANTITY_STORED } from './quantity';

export const idSchema = z.string().uuid();

/** Positive integer minor units. Decimals are rejected. */
export const moneyMinor = z.number().int().positive().max(MAX_MONEY_MINOR);

/** Stored quantity (already scaled), non-negative integer. */
export const quantityStored = z.number().int().min(0).max(MAX_QUANTITY_STORED);

export const reasonSchema = z.string().trim().min(10, 'Please give a reason of at least 10 characters').max(500);

export const emailSchema = z.string().trim().toLowerCase().email().max(254);

/** Sierra Leone numbers, normalised to E.164 (+232 followed by 8 digits). */
export function normalizePhone(input: string): string | null {
  const raw = input.replace(/[\s\-().]/g, '');
  let candidate: string | null = null;
  if (/^\+232\d{8}$/.test(raw)) candidate = raw;
  else if (/^232\d{8}$/.test(raw)) candidate = `+${raw}`;
  else if (/^0\d{8}$/.test(raw)) candidate = `+232${raw.slice(1)}`;
  return candidate;
}

export const phoneSchema = z.string().trim().transform((v, ctx) => {
  const p = normalizePhone(v);
  if (!p) {
    ctx.addIssue({ code: 'custom', message: 'Enter a Sierra Leone phone number' });
    return z.NEVER;
  }
  return p;
});

export const displayNameSchema = z.string().trim().min(2).max(80);

const COMMON_PASSWORDS = new Set([
  'password', 'password1', 'password123', '12345678', '123456789', '1234567890', '11111111', 'qwertyui',
  'qwerty123', 'iloveyou', 'admin123', 'welcome1', 'letmein1', 'abc12345', 'sierraleone', 'freetown1',
  'agritrade', 'agritrade1', 'changeme', 'passw0rd', 'monkey123', 'dragon123', 'football1', 'baseball1',
]);

export const passwordSchema = z.string().min(8, 'Use at least 8 characters').max(200)
  .refine((v) => !COMMON_PASSWORDS.has(v.toLowerCase()), 'That password is too common');
