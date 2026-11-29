'use strict';

// Pulse, reinvented: a place relic opened where it was left (coord CONTRACT 8g), usable for a short while.
//
// POST /seals/:id/open answers the relic whole to a reader standing there, and nothing records it: the contract keeps
// no trace of where a reader stood. So every later request found the relic sealed again for that reader, who could
// see its poll and its replies and could answer neither (the founder, 2026-11-29: "Let them interact").
//
// The opening is answered with a short-lived signed proof, and still nothing is stored: `open: { token, expires_at }`,
// where the token is "<moment id>.<expiry in ms>.<signature>" and the signature is an HMAC over the Moment, the reader
// and the expiry. The apps send it back as the `X-Relic-Open` header on that reader's later requests. This middleware
// checks it for the signed-in reader and keeps the opened Moment's id for the length of the request; for that Moment,
// in that request, the relic counts as open (momentStore.sealedFor, and its serialized answer). Only ever for a place
// relic, never past the expiry, never with another reader's token: anything else is simply ignored.

const crypto = require('crypto');
const { AsyncLocalStorage } = require('node:async_hooks');

const HEADER = 'x-relic-open';
// How long an opening lasts: long enough to read it, answer its poll and write a reply while standing there.
const OPEN_MS = 30 * 60 * 1000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// The server secret other signed links fall back to (mail enclosures); the label keeps these signatures apart.
const secret = () => process.env.SUPABASE_SERVICE_ROLE_KEY || '';

const opened = new AsyncLocalStorage();

function sign(momentId, readerId, expires) {
  return crypto.createHmac('sha256', secret())
    .update(`pantopus:relic-open:v1:${String(momentId).toLowerCase()}:${String(readerId).toLowerCase()}:${expires}`)
    .digest('base64url');
}

/** The proof for `readerId` having opened `momentId` now: { token, expires_at }, or null where nothing can sign it. */
function proofFor(momentId, readerId, now = Date.now()) {
  if (!secret() || !momentId || !readerId) return null;
  const expires = now + OPEN_MS;
  return { token: `${momentId}.${expires}.${sign(momentId, readerId, expires)}`, expires_at: new Date(expires).toISOString() };
}

/** The Moment id a token proves open for `readerId` now, or null. */
function momentOf(token, readerId, now = Date.now()) {
  if (typeof token !== 'string' || token.length > 200 || !readerId || !secret()) return null;
  const [momentId, expiresText, signature, ...rest] = token.split('.');
  const expires = Number(expiresText);
  if (rest.length || !UUID.test(momentId || '') || !Number.isSafeInteger(expires) || expires <= now || expires > now + OPEN_MS) return null;
  const expected = Buffer.from(sign(momentId, readerId, expires));
  const given = Buffer.from(String(signature || ''));
  if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) return null;
  return momentId.toLowerCase();
}

/** After verifyToken: keeps the opened relic's id for this request, when the header proves one for this reader. */
function middleware(req, res, next) {
  const momentId = momentOf(req.get(HEADER), req.user?.id);
  if (!momentId) return next();
  req.relicOpen = { momentId };
  return opened.run(req.relicOpen, next);
}

/** After a multipart body is read (its stream callbacks drop the request's context): the same opening again. */
function resume(req, res, next) {
  if (!req.relicOpen || opened.getStore() === req.relicOpen) return next();
  return opened.run(req.relicOpen, next);
}

/** Whether this request's reader opened this Moment where it was left, a short while ago. Place relics only. */
function isOpenHere(row) {
  const state = opened.getStore();
  return Boolean(state && row && String(row.id).toLowerCase() === state.momentId
    && row.post_metadata?.moment?.seal?.opens === 'place');
}

module.exports = { HEADER, OPEN_MS, proofFor, momentOf, middleware, resume, isOpenHere };
