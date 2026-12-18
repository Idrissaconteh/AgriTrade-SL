// server/payments/provider.ts
// All talk to the payment company goes through this one interface. Business code never calls Monime directly.
// Implementations: MockProvider (development and tests, no network) and MonimeProvider (the real one).
import { providerName } from './config';

export type CheckoutStatus = 'pending' | 'completed' | 'cancelled' | 'expired';
export type PayoutStatus = 'pending' | 'processing' | 'completed' | 'failed';

export interface CreateCheckoutInput {
  paymentId: string;      // our id; also the idempotency key, so a retry returns the same session
  orderId: string;
  amountMinor: number;
  currency: 'SLE';
  name: string;
  successUrl: string;
  cancelUrl: string;
  /** The Monime wallet (fac-...) the money settles into. null = the space's main account. */
  financialAccountId?: string | null;
}
export interface CheckoutSession { sessionId: string; redirectUrl: string; orderNumber: string | null; expiresAt: Date | null }
export interface CheckoutState { status: CheckoutStatus; orderNumber: string | null; totalMinor: number | null }

export interface ProviderPayment {
  id: string;
  status: 'pending' | 'processing' | 'completed';
  amountMinor: number;
  currency: string;
  feesMinor: number;      // sum of the provider's fees on this payment
}

export interface CreatePayoutInput {
  payoutRequestId: string; // our id; also the idempotency key, so a retry can never pay twice
  amountMinor: number;
  currency: 'SLE';
  providerId: string;      // m17 | m18
  phoneNumber: string;
  /** The wallet the money is paid from. null = the space's main account. */
  sourceAccountId?: string | null;
}
export interface PayoutState { payoutId: string; status: PayoutStatus; feesMinor: number | null; failureCode: string | null; failureMessage: string | null }

export interface CreateTransferInput {
  transferId: string;      // our id; also the idempotency key, so a retry can never move the money twice
  fromAccountId: string;
  toAccountId: string;
  amountMinor: number;
  description: string;
}
export interface TransferState { transferId: string; status: 'pending' | 'processing' | 'completed' | 'failed'; failureMessage: string | null }

/** 'unavailable' = try again later (network, 5xx, 429). 'rejected' = the provider said no (4xx). 'forbidden' = the token may not do this. */
export class ProviderError extends Error {
  constructor(public kind: 'unavailable' | 'rejected' | 'forbidden', message: string, public status?: number) { super(message); }
}

export interface PaymentProvider {
  readonly name: 'mock' | 'monime';
  createCheckout(i: CreateCheckoutInput): Promise<CheckoutSession>;
  getCheckout(sessionId: string): Promise<CheckoutState>;
  /** The payment record for a finished checkout (to read the real amount and fee). null = not there yet. Throws 'forbidden' when the token cannot read payments. */
  findPayment(orderNumber: string): Promise<ProviderPayment | null>;
  createPayout(i: CreatePayoutInput): Promise<PayoutState>;
  getPayout(payoutId: string): Promise<PayoutState>;
  /** Money in the Monime space, in minor units. null = cannot be read with the tokens we have. */
  /** `accountIds` = only count these financial accounts (our main account and the vendor wallets), so other projects in a shared space are never counted. Omitted = the whole space. */
  getBalance(accountIds?: string[]): Promise<number | null>;

  /* ---- per-vendor wallets (Monime financial accounts) ---- */
  /** Wallets need the wallet token and the main account id. Off = every payment goes to the main account, as before. */
  readonly walletsEnabled: boolean;
  /** The space's main financial account (fac-...): where the platform's share goes. */
  readonly mainAccountId: string | null;
  /** Make a vendor's wallet. Safe to repeat for the same store. */
  createWallet(i: { storeId: string; name: string }): Promise<{ accountId: string }>;
  /** What a wallet holds, in minor units. null = cannot be read. */
  getWalletBalance(accountId: string): Promise<number | null>;
  createTransfer(i: CreateTransferInput): Promise<TransferState>;
  getTransfer(transferId: string): Promise<TransferState>;
}

let override: PaymentProvider | null = null;
let cached: PaymentProvider | null = null;

/** Tests and scripts can force a provider. Pass null to go back to the setting. */
export function setProvider(p: PaymentProvider | null) { override = p; cached = null; }

export async function getProvider(): Promise<PaymentProvider> {
  if (override) return override;
  if (cached) return cached;
  if (providerName() === 'monime') {
    const { MonimeProvider } = await import('./monime');
    cached = new MonimeProvider();
  } else {
    const { mockProvider } = await import('./mock');
    cached = mockProvider;
  }
  return cached;
}
