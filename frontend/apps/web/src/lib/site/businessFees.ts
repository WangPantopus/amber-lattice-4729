// What Pantopus charges a business, as the server says it (GET /api/public/business-fees, made from the same rates that
// price the payments). No public page types a fee number: each shows these sentences, so a page can never promise one
// thing while a payment charges another. Unread, a page says how the fee works and gives no number.

import { cache } from 'react';
import { fetchBizJson } from './business';

export interface BusinessFeeRate {
  standard_pct: number;
  founding_pct: number;
  card_fee_by: 'business' | 'pantopus' | string;
}

export interface BusinessFees {
  card_fee: { pct?: number; fixed_cents?: number; text: string };
  sales: {
    key: string;
    label: string;
    own_customer?: BusinessFeeRate;
    pantopus_customer?: BusinessFeeRate | null;
    own_text: string;
    pantopus_text: string;
  }[];
  payout: { hours_after?: number; text: string };
  founding?: { places: number; months: number; own_customer_pct: number; pantopus_customer_pct: number };
  summary: {
    own_customers: string;
    founding: string;
    pantopus_customers: string;
    tips: string;
    free_bookings: string;
    /** Orders paid at pickup (a server from before December 19, 2026 doesn't say). */
    pickup_paid_there?: string;
    customers: string;
  };
  /** What a person pays on work and on a thing they sold (a server from before December 27, 2026 doesn't say). */
  people?: { tasks: { text: string }; items: { text: string } };
  /** Whether anybody can buy a business's gift card now. */
  gift_cards?: boolean;
}

export const fetchBusinessFees = cache(async (): Promise<BusinessFees | null> => {
  const { data } = await fetchBizJson<BusinessFees>('/api/public/business-fees', 3600);
  return data?.summary?.own_customers && data.card_fee?.text && data.payout?.text && Array.isArray(data.sales) ? data : null;
});

/** Said when the fees can't be read: true whatever they are. */
export const FEES_UNREAD = 'Pantopus keeps a fee only when a customer pays you by card, and shows it to you before you send a bill. Your customers pay the amount on the bill.';

/** The whole answer to "what does a business pay?", in the server's sentences. */
export function feeAnswer(fees: BusinessFees | null): string {
  if (!fees) return FEES_UNREAD;
  const { own_customers: own, founding, pantopus_customers: brought, tips, free_bookings: free, pickup_paid_there: there, customers } = fees.summary;
  return [own, founding, brought, tips, free, there, customers, fees.payout.text].filter(Boolean).join(' ');
}

/** One kind of sale's line ("Invoices, from your own customers: …"), or nothing when the server doesn't list it. */
export function saleLine(fees: BusinessFees, key: string): string[] {
  const sale = fees.sales.find((one) => one.key === key);
  return sale ? [`${sale.label}, from your own customers: ${sale.own_text}.`] : [];
}

/** The fees as a list: each kind of sale, then what is the same for all of them. */
export function feeLines(fees: BusinessFees | null): string[] {
  if (!fees) return [FEES_UNREAD];
  return [
    ...fees.sales.map((sale) => `${sale.label}, from your own customers: ${sale.own_text}.`),
    fees.summary.pantopus_customers,
    fees.summary.tips,
    fees.summary.free_bookings,
    ...(fees.summary.pickup_paid_there ? [fees.summary.pickup_paid_there] : []),
    fees.summary.customers,
    fees.payout.text,
  ];
}

export interface SellerRateEstimate {
  platformPct: number;
  cardFeeBy: string;
  platformCents: number;
  cardCents: number;
  totalFeeCents: number;
  netCents: number;
}

export interface SellerProceedsEstimate {
  buyerTotalCents: number;
  ownStandard: SellerRateEstimate;
  ownFounding: SellerRateEstimate;
  pantopusStandard: SellerRateEstimate | null;
  pantopusFounding: SellerRateEstimate | null;
  ownText: string;
  pantopusText: string;
  cardFeeText: string;
  payoutText: string;
  customersText: string;
  pickupAtCounterText?: string;
}

function calcRate(
  amountCents: number,
  platformPct: number,
  cardFeeBy: string,
  cardPct: number,
  cardFixedCents: number,
): SellerRateEstimate {
  const platformCents = Math.round(amountCents * (platformPct / 100));
  const cardCents = cardFeeBy === 'business' ? Math.round(amountCents * (cardPct / 100)) + cardFixedCents : 0;
  const totalFeeCents = platformCents + cardCents;
  return {
    platformPct,
    cardFeeBy,
    platformCents,
    cardCents,
    totalFeeCents,
    netCents: Math.max(0, amountCents - totalFeeCents),
  };
}

/**
 * Compute buyer total and estimated seller proceeds strictly from the server-owned `/api/public/business-fees` payload.
 * Returns null if the server fees could not be read or lack numeric rate fields — never invents a rate.
 */
export function estimateSellerProceeds(
  fees: BusinessFees | null,
  saleKey: string,
  amountCents: number,
): SellerProceedsEstimate | null {
  if (!fees || amountCents <= 0) return null;
  const sale = fees.sales.find((one) => one.key === saleKey);
  const cardPct = fees.card_fee?.pct;
  const cardFixed = fees.card_fee?.fixed_cents;
  if (!sale?.own_customer || typeof cardPct !== 'number' || typeof cardFixed !== 'number') return null;

  const own = sale.own_customer;
  const brought = sale.pantopus_customer ?? null;
  return {
    buyerTotalCents: amountCents,
    ownStandard: calcRate(amountCents, own.standard_pct, own.card_fee_by, cardPct, cardFixed),
    ownFounding: calcRate(amountCents, own.founding_pct, own.card_fee_by, cardPct, cardFixed),
    pantopusStandard: brought ? calcRate(amountCents, brought.standard_pct, brought.card_fee_by, cardPct, cardFixed) : null,
    pantopusFounding: brought ? calcRate(amountCents, brought.founding_pct, brought.card_fee_by, cardPct, cardFixed) : null,
    ownText: sale.own_text,
    pantopusText: sale.pantopus_text,
    cardFeeText: fees.card_fee.text,
    payoutText: fees.payout.text,
    customersText: fees.summary.customers,
    pickupAtCounterText: fees.summary.pickup_paid_there,
  };
}

export function formatUsdCents(cents: number): string {
  return `$${(cents / 100).toFixed(2)}`;
}
