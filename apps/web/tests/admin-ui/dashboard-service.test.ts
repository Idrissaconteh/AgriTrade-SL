import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PgDialect } from 'drizzle-orm/pg-core';
import type { AdminUser } from '@/server/auth/types';
import { setClock } from '@/server/lib/time';

const { select, results, filters } = vi.hoisted(() => ({ select: vi.fn(), results: [] as unknown[][], filters: [] as unknown[] }));
vi.mock('@/server/db', () => ({ db: { select } }));
vi.mock('@/server/services/jobs', () => ({ jobStatus: vi.fn() }));
vi.mock('@/server/services/prices', () => ({ stalePriceCount: vi.fn() }));
import { dashboardOverview } from '@/server/services/dashboard';

const admin = (permissions: string[]): AdminUser => ({
  id: 'test-admin', email: null, phone: null, displayName: 'Test admin', roles: ['admin'], activeRole: 'admin',
  emailVerified: true, mustChangePassword: false, adminLevel: 'admin', permissions, sessionId: 'test-session',
});

beforeEach(() => {
  select.mockReset(); results.length = 0; filters.length = 0;
  setClock('2026-11-05T00:05:00Z');
  select.mockImplementation(() => {
    const result = results.shift() ?? [];
    const chain = {
      from: () => chain,
      where: (filter: unknown) => { filters.push(filter); return chain; },
      groupBy: () => chain,
      then: (resolve: (rows: unknown[]) => unknown) => Promise.resolve(result).then(resolve),
    };
    return chain;
  });
});

describe('admin overview, without a database', () => {
  it('does not query or reveal marketplace totals without permission', async () => {
    expect(await dashboardOverview(admin([]))).toEqual({});
    expect(select).not.toHaveBeenCalled();
  });
  it('returns only vendor information to a vendor reviewer', async () => {
    results.push([{ n: 7 }]);
    expect(await dashboardOverview(admin(['vendors.review']))).toEqual({ approvedVendors: 7 });
    expect(select).toHaveBeenCalledTimes(1);
  });
  it('fills missing UTC days with zeros and preserves actual order and money totals', async () => {
    results.push([{ totalOrders: 12, completedOrders: 5, activeOrders: 2, paidVolumeMinor: 12345 }], [{ day: '2026-10-30', count: 3 }, { day: '2026-11-05', count: 2 }]);
    const out = await dashboardOverview(admin(['orders.manage']));
    expect(out).toMatchObject({ totalOrders: 12, completedOrders: 5, activeOrders: 2, paidVolumeMinor: 12345 });
    expect(out.dailyOrders).toEqual([
      { day: '2026-10-30', count: 3 }, { day: '2026-10-31', count: 0 }, { day: '2026-11-01', count: 0 },
      { day: '2026-11-02', count: 0 }, { day: '2026-11-03', count: 0 }, { day: '2026-11-04', count: 0 }, { day: '2026-11-05', count: 2 },
    ]);
    const query = new PgDialect().sqlToQuery(filters[0] as Parameters<PgDialect['sqlToQuery']>[0]);
    expect(query.params).toEqual([new Date('2026-10-30T00:00:00Z'), new Date('2026-11-06T00:00:00Z')]);
    expect(out).not.toHaveProperty('totalUsers');
    expect(out).not.toHaveProperty('approvedVendors');
  });
  it('handles a marketplace with no orders without inventing chart data', async () => {
    results.push([{ totalOrders: 0, completedOrders: 0, activeOrders: 0, paidVolumeMinor: 0 }], []);
    const out = await dashboardOverview(admin(['orders.manage']));
    expect(out.dailyOrders).toHaveLength(7);
    expect(out.dailyOrders?.every((day) => day.count === 0)).toBe(true);
    expect(out.paidVolumeMinor).toBe(0);
  });
  it('limits listing and user totals to their respective permissions', async () => {
    results.push([{ n: 9 }], [{ n: 20 }]);
    expect(await dashboardOverview(admin(['listings.moderate', 'users.manage']))).toEqual({ activeListings: 9, totalUsers: 20 });
    expect(select).toHaveBeenCalledTimes(2);
  });
});
