// server/payments/mock.ts
// A fake payment company that lives in memory. Used in development and in every test (no network).
// The test controls (complete..., fail..., set...) play the part of the buyer and of Monime.
import { randomUUID } from 'node:crypto';
import {
  ProviderError, type CheckoutSession, type CheckoutState, type CreateCheckoutInput, type CreatePayoutInput,
  type CreateTransferInput, type PaymentProvider, type PayoutState, type ProviderPayment, type TransferState,
} from './provider';

interface MockSession { id: string; orderNumber: string; amountMinor: number; status: CheckoutState['status']; payment: ProviderPayment | null; input: CreateCheckoutInput }
interface MockTransfer { id: string; input: CreateTransferInput; state: TransferState }
interface MockPayout { id: string; input: CreatePayoutInput; state: PayoutState }

export class MockProvider implements PaymentProvider {
  readonly name = 'mock' as const;
  sessions = new Map<string, MockSession>();
  private byKey = new Map<string, string>();
  payouts = new Map<string, MockPayout>();
  private payoutByKey = new Map<string, string>();
  private n = 0;
  balance: number | null = null;
  walletsEnabled = true;
  readonly mainAccountId = 'fac-mock-main';
  wallets = new Map<string, string>();            // storeId -> wallet id
  walletBalances = new Map<string, number>();
  transfers = new Map<string, MockTransfer>();
  private transferByKey = new Map<string, string>();
  failNextWalletCreate = false;
  failNextTransferCreate: 'unavailable' | 'rejected' | null = null;
  paymentsReadable = true;
  failNextPayoutCreate: 'unavailable' | 'rejected' | null = null;
  failNextCheckoutCreate: 'unavailable' | null = null;
  calls = { createCheckout: 0, getCheckout: 0, createPayout: 0, getPayout: 0, createWallet: 0, createTransfer: 0 };

  reset() {
    this.sessions.clear(); this.byKey.clear(); this.payouts.clear(); this.payoutByKey.clear();
    this.n = 0; this.balance = null; this.paymentsReadable = true; this.failNextPayoutCreate = null; this.failNextCheckoutCreate = null;
    this.walletsEnabled = true; this.wallets.clear(); this.walletBalances.clear(); this.transfers.clear(); this.transferByKey.clear();
    this.failNextWalletCreate = false; this.failNextTransferCreate = null;
    this.calls = { createCheckout: 0, getCheckout: 0, createPayout: 0, getPayout: 0, createWallet: 0, createTransfer: 0 };
  }

  async createCheckout(i: CreateCheckoutInput): Promise<CheckoutSession> {
    this.calls.createCheckout++;
    if (this.failNextCheckoutCreate) { this.failNextCheckoutCreate = null; throw new ProviderError('unavailable', 'mock: provider is down'); }
    const existing = this.byKey.get(i.paymentId); // same idempotency key, same session
    const s = existing ? this.sessions.get(existing)! : (() => {
      const id = `mock-cs-${++this.n}-${randomUUID().slice(0, 8)}`;
      const created: MockSession = { id, orderNumber: `MOCK-${this.n}`, amountMinor: i.amountMinor, status: 'pending', payment: null, input: i };
      this.sessions.set(id, created); this.byKey.set(i.paymentId, id);
      return created;
    })();
    return { sessionId: s.id, redirectUrl: `https://pay.mock.invalid/${s.id}`, orderNumber: s.orderNumber, expiresAt: null };
  }

  async getCheckout(sessionId: string): Promise<CheckoutState> {
    this.calls.getCheckout++;
    const s = this.sessions.get(sessionId);
    if (!s) throw new ProviderError('rejected', 'mock: unknown session', 404);
    return { status: s.status, orderNumber: s.orderNumber, totalMinor: s.amountMinor };
  }

  async findPayment(orderNumber: string): Promise<ProviderPayment | null> {
    if (!this.paymentsReadable) throw new ProviderError('forbidden', 'mock: token cannot read payments', 403);
    for (const s of this.sessions.values()) if (s.orderNumber === orderNumber) return s.payment;
    return null;
  }

  async createPayout(i: CreatePayoutInput): Promise<PayoutState> {
    this.calls.createPayout++;
    if (this.failNextPayoutCreate) {
      const kind = this.failNextPayoutCreate; this.failNextPayoutCreate = null;
      throw new ProviderError(kind, `mock: payout ${kind}`, kind === 'rejected' ? 400 : 503);
    }
    const existing = this.payoutByKey.get(i.payoutRequestId); // same idempotency key, same payout (never paid twice)
    if (existing) return this.payouts.get(existing)!.state;
    const id = `mock-po-${++this.n}-${randomUUID().slice(0, 8)}`;
    const state: PayoutState = { payoutId: id, status: 'pending', feesMinor: null, failureCode: null, failureMessage: null };
    this.payouts.set(id, { id, input: i, state }); this.payoutByKey.set(i.payoutRequestId, id);
    return state;
  }

  async getPayout(payoutId: string): Promise<PayoutState> {
    this.calls.getPayout++;
    const p = this.payouts.get(payoutId);
    if (!p) throw new ProviderError('rejected', 'mock: unknown payout', 404);
    return p.state;
  }

  async getBalance(): Promise<number | null> { return this.balance; }

  async createWallet(i: { storeId: string; name: string }): Promise<{ accountId: string }> {
    this.calls.createWallet++;
    if (this.failNextWalletCreate) { this.failNextWalletCreate = false; throw new ProviderError('unavailable', 'mock: provider is down'); }
    const existing = this.wallets.get(i.storeId);
    if (existing) return { accountId: existing };
    const accountId = `fac-mock-${++this.n}-${randomUUID().slice(0, 8)}`;
    this.wallets.set(i.storeId, accountId); this.walletBalances.set(accountId, 0);
    return { accountId };
  }

  async getWalletBalance(accountId: string): Promise<number | null> { return this.walletBalances.get(accountId) ?? null; }

  async createTransfer(i: CreateTransferInput): Promise<TransferState> {
    this.calls.createTransfer++;
    if (this.failNextTransferCreate) {
      const kind = this.failNextTransferCreate; this.failNextTransferCreate = null;
      throw new ProviderError(kind, `mock: transfer ${kind}`, kind === 'rejected' ? 400 : 503);
    }
    const existing = this.transferByKey.get(i.transferId); // same idempotency key, same transfer (never moved twice)
    if (existing) return this.transfers.get(existing)!.state;
    const id = `mock-tr-${++this.n}-${randomUUID().slice(0, 8)}`;
    const state: TransferState = { transferId: id, status: 'pending', failureMessage: null };
    this.transfers.set(id, { id, input: i, state }); this.transferByKey.set(i.transferId, id);
    return state;
  }

  async getTransfer(transferId: string): Promise<TransferState> {
    const t = this.transfers.get(transferId);
    if (!t) throw new ProviderError('rejected', 'mock: unknown transfer', 404);
    return t.state;
  }

  /* ---- test controls: the buyer paying, and Monime finishing things ---- */
  completeCheckout(sessionId: string, o: { feeMinor?: number; amountMinor?: number } = {}) {
    const s = this.sessions.get(sessionId)!;
    s.status = 'completed';
    s.payment = { id: `mock-pay-${s.orderNumber}`, status: 'completed', amountMinor: o.amountMinor ?? s.amountMinor, currency: 'SLE', feesMinor: o.feeMinor ?? 0 };
  }
  setTransferStatus(transferId: string, status: TransferState['status'], failureMessage: string | null = null) {
    const t = this.transfers.get(transferId)!;
    t.state = { ...t.state, status, failureMessage: status === 'failed' ? (failureMessage ?? 'mock failure') : null };
    if (status === 'completed') {
      const { fromAccountId, toAccountId, amountMinor } = t.input;
      this.walletBalances.set(fromAccountId, (this.walletBalances.get(fromAccountId) ?? 0) - amountMinor);
      this.walletBalances.set(toAccountId, (this.walletBalances.get(toAccountId) ?? 0) + amountMinor);
    }
  }
  setCheckoutStatus(sessionId: string, status: CheckoutState['status']) { this.sessions.get(sessionId)!.status = status; }
  sessionFor(orderId: string) { return [...this.sessions.values()].find((s) => s.input.orderId === orderId); }
  setPayoutStatus(payoutId: string, status: PayoutState['status'], o: { feeMinor?: number | null; failureCode?: string } = {}) {
    const p = this.payouts.get(payoutId)!;
    p.state = {
      ...p.state, status, feesMinor: o.feeMinor === undefined ? (status === 'completed' ? 0 : null) : o.feeMinor,
      failureCode: status === 'failed' ? (o.failureCode ?? 'unknown') : null, failureMessage: status === 'failed' ? 'mock failure' : null,
    };
  }
}

export const mockProvider = new MockProvider();
