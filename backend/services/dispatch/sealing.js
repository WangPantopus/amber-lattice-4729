'use strict';

/**
 * Sealing a dispatch's access note (Real-World Dispatch, Stage 2; D2-INV-2): how to get in (a gate code, where the key
 * is) is kept encrypted with AES-256-GCM in `Dispatch.access_grant_encrypted` and wiped by the database when the
 * dispatch closes.
 *
 *  - The key is `DISPATCH_ACCESS_ENCRYPTION_KEY`: 32 bytes as 64 hex characters, one per environment, never logged.
 *  - Every record gets a fresh 12-byte IV; the dispatch's id is the authenticated data, so a sealed note moved to
 *    another dispatch does not open.
 *  - Without the key nothing is sealed and nothing opens: the routes refuse a note (503) and go on without one.
 *  - The plain text is never logged, never put in an error and never sent to a model.
 *
 * Stored as `v1:<iv>:<tag>:<ciphertext>`, each part base64url.
 */

const crypto = require('crypto');
const { fail } = require('./errors');

const VERSION = 'v1';
const KEY_NAME = 'DISPATCH_ACCESS_ENCRYPTION_KEY';
const MAX_NOTE = 500;

function key(name) {
  const hex = String(process.env[name] || '').trim();
  return /^[0-9a-f]{64}$/i.test(hex) ? Buffer.from(hex, 'hex') : null;
}

const keyMissing = () => fail(503, 'ACCESS_KEY_MISSING', "We can't keep an access note safely right now. Leave it out and add it later, or try again.");
const part = (buffer) => buffer.toString('base64url');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const IV_BYTES = 12;
const TAG_BYTES = 16;

// Dispatch v1 authenticates the original UUID alone. Other purposes also
// authenticate their name so they never share a record namespace.
function binding(purpose, id) {
  const uuid = String(id).toLowerCase();
  return Buffer.from(purpose ? `${purpose}:${uuid}` : uuid, 'utf8');
}

function seal(scope, plain, id) {
  const secret = key(scope.keyName);
  if (!secret) throw scope.missing();
  if (!UUID.test(String(id || ''))) throw new Error('sealing: a record id is required');
  const iv = crypto.randomBytes(IV_BYTES);
  const cipher = crypto.createCipheriv('aes-256-gcm', secret, iv, { authTagLength: TAG_BYTES });
  cipher.setAAD(binding(scope.purpose, id));
  const sealed = Buffer.concat([cipher.update(String(plain), 'utf8'), cipher.final()]);
  return [VERSION, part(iv), part(cipher.getAuthTag()), part(sealed)].join(':');
}

/** No value is returned without the matching purpose, key and record. */
function open(scope, sealed, id) {
  const secret = key(scope.keyName);
  const parts = String(sealed || '').split(':');
  const [version, iv, tag, body] = parts;
  if (!secret || parts.length !== 4 || version !== VERSION || !iv || !tag || !body || !UUID.test(String(id || ''))) return null;
  try {
    const ivBytes = Buffer.from(iv, 'base64url');
    const tagBytes = Buffer.from(tag, 'base64url');
    // Exactly the lengths this file writes: a shortened tag would be a far weaker check, and Node accepts one unless told.
    if (ivBytes.length !== IV_BYTES || tagBytes.length !== TAG_BYTES) return null;
    const decipher = crypto.createDecipheriv('aes-256-gcm', secret, ivBytes, { authTagLength: TAG_BYTES });
    decipher.setAAD(binding(scope.purpose, id));
    decipher.setAuthTag(tagBytes);
    return Buffer.concat([decipher.update(Buffer.from(body, 'base64url')), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
}

function scoped(scope) {
  return Object.freeze({
    configured: () => Boolean(key(scope.keyName)),
    seal: (plain, id) => seal(scope, plain, id),
    open: (sealed, id) => open(scope, sealed, id),
  });
}

const dispatch = scoped({ keyName: KEY_NAME, purpose: null, missing: keyMissing });
const orderAddress = scoped({
  keyName: 'ORDER_ADDRESS_ENCRYPTION_KEY',
  purpose: 'order_address',
  missing: () => fail(503, 'ORDER_ADDRESS_KEY_MISSING', "We can't save a delivery address right now. Try again later."),
});

// Only server-defined purposes can select a key. Never fall back to Dispatch.
function forPurpose(purpose) {
  if (purpose === 'order_address') return orderAddress;
  throw new Error('sealing: unknown purpose');
}

module.exports = { KEY_NAME, MAX_NOTE, ...dispatch, keyMissing, forPurpose };
