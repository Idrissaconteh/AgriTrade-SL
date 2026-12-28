'use client';
import { Suspense, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { api, errorText } from '../_lib/api';
import { ago } from '../_lib/format';
import { Btn, Card, DataTable, Field, Loading, Notice, PageHeader, StatusBadge, useLoad } from '../_components/ui';

export interface UserRow {
  id: string; email: string | null; phone: string | null; status: string; suspendedUntil: string | null; createdAt: string; lastLoginAt: string | null;
  roles: string[]; displayName: string; store: { storeId: string; storeName: string; storeStatus: string } | null;
}

function UsersContent() {
  const params = useSearchParams();
  const requestedRole = params.get('role');
  const initialRole = requestedRole === 'buyer' || requestedRole === 'vendor' ? requestedRole : '';
  const router = useRouter();
  const [search, setSearch] = useState('');
  const [role, setRole] = useState(initialRole);
  const [status, setStatus] = useState('');
  const [applied, setApplied] = useState({ search: '', role: initialRole, status: '' });
  const [more, setMore] = useState<{ items: UserRow[]; next: string | null } | null>(null);
  const [err, setErr] = useState('');
  const [loadingMore, setLoadingMore] = useState(false);
  const qs = new URLSearchParams({ limit: '30', ...(applied.search ? { search: applied.search } : {}), ...(applied.role ? { role: applied.role } : {}), ...(applied.status ? { status: applied.status } : {}) });
  const { data, error, loading } = useLoad<{ items: UserRow[]; next: string | null }>(`/api/admin/users?${qs}`);
  const rows = data ? [...data.items, ...(more?.items ?? [])] : undefined;
  const next = more ? more.next : data?.next;

  async function loadMore() {
    if (!next || loadingMore) return;
    setLoadingMore(true); setErr('');
    try {
      const q = new URLSearchParams(qs); q.set('before', next);
      const r = await api<{ items: UserRow[]; next: string | null }>(`/api/admin/users?${q}`);
      setMore({ items: [...(more?.items ?? []), ...r.items], next: r.next });
    } catch (e) { setErr(errorText(e)); } finally { setLoadingMore(false); }
  }
  function apply(e: React.FormEvent) { e.preventDefault(); setMore(null); setApplied({ search: search.trim(), role, status }); }

  return (
    <>
      <PageHeader title="Users" subtitle="Buyers and vendors. Admins are managed under Admins." />
      {error || err ? <Notice kind="error">{error ?? err}</Notice> : null}
      <Card>
        <form className="row" onSubmit={apply}>
          <Field label="Name, email or phone"><input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="search" /></Field>
          <Field label="Role"><select value={role} onChange={(e) => setRole(e.target.value)}><option value="">All</option><option value="buyer">Buyers</option><option value="vendor">Vendors</option></select></Field>
          <Field label="Status"><select value={status} onChange={(e) => setStatus(e.target.value)}><option value="">All</option><option value="active">Active</option><option value="suspended">Suspended</option><option value="blocked">Blocked</option><option value="deactivated">Deactivated</option></select></Field>
          <Btn kind="primary" type="submit">Search</Btn>
        </form>
      </Card>
      <DataTable error={error} rows={loading && !rows ? undefined : rows} empty="No users match." onRowClick={(u) => router.push(`/admin/users/${u.id}`)} cols={[
        { header: 'Name', cell: (u) => <><b>{u.displayName}</b><div className="muted small">{u.email ?? u.phone ?? ''}</div></> },
        { header: 'Role', cell: (u) => u.roles.join(' + ') },
        { header: 'Store', cell: (u) => (u.store ? <>{u.store.storeName} <StatusBadge status={u.store.storeStatus} /></> : '—') },
        { header: 'Status', cell: (u) => <StatusBadge status={u.status} /> },
        { header: 'Last seen', cell: (u) => ago(u.lastLoginAt) },
      ]} />
      {next ? <p style={{ marginTop: '1rem' }}><Btn onClick={loadMore} disabled={loadingMore}>{loadingMore ? 'Loading...' : 'Load more'}</Btn></p> : null}
    </>
  );
}

function UsersRoute() {
  const params = useSearchParams();
  return <UsersContent key={params.get('role') ?? ''} />;
}

export default function UsersPage() {
  return <Suspense fallback={<><PageHeader title="Users" /><Loading /></>}><UsersRoute /></Suspense>;
}
