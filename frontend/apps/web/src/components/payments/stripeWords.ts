import type { StripeError } from '@stripe/stripe-js';

/**
 * What a person reads when Stripe's own library answers with an error, the same in all three apps. Stripe's words are written for people only where a card was refused or a field is
 * wrong; all others are for developers ("Invalid API Key provided").
 *
 *  - 'pay'   a payment or a hold is being confirmed
 *  - 'card'  only a card is being saved
 *  - 'bank'  only a bank account is being linked
 */
export type StripeStep = 'pay' | 'card' | 'bank';
/** `known`: Stripe or the bank said how it ended, and `text` may be shown. Otherwise nobody knows yet: for a payment, ask our server first, and show `text` only if that doesn't say either. */
export interface StripeWords { text: string; known: boolean }

export const NOT_SEEN = "We couldn't see how this ended. Reload this page before you try again.";
const NOT_LINKED = "Your bank account wasn't linked. Nothing changed, and your card still stands.";
const NO: Record<StripeStep, string> = {
  // Also true where the person closed the bank's page: Stripe answers the same then.
  pay: "This wasn't approved with your bank. Try again or use another card.",
  card: "Your card couldn't be saved. Try again or use another card.",
  bank: NOT_LINKED,
};
/** Stripe itself turned the request away, so nothing can have been taken. */
const TURNED_AWAY = ['authentication_error', 'rate_limit_error', 'invalid_request_error'];

/** `error`: what Stripe's library answered with, or whatever was thrown instead. */
export function stripeWords(error: unknown, step: StripeStep): StripeWords {
  const { type, code, message } = (typeof error === 'object' && error !== null ? error : {}) as Partial<StripeError>;
  // Only what kind of error it was. Its words can name a key or a card.
  console.warn('Stripe answered with an error', { step, type: type ?? 'none', code: code ?? 'none' });
  if (type === 'card_error' || type === 'validation_error') return { text: message || NO[step], known: true };
  // No approval at the bank, which Stripe also gives as an invalid request.
  if (code?.endsWith('_authentication_failure')) return { text: NO[step], known: true };
  // It got further than this page knew: that nothing was taken can't be said.
  if (code?.endsWith('_unexpected_state')) return { text: step === 'bank' ? NOT_LINKED : NOT_SEEN, known: true };
  if (type && TURNED_AWAY.includes(type)) return { text: step === 'bank' ? "Your bank account couldn't be checked just now." : "Your card couldn't be checked just now. Nothing was taken. Please try again.", known: true };
  return { text: step === 'pay' ? NOT_SEEN : step === 'card' ? "We couldn't save your card just now. Please try again." : NOT_LINKED, known: false };
}
