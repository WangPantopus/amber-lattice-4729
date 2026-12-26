'use strict';

/**
 * Reserving by hand (docs/product/deal-agent/09-commitment-contract.md, section 4), on a switch of its own. A poster picks one offer and has two hours
 * to pay: nobody else can be booked meanwhile, the helper knows not to set off, and both see the same end. Nothing is held on a card
 * and nobody is booked by it; the checkout is today's, and takes the poster's own tap. Letting go is free. The database keeps the one
 * winner and the end (reserve_gig_bid); everything here is words, notices and asking it.
 */

const crypto = require('crypto');
const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const { createNotification } = require('../notificationService');
const { loadTaskPersonName } = require('../../utils/listingCreatorIdentity');
const { userTimeZone } = require('../ai/chatContext');
const { isFeatureEnabled } = require('../featureFlagService');
const { DealError, scopeOn, itemsOn } = require('./switches');
const compare = require('./compare');
const places = require('./places');
const scope = require('./scope');
const words = require('./words');
const badges = require('./badge');

const RESERVE = 'deal_reserve';
const reserveOn = async (user) => await scopeOn(user) && isFeatureEnabled(RESERVE, user);
const itemReserveOn = async (user) => await itemsOn(user) && isFeatureEnabled(RESERVE, user);

const MINUTE = 60 * 1000;
const HOLD_MS = 120 * MINUTE;
// Less than this isn't a reservation: there is only time to book.
const LEAST_MS = 15 * MINUTE;
const CLAIM = 'id, bid_id, subject_id, claimant_id, state, released_reason, expires_at, reserved_until, reserved_cents, reserved_cap_cents, reserved_told, payment_id, created_at, updated_at';
const first = (name, otherwise) => String(name || otherwise).split(/\s+/)[0];

/** When a reservation made now would end: two hours, and never past the offer, the task's closing or its start. Null: too late for one. */
function untilFor(gig, bid, now = Date.now()) {
  // Two hours, up to the next five minutes: "2:30 PM" is a time people say.
  const ends = [Math.ceil((now + HOLD_MS) / (5 * MINUTE)) * 5 * MINUTE, ...[bid.expires_at, gig.deadline, bid.starts_at || gig.time_window_start || gig.scheduled_start].map((value) => Date.parse(value || '')).filter(Number.isFinite)];
  const until = Math.min(...ends);
  return until - now >= LEAST_MS ? until : null;
}

/** Every reservation this task has had, newest first. */
async function ofGig(gigId) {
  const { data, error } = await supabaseAdmin.from('DealClaim').select(CLAIM).eq('kind', 'item').eq('subject_kind', 'gig').eq('subject_id', gigId).not('reserved_until', 'is', null).order('created_at', { ascending: false }).limit(50);
  if (error) throw new Error(`Reservations read failed: ${error.message}`);
  return data || [];
}
/** Whether it still keeps the task: until its end, or as long as its own checkout is open. */
const isLive = (claim, now = Date.now()) => claim?.state === 'held' && (claim.expires_at == null || Date.parse(claim.expires_at) > now);
const liveOf = async (gigId, now = Date.now()) => (await ofGig(gigId)).find((claim) => isLive(claim, now)) || null;

const REFUSED = {
  CLOSED: () => new DealError(409, 'GIG_BID_CLOSED', 'This task isn’t open any more.'),
  CHANGED: () => new DealError(409, 'BID_CHANGED', 'This offer changed a moment ago. Look at it again.'),
  OVER_CAP: ({ cap }) => new DealError(409, 'OVER_LIMIT', `That’s over your ${words.dollars(cap)} limit. Change your limit first.`, { limit_cents: cap }),
  CHECKOUT_OPEN: () => new DealError(409, 'CHECKOUT_OPEN', 'You’ve begun to pay for someone. Finish or cancel that first.'),
  RESERVED: ({ name, until }) => new DealError(409, 'RESERVED', `You reserved ${name} until ${until}. Let that go first.`),
  ONCE: () => new DealError(409, 'RESERVED_BEFORE', 'You reserved this one already. You can still book it.'),
  TOO_LATE: () => new DealError(409, 'TOO_LATE_TO_RESERVE', 'There isn’t enough time left to reserve this. Book it now instead.'),
  PAYING: () => new DealError(409, 'CHECKOUT_OPEN', 'You’ve begun to pay. Cancel the payment first.'),
  NOT_FOUND: () => new DealError(404, 'RESERVATION_NOT_FOUND', 'This isn’t reserved.'),
};

async function bidsOf(gig) { return require('../gigBidList').load(gig, { whole: true }); }
const clock = (gig, value, now = Date.now()) => { const zone = places.gigZone(gig); return words.near(words.at(value, zone), words.at(now, zone)); };

/** POST /api/gigs/:gigId/bids/:bidId/reserve. The caller has checked that this person may manage the task. */
async function reserve(user, gig, bidId, { amount_cents: amount, cap_cents: cap = null, request_id: requestId = null }) {
  const bids = await bidsOf(gig);
  const bid = bids.find((one) => one.id === bidId);
  if (!bid) throw new DealError(404, 'BID_NOT_FOUND', 'Bid not found');
  const now = Date.now();
  const live = await liveOf(gig.id, now);
  if (live?.bid_id !== bid.id) {
    if (Math.round(Number(bid.bid_amount) * 100) !== amount) throw REFUSED.CHANGED();
    if (!(amount > 0)) throw new DealError(409, 'NOTHING_TO_PAY', 'There’s nothing to pay for this one. Choose them now.');
    const why = compare.whyNot(gig, bid, words.at(now, places.gigZone(gig)));
    if (why) throw new DealError(409, 'BID_CHANGED', why);
    // Asked again, as before a booking: blocked since, no longer old enough, or without the license.
    if ((await compare.unavailable(gig, [bid])).has(bid.user_id)) throw new DealError(409, 'BIDDER_NOT_ELIGIBLE', `${compare.firstName(bid)} can’t take this right now. Choose someone else.`);
  }
  const until = untilFor(gig, bid, now);
  if (!until && live?.bid_id !== bid.id) throw REFUSED.TOO_LATE();
  // Said yes to by the helper's instruction: nobody is kept waiting for hours that have gone to something else since.
  if (live?.bid_id !== bid.id) await require('./accept').assertStands(bid.id);
  const { data, error } = await supabaseAdmin.rpc('reserve_gig_bid', { p_gig_id: gig.id, p_bid_id: bid.id, p_owner_id: gig.user_id, p_bid_updated_at: bid.updated_at, p_amount_cents: amount, p_cap_cents: cap, p_until: new Date(until || now + LEAST_MS).toISOString(), p_request_id: requestId || crypto.randomUUID(), p_actor_id: user.id });
  if (error) {
    if (/^(40|55P03|57014)/.test(error.code || '')) throw new DealError(503, 'TRY_AGAIN', 'Something else was happening with this task. Try again.');
    throw new Error(`Reservation failed: ${error.message}`);
  }
  if (data.error) {
    const other = data.bid_id && bids.find((one) => one.id === data.bid_id);
    throw (REFUSED[data.error] || REFUSED.CHANGED)({ cap: data.cap, name: other ? compare.firstName(other) : 'someone', until: data.until && clock(gig, data.until) });
  }
  if (!data.reused) await tellReserved(gig, bid, data.claim, user);
  return { status: data.reused ? 200 : 201, reservation: viewForPoster(gig, bid, data.claim) };
}

/** POST /api/gigs/:gigId/bids/:bidId/reserve/cancel */
async function cancel(gig, bidId) {
  const { data, error } = await supabaseAdmin.rpc('release_gig_reservation', { p_gig_id: gig.id, p_bid_id: bidId, p_owner_id: gig.user_id });
  if (error) throw new Error(`Reservation not let go: ${error.message}`);
  if (data.error) throw (REFUSED[data.error] || REFUSED.NOT_FOUND)({});
  if (!data.reused) await sweepEnded({ gigId: gig.id });
  return { reservation: null };
}

/** Before somebody else is booked: a reservation is let go first, so that nobody is dropped by a tap that didn't say so. */
async function assertFree(user, gig, bid) {
  if (!(await reserveOn(user))) return;
  const live = await liveOf(gig.id);
  if (!live || live.bid_id === bid.id) return;
  const { data } = await supabaseAdmin.from('GigBid').select('user_id').eq('id', live.bid_id).maybeSingle();
  throw REFUSED.RESERVED({ name: first(await loadTaskPersonName(data?.user_id, 'Someone'), 'someone'), until: clock(gig, live.reserved_until) });
}

// ─── What each side reads ──────────────────────────────────────────────────

const HELPER_LINE = 'Wait for confirmation before preparing or leaving.';

/** The poster's page of it (06B, without a hold). */
function viewForPoster(gig, bid, claim, now = Date.now()) {
  const name = compare.firstName(bid);
  const [price, until] = [words.dollars(claim.reserved_cents), clock(gig, claim.reserved_until, now)];
  const paying = bid.status === 'pending_payment';
  const zone = places.gigZone(gig);
  const [from, to] = [bid.starts_at, bid.ends_at].map((value) => value && words.at(value, zone));
  const stays = bid.expires_at && Date.parse(bid.expires_at) > Date.parse(claim.reserved_until) + MINUTE;
  return {
    bid_id: bid.id, badge: badges.forReservation(paying ? 'paying' : 'reserved'), state: paying ? 'paying' : 'reserved', until: claim.reserved_until, title: `${name} · ${price} reserved`,
    lead: paying ? 'You’ve begun to pay.' : `Cancel free until ${until}`, line: paying ? 'Finish the payment to book, or cancel it.' : 'Nothing is held on your card.',
    rows: [
      { label: scope.asked(gig).length ? words.capital(words.listed(scope.notable(scope.asked(gig)).map((item) => item.short.toLowerCase()))) : gig.title, value: price },
      { label: 'When', value: from ? `${words.nearDay(from, words.at(now, zone))} · ${words.range(from, to)}` : words.taskWhen(gig, zone, words.at(now, zone)) },
      ...(claim.reserved_cap_cents && claim.reserved_cap_cents !== claim.reserved_cents ? [{ label: 'Your limit', value: words.dollars(claim.reserved_cap_cents) }] : []),
    ],
    what_happens: { title: `What happens at ${until}`, line: `${name} is free again, and nothing is charged.${stays ? ` Their ${scope.offerWord(gig)} stays open until ${clock(gig, bid.expires_at, now)}, and you can still book it.` : ''}` },
    pay: { label: `Pay ${price} and book` }, cancel: paying ? null : { label: 'Cancel for free' },
    others_see: { title: `What ${name} sees`, line: `Reserved for you until ${until}. ${HELPER_LINE}` },
  };
}

/** The helper's: that they are waited for, until when, and not to set off. Never why, or what the poster allowed. */
function viewForHelper(gig, claim, posterName, now = Date.now()) {
  const until = clock(gig, claim.reserved_until, now);
  const paying = claim.expires_at == null;
  return { badge: badges.forReservation(paying ? 'paying' : 'reserved'), state: paying ? 'paying' : 'reserved', until: claim.reserved_until, title: `Reserved for you until ${until}`, line: `${paying ? `${posterName} is paying now.` : `${posterName} still has to pay.`} ${HELPER_LINE}` };
}
/** For a helper's own bid, or null. */
async function forHelper(gig, bid) {
  if (!bid || !['pending', 'pending_payment'].includes(bid.status)) return null;
  const live = await liveOf(gig.id);
  return live?.bid_id === bid.id ? viewForHelper(gig, live, first(await loadTaskPersonName(gig.user_id, 'The poster'), 'The poster')) : null;
}

/** For Compare bids: the reservation there is, and whether each bid can be reserved. */
async function forCompare(gig, bids, now = Date.now()) {
  const all = await ofGig(gig.id);
  const live = all.find((claim) => isLive(claim, now)) || null;
  const kept = live && bids.find((bid) => bid.id === live.bid_id);
  const before = new Set(all.map((claim) => claim.bid_id));
  return {
    reservation: kept ? viewForPoster(gig, kept, live, now) : null,
    /** Why this bid can't be booked while another is reserved, or null. */
    blocks: (bid) => (kept && bid.id !== kept.id ? `You reserved ${compare.firstName(kept)} until ${clock(gig, live.reserved_until, now)}. Let that go first.` : null),
    offer: (bid) => {
      if (kept || bid.status !== 'pending' || !(Number(bid.bid_amount) > 0) || before.has(bid.id)) return null;
      const until = untilFor(gig, bid, now);
      return until && { label: 'Reserve', line: `Keep ${compare.firstName(bid)} until ${clock(gig, until, now)} and pay later. Nothing is held on your card, and you can cancel for free.`, amount_cents: Math.round(Number(bid.bid_amount) * 100), until: new Date(until).toISOString() };
    },
  };
}

/** What became of the money and of the reservation, for its poster: [{ label, value }]. The helper only ever reads forHelper's line. */
async function receipt(gig, bidId) {
  const claim = (await ofGig(gig.id)).find((one) => one.bid_id === bidId);
  if (!claim) throw REFUSED.NOT_FOUND();
  const { data: payments, error } = await supabaseAdmin.from('Payment').select('amount_total, payment_status, payment_succeeded_at, payment_attempted_at, captured_at, refunded_amount, authorization_expires_at, updated_at').eq('gig_id', gig.id).eq('payer_id', gig.user_id).eq('payee_id', claim.claimant_id).eq('payment_type', 'gig_payment')
    .gte('created_at', claim.created_at).order('created_at', { ascending: true }).limit(20);
  if (error) throw new Error(`Payments read failed: ${error.message}`);
  const zone = places.gigZone(gig);
  const when = (value) => words.shortWhen(words.at(value, zone), words.at(Date.now(), zone));
  const booked = claim.state === 'firm';
  const trail = (payments || []).flatMap((one) => [
    // Only a hold the bank gave has an end; a payment page that was opened and left never held anything.
    ...(one.authorization_expires_at || one.captured_at ? [{ label: `${words.dollars(one.amount_total)} held on your card`, value: when(one.payment_succeeded_at || one.payment_attempted_at || one.captured_at) }] : []),
    ...(one.captured_at ? [{ label: `${words.dollars(one.amount_total)} charged`, value: when(one.captured_at) }] : []),
    ...(one.payment_status === 'canceled' && one.authorization_expires_at ? [{ label: 'Hold let go', value: when(one.updated_at) }] : []),
    ...(one.refunded_amount > 0 ? [{ label: `${words.dollars(one.refunded_amount)} given back`, value: when(one.updated_at) }] : []),
  ]);
  return {
    bid_id: bidId, badge: badges.forReservation(booked ? 'booked' : isLive(claim) ? 'reserved' : 'ended'), state: booked ? 'booked' : isLive(claim) ? (claim.expires_at == null ? 'paying' : 'reserved') : 'ended',
    rows: [
      { label: 'Total', value: words.dollars(claim.reserved_cents) }, { label: 'Reserved', value: when(claim.created_at) },
      { label: isLive(claim) || booked ? 'Pay by' : 'It would have ended', value: when(claim.reserved_until) },
      ...(booked || isLive(claim) ? [] : [{ label: 'Ended', value: when(claim.updated_at) }]), ...trail, ...(trail.length ? [] : [{ label: 'On your card', value: 'Nothing' }]),
    ],
  };
}

// ─── Notices ───────────────────────────────────────────────────────────────

const say = (userId, { title, body, gigId, key, type = 'bid_reserved' }) => createNotification({ userId, type, title, body, icon: '⏳', link: `/gigs/${gigId}`, metadata: { gig_id: gigId }, idempotencyKey: key })
  .catch((err) => logger.warn('reserve.notice_failed', { gigId, error: err.message }));
/** "2:30 PM", "tomorrow at 9 AM", by this person's own clock: a notice is read away from the task. */
async function byTheirClock(userId, value) {
  const zone = await userTimeZone(userId);
  return words.near(words.at(value, zone), words.at(Date.now(), zone));
}

async function tellReserved(gig, bid, claim, user) {
  const [poster, price] = [first(await loadTaskPersonName(gig.user_id, 'The poster'), 'The poster'), words.dollars(claim.reserved_cents)];
  await say(bid.user_id, { gigId: gig.id, key: `reserved:${claim.id}:helper`, title: `${poster} reserved you until ${await byTheirClock(bid.user_id, claim.reserved_until)}`, body: `${gig.title}, ${price}. They still have to pay. ${HELPER_LINE}` });
  await say(user.id, { gigId: gig.id, key: `reserved:${claim.id}:poster`, title: `You reserved ${compare.firstName(bid)} until ${await byTheirClock(user.id, claim.reserved_until)}`, body: `${gig.title}, ${price}. Pay before then to book. You can cancel for free.` });
}

// Why it ended, for whoever didn't do it. What isn't here was said by something else already: a booking, a withdrawal, a cancelled task.
const ENDED = {
  expired: { poster: ({ name, stays }) => [`Your time for ${name} ran out`, `Nothing was charged.${stays ? ` Their offer is open until ${stays}.` : ''}`], helper: ({ poster, title }) => ['You’re free again', `${poster} didn’t book in time: ${title}. Your offer still stands.`] },
  let_go: { helper: ({ poster, title }) => ['You’re free again', `${poster} let the reservation go: ${title}. Your offer still stands.`] },
  changed: { poster: ({ name, title }) => [`${name} isn’t reserved any more`, `Something about it changed: ${title}. Look at it again.`], helper: ({ title }) => ['You aren’t reserved any more', `Something about it changed: ${title}. Look at it again.`] },
  taken: { helper: ({ title }) => ['You’re free again', `Someone else was booked: ${title}.`] },
};

/** Reservations that ended and nobody was told of yet. Marked first, so that a stop in between costs a notice and never repeats one. */
async function sweepEnded({ gigId = null } = {}) {
  let query = supabaseAdmin.from('DealClaim').select(CLAIM).eq('kind', 'item').not('reserved_until', 'is', null).eq('state', 'released').not('reserved_told', 'is', true).gte('updated_at', new Date(Date.now() - 24 * 60 * MINUTE).toISOString()).order('updated_at', { ascending: true }).limit(200);
  if (gigId) query = query.eq('subject_id', gigId);
  const { data, error } = await query;
  if (error) throw new Error(`Ended reservations read failed: ${error.message}`);
  for (const claim of data || []) {
    const { data: mine, error: markError } = await supabaseAdmin.from('DealClaim').update({ reserved_told: true }).eq('id', claim.id).not('reserved_told', 'is', true).select('id');
    if (markError) throw new Error(`Reservation not marked: ${markError.message}`);
    const lines = ENDED[claim.released_reason];
    if (!mine?.length || !lines) continue;
    try {
      const [gig, { data: bid }] = await Promise.all([compare.readGig(claim.subject_id), supabaseAdmin.from('GigBid').select('status, expires_at').eq('id', claim.bid_id).maybeSingle()]);
      if (gig.status !== 'open') continue;
      const [name, poster] = [first(await loadTaskPersonName(claim.claimant_id, 'Your helper'), 'Your helper'), first(await loadTaskPersonName(gig.user_id, 'The poster'), 'The poster')];
      const open = bid?.status === 'pending' && Date.parse(bid.expires_at) > Date.now() + MINUTE;
      const send = async (userId, side) => { const [title, body] = lines[side]({ name, poster, title: gig.title, stays: open && side === 'poster' ? await byTheirClock(userId, bid.expires_at) : null }); await say(userId, { gigId: gig.id, key: `reserved:${claim.id}:ended:${side}`, title, body: open ? body : body.replace(' Your offer still stands.', '') }); };
      if (lines.helper) await send(claim.claimant_id, 'helper');
      if (lines.poster) await send(gig.user_id, 'poster');
    } catch (err) {
      if (!(err instanceof DealError)) logger.warn('reserve.end_not_told', { claimId: claim.id, error: err.message });
    }
  }
}

/** What stays though everything is paused, for the question before it: this person's own reservations, as poster and as helper. */
async function standing(userId, now = Date.now()) {
  const { data: gigs, error: gigsError } = await supabaseAdmin.from('Gig').select('id').eq('user_id', userId).eq('status', 'open').limit(200);
  if (gigsError) throw new Error(`Own tasks read failed: ${gigsError.message}`);
  const mine = (query) => query.eq('kind', 'item').eq('subject_kind', 'gig').not('reserved_until', 'is', null).eq('state', 'held').limit(20);
  const [asPoster, asHelper] = await Promise.all([
    gigs.length ? mine(supabaseAdmin.from('DealClaim').select(CLAIM).in('subject_id', gigs.map((gig) => gig.id))) : { data: [] }, mine(supabaseAdmin.from('DealClaim').select(CLAIM).eq('claimant_id', userId)),
  ]);
  if (asPoster.error || asHelper.error) throw new Error('Reservations read failed');
  const live = (rows) => (rows || []).filter((claim) => isLive(claim, now));
  return { poster: live(asPoster.data), helper: live(asHelper.data) };
}

module.exports = { RESERVE, HOLD_MS, reserveOn, itemReserveOn, untilFor, liveOf, reserve, cancel, assertFree, forCompare, forHelper, receipt, sweepEnded, standing, viewForPoster, viewForHelper, clock, isLive };
