/**
 * Proving a link by signing in to the site it is on (CONTRACT "Proving a link by signing in"), beside the line on the
 * page. Three steps:
 *
 *  1. The owner starts (`start`): a one-time state, good for ten minutes, kept as a hash on that one link of that one
 *     piece, and the site's own sign-in address.
 *  2. The site sends the browser back to the API (`returned`, no sign-in of its own): the state is used up first, then
 *     the site is asked once whether the account owns the page. The answer waits on the link under a second one-time
 *     value, the ticket, which goes only to the browser or app that came back.
 *  3. Pantopus, signed in as the piece's owner, hands in the ticket (`finish`): only then is the link proven. A person
 *     talked into finishing someone else's attempt is signed in as themselves, so it proves nothing.
 *
 * Kept on the link: that it was proven, how (the site) and when. Never a token, a code, or an account's name.
 * An attempt lives in the link's own JSON, so changing the address or removing the link ends it.
 */

const crypto = require('crypto');
const supabaseAdmin = require('../../config/supabaseAdmin');
const { SITES, siteFor, authorizeUrl, ownership } = require('./linkSites');

const LIVES_MS = 10 * 60 * 1000;
const STATE_BYTES = 1 + 16 + 16 + 24;
const APP_RETURN = 'pantopus://link-proof';
const WEB_RETURN = '/app/link-proof';

const hash = (value) => crypto.createHash('sha256').update(String(value)).digest('hex');
const uuidBytes = (id) => Buffer.from(String(id).replace(/-/g, ''), 'hex');
const uuidText = (bytes) => bytes.toString('hex').replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
const later = () => new Date(Date.now() + LIVES_MS).toISOString();
const live = (attempt) => Boolean(attempt?.until) && Date.parse(attempt.until) > Date.now();
// PKCE: worked out from the state and the site's secret, so the verifier is never stored either.
const verifierFor = (site, state) => crypto.createHmac('sha256', String(process.env[site.clientSecret] || '').trim() || crypto.randomBytes(32)).update(`link-proof:${state}`).digest('base64url');

function refusal(status, code, message) {
  const { PieceRefusal } = require('./pieces');
  return new PieceRefusal(status, code, message);
}

const PUT_LINE = 'put your line on the page instead';
function outcomeRefusal(site, outcome) {
  const { name, under } = site;
  return {
    cancelled: () => refusal(409, 'SIGN_IN_CANCELLED', `You left ${name} before it finished. Nothing changed.`),
    declined: () => refusal(409, 'SIGN_IN_CANCELLED', `${name} needs your permission to answer whose page this is. Nothing changed.`),
    other: () => refusal(409, 'SIGN_IN_OTHER_ACCOUNT', `This page isn't ${under} you signed in to. Sign in to the right one, or ${PUT_LINE}.`),
    organization: () => refusal(409, 'SIGN_IN_NOT_COVERED', `This page belongs to an organization on ${name}, so signing in can't show it's yours. You can ${PUT_LINE}.`),
    missing: () => refusal(409, 'SIGN_IN_NOT_COVERED', `${name} doesn't show this page to everyone, or it has moved. Check the link, or ${PUT_LINE}.`),
    down: () => refusal(409, 'SIGN_IN_SITE_DOWN', `${name} didn't answer. Nothing changed. Try again later, or ${PUT_LINE}.`),
  }[outcome]?.() || refusal(409, 'SIGN_IN_ENDED', 'That sign-in ran out or was already used. Nothing changed. Start it again.');
}

/** Where the web began, so the person comes back to the address they are signed in on. Only Pantopus's own. */
function webOrigin(req) {
  const clean = (value) => String(value || '').trim().replace(/\/+$/, '');
  const own = [clean(process.env.APP_URL), ...String(process.env.APP_URLS || '').split(',').map(clean)].filter(Boolean);
  const asked = clean(req.get('origin'));
  return own.includes(asked) ? asked : (own[0] || 'http://localhost:3000');
}

/**
 * Puts `change` on one link, only while its attempt is still `attempt` (a hash only one caller can match; null:
 * whatever it is). The piece's whole list is written, so it is written only if the piece wasn't saved since it was
 * read: after a save in between it is read again, and neither loses what the other wrote.
 */
async function swap(pieceId, linkId, attempt, change) {
  const guard = JSON.stringify([{ id: linkId, ...(attempt ? { sign_in: attempt } : {}) }]);
  for (let turn = 0; turn < 3; turn += 1) {
    const { data, error } = await supabaseAdmin.from('UserPortfolio').select('links, updated_at').eq('id', pieceId)
      .contains('links', guard).maybeSingle();
    if (error) throw error;
    const card = (data?.links || []).find((c) => c.id === linkId);
    if (!card) return null;
    change(card);
    const write = supabaseAdmin.from('UserPortfolio').update({ links: data.links }).eq('id', pieceId).contains('links', guard);
    const { data: rows, error: failed } = await (data.updated_at ? write.eq('updated_at', data.updated_at) : write.is('updated_at', null))
      .select('id');
    if (failed) throw failed;
    if (rows?.length) return card;
  }
  return null;
}

/** POST /me/pieces/:id/links/:linkId/sign-in: the site's address to open. */
async function start(req) {
  const { ownPiece } = require('./pieces');
  const userId = String(req.user.id);
  const { id, linkId } = req.params;
  const to = req.body?.return_to;
  if (!['web', 'app'].includes(to)) throw refusal(400, 'PIECE_INVALID', 'Say where to come back to: web or app.');
  const links = (await ownPiece(userId, id)).links || [];
  const card = links.find((c) => c.id === linkId);
  if (!card) throw refusal(404, 'PIECE_NOT_FOUND', 'That link isn\'t on this piece.');
  const site = card.proven_at ? null : siteFor(card);
  if (!site) throw refusal(409, 'SIGN_IN_NOT_OFFERED', `Signing in can't prove this page. You can ${PUT_LINE}.`);
  const state = Buffer.concat([Buffer.from(to === 'app' ? 'a' : 'w'), uuidBytes(id), uuidBytes(linkId), crypto.randomBytes(24)]).toString('base64url');
  const until = later();
  // A new attempt ends the one before it.
  const attempt = { site: site.key, state: hash(state), until, ...(to === 'web' ? { origin: webOrigin(req) } : {}) };
  if (!(await swap(id, linkId, null, (c) => { c.sign_in = attempt; }))) throw refusal(404, 'PIECE_NOT_FOUND', 'That link isn\'t on this piece.');
  const challenge = crypto.createHash('sha256').update(verifierFor(site, state)).digest('base64url');
  return { url: authorizeUrl(site, state, challenge), site: site.key, name: site.name, expires_at: until };
}

function readState(value) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{76}$/.test(value)) return null;
  const bytes = Buffer.from(value, 'base64url');
  if (bytes.length !== STATE_BYTES) return null;
  const to = { a: 'app', w: 'web' }[String.fromCharCode(bytes[0])];
  return to ? { to, pieceId: uuidText(bytes.subarray(1, 17)), linkId: uuidText(bytes.subarray(17, 33)) } : null;
}

function backTo({ to, pieceId, linkId }, origin, ticket) {
  const query = new URLSearchParams({ piece: pieceId, link: linkId, ...(ticket ? { ticket } : {}) });
  return to === 'app' ? `${APP_RETURN}?${query}` : `${origin}${WEB_RETURN}?${query}`;
}

/**
 * GET /link-proof/:site/return: where a site sends the browser. Answers the address to go on to; null when the state
 * isn't one of ours at all. Every outcome, good or bad, goes back with a ticket, so the piece says what happened; a
 * state that ran out or was used already goes back without one.
 */
async function returned(req) {
  const site = Object.hasOwn(SITES, req.params.site) ? SITES[req.params.site] : null;
  const asked = readState(req.query.state);
  if (!site || !asked) return null;
  const { data, error } = await supabaseAdmin.from('UserPortfolio').select('links').eq('id', asked.pieceId).maybeSingle();
  if (error) throw error;
  const card = (data?.links || []).find((c) => c.id === asked.linkId);
  const attempt = card?.sign_in;
  const state = hash(req.query.state);
  const origin = attempt?.origin || webOrigin(req);
  if (!attempt || attempt.state !== state || attempt.site !== site.key || !live(attempt)) return backTo(asked, origin, null);

  const ticket = crypto.randomBytes(24).toString('base64url');
  const waiting = { ticket: hash(ticket) };
  // The state is used up before the site is asked anything, so the same return twice asks once.
  const used = await swap(asked.pieceId, asked.linkId, { state }, (c) => { c.sign_in = { site: site.key, ...waiting, until: later(), outcome: 'down' }; });
  if (!used) return backTo(asked, origin, null);

  let outcome;
  if (req.query.error) outcome = req.query.error === 'access_denied' ? 'cancelled' : 'down';
  else if (typeof req.query.code !== 'string' || !req.query.code || req.query.code.length > 2048) outcome = 'ended';
  else outcome = await ownership(site, used, req.query.code, verifierFor(site, req.query.state));
  // The address checked is the one kept with the answer: another address is another link, with another id.
  await swap(asked.pieceId, asked.linkId, waiting, (c) => { c.sign_in = { ...c.sign_in, outcome }; });
  return backTo(asked, origin, ticket);
}

/** POST /me/pieces/:id/links/:linkId/sign-in/finish { ticket }: the card, Seen; or why not, in plain words. */
async function finish(req) {
  const { ownPiece, cardFor, PieceRefusal } = require('./pieces');
  const userId = String(req.user.id);
  const { id, linkId } = req.params;
  let links;
  try { links = (await ownPiece(userId, id)).links || []; } catch (err) {
    if (!(err instanceof PieceRefusal)) throw err;
    throw refusal(409, 'SIGN_IN_OTHER_PERSON', 'That sign-in was started from another Pantopus account. Nothing changed.');
  }
  const card = links.find((c) => c.id === linkId);
  if (!card) throw refusal(404, 'PIECE_NOT_FOUND', 'That link isn\'t on this piece.');
  // Handed in twice (a reload, an answer that got lost): still proven.
  if (card.proven_at) return cardFor(userId, card);
  const attempt = card.sign_in;
  const ticket = typeof req.body?.ticket === 'string' && req.body.ticket ? hash(req.body.ticket) : null;
  if (!ticket || !attempt || attempt.ticket !== ticket || !live(attempt)) throw outcomeRefusal({}, 'ended');
  const done = await swap(id, linkId, { ticket }, (c) => {
    delete c.sign_in;
    if (attempt.outcome === 'yes') { c.proven_at = new Date().toISOString(); c.proven_by = attempt.site; }
  });
  if (!done) throw outcomeRefusal({}, 'ended');
  if (attempt.outcome !== 'yes') throw outcomeRefusal(SITES[attempt.site], attempt.outcome);
  return cardFor(userId, done);
}

module.exports = { start, returned, finish };
