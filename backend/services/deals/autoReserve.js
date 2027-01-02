'use strict';

/**
 * A poster's "Handle everything" (docs/product/deal-agent/17-founder-review.md, 1.4), on a switch of its own: when the time they named to compare until has come, or
 * sooner when the best bid would run out, Pantopus reserves the bid it would recommend for two hours. Only one that confirmed everything the task asks for,
 * inside their total, between 8 AM and 7 PM by their clock, one at a time and never the same one twice. After two that ran out unpaid, or one that they
 * released, it stops and asks. It
 * never pays, holds or books: that is the poster's own tap, unless they allowed one booking on a page of its own (spend/taskHold.js, 21-hiring-hold-contract.md), which is asked first here. The
 * database asks all of it again (reserve_gig_bid_by_rule).
 */

const crypto = require('crypto');
const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const { hasPermission } = require('../../utils/businessPermissions');
const gigBidList = require('../gigBidList');
const pauses = require('../ai/pauses');
const standing = require('../ai/rules');
const { isFeatureEnabled, isFeatureEnabledOrThrow } = require('../featureFlagService');
const compare = require('./compare');
const dealStore = require('./store');
const places = require('./places');
const reserve = require('./reserve');
const scope = require('./scope');
const words = require('./words');
const { dealsOn, dealsOnOrThrow, scopeOn, onNow } = require('./switches');

const SWITCH = 'deal_auto_reserve';
const NEEDS = [reserve.RESERVE, SWITCH];
const on = async (user) => await dealsOn(user) && await scopeOn(user) && (await Promise.all(NEEDS.map((name) => isFeatureEnabled(name, user)))).every(Boolean);
/** For a job: a switch that can't be read stops this run, and says nothing about the switch. */
const onOrThrow = async (user) => await dealsOnOrThrow(user) && (await Promise.all(NEEDS.map((name) => isFeatureEnabledOrThrow(name, user)))).every(Boolean);

const HOUR = 60 * 60 * 1000;
const [FROM, TO] = [8, 19];
// An instruction goes on this long after the end they named: the first reservation may run out, and the next best bid gets its turn.
const AFTER_MS = 48 * HOUR;
const MOST_UNPAID = 2;
// The round comes every two minutes and can be late: a bid that is about to run out is reserved this much before its last two whole hours begin.
const EARLY_MS = 15 * 60 * 1000;

// ─── When ──────────────────────────────────────────────────────────────────

const hourOf = (time) => time.hour + time.minute / 60 + time.second / 3600;
const at8 = (time) => time.set({ hour: FROM, minute: 0, second: 0, millisecond: 0 });
const at7 = (time) => time.set({ hour: TO, minute: 0, second: 0, millisecond: 0 });
const inHours = (ms, zone) => { const hour = hourOf(words.at(ms, zone)); return hour >= FROM && hour <= TO; };
/** This moment when it lies in the hours, else the next 8 AM. */
function nextIn(ms, zone) {
  if (inHours(ms, zone)) return ms;
  const time = words.at(ms, zone);
  return (hourOf(time) < FROM ? at8(time) : at8(time.plus({ days: 1 }))).toMillis();
}
/** This moment when it lies in the hours, else the last 7 PM before it. */
function lastIn(ms, zone) {
  if (inHours(ms, zone)) return ms;
  const time = words.at(ms, zone);
  return (hourOf(time) > TO ? at7(time) : at7(time.minus({ days: 1 }))).toMillis();
}
/** When to reserve this bid: at the end they named, or a little before it has only two whole hours left, whichever is first. Pure. */
function actAt({ until, expiresAt = null, zone }) {
  const planned = nextIn(until, zone);
  const needs = reserve.HOLD_MS + EARLY_MS;
  return expiresAt && expiresAt < planned + needs ? Math.min(planned, lastIn(expiresAt - needs, zone)) : planned;
}

// ─── One instruction ───────────────────────────────────────────────────────

/** Whether the bid says yes to everything the task asks for: the least that is reserved without its poster looking. */
const isWhole = (gig, bid) => ['complete', 'none'].includes(scope.scopeState(gig, bid));

/** Reserves, waits, or stops and asks. Answers the claim, or null. */
async function consider(row, now = Date.now()) {
  const { config } = row;
  if (!row.enabled || config.role !== 'poster' || config.auto?.rule_id !== row.id || dealStore.isOver(row) || await pauses.isPaused(row.user_id)) return null;
  const { data: owner, error } = await supabaseAdmin.from('User').select('*').eq('id', row.user_id).maybeSingle();
  if (error || !owner) throw new Error('Owner read failed');
  if (!(await onOrThrow(owner))) { await stop(row, 'off'); return null; }
  const gig = await compare.readGig(config.gig_id);
  if (gig.status !== 'open') return null;
  // Somebody who may not book for this business any more: its job ends the instruction.
  if (gig.user_id !== row.user_id && !(await hasPermission(gig.user_id, row.user_id, 'gigs.manage'))) return null;
  if (compare.changedSince(config, gig)) { await stop(row, 'changed', gig); return null; }
  const claims = await reserve.ofGig(gig.id);
  if (claims.some((claim) => reserve.isLive(claim, now))) return null;
  // Newest first. Those that had ended when it was allowed are left out by their number: two clocks are never compared.
  const since = claims.slice(0, Math.max(0, claims.length - (config.auto.before || 0)));
  // They released one: the choice is theirs again.
  if (since.some((claim) => claim.released_reason === 'let_go')) { await stop(row, 'released', gig); return null; }
  if (since.filter((claim) => claim.released_reason === 'expired').length >= MOST_UNPAID) { await stop(row, 'twice', gig); return null; }
  const bids = await gigBidList.load(gig, { whole: true });
  // The poster is paying for somebody themself.
  if (bids.some((bid) => bid.status === 'pending_payment')) return null;
  const had = new Set(claims.map((claim) => claim.bid_id));
  const waiting = bids.filter((bid) => bid.status === 'pending');
  // One that they allowed to be booked is the one that the page recommends, by the same inputs, or nobody (instructions.forTask); a reservation is made once for an offer.
  const booking = await require('./spend/taskPermission').standing(row);
  const open = booking ? waiting : waiting.filter((bid) => !had.has(bid.id));
  const terms = { ...config, must_all: true };
  const prefer = booking ? await require('./learn/use').tieOf(row, 'task_time') : null;
  const found = compare.pick(gig, open, terms, { now, out: await compare.unavailable(gig, open), prefer });
  const zone = config.zone || places.gigZone(gig);
  const until = Date.parse(config.until);
  const bid = found.bid && isWhole(gig, found.bid) && Number(found.bid.bid_amount) > 0 ? found.bid : null;
  // (Its time to book can be later than the end they named: it goes on comparing until then.)
  if (!bid) { if (now >= Math.max(nextIn(until, zone), booking ? require('./spend/taskHold').planOf(row, gig, booking, null, now).at : 0)) await stop(row, open.length ? 'none_fits' : 'none', gig); return null; }
  let refused = null;
  if (booking) {
    const went = await require('./spend/taskHold').consider(row, bid, { owner, why: compare.recommendationWords(gig, found, terms).line, now });
    if (went?.stop) { await stop(row, went.stop, gig); return null; }
    if (went?.waits) return null;
    refused = went?.ask || null;
    if (refused && had.has(bid.id)) { await askThem(row, gig, bid, refused); return null; }
  }
  const expiresAt = bid.expires_at ? Date.parse(bid.expires_at) : null;
  if (!refused && now < actAt({ until, expiresAt, zone })) return null;
  const end = reserve.untilFor(gig, bid, now);
  if (refused && (!inHours(now, zone) || !end || (expiresAt && expiresAt - now < reserve.HOLD_MS))) { await askThem(row, gig, bid, refused); return null; }
  // Too late for this one, or not at this hour: at the end they named it is theirs to look at.
  if (!inHours(now, zone) || !end || (expiresAt && expiresAt - now < reserve.HOLD_MS)) { if (now >= nextIn(until, zone)) await stop(row, 'late', gig); return null; }
  let kept = null;
  try {
    await require('./accept').assertStands(bid.id);
    kept = await keep(row, gig, bid, { end, owner, why: compare.recommendationWords(gig, found, terms).line, refused });
  } catch (err) {
    // The permission to book is used up: the next round wouldn't know of it any more, and reserve without a word of why nobody is booked.
    if (refused && !err.reserved) await askThem(row, gig, bid, refused);
    throw err;
  }
  if (!kept && refused) await askThem(row, gig, bid, refused);
  return kept;
}

/** The poster's own open pages, wherever a booking's state is drawn (spend/taskHold.js). */
const tellPoster = (row) => require('../notificationService').emitGigChangedTo(row.user_id, row.config.gig_id, 'status-change');
/** Nobody was booked by itself, and there is no time for a reservation: why, and that it is theirs to do. Once for an offer. */
async function askThem(row, gig, bid, refused) {
  const name = compare.firstName(bid);
  await standing.notify(row.user_id, { title: `${name} isn’t booked yet: ${gig.title}`, body: `${refused.line} Book ${name} yourself if it still fits.`, link: `pantopus://gigs/${gig.id}/bids`, key: `deal:${row.id}:not-booked:${bid.id}`, ruleId: row.id, kind: 'deal_not_booked' });
  reserve.changed(gig.id);
  tellPoster(row);
}
/** After the bank was asked and nobody was booked (spend/taskHold.js): the same offer is reserved for two hours as today, with why, or they are asked. */
async function instead(row, bidId, refused, now = Date.now()) {
  const gig = await compare.readGig(row.config.gig_id);
  const bid = (await gigBidList.load(gig, { whole: true })).find((one) => one.id === bidId);
  if (gig.status !== 'open' || !bid || bid.status !== 'pending') return;
  await require('./spend/taskHold').noteRefused(row, gig, bid, refused);
  const zone = row.config.zone || places.gigZone(gig);
  const end = reserve.untilFor(gig, bid, now);
  const { data: owner, error } = await supabaseAdmin.from('User').select('*').eq('id', row.user_id).maybeSingle();
  if (error || !owner) throw new Error('Owner read failed');
  const running = row.enabled && row.config.auto?.rule_id === row.id && !dealStore.isOver(row) && !(await pauses.isPaused(row.user_id)) && await onOrThrow(owner);
  const kept = running && inHours(now, zone) && end && !(bid.expires_at && Date.parse(bid.expires_at) - now < reserve.HOLD_MS) ? await keep(row, gig, bid, { end, owner, why: await whyThen(row, bid), refused }) : null;
  if (!kept) await askThem(row, gig, bid, refused);
}
/** Why it was this one, as it was kept when the bank was asked. */
async function whyThen(row, bid) {
  const { data, error } = await supabaseAdmin.from('AgentAttempt').select('why:terms_snapshot->>why').eq('user_id', row.user_id).eq('spend_category', 'home_service').eq('provider_ref', bid.id).order('created_at', { ascending: false }).limit(1);
  if (error) logger.warn('deals.why_unread', { bidId: bid.id, error: error.message });
  return data?.[0]?.why || null;
}
/** One instruction right away, and not with the next round: after its owner allowed something. */
async function lookAt(ruleId) {
  const { data: row, error } = await supabaseAdmin.from('AgentRule').select(dealStore.FIELDS).eq('id', ruleId).maybeSingle();
  if (error) throw new Error(`Instruction read failed: ${error.message}`);
  return row ? consider(row) : null;
}

async function keep(row, gig, bid, { end, owner, why, refused = null }) {
  // Off since this round began: nobody is reserved any more, and the next round says so.
  if (!(await onNow(owner, NEEDS))) return null;
  const { data, error } = await supabaseAdmin.rpc('reserve_gig_bid_by_rule', { p_rule_id: row.id, p_rule_revision: row.revision, p_bid_id: bid.id, p_bid_updated_at: bid.updated_at, p_amount_cents: Math.round(Number(bid.bid_amount) * 100), p_until: new Date(end).toISOString(), p_request_id: crypto.randomUUID() });
  if (error) throw new Error(`Reservation failed: ${error.message}`);
  // Something came first, or changed in the same moment: the next round looks again.
  if (data.error) { logger.info('deals.auto_reserve_refused', { ruleId: row.id, bidId: bid.id, code: data.error }); return null; }
  if (data.reused) return null;
  return sayKept(row, gig, bid, { claim: data.claim, owner, why, refused }).catch((err) => { throw Object.assign(err, { reserved: true }); });
}
async function sayKept(row, gig, bid, { claim, owner, why, refused }) {
  const name = compare.firstName(bid);
  const price = words.dollars(claim.reserved_cents);
  await reserve.tellReserved(gig, bid, claim, owner, refused);
  await standing.recordRun({ ...row, kind: reserve.RESERVED_RUN }, { ok: true, name: reserve.RESERVED_RUN, summary: `Reserved ${name} for ${price}`, outcome: { gig_id: gig.id, bid_id: bid.id, about: gig.title, name, until: claim.reserved_until, why, line: `I reserved ${name} for ${price}, as you allowed. You pay to book.` } });
  // Last: a page that opens again finds the reason too.
  reserve.changed(gig.id);
  tellPoster(row);
  return claim;
}

// Why it stopped, to its owner. What it goes on with is said too.
const STOPPED = {
  off: () => ['I won’t reserve anyone by myself', 'That isn’t available right now. I go on comparing, and you pick.'],
  changed: (gig) => ['Review your instructions', `${gig.title} changed. Read your instructions again if you still want me to reserve someone.`],
  released: (gig) => ['I stopped reserving', `You released the reservation for ${gig.title}. Pick someone yourself, or allow it again.`],
  twice: (gig) => ['Two reservations ran out', `Nobody was paid for ${gig.title}, so I stopped reserving. Compare the bids and book the one you want.`],
  none: (gig) => ['No bids to reserve', `Nobody has made a bid for ${gig.title} yet. You can give it more time.`],
  none_fits: (gig) => ['Compare the bids yourself', `No bid for ${gig.title} confirms everything inside your total, so I reserved nobody.`],
  home: (gig) => [`I don’t book anybody for ${gig.title}`, 'You aren’t listed at this home any more. Book somebody yourself if the work is still yours to arrange.'],
  late: (gig) => ['Compare the bids yourself', `There wasn’t enough time to reserve anyone for ${gig.title}. Book the one you want.`],
};
/** The permission goes, and the instruction with it once the end they named is over. Allowed again only by them. */
async function stop(row, why, gig = null) {
  const over = Date.parse(row.config.until) <= Date.now();
  const done = await dealStore.change(row, { config: { ...row.config, auto: null }, ...(over ? { enabled: false, paused_reason: 'ended', next_run_at: null } : {}) });
  if (!done) return;
  const [title, body] = STOPPED[why](gig || { title: 'Your task' });
  await standing.notify(row.user_id, { title, body, link: gig ? `pantopus://gigs/${gig.id}/bids` : `pantopus://deals/${row.id}`, key: `deal:${row.id}:reserve-off:${row.revision}`, ruleId: row.id, kind: 'deal_auto_off' });
}

const PAGE = 100;
/** Every 2 minutes, with the discussions (talk/run.js): every poster's permission there is, page by page. */
async function runAll(now = Date.now()) {
  let kept = 0;
  for (let after = null; ;) {
    let query = supabaseAdmin.from('AgentRule').select(dealStore.FIELDS).eq('kind', dealStore.KIND).eq('enabled', true).eq('config->>role', 'poster').not('config->>auto', 'is', null).gt('ends_at', new Date(now).toISOString()).order('id').limit(PAGE);
    if (after) query = query.gt('id', after);
    const { data, error } = await query;
    if (error) throw new Error(`Permissions read failed: ${error.message}`);
    for (const row of data) {
      try { if (await consider(row, now)) kept += 1; } catch (err) { logger.warn('deals.auto_reserve_failed', { ruleId: row.id, error: err.message }); }
    }
    if (data.length < PAGE) return kept;
    after = data[data.length - 1].id;
  }
}

module.exports = { lookAt, instead, stop, SWITCH, AFTER_MS, EARLY_MS, on, consider, runAll, actAt, nextIn };
