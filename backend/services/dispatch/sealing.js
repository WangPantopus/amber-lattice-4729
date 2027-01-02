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
 * Stored as `v1:<iv>:<tag>:<ciphertext>`, each part base64url. Only while a key is being changed it is `v1:<key>:<iv>:<tag>:<ciphertext>`:
 * `<key>` says which key sealed it and nothing about that key. Both open at any time; the short form opens on older servers too.
 *
 * To change a key (P35), for any purpose: move the old value to `<name>_PREV` and set the new one. From then on the new one seals and both
 * open. `scripts/reseal-addresses.js` seals the older ones again; once it says that none is left, `<name>_PREV` may go. Not before.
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

/** The keys that may open a text: the one that seals, and the one before it while it is being changed. */
const keysOf = (scope) => [key(scope.keyName), key(`${scope.keyName}_PREV`)].filter(Boolean);
/** Which key it is: short, always the same for one key, and nothing of the key can be read from it. */
const idOf = (secret) => crypto.createHmac('sha256', secret).update('pantopus-sealing-key').digest('hex').slice(0, 8);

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
  // A server from before January 2027 opens the short form alone, so the key is named only where it has to be told from the one before.
  const named = key(`${scope.keyName}_PREV`) ? [idOf(secret)] : [];
  return [VERSION, ...named, part(iv), part(cipher.getAuthTag()), part(sealed)].join(':');
}

function openWith(secret, [iv, tag, body], aad) {
  try {
    const ivBytes = Buffer.from(iv, 'base64url');
    const tagBytes = Buffer.from(tag, 'base64url');
    // Exactly the lengths this file writes: a shortened tag would be a far weaker check, and Node accepts one unless told.
    if (ivBytes.length !== IV_BYTES || tagBytes.length !== TAG_BYTES) return null;
    const decipher = crypto.createDecipheriv('aes-256-gcm', secret, ivBytes, { authTagLength: TAG_BYTES });
    decipher.setAAD(aad);
    decipher.setAuthTag(tagBytes);
    return Buffer.concat([decipher.update(Buffer.from(body, 'base64url')), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
}

/** { text, older }, `older` when it takes the key before; null without the matching purpose, key and record. */
function opening(scope, sealed, id) {
  const parts = String(sealed || '').split(':');
  const version = parts.shift();
  const named = parts.length === 4 ? parts.shift() : null;
  if (version !== VERSION || parts.length !== 3 || !parts.every(Boolean) || !UUID.test(String(id || ''))) return null;
  const now = key(scope.keyName);
  for (const secret of keysOf(scope)) {
    if (named !== null && named !== idOf(secret)) continue;
    const text = openWith(secret, parts, binding(scope.purpose, id));
    if (text !== null) return { text, older: !now || !secret.equals(now) };
  }
  return null;
}

/** No value is returned without the matching purpose, key and record. */
const open = (scope, sealed, id) => opening(scope, sealed, id)?.text ?? null;

/** What a stored text needs (reseal): 'current', 'older' (sealed with the key before) or 'unopened' (neither key opens it). Never what it says. */
function stateOf(scope, sealed, id) {
  const found = opening(scope, sealed, id);
  if (!found) return 'unopened';
  return found.older ? 'older' : 'current';
}

/** What is set here, for staff: never a key or a part of one. `older`: none, set, or not_a_key (something is there that can't be used). */
function keysHere(scope) {
  const before = `${scope.keyName}_PREV`;
  return { name: scope.keyName, now: key(scope.keyName) ? 'set' : process.env[scope.keyName] ? 'not_a_key' : 'none',
    older: key(before) ? 'set' : process.env[before] ? 'not_a_key' : 'none' };
}

function scoped(scope) {
  return Object.freeze({
    configured: () => Boolean(key(scope.keyName)),
    seal: (plain, id) => seal(scope, plain, id),
    open: (sealed, id) => open(scope, sealed, id),
    stateOf: (sealed, id) => stateOf(scope, sealed, id),
    keysHere: () => keysHere(scope),
  });
}

const dispatch = scoped({ keyName: KEY_NAME, purpose: null, missing: keyMissing });

// The same key as an order's address, under a name of its own: neither opens the other's.
const bookingForWhom = scoped({
  keyName: 'ORDER_ADDRESS_ENCRYPTION_KEY',
  purpose: 'booking_for_whom',
  missing: () => fail(503, 'FOR_WHOM_KEY_MISSING', "We can't keep details about who a booking is for right now."),
});

const orderAddress = scoped({
  keyName: 'ORDER_ADDRESS_ENCRYPTION_KEY',
  purpose: 'order_address',
  missing: () => fail(503, 'ORDER_ADDRESS_KEY_MISSING', "We can't save a delivery address right now. Try again later."),
});

// Only server-defined purposes can select a key. Never fall back to Dispatch.
function forPurpose(purpose) {
  if (purpose === 'booking_for_whom') return bookingForWhom;
  if (purpose === 'order_address') return orderAddress;
  throw new Error('sealing: unknown purpose');
}

module.exports = { KEY_NAME, MAX_NOTE, ...dispatch, keyMissing, forPurpose };
