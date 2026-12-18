// Display helpers. Money is stored as whole minor units (SLE cents); it is only turned into text here, for display.

/** 12345 -> "SLE 123.45" (and negative numbers keep their sign). */
export function money(minor: number | null | undefined): string {
  if (minor === null || minor === undefined) return '—';
  const sign = minor < 0 ? '-' : '';
  const abs = Math.abs(minor);
  const whole = Math.floor(abs / 100).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${sign}SLE ${whole}.${String(abs % 100).padStart(2, '0')}`;
}

/** "SLE 12.50" typed by a person -> 1250. Returns null when it is not a valid amount. */
export function toMinor(text: string): number | null {
  const t = text.replace(/[,\s]/g, '').replace(/^SLE/i, '');
  if (!/^\d+(\.\d{1,2})?$/.test(t)) return null;
  const [w, f = ''] = t.split('.');
  return Number(w) * 100 + Number(f.padEnd(2, '0'));
}

export function dateTime(v: string | Date | null | undefined): string {
  if (!v) return '—';
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString(undefined, { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

export function ago(v: string | Date | null | undefined): string {
  if (!v) return '—';
  const s = Math.round((Date.now() - new Date(v).getTime()) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return `${Math.floor(s / 86400)} d ago`;
}

export const label = (s: string) => s.replace(/[_.]/g, ' ').replace(/^\w/, (c) => c.toUpperCase());

/** Which badge colour a status word gets. */
export function tone(status: string): 'good' | 'warn' | 'bad' | 'info' | '' {
  if (['active', 'approved', 'completed', 'succeeded', 'paid', 'ok', 'verified', 'upheld'].includes(status)) return 'good';
  if (['pending', 'pending_payment', 'pending_review', 'processing', 'requested', 'created', 'fulfilled', 'owed', 'open', 'refund_pending', 'never_run'].includes(status)) return 'warn';
  if (['suspended', 'blocked', 'deactivated', 'rejected', 'failed', 'expired', 'cancelled', 'mismatch', 'needs_review', 'paid_needs_review', 'disputed', 'red', 'error', 'hidden_by_admin'].includes(status)) return 'bad';
  if (['refunded', 'dismissed', 'actioned', 'skipped', 'duplicate'].includes(status)) return 'info';
  return '';
}
