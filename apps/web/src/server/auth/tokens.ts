// server/auth/tokens.ts
// Mobile: 15 minute access token (signed JWT) + rotating opaque refresh token (stored hashed).
import { SignJWT, jwtVerify } from 'jose';
import { hmacHex, randomToken, requireEnv } from '@/server/lib/crypto';
import { now } from '@/server/lib/time';

export const ACCESS_TTL_SECONDS = 15 * 60;
export const REFRESH_TTL_DAYS = 30;

const key = () => new TextEncoder().encode(requireEnv('ACCESS_TOKEN_SECRET'));

export async function signAccessToken(userId: string, activeRole: string): Promise<string> {
  const iat = Math.floor(now().getTime() / 1000);
  return new SignJWT({ role: activeRole })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(userId)
    .setIssuedAt(iat)
    .setExpirationTime(iat + ACCESS_TTL_SECONDS)
    .sign(key());
}

export async function verifyAccessToken(token: string): Promise<{ userId: string; role: string } | null> {
  try {
    const { payload } = await jwtVerify(token, key(), { algorithms: ['HS256'], currentDate: now() });
    if (!payload.sub || typeof payload.role !== 'string') return null;
    return { userId: payload.sub, role: payload.role };
  } catch {
    return null;
  }
}

export const newRefreshToken = () => randomToken(32);
export const hashRefreshToken = (token: string) => hmacHex(requireEnv('REFRESH_TOKEN_PEPPER'), token);
