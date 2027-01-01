/**
 * Redaction for log metadata.
 *
 * PRV-09: verification codes and street addresses were reaching combined.log,
 * a 50MB on-disk file with no redaction. A verification code is a bearer
 * credential for an address, and an address is the most safety-sensitive field
 * the product holds.
 *
 * Sign-up, sign-in and verification lines also logged people's email
 * addresses, phone numbers and dates of birth in full. Those keys are redacted
 * too, and any email address inside a string (a Supabase error message, a
 * stack) is replaced wherever it appears.
 *
 * Kept separate from utils/logger so it can be tested directly — the logger
 * itself is replaced by a stub in the test environment.
 */

/** Keys whose values must never reach a log line. Matched case-insensitively, at any depth. */
const REDACTED_KEYS = new Set([
  'code',
  'codehash',
  'code_hash',
  'verificationcode',
  'verification_code',
  'postcardcode',
  'postcard_code',
  'lettercode',
  'letter_code',
  'address',
  'addressline1',
  'address_line1',
  'addressline2',
  'address_line2',
  'street',
  'line1',
  'line2',
  'token',
  'password',
  'secret',
  'apikey',
  'api_key',
  'authorization',
  'email',
  'phone',
  'phonenumber',
  'phone_number',
  'dateofbirth',
  'date_of_birth',
  'dob',
  'birthdate',
  'birth_date',
]);

/** Longer names for an email or phone held as text: guestEmail, expected_email, toEmail, contactPhone. */
const CONTACT_KEY = /(?:email|phone|phone_?number)$/i;

/**
 * An email address anywhere in a string. Lengths are bounded (64-character
 * local part, 63-character labels) so a long run of text can't make it slow.
 */
const EMAIL = /[A-Za-z0-9._%+-]{1,64}@(?:[A-Za-z0-9-]{1,63}\.){1,8}[A-Za-z]{2,24}/g;

const REDACTION = '[redacted]';
const MAX_DEPTH = 8;

function redactEmails(text) {
  return typeof text === 'string' && text.includes('@') ? text.replace(EMAIL, REDACTION) : text;
}

/**
 * Bearer-link paths: the segment after these prefixes IS the credential (a guest
 * pass, a scoped share or its document receipt, a Home invitation, a fridge
 * card, a residency claim or letter, an invite opt-out, a scheduling booking
 * link, a gig share-status link, a public join code, a card's short link). The
 * request logger and the auth middleware log paths absolute
 * (/api/homes/guest/…) or relative to their router (/guest/…), so both forms
 * match where auth middleware runs.
 */
const BEARER_PATH = /(\/(?:api\/homes\/)?(?:guest|shared|shared-documents|invitations\/token)|\/(?:api\/public\/)?(?:fridge-cards|residency-claims|residency-letters|block-invites\/opt-out)|\/api\/public\/(?:book\/o|booking)|\/api\/gigs\/status|\/api\/users\/public\/join|\/(?:api\/mailbox\/)?claim\/code)\/[^/?#\s"]+/gi;
/** Keys whose string values are request paths or URLs. Matched case-insensitively. */
const PATH_KEYS = new Set(['path', 'url', 'originalurl']);

function redactBearerPath(text) {
  return typeof text === 'string' ? text.replace(BEARER_PATH, '$1/:code') : text;
}

/**
 * Depth- and cycle-safe redaction of a log metadata object.
 * Coarse, non-identifying fields (city, state) are deliberately kept: they are
 * what makes a log line useful for debugging without naming anyone's home.
 */
function redactLogMeta(value, seen = new WeakSet(), depth = 0) {
  if (typeof value === 'string') return redactEmails(value);
  if (depth > MAX_DEPTH || value === null || typeof value !== 'object') return value;
  if (seen.has(value)) return '[circular]';
  seen.add(value);

  if (Array.isArray(value)) return value.map((v) => redactLogMeta(v, seen, depth + 1));

  const out = {};
  for (const [key, val] of Object.entries(value)) {
    const lower = key.toLowerCase();
    out[key] = REDACTED_KEYS.has(lower) || (typeof val === 'string' && CONTACT_KEY.test(lower))
      ? REDACTION
      : PATH_KEYS.has(lower) ? redactEmails(redactBearerPath(val)) : redactLogMeta(val, seen, depth + 1);
  }
  return out;
}

module.exports = { redactLogMeta, redactBearerPath, redactEmails, REDACTED_KEYS };
