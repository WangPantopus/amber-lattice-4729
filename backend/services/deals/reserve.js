'use strict';

/**
 * A reservation (docs/product/deal-agent/09-commitment-contract.md, section 4), on a switch of its own: only for a pick that Pantopus makes for a poster who let it
 * (autoReserve.js); a person books instead (17-founder-review.md, 1.4). They have two hours to pay: nobody else can be booked meanwhile, the helper knows not to set
 * off, and both see the same end. Nothing is held on a card
 * and nobody is booked by it; the checkout is today's, and takes the poster's own tap. Letting go is free. The database keeps the one
 * winner and the end (reserve_gig_bid); everything here is words, notices and asking it.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const { createNotification, emitGigChanged } = require('../notificationService');
const { loadTaskPersonName } = require('../../utils/listingCreatorIdentity');
const { userTimeZone } = require('../ai/chatContext');
const { isFeatureEnabled } = require('../featureFlagService');
const taskFee = require('../taskFee');
const { DealError, scopeOn, itemsOn } = require('./switches');
const compare = require('./compare');
const places = require('./places');
const scope = require('./scope');
const words = require('./words');
const badges = require('./badge');
const takeHome = require('./takeHome');

const RESERVE = 'deal_reserve';
// The record of a pick that Pantopus reserved (autoReserve.js): it keeps why, as it was then.
const RESERVED_RUN = 'deal_reserved';
// And of one that couldn't be booked by itself, with why (spend/taskHold.js).
const REFUSED_RUN = 'deal_not_booked';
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
/** How many reservations of a task are over: what a new permission to reserve starts from (autoReserve.js). */
const endedOf = async (gigId) => (await ofGig(gigId)).filter((claim) => !isLive(claim)).length;
const liveOf = async (gigId, now = Date.now()) => (await ofGig(gigId)).find((claim) => isLive(claim, now)) || null;

/** Which of these bids are kept for their poster now: Set of ids. Unread, none: they say what they were sent for, which is true as well. */
async function keptAmong(bids, now = Date.now()) {
  const ids = (bids || []).filter((bid) => bid && bid.status === 'pending').map((bid) => bid.id);
  if (!ids.length) return new Set();
  const { data, error } = await supabaseAdmin.from('DealClaim').select(CLAIM).eq('kind', 'item').eq('subject_kind', 'gig').eq('state', 'held').not('reserved_until', 'is', null).in('bid_id', ids);
  if (error) logger.warn('reserve.bids_unread', { error: error.message });
  return new Set((data || []).filter((claim) => isLive(claim, now)).map((claim) => claim.bid_id));
}

/** Which of these payments belong to a reservation: Set of bid ids. That one's own clock ends them (endLeftCheckouts), and the payment's doesn't. */
async function payingReserved(bidIds) {
  if (!bidIds.length) return new Set();
  const { data, error } = await ANY(supabaseAdmin.from('DealClaim').select('bid_id')).in('bid_id', bidIds);
  if (error) throw new Error(`Reservations read failed: ${error.message}`);
  return new Set(data.map((claim) => claim.bid_id));
}
/**
 * Until when a payment that was begun can be finished, for its payer's page. Null where a reservation says it, or it can't be read: then the page says nothing. Null as well
 * once the bank holds the money, or that time is over and only the clock knows what the bank says: a hold isn't canceled by time (gigPaymentAcceptance.endLeft).
 */
async function payUntil(bidId) {
  try {
    const [{ data: bid }, kept] = await Promise.all([supabaseAdmin.from('GigBid').select('status, pending_payment_expires_at, pending_payment_intent_id').eq('id', bidId).maybeSingle(), payingReserved([bidId])]);
    if (bid?.status !== 'pending_payment' || kept.size || !(Date.parse(bid.pending_payment_expires_at) > Date.now())) return null;
    if (!bid.pending_payment_intent_id) return bid.pending_payment_expires_at;
    const { data: payment, error } = await supabaseAdmin.from('Payment').select('payment_status').eq('id', bid.pending_payment_intent_id).maybeSingle();
    return error || payment?.payment_status === 'authorized' ? null : bid.pending_payment_expires_at;
  } catch (err) { logger.warn('reserve.pay_until_unread', { bidId, error: err.message }); return null; }
}

const REFUSED = {
  RESERVED: ({ name, until }) => new DealError(409, 'RESERVED', `I reserved ${name} for you until ${until}. Release that reservation first.`),
  PAYING: () => new DealError(409, 'CHECKOUT_OPEN', 'You’ve begun to pay. Cancel the payment first.'),
  NOT_FOUND: () => new DealError(404, 'RESERVATION_NOT_FOUND', 'This isn’t reserved.'),
};

/** Open pages of the task read it again, on either side: a reservation began, ended, or is being paid for. */
const changed = (gigId) => emitGigChanged(gigId, 'bid-update');
/** The poster began to pay, or gave it up. Not said where nobody can be reserved, and never in the way of the payment. */
async function payingChanged(user, gigId) {
  try { if (await reserveOn(user)) changed(gigId); } catch (err) { logger.warn('reserve.paying_not_told', { gigId, error: err.message }); }
}

const clock = (gig, value, now = Date.now()) => { const zone = places.gigZone(gig); return words.near(words.at(value, zone), words.at(now, zone)); };

/** POST /api/gigs/:gigId/bids/:bidId/reserve: from an app of before. Nobody ties up a helper for two hours with nothing held. */
const refuseByHand = () => new DealError(409, 'RESERVE_BY_PANTOPUS', 'Only Pantopus reserves now, when it picks for you. Book them instead.');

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

/** For the row of an instruction that may reserve by itself: Map(gig id → "I reserved Alex until 2:30 PM. Pay $85 to book."). */
async function linesFor(gigs) {
  const lines = await Promise.all(gigs.map(async (gig) => {
    const live = await liveOf(gig.id);
    if (!live) return null;
    const name = first(await loadTaskPersonName(live.claimant_id, 'Someone'), 'Someone');
    return [gig.id, live.expires_at == null ? `You’ve begun to pay for ${name}. Finish or cancel it.` : `I reserved ${name} until ${clock(gig, live.reserved_until)}. Pay ${words.dollars(live.reserved_cents)} to book.`];
  }));
  return new Map(lines.filter(Boolean));
}

const HELPER_LINE = 'Wait for confirmation before preparing or leaving.';
/** What the helper reads while they are kept: on their own page, and for the poster who wants to know what they see. */
const helperReads = ({ poster, until, paying }) => ({ title: `Pantopus reserved you for ${poster} until ${until}`, line: paying ? `${poster} is paying now. ${HELPER_LINE}` : `${poster} hasn’t paid yet. You can take other work: withdrawing is free.` });

/** "Sat, Jan 2 · 10–11 AM": the bid's own time, or the task's. */
function whenOf(gig, bid, now) {
  const zone = places.gigZone(gig);
  const [from, to] = [bid.starts_at, bid.ends_at].map((value) => value && words.at(value, zone));
  return from ? `${words.nearDay(from, words.at(now, zone))} · ${words.range(from, to)}` : words.taskWhen(gig, zone, words.at(now, zone));
}

/** Why Pantopus chose this bid, as it was when it did (81A): for the person whose instruction it was, and nobody else. Unread, null. */
async function whyOf(viewerId, bidId) {
  if (!viewerId) return null;
  const { data, error } = await supabaseAdmin.from('AgentRequest').select('why:outcome->>why').eq('user_id', viewerId).eq('kind', RESERVED_RUN).eq('outcome->>bid_id', bidId).order('created_at', { ascending: false }).limit(1);
  if (error) logger.warn('reserve.why_unread', { bidId, error: error.message });
  return data?.[0]?.why || null;
}

/** Why this one wasn't booked by itself, for whoever had allowed that, and for a day: { line, bid_id, at } or null. */
async function refusedOf(viewerId, gigId, now = Date.now()) {
  if (!viewerId) return null;
  const { data, error } = await supabaseAdmin.from('AgentRequest').select('created_at, line:outcome->>line, bid_id:outcome->>bid_id').eq('user_id', viewerId).eq('kind', REFUSED_RUN).eq('outcome->>gig_id', gigId).gte('created_at', new Date(now - ENDED_SHOWN_MS).toISOString()).order('created_at', { ascending: false }).limit(1);
  if (error) logger.warn('reserve.refusal_unread', { gigId, error: error.message });
  return data?.[0] || null;
}

/** The poster's page of it (06B, without a hold). `why`: whyOf. `poster`: their own first name, as the helper reads it. */
function viewForPoster(gig, bid, claim, { now = Date.now(), why = null, poster = 'The poster', refused = null } = {}) {
  const name = compare.firstName(bid);
  const [price, until] = [words.dollars(claim.reserved_cents), clock(gig, claim.reserved_until, now)];
  const paying = bid.status === 'pending_payment';
  const theirs = helperReads({ poster, until, paying });
  const stays = bid.expires_at && Date.parse(bid.expires_at) > Date.parse(claim.reserved_until) + MINUTE;
  return {
    bid_id: bid.id, badge: badges.forReservation(paying ? 'paying' : 'reserved'), state: paying ? 'paying' : 'reserved', until: claim.reserved_until, title: `I reserved ${name} until ${until}`,
    lead: paying ? 'You’ve begun to pay.' : `Pay ${price} to book.`, line: paying ? 'Finish the payment to book, or cancel it.' : `${refused ? `${refused.line} ` : ''}Nothing is held on your card.`,
    rows: [
      { label: scope.asked(gig).length ? words.capital(words.listed(scope.notable(scope.asked(gig)).map((item) => item.short.toLowerCase()))) : gig.title, value: price },
      { label: 'When', value: whenOf(gig, bid, now) },
      ...(claim.reserved_cap_cents && claim.reserved_cap_cents !== claim.reserved_cents ? [{ label: 'Your limit', value: words.dollars(claim.reserved_cap_cents) }] : []),
    ],
    what_happens: { title: `What happens ${/^\d|^noon|^midnight/.test(until) ? `at ${until}` : until}`, line: paying ? `If you haven’t paid by then, ${name} is free again and nothing is charged.` : `${name} is free again, and nothing is charged.${stays ? ` Their ${scope.offerWord(gig)} stays open until ${clock(gig, bid.expires_at, now)}, and you can still book it.` : ''}` },
    why, pay: { label: `Pay ${price} and book` }, cancel: paying ? null : { label: 'Release reservation' },
    others_see: { title: `What ${name} sees`, line: paying ? theirs.line : `${theirs.title}. ${theirs.line}` },
  };
}

/** What this helper receives if they are paid for it, by the sums of their own bid (takeHome.js): "$72.25". */
async function receivesOf(gig, claim) {
  const rate = await taskFee.rateFor({ posterId: gig.user_id, helperId: claim.claimant_id, gigId: gig.id });
  return takeHome.sums({ totalCents: claim.reserved_cents, trip: takeHome.ZERO_TRIP, rate }).receive;
}

/** The helper's: that they are waited for, until when, for how much, and not to set off. Never why, or what the poster allowed. */
function viewForHelper(gig, bid, claim, posterName, { receives, now = Date.now() }) {
  const until = clock(gig, claim.reserved_until, now);
  const paying = claim.expires_at == null;
  return {
    badge: badges.forReservation(paying ? 'paying' : 'reserved'), state: paying ? 'paying' : 'reserved', until: claim.reserved_until, ...helperReads({ poster: posterName, until, paying }),
    rows: [{ label: 'When', value: whenOf(gig, bid, now) }, { label: 'You’d receive', value: words.dollars(receives, { always: true }) }], you_receive_cents: receives,
  };
}
/**
 * What became of a reservation, for a day after it ended: { title, line }, in the words of its notice, which can be missed (contract 09, section 7). Null for whoever
 * ended it themself, and once somebody is booked or reserved again.
 */
async function endedView(gig, bid, claim, side, now) {
  if (!claim || isLive(claim, now) || gig.status !== 'open') return null;
  // Past its end, and the job that lets it go hasn't come by yet.
  const over = claim.state === 'held';
  const [reason, at] = over ? ['expired', claim.expires_at] : [claim.released_reason, claim.updated_at];
  if (!ENDED[reason]?.[side] || !(now - Date.parse(at) < ENDED_SHOWN_MS)) return null;
  const [name, poster] = [bid ? compare.firstName(bid) : first(await loadTaskPersonName(claim.claimant_id, 'Your helper'), 'Your helper'), first(await loadTaskPersonName(gig.user_id, 'The poster'), 'The poster')];
  const open = bid?.status === 'pending' && Date.parse(bid.expires_at) > now + MINUTE;
  return endedWords(reason, side, { name, poster, title: gig.title, open, stays: open && side === 'poster' ? clock(gig, bid.expires_at, now) : null });
}

/** For a helper's own bid: that they are kept, or what became of it. Each null when there is nothing to say. */
async function forHelper(gig, bid, now = Date.now()) {
  if (!bid || !['pending', 'pending_payment'].includes(bid.status)) return { reservation: null, ended_reservation: null };
  const mine = (await ofGig(gig.id)).filter((claim) => claim.bid_id === bid.id);
  const live = mine.find((claim) => isLive(claim, now));
  if (!live) return { reservation: null, ended_reservation: await endedView(gig, bid, mine[0], 'helper', now) };
  const [poster, receives] = await Promise.all([loadTaskPersonName(gig.user_id, 'The poster'), receivesOf(gig, live)]);
  return { reservation: viewForHelper(gig, bid, live, first(poster, 'The poster'), { receives, now }), ended_reservation: null };
}

function refusedView(gig, bids, refused) {
  const bid = refused && gig.status === 'open' ? bids.find((one) => one.id === refused.bid_id) : null;
  return bid?.status === 'pending' ? { title: `${compare.firstName(bid)} isn’t booked yet`, line: `${refused.line} Book ${compare.firstName(bid)} yourself if it still fits.` } : null;
}
/** For Compare bids: the reservation there is or what became of the last one, and whether each bid can be reserved. */
async function forCompare(gig, bids, now = Date.now(), viewerId = null) {
  const all = await ofGig(gig.id);
  const live = all.find((claim) => isLive(claim, now)) || null;
  const kept = live && bids.find((bid) => bid.id === live.bid_id);
  // Once they pay for somebody, that is what the page is about.
  const paying = bids.some((bid) => bid.status === 'pending_payment');
  const last = live || paying ? null : all[0];
  const refused = await refusedOf(viewerId, gig.id, now);
  return {
    reservation: kept ? viewForPoster(gig, kept, live, { now, why: await whyOf(viewerId, kept.id), poster: first(await loadTaskPersonName(gig.user_id, 'The poster'), 'The poster'), refused: refused?.bid_id === kept.id ? refused : null }) : null,
    // What came last: a reservation that ran out, or an offer that couldn't be booked by itself and wasn't reserved either.
    ended: (last && !(refused && Date.parse(refused.created_at) > Date.parse(last.updated_at)) ? await endedView(gig, bids.find((bid) => bid.id === last.bid_id), last, 'poster', now) : null) || (live || paying ? null : refusedView(gig, bids, refused)),
    /** Why this bid can't be booked while another is reserved, or null. */
    blocks: (bid) => (kept && bid.id !== kept.id ? `I reserved ${compare.firstName(kept)} for you until ${clock(gig, live.reserved_until, now)}. Release that reservation first.` : null),
    // A person has no reservation to make: `bids[].reserve` stays null (17-founder-review.md, 1.4).
    offer: () => null,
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

/** `side`: the poster comes to the bids, where they pay or release; the helper to the task, where their own offer stands. */
const say = (userId, side, { title, body, gigId, key, type = 'bid_reserved', orThrow = false }) => createNotification({ userId, type, title, body, icon: '⏳', link: side === 'poster' ? `pantopus://gigs/${gigId}/bids` : `/gigs/${gigId}`, metadata: { gig_id: gigId }, idempotencyKey: key, orThrow })
  .catch((err) => { if (orThrow) throw err; logger.warn('reserve.notice_failed', { gigId, error: err.message }); });
/** "2:30 PM", "tomorrow at 9 AM", by this person's own clock: a notice is read away from the task. */
async function byTheirClock(userId, value) {
  const zone = await userTimeZone(userId);
  return words.near(words.at(value, zone), words.at(Date.now(), zone));
}

/** `refused`: why nobody was booked by itself, in front of the poster's (autoReserve.js). The helper never reads it. */
async function tellReserved(gig, bid, claim, user, refused = null) {
  const [poster, price] = [first(await loadTaskPersonName(gig.user_id, 'The poster'), 'The poster'), words.dollars(claim.reserved_cents)];
  await say(bid.user_id, 'helper', { gigId: gig.id, key: `reserved:${claim.id}:helper`, title: `Pantopus reserved you for ${poster} until ${await byTheirClock(bid.user_id, claim.reserved_until)}`, body: `${gig.title}, ${price}. ${poster} hasn’t paid yet. You can take other work: withdrawing is free.` });
  await say(user.id, 'poster', { gigId: gig.id, key: `reserved:${claim.id}:poster`, title: `I reserved ${compare.firstName(bid)} until ${await byTheirClock(user.id, claim.reserved_until)}`, body: `${gig.title}. ${refused ? `${refused.line} ` : ''}Pay ${price} to book. Releasing it is free.` });
}

// Why it ended, for whoever didn't do it. What isn't here was said by something else already: a booking, a withdrawal, a cancelled task.
const ENDED = {
  expired: { poster: ({ name, stays }) => [`Your time for ${name} ran out`, `Nothing was charged.${stays ? ` Their offer is open until ${stays}.` : ''}`], helper: ({ poster, title }) => ['You’re free again', `${poster} didn’t book in time: ${title}. Your offer still stands.`] },
  let_go: { helper: ({ poster, title }) => ['You’re free again', `${poster} released the reservation: ${title}. Your offer still stands.`] },
  changed: { poster: ({ name, title }) => [`${name} isn’t reserved any more`, `Something about it changed: ${title}. Look at it again.`], helper: ({ title }) => ['You aren’t reserved any more', `Something about it changed: ${title}. Look at it again.`] },
  taken: { helper: ({ title }) => ['You’re free again', `Someone else was booked: ${title}.`] },
};
// On the page it stands this long: a notice can be missed.
const ENDED_SHOWN_MS = 24 * 60 * MINUTE;
/** `open`: whether that offer still stands, and `stays` until when. */
function endedWords(reason, side, { name, poster, title, open, stays }) {
  const [head, line] = ENDED[reason][side]({ name, poster, title, stays });
  return { title: head, line: open ? line : line.replace(' Your offer still stands.', '') };
}

/** Both sides hear why it ended, each once (`key`), and nobody does once the task is over. `waits`: nor once that offer doesn't wait any more, as when it was picked again. `orThrow`: for a caller that tries again. */
async function tellEnded({ gigId, bidId, helperId, reason, key, waits = false, orThrow = false }) {
  const [gig, { data: bid, error }] = await Promise.all([compare.readGig(gigId), supabaseAdmin.from('GigBid').select('status, expires_at').eq('id', bidId).maybeSingle()]);
  if (error && orThrow) throw new Error(error.message);
  if (gig.status !== 'open' || (waits && bid?.status !== 'pending')) return;
  const [name, poster] = [first(await loadTaskPersonName(helperId, 'Your helper'), 'Your helper'), first(await loadTaskPersonName(gig.user_id, 'The poster'), 'The poster')];
  const open = bid?.status === 'pending' && Date.parse(bid.expires_at) > Date.now() + MINUTE;
  const send = async (userId, side) => { const said = endedWords(reason, side, { name, poster, title: gig.title, open, stays: open && side === 'poster' ? await byTheirClock(userId, bid.expires_at) : null }); await say(userId, side, { gigId, key: `${key}:${side}`, title: said.title, body: said.line, orThrow }); };
  if (ENDED[reason].helper) await send(helperId, 'helper');
  if (ENDED[reason].poster) await send(gig.user_id, 'poster');
}
/** A payment by hand that was left has ended (jobs/expirePendingPaymentBids.js): to both it is what a reservation that ran out is. */
async function tellLeft(attempt) {
  changed(attempt.gig_id);
  await tellEnded({ gigId: attempt.gig_id, bidId: attempt.bid_id, helperId: attempt.payee_id, reason: 'expired', key: `left:${attempt.id}`, waits: true, orThrow: true });
}

/** Its payer answered the bank and never came back: the money is held, and only their tap books. Answers whether they know; the attempt remembers it (endLeft). */
async function tellHeld(attempt) {
  const [{ data: bid, error }, name] = await Promise.all([supabaseAdmin.from('GigBid').select('status').eq('id', attempt.bid_id).maybeSingle(), loadTaskPersonName(attempt.payee_id, 'your helper')]);
  if (error) throw new Error(error.message);
  if (bid?.status !== 'pending_payment') return false;
  const who = first(name, 'your helper');
  await createNotification({ userId: attempt.payer_id, type: 'payment_action_required', icon: '⏳', link: `/gigs/${attempt.gig_id}`, title: `One more tap to book ${who}`,
    body: `Your bank is holding ${words.dollars(attempt.amount)}, and ${who} isn’t booked yet. Open the task and tap “Resume payment” to book, or cancel the payment there.`,
    metadata: { gig_id: attempt.gig_id, bid_id: attempt.bid_id }, idempotencyKey: `held:${attempt.id}`, orThrow: true });
  return true;
}
/** Which of these attempts was a reservation's: those are told by sweepEnded. */
async function wasReserved(attempt) {
  const { data, error } = await supabaseAdmin.from('DealClaim').select('id').eq('kind', 'item').eq('bid_id', attempt.bid_id).not('reserved_until', 'is', null).gte('updated_at', attempt.created_at).limit(1);
  if (error) throw new Error(`Reservations read failed: ${error.message}`);
  return data.length > 0;
}

/** Reservations that ended and nobody was told of yet. Marked first, so that a stop in between costs a notice and never repeats one. */
async function sweepEnded({ gigId = null } = {}) {
  let query = supabaseAdmin.from('DealClaim').select(CLAIM).eq('kind', 'item').not('reserved_until', 'is', null).eq('state', 'released').not('reserved_told', 'is', true).gte('updated_at', new Date(Date.now() - 24 * 60 * MINUTE).toISOString()).order('updated_at', { ascending: true }).limit(200);
  if (gigId) query = query.eq('subject_id', gigId);
  const { data, error } = await query;
  if (error) throw new Error(`Ended reservations read failed: ${error.message}`);
  for (const claim of data || []) {
    const { data: mine, error: markError } = await supabaseAdmin.from('DealClaim').update({ reserved_told: true }).eq('id', claim.id).not('reserved_told', 'is', true).select('id');
    if (markError) throw new Error(`Reservation not marked: ${markError.message}`);
    if (!mine?.length) continue;
    changed(claim.subject_id);
    if (!ENDED[claim.released_reason]) continue;
    try {
      await tellEnded({ gigId: claim.subject_id, bidId: claim.bid_id, helperId: claim.claimant_id, reason: claim.released_reason, key: `reserved:${claim.id}:ended` });
    } catch (err) {
      if (!(err instanceof DealError)) logger.warn('reserve.end_not_told', { claimId: claim.id, error: err.message });
    }
  }
}

const ANY = (query) => query.eq('kind', 'item').eq('subject_kind', 'gig').eq('state', 'held').not('reserved_until', 'is', null);
/** The tasks of these claims: Map(id → { id, user_id, status }). */
async function tasksOf(claims) {
  if (!claims.length) return new Map();
  const { data, error } = await supabaseAdmin.from('Gig').select('id, user_id, status').in('id', [...new Set(claims.map((claim) => claim.subject_id))]);
  if (error) throw new Error(`Reserved tasks read failed: ${error.message}`);
  return new Map(data.map((gig) => [gig.id, gig]));
}

/**
 * One of two people blocked the other: nobody stays reserved between them, or the poster would keep a button that is refused (gigs.js, accept). Both read only that
 * they aren't reserved any more. While the payment is open it stays: that has its own end. Without `between` every reservation there is, for a block whose route
 * failed right after it.
 */
async function letGoBlocked({ between = null } = {}) {
  // Somebody whom Pantopus booked by itself is let go as well, while they haven't the address yet.
  await require('./spend/taskAfter').endBlocked({ between });
  let query = ANY(supabaseAdmin.from('DealClaim').select(CLAIM)).not('expires_at', 'is', null);
  if (between) query = query.in('claimant_id', between);
  const { data, error } = await query.order('created_at', { ascending: true }).limit(500);
  if (error) throw new Error(`Reservations read failed: ${error.message}`);
  const gigs = await tasksOf(data);
  let ended = 0;
  for (const claim of data) {
    const poster = gigs.get(claim.subject_id)?.user_id;
    if (!poster || (between && !between.includes(poster)) || !(await require('../blockService').isBlocked(poster, claim.claimant_id))) continue;
    // Their hours that were kept for it go too, as when it is released (release_gig_reservation).
    const { data: all, error: readError } = await supabaseAdmin.from('DealClaim').select('id, kind, by_hand').eq('bid_id', claim.bid_id).eq('state', 'held');
    if (readError) throw new Error(`Reservation read failed: ${readError.message}`);
    for (const one of all.filter((row) => row.kind !== 'slot' || row.by_hand)) {
      const { error: endError } = await supabaseAdmin.rpc('release_deal_claim', { p_claim_id: one.id, p_reason: 'changed' });
      if (endError) throw new Error(`Reservation not let go: ${endError.message}`);
    }
    await sweepEnded({ gigId: claim.subject_id });
    ended += 1;
  }
  return ended;
}

const LEFT_MS = 15 * MINUTE;
/**
 * A payment that the poster began and left: past the end of the reservation the helper isn't kept waiting for it (contract 09, section 4). Whoever began in the
 * last minute has a quarter of an hour. Is the money held already, only the app didn't come back to say so: that booking is theirs to finish, and stays.
 */
async function endLeftCheckouts(now = Date.now()) {
  const { data, error } = await ANY(supabaseAdmin.from('DealClaim').select(CLAIM)).is('expires_at', null).lte('reserved_until', new Date(now - LEFT_MS).toISOString()).gte('reserved_until', new Date(now - 7 * 24 * 60 * MINUTE).toISOString()).order('reserved_until', { ascending: true }).limit(50);
  if (error) throw new Error(`Left payments read failed: ${error.message}`);
  const gigs = await tasksOf(data);
  let ended = 0;
  for (const claim of data) {
    try {
      const gig = gigs.get(claim.subject_id);
      const { data: bid } = await supabaseAdmin.from('GigBid').select('id, user_id, status, bid_amount, pending_payment_intent_id').eq('id', claim.bid_id).maybeSingle();
      if (gig?.status !== 'open' || bid?.status !== 'pending_payment') continue;
      const acceptance = require('../gigPaymentAcceptance');
      // Only what the bank says was never paid. Held, on its way, or no answer: looked at again in two minutes. Before there is a payment nobody can have paid.
      if (!bid.pending_payment_intent_id) await acceptance.abort(gig, bid);
      else if (!(await acceptance.endLeft(gig, bid))) continue;
      await sweepEnded({ gigId: gig.id });
      ended += 1;
    } catch (err) {
      logger.warn('reserve.left_payment_stays', { claimId: claim.id, error: err.message });
    }
  }
  return ended;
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

module.exports = { keptAmong, payingReserved, payUntil, tellLeft, tellHeld, wasReserved, RESERVE, RESERVED_RUN, HOLD_MS, changed, payingChanged, reserveOn, itemReserveOn, untilFor, ofGig, endedOf, liveOf, refuseByHand, tellReserved, linesFor, cancel, assertFree, forCompare, forHelper, receipt, sweepEnded, letGoBlocked, endLeftCheckouts, standing, viewForPoster, viewForHelper, clock, isLive };
