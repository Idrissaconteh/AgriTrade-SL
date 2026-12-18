// Browser-side helper for the admin portal. The session lives in an httpOnly cookie that the browser sends by itself.
// Every change also sends the CSRF token (x-csrf-token) that the server gave at sign-in or in /api/admin/auth/me.
let csrf = '';

export const setCsrf = (t: string) => { csrf = t; };

export class ApiError extends Error {
  constructor(public code: string, public status: number, message: string, public fields?: Record<string, string[]>) { super(message); }
}

type Opts = { method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'; body?: unknown; idempotencyKey?: string };

/** Idempotency key for money actions: one per button press, so a double click or a retry never doubles the action. */
export const newKey = () => `adm-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

export async function api<T = unknown>(path: string, opts: Opts = {}): Promise<T> {
  const method = opts.method ?? 'GET';
  const headers: Record<string, string> = { accept: 'application/json' };
  if (opts.body !== undefined) headers['content-type'] = 'application/json';
  if (method !== 'GET') headers['x-csrf-token'] = csrf;
  if (opts.idempotencyKey) headers['idempotency-key'] = opts.idempotencyKey;
  let res: Response;
  try {
    res = await fetch(path, { method, headers, body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined, credentials: 'same-origin' });
  } catch {
    throw new ApiError('NETWORK', 0, 'Cannot reach the server. Check the connection and try again.');
  }
  let data: unknown = null;
  try { data = await res.json(); } catch { /* an empty answer */ }
  if (res.status === 401 && typeof window !== 'undefined') window.dispatchEvent(new Event('admin-unauthorized')); // the shell sends the person to sign in
  if (!res.ok) {
    const e = (data as { error?: { code?: string; message?: string; fields?: Record<string, string[]> } } | null)?.error;
    throw new ApiError(e?.code ?? 'ERROR', res.status, e?.message ?? 'Something went wrong.', e?.fields);
  }
  return data as T;
}

/** Turn any error into a short sentence for a notice. Field errors are listed. */
export function errorText(e: unknown): string {
  if (e instanceof ApiError) {
    if (e.fields) return Object.entries(e.fields).map(([k, v]) => `${k === '_' ? '' : `${k}: `}${v.join(', ')}`).join(' · ');
    return e.message;
  }
  return e instanceof Error ? e.message : 'Something went wrong.';
}
