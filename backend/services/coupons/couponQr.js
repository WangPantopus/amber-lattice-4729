'use strict';

/**
 * The in-store coupon's QR and its typed fallback code (Wave E, spec section 4B), and the read session's nonce.
 *
 *   QR      ptp:cpn:v1:<redemption id>:<expiry, unix seconds>:<first 16 hex of HMAC-SHA256>
 *           Signed with COUPON_QR_HMAC_SECRET and good for five minutes: the resident's screen asks for a new one
 *           while it stays open, so a screenshot is worth nothing a few minutes later. A burned coupon is refused
 *           whatever the QR says.
 *   Code    8 characters the cashier can type ("BO-7K9M-2P4X": the campaign's own prefix or the business's initials,
 *           then the code). Made from
 *           the redemption id with the same secret, so it can be shown again; the database keeps only its hash,
 *           bound to the business (OfferRedemption.code_hash).
 *   Nonce   <random>.<signature>, bound to its read session, delivery and reader. The database keeps its hash.
 *
 * The key is COUPON_QR_HMAC_SECRET; until it is set, one made from the service key (as the booking manage links do),
 * so a local or staging server works without it and production gets its own key when the founder sets one.
 */

const crypto = require('crypto');

const QR_PREFIX = 'ptp:cpn:v1';
const QR_TTL_SECONDS = 5 * 60;
// No 0/O, 1/I/L: read aloud and typed at a counter.
const CODE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function key() {
  const own = String(process.env.COUPON_QR_HMAC_SECRET || '').trim();
  const base = own || process.env.SUPABASE_SERVICE_ROLE_KEY || '';
  if (!base) throw Object.assign(new Error('Coupon codes are not available right now.'), { statusCode: 503, code: 'COUPON_QR_UNAVAILABLE' });
  return crypto.createHmac('sha256', base).update('pantopus:coupon-qr:v1').digest();
}

const sign = (message) => crypto.createHmac('sha256', key()).update(message).digest();
const sha256 = (value) => crypto.createHash('sha256').update(String(value)).digest('hex');

function sameText(a, b) {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

/** The QR for a redemption, good until `expires_at`. */
function qrPayload(redemptionId, now = Date.now()) {
  const id = String(redemptionId).toLowerCase();
  const exp = Math.floor(now / 1000) + QR_TTL_SECONDS;
  const sig = sign(`qr:${id}:${exp}`).toString('hex').slice(0, 16);
  return { qr_payload: `${QR_PREFIX}:${id}:${exp}:${sig}`, expires_at: new Date(exp * 1000).toISOString(), refresh_after_seconds: QR_TTL_SECONDS - 60 };
}

/**
 * Reads a scanned QR. Answers { ok: true, redemptionId } or { ok: false, reason: 'malformed'|'forged'|'expired' }.
 * The signature is checked before the expiry, so a made-up code is never told it is merely late.
 */
function readQrPayload(payload, now = Date.now()) {
  const parts = String(payload || '').trim().split(':');
  if (parts.length !== 6 || parts.slice(0, 3).join(':') !== QR_PREFIX) return { ok: false, reason: 'malformed' };
  const [, , , id, expText, sig] = parts;
  if (!UUID.test(id) || !/^\d{9,11}$/.test(expText) || !/^[0-9a-f]{16}$/i.test(sig)) return { ok: false, reason: 'malformed' };
  const expected = sign(`qr:${id.toLowerCase()}:${expText}`).toString('hex').slice(0, 16);
  if (!sameText(expected, sig.toLowerCase())) return { ok: false, reason: 'forged' };
  if (Number(expText) * 1000 <= now) return { ok: false, reason: 'expired' };
  return { ok: true, redemptionId: id.toLowerCase() };
}

/** The 8 characters behind a redemption's typed code. */
function manualCodeBody(redemptionId) {
  const bytes = sign(`manual:${String(redemptionId).toLowerCase()}`);
  let out = '';
  for (let i = 0; i < 8; i++) out += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
  return out;
}

function initials(name) {
  const words = String(name || '').normalize('NFKD').replace(/[^A-Za-z0-9 ]/g, ' ').trim().split(/\s+/).filter(Boolean);
  const letters = (words.length >= 2 ? words[0][0] + words[1][0] : (words[0] || 'PT').slice(0, 2)).toUpperCase();
  return letters.padEnd(2, 'X');
}

/** "BO-7K9M-2P4X", as the resident's screen shows it. `prefix`: the 2 to 8 characters the business chose, if any. */
function manualCode(redemptionId, businessName, prefix = null) {
  const body = manualCodeBody(redemptionId);
  return `${/^[A-Z0-9]{2,8}$/.test(prefix || '') ? prefix : initials(businessName)}-${body.slice(0, 4)}-${body.slice(4)}`;
}

/**
 * What a cashier typed, down to its last 8 characters: spaces, dashes and case don't matter, and the prefix may be left
 * off. Null when it can't be a code.
 */
function normalizeManualCode(input) {
  const raw = String(input || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const body = raw.slice(-8);
  if (raw.length > 16 || raw.length === 9 || body.length !== 8 || [...body].some((ch) => !CODE_ALPHABET.includes(ch))) return null;
  return body;
}

/** What the database keeps of a typed code: bound to the business, so one business's code opens nothing at another. */
function manualCodeHash(businessUserId, body) {
  return sha256(`pantopus:coupon-code:v1:${String(businessUserId).toLowerCase()}:${body}`);
}

// ── The read session's nonce ─────────────────────────────────

function newSessionNonce({ sessionId, deliveryId, userId }) {
  const random = crypto.randomBytes(18).toString('base64url');
  const sig = sign(`read:${sessionId}:${deliveryId}:${userId}:${random}`).toString('base64url').slice(0, 22);
  return `${random}.${sig}`;
}

/** True when the nonce was made here for this session, delivery and reader. */
function sessionNonceValid(nonce, { sessionId, deliveryId, userId }) {
  const [random, sig, ...rest] = String(nonce || '').split('.');
  if (!random || !sig || rest.length) return false;
  const expected = sign(`read:${sessionId}:${deliveryId}:${userId}:${random}`).toString('base64url').slice(0, 22);
  return sameText(expected, sig);
}

module.exports = {
  QR_TTL_SECONDS, qrPayload, readQrPayload, manualCode, manualCodeBody, normalizeManualCode, manualCodeHash,
  newSessionNonce, sessionNonceValid, sha256,
};
