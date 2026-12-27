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

function key() {
  const hex = String(process.env[KEY_NAME] || '').trim();
  return /^[0-9a-f]{64}$/i.test(hex) ? Buffer.from(hex, 'hex') : null;
}

const configured = () => Boolean(key());
const keyMissing = () => fail(503, 'ACCESS_KEY_MISSING', "We can't keep an access note safely right now. Leave it out and add it later, or try again.");
const part = (buffer) => buffer.toString('base64url');

/** The sealed form of an access note for this dispatch. Throws ACCESS_KEY_MISSING without the key. */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const IV_BYTES = 12;
const TAG_BYTES = 16;

function seal(plain, dispatchId) {
  const secret = key();
  if (!secret) throw keyMissing();
  // The note is bound to its dispatch: never sealed for "no dispatch" (the text 'null' or 'undefined' would bind them all).
  if (!UUID.test(String(dispatchId || ''))) throw new Error('sealing: a dispatch id is required');
  const iv = crypto.randomBytes(IV_BYTES);
  const cipher = crypto.createCipheriv('aes-256-gcm', secret, iv, { authTagLength: TAG_BYTES });
  cipher.setAAD(Buffer.from(String(dispatchId).toLowerCase(), 'utf8'));
  const sealed = Buffer.concat([cipher.update(String(plain), 'utf8'), cipher.final()]);
  return [VERSION, part(iv), part(cipher.getAuthTag()), part(sealed)].join(':');
}

/** The note a sealed value holds, or null when it can't be opened (no key, another key, another dispatch, damaged). */
function open(sealed, dispatchId) {
  const secret = key();
  const parts = String(sealed || '').split(':');
  const [version, iv, tag, body] = parts;
  if (!secret || parts.length !== 4 || version !== VERSION || !iv || !tag || !body || !UUID.test(String(dispatchId || ''))) return null;
  try {
    const ivBytes = Buffer.from(iv, 'base64url');
    const tagBytes = Buffer.from(tag, 'base64url');
    // Exactly the lengths this file writes: a shortened tag would be a far weaker check, and Node accepts one unless told.
    if (ivBytes.length !== IV_BYTES || tagBytes.length !== TAG_BYTES) return null;
    const decipher = crypto.createDecipheriv('aes-256-gcm', secret, ivBytes, { authTagLength: TAG_BYTES });
    decipher.setAAD(Buffer.from(String(dispatchId).toLowerCase(), 'utf8'));
    decipher.setAuthTag(tagBytes);
    return Buffer.concat([decipher.update(Buffer.from(body, 'base64url')), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
}

module.exports = { KEY_NAME, MAX_NOTE, configured, seal, open, keyMissing };
