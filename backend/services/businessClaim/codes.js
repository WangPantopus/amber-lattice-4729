'use strict';

// The claim codes (contract §5.3): 6 digits, 10 minutes, 5 tries, 3 sends a day per business. A code is kept only as
// an HMAC in BusinessVerificationEvidence.metadata, keyed by the server's secret and the evidence id, and is never
// logged. Twilio Verify keeps its own codes for the phone proof; the same tries and sends rules wrap it.

const crypto = require('crypto');

const CODE_TTL_MS = 10 * 60 * 1000;
const MAX_TRIES = 5;
const SENDS_PER_DAY = 3;
const RESEND_AFTER_S = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

function secret() {
  return process.env.BUSINESS_CLAIM_CODE_SECRET || process.env.SUPABASE_SERVICE_ROLE_KEY || '';
}

/** Can this server keep codes (it has a secret to key them with)? */
function canHashCodes() {
  return secret() !== '';
}

function newCode() {
  return String(crypto.randomInt(0, 1000000)).padStart(6, '0');
}

function codeHash(evidenceId, code) {
  return crypto.createHmac('sha256', secret()).update(`pantopus:business-claim-code:v1:${evidenceId}:${code}`)
    .digest('base64url');
}

function codeMatches(evidenceId, code, hash) {
  if (!hash || !/^\d{6}$/.test(String(code || ''))) return false;
  const a = Buffer.from(codeHash(evidenceId, String(code)));
  const b = Buffer.from(String(hash));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/** A token for a DNS TXT record or a meta tag: long enough that nobody guesses it. */
function newToken() {
  return crypto.randomBytes(18).toString('base64url');
}

module.exports = {
  CODE_TTL_MS, MAX_TRIES, SENDS_PER_DAY, RESEND_AFTER_S, DAY_MS,
  canHashCodes, newCode, codeHash, codeMatches, newToken,
};
