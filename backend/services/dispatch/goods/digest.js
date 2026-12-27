'use strict';

/**
 * The digest an item's approval and payment are bound to (D2-INV-5; contract addendum 2C.5): the exact money, people,
 * window and version of the item that were shown. The server computes it; a client only sends back what it was shown.
 */

const crypto = require('crypto');

const isoOrNull = (value) => {
  if (value == null) return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
};

/** Canonical JSON: keys sorted, no spaces, so the same terms always give the same string. */
function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`).join(',')}}`;
  }
  return JSON.stringify(value === undefined ? null : value);
}

/**
 * @param {{ dispatchId: string, routeMode: string, version: number, payerId: string, payeeId: string,
 *           amountCents: number, depositCents?: number, startAt: string|null, endAt: string|null }} terms
 *   payerId: the person who comes for the item (pays for a sale or a rental; for a free or lent item nobody pays,
 *   and it still names who the approval is for). payeeId: the owner.
 * @returns {string} lower-case hex SHA-256
 */
function itemTermsDigest({ dispatchId, routeMode, version, payerId, payeeId, amountCents, depositCents = 0, startAt, endAt }) {
  const terms = {
    v: 1,
    dispatch_id: String(dispatchId),
    route_mode: String(routeMode),
    version: Number(version) || 1,
    payer_id: String(payerId),
    payee_id: String(payeeId),
    amount_cents: Number(amountCents) || 0,
    deposit_cents: Number(depositCents) || 0,
    start_at: isoOrNull(startAt),
    end_at: isoOrNull(endAt),
    currency: 'USD',
  };
  return crypto.createHash('sha256').update(canonical(terms)).digest('hex');
}

/** Constant-time comparison of two digests; false for anything that is not a 64-character hex string. */
function sameDigest(a, b) {
  const hex = /^[0-9a-f]{64}$/;
  if (typeof a !== 'string' || typeof b !== 'string' || !hex.test(a) || !hex.test(b)) return false;
  return crypto.timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));
}

module.exports = { itemTermsDigest, sameDigest, canonical };
