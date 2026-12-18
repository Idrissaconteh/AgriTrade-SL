// server/db/seed.ts   (run with: npm run seed)
// Seeds reference data only: districts, units, categories, crops, settings. Never run against production.
// The first super admin is created by `npm run seed:super-admin`, not here.
import { db, pool } from './index';
import { countSeeded, seedReferenceData } from './seeds/index';

async function main() {
  if (process.env.NODE_ENV === 'production') throw new Error('Refusing to seed in production');
  await seedReferenceData(db);
  console.log('Seeded:', await countSeeded(db));
  await pool.end();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
