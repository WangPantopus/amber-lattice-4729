'use strict';

/**
 * Whether a person's identity is verified, for their account and not for one of their homes (docs/product/deal-agent/21-hiring-hold-contract.md, section 3). Stripe Identity takes a photo of the ID and a
 * selfie; the name on the ID has to fit the account's, by the same comparison as a home's check (fastCheck/idCheck.js). Every result is read from Stripe itself, when the person comes back or by its
 * webhook; nothing an app reports counts. A check that somebody passed for a home counts too, so nobody shows an ID twice.
 *
 * Kept on `User`: when it was confirmed, and Stripe's session with where it stands (note_identity_check). Never the name, picture, number, birth date or address of the ID.
 * Limits: 3 checks per person in 30 days, 3 tries in each, and IDENTITY_CHECK_DAILY_MAX (default 100) a day for everybody, since Stripe bills every one that is sent in.
 */

const db = require('../config/supabaseAdmin');
const logger = require('../utils/logger');
const identity = require('./homeClaimIdentityService');
const { nameFits } = require('./fastCheck/idCheck');

const PURPOSE = 'person_identity';
const MOST = 3;
const TRIES = 3;
// A person has few: of the newest ones that were confirmed for a home.
const LOOK_AT = 5;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const REFUSED = {
  IDENTITY_CHECK_UNAVAILABLE: [503, 'Identity checks aren’t available right now. Please try again later.'], IDENTITY_CHECK_LIMIT: [429, 'You’ve started several identity checks lately. Please try again in a few weeks, or write to support.'],
};
class IdentityError extends Error {
  constructor(code) { super(REFUSED[code][1]); this.code = code; this.status = REFUSED[code][0]; }
}
const unavailable = (what, error) => { logger.warn(`identity.${what}`, { errorType: error?.type, errorCode: error?.code, error: error?.type ? undefined : error?.message }); return new IdentityError('IDENTITY_CHECK_UNAVAILABLE'); };

const FIELDS = 'id, first_name, last_name, account_type, identity_verified_at, identity_check';
async function read(userId) {
  const { data, error } = await db.from('User').select(FIELDS).eq('id', userId).maybeSingle();
  if (error || !data) throw unavailable('read_failed', error);
  return data;
}
async function rpc(name, args) {
  const { data, error } = await db.rpc(name, args);
  if (error) throw unavailable(`${name}_failed`, error);
  return data;
}
/** Test checks let anybody choose "verified": in production there are none (homeClaimIdentityService.config). One of another mode than now says nothing. */
const sessions = () => identity.stripeClient().identity.verificationSessions;
async function atStripe(id, expand) {
  try { return await sessions().retrieve(id, expand ? { expand } : undefined); } catch (error) { throw unavailable('session_unread', error); }
}

// ─── What Stripe says ──────────────────────────────────────────────────────

const reportOf = (session) => (typeof session.last_verification_report === 'string' ? session.last_verification_report : session.last_verification_report?.id) || null;
const stateOf = (session) => ({ processing: 'checking', canceled: 'closed' }[session.status] || (session.last_error?.code && session.last_error.code !== 'abandoned' ? 'try_again' : 'started'));
/** Writes one answer down. Null when a newer check or another name came first: then nothing was said about the one that is there now. */
async function note(person, more, verified = false) {
  const done = await rpc('note_identity_check', { p_user_id: person.id, p_from: person.identity_check?.session ?? null, p_more: more, p_verified: verified, p_first: person.first_name, p_last: person.last_name });
  return done.ok ? { ...person, identity_check: done.check, identity_verified_at: done.verified_at, changed: done.changed } : null;
}
/** Compares the name on a confirmed ID with the account's. Null while Stripe doesn't give it: then nobody is verified, and nobody is refused. */
async function fits(person, sessionId) {
  const { verified_outputs: outputs, status } = await atStripe(sessionId, ['verified_outputs']);
  if (status !== 'verified') return false;
  if (!outputs?.first_name && !outputs?.last_name) { logger.error('identity.name_not_given', { sessionId }); return null; }
  return nameFits(outputs, person);
}
/** Reads the check that is open, or that was compared with another name, and keeps where it stands. Answers the person as they are now. */
async function follow(person) {
  const { session: id, state, purpose = PURPOSE, live, report } = person.identity_check || {};
  if (person.identity_verified_at || !id || ['verified', 'no_match', 'closed'].includes(state) || live !== identity.config().live) return person;
  const session = await atStripe(id);
  // Of a home's check only its own record says whose it is, and that was read before it was kept here (fromHomes).
  if (session.livemode !== live || session.metadata?.user_id !== person.id || (purpose === PURPOSE && session.metadata.purpose !== PURPOSE)) return person;
  if (session.status === 'verified') {
    const yes = await fits(person, id);
    if (yes === null) return person;
    return await note(person, { state: yes ? 'verified' : 'no_match' }, yes) || read(person.id);
  }
  const now = reportOf(session);
  const tries = (person.identity_check.attempts || 0) + (now && now !== report ? 1 : 0);
  if (stateOf(session) === state && now === (report ?? null)) return person;
  return await note(person, { state: stateOf(session), report: now, attempts: tries }) || read(person.id);
}

/** The checks that Stripe confirmed for one of their homes, the newest first: a claim's, or the fast check by ID, whatever became of the home. */
async function homeSessions(userId) {
  const [claims, stays] = await Promise.all([db.from('HomeOwnershipClaim').select('id').eq('claimant_user_id', userId).order('created_at', { ascending: false }).limit(20), db.from('HomeOccupancy').select('verify_checks').eq('user_id', userId).not('verify_checks->id_session', 'is', null).limit(20)]);
  if (claims.error || stays.error) throw unavailable('home_checks_unread', claims.error || stays.error);
  const proofs = claims.data.length ? await db.from('HomeVerificationEvidence').select('metadata').in('claim_id', claims.data.map((one) => one.id)).eq('provider', 'stripe_identity').eq('evidence_type', 'idv').eq('status', 'verified').order('updated_at', { ascending: false }).limit(LOOK_AT) : { data: [] };
  if (proofs.error) throw unavailable('home_checks_unread', proofs.error);
  return [...new Set([...stays.data.map((one) => one.verify_checks.id_session).filter((one) => ['verified', 'no_match'].includes(one.state)).map((one) => one.id), ...proofs.data.map((one) => one.metadata?.session_id)].filter(Boolean))].slice(0, LOOK_AT);
}
/** One of those, when it is theirs, of this mode, and its name fits. Each that doesn't is looked at once, until the account has another name. */
async function fromHomes(person) {
  const { live, available } = identity.config();
  const check = person.identity_check || {};
  if (person.identity_verified_at || !available || ['started', 'try_again', 'checking', 'renamed'].includes(check.state)) return person;
  const passed = new Set(check.passed_over || []);
  const found = (await homeSessions(person.id)).filter((id) => !passed.has(id));
  let now = person;
  for (const id of found) {
    const session = await atStripe(id);
    const yes = session.livemode === live && session.metadata?.user_id === person.id && session.status === 'verified' ? await fits(person, id) : false;
    if (yes === null) return now;
    if (yes) return await note(now, { state: 'verified', session: id, live, purpose: session.metadata.purpose || 'home_claim' }, true) || read(person.id);
    passed.add(id);
    now = await note(now, { passed_over: [...passed].slice(-20) }) || now;
  }
  return now;
}
/** The person with what is known now. A check that can't be read leaves what was kept. */
async function current(userId) {
  let person = await read(userId);
  if (person.identity_verified_at) return person;
  try { person = await follow(person); return await fromHomes(person); } catch (error) { if (!(error instanceof IdentityError)) throw error; return { ...person, unread: true }; }
}

// ─── As it is shown ────────────────────────────────────────────────────────

const WORDS = {
  done: ['Verified', null], not_verified: ['Not verified yet', null], checking: ['Being checked', 'Stripe is still looking at your ID. This usually takes a few minutes.'],
  try_again: ['Not verified yet', 'Your ID couldn’t be confirmed. A clear photo in good light often helps.'], no_match: ['Not verified', 'The name on your ID doesn’t fit the name on your account. Change it in your profile, or write to support.'],
  unavailable: ['Not verified yet', REFUSED.IDENTITY_CHECK_UNAVAILABLE[1]],
};
const usedUp = (check, now = Date.now()) => (check?.tries || []).filter((at) => Date.parse(at) > now - 30 * 24 * 60 * 60 * 1000).length >= MOST;
/** The row "Your identity": { kind, title, state, mark, line, button }. */
function rowFor(person) {
  const check = person.identity_check || {};
  const available = identity.config().available && !person.unread;
  const over = ['started', 'try_again'].includes(check.state) && (check.attempts || 0) >= TRIES;
  const state = person.identity_verified_at ? 'done' : !available ? 'unavailable' : check.state === 'checking' ? 'checking' : check.state === 'no_match' ? 'no_match'
    : over || (usedUp(check) && !['started', 'try_again'].includes(check.state)) ? 'unavailable' : check.state === 'try_again' ? 'try_again' : 'not_verified';
  const [mark, line] = WORDS[state];
  const limit = state === 'unavailable' && available ? REFUSED.IDENTITY_CHECK_LIMIT[1] : line;
  const button = state === 'no_match' ? { label: 'Edit my name', action: 'edit_name' }
    : ['not_verified', 'try_again'].includes(state) ? { label: state === 'try_again' ? 'Try again' : 'Verify my identity', action: 'verify_identity' } : null;
  return { kind: 'identity', title: 'Your identity', state, mark, line: limit, button };
}
const need = async (userId) => rowFor(await current(userId));

// ─── The check itself ──────────────────────────────────────────────────────

/** Where they came from, as an address of ours alone: an instruction of theirs, or the search for work. */
function linksOf(back) {
  if (UUID.test(back?.deal_id || '')) return { back: { deal_id: back.deal_id }, link: `pantopus://deals/${back.deal_id}`, query: `deal:${back.deal_id}` };
  if (back?.page === 'find_work') return { back: { page: 'find_work' }, link: 'pantopus://deals/new?role=helper', query: 'find_work' };
  return { back: null, link: '/app/hub', query: null };
}
function returnUrl(platform, back) {
  const base = String(process.env.APP_URL || '').replace(/\/+$/, '');
  if (!/^https?:\/\//.test(base)) return undefined;
  const { query } = linksOf(back);
  return platform === 'web' ? `${base}/app/identity-check${query ? `?back=${encodeURIComponent(query)}` : ''}` : `${base}/identity-check/done`;
}
/** Begins a check, or goes on with the one that is open: { state, verification_url }. The address is Stripe's, for one use, and never kept. */
async function start({ userId, platform, back = null }) {
  if (!identity.config().available) throw new IdentityError('IDENTITY_CHECK_UNAVAILABLE');
  const person = await current(userId);
  if (person.unread) throw new IdentityError('IDENTITY_CHECK_UNAVAILABLE');
  const row = rowFor(person);
  if (['done', 'checking', 'no_match'].includes(row.state)) return { state: row.state, verification_url: null };
  if (!row.button) throw new IdentityError('IDENTITY_CHECK_LIMIT');
  if (['started', 'try_again'].includes(person.identity_check?.state)) {
    // Stripe keeps their progress in it, and a waiting one hands out a fresh address.
    const open = await atStripe(person.identity_check.session);
    if (open.status === 'requires_input' && open.url) return { state: row.state === 'try_again' ? 'try_again' : 'started', verification_url: open.url };
  }
  const day = Number.parseInt(process.env.IDENTITY_CHECK_DAILY_MAX || '100', 10);
  const begun = await rpc('begin_identity_check', { p_user_id: userId, p_person_most: MOST, p_day_most: Number.isFinite(day) && day >= 0 ? day : 100, p_back: linksOf(back).back });
  if (begun.error === 'DONE') return { state: 'done', verification_url: null };
  if (begun.error) { logger.warn('identity.not_begun', { code: begun.error }); throw new IdentityError(begun.error === 'LIMIT' ? 'IDENTITY_CHECK_LIMIT' : 'IDENTITY_CHECK_UNAVAILABLE'); }
  let session;
  try {
    session = await sessions().create({
      type: 'document', options: { document: { allowed_types: ['driving_license', 'passport', 'id_card'], require_live_capture: true, require_matching_selfie: true } },
      client_reference_id: userId, metadata: { purpose: PURPOSE, user_id: userId }, ...(returnUrl(platform, back) ? { return_url: returnUrl(platform, back) } : {}),
    }, { idempotencyKey: `person-identity-${begun.key}` });
  } catch (error) { throw unavailable('start_failed', error); }
  if (!(await note({ ...person, identity_check: null }, { state: 'started', session: session.id, live: session.livemode === true, purpose: PURPOSE }))) throw new IdentityError('IDENTITY_CHECK_UNAVAILABLE');
  return { state: 'started', verification_url: session.url };
}

const TOLD = {
  verified: ['Your identity is verified', 'Pantopus can now match you by itself, as soon as your home is verified too.'], try_again: ['Your ID couldn’t be confirmed', 'Nothing was charged or shared. You can try again with a clear photo in good light.'],
  no_match: ['Your ID couldn’t be confirmed', 'The name on your ID doesn’t fit the name on your account.'],
};
/** Said once for each answer, and only by Stripe's own message: whoever comes back reads it on the page. */
async function tell(person) {
  const said = TOLD[person.identity_check?.state];
  if (!said) return;
  const { state, session, report = '' } = person.identity_check;
  const line = state === 'verified' && !(await db.rpc('hiring_lacks', { p_user_id: person.id })).data?.length ? 'Pantopus can now match you by itself.' : said[1];
  await require('./notificationService').createNotification({ userId: person.id, type: 'identity_check', icon: state === 'verified' ? '✅' : '🪪', title: said[0], body: line, link: linksOf(person.identity_check.back).link, idempotencyKey: `identity-check:${session}:${state}:${report}` });
}
/** A Stripe Identity message about a check that was begun here. Null for any other, so that the homes' own take it. */
async function handleWebhookEvent(event) {
  const object = event?.data?.object;
  if (object?.object !== 'identity.verification_session' || object.metadata?.purpose !== PURPOSE) return null;
  if (!UUID.test(object.metadata.user_id || '') || event.type === 'identity.verification_session.redacted') return { handled: false };
  const person = await read(object.metadata.user_id);
  if (person.identity_check?.session !== object.id) return { handled: false };
  const now = await follow(person);
  if (now.changed || now.identity_check?.state !== person.identity_check.state) await tell(now).catch((error) => logger.warn('identity.not_told', { error: error.message }));
  return { handled: true, state: now.identity_check?.state };
}

module.exports = { IdentityError, PURPOSE, current, need, rowFor, start, handleWebhookEvent };
