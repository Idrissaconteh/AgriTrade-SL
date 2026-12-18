'use client';
import { useEffect } from 'react';

/** Opens the app by itself, and keeps a big button in case the phone asks first. */
export function OpenApp({ url }: { url: string }) {
  useEffect(() => { const t = setTimeout(() => { window.location.href = url; }, 600); return () => clearTimeout(t); }, [url]);
  return (
    <p>
      <a href={url} style={{ display: 'inline-block', padding: '14px 22px', borderRadius: 14, background: '#2d6a4f', color: '#fff', fontWeight: 700, textDecoration: 'none' }}>
        Back to the AgriTrade app
      </a>
    </p>
  );
}
