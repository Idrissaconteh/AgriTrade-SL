// server/lib/fees.ts
// The fee rules, as pure functions on integer minor units. No floats, no I/O.
// Design: agritrade-context/context/content/commerce/internal-ledger.md ("Journals").

export type FeeBearer = 'vendor' | 'platform';

/** What the vendor sold for: the total the buyer paid, plus any discount the platform funded. */
export function vendorGrossMinor(subtotalMinor: number, discountMinor: number, fundedBy: string | null): number {
  return fundedBy === 'platform' ? subtotalMinor : subtotalMinor - discountMinor;
}

/** Our share of one vendor sale, rounded DOWN (100 bps = 1%). */
export function platformFeeMinor(vendorGross: number, bps: number): number {
  if (!Number.isInteger(vendorGross) || vendorGross < 0) throw new Error('vendorGross must be a whole number of minor units');
  if (!Number.isInteger(bps) || bps < 0 || bps > 10_000) throw new Error('bps must be a whole number from 0 to 10000');
  return Math.floor((vendorGross * bps) / 10_000);
}

export interface SaleSplit {
  vendorGross: number;        // what the vendor sold for
  platformFee: number;        // our share
  monimeFeeVendor: number;    // Monime fee taken from the vendor
  monimeFeePlatform: number;  // Monime fee the platform absorbs
  vendorNet: number;          // what the vendor earns
  platformDiscount: number;   // discount the platform funded (cost to us)
  cashReceived: number;       // lands in the Monime space: what the buyer paid minus Monime's fee
}

/**
 * Split one paid order. `paid` is what the buyer paid (the order total), `vendorGross` what the vendor sold for,
 * `platformFee` the fee fixed at checkout (so a later change of the percentage never touches an order already placed).
 * The vendor never ends below zero: if Monime's fee is bigger than their share, the platform covers the rest.
 */
export function splitSale(i: { paid: number; vendorGross: number; platformFee: number; monimeFee: number; borneBy: FeeBearer }): SaleSplit {
  if (i.monimeFee < 0 || !Number.isInteger(i.monimeFee)) throw new Error('monimeFee must be a whole number, 0 or more');
  if (i.platformFee < 0 || i.platformFee > i.vendorGross) throw new Error('platformFee must be between 0 and the vendor gross');
  const platformFee = i.platformFee;
  const room = i.vendorGross - platformFee; // what is left for the vendor before Monime's fee
  const monimeFeeVendor = i.borneBy === 'vendor' ? Math.min(i.monimeFee, room) : 0;
  return {
    vendorGross: i.vendorGross,
    platformFee,
    monimeFeeVendor,
    monimeFeePlatform: i.monimeFee - monimeFeeVendor,
    vendorNet: room - monimeFeeVendor,
    platformDiscount: i.vendorGross - i.paid,
    cashReceived: i.paid - i.monimeFee,
  };
}

/** Share of a refund that comes back from the vendor and from our fee. The rest is the Monime fee the platform carries. */
export function refundShares(i: { refund: number; paid: number; vendorNet: number; platformFee: number }) {
  if (i.paid <= 0) throw new Error('paid must be above zero');
  const vendor = Math.floor((i.vendorNet * i.refund) / i.paid);
  const fee = Math.floor((i.platformFee * i.refund) / i.paid);
  return { vendor, fee, loss: i.refund - vendor - fee };
}
