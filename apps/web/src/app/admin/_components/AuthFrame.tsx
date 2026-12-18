import { Leaf } from 'lucide-react';
import type { ReactNode } from 'react';

export default function AuthFrame({ children }: { children: ReactNode }) {
  return <div className="login-wrap">
    <section className="auth-story" aria-label="AgriTrade admin">
      <div className="admin-brand"><span className="mark"><Leaf size={22} strokeWidth={1.6} aria-hidden="true" /></span><div>AgriTrade SL<small>Marketplace workspace</small></div></div>
      <div><span className="eyebrow">Good things grow together</span><h2>A stronger market.<br />A better connection.</h2><p>Your workspace for supporting farmers, connecting buyers and keeping the marketplace moving.</p></div>
      <span className="eyebrow">Rooted in Sierra Leone</span>
    </section>
    <div className="auth-form-area"><div style={{ width: '100%', maxWidth: 390 }}>{children}<p className="auth-footer">AgriTrade SL · Admin workspace</p></div></div>
  </div>;
}
