import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ReactNode } from 'react';

const { useAdmin, useLoad, useSearchParams } = vi.hoisted(() => ({ useAdmin: vi.fn(), useLoad: vi.fn(), useSearchParams: vi.fn() }));
vi.mock('@/app/admin/_components/AdminShell', () => ({ useAdmin }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }), useParams: () => ({ id: 'sample-record-id' }), useSearchParams }));
vi.mock('next/link', () => ({ default: ({ children, ...props }: { children: ReactNode }) => <a {...props}>{children}</a> }));
vi.mock('@/app/admin/_components/ui', async (original) => ({ ...await original<typeof import('@/app/admin/_components/ui')>(), useLoad }));
import Dashboard from '@/app/admin/page';
import { DataTable, Field, Modal, PasswordInput, Tabs } from '@/app/admin/_components/ui';

const context = (extra = {}) => ({
  me: { id: 'sample-admin', displayName: 'Test admin', adminLevel: 'super_admin', permissions: [] },
  can: (p: string) => p === 'orders.manage', counts: {}, overview: { totalOrders: 0, completedOrders: 0, activeOrders: 0, paidVolumeMinor: 0, dailyOrders: Array.from({ length: 7 }, (_, i) => ({ day: `2026-11-0${i + 1}`, count: 0 })) },
  countsLoading: false, countsError: '', reloadCounts: vi.fn(), ...extra,
});

const adminPages = [
  ['Vendors', () => import('@/app/admin/vendors/page')],
  ['Orders', () => import('@/app/admin/orders/page')],
  ['Order detail', () => import('@/app/admin/orders/[id]/page')],
  ['Resolution queue', () => import('@/app/admin/orders/queue/page')],
  ['Users', () => import('@/app/admin/users/page')],
  ['User detail', () => import('@/app/admin/users/[id]/page')],
  ['Admins', () => import('@/app/admin/admins/page')],
  ['Payments', () => import('@/app/admin/payments/page')],
  ['Money', () => import('@/app/admin/money/page')],
  ['Platform', () => import('@/app/admin/platform/page')],
  ['Listings', () => import('@/app/admin/listings/page')],
  ['Catalog', () => import('@/app/admin/catalog/page')],
  ['Market prices', () => import('@/app/admin/prices/page')],
  ['Price limits', () => import('@/app/admin/price-control/page')],
  ['Promotions', () => import('@/app/admin/promotions/page')],
  ['Discounts', () => import('@/app/admin/discounts/page')],
  ['Settings', () => import('@/app/admin/settings/page')],
  ['Jobs', () => import('@/app/admin/jobs/page')],
  ['Audit', () => import('@/app/admin/audit/page')],
  ['Export', () => import('@/app/admin/export/page')],
  ['Login', () => import('@/app/admin/login/page')],
  ['Set password', () => import('@/app/admin/set-password/page')],
  ['Change password', () => import('@/app/admin/change-password/page')],
] as const;

describe('every admin route renders without accessing a database', () => {
  it.each(adminPages)('%s has a usable initial render', async (_name, load) => {
    useLoad.mockReturnValue({ data: undefined, error: undefined, loading: true, reload: vi.fn() });
    const Page = (await load()).default;
    const html = renderToStaticMarkup(<Page />);
    expect(html).toContain('<h1>');
    expect(html).not.toContain('NaN');
  });
});
beforeEach(() => {
  useSearchParams.mockReturnValue(new URLSearchParams());
  useAdmin.mockReturnValue(context());
  useLoad.mockReturnValue({ data: { items: [] }, error: undefined, reload: vi.fn() });
});

describe('admin dashboard presentation', () => {
  it('uses complete buyer results and links all four cards to their management screens', () => {
    useAdmin.mockReturnValue(context({ can: () => true }));
    useLoad.mockImplementation((path) => ({ data: path?.includes('/users?') ? { items: [{ id: 'buyer-1' }, { id: 'buyer-2' }], next: null } : { items: [] }, reload: vi.fn() }));
    const html = renderToStaticMarkup(<Dashboard />);
    expect(html).toContain('Total Buyers: 2. Open management');
    expect(html.match(/<a[^>]+class="metric"/g)).toHaveLength(4);
    for (const href of ['/admin/stores', '/admin/users?role=buyer', '/admin/listings?filter=all', '/admin/orders']) expect(html).toContain(`href="${href}" class="metric"`);
  });
  it('never presents a partial buyer page as the total or links restricted cards', () => {
    useAdmin.mockReturnValue(context({ can: () => true }));
    useLoad.mockImplementation((path) => ({ data: path?.includes('/users?') ? { items: [{ id: 'buyer-1' }], next: 'more-buyers' } : { items: [] }, reload: vi.fn() }));
    expect(renderToStaticMarkup(<Dashboard />)).toContain('Total Buyers: Unavailable. Open management');
    useAdmin.mockReturnValue(context());
    expect(renderToStaticMarkup(<Dashboard />).match(/<a[^>]+class="metric"/g)).toHaveLength(1);
  });
  it('opens buyer management with its buyer filter already applied', async () => {
    useSearchParams.mockReturnValue(new URLSearchParams('role=buyer'));
    const Page = (await import('@/app/admin/users/page')).default;
    renderToStaticMarkup(<Page />);
    expect(useLoad).toHaveBeenCalledWith('/api/admin/users?limit=30&role=buyer');
  });
  it('opens product management on all listings instead of the default flagged-only queue', async () => {
    useSearchParams.mockReturnValue(new URLSearchParams('filter=all'));
    const Page = (await import('@/app/admin/listings/page')).default;
    renderToStaticMarkup(<Page />);
    expect(useLoad).toHaveBeenCalledWith('/api/admin/listings?filter=all&limit=50');
  });
  it('shows four relevant metrics and an honest empty marketplace', () => {
    const html = renderToStaticMarkup(<Dashboard />);
    expect(html.match(/class="metric(?: featured)?"/g)).toHaveLength(4);
    expect(html).toContain('No orders placed in this period');
    expect(html).toContain('Your first orders will appear here');
    expect(html).toContain('0%');
    expect(html).not.toContain('NaN');
    expect(html).not.toContain('Behind the scenes');
  });
  it('keeps zero-count work out of the attention list and prioritises real issues', () => {
    useAdmin.mockReturnValue(context({ counts: { pendingVendors: 0, openDisputes: 2, refundsOwed: 1 } }));
    const html = renderToStaticMarkup(<Dashboard />);
    expect(html).toContain('Order disputes');
    expect(html).toContain('Refunds to send');
    expect(html).not.toContain('Vendor applications');
    expect(html.indexOf('Order disputes')).toBeLessThan(html.indexOf('Refunds to send'));
  });
  it('does not show order or money sections for a price-only admin', () => {
    useAdmin.mockReturnValue(context({ can: (p: string) => p === 'prices.manage', counts: { stalePrices: 3 }, overview: {} }));
    const html = renderToStaticMarkup(<Dashboard />);
    expect(html).not.toContain('Total orders');
    expect(html).not.toContain('Payment volume');
    expect(html).not.toContain('Order completion');
    expect(html).toContain('Market prices to update');
    expect(useLoad).toHaveBeenCalledWith(null);
  });
  it('shows loading and request failures instead of a false permissions message', () => {
    useAdmin.mockReturnValue(context({ countsLoading: true, overview: {} }));
    expect(renderToStaticMarkup(<Dashboard />)).toContain('Loading your workspace');
    useAdmin.mockReturnValue(context({ countsError: 'Connection failed', overview: {} }));
    expect(renderToStaticMarkup(<Dashboard />)).toContain('Could not refresh the overview');
  });
});

describe('shared admin controls', () => {
  const cols = [{ header: 'Name', cell: (row: { name: string }) => row.name }];
  it('provides a keyboard-focusable way to open a clickable record', () => {
    const html = renderToStaticMarkup(<DataTable rows={[{ name: 'Rice' }]} cols={cols} onRowClick={() => {}} />);
    expect(html).toContain('aria-label="Open record 1"');
    expect(html).toContain('<button type="button"');
    expect(html).toContain('scope="col"');
  });
  it('shows a request error and retry instead of loading forever', () => {
    const html = renderToStaticMarkup(<DataTable rows={undefined} cols={cols} error="Network unavailable" onRetry={() => {}} />);
    expect(html).toContain('Network unavailable');
    expect(html).toContain('Try again');
    expect(html).not.toContain('Loading your workspace');
  });
  it('labels local searching as searching loaded records', () => {
    const html = renderToStaticMarkup(<DataTable rows={Array.from({ length: 6 }, (_, i) => ({ name: `Crop ${i}` }))} cols={cols} />);
    expect(html).toContain('aria-label="Search loaded records"');
    expect(html).toContain('6 of 6 loaded');
  });
  it('uses pressed filter buttons rather than incomplete ARIA tabs', () => {
    const html = renderToStaticMarkup(<Tabs value="all" items={[["all", "All"], ["paid", "Paid"]]} onChange={() => {}} />);
    expect(html).toContain('aria-pressed="true"');
    expect(html).not.toContain('role="tab"');
  });
  it('uses the native modal dialog and exposes an explicit close control', () => {
    const html = renderToStaticMarkup(<Modal title="Review vendor" onClose={() => {}}>Details</Modal>);
    expect(html).toContain('<dialog');
    expect(html).toContain('aria-labelledby=');
    expect(html).toContain('aria-label="Close dialog"');
  });
  it('associates field labels and hints with their input controls', () => {
    const html = renderToStaticMarkup(<Field label="Password" hint="Use your admin password"><PasswordInput /></Field>);
    const id = html.match(/<label for="([^"]+)"/)?.[1];
    expect(id).toBeTruthy();
    expect(html).toContain(`id="${id}"`);
    expect(html).toContain(`aria-describedby="${id}-hint"`);
    expect(html).toContain('type="password"');
  });
  it('keeps grouped controls out of invalid nested labels', () => {
    const html = renderToStaticMarkup(<Field label="Permissions"><div><label><input type="checkbox" />Review vendors</label></div></Field>);
    expect(html).toContain('role="group"');
    expect(html.match(/<label/g)).toHaveLength(1);
  });
});
