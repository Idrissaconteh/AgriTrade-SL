// server/lib/http.ts
// Thin helpers for route handlers: parse, map errors to { error: { code, message } }.
import { ZodError } from 'zod';
import { AppError } from './errors';

type Handler<C = unknown> = (req: Request, ctx: C) => Promise<Response>;
type Wrapped<C = unknown> = (req: Request, ctx?: C) => Promise<Response>;

export function json(data: unknown, init: ResponseInit & { headers?: Record<string, string> } = {}): Response {
  return new Response(JSON.stringify(data), {
    ...init,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...(init.headers ?? {}) },
  });
}

export function errorResponse(code: string, status: number, message: string, fields?: Record<string, string[]>): Response {
  return json({ error: { code, message, ...(fields ? { fields } : {}) } }, { status });
}

/** Wrap a handler so thrown AppError, ZodError and bad JSON become clean responses. Never leaks internals. */
export function handle<C = unknown>(fn: Handler<C>): Wrapped<C> {
  return async (req, ctx) => {
    try {
      return await fn(req, ctx as C);
    } catch (err) {
      if (err instanceof AppError) return errorResponse(err.code, err.status, err.message);
      if (err instanceof ZodError) {
        const fields: Record<string, string[]> = {};
        for (const issue of err.issues) (fields[issue.path.join('.') || '_'] ??= []).push(issue.message);
        return errorResponse('VALIDATION_ERROR', 422, 'Some fields are not valid.', fields);
      }
      if (err instanceof SyntaxError) return errorResponse('BAD_JSON', 400, 'The request body is not valid JSON.');
      console.error('Unhandled error in route handler', err instanceof Error ? err.message : err);
      return errorResponse('INTERNAL_ERROR', 500, 'Something went wrong.');
    }
  };
}

const MAX_BODY_BYTES = 64 * 1024;

/** Read a JSON body with a size limit. */
export async function readJson(req: Request): Promise<unknown> {
  const text = await req.text();
  if (text.length > MAX_BODY_BYTES) throw new AppError('PAYLOAD_TOO_LARGE', 413, 'The request is too large.');
  if (!text) return {};
  return JSON.parse(text);
}

export interface ReqMeta { ip: string; userAgent: string }

export function reqMeta(req: Request): ReqMeta {
  const fwd = req.headers.get('x-forwarded-for');
  const ip = (fwd ? fwd.split(',')[0].trim() : req.headers.get('x-real-ip')) || 'unknown';
  return { ip, userAgent: (req.headers.get('user-agent') ?? '').slice(0, 300) };
}

export function getCookie(req: Request, name: string): string | null {
  const header = req.headers.get('cookie');
  if (!header) return null;
  for (const part of header.split(';')) {
    const [k, ...rest] = part.trim().split('=');
    if (k === name) return decodeURIComponent(rest.join('='));
  }
  return null;
}
