'use strict';

// Fast check by ID, for someone who lives at a home (VERIFY2, behind home_verify_v2). Stripe Identity takes a photo of the ID and a selfie;
// when it confirms them, the name on the ID must fit the account's and its address must be this home's, unit included. A pass marks the
// claim Verified (kind 'id'). Every result is read from Stripe itself, when the person comes back or by its webhook; nothing an app reports
// counts. Kept on the occupancy (verify_checks.id_session): the session's id, its state and dates. Never the name, address, birth date or
// document number. Limits: 3 sessions per person in 30 days, and FAST_CHECK_ID_DAILY_MAX (default 100) a day for everyone.

const db = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const fastCheck = require('../homeFastCheckService');
const verifyV2 = require('../homeVerifyV2');
const identity = require('../homeClaimIdentityService');
const { sameHome } = require('./billCheck');
const { words, sameFirstName } = require('../ownerCheck/names');

const { FastCheckError } = fastCheck;
const KIND = 'id';
const PURPOSE = 'home_fast_check';
const SESSION_LIMIT = 3;
const SESSION_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Today's sessions against the ceiling. Unreadable counts as reached. */
async function ceilingReached(now = Date.now()) {
  const max = Number.parseInt(process.env.FAST_CHECK_ID_DAILY_MAX || '100', 10);
  const start = new Date(now);
  start.setUTCHours(0, 0, 0, 0);
  const { count, error } = await db.from('HomeAuditLog').select('id', { count: 'exact', head: true }).eq('action', 'FAST_CHECK_TRIED')
    .eq('metadata->>kind', KIND).eq('metadata->>step', 'start').gte('created_at', start.toISOString());
  return Boolean(error) || (count || 0) >= (Number.isFinite(max) && max >= 0 ? max : 100);
}
async function overLimit(userId, now = Date.now()) {
  return (await fastCheck.triesSince({ userId, kind: KIND, step: 'start', sinceMs: now - SESSION_WINDOW_MS })).length >= SESSION_LIMIT;
}
/** Why the ID row can't be used now, or null: no Stripe key, the day's ceiling, or this person's limit. */
async function reasonFor(userId) {
  if (!identity.config().available) return 'UNAVAILABLE';
  const [limit, ceiling] = await Promise.all([overLimit(userId), ceilingReached()]);
  return limit ? 'LIMIT' : ceiling ? 'UNAVAILABLE' : null;
}

function returnUrl(platform, homeId) {
  const base = String(process.env.APP_URL || '').replace(/\/+$/, '');
  if (!/^https?:\/\//.test(base)) return undefined;
  return platform === 'web' ? `${base}/app/homes?id_check=${encodeURIComponent(homeId)}` : `${base}/identity-check/done`;
}
const mine = (session, occupancy) => session?.metadata?.purpose === PURPOSE && session.metadata.occupancy_id === occupancy.id
  && session.metadata.user_id === occupancy.user_id && session.livemode === identity.config().live;

async function retrieve(sessionId, expand = undefined) {
  try {
    return await identity.stripeClient().identity.verificationSessions.retrieve(sessionId, expand ? { expand } : undefined);
  } catch (error) {
    logger.warn('fast_check.id_read_failed', { errorType: error?.type, errorCode: error?.code });
    throw new FastCheckError('ID_CHECK_UNAVAILABLE');
  }
}
const save = (occupancy, session, state) => verifyV2.setCheck({ occupancyId: occupancy.id, userId: occupancy.user_id, key: 'id_session',
  value: { id: session.id, state, at: new Date().toISOString() } });

/** POST /api/homes/:id/fast-check/id/start → { verification_url } */
async function start({ homeId, user, platform }) {
  const occupancy = await fastCheck.admit({ homeId, user, kind: KIND, countLimit: false });
  if (occupancy.age_band && occupancy.age_band !== 'adult') throw new FastCheckError('FAST_CHECK_NEEDS_CLAIM');
  if (!identity.config().available) throw new FastCheckError('ID_CHECK_UNAVAILABLE');
  // An open session is continued: Stripe keeps the person's progress in it, and a waiting one hands out a fresh link.
  const kept = (await verifyV2.readChecks(occupancy.id).catch(() => { throw new FastCheckError('FAST_CHECK_UNAVAILABLE'); })).id_session;
  if (kept && ['started', 'try_again', 'processing'].includes(kept.state)) {
    const open = await retrieve(kept.id);
    if (mine(open, occupancy)) {
      if (open.status === 'processing') throw new FastCheckError('ID_CHECK_PROCESSING');
      if (open.status === 'requires_input' && open.url) return { verification_url: open.url };
      if (open.status === 'verified') { await settle({ occupancy, session: open }); throw new FastCheckError('ID_CHECK_PROCESSING'); }
    }
  }
  if (await overLimit(user.id)) { void fastCheck.countTry(KIND, 'refused', ['limit']); throw new FastCheckError('FAST_CHECK_LIMIT'); }
  if (await ceilingReached()) { void fastCheck.countTry(KIND, 'refused', ['daily_ceiling']); throw new FastCheckError('ID_CHECK_UNAVAILABLE'); }
  let session;
  try {
    session = await identity.stripeClient().identity.verificationSessions.create({
      type: 'document',
      options: { document: { allowed_types: ['driving_license', 'id_card'], require_live_capture: true, require_matching_selfie: true } },
      client_reference_id: occupancy.id,
      metadata: { purpose: PURPOSE, occupancy_id: occupancy.id, home_id: homeId, user_id: user.id },
      ...(returnUrl(platform, homeId) ? { return_url: returnUrl(platform, homeId) } : {}),
    });
  } catch (error) {
    logger.warn('fast_check.id_start_failed', { errorType: error?.type, errorCode: error?.code });
    void fastCheck.countTry(KIND, 'error', ['start_failed']);
    throw new FastCheckError('ID_CHECK_UNAVAILABLE');
  }
  await fastCheck.logTry({ homeId, userId: user.id, kind: KIND, step: 'start' });
  try { await save(occupancy, session, 'started'); } catch (_) { throw new FastCheckError('FAST_CHECK_UNAVAILABLE'); }
  return { verification_url: session.url };
}

/**
 * Does the ID's name fit the account's? The last names agree (either may leave out a second surname), and the first names are the same, an
 * initial, or a usual short form (Mike for Michael). Someone else in the family with their own ID doesn't pass for this account.
 */
function nameFits(outputs, account) {
  const [idLast, last, idFirst, first] = [words(outputs?.last_name), words(account.last_name), words(outputs?.first_name)[0], words(account.first_name)[0]];
  if (!idLast.length || !last.length || !idFirst || !first) return false;
  return (last.every((word) => idLast.includes(word)) || idLast.every((word) => last.includes(word))) && sameFirstName(idFirst, first);
}

/** Compare a verified session with the account and the home, once, and mark the claim when both fit. Returns 'verified' or 'no_match'. */
async function settle({ occupancy, session }) {
  const { verified_outputs: outputs } = await retrieve(session.id, ['verified_outputs']);
  const [{ data: home, error: homeError }, { data: account, error: accountError }] = await Promise.all([
    db.from('Home').select('address, address2, city, state, zipcode').eq('id', occupancy.home_id).maybeSingle(),
    db.from('User').select('id, role, first_name, last_name').eq('id', occupancy.user_id).maybeSingle(),
  ]);
  if (homeError || accountError || !home || !account) throw new FastCheckError('FAST_CHECK_UNAVAILABLE');
  const name = nameFits(outputs, account);
  const address = identity.placesOn(outputs?.address).some((place) => sameHome(place, home));
  let pass = Boolean(name && address);
  if (pass) {
    // Everything that lets someone start is asked again now: a reported card, one home per person, a claim that ended meanwhile.
    try {
      const current = await fastCheck.admit({ homeId: occupancy.home_id, user: { id: account.id, role: account.role }, kind: KIND, countLimit: false });
      await verifyV2.passed({ occupancy: current, kind: KIND });
    } catch (error) {
      if (!['FAST_CHECK_NEEDS_CLAIM', 'FAST_CHECK_ONE_HOME', 'HOME_NOT_FOUND'].includes(error.code)) throw error;
      pass = false;
    }
  }
  await save(occupancy, session, pass ? 'verified' : 'no_match');
  void fastCheck.countTry(KIND, pass ? 'pass' : 'miss', pass ? [] : [!name ? 'name' : null, !address ? 'address' : null].filter(Boolean));
  if (pass) logger.info('fast_check.id_verified', { home_id: occupancy.home_id });
  return pass ? 'verified' : 'no_match';
}

/** Read the open session again and keep where it stands. */
async function refresh(occupancy) {
  const kept = (occupancy.verify_checks || {}).id_session;
  if (!kept) return 'none';
  if (['verified', 'no_match', 'closed'].includes(kept.state)) return kept.state === 'closed' ? 'none' : kept.state;
  const session = await retrieve(kept.id);
  if (!mine(session, occupancy)) return 'none';
  if (session.status === 'verified') return settle({ occupancy, session });
  const state = session.status === 'processing' ? 'processing' : session.status === 'canceled' ? 'closed'
    : session.last_error?.code && session.last_error.code !== 'abandoned' ? 'try_again' : 'started';
  if (state !== kept.state) await save(occupancy, session, state);
  return state === 'closed' ? 'none' : state;
}
const OCCUPANCY = `id, home_id, user_id, is_active, age_band, verification_status, verification_source, fast_check_kind, fast_check_at,
  fast_check_expires_at, fast_check_recheck_due_at, fast_check_confirmed_at, verify_checks`;
const running = new Map();
/** One settle at a time per person and home in this process, so a return and a webhook together count one try. */
function refreshOnce(occupancy) {
  if (!running.has(occupancy.id)) running.set(occupancy.id, refresh(occupancy).finally(() => running.delete(occupancy.id)));
  return running.get(occupancy.id);
}

/** GET /api/homes/:id/fast-check/id → { state, level } */
async function status({ homeId, user }) {
  if (!UUID.test(homeId || '')) throw new FastCheckError('HOME_NOT_FOUND');
  const { data: occupancy, error } = await db.from('HomeOccupancy').select(OCCUPANCY).eq('home_id', homeId).eq('user_id', user.id)
    .eq('is_active', true).maybeSingle();
  if (error) throw new FastCheckError('FAST_CHECK_UNAVAILABLE');
  if (!occupancy) throw new FastCheckError('HOME_NOT_FOUND');
  // Only a claim can be marked. Someone who proved the address since, or whose claim ended, has nothing to finish here.
  const state = occupancy.verification_source === 'claim' && occupancy.verification_status === 'verified' ? await refreshOnce(occupancy) : 'none';
  return { state, level: await fastCheck.levelFor(homeId, user.id) };
}

/** A Stripe Identity webhook event for a session made here. Null for any other session, so the claims' handler takes it. */
async function handleWebhookEvent(event) {
  const object = event?.data?.object;
  if (object?.object !== 'identity.verification_session' || object.metadata?.purpose !== PURPOSE) return null;
  const { occupancy_id: id, user_id: userId } = object.metadata;
  if (!UUID.test(id || '') || !UUID.test(userId || '') || event.type === 'identity.verification_session.redacted') return { handled: false };
  const { data: occupancy, error } = await db.from('HomeOccupancy').select(OCCUPANCY).eq('id', id).eq('user_id', userId).eq('is_active', true).maybeSingle();
  if (error) throw new Error(error.message);
  if (!occupancy || occupancy.verification_source !== 'claim' || (occupancy.verify_checks || {}).id_session?.id !== object.id
    || !(await verifyV2.isOn(userId))) return { handled: false };
  return { handled: true, state: await refreshOnce(occupancy) };
}

module.exports = { start, status, reasonFor, handleWebhookEvent, nameFits, PURPOSE };
