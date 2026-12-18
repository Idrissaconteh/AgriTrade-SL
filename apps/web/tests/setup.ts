// Runs in every test file before it loads app code.
import 'dotenv/config';

const testUrl = process.env.DATABASE_URL_TEST;
if (!testUrl) throw new Error('DATABASE_URL_TEST is not set');
process.env.DATABASE_URL = testUrl; // app code reads DATABASE_URL, so tests can never touch the dev database

// Test-only secrets so tests do not depend on the developer's .env values.
process.env.APP_URL = 'http://localhost:3000';
process.env.SESSION_SECRET = 'test-session-secret-test-session-secret';
process.env.ACCESS_TOKEN_SECRET = 'test-access-secret-test-access-secret!!';
process.env.REFRESH_TOKEN_PEPPER = 'test-refresh-pepper-test-refresh-pepper';
process.env.NIN_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');
process.env.NIN_HASH_KEY = Buffer.alloc(32, 9).toString('base64');
process.env.STUDY_SALT = 'test-study-salt';
process.env.MAILER = 'memory';
process.env.CRON_SECRET = 'test-cron-secret-test-cron-secret';

// SAFETY: tests must never reach the real Monime, even when the developer's .env holds live tokens. Always the fake provider, and every
// Monime / Google value blanked (tests that need one set it themselves).
process.env.PAYMENT_PROVIDER = 'mock';
for (const k of Object.keys(process.env)) if (k.startsWith('MONIME_') || k === 'GOOGLE_CLIENT_IDS') delete process.env[k];
