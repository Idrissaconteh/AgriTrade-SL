// server/auth/password.ts
import argon2 from 'argon2';

// Argon2id (the package default type). Cost follows the OWASP minimum so tests stay fast.
const OPTIONS = { type: argon2.argon2id, memoryCost: 19456, timeCost: 2, parallelism: 1 } as const;

export const hashPassword = (plain: string) => argon2.hash(plain, OPTIONS);

export async function verifyPassword(hash: string, plain: string): Promise<boolean> {
  try { return await argon2.verify(hash, plain); } catch { return false; }
}

let dummy: Promise<string> | null = null;
/** Verify against a fake hash so "no such account" takes as long as "wrong password". */
export async function burnPasswordCheck(plain: string): Promise<void> {
  dummy ??= hashPassword('dummy-password-for-timing');
  await verifyPassword(await dummy, plain);
}
