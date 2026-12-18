// server/services/audit.ts
// Admin actions write one append-only row in the SAME transaction as the action (RF-34).
// If this insert fails, the whole action fails.
import { and, desc, eq, lt } from 'drizzle-orm';
import { db, type DbOrTx } from '@/server/db';
import { adminAuditLog } from '@/server/db/schema';

export interface AuditEntry {
  adminUserId: string | null;
  action: string;                 // e.g. 'vendor.approve'
  targetType: string;
  targetId?: string | null;
  reason?: string | null;
  before?: unknown;
  after?: unknown;
  ip?: string | null;
  userAgent?: string | null;
}

const SENSITIVE = /nin|password|token|secret|hash|salt|key/i;

/** Remove sensitive fields (NIN, tokens, passwords, hashes) from the snapshots. */
export function sanitize(value: unknown): unknown {
  if (value === null || value === undefined) return null;
  if (Array.isArray(value)) return value.map(sanitize);
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (!SENSITIVE.test(k)) out[k] = sanitize(v);
    }
    return out;
  }
  return value;
}

export async function recordAudit(tx: DbOrTx, e: AuditEntry) {
  await tx.insert(adminAuditLog).values({
    adminUserId: e.adminUserId,
    action: e.action,
    targetType: e.targetType,
    targetId: e.targetId ?? null,
    reason: e.reason ?? null,
    before: sanitize(e.before) as object | null,
    after: sanitize(e.after) as object | null,
    ip: e.ip ?? null,
    userAgent: e.userAgent ?? null,
  });
}

/** Audit viewer (permission audit.view). Newest first, cursor = the createdAt of the last row. */
export async function listAudit(q: { action?: string; adminUserId?: string; targetType?: string; before?: string; limit?: number }) {
  const limit = Math.min(Math.max(q.limit ?? 50, 1), 100);
  return db.select().from(adminAuditLog).where(and(
    q.action ? eq(adminAuditLog.action, q.action) : undefined,
    q.adminUserId ? eq(adminAuditLog.adminUserId, q.adminUserId) : undefined,
    q.targetType ? eq(adminAuditLog.targetType, q.targetType) : undefined,
    q.before ? lt(adminAuditLog.createdAt, new Date(q.before)) : undefined,
  )).orderBy(desc(adminAuditLog.createdAt)).limit(limit);
}
