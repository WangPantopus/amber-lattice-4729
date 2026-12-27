'use strict';

// Confirm a home without documents (VERIFY2; the founder approved it on 2026-12-24). Everything is behind one FeatureFlag row,
// home_verify_v2, off for everyone until the founder turns it on. It adds to the fast checks (services/homeFastCheckService.js):
//   options    GET /api/homes/:id/verify-options?v=2: the ID check, the owner's state, what has passed, night and sale questions
//   evidence   HomeOccupancy.verify_checks: each kind of check that passed here and when, beside the one kind the Verified mark shows
//   night      a location mark is confirmed only by a match on another night (9 PM to 6 AM at the home)
//   sale       after the county records a sale, someone verified before it is asked if they still live there
// With the switch off for a person nothing here runs, and the older answers are what they were.

const db = require('../config/supabaseAdmin');
const logger = require('../utils/logger');
const featureFlagService = require('./featureFlagService');

const FLAG = 'home_verify_v2';
const DAY_MS = 24 * 60 * 60 * 1000;
const NIGHT = { from: 21, to: 6 };
const ORDER = Object.freeze(['phone', 'id', 'location', 'document', 'landlord', 'mail']);
const EVIDENCE_KINDS = Object.freeze(['phone', 'id', 'location', 'document']);
const SALE_ANSWER_DAYS = 30;
const NIGHT_DUE_DAYS = 14;
const SALE_LOOKBACK_DAYS = 2 * 365;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Is the switch on for this person (a user id or { id, role })? Unreadable counts as off. */
const isOn = (user) => featureFlagService.isFeatureEnabled(FLAG, user).catch(() => false);
const fastCheck = () => require('./homeFastCheckService');

// ── What has passed ───────────────────────────────────────────────────────────────────────────────────────────────

async function readChecks(occupancyId) {
  const { data, error } = await db.from('HomeOccupancy').select('verify_checks').eq('id', occupancyId).maybeSingle();
  if (error) throw new Error(error.message);
  return (data && data.verify_checks) || {};
}
/** Set (or with null clear) one entry of verify_checks. */
async function setCheck({ occupancyId, userId, key, value }) {
  const { data, error } = await db.rpc('set_home_verify_check', { p_occupancy_id: occupancyId, p_user_id: userId, p_key: key, p_value: value });
  if (error || !data || data.ok !== true) throw new Error(`verify check ${key} not saved: ${error?.message || data?.code || 'no result'}`);
  return data.checks;
}

/**
 * A check of this kind passed. The first one marks the claim Verified, as today; while a mark stands, another kind is added to what has
 * passed and the mark keeps the kind it shows. Never undoes a standing mark. A location mark still waiting for its night gives way to any
 * other check, so it can't lapse for someone who has since passed by phone, ID or bill. `night`: this location match confirms.
 */
async function passed({ occupancy, kind, refHash = null, now = new Date(), night = false }) {
  const { fastCheckStands } = require('../utils/homePermissions');
  const service = fastCheck();
  const standing = fastCheckStands(occupancy, now.getTime());
  const waitsForNight = standing && occupancy.fast_check_kind === 'location' && !occupancy.fast_check_confirmed_at;
  if (!standing || occupancy.fast_check_kind === kind || (waitsForNight && kind !== 'location')) {
    if (!standing || kind !== 'location') await service.markFastCheck({ occupancyId: occupancy.id, kind, refHash, now });
  } else if (kind === 'phone' && refHash) {
    // One number still answers for one account when the mark shows another kind.
    const { error } = await db.from('HomeOccupancy').update({ fast_check_ref_hash: refHash }).eq('id', occupancy.id);
    if (error) throw new service.FastCheckError(error.code === '23505' ? 'PHONE_IN_USE' : 'FAST_CHECK_UNAVAILABLE');
  }
  try {
    const { validityDays } = require('../utils/verificationAge');
    const confirmed = kind !== 'location' || night;
    const until = now.getTime() + (confirmed ? validityDays() : NIGHT_DUE_DAYS) * DAY_MS;
    await setCheck({ occupancyId: occupancy.id, userId: occupancy.user_id, key: kind, value: { at: now.toISOString(), expires_at: new Date(until).toISOString(),
      ...(kind === 'location' && night ? { night_at: now.toISOString() } : {}), ...(kind === 'phone' && refHash ? { ref: refHash } : {}) } });
  } catch (error) {
    logger.warn('home_verify.evidence_not_saved', { kind, error: error.message });
  }
}

/**
 * A bill a person at Pantopus turned down, or its owner took back: it no longer counts. `hadMark`: the bill's own mark was just taken off;
 * a phone or ID check that still stands carries it then, unless a card reported here holds the person. Does nothing for someone with no
 * kept checks (the switch was never on for them).
 */
async function dropped({ homeId, userId, kind, hadMark = false }) {
  try {
    const { data: row } = await db.from('HomeOccupancy').select('id, user_id, fast_check_kind, verify_checks').eq('home_id', homeId).eq('user_id', userId).maybeSingle();
    if (!row || !row.verify_checks || !row.verify_checks[kind]) return;
    const checks = await setCheck({ occupancyId: row.id, userId, key: kind, value: null });
    if (!hadMark || row.fast_check_kind || await require('./addressValidation/addressReviewService').postcardReportOpen(homeId, userId)) return;
    const other = ['id', 'phone'].find((name) => checks[name] && Date.parse(checks[name].expires_at) > Date.now());
    if (other) await fastCheck().markFastCheck({ occupancyId: row.id, kind: other, refHash: checks[other].ref || null, now: new Date(checks[other].at) });
  } catch (error) {
    logger.warn('home_verify.drop_failed', { kind, error: error.message });
  }
}

/** A mark taken off for a reported card or an unanswered sale takes every kept check with it, so none can bring it back. */
async function forget({ homeId, userId }) {
  const { data: row } = await db.from('HomeOccupancy').select('id, verify_checks').eq('home_id', homeId).eq('user_id', userId).maybeSingle();
  for (const kind of [...EVIDENCE_KINDS, 'id_session']) {
    // eslint-disable-next-line no-await-in-loop
    if (row && row.verify_checks && row.verify_checks[kind]) await setCheck({ occupancyId: row.id, userId, key: kind, value: null });
  }
}

/** The kinds that have passed and still count, oldest first: verify_checks, and a mark from before the switch was on. */
function evidenceOf(occupancy, checks, now = Date.now()) {
  const { fastCheckStands } = require('../utils/homePermissions');
  const found = new Map();
  for (const kind of EVIDENCE_KINDS) {
    const entry = checks[kind];
    if (entry && Date.parse(entry.expires_at) > now) found.set(kind, entry.at);
  }
  if (occupancy && fastCheckStands(occupancy, now) && !found.has(occupancy.fast_check_kind)) found.set(occupancy.fast_check_kind, occupancy.fast_check_at);
  return [...found].map(([kind, at]) => ({ kind, at })).sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
}

// ── Nights ────────────────────────────────────────────────────────────────────────────────────────────────────────

function hourIn(timeZone, at) {
  return Number(new Intl.DateTimeFormat('en-US', { timeZone, hour: 'numeric', hourCycle: 'h23' }).format(new Date(at)));
}
const dayIn = (timeZone, at) => new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(at));
/** The date a night belongs to: 1 AM is still the night before. By the clock on the wall, so a clock change doesn't move it. */
function nightOf(timeZone, at) {
  const day = dayIn(timeZone, at);
  if (hourIn(timeZone, at) >= NIGHT.to) return day;
  return new Date(Date.parse(`${day}T12:00:00Z`) - DAY_MS).toISOString().slice(0, 10);
}
/** Is this a night reading on a later night (or day) than the first match? */
function confirmsAtNight({ timeZone, firstAt, now = Date.now() }) {
  const hour = hourIn(timeZone, now);
  return (hour >= NIGHT.from || hour < NIGHT.to) && nightOf(timeZone, now) > nightOf(timeZone, firstAt);
}

async function timeZoneOf(homeId) {
  const { inferTimezone } = require('./context/locationResolver');
  const { data } = await db.from('Home').select('map_center_lat, map_center_lng').eq('id', homeId).maybeSingle();
  return (data && inferTimezone(Number(data.map_center_lat), Number(data.map_center_lng), null)) || 'America/Los_Angeles';
}

// ── GET verify-options?v=2 ────────────────────────────────────────────────────────────────────────────────────────

/** Today's answer, or with the switch on for the person the version 2 answer built on it. Throws what verifyOptions throws. */
async function options({ homeId, user, platform = null }) {
  const service = fastCheck();
  const [on, claimsOn] = await Promise.all([isOn(user), service.flagOn(service.FLAGS.claim, user)]);
  if (!on || !claimsOn) return service.verifyOptions({ homeId, user, platform });
  let base;
  try {
    base = await service.verifyOptions({ homeId, user, platform, withId: true });
  } catch (error) {
    // Someone who claims to own a home another person added has no place in it yet: only where their claim stands.
    const owner = error.code === 'HOME_NOT_FOUND' && UUID.test(homeId || '')
      ? await require('./ownerCheck').forPerson({ homeId, userId: user.id, saysOwner: false }).catch(() => null) : null;
    if (!owner) throw error;
    return { home_id: homeId, version: 2, level: 'none', fast: null, options: [], primary: null, evidence: [], night_check: null, sale_question: null,
      owner, short_add_home: false, postcard_scan: false, verified_by: null, verified_at: null, needs_mail: false };
  }
  const { data: occupancy, error } = await db.from('HomeOccupancy').select(`id, home_id, user_id, role, role_base, is_active, verification_status,
    verification_source, verified_at, fast_check_kind, fast_check_at, fast_check_expires_at, fast_check_recheck_due_at, fast_check_confirmed_at,
    verify_checks`).eq('home_id', homeId).eq('user_id', user.id).eq('is_active', true).maybeSingle();
  if (error) throw new service.FastCheckError('FAST_CHECK_UNAVAILABLE');
  const checks = (occupancy && occupancy.verify_checks) || {};
  const order = (option) => ORDER.indexOf(option.id);
  const list = base.options.slice().sort((a, b) => order(a) - order(b));
  const recheck = base.fast && base.fast.kind === 'location' ? base.fast.recheck_due_at : null;
  const saysOwner = occupancy && [occupancy.role, occupancy.role_base].includes('owner');
  let owner = null;
  try {
    owner = await require('./ownerCheck').forPerson({ homeId, userId: user.id, saysOwner });
  } catch (err) {
    logger.warn('home_verify.owner_unavailable', { home_id: homeId, error: err.message });
  }
  // Asked until it is answered, and after "I still live here" at the fast level until a check has passed since.
  const sale = checks.sale && !checks.sale.closed_at && !(checks.sale.answered_at && (confirmedAt(occupancy) || 0) >= Date.parse(checks.sale.asked_at))
    ? checks.sale : null;
  return {
    ...base,
    version: 2,
    options: list,
    primary: (list.find((option) => EVIDENCE_KINDS.includes(option.id) && option.available) || {}).id || null,
    evidence: evidenceOf(occupancy, checks),
    night_check: recheck ? { due_at: recheck, from_hour: NIGHT.from, to_hour: NIGHT.to, time_zone: await timeZoneOf(homeId) } : null,
    sale_question: sale ? { sale_date: sale.date, answer_by: new Date(Date.parse(sale.asked_at) + SALE_ANSWER_DAYS * DAY_MS).toISOString(),
      answer: sale.answered_at ? 'still_here' : null } : null,
    owner,
  };
}

// ── After a recorded sale ─────────────────────────────────────────────────────────────────────────────────────────

const OCCUPANCY = `id, home_id, user_id, role, role_base, age_band, is_active, verification_status, verification_source, verified_at,
  fast_check_kind, fast_check_at, fast_check_expires_at, fast_check_recheck_due_at, fast_check_confirmed_at, verify_checks`;
const PROOF_SOURCES = ['address', 'legacy'];
const monthDay = (date) => new Intl.DateTimeFormat('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${date}T12:00:00Z`));

/** The last real sale on the home's own copy of its county record, 'YYYY-MM-DD', or null. A transfer with no price isn't one. */
function recordedSale(home, now = Date.now()) {
  const copy = home && home.niche_data && home.niche_data.property_record;
  const facts = copy && copy.facts;
  const date = facts && typeof facts.sale_date === 'string' ? facts.sale_date.slice(0, 10) : null;
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !(Number(facts.sale_price) > 0) || Number(facts.sale_parcels) > 1) return null;
  const at = Date.parse(`${date}T12:00:00Z`);
  return at <= now + DAY_MS && at >= now - SALE_LOOKBACK_DAYS * DAY_MS ? date : null;
}
/** When this person was last shown to live here: the proof, the mark, any check that passed. */
function confirmedAt(occupancy) {
  const checks = occupancy.verify_checks || {};
  const times = [PROOF_SOURCES.includes(occupancy.verification_source) ? occupancy.verified_at : null, occupancy.fast_check_at,
    ...EVIDENCE_KINDS.map((kind) => checks[kind] && checks[kind].at)].map((value) => Date.parse(value)).filter(Number.isFinite);
  return times.length ? Math.max(...times) : null;
}

/** The daily pass: ask people verified before a sale the county has since recorded, and settle questions nobody answered. */
async function askAfterSales({ now = new Date(), pageSize = 500 } = {}) {
  const counts = { asked: 0, ended: 0, to_person: 0 };
  // Nothing is read while the switch is off for everyone.
  const flag = await featureFlagService.getFlag(FLAG);
  if (!flag || !(flag.enabled_globally || flag.enabled_for_internal_team || (flag.beta_user_ids || []).length)) return counts;
  const { fastCheckStands } = require('../utils/homePermissions');
  let after = null;
  for (;;) {
    let query = db.from('HomeOccupancy').select(`${OCCUPANCY}, home:Home!inner(id, address, city, state, niche_data)`).eq('is_active', true)
      .eq('verification_status', 'verified').order('id', { ascending: true }).limit(pageSize);
    if (after) query = query.gt('id', after);
    const { data, error } = await query;
    if (error) throw new Error(`sale questions: ${error.message}`);
    for (const row of data || []) {
      const proven = PROOF_SOURCES.includes(row.verification_source);
      const fast = fastCheckStands(row, now.getTime());
      if ((!proven && !fast) || (row.age_band && row.age_band !== 'adult')) continue;
      const sale = (row.verify_checks || {}).sale || null;
      const recorded = recordedSale(row.home, now.getTime());
      const due = sale && !sale.closed_at && Date.parse(sale.asked_at) + SALE_ANSWER_DAYS * DAY_MS <= now.getTime();
      const confirmed = confirmedAt(row);
      const askNow = recorded && (!sale || sale.date !== recorded) && confirmed && confirmed < Date.parse(`${recorded}T00:00:00Z`);
      if (!due && !askNow) continue;
      if (!(await isOn(row.user_id))) continue;
      try {
        if (askNow) { await ask({ row, date: recorded, now }); counts.asked += 1; }
        else counts[await settle({ row, sale, proven, confirmed, now })] += 1;
      } catch (err) {
        logger.warn('home_verify.sale_failed', { home_id: row.home_id, error: err.message });
      }
    }
    if (!data || data.length < pageSize) return counts;
    after = data[data.length - 1].id;
  }
}

async function ask({ row, date, now }) {
  await setCheck({ occupancyId: row.id, userId: row.user_id, key: 'sale', value: { date, asked_at: now.toISOString() } });
  await require('./notificationService').createNotification({ userId: row.user_id, type: 'home_sale_question', title: 'Do you still live here?',
    body: `County records show ${row.home.address || 'your home'} was sold on ${monthDay(date)}. Tell us if you still live there.`, icon: '🏠',
    link: `/homes/${row.home_id}/dashboard`, metadata: { home_id: row.home_id }, idempotencyKey: `home-sale-question:${row.id}:${date}` });
}

/** Thirty days on: a mark with no check since the sale ends. Someone who proved the address keeps everything, and an admin looks. */
async function settle({ row, sale, proven, confirmed, now }) {
  const close = () => setCheck({ occupancyId: row.id, userId: row.user_id, key: 'sale', value: { ...sale, closed_at: now.toISOString() } });
  if (proven) {
    if (!sale.answered_at) {
      const { error } = await db.from('AddressReviewCase').insert({ home_id: row.home_id, user_id: row.user_id, verdict_status: 'SALE_RECORDED',
        reasons: [{ code: 'SALE_NOT_ANSWERED', sale_date: sale.date, asked_at: sale.asked_at }], trigger: 'sale_recorded', status: 'open' });
      if (error) throw new Error(error.message);
    }
    await close();
    return 'to_person';
  }
  if (confirmed < Date.parse(sale.asked_at)) {
    await fastCheck().clearFastCheck({ homeId: row.home_id, userId: row.user_id });
    await forget({ homeId: row.home_id, userId: row.user_id });
  }
  await close();
  return 'ended';
}

/** POST sale-answer. 'still_here' at the fast level asks for one check since the question; 'moved_out' only opens the leave step. */
async function answerSale({ homeId, user, answer }) {
  const service = fastCheck();
  if (!UUID.test(homeId || '') || !UUID.test(user?.id || '')) throw new service.FastCheckError('HOME_NOT_FOUND');
  const { data: row, error } = await db.from('HomeOccupancy').select(OCCUPANCY).eq('home_id', homeId).eq('user_id', user.id).eq('is_active', true).maybeSingle();
  if (error) throw new service.FastCheckError('FAST_CHECK_UNAVAILABLE');
  const sale = row && row.verify_checks && row.verify_checks.sale;
  if (!sale) throw new service.FastCheckError('HOME_NOT_FOUND');
  if (answer === 'moved_out') return { leave: true, level: await service.levelFor(homeId, user.id), needs_check: false };
  const proven = PROOF_SOURCES.includes(row.verification_source);
  const checked = (confirmedAt(row) || 0) >= Date.parse(sale.asked_at);
  try {
    if (!sale.answered_at) {
      const at = new Date().toISOString();
      await setCheck({ occupancyId: row.id, userId: user.id, key: 'sale', value: { ...sale, answered_at: at, ...(proven || checked ? { closed_at: at } : {}) } });
    }
  } catch (_) { throw new service.FastCheckError('FAST_CHECK_UNAVAILABLE'); }
  return { leave: false, level: await service.levelFor(homeId, user.id), needs_check: !proven && !checked };
}

module.exports = { FLAG, ORDER, NIGHT, isOn, options, passed, dropped, forget, readChecks, setCheck, evidenceOf, confirmsAtNight, recordedSale, askAfterSales, answerSale };
