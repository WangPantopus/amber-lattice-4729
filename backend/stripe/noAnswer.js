'use strict';

const OPEN = ['idempotency_key_in_use', 'lock_timeout', 'rate_limit'];
/**
 * Stripe's error says nothing about what became of the request: no reply or none we can read, Stripe is busy or broken, or the first request under this key is
 * still being worked on, which may succeed yet. Some of these have the type of a refusal ('StripeInvalidRequestError'), so whoever takes an
 * error for "nothing was made" asks here as well. An error of our own, a 409 too, is never one of these.
 */
function isNoAnswer(error) {
  if (!String(error?.type || '').startsWith('Stripe')) return false;
  return ['StripeConnectionError', 'StripeAPIError'].includes(error.type) || error.rawType === 'idempotency_error' || OPEN.includes(error.code)
    || [409, 429].includes(error.statusCode) || error.statusCode >= 500;
}

module.exports = { isNoAnswer };
