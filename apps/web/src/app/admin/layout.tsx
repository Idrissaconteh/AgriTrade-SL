import type { Metadata } from 'next';
import './admin.css';
import AdminShell from './_components/AdminShell';

export const metadata: Metadata = { title: 'AgriTrade SL admin', robots: { index: false, follow: false } };

export default function AdminLayout({ children }: { children: React.ReactNode }) {
  return <div className="admin"><AdminShell>{children}</AdminShell></div>;
}
