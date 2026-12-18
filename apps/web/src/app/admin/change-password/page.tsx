'use client';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { api, errorText } from '../_lib/api';
import { useAdmin } from '../_components/AdminShell';
import { Field, Notice, PageHeader, PasswordInput } from '../_components/ui';

export default function ChangePasswordPage() {
  const router = useRouter();
  const { refreshMe } = useAdmin();
  const [cur, setCur] = useState('');
  const [next, setNext] = useState('');
  const [again, setAgain] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [done, setDone] = useState(false);
  const mismatch = again.length > 0 && next !== again;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setErr('');
    try {
      await api('/api/admin/auth/change-password', { method: 'POST', body: { currentPassword: cur, newPassword: next } });
      setDone(true);
      await refreshMe(); // the "must change" flag is now gone
      router.replace('/admin');
    } catch (e2) { setErr(errorText(e2)); setBusy(false); }
  }

  return (
    <div style={{ maxWidth: 440 }}>
      <PageHeader title="Change your password" subtitle="You need a new password before you can use the admin portal." />
      <form className="card" onSubmit={submit}>
        {err ? <Notice kind="error">{err}</Notice> : null}
        {done ? <Notice kind="ok">Password changed.</Notice> : null}
        <Field label="Current password"><PasswordInput autoComplete="current-password" value={cur} onChange={(e) => setCur(e.target.value)} required /></Field>
        <Field label="New password" hint="Use a long password that you do not use anywhere else."><PasswordInput autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} required /></Field>
        <Field label="New password again"><PasswordInput autoComplete="new-password" value={again} onChange={(e) => setAgain(e.target.value)} required /></Field>
        {mismatch ? <Notice kind="warn">The two new passwords are not the same.</Notice> : null}
        <button type="submit" className="btn primary" disabled={busy || !cur || !next || next !== again}>{busy ? 'Saving…' : 'Change password'}</button>
        <button type="button" className="btn link" onClick={() => router.replace('/admin/login')} style={{ marginLeft: '.75rem' }}>Back to sign in</button>
      </form>
    </div>
  );
}
