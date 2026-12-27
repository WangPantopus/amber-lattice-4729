import { formatPrice } from '@pantopus/ui-utils';

/** How a task was posted, as the server says it on every task (docs/product/gigs-set-prices). */
export type PriceStyle = 'set_price' | 'need_now' | 'quotes' | 'open_bids';

export const money = (value: unknown): string => formatPrice(Number(value) || 0);

/** "Thu 9:40 PM", in the reader's own time. */
export const pickBy = (iso: string): string =>
  new Date(iso).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' });

export const errorText = (error: unknown, fallback: string): string =>
  (error instanceof Error && error.message) || fallback;

export const isPayoutError = (error: unknown): boolean =>
  (error as { data?: { code?: string } })?.data?.code === 'payout_onboarding_required'
  || (error as { data?: { code?: string } })?.data?.code === 'payout_required';
