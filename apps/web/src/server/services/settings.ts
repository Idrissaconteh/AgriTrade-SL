// server/services/settings.ts
// Reading and changing system settings (table app_settings). The list of settings, limits and defaults is in
// server/lib/settingsRegistry.ts. A change is made only by an admin with settings.manage, needs a reason, and writes an
// audit row in the same transaction. There is no cache: a change applies at once, in every process.
import { inArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db, type DbOrTx } from '@/server/db';
import { appSettings, notifications, profiles, users } from '@/server/db/schema';
import { Forbidden, Invalid, NotFound } from '@/server/lib/errors';
import type { ReqMeta } from '@/server/lib/http';
import { SETTINGS, SETTING_KEYS, describeSetting, isSettingKey, type SettingKey, type SettingValue, type SettingValues } from '@/server/lib/settingsRegistry';
import { now } from '@/server/lib/time';
import type { AdminUser } from '@/server/auth/types';
import { recordAudit } from './audit';

const maskPhone = (p: string | null) => (p && p.length > 6 ? `${p.slice(0, 4)}${'*'.repeat(p.length - 7)}${p.slice(-3)}` : p);
/** What goes into the audit log: phone numbers are masked there. */
const forAudit = (key: SettingKey, v: unknown) => (key === 'platform_payout_phone' ? maskPhone(v as string | null) : v);

/** Every setting as a typed object. A missing or invalid stored value falls back to the default, so a bad row can never break payments. */
export async function getSettingValues(conn: DbOrTx = db): Promise<SettingValues> {
  const rows = await conn.select().from(appSettings).where(inArray(appSettings.key, SETTING_KEYS));
  const stored = new Map(rows.map((r) => [r.key, r.value]));
  const out: Record<string, unknown> = {};
  for (const key of SETTING_KEYS) {
    const def = SETTINGS[key];
    const parsed = stored.has(key) ? def.schema.safeParse(stored.get(key)) : null;
    out[key] = parsed?.success ? parsed.data : def.default;
  }
  return out as SettingValues;
}

export async function getSetting<K extends SettingKey>(conn: DbOrTx, key: K): Promise<SettingValue<K>> {
  return (await getSettingValues(conn))[key];
}

/** Validate against the registry and store. Returns the value before and after. Used by updateSetting and by tests. */
export async function writeSetting<K extends SettingKey>(conn: DbOrTx, key: K, value: unknown, userId: string | null) {
  const parsed = SETTINGS[key].schema.safeParse(value);
  if (!parsed.success) throw Invalid(`${SETTINGS[key].label}: ${parsed.error.issues[0]?.message ?? 'not a valid value'}`);
  const before = (await getSettingValues(conn))[key];
  await conn.insert(appSettings).values({ key, value: parsed.data as never, updatedByUserId: userId })
    .onConflictDoUpdate({ target: appSettings.key, set: { value: parsed.data as never, updatedAt: now(), updatedByUserId: userId } });
  return { before: before as unknown, after: parsed.data as unknown };
}

const updateInput = z.object({ value: z.unknown(), reason: z.string().trim().min(5).max(300) }).strict();

/** An admin changes one setting. Needs settings.manage; the reason and the old and new value go in the audit log. */
export async function updateSetting(admin: AdminUser, keyRaw: string, raw: unknown, meta: ReqMeta) {
  if (admin.adminLevel !== 'super_admin' && !admin.permissions.includes('settings.manage')) throw Forbidden('You need the settings.manage permission.');
  if (!isSettingKey(keyRaw)) throw NotFound('There is no such setting.');
  const key = keyRaw;
  const input = updateInput.parse(raw);
  return db.transaction(async (tx) => {
    // Serialize fee edits even before the first settings row exists.
    if (key === 'platform_fee_bps') await tx.execute(sql`select pg_advisory_xact_lock(hashtext('settings.platform_fee_bps'))`);
    const { before, after } = await writeSetting(tx, key, input.value, admin.id);
    const changed = JSON.stringify(before) !== JSON.stringify(after);
    if (changed) {
      if (key === 'platform_fee_bps') {
        // One profile per user and role. Commit notices with the edit, then let push-send deliver them.
        await tx.execute(sql`
          insert into ${notifications} (user_id, type, payload)
          select ${profiles.userId}, 'platform_fee_changed',
            jsonb_build_object('previousBps', ${before}::integer, 'newBps', ${after}::integer)
          from ${profiles} join ${users} on ${users.id} = ${profiles.userId}
          where ${profiles.role} = 'vendor' and ${users.status} = 'active'
        `);
      }
      await recordAudit(tx, {
        adminUserId: admin.id, action: 'settings.update', targetType: 'setting', targetId: null, reason: input.reason,
        before: { setting: key, value: forAudit(key, before) }, after: { setting: key, value: forAudit(key, after) }, ip: meta.ip, userAgent: meta.userAgent,
      });
    }
    return { setting: key, changed, value: after, previous: before };
  });
}

/** The admin settings screen: every setting with its limits, its default, its current value and who changed it last. */
export async function listSettings(conn: DbOrTx = db) {
  const values = await getSettingValues(conn);
  const rows = await conn.select().from(appSettings).where(inArray(appSettings.key, SETTING_KEYS));
  const meta = new Map(rows.map((r) => [r.key, r]));
  return SETTING_KEYS.map((key) => {
    const d = describeSetting(key);
    const row = meta.get(key);
    return { ...d, value: values[key], isDefault: !row || JSON.stringify(values[key]) === JSON.stringify(d.default), updatedAt: row?.updatedAt ?? null, updatedByUserId: row?.updatedByUserId ?? null };
  });
}

