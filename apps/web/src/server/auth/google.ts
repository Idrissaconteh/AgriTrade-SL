// server/auth/google.ts
// Checks a Google ID token (the phone app gets it from Google sign in). Signature, issuer, expiry and audience are verified
// against Google's public keys; the audience must be one of our own client IDs (GOOGLE_CLIENT_IDS, comma separated).
import { createRemoteJWKSet, jwtVerify } from 'jose';
import { AppError } from '@/server/lib/errors';

export interface GoogleIdentity { sub: string; email: string; name: string | null }

const JWKS = createRemoteJWKSet(new URL('https://www.googleapis.com/oauth2/v3/certs'));

export async function verifyGoogleIdToken(idToken: string): Promise<GoogleIdentity> {
  const audiences = (process.env.GOOGLE_CLIENT_IDS ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  if (!audiences.length) throw new AppError('GOOGLE_NOT_CONFIGURED', 503, 'Google sign in is not set up yet.');
  try {
    const { payload } = await jwtVerify(idToken, JWKS, { issuer: ['https://accounts.google.com', 'accounts.google.com'], audience: audiences });
    const email = typeof payload.email === 'string' ? payload.email.toLowerCase() : '';
    if (!payload.sub || !email || payload.email_verified !== true) throw new Error('no verified email');
    return { sub: payload.sub, email, name: typeof payload.name === 'string' ? payload.name : null };
  } catch {
    throw new AppError('GOOGLE_TOKEN_INVALID', 401, 'Google sign in could not be checked. Please try again.');
  }
}
