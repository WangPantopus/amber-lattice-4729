// Money on the web (Wave A): every amount comes from the server in cents. The only arithmetic here is reading a
// typed dollar amount into whole cents (as text, never through a float) and writing cents as dollars.

/** "$1,234.50" for 123450. */
export function formatCents(cents: number | null | undefined): string {
  const n = Number(cents || 0);
  const sign = n < 0 ? '−' : '';
  const abs = Math.abs(Math.trunc(n));
  const dollars = Math.floor(abs / 100).toLocaleString('en-US');
  return `${sign}$${dollars}.${String(abs % 100).padStart(2, '0')}`;
}

/**
 * Whole cents from what a person typed ("12", "12.5", "$1,234.56"), or null when it isn't an amount of money (more
 * than two decimals, a minus, letters). Read as text so 0.1 + 0.2 never happens.
 */
export function parseDollars(input: string): number | null {
  let text = String(input || '').trim().replace(/^\$/, '');
  // ".50" is fifty cents.
  if (text.startsWith('.')) text = `0${text}`;
  // A comma is a thousands separator only in whole groups of three ("1,234.50"); one or two digits after a single
  // comma are cents typed on a comma-decimal keypad ("12,50" is $12.50, never $1,250.00); anything else is refused.
  if (/^\d{1,3}(,\d{3})+(\.\d{1,2})?$/.test(text)) text = text.replace(/,/g, '');
  else if (/^\d+,\d{1,2}$/.test(text)) text = text.replace(',', '.');
  if (!/^\d{1,9}(\.\d{0,2})?$/.test(text)) return null;
  const [whole, fraction = ''] = text.split('.');
  return Number(whole) * 100 + Number((fraction + '00').slice(0, 2));
}

/**
 * What was refunded of an invoice: 'refunded' is all of it (the server then keeps it void, with when it was paid),
 * 'partly_refunded' some of it (it is still paid), null nothing. One called off before it was paid is void and no more.
 */
export function refundState(invoice: { status?: unknown; paid_at?: unknown; refunded_cents?: unknown; total_cents?: unknown }): 'refunded' | 'partly_refunded' | null {
  const back = Number(invoice.refunded_cents) || 0;
  if (invoice.status === 'void') return invoice.paid_at || back > 0 ? 'refunded' : null;
  if (invoice.status !== 'paid' || back <= 0) return null;
  return back >= (Number(invoice.total_cents) || 0) ? 'refunded' : 'partly_refunded';
}

/** Some of it is back with them, and not all. */
export const isPartly = (refundedCents: number | null | undefined, totalCents: number): boolean => (refundedCents ?? 0) > 0 && (refundedCents ?? 0) < totalCents;
/** "$1.75 of $6.25": beside "refunded" the whole amount never stands alone. */
export const refundedOf = (refundedCents: number, totalCents: number): string => `${formatCents(refundedCents)} of ${formatCents(totalCents)}`;

/** A fresh id for one request that must not happen twice (an invoice, a refund, a counter payment). */
export function requestId(): string {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID()
    : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
      const r = (Math.random() * 16) | 0;
      return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
    });
}

/** The server's error message and code from a failed API call. */
export function apiError(error: unknown): { message: string; code?: string; quote?: unknown; status?: number } {
  const e = error as { data?: { error?: string; message?: string; code?: string; quote?: unknown }; message?: string; code?: string;
    statusCode?: number; status?: number };
  const status = typeof e?.statusCode === 'number' ? e.statusCode : typeof e?.status === 'number' ? e.status : undefined;
  // The booking, plan and public routes answer { error: 'A_CODE', message: 'A sentence.' }; the others { error: 'A sentence.', code }.
  const codeInError = Boolean(e?.data?.message) && /^[A-Za-z][A-Za-z0-9_]*$/.test(e?.data?.error || '');
  return {
    // Signed out meanwhile: the server's words for that are for programmers.
    message: status === 401 ? "You're signed out. Sign in again to go on."
      : (codeInError ? e?.data?.message : e?.data?.error) || e?.data?.message || e?.message || 'Something went wrong. Please try again.',
    code: e?.data?.code || (codeInError ? e?.data?.error : undefined) || e?.code,
    quote: e?.data?.quote,
    status,
  };
}
