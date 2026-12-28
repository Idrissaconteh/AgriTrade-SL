'use client';
import { useState } from 'react';
import Link from 'next/link';
import { ArrowDownToLine, ArrowUpRight, Banknote, CalendarDays, CheckCircle2, ClipboardList, CreditCard, Flag, Gauge, Leaf, Package, Plus, RefreshCw, ShieldCheck, Sprout, Tag, Users, Wallet, type LucideIcon } from 'lucide-react';
import { useAdmin } from './_components/AdminShell';
import { Btn, Card, DataTable, Empty, Loading, Notice, PageHeader, StatusBadge, useLoad } from './_components/ui';
import { dateTime, money } from './_lib/format';
import type { OrderRow } from './orders/page';

const TASKS: Array<{ key: string; text: string; detail: string; href: string; icon: LucideIcon; urgent?: boolean }> = [
  { key: 'openDisputes', text: 'Order disputes', detail: 'Help buyers and vendors reach a resolution', href: '/admin/orders/queue', icon: ClipboardList, urgent: true },
  { key: 'paymentsNeedingReview', text: 'Payments to review', detail: 'Check unmatched or unexpected payments', href: '/admin/payments', icon: CreditCard, urgent: true },
  { key: 'refundsOwed', text: 'Refunds to send', detail: 'Complete the transfer and record its reference', href: '/admin/money', icon: Banknote, urgent: true },
  { key: 'ordersOfInactiveVendors', text: 'Orders needing support', detail: 'Paid orders from inactive vendors', href: '/admin/orders/queue', icon: Package, urgent: true },
  { key: 'pendingVendors', text: 'Vendor applications', detail: 'Review the next farmers joining the marketplace', href: '/admin/vendors', icon: ShieldCheck },
  { key: 'openReports', text: 'Reports to review', detail: 'Keep the marketplace safe and fair', href: '/admin/moderation', icon: Flag },
  { key: 'openComplaints', text: 'Freshness complaints', detail: 'Review produce quality concerns', href: '/admin/moderation', icon: Leaf },
  { key: 'flaggedStores', text: 'Flagged stores', detail: 'Check unusual rating activity', href: '/admin/moderation', icon: Flag },
  { key: 'pendingCropRequests', text: 'Crop requests', detail: 'Help vendors find the right crop in the catalog', href: '/admin/catalog', icon: Sprout },
  { key: 'stalePrices', text: 'Market prices to update', detail: 'Give farmers current price information', href: '/admin/prices', icon: Tag },
  { key: 'priceFlaggedListings', text: 'Listing price flags', detail: 'Check prices outside the usual range', href: '/admin/stores', icon: Tag },
  { key: 'withdrawalsInProgress', text: 'Withdrawals in progress', detail: 'Follow transfers on the money page', href: '/admin/money', icon: Wallet },
];

export default function Dashboard() {
  const [days, setDays] = useState(7);
  const { me, can, counts, overview, updatedAt, countsLoading, countsError, reloadCounts } = useAdmin();
  const recent = useLoad<{ items: OrderRow[] }>(can('orders.manage') ? '/api/admin/orders?limit=5' : null);
  const revenue = useLoad<{ summary: { platformRevenueMinor: number } }>(can('orders.manage') ? '/api/admin/ledger/summary' : null);
  const activity = useLoad<{ items: Array<{ id: string; action: string; targetType: string; createdAt: string }> }>(can('audit.view') ? '/api/admin/audit?limit=5' : null);
  const buyers = useLoad<{ items: Array<{ id: string }>; next: string | null }>(can('users.manage') ? '/api/admin/users?role=buyer&limit=100' : null);
  // Only a complete result is a total. Never mistake a capped first page for the buyer population.
  const buyerTotal = buyers.data?.next === null ? buyers.data.items.length : undefined;
  const tasks = TASKS.filter((t) => typeof counts[t.key] === 'number' && Number(counts[t.key]) > 0);
  const jobs = Array.isArray(counts.jobsNeedingAttention) ? counts.jobsNeedingAttention : undefined;
  const metrics = [
    { text: 'Total Vendors', n: can('vendors.review') ? overview.approvedVendors ?? 'Unavailable' : 'Restricted', note: 'Approved vendors', href: '/admin/stores' },
    { text: 'Total Buyers', n: !can('users.manage') ? 'Restricted' : buyerTotal ?? (buyers.loading ? 'Loading…' : 'Unavailable'), note: buyers.error ? 'Could not load buyers · Refresh to retry' : buyerTotal === undefined ? 'Open buyer management' : 'Registered buyer accounts', href: '/admin/users?role=buyer' },
    { text: 'Active Products', n: can('listings.moderate') ? overview.activeListings ?? 'Unavailable' : 'Restricted', note: 'Active produce listings', href: '/admin/listings?filter=all' },
    { text: 'Total orders', n: overview.totalOrders ?? 'Unavailable', note: 'All time', href: '/admin/orders' },
  ].filter((m) => can('orders.manage') && m.n !== undefined);
  if (!can('orders.manage')) {
    if (overview.approvedVendors !== undefined) metrics.push({ text: 'Approved vendors', n: overview.approvedVendors, note: 'Reviewed and approved', href: '/admin/stores' });
    if (overview.activeListings !== undefined) metrics.push({ text: 'Active listings', n: overview.activeListings, note: 'Listings marked active', href: '/admin/listings?filter=all' });
    if (overview.totalUsers !== undefined) metrics.push({ text: 'Registered users', n: overview.totalUsers, note: 'All registered accounts', href: '/admin/users' });
    if (typeof counts.pendingCropRequests === 'number') metrics.push({ text: 'Crop requests', n: counts.pendingCropRequests, note: 'Waiting for a decision', href: '/admin/catalog' });
  }
  const canOpenMetric = (href: string) => can(href.startsWith('/admin/stores') ? 'vendors.review' : href.startsWith('/admin/listings') ? 'listings.moderate' : href.startsWith('/admin/users') ? 'users.manage' : href.startsWith('/admin/catalog') ? 'catalog.manage' : 'orders.manage');
  const daily = (overview.dailyOrders ?? []).slice(-days);
  const periodTotal = daily.reduce((sum, d) => sum + d.count, 0);
  const max = Math.max(1, ...daily.map((d) => d.count));
  const complete = overview.totalOrders ? Math.round((overview.completedOrders ?? 0) / overview.totalOrders * 100) : 0;
  const monitoring = [
    { permission: 'vendors.review', href: '/admin/vendors', title: 'Vendor verification', hint: 'Review applications' },
    { permission: 'orders.manage', href: '/admin/money', title: 'Financial reconciliation', hint: 'Compare ledger balances' },
    { permission: 'prices.manage', href: '/admin/stores', title: 'Market price control', hint: 'Review crop price limits' },
  ].filter((item) => can(item.permission));
  const quickActions = [
    { title: 'Manage Products', href: '/admin/listings', permission: 'listings.moderate', icon: Package },
    { title: 'Verify Vendor', href: '/admin/vendors', permission: 'vendors.review', icon: ShieldCheck },
    { title: 'New Notice', href: '/admin/communication', permission: 'vendors.review', icon: Plus },
    { title: 'Create Discount', href: '/admin/discounts', permission: 'promos.manage', icon: Tag },
    { title: 'View Reports', href: '/admin/export', permission: 'data.export', icon: Gauge },
    { title: 'Manage Users', href: '/admin/users', permission: 'users.manage', icon: Users },
  ].filter((action) => can(action.permission));
  return (
    <div className="market-overview">
      <PageHeader title="Dashboard" subtitle="Your farmer-to-buyer marketplace at a glance"
        actions={<>
          {can('orders.manage') ? <select aria-label="Order activity period" value={days} onChange={(e) => setDays(Number(e.target.value))}>
            <option value={7}>Last 7 days</option><option value={3}>Last 3 days</option><option value={1}>Today</option>
          </select> : null}
          <button className="icon-btn" type="button" aria-label="Refresh dashboard" title={updatedAt ? 'Updated at ' + updatedAt + ' UTC' : 'Refresh'} onClick={() => { reloadCounts(); recent.reload(); revenue.reload(); activity.reload(); buyers.reload(); }} disabled={countsLoading}><RefreshCw size={15} aria-hidden="true" /></button>
        </>} />
      {countsError ? <Notice kind="error">Could not refresh the overview. {countsError} <button className="btn link" type="button" onClick={reloadCounts}>Try again</button></Notice> : null}
      <section className="agri-welcome" aria-label="Welcome to AgriTrade SL">
        <div><h2>Welcome back, <span>{me.displayName.split(' ')[0]}</span></h2><p>Here&apos;s what&apos;s happening on AgriTrade SL today.</p>
          <time className="welcome-date" dateTime={new Date().toISOString().slice(0, 10)}><CalendarDays size={15} aria-hidden="true" />{new Date().toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Africa/Freetown' })}</time>
        </div><blockquote>Connecting farmers to buyers, growing Sierra Leone together.</blockquote>
      </section>
      {countsError && !Object.keys(overview).length && !Object.keys(counts).length ? null : countsLoading && !Object.keys(overview).length && !Object.keys(counts).length ? <Card><Loading /></Card> : (
        <>
          {metrics.length ? <div className="overview-stats">{metrics.map((m) => {
            const content = <>
              <span className="metric-symbol" aria-hidden="true">{m.text.includes('Vendor') ? <Users /> : m.text.includes('Buyer') ? <Users /> : <Package />}</span>
              <span>{m.text}</span><strong>{typeof m.n === 'number' ? m.n.toLocaleString() : m.n}</strong><small>{m.note}</small>
            </>;
            return canOpenMetric(m.href) ? <Link key={m.text} href={m.href} className="metric" aria-label={`${m.text}: ${m.n}. Open management`}>{content}</Link> : <div key={m.text} className="metric">{content}</div>;
          })}</div> : null}
          <div className="operations-row approved-analytics">
            {can('orders.manage') ? <section className="card activity-panel">
              <h2>Sales &amp; Orders Overview</h2><small className="muted">Order activity · Sales history unavailable</small>
              <p>{!periodTotal ? "No orders placed in this period" : <>{periodTotal} {periodTotal === 1 ? 'order' : 'orders'} {days === 1 ? 'today' : 'in the last ' + days + ' days'} · UTC</>} </p>
              <div className="activity-chart" style={{ gridTemplateColumns: 'repeat(' + days + ', minmax(0, 1fr))' }} role="img" aria-label={daily.map((d) => d.day + ': ' + d.count + ' orders').join(', ')}>
                {daily.map((d) => <div className="chart-column" key={d.day} title={d.day + ' · ' + d.count + ' orders'}>
                  <div className="chart-track"><i className="chart-bar" style={{ height: d.count / max * 96 + '%', minHeight: 0 }} /></div>
                  <span>{new Date(d.day + 'T12:00:00Z').toLocaleDateString('en-GB', { weekday: 'short', timeZone: 'UTC' })}</span>
                </div>)}
              </div>
            </section> : null}
            {can('orders.manage') ? <section className="card status-panel"><h2>Order Status</h2>
              {overview.totalOrders === undefined || overview.completedOrders === undefined ? <Empty>Order status unavailable.</Empty> : overview.totalOrders === 0 ? <Empty>No orders yet.</Empty> : <>
                <div className="order-donut" role="img" aria-label={`${complete}% completed, ${overview.totalOrders} total orders`} style={{ background: `conic-gradient(#16a34a ${complete}%, #e1eefc 0)` }}><div><strong>{overview.totalOrders.toLocaleString()}</strong><span>Orders</span></div></div>
                <div className="status-key"><span><i />Completed <b>{complete}%</b></span><span><i />Other statuses <b>{100 - complete}%</b></span></div>
              </>}
            </section> : null}
            <section className="card quick-panel"><h2>Quick Actions</h2><div className="quick-tiles">{quickActions.map((action) => <Link key={action.href} href={action.href}><action.icon size={22} aria-hidden="true" /><span>{action.title}</span></Link>)}</div>{!quickActions.length ? <Empty>No actions available for your role.</Empty> : null}</section>
          </div>
          <div className="approved-lower">
          {can('orders.manage') ? <div className="recent-orders-panel">
            <div className="row between order-context"><Link href="/admin/orders">{overview.activeOrders ?? '—'} active orders</Link>
              <span>{updatedAt ? 'Updated at ' + updatedAt + ' UTC' : ''}</span></div>
                <Card title="Recent orders" actions={<Link className="section-link" href="/admin/orders">View all <ArrowUpRight size={14} aria-hidden="true" /></Link>}>
                  {recent.error ? <Notice kind="error">{recent.error} <Btn kind="link" onClick={recent.reload}>Try again</Btn></Notice> : <DataTable searchable={false} rows={recent.data?.items} empty="Your first orders will appear here as buyers start shopping." cols={[
                    { header: 'Order / store', cell: (o) => <><Link className="mono" href={`/admin/orders/${o.id}`}>#{o.id.slice(0, 8)}</Link><div className="small muted">{o.storeName}</div></> },
                    { header: 'Buyer', cell: (o) => <>{o.buyerName}<div className="small muted">{dateTime(o.createdAt)}</div></> },
                    { header: 'Amount', className: 'right', cell: (o) => money(o.totalMinor) },
                    { header: 'Status', cell: (o) => <StatusBadge status={o.status} /> },
                  ]} />}
                </Card>
          </div> : null}
          <div className="revenue-vendors">
            {can('orders.manage') ? <Card title="Platform Revenue" actions={<Link href="/admin/money">View ledger</Link>}>
              {revenue.error ? <Notice kind="error">{revenue.error}<Btn kind="link" onClick={revenue.reload}>Try again</Btn></Notice> : revenue.loading ? <Loading /> : revenue.data?.summary ? <><strong className="revenue-total">{money(revenue.data.summary.platformRevenueMinor)}</strong><p className="muted small">Recorded platform revenue · All time</p></> : <Empty>Revenue unavailable.</Empty>}
              <p className="muted small">Revenue history is not available. Marketplace payment volume is not platform revenue.</p>
              {overview.paidVolumeMinor !== undefined ? <Link className="small" href="/admin/payments">Payment volume: {money(overview.paidVolumeMinor)}</Link> : null}
            </Card> : null}
            {can('vendors.review') ? <Card title="Top Performing Vendors"><Empty>Vendor performance rankings are not available.</Empty><Link className="section-link" href="/admin/stores">View vendors <ArrowUpRight size={14} aria-hidden="true" /></Link></Card> : null}
          </div>
          <section className="card activity-timeline"><h2>Recent Activity</h2>
            {can('audit.view') ? activity.error ? <Notice kind="error">{activity.error}<Btn kind="link" onClick={activity.reload}>Try again</Btn></Notice> : activity.loading ? <Loading /> : activity.data?.items.length ? <ol>{activity.data.items.map((event) => <li key={event.id}><span className="timeline-icon"><Leaf size={15} aria-hidden="true" /></span><div><strong>{event.action}</strong><small>{event.targetType}</small><time dateTime={event.createdAt}>{dateTime(event.createdAt)}</time></div></li>)}</ol> : <Empty>No recent activity.</Empty> : <Empty>Audit access is required to view recent activity.</Empty>}
            {can('audit.view') ? <Link className="section-link" href="/admin/audit">View all activity <ArrowUpRight size={14} aria-hidden="true" /></Link> : null}
          </section>
          </div>
          <section className="card action-panel" id="action-centre" tabIndex={-1}><h2>Action centre</h2>
            {tasks.length ? tasks.map((t) => <Link key={t.key} href={t.href} title={t.detail} className={t.urgent || t.key === 'openComplaints' || t.key === 'priceFlaggedListings' ? 'queue-row urgent' : 'queue-row'}><span>{t.text}</span><strong>{counts[t.key]}</strong></Link>) : <Empty><CheckCircle2 size={18} aria-hidden="true" /> No outstanding reviews.</Empty>}
          </section>
          {monitoring.length ? <Card title="Marketplace monitoring"><div className="monitor-links">{monitoring.map((item) => <Link key={item.href} href={item.href}><strong>{item.title}</strong><small>{item.hint}</small></Link>)}</div></Card> : null}
          <div className="grid cols-2">
              {can('orders.manage') ? <Card title="Order completion">
                {overview.totalOrders === undefined || overview.completedOrders === undefined ? <Empty>Order completion unavailable.</Empty> : !overview.totalOrders ? <Empty>0% completed · No orders yet.</Empty> : <>
                <div className="progress-card"><div className="progress-gauge" role="img" aria-label={`${complete}% of all orders are completed`}><svg viewBox="0 0 240 140" aria-hidden="true"><path d="M 25 120 A 95 95 0 0 1 215 120" fill="none" stroke="#e8efea" strokeWidth="25" strokeLinecap="round" /><path d="M 25 120 A 95 95 0 0 1 215 120" fill="none" stroke="#21784e" strokeWidth="25" strokeLinecap="round" pathLength="100" strokeDasharray={`${complete} 100`} opacity={complete ? 1 : 0} /></svg><div className="progress-number">{complete}%<small>{overview.completedOrders ?? 0} of {overview.totalOrders ?? 0} orders completed</small></div></div></div>
                <div className="progress-legend"><span><i />Completed</span><span><i />Other statuses</span></div></>}
              </Card> : null}
              {can('settings.manage') ? <section className="card health-card"><h2>System health</h2><div className="health-indicator"><span className={`health-dot ${jobs?.length ? 'warn' : ''}`} />{jobs === undefined ? 'Status unavailable' : jobs.length ? `${jobs.length} jobs need attention` : 'No overdue jobs reported'}</div><p>{jobs?.length ? 'Review background tasks to keep stock, payments and notices up to date.' : 'Freshness checks, payment reconciliation and notifications run in the background.'}</p><Link className="section-link" href="/admin/jobs"><Gauge size={15} aria-hidden="true" />View background jobs <ArrowUpRight size={14} aria-hidden="true" /></Link></section> : null}
          </div>
          {can('data.export') ? <Link className="btn" href="/admin/export"><ArrowDownToLine size={16} aria-hidden="true" />Export reports</Link> : null}
        </>
      )}
    </div>
  );
}
