'use client';
import { useState } from 'react';
import { api } from '../_lib/api';
import { ago, label } from '../_lib/format';
import { PERMISSIONS } from '@/server/auth/types';
import { useAdmin } from '../_components/AdminShell';
import { Badge, Btn, Card, DataTable, Field, FormDialog, Notice, PageHeader, ReasonDialog, StatusBadge, useLoad } from '../_components/ui';

interface Row { userId: string; email: string | null; displayName: string; status: string; level: 'super_admin' | 'admin'; permissions: string[]; lastLoginAt: string | null }

const HELP: Record<string, string> = {
  'vendors.review': 'Approve or reject vendors', 'vendors.view_nin': 'See a vendor’s full ID number (always logged)', 'users.manage': 'Suspend, block, deactivate users',
  'listings.moderate': 'Hide or restore listings', 'catalog.manage': 'Crops, units and crop requests', 'promos.manage': 'Promotions and discount codes',
  'orders.manage': 'Orders, disputes, refunds and money views', 'ratings.moderate': 'Ratings, complaints and reports', 'admins.manage': 'Add admins and change their permissions',
  'prices.manage': 'Market price readings', 'audit.view': 'Read the audit log', 'settings.manage': 'Change system settings (fee rate and so on)',
  'platform.withdraw': 'Withdraw the platform’s own earnings', 'data.export': 'Download the anonymised study data',
};

function PermissionBoxes({ value, onChange, disabled }: { value: string[]; onChange: (v: string[]) => void; disabled?: boolean }) {
  return (
    <div className="stack">
      {PERMISSIONS.map((p) => (
        <label key={p} className="row" style={{ gap: '.5rem', alignItems: 'flex-start' }}>
          <input type="checkbox" disabled={disabled} checked={value.includes(p)} onChange={(e) => onChange(e.target.checked ? [...value, p] : value.filter((x) => x !== p))} />
          <span><b>{label(p)}</b><span className="muted small"> · {HELP[p] ?? ''}</span></span>
        </label>
      ))}
    </div>
  );
}

export default function AdminsPage() {
  const { me } = useAdmin();
  const { data, error, reload } = useLoad<{ items: Row[] }>('/api/admin/admins');
  const [add, setAdd] = useState(false);
  const [edit, setEdit] = useState<Row | null>(null);
  const [done, setDone] = useState('');
  const [toggle, setToggle] = useState<Row | null>(null);

  return (
    <>
      <PageHeader title="Admins" subtitle="Who can use this portal and what they may do. Every change is in the audit log."
        actions={<Btn kind="primary" onClick={() => setAdd(true)}>Add an admin</Btn>} />
      {error ? <Notice kind="error">{error}</Notice> : null}
      {done ? <Notice kind="ok">{done}</Notice> : null}
      <Card>
        <DataTable error={error} rows={data?.items} cols={[
          { header: 'Admin', cell: (a) => <><b>{a.displayName}</b>{a.userId === me.id ? <Badge>You</Badge> : null}<div className="muted small">{a.email}</div></> },
          { header: 'Level', cell: (a) => (a.level === 'super_admin' ? <Badge kind="info">Super admin</Badge> : 'Admin') },
          { header: 'Permissions', cell: (a) => (a.level === 'super_admin' ? <span className="muted">everything</span> : <span className="small">{a.permissions.length ? a.permissions.map(label).join(', ') : 'none'}</span>) },
          { header: 'Status', cell: (a) => <StatusBadge status={a.status} /> },
          { header: 'Last seen', cell: (a) => ago(a.lastLoginAt) },
          { header: '', className: 'nowrap', cell: (a) => a.userId === me.id ? <span className="muted small">your own account</span> : (
            <div className="row" style={{ gap: '.4rem' }}>
              <Btn small onClick={() => setEdit(a)}>Change</Btn>
              <Btn small onClick={() => setToggle(a)}>{a.status === 'active' ? 'Deactivate' : 'Reactivate'}</Btn>
            </div>
          ) },
        ]} />
      </Card>
      {add ? <AddDialog isSuper={me.adminLevel === 'super_admin'} onClose={() => setAdd(false)} onDone={() => { setDone('Admin added. A one-time code to set their password was sent to their email (in development it prints in the server window).'); reload(); }} /> : null}
      {edit ? <EditDialog row={edit} isSuper={me.adminLevel === 'super_admin'} onClose={() => setEdit(null)} onDone={() => { setDone('Saved.'); reload(); }} /> : null}
      {toggle ? (
        <ReasonDialog title={`${toggle.status === 'active' ? 'Deactivate' : 'Reactivate'} ${toggle.displayName}`} danger={toggle.status === 'active'} confirmLabel={toggle.status === 'active' ? 'Deactivate' : 'Reactivate'} onClose={() => setToggle(null)}
          intro={toggle.status === 'active' ? 'They are signed out at once and cannot sign in. The last active super admin cannot be deactivated.' : 'They can sign in again.'}
          onConfirm={async (reason) => { await api(`/api/admin/admins/${toggle.userId}`, { method: 'PATCH', body: { status: toggle.status === 'active' ? 'deactivated' : 'active', reason } }); setDone('Saved.'); reload(); }} />
      ) : null}
    </>
  );
}

function AddDialog({ isSuper, onClose, onDone }: { isSuper: boolean; onClose: () => void; onDone: () => void }) {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [level, setLevel] = useState<'admin' | 'super_admin'>('admin');
  const [perms, setPerms] = useState<string[]>([]);
  return (
    <FormDialog title="Add an admin" submitLabel="Add admin" ready={name.trim().length >= 2 && /.+@.+\..+/.test(email)} onClose={onClose}
      onSubmit={async () => { await api('/api/admin/admins', { method: 'POST', body: { displayName: name.trim(), email: email.trim(), level, permissions: level === 'super_admin' ? [] : perms } }); onDone(); }}>
      <Field label="Name"><input value={name} onChange={(e) => setName(e.target.value)} /></Field>
      <Field label="Email"><input type="email" value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
      {isSuper ? <Field label="Level"><select value={level} onChange={(e) => setLevel(e.target.value as 'admin' | 'super_admin')}><option value="admin">Admin (only the permissions below)</option><option value="super_admin">Super admin (everything)</option></select></Field> : null}
      {level === 'admin' ? <Field label="Permissions"><PermissionBoxes value={perms} onChange={setPerms} /></Field> : null}
    </FormDialog>
  );
}

function EditDialog({ row, isSuper, onClose, onDone }: { row: Row; isSuper: boolean; onClose: () => void; onDone: () => void }) {
  const [level, setLevel] = useState(row.level);
  const [perms, setPerms] = useState<string[]>(row.permissions);
  return (
    <ReasonDialog title={`Change ${row.displayName}`} confirmLabel="Save" onClose={onClose}
      onConfirm={async (reason) => { await api(`/api/admin/admins/${row.userId}`, { method: 'PATCH', body: { level, permissions: level === 'super_admin' ? undefined : perms, reason } }); onDone(); }}
      extra={<>
        {isSuper ? <Field label="Level"><select value={level} onChange={(e) => setLevel(e.target.value as 'admin' | 'super_admin')}><option value="admin">Admin</option><option value="super_admin">Super admin</option></select></Field> : null}
        {level === 'admin' ? <Field label="Permissions"><PermissionBoxes value={perms} onChange={setPerms} /></Field> : <p className="muted">A super admin has every permission.</p>}
      </>} />
  );
}
