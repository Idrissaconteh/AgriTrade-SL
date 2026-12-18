'use client';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Leaf } from 'lucide-react';
import { api, errorText, setCsrf } from '../_lib/api';
import { Field, Notice, PasswordInput } from '../_components/ui';
import AuthFrame from '../_components/AuthFrame';

export default function LoginPage() {
  const router = useRouter();
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setErr('');
    try {
      const r = await api<{ csrfToken: string; mustChangePassword: boolean }>('/api/admin/auth/login', { method: 'POST', body: { identifier, password } });
      setCsrf(r.csrfToken);
      router.replace(r.mustChangePassword ? '/admin/change-password' : '/admin');
    } catch (e2) { setErr(errorText(e2)); setBusy(false); }
  }

  return (
    <AuthFrame>
      <form className="card login-card" onSubmit={submit}>
        <div className="admin-brand" style={{ padding: '0 0 1rem' }}><span className="mark" aria-hidden="true"><Leaf size={20} strokeWidth={2.4} /></span><div>AgriTrade SL<small>Admin</small></div></div>
        <h1>Welcome back</h1>
        <p className="muted">Sign in with your admin account.</p>
        {err ? <Notice kind="error">{err}</Notice> : null}
        <Field label="Email"><input type="email" autoComplete="username" value={identifier} onChange={(e) => setIdentifier(e.target.value)} required autoFocus /></Field>
        <Field label="Password"><PasswordInput autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required /></Field>
        <button type="submit" className="btn primary" style={{ width: '100%' }} disabled={busy || !identifier || !password}>{busy ? 'Signing in…' : 'Sign in'}</button>
      </form>
    </AuthFrame>
  );
}
