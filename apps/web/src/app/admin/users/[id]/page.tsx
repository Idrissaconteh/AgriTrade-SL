'use client';
import { useState } from 'react';
import { useParams } from 'next/navigation';
import { api } from '../../_lib/api';
import { dateTime, label } from '../../_lib/format';
import { Btn, Card, DataTable, Field, KV, Notice, PageHeader, ReasonDialog, StatusBadge, Loading, useLoad } from '../../_components/ui';

interface Detail {
  id: string; email: string | null; phone: string | null; status: string; statusReason: string | null; suspendedUntil: string | null; createdAt: string; lastLoginAt: string | null;
  roles: string[]; displayName: string; vendor: { reviewStatus: string; ninLast3: string | null } | null; store: { id: string; name: string; status: string; verified: boolean } | null;
  orders: { asBuyer: number; asVendor: number; open: number };
  history: Array<{ action: string; reason: string | null; at: string; adminUserId: string | null }>;
}
type Target = 'suspended' | 'blocked' | 'deactivated' | 'active';

const WORDS: Record<Target, { title: string; confirm: string; intro: string; danger: boolean }> = {
  suspended: { title: 'Suspend', confirm: 'Suspend', danger: true, intro: 'They are signed out at once and cannot sign in. A vendor’s store and listings disappear. Unpaid orders are cancelled; paid orders go to the resolution queue.' },
  blocked: { title: 'Block', confirm: 'Block', danger: true, intro: 'A permanent ban. Same effects as a suspension, it never ends by itself, and the vendor’s ID number stays reserved so they cannot sign up again.' },
  deactivated: { title: 'Deactivate', confirm: 'Deactivate', danger: true, intro: 'The account is closed. Same effects as a suspension. Only an admin can open it again.' },
  active: { title: 'Reactivate', confirm: 'Reactivate', danger: false, intro: 'They can sign in again. An approved vendor’s store comes back.' },
};

export default function UserPage() {
  const { id } = useParams<{ id: string }>();
  const { data, error, reload } = useLoad<{ user: Detail }>(`/api/admin/users/${id}`);
  const [target, setTarget] = useState<Target | null>(null);
  const [until, setUntil] = useState('');
  const [done, setDone] = useState('');
  const u = data?.user;

  return (
    <>
      <PageHeader title={u?.displayName ?? 'User'} subtitle={u ? `${u.email ?? ''} ${u.phone ?? ''}` : undefined}
        actions={u ? <>
          {u.status === 'active' ? <>
            <Btn onClick={() => { setUntil(''); setTarget('suspended'); }}>Suspend</Btn>
            <Btn onClick={() => setTarget('blocked')}>Block</Btn>
            <Btn onClick={() => setTarget('deactivated')}>Deactivate</Btn>
          </> : <Btn kind="primary" onClick={() => setTarget('active')}>Reactivate</Btn>}
        </> : undefined} />
      {error ? <Notice kind="error">{error}</Notice> : null}
      {done ? <Notice kind="ok">{done}</Notice> : null}
      {!data && !error ? <Card><Loading /></Card> : null}
      {u ? (
        <div className="grid cols-2">
          <Card title="Account">
            <KV rows={[
              ['Status', <><StatusBadge status={u.status} />{u.suspendedUntil ? ` until ${dateTime(u.suspendedUntil)}` : ''}</>],
              ...(u.statusReason ? [['Reason', u.statusReason] as [string, string]] : []),
              ['Roles', u.roles.join(' + ')], ['Joined', dateTime(u.createdAt)], ['Last signed in', dateTime(u.lastLoginAt)],
            ]} />
          </Card>
          <Card title="Activity">
            <KV rows={[
              ['Orders as buyer', u.orders.asBuyer], ['Orders as vendor', u.orders.asVendor], ['Orders not finished', u.orders.open],
              ...(u.store ? [['Store', <>{u.store.name} <StatusBadge status={u.store.status} />{u.store.verified ? <> <StatusBadge status="verified" /></> : null}</>] as [string, React.ReactNode]] : []),
              ...(u.vendor ? [['Vendor review', <StatusBadge key="r" status={u.vendor.reviewStatus} />] as [string, React.ReactNode], ['ID ends with', `…${u.vendor.ninLast3 ?? ''}`] as [string, string]] : []),
            ]} />
          </Card>
        </div>
      ) : null}
      {u ? (
        <Card title="History of changes by admins">
          <DataTable rows={u.history} empty="No changes yet." cols={[
            { header: 'When', cell: (h) => dateTime(h.at) },
            { header: 'Change', cell: (h) => label(h.action.replace('user.', '')) },
            { header: 'Reason', cell: (h) => h.reason ?? '' },
          ]} />
        </Card>
      ) : null}
      {target && u ? (
        <ReasonDialog title={`${WORDS[target].title} ${u.displayName}`} confirmLabel={WORDS[target].confirm} danger={WORDS[target].danger} intro={WORDS[target].intro} onClose={() => setTarget(null)}
          onConfirm={async (reason) => {
            await api(`/api/admin/users/${id}/status`, { method: 'POST', body: { status: target, reason, ...(target === 'suspended' && until ? { until: new Date(`${until}T23:59:59`).toISOString() } : {}) } });
            setDone(`${u.displayName} is now ${target === 'active' ? 'active again' : target}.`); reload();
          }}
          extra={target === 'suspended' ? <Field label="Suspended until (optional)" hint="Leave empty for a suspension with no end date. It ends by itself on this day."><input type="date" value={until} onChange={(e) => setUntil(e.target.value)} /></Field> : undefined} />
      ) : null}
    </>
  );
}
