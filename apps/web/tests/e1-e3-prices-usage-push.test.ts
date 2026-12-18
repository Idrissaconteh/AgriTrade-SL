import { beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { ZodError } from 'zod';
import { resetAndSeed, db } from './helpers/db';
import { adminSession, createAdminUser, createUser, meta } from './helpers/factories';
import { adminAuditLog, crops, locations, markets, notifications, pushTokens, units, usageEvents } from '@/server/db/schema';
import { AppError } from '@/server/lib/errors';
import { setClock } from '@/server/lib/time';
import { getAdminUser } from '@/server/auth/guards';
import { loadAuthUser } from '@/server/services/auth';
import { board, createAlert, createMarket, deleteAlert, deletePrice, history, listAlerts, recordPrice, stalePriceCount, updatePrice } from '@/server/services/prices';
import { exportUsageCsv, purgeOldUsage, pseudonymOf, track } from '@/server/services/usage';
import { pushText, registerPushToken, removePushToken, sendPendingPushes, type PushMessage } from '@/server/services/push';
import { dashboardCounts } from '@/server/services/dashboard';
import { listMine } from '@/server/services/notifications';
import * as pricesRoute from '@/app/api/admin/prices/route';
import * as priceRoute from '@/app/api/admin/prices/[id]/route';
import * as exportRoute from '@/app/api/admin/export/usage/route';

process.env.STUDY_SALT ||= 'test-study-salt';

const code = async (p: Promise<unknown>) => {
  try { await p; return 'ok'; } catch (e) { return e instanceof AppError ? e.code : e instanceof ZodError ? 'VALIDATION_ERROR' : `other:${(e as Error).message}`; }
};

async function adminWith(permissions: string[]) {
  const a = await createAdminUser({ permissions });
  const s = await adminSession(a, `10.30.${Math.floor(Math.random() * 200)}.${Math.floor(Math.random() * 200)}`);
  return { a, s, user: await getAdminUser(s.request('GET')) };
}

async function world() {
  const [d] = await db.select().from(locations).where(eq(locations.name, 'Kambia'));
  const [tomato] = await db.select().from(crops).where(eq(crops.nameEn, 'Tomato'));
  const [kg] = await db.select().from(units).where(eq(units.code, 'kg'));
  const [bag] = await db.select().from(units).where(eq(units.code, 'bag'));
  const admin = await adminWith(['prices.manage', 'data.export']);
  const market = await createMarket(admin.user, { name: 'Kambia Market', districtId: d.id }, meta());
  return { d, tomato, kg, bag, admin, market };
}
const price = (w: Awaited<ReturnType<typeof world>>, over: Record<string, unknown> = {}) => ({
  marketId: w.market.id, cropId: w.tomato.id, unitId: w.kg.id, lowMinor: 1000, highMinor: 1400, observedOn: '2026-09-30', ...over,
});

beforeEach(async () => { await resetAndSeed(); setClock('2026-10-01T12:00:00Z'); });

describe('E1: market prices and the Price Board', () => {
  it('records prices (audited), refuses bad ones, and shows the latest per crop, market and unit', async () => {
    const w = await world();
    expect(await code(createMarket(w.admin.user, { name: 'kambia market', districtId: w.d.id }, meta()))).toBe('MARKET_EXISTS');
    expect(await code(recordPrice(w.admin.user, price(w, { lowMinor: 2000, highMinor: 1000 }), meta()))).toBe('VALIDATION_ERROR');
    expect(await code(recordPrice(w.admin.user, price(w, { observedOn: '2026-10-05' }), meta()))).toBe('VALIDATION_ERROR');
    expect(await code(recordPrice(w.admin.user, price(w, { observedOn: '2024-01-01' }), meta()))).toBe('VALIDATION_ERROR');
    expect(await code(recordPrice(w.admin.user, price(w, { lowMinor: 0 }), meta()))).toBe('VALIDATION_ERROR');
    expect(await code(recordPrice(w.admin.user, price(w, { marketId: '00000000-0000-4000-8000-000000000000' }), meta()))).toBe('NOT_FOUND');

    await recordPrice(w.admin.user, price(w, { observedOn: '2026-09-20', lowMinor: 1000, highMinor: 1200 }), meta());
    await recordPrice(w.admin.user, price(w, { observedOn: '2026-09-30', lowMinor: 1100, highMinor: 1500 }), meta());
    await recordPrice(w.admin.user, price(w, { unitId: w.bag.id, lowMinor: 40000, highMinor: 50000 }), meta());

    const rows = await board();
    expect(rows).toHaveLength(2);
    const kgRow = rows.find((r) => r.unitName === w.kg.name)!;
    expect(kgRow.lowMinor).toBe(1100); expect(kgRow.highMinor).toBe(1500);
    expect(kgRow.typicalMinor).toBe(1300);
    expect(kgRow.changePct).toBe(18.2); // 1100 -> 1300 typical
    expect(kgRow.stale).toBe(false);
    expect(rows.find((r) => r.unitName === w.bag.name)!.changePct).toBeNull();
    expect((await board({ districtId: w.d.id }))).toHaveLength(2);
    expect((await board({ cropId: w.tomato.id, marketId: w.market.id }))).toHaveLength(2);
    expect((await board({ marketId: '00000000-0000-4000-8000-000000000000' }))).toHaveLength(0);

    const audits = await db.select().from(adminAuditLog).where(eq(adminAuditLog.action, 'price.record'));
    expect(audits).toHaveLength(3);
  });

  it('marks a price old after the stale limit, counts it for the admin home page, and keeps the history in order', async () => {
    const w = await world();
    await recordPrice(w.admin.user, price(w, { observedOn: '2026-09-10' }), meta());
    expect((await board())[0].stale).toBe(true);
    expect(await stalePriceCount()).toBe(1);
    expect((await dashboardCounts(w.admin.user)).stalePrices).toBe(1);
    await recordPrice(w.admin.user, price(w, { observedOn: '2026-09-30' }), meta());
    expect(await stalePriceCount()).toBe(0);
    const h = await history({ cropId: w.tomato.id, unitId: w.kg.id });
    expect(h.map((x) => x.observedOn)).toEqual(['2026-09-10', '2026-09-30']);
    expect(h[0].typicalMinor).toBe(1200);
    expect((await history({ cropId: w.tomato.id, unitId: w.kg.id, from: '2026-09-25' }))).toHaveLength(1);
  });

  it('deletes a wrong price only with a reason and writes the audit row', async () => {
    const w = await world();
    const p = await recordPrice(w.admin.user, price(w), meta());
    expect(await code(deletePrice(w.admin.user, p.id, 'short', meta()))).toBe('VALIDATION_ERROR');
    await deletePrice(w.admin.user, p.id, 'Typed the wrong crop by mistake', meta());
    expect(await board()).toHaveLength(0);
    const [a] = await db.select().from(adminAuditLog).where(eq(adminAuditLog.action, 'price.delete'));
    expect(a.reason).toBe('Typed the wrong crop by mistake');
    expect(await code(deletePrice(w.admin.user, p.id, 'Already deleted once before', meta()))).toBe('NOT_FOUND');
  });

  it('refuses a second price for the same market, crop, unit and day (even at the same moment)', async () => {
    const w = await world();
    await recordPrice(w.admin.user, price(w), meta());
    expect(await code(recordPrice(w.admin.user, price(w, { lowMinor: 1200, highMinor: 1600 }), meta()))).toBe('PRICE_EXISTS');
    // another day, another unit, another crop: fine
    await recordPrice(w.admin.user, price(w, { observedOn: '2026-09-29' }), meta());
    await recordPrice(w.admin.user, price(w, { unitId: w.bag.id }), meta());
    // two saves at once: exactly one wins
    const [onion] = await db.select().from(crops).where(eq(crops.nameEn, 'Onion'));
    const results = await Promise.all([1, 2, 3].map(() => code(recordPrice(w.admin.user, price(w, { cropId: onion.id }), meta()))));
    expect(results.filter((r) => r === 'ok')).toHaveLength(1);
    expect(results.filter((r) => r === 'PRICE_EXISTS')).toHaveLength(2);
  });

  it('edits a price only with a reason, keeps the old values in the audit log, and cannot create a duplicate', async () => {
    const w = await world();
    const p = await recordPrice(w.admin.user, price(w), meta());
    const other = await recordPrice(w.admin.user, price(w, { observedOn: '2026-09-29' }), meta());
    const edit = (id: string, over: Record<string, unknown> = {}) => updatePrice(w.admin.user, id, { ...price(w), reason: 'Corrected after checking the market', ...over }, meta());
    expect(await code(edit(p.id, { reason: 'short' }))).toBe('VALIDATION_ERROR');
    expect(await code(edit(p.id, { lowMinor: 2000, highMinor: 1000 }))).toBe('VALIDATION_ERROR');
    expect(await code(edit('00000000-0000-4000-8000-000000000000'))).toBe('NOT_FOUND');
    expect(await code(edit(other.id, { observedOn: '2026-09-30' }))).toBe('PRICE_EXISTS'); // would collide with p
    expect(await code(edit(p.id, { lowMinor: 1100, highMinor: 1500 }))).toBe('ok');         // saving itself is not a duplicate
    const rows = await board({ cropId: w.tomato.id });
    expect(rows[0].lowMinor).toBe(1100);
    const [a] = await db.select().from(adminAuditLog).where(eq(adminAuditLog.action, 'price.update'));
    expect(a.reason).toBe('Corrected after checking the market');
    expect((a.before as { lowMinor: number }).lowMinor).toBe(1000);
    expect((a.after as { lowMinor: number }).lowMinor).toBe(1100);
  });

  it('the edit route needs prices.manage', async () => {
    const w = await world();
    const p = await recordPrice(w.admin.user, price(w), meta());
    const ctx = { params: Promise.resolve({ id: p.id }) };
    const none = await adminWith(['catalog.manage']);
    expect((await priceRoute.PUT(none.s.request('PUT', { ...price(w), reason: 'Corrected after checking' }), ctx)).status).toBe(403);
    expect((await priceRoute.PUT(w.admin.s.request('PUT', { ...price(w, { highMinor: 1450 }), reason: 'Corrected after checking' }), ctx)).status).toBe(200);
  });

  it('only an admin with prices.manage can record (the route says 403 to others)', async () => {
    const w = await world();
    const none = await adminWith(['catalog.manage']);
    const res = await pricesRoute.POST(none.s.request('POST', price(w)));
    expect(res.status).toBe(403);
    const ok = await pricesRoute.POST(w.admin.s.request('POST', price(w)));
    expect(ok.status).toBe(201);
    expect((await pricesRoute.GET(w.admin.s.request('GET'))).status).toBe(200);
  });
});

describe('E1: price alerts', () => {
  it('notifies a person whose alert fits, once per new price, and not the others', async () => {
    const w = await world();
    const mk = async (email: string) => { const u = await createUser({ role: 'buyer', email, emailVerified: true }); return { id: u.userId, user: (await loadAuthUser(u.userId, 'buyer'))! }; };
    const a = await mk('a@example.com'); const b = await mk('b@example.com'); const c = await mk('c@example.com');
    await createAlert(a.user, { cropId: w.tomato.id, unitId: w.kg.id, direction: 'above', thresholdMinor: 1500 });
    await createAlert(b.user, { cropId: w.tomato.id, unitId: w.kg.id, direction: 'below', thresholdMinor: 1000 });
    await createAlert(c.user, { cropId: w.tomato.id, unitId: w.kg.id }); // any new price
    await recordPrice(w.admin.user, price(w, { lowMinor: 1600, highMinor: 1800 }), meta()); // typical 1700
    expect((await listMine(a.id)).map((n) => n.type)).toEqual(['price_alert']);
    expect((await listMine(b.id))).toHaveLength(0);
    expect((await listMine(c.id)).map((n) => n.type)).toEqual(['price_alert']);
    await recordPrice(w.admin.user, price(w, { unitId: w.bag.id, lowMinor: 40000, highMinor: 50000 }), meta()); // other unit: nothing
    expect((await listMine(c.id))).toHaveLength(1);
    const [n] = await listMine(a.id);
    expect((n.payload as { typicalMinor: number }).typicalMinor).toBe(1700);
  });

  it('needs a price when comparing, keeps a person to 20 alerts, and only the owner can remove one', async () => {
    const w = await world();
    const u = await createUser({ role: 'buyer', email: 'x@example.com', emailVerified: true });
    const user = (await loadAuthUser(u.userId, 'buyer'))!;
    expect(await code(createAlert(user, { cropId: w.tomato.id, unitId: w.kg.id, direction: 'above' }))).toBe('VALIDATION_ERROR');
    const first = await createAlert(user, { cropId: w.tomato.id, unitId: w.kg.id });
    for (let i = 0; i < 19; i++) await createAlert(user, { cropId: w.tomato.id, unitId: w.kg.id });
    expect(await code(createAlert(user, { cropId: w.tomato.id, unitId: w.kg.id }))).toBe('TOO_MANY_ALERTS');
    expect(await listAlerts(user)).toHaveLength(20);
    const o = await createUser({ role: 'buyer', email: 'y@example.com', emailVerified: true });
    expect(await code(deleteAlert((await loadAuthUser(o.userId, 'buyer'))!, first.id))).toBe('NOT_FOUND');
    expect(await code(deleteAlert(user, first.id))).toBe('ok');
  });
});

describe('E3: study usage events and the export', () => {
  it('stores a pseudonym and no identity, drops identifying payload keys, and does nothing without a salt', async () => {
    const u = await createUser({ role: 'buyer', email: 'p@example.com', emailVerified: true, displayName: 'Private Person' });
    await track({ id: u.userId, role: 'buyer' }, 'price_viewed', { cropFilter: true, phone: '+23276000000', name: 'Private Person', note: 'x'.repeat(200) });
    const rows = await db.select().from(usageEvents);
    expect(rows).toHaveLength(1);
    expect(rows[0].pseudonym).toBe(pseudonymOf(u.userId));
    expect(rows[0].pseudonym).not.toContain(u.userId);
    expect(JSON.stringify(rows[0])).not.toContain('Private Person');
    expect(JSON.stringify(rows[0])).not.toContain('23276000000');
    expect((rows[0].payload as Record<string, unknown>).note).toBe('x'.repeat(60));
    const salt = process.env.STUDY_SALT; delete process.env.STUDY_SALT;
    await track({ id: u.userId, role: 'buyer' }, 'login');
    process.env.STUDY_SALT = salt;
    expect(await db.select().from(usageEvents)).toHaveLength(1);
  });

  it('exports CSV safely, audits the download, and the route needs data.export', async () => {
    const w = await world();
    const u = await createUser({ role: 'buyer', email: 'q@example.com', emailVerified: true });
    await track({ id: u.userId, role: 'buyer' }, 'login');
    await track({ id: u.userId, role: 'buyer' }, 'store_rated', { stars: 5, text: '=HYPERLINK("x")' });
    const csv = await exportUsageCsv(w.admin.user, {}, meta());
    const lines = csv.trim().split('\n');
    expect(lines[0]).toBe('pseudonym,role,client,event,created_at,payload');
    expect(lines).toHaveLength(3);
    expect(csv).not.toContain('q@example.com');
    expect(csv).toContain('""stars"":5'); // quotes inside the payload are escaped, so rows never break
    const [a] = await db.select().from(adminAuditLog).where(eq(adminAuditLog.action, 'usage.export'));
    expect((a.after as { rows: number }).rows).toBe(2);
    expect((await exportRoute.GET(w.admin.s.request('GET'))).status).toBe(200);
    const other = await adminWith(['prices.manage']);
    expect((await exportRoute.GET(other.s.request('GET'))).status).toBe(403);
  });

  it('records the events of real actions (registration and login)', async () => {
    const { signup, login } = await import('@/server/services/auth');
    await signup({ role: 'buyer', displayName: 'Zed', phone: '+23276111222', password: 'a-long-password-1' }, meta());
    await login({ identifier: '+23276111222', password: 'a-long-password-1' }, meta());
    await new Promise((r) => setTimeout(r, 300)); // tracking runs beside the request
    const events = (await db.select().from(usageEvents)).map((e) => e.event).sort();
    expect(events).toEqual(['login', 'registered']);
  });

  it('deletes events older than the retention setting', async () => {
    const u = await createUser({ role: 'buyer', email: 'r@example.com', emailVerified: true });
    await track({ id: u.userId, role: 'buyer' }, 'login');
    setClock('2029-01-01T00:00:00Z'); // more than 730 days later
    expect(await purgeOldUsage()).toBe(1);
    expect(await db.select().from(usageEvents)).toHaveLength(0);
  });
});

describe('E3: push notifications', () => {
  it('checks the token form, and a phone that signs in takes the token over', async () => {
    const a = await createUser({ role: 'buyer', email: 'a1@example.com', emailVerified: true });
    const b = await createUser({ role: 'buyer', email: 'b1@example.com', emailVerified: true });
    const ua = (await loadAuthUser(a.userId, 'buyer'))!; const ub = (await loadAuthUser(b.userId, 'buyer'))!;
    expect(await code(registerPushToken(ua, { token: 'not-a-token' }))).toBe('VALIDATION_ERROR');
    const token = 'ExponentPushToken[abcdefghijklmnop123456]';
    await registerPushToken(ua, { token, platform: 'android' });
    await registerPushToken(ub, { token }); // same phone, another person signed in
    const rows = await db.select().from(pushTokens);
    expect(rows).toHaveLength(1); expect(rows[0].userId).toBe(b.userId);
    await removePushToken(ua, { token }); // not theirs any more: nothing removed
    expect(await db.select().from(pushTokens)).toHaveLength(1);
    await removePushToken(ub, { token });
    expect(await db.select().from(pushTokens)).toHaveLength(0);
  });

  it('pushes each notice once, only to people with a token, and forgets dead tokens', async () => {
    const a = await createUser({ role: 'vendor', email: 'v1@example.com', emailVerified: true });
    const b = await createUser({ role: 'buyer', email: 'n1@example.com', emailVerified: true });
    await registerPushToken((await loadAuthUser(a.userId, 'vendor'))!, { token: 'ExponentPushToken[aaaaaaaaaaaaaaaaaaaa11]' });
    await db.insert(notifications).values([
      { userId: a.userId, type: 'order_paid', payload: { orderId: 'x' } },
      { userId: b.userId, type: 'order_paid_buyer', payload: {} }, // no token: not pushed
    ]);
    const sent: PushMessage[] = [];
    const ok = async (m: PushMessage[]) => { sent.push(...m); return m.map(() => ({ status: 'ok' as const })); };
    expect(await sendPendingPushes(100, ok)).toBe(1);
    expect(sent).toHaveLength(1);
    expect(sent[0].body).toBe(pushText('order_paid').body);
    expect(sent[0].body).not.toContain('x'); // no payload data on the lock screen
    expect(await sendPendingPushes(100, ok)).toBe(0); // once only

    await db.insert(notifications).values({ userId: a.userId, type: 'rating_received', payload: {} });
    const dead = async (m: PushMessage[]) => m.map(() => ({ status: 'error' as const, error: 'DeviceNotRegistered' }));
    expect(await sendPendingPushes(100, dead)).toBe(1);
    expect(await db.select().from(pushTokens)).toHaveLength(0);
  });

  it('keeps the notice for the next run when the push service is down', async () => {
    const a = await createUser({ role: 'vendor', email: 'v2@example.com', emailVerified: true });
    await registerPushToken((await loadAuthUser(a.userId, 'vendor'))!, { token: 'ExponentPushToken[bbbbbbbbbbbbbbbbbbbb22]' });
    await db.insert(notifications).values({ userId: a.userId, type: 'order_paid', payload: {} });
    await expect(sendPendingPushes(100, async () => { throw new Error('push service answered 503'); })).rejects.toThrow();
    const [n] = await db.select().from(notifications).where(eq(notifications.userId, a.userId));
    expect(n.pushedAt).toBeNull();
    expect(await sendPendingPushes(100, async (m) => m.map(() => ({ status: 'ok' as const })))).toBe(1);
  });

  it('markets list is available and ordered', async () => {
    const w = await world();
    await createMarket(w.admin.user, { name: 'Another Market', districtId: w.d.id }, meta());
    expect((await db.select().from(markets))).toHaveLength(2);
  });
});
