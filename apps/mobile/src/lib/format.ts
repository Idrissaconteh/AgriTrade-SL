// Money is stored by the server as whole minor units (SLE cents). This is the ONE place it becomes text (design.md section 11).

/** 50000 -> "SLE 500", 1250 -> "SLE 12.50", -300 -> "-SLE 3". Whole amounts show no decimals. */
export function money(minor: number | null | undefined): string {
  if (minor === null || minor === undefined) return '—';
  const sign = minor < 0 ? '-' : '';
  const abs = Math.abs(minor);
  const whole = Math.floor(abs / 100).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const cents = abs % 100;
  return `${sign}SLE ${whole}${cents ? `.${String(cents).padStart(2, '0')}` : ''}`;
}

/** What a person types ("12.5", "1,200") -> minor units, or null when it is not a valid amount. */
export function toMinor(text: string): number | null {
  const t = text.replace(/[,\s]/g, '').replace(/^SLE/i, '');
  if (!/^\d+(\.\d{1,2})?$/.test(t)) return null;
  const [w, f = ''] = t.split('.');
  return Number(w) * 100 + Number(f.padEnd(2, '0'));
}

export function dateTime(v: string | Date | null | undefined): string {
  if (!v) return '';
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}

export function ago(v: string | Date | null | undefined): string {
  if (!v) return '';
  const s = Math.round((Date.now() - new Date(v).getTime()) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return `${Math.floor(s / 86400)} d ago`;
}

/** Quantities in the API are shown as typed (the server already divides by the unit scale in order views). */
export const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);

/** A phone number typed in any common way -> what the server expects is decided by the server; here we only tidy spaces. */
export const tidyPhone = (s: string) => s.replace(/[\s\-().]/g, '');
