// server/payments/config.ts
// Money settings (fee rate, who pays Monime's fee, withdrawal limits, platform payout destination) are NOT here:
// they live in the database and an admin changes them (see server/lib/settingsRegistry.ts and services/settings.ts).
// Only things that belong to the deployment stay in environment variables: which provider, and the Monime secrets.
import { db, type DbOrTx } from '@/server/db';
import type { FeeBearer } from '@/server/lib/fees';
import { getSettingValues } from '@/server/services/settings';

export type ProviderName = 'mock' | 'monime';

/** PAYMENT_PROVIDER: "mock" (development and tests, the default) or "monime". */
export function providerName(): ProviderName {
  const p = (process.env.PAYMENT_PROVIDER ?? 'mock').trim();
  if (p !== 'mock' && p !== 'monime') throw new Error('PAYMENT_PROVIDER must be "mock" or "monime"');
  return p;
}

export interface PaymentConfig {
  platformFeeBps: number;        // 100 = 1% of each vendor sale
  monimeFeeBorneBy: FeeBearer;
  payoutFeeMode: 'on_top' | 'inclusive';
  minWithdrawalMinor: number;
  payoutFeeReserveMinor: number; // kept back from a withdrawal so Monime's fee cannot push a balance below zero
  platformPayout: { providerId: 'm17' | 'm18'; phoneNumber: string } | null; // null until the admin sets both
}

/** Read the current money settings from the database. Cheap, and never cached, so a change applies at once. */
export async function loadPaymentConfig(conn: DbOrTx = db): Promise<PaymentConfig> {
  const s = await getSettingValues(conn);
  return {
    platformFeeBps: s.platform_fee_bps,
    monimeFeeBorneBy: s.monime_fee_borne_by,
    payoutFeeMode: s.payout_fee_mode,
    minWithdrawalMinor: s.min_withdrawal_minor,
    payoutFeeReserveMinor: s.payout_fee_reserve_minor,
    platformPayout: s.platform_payout_provider_id && s.platform_payout_phone
      ? { providerId: s.platform_payout_provider_id, phoneNumber: s.platform_payout_phone } : null,
  };
}

export interface MonimeSecrets {
  checkoutToken: string;
  payoutToken: string;
  spaceId: string;
  paymentViewToken: string | null;  // optional: Payment service, Viewer role (to read the real fee)
  accountViewToken: string | null;  // optional: Financial Account service, Viewer role (for the cash check)
  /** Per-vendor wallets. Both set = wallets are on. walletToken: Financial Account service (write) and, unless transferToken is set, Internal Transfer. */
  walletToken: string | null;
  transferToken: string | null;
  mainAccountId: string | null;     // the space's main financial account (fac-...): where the platform's share goes
}

/**
 * Monime's dashboard lets one token hold the roles of several services, so there are two ways to set this up:
 *   - ONE token with every role needed (MONIME_TOKEN): Checkout Session, Payout, Financial Account, Internal Transfer (Admin roles) and Payment (Viewer).
 *   - or separate tokens per job (MONIME_CHECKOUT_TOKEN, MONIME_PAYOUT_TOKEN, MONIME_WALLET_TOKEN ...), which each override MONIME_TOKEN.
 * Separate tokens are safer (a leaked one can do less); one token is simpler. Fails loudly at start-up of the real provider if no token covers a job.
 */
export function monimeSecrets(): MonimeSecrets {
  const all = (process.env.MONIME_TOKEN ?? '').trim();
  const checkoutToken = (process.env.MONIME_CHECKOUT_TOKEN ?? '').trim() || all;
  const payoutToken = (process.env.MONIME_PAYOUT_TOKEN ?? '').trim() || all;
  const spaceId = (process.env.MONIME_SPACE_ID ?? '').trim();
  if (!checkoutToken) throw new Error('MONIME_CHECKOUT_TOKEN is not set (role: Checkout Session Admin), or set MONIME_TOKEN to one token that has every role');
  if (!payoutToken) throw new Error('MONIME_PAYOUT_TOKEN is not set (role: Payout Admin), or set MONIME_TOKEN to one token that has every role');
  if (!/^spc-.+/.test(spaceId)) throw new Error('MONIME_SPACE_ID must look like spc-...');
  const optional = (n: string) => (process.env[n] ?? '').trim() || null;
  const withAll = (n: string) => optional(n) ?? (all || null);
  const mainAccountId = optional('MONIME_MAIN_ACCOUNT_ID');
  if (mainAccountId && !/^fac-.+/.test(mainAccountId)) throw new Error('MONIME_MAIN_ACCOUNT_ID must look like fac-...');
  return {
    checkoutToken, payoutToken, spaceId, paymentViewToken: withAll('MONIME_PAYMENT_VIEW_TOKEN'), accountViewToken: withAll('MONIME_ACCOUNT_VIEW_TOKEN'),
    walletToken: withAll('MONIME_WALLET_TOKEN'), transferToken: optional('MONIME_TRANSFER_TOKEN'), mainAccountId,
  };
}
