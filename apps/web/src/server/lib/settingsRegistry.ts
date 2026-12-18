// server/lib/settingsRegistry.ts
// The list of system settings an admin can change, with each one's default, limits and description.
// The values live in the database table app_settings (changed through services/settings.ts, audited).
// To add a setting: add one entry here. Nothing else is needed for it to be stored, validated, audited and listed.
import { z } from 'zod';

export interface SettingMeta {
  group: 'fees' | 'withdrawals' | 'platform_payout' | 'prices' | 'data';
  label: string;
  description: string;
  kind: 'int' | 'enum' | 'phone';
  unit?: 'bps' | 'minor' | 'days';       // bps = basis points (100 = 1%), minor = SLE minor units (cents)
  min?: number;
  max?: number;
  values?: readonly string[];
  nullable?: boolean;
}

const int = (m: { group: SettingMeta['group']; label: string; description: string; unit?: SettingMeta['unit']; min: number; max: number; default: number }) => ({
  kind: 'int' as const, ...m, schema: z.number().int().min(m.min).max(m.max),
});
const choice = <V extends readonly [string, ...string[]]>(m: { group: SettingMeta['group']; label: string; description: string; values: V; default: V[number] }) => ({
  kind: 'enum' as const, ...m, schema: z.enum(m.values),
});
const optionalChoice = <V extends readonly [string, ...string[]]>(m: { group: SettingMeta['group']; label: string; description: string; values: V }) => ({
  kind: 'enum' as const, ...m, nullable: true as const, default: null as V[number] | null, schema: z.enum(m.values).nullable(),
});

export const SETTINGS = {
  platform_fee_bps: int({
    group: 'fees', label: 'Platform fee', unit: 'bps', min: 0, max: 2000, default: 100,
    description: 'Our share of each vendor sale, in basis points: 100 = 1%, 50 = 0.5%, 500 = 5%. Applies to orders placed after the change; orders already placed keep the rate they were placed with. Allowed range 0 to 2000 (0% to 20%).',
  }),
  monime_fee_borne_by: choice({
    group: 'fees', label: 'Who pays Monime\'s fee on a sale', values: ['vendor', 'platform'] as const, default: 'vendor',
    description: '"vendor" takes Monime\'s fee out of the vendor\'s earnings on that sale. "platform" means we absorb it.',
  }),
  payout_fee_mode: choice({
    group: 'withdrawals', label: 'How Monime charges its payout fee', values: ['on_top', 'inclusive'] as const, default: 'on_top',
    description: '"on_top": the fee is charged in addition to the amount paid out, so the person withdrawing also pays it. "inclusive": the fee is already inside the amount. Confirm with a small live payout.',
  }),
  min_withdrawal_minor: int({
    group: 'withdrawals', label: 'Smallest withdrawal', unit: 'minor', min: 1, max: 1_000_000_000, default: 1000,
    description: 'The smallest amount a vendor or the platform may withdraw, in SLE minor units (1000 = SLE 10.00).',
  }),
  payout_fee_reserve_minor: int({
    group: 'withdrawals', label: 'Fee reserve on withdrawals', unit: 'minor', min: 0, max: 1_000_000_000, default: 0,
    description: 'Kept back from the balance when someone withdraws, so Monime\'s payout fee can never push the balance below zero. In SLE minor units.',
  }),
  platform_payout_provider_id: optionalChoice({
    group: 'platform_payout', label: 'Platform payout network', values: ['m17', 'm18'] as const,
    description: 'The mobile money network that receives the platform\'s own withdrawals. Changing it needs settings.manage and is audited; withdrawing needs a different permission (platform.withdraw).',
  }),
  price_stale_days: int({
    group: 'prices', label: 'Market price is old after', unit: 'days', min: 1, max: 60, default: 7,
    description: 'A market price older than this is shown as "old" on the Price Board and warned about on the admin home page. Waiting for the answer to Q1.',
  }),
  usage_retention_days: int({
    group: 'data', label: 'Keep study usage events for', unit: 'days', min: 30, max: 3650, default: 730,
    description: 'Study usage events (no names or phone numbers) older than this are deleted by the cleanup job. Waiting for the answer to Q25.',
  }),
  platform_payout_phone: {
    kind: 'phone' as const, group: 'platform_payout' as const, label: 'Platform payout phone number', nullable: true as const, default: null as string | null,
    description: 'The phone number that receives the platform\'s own withdrawals, with country code, for example +23276123456.',
    schema: z.string().trim().regex(/^\+[0-9]{8,15}$/, 'Use the international form, for example +23276123456').nullable(),
  },
} as const;

export type SettingKey = keyof typeof SETTINGS;
export const SETTING_KEYS = Object.keys(SETTINGS) as SettingKey[];
export type SettingValue<K extends SettingKey> = z.infer<typeof SETTINGS[K]['schema']>;
export type SettingValues = { [K in SettingKey]: SettingValue<K> };

export function isSettingKey(k: string): k is SettingKey { return Object.prototype.hasOwnProperty.call(SETTINGS, k); }

/** What the admin screen needs to draw one setting. */
export function describeSetting(key: SettingKey): SettingMeta & { key: SettingKey; default: unknown } {
  const d = SETTINGS[key] as unknown as SettingMeta & { default: unknown };
  return { key, group: d.group, label: d.label, description: d.description, kind: d.kind, unit: d.unit, min: d.min, max: d.max, values: d.values, nullable: d.nullable, default: d.default };
}
