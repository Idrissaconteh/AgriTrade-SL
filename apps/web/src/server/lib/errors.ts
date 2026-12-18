// server/lib/errors.ts
export class AppError extends Error {
  constructor(public code: string, public status: number, message?: string) { super(message ?? code); }
}
export const NotFound     = (m?: string) => new AppError('NOT_FOUND', 404, m);
export const Forbidden    = (m?: string) => new AppError('FORBIDDEN', 403, m);
export const Unauthorized = (m?: string) => new AppError('UNAUTHORIZED', 401, m);
export const Invalid      = (m?: string) => new AppError('VALIDATION_ERROR', 422, m);
export const Conflict     = (code = 'CONFLICT', m?: string) => new AppError(code, 409, m);
export const TooMany      = (m = 'Too many attempts. Please try again later.') => new AppError('RATE_LIMITED', 429, m);

/** True for a PostgreSQL unique violation (23505). Drizzle wraps the driver error in `cause`. */
export function isUniqueViolation(err: unknown): boolean {
  const e = err as { code?: string; cause?: { code?: string } };
  return e?.code === '23505' || e?.cause?.code === '23505';
}
