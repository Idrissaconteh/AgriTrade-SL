'use client';
// The frame around every admin page: finds out who is signed in, sends visitors without a session to the sign-in page,
// forces a password change when the server asks for one, and draws the menu (only what this admin may use).
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { BarChart3, Banknote, Bell, Search, ChevronDown, ClipboardList, CreditCard, Download, Flag, Gauge, Leaf, LayoutDashboard, LogOut, MapPinned, Menu, Megaphone, MessageCircle, Package, ScrollText, Settings, ShieldCheck, Sprout, Tag, UserCog, Users, Wallet, X, type LucideIcon } from 'lucide-react';
import { api, errorText, setCsrf } from '../_lib/api';
import type { DashboardOverview } from '../_lib/dashboard';
import { Loading } from './ui';

export interface AdminMe {
  id: string; email: string | null; displayName: string; adminLevel: 'super_admin' | 'admin'; permissions: string[]; mustChangePassword: boolean;
}
interface Ctx {
  me: AdminMe;
  can: (permission: string) => boolean;
  counts: Record<string, number | string[]>;
  overview: DashboardOverview;
  updatedAt: string;
  countsLoading: boolean;
  countsError: string;
  reloadCounts: () => void;
  refreshMe: () => Promise<void>;   // ask the server again who is signed in (after a password change)
}
const AdminContext = createContext<Ctx | null>(null);
export function useAdmin(): Ctx {
  const c = useContext(AdminContext);
  if (!c) throw new Error('useAdmin must be used inside the admin shell');
  return c;
}

interface NavItem { href: string; text: string; icon: LucideIcon; permission?: string; count?: string }
const NAV: Array<{ group: string; items: NavItem[] }> = [
  { group: 'Overview', items: [{ href: '/admin', text: 'Dashboard', icon: LayoutDashboard }] },
  { group: 'Marketplace', items: [
    { href: '/admin/orders', icon: Package, text: 'Orders', permission: 'orders.manage' },
    { href: '/admin/listings', icon: Sprout, text: 'Products', permission: 'listings.moderate', count: 'priceFlaggedListings' },
    { href: '/admin/stores', icon: MapPinned, text: 'Vendors & stores', permission: 'vendors.review' },
    { href: '/admin/users', icon: Users, text: 'Buyers & users', permission: 'users.manage' },
    { href: '/admin/catalog', icon: Sprout, text: 'Categories & crops', permission: 'catalog.manage', count: 'pendingCropRequests' },
  ] },
  { group: 'Platform Management', items: [
    { href: '/admin/communication', icon: MessageCircle, text: 'Messages & Notices', permission: 'vendors.review' },
    { href: '/admin/promotions', icon: Megaphone, text: 'Promotions', permission: 'promos.manage' },
    { href: '/admin/discounts', icon: Tag, text: 'Discount Codes', permission: 'promos.manage' },
    { href: '/admin/export', icon: Download, text: 'Reports & Analytics', permission: 'data.export' },
  ] },
  { group: 'More tools', items: [
    { href: '/admin/vendors', icon: ShieldCheck, text: 'Vendor applications', permission: 'vendors.review', count: 'pendingVendors' },
    { href: '/admin/prices', icon: BarChart3, text: 'Market prices', permission: 'prices.manage', count: 'stalePrices' },
    { href: '/admin/orders/queue', icon: ClipboardList, text: 'Resolution queue', permission: 'orders.manage', count: 'openDisputes' },
    { href: '/admin/payments', icon: CreditCard, text: 'Payments', permission: 'orders.manage', count: 'paymentsNeedingReview' },
    { href: '/admin/platform', icon: Banknote, text: 'Withdrawals', permission: 'platform.withdraw' },
    { href: '/admin/money', icon: Wallet, text: 'Financial ledger', permission: 'orders.manage' },
    { href: '/admin/moderation', icon: Flag, text: 'Ratings and reports', permission: 'ratings.moderate', count: 'openReports' },
    { href: '/admin/jobs', icon: Gauge, text: 'Background jobs', permission: 'settings.manage' },
  ] },
  { group: 'System', items: [
    { href: '/admin/settings', icon: Settings, text: 'Settings & commissions', permission: 'settings.manage' },
    { href: '/admin/admins', icon: UserCog, text: 'Roles & permissions', permission: 'admins.manage' },
    { href: '/admin/audit', icon: ScrollText, text: 'Audit Logs', permission: 'audit.view' },
    { href: '/admin/support', icon: MessageCircle, text: 'Help & Support', permission: 'orders.manage' },
  ] },
];

export default function AdminShell({ children }: { children: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const [query, setQuery] = useState('');
  const onLogin = pathname === '/admin/login';
  const isPublic = onLogin || pathname === '/admin/set-password'; // pages that work without a session
  const [me, setMe] = useState<AdminMe | null>(null);
  const [checked, setChecked] = useState(false);
  const [counts, setCounts] = useState<Record<string, number | string[]>>({});
  const [overview, setOverview] = useState<DashboardOverview>({});
  const [updatedAt, setUpdatedAt] = useState('');
  const [countsLoading, setCountsLoading] = useState(true);
  const [countsError, setCountsError] = useState('');
  const [supportAlert, setSupportAlert] = useState(false);
  const [open, setOpen] = useState(false);
  const sidebar = useRef<HTMLElement>(null);
  const menuButton = useRef<HTMLButtonElement>(null);
  const workspace = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const content = workspace.current;
    if (content) content.inert = true;
    sidebar.current?.querySelector<HTMLButtonElement>('button')?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { setOpen(false); return; }
      if (e.key !== 'Tab') return;
      const elements = Array.from(sidebar.current?.querySelectorAll<HTMLElement>('a[href], button') ?? []).filter((el) => el.getClientRects().length);
      const first = elements[0]; const last = elements.at(-1);
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last?.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first?.focus(); }
    };
    const mq = window.matchMedia('(min-width: 861px)');
    const resize = () => { if (mq.matches) setOpen(false); };
    window.addEventListener('keydown', onKey); mq.addEventListener('change', resize);
    return () => { document.body.style.overflow = overflow; if (content) content.inert = false; window.removeEventListener('keydown', onKey); mq.removeEventListener('change', resize); previous?.focus(); };
  }, [open]);

  // who am I? (the cookie travels by itself; the answer also carries the CSRF token for changes)
  useEffect(() => {
    let live = true;
    api<{ user: AdminMe; csrfToken: string }>('/api/admin/auth/me')
      .then((r) => { if (live) { setCsrf(r.csrfToken); setMe(r.user); setChecked(true); } })
      .catch(() => { if (live) { setMe(null); setChecked(true); } });
    return () => { live = false; };
  }, [pathname === '/admin/login']); // eslint-disable-line react-hooks/exhaustive-deps -- ask again after signing in, not on every page change

  useEffect(() => {
    const out = () => { setMe(null); if (!isPublic) router.replace('/admin/login'); };
    window.addEventListener('admin-unauthorized', out);
    return () => window.removeEventListener('admin-unauthorized', out);
  }, [router, isPublic]);

  const reloadCounts = useCallback(async () => {
    setCountsLoading(true); setCountsError('');
    try {
      const r = await api<{ counts: Record<string, number | string[]>; overview: DashboardOverview }>('/api/admin/dashboard');
      setCounts(r.counts); setOverview(r.overview);
      setUpdatedAt(new Date().toLocaleTimeString('en-GB', { timeZone: 'UTC' }));
    } catch (e) { setCountsError(errorText(e)); }
    finally { setCountsLoading(false); }
  }, []);
  useEffect(() => {
    if (!me || isPublic) return;
    const timer = window.setTimeout(() => { void reloadCounts(); }, 0);
    return () => window.clearTimeout(timer);
  }, [me, isPublic, pathname, reloadCounts]);

  // Keep an administrator aware of new assistant/vendor cases without requiring a page refresh.
  useEffect(() => {
    if (!me || isPublic || !(me.adminLevel === 'super_admin' || me.permissions.includes('orders.manage'))) return;
    let live = true;
    let previous: number | null = null;
    const check = async () => {
      try {
        const result = await api<{ items: unknown[] }>('/api/admin/support-cases?status=open');
        if (!live) return;
        const count = result.items.length;
        if (previous !== null && count > previous) setSupportAlert(true);
        previous = count;
      } catch { /* The support page remains the source of truth if polling is unavailable. */ }
    };
    void check();
    const timer = window.setInterval(() => { void check(); }, 5_000);
    return () => { live = false; window.clearInterval(timer); };
  }, [me, isPublic]);

  useEffect(() => {
    if (!checked) return;
    if (!me && !isPublic) router.replace('/admin/login');
    else if (me?.mustChangePassword && pathname !== '/admin/change-password') router.replace('/admin/change-password');
    else if (me && !me.mustChangePassword && onLogin) router.replace('/admin');
  }, [checked, me, onLogin, isPublic, pathname, router]);

  const refreshMe = useCallback(async () => {
    const r = await api<{ user: AdminMe; csrfToken: string }>('/api/admin/auth/me');
    setCsrf(r.csrfToken); setMe(r.user);
  }, []);

  const value = useMemo<Ctx | null>(() => me ? ({
    me, counts, overview, updatedAt, countsLoading, countsError, reloadCounts, refreshMe, can: (p: string) => me.adminLevel === 'super_admin' || me.permissions.includes(p),
  }) : null, [me, counts, overview, updatedAt, countsLoading, countsError, reloadCounts, refreshMe]);

  if (isPublic) return <>{children}</>;
  if (!checked || !me || !value) return <main className="admin-main auth-loading"><Loading /></main>;
  if (me.mustChangePassword) return <AdminContext.Provider value={value}><main className="admin-main">{children}</main></AdminContext.Provider>;

  const matches = query.trim() ? NAV.flatMap((group) => group.items).filter((item) =>
    (!item.permission || value.can(item.permission)) &&
    (item.text + ' ' + item.href).toLowerCase().includes(query.trim().toLowerCase())
  ) : [];

  async function signOut() {
    try { await api('/api/admin/auth/logout', { method: 'POST' }); } catch { /* the session may already be over */ }
    setMe(null);
    router.replace('/admin/login');
  }

  return (
    <AdminContext.Provider value={value}>
      <div className="admin-shell">
        <a className="skip-link" href="#admin-content">Skip to content</a>
        {open ? <button type="button" className="sidebar-backdrop" aria-label="Close navigation" onClick={() => setOpen(false)} /> : null}
        <aside ref={sidebar} id="admin-sidebar" className={`admin-side ${open ? 'open' : ''}`} aria-label="Admin menu">
          <button type="button" className="icon-btn sidebar-close" aria-label="Close navigation" onClick={() => setOpen(false)}><X size={18} /></button>
          <div className="admin-brand"><span className="mark" aria-hidden="true"><Leaf size={28} strokeWidth={2.4} /></span><div>AgriTrade SL<small>Farmer-to-Buyer Marketplace</small></div></div>
          <nav className="admin-nav">
            {NAV.map((g) => {
              const items = g.items.filter((i) => !i.permission || value.can(i.permission));
              if (!items.length) return null;
              return (
                <details key={g.group} className="nav-section" open={g.group !== 'More tools' || items.some((i) => pathname === i.href || pathname.startsWith(`${i.href}/`))}>
                  <summary className="admin-nav-group">{g.group}<ChevronDown size={12} aria-hidden="true" /></summary>
                  {items.map((i) => {
                    const c = i.count ? counts[i.count] : undefined;
                    const active = i.href === '/admin' ? pathname === '/admin' : pathname === i.href || (pathname.startsWith(`${i.href}/`) && !items.some((o) => o !== i && o.href.length > i.href.length && pathname.startsWith(o.href)));
                    return (
                      <Link key={i.href} href={i.href} aria-current={active ? 'page' : undefined} onClick={() => setOpen(false)}>
                        <i.icon size={19} strokeWidth={1.9} aria-hidden="true" />
                        <span className="label">{i.text}</span>
                        {typeof c === 'number' && c > 0 ? <span className="badge warn">{c}</span> : null}
                      </Link>
                    );
                  })}
                </details>
              );
            })}
          </nav>
          <div className="side-profile"><span className="who"><span className="avatar" aria-hidden="true">{me.displayName.split(' ').map((n) => n[0]).slice(0, 2).join('').toUpperCase()}</span><span>{me.displayName}<small>{me.adminLevel === 'super_admin' ? 'Super admin' : 'Administrator'}</small></span></span></div>
        </aside>
        <div className="admin-workspace" ref={workspace}>
          {supportAlert ? <div className="admin-support-toast" role="alert"><MessageCircle size={18} aria-hidden="true" /><span><b>New support request</b><small>A vendor or customer needs admin help.</small></span><Link href="/admin/stores" onClick={() => setSupportAlert(false)}>Review in Stores &amp; map</Link><button type="button" className="icon-btn" aria-label="Dismiss support alert" onClick={() => setSupportAlert(false)}><X size={16} /></button></div> : null}
          <header className="admin-top">
            <button ref={menuButton} type="button" className="icon-btn admin-menu-btn" onClick={() => setOpen(true)} aria-label="Open navigation" aria-expanded={open} aria-controls="admin-sidebar"><Menu size={20} /></button>
            <div className="top-context"><strong>{pathname === '/admin' ? 'Dashboard' : NAV.flatMap((g) => g.items).filter((i) => i.href === pathname || (i.href !== '/admin' && pathname.startsWith(`${i.href}/`))).sort((a, b) => b.href.length - a.href.length)[0]?.text ?? 'Account'}</strong><small>Monitor platform activity and grow AgriTrade SL.</small></div>
            <div className="top-actions">
              <div className="workspace-search" onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setQuery(''); }}>
                <button type="button" className="search-submit" aria-label="Search admin pages" disabled={!query.trim() || !matches.length} onClick={() => { if (matches.length) { router.push(matches[0].href); setQuery(''); } }}><Search size={15} aria-hidden="true" /></button>
                <input type="search" aria-label="Search admin pages" placeholder="Search pages…" value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') setQuery('');
                    if (e.key === 'Enter' && matches.length) { router.push(matches[0].href); setQuery(''); }
                  }} />
                {query.trim() ? <div className="workspace-results">
                  {matches.length ? matches.map((item) => <Link key={item.href} href={item.href} onClick={() => setQuery('')}>{item.text}</Link>) : <span>No matching pages</span>}
                </div> : null}
              </div>
              <Link href="/admin#action-centre" className="queue-link" aria-label="Open action centre"><Bell size={17} aria-hidden="true" /></Link>
              {value.can('vendors.review') ? <Link href="/admin/communication" className="queue-link" aria-label="Messages and Notices"><MessageCircle size={17} aria-hidden="true" /></Link> : null}
              <details className="account-menu"><summary aria-label="Administrator account"><span className="avatar" aria-hidden="true">{me.displayName.split(' ').map((n) => n[0]).slice(0, 2).join('').toUpperCase()}</span><span className="account-name">{me.displayName}<small>{me.adminLevel === 'super_admin' ? 'Super admin' : 'Administrator'}</small></span><ChevronDown size={14} aria-hidden="true" /></summary><div><Link href="/admin/change-password">Change password</Link><button type="button" onClick={signOut}><LogOut size={15} aria-hidden="true" />Sign out</button></div></details>
            </div>
          </header>
        <main id="admin-content" className="admin-main" tabIndex={-1}>
          {children}
        </main>
        </div>
      </div>
    </AdminContext.Provider>
  );
}
