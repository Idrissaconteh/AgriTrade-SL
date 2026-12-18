'use client';
import Link from 'next/link';
import { useState } from 'react';
import { api, errorText } from '../_lib/api';
import { Field, Notice, PasswordInput } from '../_components/ui';
import AuthFrame from '../_components/AuthFrame';

// A new admin (or the first super admin) uses the one-time code they were given to choose a password.
export default function SetPasswordPage() {
  const [code, setCode] = useState('');
  const [pw, setPw] = useState('');
  const [again, setAgain] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [done, setDone] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setErr('');
    try { await api('/api/v1/auth/reset-password', { method: 'POST', body: { token: code.trim(), password: pw } }); setDone(true); } catch (e2) { setErr(errorText(e2)); }
    setBusy(false);
  }
  return (
    <AuthFrame>
      <form className="card login-card" onSubmit={submit}>
        <h1>Choose your password</h1>
        <p className="muted">Use the one-time code you were sent. It works once and expires after 2 days.</p>
        {err ? <Notice kind="error">{err}</Notice> : null}
        {done ? <Notice kind="ok">Password saved. <Link href="/admin/login">Sign in</Link></Notice> : null}
        <Field label="One-time code"><input value={code} onChange={(e) => setCode(e.target.value)} autoComplete="off" required /></Field>
        <Field label="New password"><PasswordInput autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} required /></Field>
        <Field label="New password again"><PasswordInput autoComplete="new-password" value={again} onChange={(e) => setAgain(e.target.value)} required /></Field>
        <button type="submit" className="btn primary" style={{ width: '100%' }} disabled={busy || done || !code || !pw || pw !== again}>{busy ? 'Saving…' : 'Save password'}</button>
        <p className="small" style={{ marginTop: '.75rem' }}><Link href="/admin/login">Back to sign in</Link></p>
      </form>
    </AuthFrame>
  );
}
