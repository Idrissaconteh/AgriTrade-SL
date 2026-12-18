// Feed load check (B11). Fills the TEST database with realistic volumes (default 500 stores and 30,000 active listings),
// then times the buyer feed with and without filters and reports how often PostgreSQL used a full table scan.
// Run:  npm run load:feed            (set LOAD_LISTINGS=60000 for more)
// It refuses to touch any database whose name does not end with _test.
import { sql } from 'drizzle-orm';

const STORES = Number(process.env.LOAD_STORES ?? 500);
const LISTINGS = Number(process.env.LOAD_LISTINGS ?? 30000);

async function main() {
  const url = process.env.DATABASE_URL_TEST;
  if (!url || !new URL(url).pathname.endsWith('_test')) throw new Error('Set DATABASE_URL_TEST to a database whose name ends with _test.');
  process.env.DATABASE_URL = url; // must be set BEFORE the database module is loaded, so the modules are imported here
  const { db, pool } = await import('@/server/db');
  const { seedReferenceData } = await import('@/server/db/seeds');
  const { feedQuery, getFeed } = await import('@/server/services/feed');
  const { loadAuthUser } = await import('@/server/services/auth');
  const dbName = (await db.execute<{ d: string }>(sql`select current_database() as d`)).rows[0].d;
  if (!dbName.endsWith('_test')) throw new Error(`Refusing to run on ${dbName}`);

  const names = (await db.execute<{ tablename: string }>(sql`select tablename from pg_tables where schemaname = 'public'`)).rows;
  await db.execute(sql.raw(`TRUNCATE ${names.map((r) => `"${r.tablename}"`).join(', ')} RESTART IDENTITY CASCADE`));
  await seedReferenceData(db);

  console.log(`Seeding ${STORES} stores and ${LISTINGS} listings...`);
  const t0 = Date.now();
  await db.execute(sql`
    with d as (select array_agg(id) a from locations where type = 'district'),
    u as (
      insert into users (email, password_hash, email_verified_at)
      select 'load' || g || '@example.com', 'x', now() from generate_series(1, ${STORES}) g returning id, email)
    , p as (
      insert into profiles (user_id, role, display_name, onboarding_status)
      select id, 'vendor', 'Load vendor', 'complete' from u returning id, user_id)
    , v as (
      insert into vendor_profiles (profile_id, review_status) select id, 'approved' from p returning profile_id)
    insert into stores (vendor_profile_id, name, district_id, status, verified)
    select profile_id, 'Load store ' || row_number() over (), (select a[1 + (row_number() over ())::int % array_length(a, 1)] from d), 'active', random() < 0.2 from v`);
  await db.execute(sql`
    with s as (select id, district_id, row_number() over () rn from stores),
    c as (select id, row_number() over () rn, (select count(*) from crops) n from crops),
    gen as (select g, 1 + (g % ${STORES}) as srn, 1 + (g * 7 % (select count(*) from crops)) as crn from generate_series(1, ${LISTINGS}) g)
    insert into listings (store_id, crop_id, district_id, shelf_life_days, harvested_on, expires_at, status, base_score, published_at, last_confirmed_at)
    select s.id, c.id, s.district_id, 7, current_date - (gen.g % 3), now() + ((7 - gen.g % 3) || ' days')::interval, 'active', random(), now(), now()
    from gen join s on s.rn = gen.srn join c on c.rn = gen.crn`);
  await db.execute(sql`
    insert into listing_options (listing_id, unit_id, price_minor, quantity_available, min_order_qty, status)
    select l.id, (select id from units where code = 'kg'), 500 + (random() * 5000)::int, 10000, 100, 'active' from listings l`);
  await db.execute(sql`
    insert into listing_options (listing_id, unit_id, price_minor, quantity_available, min_order_qty, status)
    select l.id, (select id from units where code = 'bag'), 20000 + (random() * 50000)::int, 20, 1, 'active' from listings l where random() < 0.5`);
  await db.execute(sql`insert into vendor_stats (store_id) select id from stores on conflict do nothing`).catch(() => undefined);
  await db.execute(sql`analyze`);
  console.log(`Seeded in ${((Date.now() - t0) / 1000).toFixed(1)}s`);

  const [b] = (await db.execute<{ id: string; did: string }>(sql`
    with u as (insert into users (email, password_hash, email_verified_at) values ('loadbuyer@example.com', 'x', now()) returning id)
    insert into profiles (user_id, role, display_name, onboarding_status, district_id)
    select id, 'buyer', 'Load buyer', 'complete', (select id from locations where type = 'district' limit 1) from u returning user_id as id, district_id as did`)).rows;
  const buyer = (await loadAuthUser(b.id, 'buyer'))!;
  const [kambia] = (await db.execute<{ id: string }>(sql`select id from locations where name = 'Kambia'`)).rows;
  const [crop] = (await db.execute<{ id: string }>(sql`select id from crops order by name_en limit 1 offset 3`)).rows;

  const cases: Array<[string, Record<string, unknown>]> = [
    ['Home feed (recommended)', {}],
    ['Filter: district', { district: kambia.id }],
    ['Filter: crop', { crop: [crop.id] }],
    ['Filter: verified + top rated', { verified: 'true', sort: 'top_rated' }],
    ['Sort: freshest', { sort: 'freshest' }],
    ['Sort: price low (kg)', { unit: 'kg', sort: 'price_low' }],
    ['Price range (kg)', { unit: 'kg', minPrice: 1000, maxPrice: 3000 }],
    ['Search text', { q: 'tom' }],
  ];
  await db.execute(sql`select pg_stat_reset()`).catch(() => undefined);
  const rows: Array<{ name: string; p50: number; p95: number; max: number }> = [];
  for (const [name, params] of cases) {
    const times: number[] = [];
    for (let i = 0; i < 25; i++) {
      const q = feedQuery.parse(params);
      const a = performance.now();
      await getFeed(buyer, q);
      times.push(performance.now() - a);
    }
    times.sort((x, y) => x - y);
    rows.push({ name, p50: times[12], p95: times[23], max: times[24] });
  }
  console.table(rows.map((r) => ({ case: r.name, 'median ms': Math.round(r.p50), 'p95 ms': Math.round(r.p95), 'worst ms': Math.round(r.max) })));

  const scans = (await db.execute<{ relname: string; seq_scan: string; idx_scan: string; n: string }>(sql`
    select relname, seq_scan::text, coalesce(idx_scan, 0)::text as idx_scan, n_live_tup::text as n from pg_stat_user_tables
    where relname in ('listings', 'listing_options', 'stores', 'vendor_stats') order by relname`)).rows;
  console.log('\nTable scans during the run (a high seq_scan on a big table means a missing index):');
  console.table(scans);
  const slow = rows.filter((r) => r.p95 > 500);
  console.log(slow.length ? `\nSLOW: ${slow.map((r) => r.name).join(', ')} (p95 over 500 ms)` : '\nAll cases are under 500 ms at the 95th percentile.');
  await pool.end();
  process.exit(slow.length ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(2); });
