// Display helpers for the public Price Board (server rendered, no client code).
export function sle(minor: number): string {
  const whole = Math.floor(minor / 100).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `SLE ${whole}.${String(minor % 100).padStart(2, '0')}`;
}
export const when = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
