'use strict';

/**
 * How a Square or Shopify token is kept (Wave D, D-INV-7): sealed with AES-256-GCM before it is stored, opened only in
 * memory for a call to the provider, and never logged or sent to a client.
 *
 * The stored text is `v1:<iv>:<tag>:<ciphertext>`, each part base64url. The key is POS_TOKEN_ENCRYPTION_KEY: 32 random
 * bytes written as 64 hex characters or as base64. To change the key without a gap, move the old one to
 * POS_TOKEN_ENCRYPTION_KEY_PREV and set the new one: sealing always uses the new key, opening tries the new key and then
 * the old, and `sealedWithOldKey` says which rows still need sealing again (the sync does it when it next uses a token).
 *
 * It fails closed. Without a usable key nothing is sealed or opened, a text that is not `v1:…` is refused, and a text
 * that was altered (or sealed for another business, provider or field: the `bound` text is authenticated with it) is
 * refused. Errors carry a code and never any part of a key, a token or a sealed text.
 */

const crypto = require('node:crypto');

const VERSION = 'v1';
const IV_BYTES = 12;
const TAG_BYTES = 16;
const KEY_BYTES = 32;

class TokenCryptoError extends Error {
  /** @param {'KEY_MISSING'|'BAD_ENVELOPE'|'OPEN_FAILED'} code */
  constructor(code, message) {
    super(message);
    this.name = 'TokenCryptoError';
    this.code = code;
  }
}

/** The 32 bytes a key setting stands for, or null when it is absent or not a 32-byte key. */
function readKey(raw) {
  const text = String(raw || '').trim();
  if (!text) return null;
  if (/^[0-9a-f]{64}$/i.test(text)) return Buffer.from(text, 'hex');
  if (/^[A-Za-z0-9+/_-]{43}=?$/.test(text)) {
    const bytes = Buffer.from(text.replace(/-/g, '+').replace(/_/g, '/'), 'base64');
    return bytes.length === KEY_BYTES ? bytes : null;
  }
  return null;
}

const currentKey = () => readKey(process.env.POS_TOKEN_ENCRYPTION_KEY);
const previousKey = () => readKey(process.env.POS_TOKEN_ENCRYPTION_KEY_PREV);

/** True when tokens can be sealed here (the current key is set and well formed). */
function isConfigured() {
  return Boolean(currentKey());
}

/** Seals `plain` for the row and field named by `bound` (for example `<business id>:square:access`). */
function encrypt(plain, bound = '') {
  const key = currentKey();
  if (!key) throw new TokenCryptoError('KEY_MISSING', 'Token sealing is not set up on this server.');
  if (typeof plain !== 'string' || !plain) throw new TokenCryptoError('BAD_ENVELOPE', 'There is nothing to seal.');
  const iv = crypto.randomBytes(IV_BYTES);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(String(bound), 'utf8'));
  const sealed = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return [VERSION, iv.toString('base64url'), cipher.getAuthTag().toString('base64url'), sealed.toString('base64url')].join(':');
}

function parts(envelope) {
  const pieces = typeof envelope === 'string' ? envelope.split(':') : [];
  if (pieces.length !== 4 || pieces[0] !== VERSION || !pieces.slice(1).every((p) => /^[A-Za-z0-9_-]+$/.test(p))) {
    throw new TokenCryptoError('BAD_ENVELOPE', 'That is not a sealed token.');
  }
  const [iv, tag, sealed] = pieces.slice(1).map((p) => Buffer.from(p, 'base64url'));
  if (iv.length !== IV_BYTES || tag.length !== TAG_BYTES || !sealed.length) {
    throw new TokenCryptoError('BAD_ENVELOPE', 'That is not a sealed token.');
  }
  return { iv, tag, sealed };
}

function openWith(key, { iv, tag, sealed }, bound) {
  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv, { authTagLength: TAG_BYTES });
    decipher.setAAD(Buffer.from(String(bound), 'utf8'));
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(sealed), decipher.final()]).toString('utf8');
  } catch (_) {
    return null;
  }
}

/** Opens a sealed token: `{ value, usedPreviousKey }`. Throws TokenCryptoError when it cannot. */
function open(envelope, bound = '') {
  const current = currentKey();
  if (!current) throw new TokenCryptoError('KEY_MISSING', 'Token sealing is not set up on this server.');
  const read = parts(envelope);
  const now = openWith(current, read, bound);
  if (now !== null) return { value: now, usedPreviousKey: false };
  const previous = previousKey();
  const before = previous ? openWith(previous, read, bound) : null;
  if (before !== null) return { value: before, usedPreviousKey: true };
  throw new TokenCryptoError('OPEN_FAILED', 'That sealed token could not be opened with this server\'s key.');
}

/** The token itself. Throws TokenCryptoError when it cannot be opened. */
function decrypt(envelope, bound = '') {
  return open(envelope, bound).value;
}

/** True when the text opens only with the old key, so it should be sealed again with the new one. */
function sealedWithOldKey(envelope, bound = '') {
  try { return open(envelope, bound).usedPreviousKey; } catch (_) { return false; }
}

/**
 * A separate 32-byte key for another purpose (signing the connect `state`), worked out from the current key so the
 * key itself is used for nothing but sealing. Throws KEY_MISSING without one.
 */
function derivedKey(purpose) {
  const key = currentKey();
  if (!key) throw new TokenCryptoError('KEY_MISSING', 'Token sealing is not set up on this server.');
  return crypto.createHmac('sha256', key).update(`pantopus-pos:${purpose}`).digest();
}

module.exports = { TokenCryptoError, isConfigured, encrypt, decrypt, open, sealedWithOldKey, derivedKey };
