// What Pantopus charges a business, as the server says it (GET /api/public/business-fees, made from the same rates that
// price the payments). No public page types a fee number: each shows these sentences, so a page can never promise one
// thing while a payment charges another. Unread, a page says how the fee works and gives no number.

import { cache } from 'react';
import { fetchBizJson } from './business';

export interface BusinessFees {
  card_fee: { text: string };
  sales: { key: string; label: string; own_text: string; pantopus_text: string }[];
  payout: { text: string };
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
