// server/db/seed-super-admin.ts   (run with: npm run seed:super-admin)
// Creates the first super admin from SEED_ADMIN_EMAIL and prints a one-time set-password code ONCE.
// No public endpoint can create an admin. Use the code with POST /api/v1/auth/reset-password style flow in the portal.
import { pool } from './index';
import { seedSuperAdmin } from '../services/admins';

async function main() {
  const email = process.env.SEED_ADMIN_EMAIL;
  if (!email) throw new Error('Set SEED_ADMIN_EMAIL in apps/web/.env first');
  const result = await seedSuperAdmin(email);
  if (!result.created) {
    console.log(`An account for ${email} already exists. Nothing changed.`);
  } else {
    console.log(`Super admin created for ${email}.`);
    console.log('One-time set-password code (shown once, expires in 2 days):');
    console.log(result.setPasswordCode);
  }
  await pool.end();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
