// server/payments/monime.ts
// The real Monime client. Written from the official docs (docs.monime.io, API release caph.2025-08-23), read 2026-10-01:
//   POST /v1/checkout-sessions, GET /v1/checkout-sessions/{id}, GET /v1/payments?orderNumber=,
//   POST /v1/payouts, GET /v1/payouts/{id}, GET /v1/financial-accounts.
// Per-vendor wallets (financial accounts): POST /v1/financial-accounts, GET /v1/financial-accounts/{id}?withBalance=true,
// POST /v1/internal-transfers, GET /v1/internal-transfers/{id}; a checkout takes `financialAccountId`, a payout takes `source.financialAccountId`.
// Two tokens, because Monime allows one service per token: the Checkout Session token and the Payout token.
// Tokens are never logged and never put in an error message.
import { monimeSecrets, type MonimeSecrets } from './config';
import {
  ProviderError, type CheckoutSession, type CheckoutState, type CreateCheckoutInput, type CreatePayoutInput,
  type CreateTransferInput, type PaymentProvider, type PayoutState, type ProviderPayment, type TransferState,
} from './provider';

const BASE = 'https://api.monime.io';
const VERSION = 'caph.2025-08-23';
const TIMEOUT_MS = 15_000;

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any -- the provider's JSON, checked field by field below

const int = (v: unknown): number | null => (typeof v === 'number' && Number.isInteger(v) ? v : null);

export class MonimeProvider implements PaymentProvider {
  readonly name = 'monime' as const;
  private s: MonimeSecrets;
  constructor(secrets: MonimeSecrets = monimeSecrets()) { this.s = secrets; }

  get walletsEnabled() { return !!(this.s.walletToken && this.s.mainAccountId); }
  get mainAccountId() { return this.s.mainAccountId; }

  private async call(method: 'GET' | 'POST', path: string, token: string, body?: unknown, idempotencyKey?: string): Promise<Json> {
    let res: Response;
    try {
      res = await fetch(`${BASE}${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${token}`, 'Monime-Space-Id': this.s.spaceId, 'Monime-Version': VERSION,
          ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
          ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}),
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch {
      throw new ProviderError('unavailable', 'Monime could not be reached');
    }
    let data: Json | null = null;
    try { data = (await res.json()) as Json; } catch { data = null; }
    if (res.ok) return data ?? {};
    const detail = typeof data?.error?.message === 'string' ? data.error.message : Array.isArray(data?.messages) ? JSON.stringify(data.messages).slice(0, 200) : '';
    const msg = `Monime answered ${res.status}${detail ? `: ${detail.slice(0, 200)}` : ''}`;
    if (res.status === 401 || res.status === 403) throw new ProviderError('forbidden', msg, res.status);
    if (res.status === 429 || res.status >= 500) throw new ProviderError('unavailable', msg, res.status);
    throw new ProviderError('rejected', msg, res.status);
  }

  async createCheckout(i: CreateCheckoutInput): Promise<CheckoutSession> {
    const data = await this.call('POST', '/v1/checkout-sessions', this.s.checkoutToken, {
      name: i.name.slice(0, 150),
      reference: i.orderId,
      // When the space is shared with other projects, money must never fall into the space's own main account: use ours.
      ...((i.financialAccountId ?? this.s.mainAccountId) ? { financialAccountId: i.financialAccountId ?? this.s.mainAccountId } : {}),
      successUrl: i.successUrl.slice(0, 255),
      cancelUrl: i.cancelUrl.slice(0, 255),
      lineItems: [{ type: 'custom', name: i.name.slice(0, 100), price: { currency: i.currency, value: i.amountMinor }, quantity: 1 }],
      metadata: { orderId: i.orderId, paymentId: i.paymentId },
    }, i.paymentId);
    const r = data.result;
    if (!r || typeof r.id !== 'string' || typeof r.redirectUrl !== 'string') throw new ProviderError('rejected', 'Monime answered without a session id or redirect URL');
    return { sessionId: r.id, redirectUrl: r.redirectUrl, orderNumber: typeof r.orderNumber === 'string' ? r.orderNumber : null, expiresAt: r.expireTime ? new Date(r.expireTime) : null };
  }

  async getCheckout(sessionId: string): Promise<CheckoutState> {
    const data = await this.call('GET', `/v1/checkout-sessions/${encodeURIComponent(sessionId)}`, this.s.checkoutToken);
    const r = data.result;
    const status = r?.status;
    if (status !== 'pending' && status !== 'completed' && status !== 'cancelled' && status !== 'expired') throw new ProviderError('rejected', 'Monime answered with an unknown session status');
    const items: Json[] = Array.isArray(r?.lineItems?.data) ? r.lineItems.data : [];
    const total = items.reduce<number | null>((a, it) => {
      const v = int(it?.price?.value); const q = int(it?.quantity);
      return a === null || v === null || q === null ? null : a + v * q;
    }, items.length ? 0 : null);
    return { status, orderNumber: typeof r?.orderNumber === 'string' ? r.orderNumber : null, totalMinor: total };
  }

  async findPayment(orderNumber: string): Promise<ProviderPayment | null> {
    const token = this.s.paymentViewToken ?? this.s.checkoutToken;
    const data = await this.call('GET', `/v1/payments?orderNumber=${encodeURIComponent(orderNumber)}&limit=10`, token);
    const list: Json[] = Array.isArray(data.result) ? data.result : [];
    const done = list.find((p) => p?.status === 'completed') ?? list[0];
    if (!done) return null;
    const amount = int(done.amount?.value);
    if (amount === null || typeof done.id !== 'string') throw new ProviderError('rejected', 'Monime answered with a payment we cannot read');
    const fees = Array.isArray(done.fees) ? done.fees : [];
    const feesMinor = fees.reduce((a: number, f: Json) => a + (int(f?.amount?.value) ?? 0), 0);
    return { id: done.id, status: done.status, amountMinor: amount, currency: String(done.amount?.currency ?? ''), feesMinor };
  }

  private payoutState(r: Json): PayoutState {
    if (!r || typeof r.id !== 'string') throw new ProviderError('rejected', 'Monime answered without a payout id');
    const status = r.status;
    if (status !== 'pending' && status !== 'processing' && status !== 'completed' && status !== 'failed') throw new ProviderError('rejected', 'Monime answered with an unknown payout status');
    const fees = Array.isArray(r.fees) ? r.fees : null;
    return {
      payoutId: r.id, status,
      feesMinor: fees === null ? null : fees.reduce((a: number, f: Json) => a + (int(f?.amount?.value) ?? 0), 0),
      failureCode: typeof r.failureDetail?.code === 'string' ? r.failureDetail.code : null,
      failureMessage: typeof r.failureDetail?.message === 'string' ? r.failureDetail.message.slice(0, 200) : null,
    };
  }

  async createPayout(i: CreatePayoutInput): Promise<PayoutState> {
    const data = await this.call('POST', '/v1/payouts', this.s.payoutToken, {
      amount: { currency: i.currency, value: i.amountMinor },
      destination: { type: 'momo', providerId: i.providerId, phoneNumber: i.phoneNumber },
      ...((i.sourceAccountId ?? this.s.mainAccountId) ? { source: { financialAccountId: i.sourceAccountId ?? this.s.mainAccountId } } : {}),
      metadata: { payoutRequestId: i.payoutRequestId },
    }, i.payoutRequestId);
    return this.payoutState(data.result);
  }

  async getPayout(payoutId: string): Promise<PayoutState> {
    const data = await this.call('GET', `/v1/payouts/${encodeURIComponent(payoutId)}`, this.s.payoutToken);
    return this.payoutState(data.result);
  }

  /** Needs the optional MONIME_ACCOUNT_VIEW_TOKEN (Financial Account service, Viewer role). The response shape is from the object page of the docs. */
  async getBalance(accountIds?: string[]): Promise<number | null> {
    if (accountIds) { // only our own accounts (a shared space holds other projects' money too)
      let sum = 0;
      for (const id of accountIds) {
        const v = await this.getWalletBalance(id);
        if (v === null) return null;
        sum += v;
      }
      return sum;
    }
    if (!this.s.accountViewToken) return null;
    // every wallet counts, so read all the pages (50 at a time)
    let total = 0;
    let after: string | null = null;
    for (let page = 0; page < 200; page++) {
      const data: Json = await this.call('GET', `/v1/financial-accounts?limit=50&withBalance=true${after ? `&after=${encodeURIComponent(after)}` : ''}`, this.s.accountViewToken);
      const list: Json[] = Array.isArray(data.result) ? data.result : [];
      for (const a of list) {
        if (a?.currency !== 'SLE') continue;
        const v = int(a?.balance?.available?.value);
        if (v === null) return null;
        total += v;
      }
      after = typeof data.pagination?.next === 'string' && data.pagination.next ? data.pagination.next : null;
      if (!after) return total;
    }
    return null; // too many pages to trust the total
  }

  private walletTok(): string {
    if (!this.s.walletToken) throw new ProviderError('forbidden', 'MONIME_WALLET_TOKEN is not set');
    return this.s.walletToken;
  }

  /** One financial account (wallet) per store. `reference` is the store id and must be unique in the space; the idempotency key makes a repeat safe. */
  async createWallet(i: { storeId: string; name: string }): Promise<{ accountId: string }> {
    const data = await this.call('POST', '/v1/financial-accounts', this.walletTok(), {
      name: i.name.slice(0, 100) || 'AgriTrade store', currency: 'SLE', reference: i.storeId,
      description: 'AgriTrade vendor wallet', metadata: { storeId: i.storeId },
    }, `agritrade-wallet-${i.storeId}`);
    const id = data.result?.id;
    if (typeof id !== 'string' || !id.startsWith('fac-')) throw new ProviderError('rejected', 'Monime answered without a financial account id');
    return { accountId: id };
  }

  async getWalletBalance(accountId: string): Promise<number | null> {
    const token = this.s.walletToken ?? this.s.accountViewToken;
    if (!token) return null;
    const data = await this.call('GET', `/v1/financial-accounts/${encodeURIComponent(accountId)}?withBalance=true`, token);
    return int(data.result?.balance?.available?.value);
  }

  private transferState(r: Json): TransferState {
    if (!r || typeof r.id !== 'string') throw new ProviderError('rejected', 'Monime answered without a transfer id');
    const status = r.status;
    if (status !== 'pending' && status !== 'processing' && status !== 'completed' && status !== 'failed') throw new ProviderError('rejected', 'Monime answered with an unknown transfer status');
    const code = typeof r.failureDetail?.code === 'string' ? r.failureDetail.code : null;
    const message = typeof r.failureDetail?.message === 'string' ? r.failureDetail.message : null;
    return { transferId: r.id, status, failureMessage: status === 'failed' ? (message ?? code ?? 'The transfer failed.').slice(0, 200) : null };
  }

  async createTransfer(i: CreateTransferInput): Promise<TransferState> {
    const data = await this.call('POST', '/v1/internal-transfers', this.s.transferToken ?? this.walletTok(), {
      amount: { currency: 'SLE', value: i.amountMinor },
      sourceFinancialAccount: { id: i.fromAccountId }, destinationFinancialAccount: { id: i.toAccountId },
      description: i.description.slice(0, 150), metadata: { transferId: i.transferId },
    }, i.transferId);
    return this.transferState(data.result);
  }

  async getTransfer(transferId: string): Promise<TransferState> {
    const data = await this.call('GET', `/v1/internal-transfers/${encodeURIComponent(transferId)}`, this.s.transferToken ?? this.walletTok());
    return this.transferState(data.result);
  }
}
