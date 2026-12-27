'use strict';

// An owner without a deed (VERIFY2, section 3.4 of its contract; behind home_verify_v2). Once Stripe has confirmed the claimant's ID, the
// county's owner of record is asked for the claimed address and compared with the name on that ID. A match starts a 7-day wait: the
// people at the home are told and can object, and at the end an hourly job approves the claim with every check a reviewer's approval makes
// (complete_home_owner_check). Everything else goes to a person, as today. Kept: matched or not, the service and the date. Never a name.

const db = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const verificationAge = require('../../utils/verificationAge');
const titleProvider = require('./titleProvider');
const { compareOwner } = require('./names');
const { sameHome } = require('../fastCheck/billCheck');

const WAIT_DAYS = 7;
const ASK_AGAIN_MS = 60 * 60 * 1000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CLAIM = 'id, home_id, claimant_user_id, claim_type, state, claim_phase_v2, terminal_reason, merged_into_claim_id, expires_at, '
  + 'method, identity_status, owner_check_state, owner_check_title, owner_check_opens_at, owner_check_told_at, owner_check_objected_at, created_at';
const REFUSALS = Object.freeze({
  OWNER_NOTICE_INVALID: [400, 'Check your answer and try again.'],
  OWNER_NOTICE_NOT_FOUND: [404, 'This isn\'t here any more.'],
  OWNER_NOTICE_RETRY: [503, 'Couldn\'t reach Pantopus. Nothing was changed. Please try again.'],
});
function failure(code) {
  const known = Object.hasOwn(REFUSALS, code) ? code : 'OWNER_NOTICE_RETRY';
  const [status, message] = REFUSALS[known];
  return Object.assign(new Error(message), { code: known, status });
}
const v2On = (user) => require('../homeVerifyV2').isOn(user);
/** Is an owner's ID check offered here? Only where the county's record can be asked too: without it every owner still needs a document. */
const idOffered = () => require('../homeClaimIdentityService').config().available && Boolean(titleProvider.provider());
const fastCheck = () => require('../homeFastCheckService');

async function read(query) {
  const { data, error } = await query;
  if (error) throw new Error(error.message);
  return data;
}
async function rpc(name, args) {
  const { data, error } = await db.rpc(name, args);
  if (error || !data || typeof data !== 'object') throw new Error(`${name}: ${error?.message || 'no result'}`);
  return data;
}
const claimById = (id) => read(db.from('HomeOwnershipClaim').select(CLAIM).eq('id', id).maybeSingle());

/** Today's lookups so far, failed ones too, against HOME_TITLE_DAILY_MAX (default 100). Unreadable counts as reached. */
async function ceilingReached() {
  const max = Number.parseInt(process.env.HOME_TITLE_DAILY_MAX || '100', 10);
  const start = new Date();
  start.setUTCHours(0, 0, 0, 0);
  const { count, error } = await db.from('AddressVerificationEvent').select('id', { count: 'exact', head: true })
    .eq('event_type', 'fast_check').eq('provider', 'title').in('status', ['pass', 'miss', 'error']).gte('created_at', start.toISOString());
  return Boolean(error) || (count || 0) >= (Number.isFinite(max) && max >= 0 ? max : 100);
}

/**
 * 'matched', 'no_match' or 'unavailable' for the person on this claim's confirmed ID and the home it is about. A name alone can belong to
 * someone else, so a match also needs the ID to show this home, or a middle name that agrees with the record's.
 */
async function askTitle(claim) {
  if (!titleProvider.provider() || await ceilingReached()) return { title: 'unavailable', asked: false };
  try {
    const [home, person] = await Promise.all([
      read(db.from('Home').select('address, address2, city, state, zipcode').eq('id', claim.home_id).maybeSingle()),
      require('../homeClaimIdentityService').verifiedPerson(claim.id),
    ]);
    if (!home || !person) return { title: 'unavailable', asked: false };
    const { match, middle } = compareOwner(await titleProvider.ownersOf(home), person);
    return { title: match && (middle || person.places.some((place) => sameHome(place, home))) ? 'matched' : 'no_match', asked: true };
  } catch (error) {
    logger.warn('owner_check.title_unavailable', { claim_id: claim.id, error: error.message });
    return { title: 'unavailable', asked: true };
  }
}

/** Does the address watch hold this person or home (a high level, an open case)? Unreadable counts as held. */
async function held(claim) {
  try {
    if (await require('../addressValidation/addressReviewService').watchHolds(claim.home_id, claim.claimant_user_id)) return true;
    const watch = await require('../../utils/homeSecurityPolicy').assessAddressWatch({ homeId: claim.home_id, userId: claim.claimant_user_id });
    return watch.level === 'high';
  } catch (_) { return true; }
}

const running = new Map();
const lastTry = new Map(); // claim id → when the service last couldn't answer, in this process
/**
 * Ask the record about a claim whose ID is confirmed, once. Does nothing with the switch off for the claimant, for another kind of claim,
 * or when it was already answered. One lookup at a time per claim in this process; the database keeps the first answer.
 */
function run(claimId) {
  if (!UUID.test(claimId || '')) return Promise.resolve(null);
  if (!running.has(claimId)) {
    running.set(claimId, runOnce(claimId).catch((error) => {
      logger.warn('owner_check.failed', { claim_id: claimId, error: error.message });
      return null;
    }).finally(() => running.delete(claimId)));
  }
  return running.get(claimId);
}
async function runOnce(claimId) {
  const claim = await claimById(claimId);
  if (!claim || claim.claim_type !== 'owner' || claim.identity_status !== 'verified'
    || !require('../homeClaimRoutingService').isOpenForReview(claim)
    || (claim.owner_check_state && claim.owner_check_title !== 'unavailable') || !(await v2On(claim.claimant_user_id))) return null;
  const now = Date.now();
  for (const [id, at] of lastTry) if (now - at > ASK_AGAIN_MS) lastTry.delete(id);
  if (lastTry.has(claimId)) return null;
  const { title, asked } = await askTitle(claim);
  if (asked) void fastCheck().countTry('title', { matched: 'pass', no_match: 'miss', unavailable: 'error' }[title]);
  if (title === 'unavailable') {
    lastTry.set(claimId, now);
    // Already saved as unavailable: writing it again would only change the claim under a reviewer who has it open.
    if (claim.owner_check_state) return null;
  }
  const result = await rpc('record_home_owner_check', { p_claim_id: claimId, p_user_id: claim.claimant_user_id,
    p_provider: titleProvider.provider(), p_title: title, p_wait_days: WAIT_DAYS, p_hold: title === 'matched' ? await held(claim) : false });
  if (result.ok !== true) return null;
  logger.info('owner_check.recorded', { claim_id: claimId, title, state: result.state });
  if (result.started === true) await tellHome({ id: claimId, home_id: claim.home_id, claimant_user_id: claim.claimant_user_id, owner_check_opens_at: result.opensAt });
  return result;
}

const dateWords = (iso) => new Intl.DateTimeFormat('en-US', { month: 'long', day: 'numeric', timeZone: 'America/Los_Angeles' }).format(new Date(iso));
async function lineOf(homeId) {
  const home = await read(db.from('Home').select('address, address2').eq('id', homeId).maybeSingle()).catch(() => null);
  return [home?.address, home?.address2].map((part) => String(part || '').trim()).filter(Boolean).join(' ') || 'your home';
}
/** Send one notice. False when it couldn't be saved; one that was sent before counts as sent. */
async function tell(input) {
  try { await require('../notificationService').createNotification({ ...input, orThrow: true }); return true; }
  catch (error) { logger.warn('owner_check.notice_failed', { type: input.type, error: error.message }); return false; }
}

/** Other adults with current access to the home: who is told, and who may object (object_home_owner_check checks the same). */
async function othersAt(homeId, exceptId) {
  const now = Date.now();
  const rows = await read(db.from('HomeOccupancy').select('user_id, age_band, start_at, end_at, access_start_at, access_end_at')
    .eq('home_id', homeId).eq('is_active', true).eq('verification_status', 'verified').neq('user_id', exceptId));
  const from = (value) => !value || Date.parse(value) <= now;
  const until = (value) => !value || Date.parse(value) > now;
  return (rows || []).filter((row) => (!row.age_band || row.age_band === 'adult') && from(row.start_at) && from(row.access_start_at)
    && until(row.end_at) && until(row.access_end_at)).map((row) => row.user_id);
}

/**
 * Tell the people at the home that the days have started, once each. The days count from when they were all told, so a notice that couldn't
 * be sent is tried again by the hourly job and nobody gets a shorter time to object. Someone who joins the home later is told then.
 * No notice says who anyone is. Returns false when somebody couldn't be told.
 */
async function tellHome(claim) {
  try {
    const [address, others] = await Promise.all([lineOf(claim.home_id), othersAt(claim.home_id, claim.claimant_user_id)]);
    const opens = claim.owner_check_told_at ? claim.owner_check_opens_at
      : new Date(Math.max(Date.parse(claim.owner_check_opens_at), Date.now() + WAIT_DAYS * 24 * 60 * 60 * 1000)).toISOString();
    const sent = await Promise.all(others.map((userId) => tell({ userId, type: 'home_owner_waiting', title: 'Someone confirmed they own your home',
      body: `Their ID matches the county's owner of record for ${address}. Their owner tools open on ${dateWords(opens)}. Tell us if that isn't right.`,
      icon: '🏠', link: `/homes/${claim.home_id}/owner-notice?claim=${claim.id}`, metadata: { home_id: claim.home_id, claim_id: claim.id },
      idempotencyKey: `home-owner-waiting:${claim.id}` })));
    if (!sent.every(Boolean)) return false;
    if (!claim.owner_check_told_at) await rpc('mark_home_owner_check_told', { p_claim_id: claim.id, p_wait_days: WAIT_DAYS });
    return true;
  } catch (error) {
    logger.warn('owner_check.home_not_told', { claim_id: claim.id, error: error.message });
    return false;
  }
}

/** What the claimant sees (contract 3.1 `owner`). It never says whether anyone else is at the home. */
function view(claim, { identity = null, documents = 0 } = {}) {
  const base = { claim_id: claim.id, id_check_available: idOffered(), opens_at: null,
    title: claim.owner_check_title || null, needs_document: false };
  if (claim.state === 'approved' || claim.owner_check_state === 'confirmed') return { ...base, state: 'confirmed' };
  if (claim.owner_check_state === 'waiting') return { ...base, state: 'waiting', opens_at: claim.owner_check_opens_at };
  if (claim.owner_check_state === 'person_review') return { ...base, state: 'person_review', needs_document: base.title !== 'matched' && documents === 0 };
  if (claim.identity_status === 'verified' || identity === 'verified') return { ...base, state: 'checking_title' };
  if (identity === 'processing') return { ...base, state: 'id_processing' };
  // A document sent before the ID check waits for a person as it does today; the ID is still asked for.
  return { ...base, state: 'id_needed' };
}

/** The claimant's own open owner claim at this home as `owner`, `can_start` when they say they own it with none open, else null. */
async function forPerson({ homeId, userId, saysOwner }) {
  const [claims, owned] = await Promise.all([
    read(db.from('HomeOwnershipClaim').select(CLAIM).eq('home_id', homeId).eq('claimant_user_id', userId).eq('claim_type', 'owner')
      .order('created_at', { ascending: false }).limit(5)),
    read(db.from('HomeOwner').select('owner_status').eq('home_id', homeId).eq('subject_type', 'user').eq('subject_id', userId)
      .in('owner_status', ['verified', 'pending'])),
  ]);
  const open = (claims || []).find((claim) => require('../homeClaimRoutingService').isOpenForReview(claim));
  // Someone who said "I own it" while adding the home is a member there with a pending ownership row.
  if (owned?.some((row) => row.owner_status === 'verified')) {
    return { claim_id: claims?.[0]?.id || null, state: 'confirmed', id_check_available: false, opens_at: null, title: null, needs_document: false };
  }
  if (!open) {
    return saysOwner || owned?.length ? { claim_id: null, state: 'can_start', opens_at: null, title: null, needs_document: false,
      id_check_available: idOffered() } : null;
  }
  return viewOf(open);
}

/** `view` with the ID check's stage and whether a document is in, read for this claim. */
async function viewOf(claim) {
  const rows = await read(db.from('HomeVerificationEvidence').select('evidence_type, provider, status, metadata, created_at').eq('claim_id', claim.id)
    .order('created_at', { ascending: false }));
  const check = (rows || []).find((row) => row.evidence_type === 'idv' && row.provider === 'stripe_identity');
  return view(claim, { identity: check?.metadata?.check_status || null,
    documents: (rows || []).filter((row) => !['idv', 'title_match'].includes(row.evidence_type) && row.status !== 'failed').length });
}

/** `owner` for each of a person's own open owner claims, by claim id, with the switch on for them; an empty Map otherwise. */
async function forClaims({ user, claimIds }) {
  const found = new Map();
  try {
    if (!claimIds.length || !(await v2On(user))) return found;
    const rows = await read(db.from('HomeOwnershipClaim').select(CLAIM).in('id', claimIds.slice(0, 50)).eq('claimant_user_id', user.id).eq('claim_type', 'owner'));
    await Promise.all((rows || []).map(async (claim) => { found.set(claim.id, await viewOf(claim)); }));
  } catch (error) {
    logger.warn('owner_check.list_failed', { error: error.message });
    found.clear();
  }
  return found;
}

/**
 * For the claim's identity-check answers with the switch on: after a confirmed ID, give the record a few seconds to answer, then say where
 * the claim stands. Null with the switch off, for a residency claim, or when it can't be read (the answer is then today's).
 */
async function afterIdentity({ claimId, user, waitMs = 6000 }) {
  try {
    if (!(await v2On(user))) return null;
    let claim = await claimById(claimId);
    if (!claim || claim.claim_type !== 'owner' || claim.claimant_user_id !== user.id) return null;
    if (claim.identity_status === 'verified' && (!claim.owner_check_state || claim.owner_check_title === 'unavailable')) {
      let timer;
      await Promise.race([run(claimId), new Promise((resolve) => { timer = setTimeout(resolve, waitMs); })]);
      clearTimeout(timer);
      claim = await claimById(claimId);
    }
    return claim ? await viewOf(claim) : null;
  } catch (error) {
    logger.warn('owner_check.view_failed', { claim_id: claimId, error: error.message });
    return null;
  }
}

// ── The people at the home ────────────────────────────────────────────────────────────────────────────────────────

/** GET owner-notice, for someone else with access to the home. */
async function notice({ homeId, claimId, userId }) {
  if (![homeId, claimId, userId].every((id) => UUID.test(id || ''))) throw failure('OWNER_NOTICE_NOT_FOUND');
  let claim; let others;
  try {
    claim = await claimById(claimId);
    others = claim ? await othersAt(homeId, claim.claimant_user_id) : [];
  } catch (_) { throw failure('OWNER_NOTICE_RETRY'); }
  // A claim that was withdrawn or decided keeps no wait to answer.
  if (!claim || claim.home_id !== homeId || !claim.owner_check_state || !others.includes(userId)) throw failure('OWNER_NOTICE_NOT_FOUND');
  const open = require('../homeClaimRoutingService').isOpenForReview(claim);
  // 'objected' is the contract's name for "a person has it now", for whatever reason: it must not tell someone else at the home that
  // there was an objection, or they would know whose.
  const state = !open ? 'closed' : claim.owner_check_state === 'waiting' ? 'waiting' : 'objected';
  return { state, opens_at: state === 'waiting' ? claim.owner_check_opens_at : null };
}

/** POST objection: the wait stops and a person at Pantopus decides. Answers the same however often it is sent. */
async function object({ homeId, claimId, userId, reason, note = null }) {
  if (![homeId, claimId, userId].every((id) => UUID.test(id || ''))) throw failure('OWNER_NOTICE_NOT_FOUND');
  let result;
  try {
    result = await rpc('object_home_owner_check', { p_home_id: homeId, p_claim_id: claimId, p_actor_id: userId, p_reason: reason, p_note: note });
  } catch (_) { throw failure('OWNER_NOTICE_RETRY'); }
  if (result.ok !== true) throw failure(result.code);
  if (result.stopped === true) {
    logger.info('owner_check.stopped', { claim_id: claimId, case_id: result.caseId });
    const home = await read(db.from('Home').select('city, state').eq('id', homeId).maybeSingle()).catch(() => null);
    require('../adminAlerts').notifyOwnerObjection({ caseId: result.caseId, home }).catch(() => {});
    await tell({ userId: result.claimantId, type: 'home_owner_check_person', title: 'A person is looking at your claim', icon: '🏠',
      body: `A person at Pantopus is looking at your claim to own ${await lineOf(homeId)}. We'll tell you when it's done.`,
      link: `/homes/${homeId}/dashboard`, metadata: { home_id: homeId, claim_id: claimId }, idempotencyKey: `home-owner-check-person:${claimId}` });
  }
  return { received: true };
}

// ── The end of the wait (hourly job) ──────────────────────────────────────────────────────────────────────────────

/**
 * The hourly job: tell anyone at the home who hasn't been told, then approve the waits that ran out. Nothing happens for a claimant the
 * switch is off for. Before an approval the address watch is asked again, and the database checks every other condition again.
 */
async function completeDue({ now = new Date(), limit = 500 } = {}) {
  const counts = { waiting: 0, due: 0, approved: 0, person_review: 0, failed: 0 };
  const rows = await read(db.from('HomeOwnershipClaim').select('id, home_id, claimant_user_id, owner_check_opens_at, owner_check_told_at')
    .eq('owner_check_state', 'waiting').eq('terminal_reason', 'none').order('owner_check_opens_at', { ascending: true }).limit(limit));
  for (const row of rows || []) {
    if (!(await v2On(row.claimant_user_id))) continue;
    counts.waiting += 1;
    const told = await tellHome(row);
    if (!told || !row.owner_check_told_at || Date.parse(row.owner_check_opens_at) > now.getTime()) {
      if (!told) counts.failed += 1;
      continue;
    }
    counts.due += 1;
    try {
      const result = await rpc('complete_home_owner_check', { p_claim_id: row.id, p_validity_days: verificationAge.validityDays(), p_hold: await held(row) });
      if (result.result === 'approved') {
        counts.approved += 1;
        await require('../notificationService').notifyOwnershipClaimApproved({ userId: row.claimant_user_id, homeId: row.home_id,
          homeName: await lineOf(row.home_id), claimId: row.id, claimType: 'owner', note: null });
      } else if (result.result === 'person_review') {
        counts.person_review += 1;
        logger.info('owner_check.to_person', { claim_id: row.id, reason: result.reason || 'changed' });
        const home = await read(db.from('Home').select('city, state').eq('id', row.home_id).maybeSingle()).catch(() => null);
        require('../adminAlerts').notifyClaimToReview({ claim: { id: row.id, claim_type: 'owner', home_id: row.home_id }, home, claimantUserId: row.claimant_user_id }).catch(() => {});
      }
    } catch (error) {
      counts.failed += 1;
      logger.warn('owner_check.complete_failed', { claim_id: row.id, error: error.message });
    }
  }
  return counts;
}

function sendError(res, error) {
  const safe = error && Object.hasOwn(REFUSALS, error.code) ? error : failure('OWNER_NOTICE_RETRY');
  return res.status(safe.status).json({ code: safe.code, error: safe.message });
}

module.exports = { run, forPerson, forClaims, afterIdentity, notice, object, completeDue, sendError, WAIT_DAYS };
