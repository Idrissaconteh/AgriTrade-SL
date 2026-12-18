import { sql } from 'drizzle-orm';
import { db, pool } from '@/server/db';
import { seedReferenceData } from '@/server/db/seeds';
import { setClock } from '@/server/lib/time';

/** Empty every table (the audit trigger does not block TRUNCATE) and reset the clock. */
export async function resetDb() {
  const rows = await db.execute<{ tablename: string }>(sql`select tablename from pg_tables where schemaname = 'public'`);
  const names = rows.rows.map((r) => `"${r.tablename}"`).join(', ');
  if (names) await db.execute(sql.raw(`TRUNCATE ${names} RESTART IDENTITY CASCADE`));
  setClock(null);
}

export async function resetAndSeed() {
  await resetDb();
  await seedReferenceData(db);
}

export { db, pool };
