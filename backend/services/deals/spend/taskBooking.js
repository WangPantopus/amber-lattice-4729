'use strict';

/**
 * A booking that Pantopus made by itself, as its two people read it, and what they can do while the bank is asked (docs/product/deal-agent/21-hiring-hold-contract.md, sections 7, 11 and 12). How it is made
 * is in taskHold.js. The poster reads why, the receipt and the month; the helper who booked them and that the money is held, never a limit, hours or a permission behind it.
 */

const supabaseAdmin = require('../../../config/supabaseAdmin');
const logger = require('../../../utils/logger');
const gigBidList = require('../../gigBidList');
const badges = require('../badge');
const compare = require('../compare');
const dealStore = require('../store');
const words = require('../words');
const { BRANDS } = require('./cards');
const { shared } = require('./permission');
const permission = require('./taskPermission');
const hold = require('./taskHold');
const { DealError, DEAL_AUTO_HIRE, autoHireOn } = require('../switches');
const { isOnForSomebody } = require('../../featureFlagService');

const { did } = hold;
const HOUR = 60 * 60 * 1000;
const near = (value, zone, now) => words.near(words.at(value, zone), words.at(now, zone));
const cardOf = ({ brand, last4 }) => `${BRANDS[String(brand).toLowerCase()] || 'card'} ending in ${last4}`;

// ─── Before anybody is booked ──────────────────────────────────────────────

/** Whom the page would recommend, by the same inputs as autoReserve.consider. */
async function pickFor(row, gig, now) {
  const bids = (await gigBidList.load(gig, { whole: true })).filter((bid) => bid.status === 'pending');
  const prefer = await require('../learn/use').tieOf(row, 'task_time');
  return compare.pick(gig, bids, { ...row.config, must_all: true }, { now, out: await compare.unavailable(gig, bids), prefer }).bid;
}
/** What the poster reads while a permission stands and nobody is booked: { line, change_hours, asking }, or null. `asking`: the bank is being asked right now, by Pantopus and not by a payment of theirs. */
async function before(row, now = Date.now()) {
  const said = await waitingFor(row, now);
  return said && { asking: false, ...said };
}
async function waitingFor(row, now) {
  const asked = await permission.openAttempt(row);
  if (asked && !asked.held) {
    const attempt = await hold.readAttempt(asked.id);
    return { line: now - Date.parse(attempt.reserved_at) > 10 * 60 * 1000 ? hold.unknownLine(attempt) : `I’m booking ${asked.name}. This takes a moment.`, change_hours: null, asking: true };
  }
  const watch = asked ? null : await permission.standing(row);
  if (!watch) return null;
  const gig = await compare.readGig(row.config.gig_id);
  if (gig.status !== 'open') return null;
  const { zone, per_purchase_cents: most } = watch.permission;
  const bid = await pickFor(row, gig, now);
  const plan = hold.planOf(row, gig, watch, bid, now);
  const change = { label: 'Change hours', method: 'GET', path: shared.hoursPath(row.id), deal_id: row.id };
  const until = Date.parse(row.config.until);
  if (!Number.isFinite(plan.at) || plan.late) return { line: bid ? `I can’t book ${compare.firstName(bid)} by myself: ${plan.for === 'card' ? 'this card can be held only when it’s too late for the work' : 'your hours begin too late for the work'}. Book them yourself if they fit.` : 'There’s no time left in which I could book somebody by myself.', change_hours: plan.for === 'hours' ? change : null };
  const from = near(plan.at, zone, now);
  if (plan.expires) {
    const name = compare.firstName(bid);
    return { line: `${name}’s offer runs out ${runsOut(bid.expires_at, zone, now)}. ${plan.for === 'card' ? `With this card I can book from ${from}` : `In your hours I can book from ${from}`}. Book ${name} yourself, or let me go on comparing.`, change_hours: plan.for === 'hours' ? change : null };
  }
  // Its time has come: the next round does it.
  if (bid && plan.at <= now) return { line: `I book ${compare.firstName(bid)} in the next minutes, if everything still fits.`, change_hours: null };
  if (plan.for === 'hours' && now >= until && bid) return { line: `I can book ${compare.firstName(bid)} from ${from}, in your hours. Nobody is booked yet.`, change_hours: change };
  if (plan.for === 'card') return { line: `I can book from ${from}, with this card. Nobody is booked yet.`, change_hours: null };
  return { line: `I book the best offer ${dayOf(plan.at, zone, now)}, for ${words.dollars(most)} at most. Until then I compare.`, change_hours: null };
}
const runsOut = (value, zone, now) => { const at = words.at(value, zone); return at.hasSame(words.at(now, zone), 'day') ? `${at.hour >= 18 ? 'tonight' : 'today'} at ${words.hour(at)}` : near(value, zone, now); };
const dayOf = (value, zone, now) => { const at = words.at(value, zone); const said = near(value, zone, now); return at.hasSame(words.at(now, zone), 'day') ? `at ${said}` : said.startsWith('tomorrow') ? said : `on ${said}`; };

/** What an instruction does while such a permission stands, in the place of "reserves one helper, and you pay": { sentence, promise }, or null. */
async function doesFor(row, now = Date.now()) {
  const watch = await permission.standing(row);
  if (!watch) return null;
  const { card, per_purchase_cents: most, zone } = watch.permission;
  return {
    sentence: `Pantopus books one helper for you, once, and holds your ${cardOf(card)} for it: ${words.dollars(most)} at most. It has until ${near(watch.expires_at, zone, now)}.`,
    promise: 'I book one helper and hold your card, once, inside what you allowed. Nobody sees your limit.',
  };
}
/** For the page of the instruction: what they allowed, what that waits for, and what the instruction does with it. */
async function forDeal(user, row, { at = Date.now() } = {}) {
  const [allowed, waiting, does] = await Promise.all([permission.forPage(user, row), before(row, at), doesFor(row, at)]);
  return { permission: allowed, before_booking: waiting, does };
}
/** Its row in Taken care of: Map(rule id → { line, sentence, promise }). One that can't be read leaves today's words there. */
async function linesFor(rows, now = Date.now()) {
  const mine = rows.filter((row) => row.config.role === 'poster' && row.enabled && row.config.auto);
  const lines = await Promise.all(mine.map(async (row) => [row.id, await Promise.all([before(row, now), doesFor(row, now)]).then(([waits, does]) => (waits ? { line: waits.line, ...does } : null), (err) => { logger.warn('deals.booking_line_unread', { ruleId: row.id, error: err.message }); return null; })]));
  return new Map(lines.filter(([, line]) => line));
}

// ─── The booking ───────────────────────────────────────────────────────────

// What tells whether, for whom and since when somebody is booked. A task that was read without one of them says nothing about it.
const NEEDS = ['id', 'user_id', 'accepted_by', 'payment_id', 'status', 'started_at', 'owner_confirmed_at', 'scheduled_start', 'time_window_start', 'address_from'];
const isWhole = (gig) => NEEDS.every((name) => gig[name] !== undefined);
async function readWhole(gigId) {
  const { data, error } = await supabaseAdmin.from('Gig').select(NEEDS.join(', ')).eq('id', gigId).maybeSingle();
  if (error) throw hold.failed('Task read failed', error);
  return data;
}
/** The attempt behind who is booked for this task now, or null: by its payment, so one that was booked by hand afterwards has none. */
async function attemptOf(gig) {
  if (gig && ['accepted_by', 'payment_id', 'status'].some((name) => gig[name] === undefined)) throw new Error('This task was read without what tells whether Pantopus booked somebody');
  if (!gig?.accepted_by || !gig.payment_id || !['assigned', 'in_progress', 'completed'].includes(gig.status)) return null;
  const { data, error } = await hold.attempts().eq('payment_id', gig.payment_id).order('created_at', { ascending: false }).limit(1);
  if (error) throw hold.failed('Booking read failed', error);
  const [attempt = null] = data;
  return attempt && did(attempt, 'booked') && attempt.terms_snapshot.helper_id === gig.accepted_by ? attempt : null;
}
/** The hours as they are agreed now: they can have been moved since. */
async function hoursNow(gig, attempt) {
  const { data, error } = await supabaseAdmin.from('GigBid').select('starts_at, ends_at').eq('id', attempt.provider_ref).maybeSingle();
  if (error) throw hold.failed('Offer read failed', error);
  const [start, end] = data?.starts_at ? [data.starts_at, data.ends_at] : [gig.scheduled_start || gig.time_window_start || attempt.occurrence_start_at, null];
  const length = Date.parse(attempt.occurrence_end_at) - Date.parse(attempt.occurrence_start_at);
  return { start: Date.parse(start), end: end ? Date.parse(end) : Date.parse(start) + length };
}
const isFlexible = (attempt) => attempt.terms_snapshot.policy === 'flexible';
/** Until when canceling the whole task is free (task_free_until): "Flexible" until the start, wherever that was moved to. */
const freeUntil = (attempt, hours) => (isFlexible(attempt) ? hours.start : Date.parse(did(attempt, 'booked').free_until));
/** From when the helper can start (startRefusal, the database's own rule too): half an hour before the agreed hours, and never before they can read the address. */
const startFrom = (gig, hours) => Math.max(hours.start - HOUR / 2, Date.parse(gig.address_from) || 0);
function startLine(from, zone, now) {
  const [at, today] = [words.at(from, zone), words.at(now, zone)];
  return `You can start from ${words.hour(at)}${at.hasSame(today, 'day') ? '' : ` on ${words.longDay(at, today)}`}.`;
}
/** What is free until when, as it stands apart from the button: the fee is for canceling the whole task alone (gig_stop_terms). "Cancel this booking" and "Can’t make it" cost nothing before the start. */
const freeLine = (attempt, free, zone, now) => `Canceling the whole task is free until ${isFlexible(attempt) ? 'the work starts' : near(free, zone, now)}.`;
const FREE = 'Free until the work starts.';
const LATE = (who) => `This is a late cancellation. After two in 30 days ${who === 'poster' ? 'I stop booking for you by myself' : 'nobody books you automatically'} for 30 days.`;
/** What somebody reads before the tap when leaving now would count as late, or null: the database's own answer, which it writes down with the request too (gig_stop_is_late). */
async function lateLine(gigId, actorId, action, reason = null) {
  const { data, error } = await supabaseAdmin.rpc('gig_stop_is_late', { p_gig_id: gigId, p_actor_id: actorId, p_action: action, p_reason: reason });
  if (error) throw hold.failed('gig_stop_is_late', error);
  if (!data) return null;
  // A helper can also leave with "cancel": then it is theirs.
  let theirs = action === 'worker_release';
  if (action === 'cancel') {
    const { data: gig, error: unread } = await supabaseAdmin.from('Gig').select('accepted_by').eq('id', gigId).maybeSingle();
    if (unread) throw hold.failed('Task read failed', unread);
    theirs = gig?.accepted_by === actorId;
  }
  return LATE(theirs ? 'helper' : 'poster');
}
/** For the sheet that asks before the tap, for every way to end it: { reason_needed, late_line }. Nothing while nobody can let Pantopus book. A reason can always be given: some of them aren't late. */
async function besideStop({ gigId, actorId, action, reason }) {
  if (!(await asksWhatWasRead())) return {};
  return { reason_needed: ['cancel', 'close'].includes(action), late_line: await lateLine(gigId, actorId, action, reason) };
}

/**
 * `automatic_booking` for one of the task's two people, or null. `gig`: with its status, payment, people and `address_from`. Nobody else ever gets it, a colleague or a housemate of theirs neither.
 */
async function viewFor(gig, viewerId, now = Date.now()) {
  if (!viewerId || ![gig?.user_id, gig?.accepted_by].includes(viewerId)) return null;
  const attempt = await attemptOf(gig);
  if (!attempt) return null;
  const { helper_name: helper, poster_name: poster, card, remote, why } = attempt.terms_snapshot;
  const zone = attempt.local_timezone;
  const hours = await hoursNow(gig, attempt);
  const when = `${words.longDay(words.at(hours.start, zone), words.at(now, zone))}, ${words.range(words.at(hours.start, zone), words.at(hours.end, zone))}`;
  const price = words.dollars(attempt.reserved_cents);
  const ahead = gig.status === 'assigned' && !gig.started_at;
  // Held as long as nothing was charged. A hold that they renewed is on the card they chose then.
  const held = attempt.processor_payment_state === 'authorized' ? `${price} held on your ${cardOf(card)}. You haven’t been charged.` : did(attempt, 'theirs') && !gig.owner_confirmed_at ? `${price} held on your card. You haven’t been charged.` : price;
  if (viewerId === gig.user_id) {
    const free = freeUntil(attempt, hours);
    const all = await shared.monthOf(viewerId, zone);
    const { data: watch, error } = await supabaseAdmin.from('AgentWatch').select('permission').eq('id', attempt.watch_id).single();
    if (error) throw hold.failed('Permission read failed', error);
    return {
      title: `I booked ${helper} for you`, line: `${when} · ${held}`, free_until: ahead && free > now ? new Date(free).toISOString() : null, free_line: ahead && free > now ? freeLine(attempt, free, zone, now) : null, address_from: null, seen: Boolean(did(attempt, 'seen')),
      cancel: ahead ? { label: 'Cancel this booking', action: 'reopen_bidding', free_line: FREE, late_line: await lateLine(gig.id, viewerId, 'reopen_bidding') } : null, why,
      receipt: { label: 'See permission and receipt', method: 'GET', path: `/api/ai/hold-receipts/${attempt.provider_ref}`, month: attempt.reservation_state === 'reserved' ? shared.monthView(all, watch.permission) : null },
    };
  }
  const opens = Date.parse(gig.address_from || '');
  const waits = ahead && opens > now;
  const till = waits && near(opens, zone, now);
  const starts = ahead ? startFrom(gig, hours) : 0;
  return {
    title: `Pantopus booked you for ${poster}`, line: waits ? `${when} · ${price} is held. Wait until ${till} before you prepare or leave: ${poster} may still look at it.${remote ? '' : ' The address comes then.'}` : `${when} · ${price}${ahead ? ' is held' : ''}.`,
    address_from: waits && !remote ? gig.address_from : null, seen_line: ahead && !did(attempt, 'seen') ? `${poster} hasn’t opened this booking yet.` : null,
    start_from: starts > now ? new Date(starts).toISOString() : null, start_line: starts > now ? startLine(starts, zone, now) : null,
    cancel: ahead ? { label: 'Can’t make it', action: 'worker_release', free_line: FREE, late_line: await lateLine(gig.id, viewerId, 'worker_release') } : null,
  };
}
/** For an answer about a task: { automatic_booking }, or nothing at all where neither the switch nor such a booking is there. Never in the way of the task's own page. A task that was read with less than it takes is read again here. */
async function beside(user, given) {
  let gig = given;
  try {
    if (gig && !isWhole(gig)) gig = await readWhole(gig.id);
    if (!gig) return {};
    const view = await viewFor(gig, user?.id);
    return view || (user && gig.user_id === user.id && await autoHireOn(user)) ? { automatic_booking: view } : {};
  } catch (err) {
    logger.warn('deals.automatic_booking_unread', { gigId: gig?.id, error: err.message });
    return {};
  }
}
/** The same for a helper's own offer, whose page has no task beside it. */
const besideBid = (user, gigId) => beside(user, { id: gigId });
/** Whether anybody can let Pantopus book for them: only then a task's page says which version it is. */
const asksWhatWasRead = () => isOnForSomebody(DEAL_AUTO_HIRE).catch(() => false);
async function keyOf(gigId) {
  const { data, error } = await supabaseAdmin.from('Gig').select('read_key:gig_read_key').eq('id', gigId).maybeSingle();
  if (error) logger.warn('deals.read_key_unread', { gigId, error: error.message });
  return data?.read_key || null;
}
/** What they let Pantopus book and still stands, for the question before "Pause all": [{ name, when, gig_id }]. */
async function bookedOf(userId, now = Date.now()) {
  const { data, error } = await hold.attempts().eq('user_id', userId).eq('processor_payment_state', 'authorized').contains('events', JSON.stringify([{ did: 'booked' }])).limit(5);
  if (error) throw hold.failed('Bookings read failed', error);
  const out = [];
  for (const attempt of data) {
    const { data: gig } = await supabaseAdmin.from('Gig').select('id, user_id, accepted_by, payment_id, status, scheduled_start, time_window_start').eq('id', attempt.terms_snapshot.gig_id).maybeSingle();
    if (gig?.status !== 'assigned' || gig.payment_id !== attempt.payment_id) continue;
    const { start } = await hoursNow(gig, attempt);
    out.push({ gig_id: gig.id, name: attempt.terms_snapshot.helper_name, day: words.longDay(words.at(start, attempt.local_timezone), words.at(now, attempt.local_timezone)) });
  }
  return out;
}
/** For Compare bids: { automatic_booking, before_booking, asking } for the poster who allowed it, or {}. `asking`: whom the bank is asked for right now, or whose hold is being let go. */
async function forCompare(user, gig) {
  const shown = await beside(user, gig);
  if (gig.user_id !== user.id || !(await autoHireOn(user))) return shown;
  const row = await dealStore.forGig(user.id, gig.id);
  const asked = await askedFor(gig.id) || await lettingGo(gig.id);
  return { ...shown, before_booking: gig.status === 'open' && row ? await before(row) : null, asking: asked && { bid_id: asked.provider_ref, name: asked.terms_snapshot.helper_name } };
}

/** The poster's app says that the card "I booked Alex for you" stood on their screen. Once; nobody but the poster can say it. */
async function seen(user, gigId) {
  const { data, error } = await supabaseAdmin.rpc('see_task_booking', { p_gig_id: gigId, p_user_id: user.id });
  if (error) throw hold.failed('see_task_booking', error);
  if (!data.ok) throw new DealError(404, 'BOOKING_NOT_FOUND', 'Not found');
  if (data.first) require('../../notificationService').emitGigChanged(gigId, 'status-change');
}

/** Not earlier than half an hour before the agreed time: { code, error }, or null. Only for a booking that Pantopus made. */
async function startRefusal(gig, now = Date.now()) {
  if (!gig.address_from) return null;
  const attempt = await attemptOf(gig);
  if (!attempt) return null;
  const from = startFrom(gig, await hoursNow(gig, attempt));
  return now < from ? { code: 'TOO_EARLY', error: startLine(from, attempt.local_timezone, now) } : null;
}
/** A booked task isn't moved closer than two hours from now, or than two hours after its helper reads the address: { code, error }, or null. */
async function moveRefusal(gig, to, now = Date.now()) {
  if (!gig.address_from) return null;
  const attempt = await attemptOf(gig);
  return attempt && to < Math.max(now, Date.parse(gig.address_from)) + 2 * HOUR ? { code: 'TOO_SOON', error: `Give ${attempt.terms_snapshot.helper_name} at least two hours.` } : null;
}

// ─── While the bank is asked ───────────────────────────────────────────────

/** The attempt that the bank is being asked for, for this task, or null. */
async function askedFor(gigId) {
  const { data, error } = await hold.attempts().eq('terms_snapshot->>gig_id', gigId).eq('dispatch_state', 'claiming').limit(1);
  if (error) throw hold.failed('Booking read failed', error);
  return data[0] || null;
}
/** The attempt whose checkout Pantopus began and hasn't closed yet, though the bank has answered, or null. */
async function lettingGo(gigId) {
  const { data: open, error } = await supabaseAdmin.from('GigPaymentAcceptance').select('id').eq('gig_id', gigId).in('state', ['initializing', 'pending', 'canceling']);
  if (error) throw hold.failed('Checkouts read failed', error);
  if (!open.length) return null;
  const { data: own, error: unread } = await hold.attempts().in('terms_snapshot->>acceptance_id', open.map((one) => one.id)).limit(1);
  if (unread) throw hold.failed('Booking read failed', unread);
  return own[0] || null;
}
/** Which of these offers have a payment that Pantopus began, whether the bank is asked right now or its hold is being let go: Set(offer id). Never one that the poster began by hand. */
async function ownCheckouts(bidIds) {
  if (!bidIds.length) return new Set();
  const { data: open, error } = await supabaseAdmin.from('GigPaymentAcceptance').select('id, bid_id').in('bid_id', bidIds).in('state', ['initializing', 'pending', 'canceling']);
  if (error) throw hold.failed('Checkouts read failed', error);
  if (!open.length) return new Set();
  const { data: own, error: unread } = await hold.attempts().in('terms_snapshot->>acceptance_id', open.map((one) => one.id));
  if (unread) throw hold.failed('Booking read failed', unread);
  const ours = new Set(own.map((one) => one.terms_snapshot.acceptance_id));
  return new Set(open.filter((one) => ours.has(one.id)).map((one) => one.bid_id));
}
const STILL_PAYING = 'The payment is being made right now. If it doesn’t go through, you can withdraw then.';
/**
 * The tasks where this helper is shown Withdraw while their offer is being paid (wish(…, 'withdraw')): Set(task id). Once Pantopus can book for anybody it is every one of them: otherwise the button would
 * tell a helper whether Pantopus or the poster is paying (21-hiring-hold-contract.md, 7.1). A payment by hand then refuses the tap. While that is off, only one that Pantopus still asks the bank for.
 */
async function withdrawable(bids, userId) {
  const gigIds = bids.filter((one) => one.status === 'pending_payment').map((one) => one.gig_id);
  if (!gigIds.length) return new Set();
  if (await asksWhatWasRead()) return new Set(gigIds);
  const { data, error } = await hold.attempts().in('terms_snapshot->>gig_id', gigIds).eq('reservation_state', 'reserved').eq('dispatch_state', 'claiming');
  if (error) { logger.warn('taskBooking.withdrawable_unread', { error: error.message }); return new Set(); }
  return new Set(data.filter((one) => String(one.terms_snapshot.helper_id) === String(userId)).map((one) => one.terms_snapshot.gig_id));
}
/**
 * The offers of a task as its poster's lists read them. The one that Pantopus is booking says so (`being_booked`, badge "Checking payment") and isn't `pending_payment`: an installed app offers to finish the
 * payment for that. For a status it doesn't know the website and the iPhone show no button; Android up to 3.0.0 shows "Accept", and for `declined` nothing beside the badge. That badge is only there for a task
 * with a list. (Whoever pays all the same is refused, BEING_BOOKED.) `client`: the app's own word for itself, X-Client-Platform. `badge: false`: a list that has none.
 */
async function asListed(rows, { client = '', listed = false, badge = true } = {}) {
  const own = await ownCheckouts(rows.filter((one) => one.status === 'pending_payment').map((one) => one.id));
  if (!own.size) return rows;
  const status = listed && /^android\b/.test(client) ? 'declined' : 'checking';
  return rows.map((one) => (own.has(one.id) ? { ...one, status, being_booked: true, ...(badge ? { badge: badges.CHECKING } : {}) } : one));
}
/** Before an offer is paid for, finished, countered or passed on by hand. */
async function assertNotOurs(bidId) {
  if ((await ownCheckouts([bidId])).size) throw new DealError(409, 'BEING_BOOKED', 'I’m booking this one right now. Look again in a moment.');
}
const beingBooked = (name) => new DealError(409, 'BEING_BOOKED', `I’m booking ${name} right now. Look again in a moment.`);
/** Before the poster pays for somebody by hand, or changes the task: refused for as long as the bank is asked. */
async function assertNotAsked(gigId, change = false) {
  const asked = await askedFor(gigId);
  if (!asked) return;
  const { helper_name: name } = asked.terms_snapshot;
  throw change ? new DealError(409, 'BEING_BOOKED', `I’m booking ${name} right now. Change it in a moment, or stop the booking.`) : beingBooked(name);
}
const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
/**
 * What one of them wants in that moment is kept with the attempt (wish_of_task_hold), and the bank's answer is waited for a little. Answers null when nobody is being booked, 'done' once that is decided and
 * nothing is held any more, or 'later' when the bank takes longer: then it is done with its answer (granted).
 */
async function wish(gigId, what, by, more = null) {
  const { data, error } = await supabaseAdmin.rpc('wish_of_task_hold', { p_gig_id: gigId, p_what: what, p_by: by, p_more: more });
  if (error) throw hold.failed('wish_of_task_hold', error);
  if (!data.asked) return null;
  for (let i = 0; i < 40; i += 1) {
    await wait(250);
    const attempt = await hold.readAttempt(data.attempt_id);
    if (did(attempt, 'booked') || attempt.reservation_state === 'released') return 'done';
  }
  return 'later';
}
/** Done once nothing stands in its way: the server that asked the bank does it, or the next sweep. Each can be done twice without harm. */
async function granted(attempt, { what, more }) {
  if (what === 'cancel') {
    const { data: user } = await supabaseAdmin.from('User').select('*').eq('id', attempt.user_id).maybeSingle();
    await require('../../gigStopService').execute({ ...more, user });
  } else if (what === 'withdraw') await require('../../gigWithdraw').withdraw(attempt.provider_ref, more?.reason || null);
}

// ─── Its receipt ───────────────────────────────────────────────────────────

const FEE = { late_cancel: 'a late cancellation', poster_no_show: 'nobody was there at the agreed time' };
const HAPPENED = {
  asked: () => 'Asked the bank for the hold', held: ({ cents }) => `The bank held ${words.dollars(cents)}`, booked: (_, name) => `Booked ${name}`, seen: () => 'You opened the booking', letting_go: () => 'It couldn’t stay, so nobody was booked', let_go: () => 'The hold was let go',
  nothing: ({ why }) => ({ declined: 'Your card was declined', needs_you: 'Your bank wanted you to approve it' }[why] || 'Nothing was held'), charged: ({ cents }) => `You paid ${words.dollars(cents)}`, fee: ({ cents, kind }) => `${words.dollars(cents)} was charged: ${FEE[kind] || 'a fee'}`,
  given_back: ({ cents }) => `${words.dollars(cents)} came back to you`, theirs: () => 'You held the amount again yourself', stopped: () => 'A second check found that you hadn’t allowed this', ended: ({ by }, name) => ({ poster: 'You canceled', helper: `${name} left` }[by] || 'It was canceled'),
};
/** How it stands now: the badge that the task's pages have, and until when canceling the whole task is free, as on the card, also after a new time. Once it has ended, that. */
async function standing(gigId, attempt, now = Date.now()) {
  const booked = did(attempt, 'booked');
  if (!booked) return { badge: badges.badge(attempt.dispatch_state === 'claiming' ? 'checking' : 'ended'), free_until: null };
  const [{ data: gig, error }, { data: bid, error: unread }] = await Promise.all([
    supabaseAdmin.from('Gig').select('status, accepted_by, payment_id, payment_status, started_at, owner_confirmed_at, scheduled_start, time_window_start')
      .eq('id', gigId).eq('user_id', attempt.user_id).maybeSingle(),
    supabaseAdmin.from('GigBid').select('status, bid_amount, starts_at, expires_at')
      .eq('id', attempt.provider_ref).eq('gig_id', gigId).eq('user_id', attempt.terms_snapshot.helper_id).maybeSingle(),
  ]);
  if (error || unread) throw new Error('Booking read failed');
  // A later, manual acceptance must never give this receipt a new cancellation window.
  if (!bid || !gig || !gig.payment_id || gig.payment_id !== attempt.payment_id || gig.accepted_by !== attempt.terms_snapshot.helper_id
      || !['assigned', 'in_progress', 'completed'].includes(gig.status)) {
    return { badge: badges.badge('canceled'), free_until: null };
  }
  const start = Date.parse(bid.starts_at || gig.scheduled_start || gig.time_window_start || attempt.occurrence_start_at);
  const free = gig.status === 'assigned' && !gig.started_at ? freeUntil(attempt, { start }) : 0;
  return { badge: badges.forBid(gig, bid, { reader: 'poster', now }), free_until: free > now ? new Date(free).toISOString() : null };
}
const HEADINGS = (name) => ({ price: 'Price', confirmed: `What ${name} had confirmed`, back: 'Back to your task' });
/** "See permission and receipt" for a task: what they allowed in the words they saw, what the helper had confirmed, and what happened. Only the poster's own. */
async function receipt(user, attempt, allowed) {
  const { gig_id: gigId, title, helper_name: name, card, why, task, offer } = attempt.terms_snapshot;
  const now = words.at(Date.now(), allowed.zone);
  const when = (value) => words.near(words.at(value, allowed.zone), now);
  const scope = require('../scope');
  const [gig, bid] = [{ category: task.category, requirements: task.requirements }, { scope: offer.scope }];
  const stands = await standing(gigId, attempt);
  return {
    offer_id: attempt.provider_ref, for: 'task', gig_id: gigId, headings: HEADINGS(name), title, price: words.dollars(attempt.reserved_cents), parts: null, badge: stands.badge, free_until: stands.free_until, card_until: attempt.processor_payment_state === 'authorized' ? attempt.provider_hold_expires_at : null,
    month: attempt.reservation_state === 'reserved' ? shared.monthView(await shared.monthOf(user.id, allowed.zone), allowed) : null,
    allowed: { text: allowed.text, text_version: allowed.text_version, given: when(allowed.given_at), verified: shared.BODY_VERIFIED[allowed.proof.by], card: words.capital(cardOf(card)) }, why: why || null,
    confirmed: [...scope.asked(gig).filter((item) => ['included', 'poster'].includes(scope.answerOf(bid, item.key))).map((item) => ({ key: item.key, label: item.label })), { key: 'hours', label: `${words.longDay(words.at(attempt.occurrence_start_at, allowed.zone), now)}, ${words.range(words.at(attempt.occurrence_start_at, allowed.zone), words.at(attempt.occurrence_end_at, allowed.zone))}` }],
    happened: attempt.events.filter((one) => Object.hasOwn(HAPPENED, one.did)).map((one) => ({ at: one.at, when: when(one.at), text: HAPPENED[one.did](one, name) })),
  };
}

module.exports = { before, forDeal, linesFor, attemptOf, hoursNow, freeUntil, besideStop, viewFor, beside, besideBid, asksWhatWasRead, keyOf, forCompare, startRefusal, moveRefusal, bookedOf, seen, askedFor, withdrawable, STILL_PAYING, asListed, assertNotOurs, assertNotAsked, wish, granted, receipt };
