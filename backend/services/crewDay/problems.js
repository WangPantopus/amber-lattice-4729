'use strict';

/**
 * "Something's wrong": a household's report pauses the charge (or, once charged, the crew's payout) for that home alone
 * and opens a case Pantopus support owns, answered by 5 PM the next business day. The crew sees the note so it can put it
 * right (./cases.js); every other home carries on. Support adds notes, lets the charge go ahead, takes money off, gives it back, or
 * closes the case; the household keeps a private record of what was decided.
 */

const crypto = require('crypto');
const { DateTime } = require('luxon');

const logger = require('../../utils/logger');
const supabaseAdmin = require('../../config/supabaseAdmin');
const rules = require('./rules');
const store = require('./store');
const bookings = require('./bookings');
const money = require('./money');
const again = require('./again');
const cards = require('./cards');
const notices = require('./notices');
const photos = require('./photos');

const { CrewDayError } = rules;
const invalid = (message, field) => new CrewDayError(422, 'VALIDATION', message, field ? { field } : {});
const nowIso = () => new Date().toISOString();
const KINDS = { missed: 'The crew missed something', damage: 'Something was damaged', no_show: "The crew didn't come", charge: 'A problem with the price or charge', other: 'Something else' };
const REPORTABLE = ['booked', 'on_the_way', 'done', 'paid', 'payment_failed'];
// After a charge a problem can still be reported for this long.
const AFTER_CHARGE_DAYS = 14;

/** 5 PM local on the next business day (Monday after a Friday or a weekend). */
function nextBusinessDayFivePm(timezone, now = new Date()) {
  let at = DateTime.fromJSDate(now).setZone(timezone || rules.DEFAULT_TIMEZONE).plus({ days: 1 });
  while (at.weekday > 5) at = at.plus({ days: 1 });
  return at.set({ hour: 17, minute: 0, second: 0, millisecond: 0 }).toUTC().toISO();
}

// Whoever answers a case has it done this long before the hold on the card ends.
const BEFORE_HOLD_HOURS = 12;
const LEAST_ANSWER_MS = 60 * 60 * 1000;
/** When a case is answered: 5 PM on the next business day, or 12 hours before the visit's hold ends when that is earlier. What a home reads never promises later. */
function dueAt(booking, day, now = new Date()) {
  const usual = nextBusinessDayFivePm(day.timezone, now);
  const ends = [...rules.ON_ROUTE, 'done'].includes(booking.status) ? Date.parse(require('./again').endsAt(booking)) : NaN;
  if (!(ends > now.getTime()) || ends - BEFORE_HOLD_HOURS * 60 * 60 * 1000 >= Date.parse(usual)) return usual;
  // So little is left that the 12 hours are over already: within the hour, and never after the hold.
  const at = Math.min(ends, Math.max(ends - BEFORE_HOLD_HOURS * 60 * 60 * 1000, now.getTime() + LEAST_ANSWER_MS));
  return new Date(Math.floor(at / 60000) * 60000).toISOString();
}

/** What a case is called: one opened by a late report says so until its household adds words of its own. */
const labelOf = (booking) => (booking.proposal?.case?.after_report && !booking.problem_note ? 'Being checked' : (booking.proposal?.case?.stopped || booking.proposal?.case?.incident) && !booking.problem_note ? 'Work stopped' : booking.proposal?.case?.late && !booking.problem_note ? 'Report came late' : KINDS[booking.problem_kind]);
const reportable = (booking, day) => REPORTABLE.includes(booking.status) && booking.service_date <= rules.todayIn(day.timezone)
  && !(booking.paid_at && Date.parse(booking.paid_at) < Date.now() - AFTER_CHARGE_DAYS * 24 * 60 * 60 * 1000);

/**
 * POST /bookings/:id/problem { kind?, note?, photo_paths? }: opens the case; again, adds a note or photos to it. One press
 * with nothing said yet pauses the money at once; what is wrong can follow.
 */
async function report(bookingId, who, body = {}) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await reportAsRead(bookingId, who, body); // eslint-disable-line no-await-in-loop -- the next try only when something else was written on the visit in between
    } catch (err) {
      // Nothing of this report is written then. What came in between, staff's decision about money for instance, is read first and stays.
      if (!err.unwritten || attempt >= 4) throw err;
    }
  }
}
const onlyAsRead = (booking, fields) => bookings.transition(booking, [booking.status], fields, asRead(booking)).catch((err) => { throw err.code === 'CHANGED' ? Object.assign(err, { unwritten: true }) : err; });
async function reportAsRead(bookingId, who, body) {
  const { booking, day } = await bookings.householdBooking(bookingId, who);
  const note = bookings.text(body.note, 1000);
  const added = body.photo_paths == null ? [] : photos.validPaths(booking, 'problem', body.photo_paths, { min: 0, max: 4 });
  if (!added) throw invalid('Add up to four photos.', 'photo_paths');
  const all = [...new Set([...(booking.problem_photo_paths || []), ...added])];
  if (all.length > 4) throw invalid('A report holds up to four photos.', 'photo_paths');
  if (body.kind !== undefined && !KINDS[body.kind]) throw invalid('Pick what went wrong.', 'kind');
  if (booking.problem_status === 'open') {
    if (!note && !added.length) return booking;
    // The first words after a bare press say what the report is about.
    const first = !booking.problem_note && note ? { problem_note: note, problem_kind: body.kind || booking.problem_kind } : {};
    const updated = await onlyAsRead(booking, { problem_photo_paths: all, ...first });
    await store.addEvent({ day, booking: updated, actorUserId: who.userId, actorRole: 'household', kind: 'problem_note', data: { note: note || 'Added photos.', photos: added.length }, visibleTo: 'both' });
    if (first.problem_note) await notices.problemReported(day, updated).catch(() => {});
    return updated;
  }
  const kind = body.kind || 'other';
  if (!reportable(booking, day)) throw new CrewDayError(409, 'NOT_REPORTABLE', 'You can report a problem from the day of your visit.');
  // The case is open before anything else: the charge asks for it first.
  const updated = await onlyAsRead(booking, { problem_status: 'open', problem_kind: kind, problem_note: note, problem_photo_paths: all,
    problem_opened_at: nowIso(), problem_due_at: dueAt(booking, day), problem_resolved_at: null, problem_resolution: null,
    // A refund support decided on that isn't all back yet stays written down, so it is finished and never made twice.
    proposal: { ...(booking.proposal || {}), case: { original_total_cents: booking.price_cents, ...(giveBack().pending(booking) ? { refund: giveBack().refundOf(booking) } : {}) } } });
  const payoutPaused = updated.status === 'paid' ? await money.pausePayout(updated) : null;
  await store.addEvent({ day, booking: updated, actorUserId: who.userId, actorRole: 'household', kind: 'problem_opened', data: { kind, note, photos: all.length,
    ...(payoutPaused === null ? {} : { payout_paused: payoutPaused }) }, visibleTo: 'both' });
  await notices.problemReported(day, updated).catch(() => {});
  await notices.problemOpened(day, updated).catch(() => {});
  return updated;
}

/** Closes the case with what was decided. Without one open (a household that called support) the outcome is kept the same way. */
// One decision at a time: a visit that changed since it was read (the payer just accepted an offer) is looked at again.
const asRead = (booking) => (q) => q.eq('updated_at', booking.updated_at);
// An accepted lower price is on its way to the card for at most this long.
const ACCEPTING_MS = 15 * 60 * 1000;

const giveBack = () => require('./giveBack');
/** The visit when all of it is back; else what is true, for the person at Pantopus who pressed. It goes on by itself. */
function backOrSay(booking) {
  if (!giveBack().pending(booking)) return booking;
  throw new CrewDayError(409, 'REFUND_PENDING', giveBack().text(booking, 'operator'));
}

async function settle(booking, day, operatorId, resolution, note, { pay = null, money_off: off = null, ...fields } = {}) {
  const own = await require('./caseFile').ownAppeal(booking, operatorId);
  // A return visit agreed or made before this decision is over with it: an appeal starts anew, and nobody accepts the old one.
  const now = require('./caseFile').withoutReturn(booking);
  const proposal = { ...(booking.proposal || {}), case: { ...now, original_total_cents: now.original_total_cents ?? booking.price_cents, closed_by: 'support', decided: { by: operatorId, at: nowIso() }, ...(now.offer?.status === 'open' ? { offer: { ...now.offer, status: 'replaced' } } : {}) }, ...(pay ? { pay: { ...again.payOf(booking), ...pay } } : {}), ...(off ? { staff_money: staffMoney(booking, off) } : {}) };
  const updated = await bookings.transition(booking, [booking.status], { proposal, problem_status: 'resolved', problem_resolution: resolution, problem_resolved_at: nowIso(), ...fields },
  (q) => asRead(booking)(['done', 'payment_failed'].includes(booking.status) ? money.unclaimed('charge_claimed_at')(q) : q));
  await store.addEvent({ day, booking: updated, actorUserId: operatorId, actorRole: 'operator', kind: 'problem_resolved', data: { resolution, ...(note ? { note } : {}) }, visibleTo: 'both' });
  // Allowed, and written down for staff.
  if (own) await store.addEvent({ day, booking: updated, actorUserId: operatorId, actorRole: 'operator', kind: 'own_appeal', visibleTo: 'operator' });
  return updated;
}

/** All of what support gave back is back: the case it answered is closed, the payout goes on, and the household hears. `booking` carries the finished refund. */
async function gaveBack(booking) {
  const { note = null, operator_id: operatorId = null, resolution, from_cents: from, to_cents: to, at: decidedAt } = giveBack().refundOf(booking);
  const day = await store.getDay(booking.crew_day_id);
  // What was reported or appealed after the decision hasn't been answered by it: that case stays open, and its payout waits.
  const since = [booking.problem_opened_at, ...Object.values(booking.proposal.case.appeals || {}).map((one) => one.at)].some((at) => at && Date.parse(at) > Date.parse(decidedAt));
  const unanswered = booking.problem_status === 'open' && since;
  const settled = unanswered ? await bookings.transition(booking, ['paid', 'refunded'], { proposal: booking.proposal }, asRead(booking)) : await settle(booking, day, operatorId, resolution, note);
  if (!unanswered && settled.status === 'paid') await money.resumePayout(settled);
  await notices.problemUpdate(day, settled, [`${await cards.refundedText(settled, to - from)} Your bank can take a few days to show it.`, again.theirs(note)].filter(Boolean).join(' ')).catch(() => {});
  return settled;
}

// The same person, the same sum and the same words on the same visit within this long are one decision that was sent twice.
const SAME_MS = 10 * 60 * 1000;
/**
 * What staff gave back or took off, the newest last: { by, amount_cents, note, at, price_cents, back_cents, refund_id?, to_cents? }, with what the visit cost and what was back after it. It is written in the same update as the
 * decision, and that update goes through only on the visit as it was read, so of two at the very same moment one is written and the other one finds it.
 */
const staffMoney = (booking, one) => [...(booking.proposal?.staff_money || []), one].slice(-10);
/** This decision, when it was made already. One whose money the bank sent back again doesn't count. */
const madeBefore = (booking, operatorId, amount, note) => (booking.proposal?.staff_money || []).findLast((was) => String(was.by) === String(operatorId) && was.amount_cents === amount && (was.note || null) === (note || null)
  && Date.parse(was.at) > Date.now() - SAME_MS && (!was.refund_id || (booking.refunded_cents || 0) >= was.to_cents || (giveBack().pending(booking) && giveBack().refundOf(booking).id === was.refund_id))) || null;
const backOf = (booking) => booking.refunded_cents || 0;
/**
 * A page that doesn't say what it showed (`seen`) may be an old one: somebody else gave something back since it was opened, or this very press came through long ago with its answer lost. Then
 * nothing is done. The person reads who gave back how much and when, and the visit as it is now; once told, they go on with another note, as for doing the same once more. That they were told is
 * written down first: whoever presses the same again without reading hears the same again.
 */
async function mustHaveSeen(booking, day, operatorId, amount, note) {
  const list = booking.proposal?.staff_money || [];
  const last = list[list.length - 1];
  const less = backOf(booking) > 0 || list.length > 0 || (booking.line_items || []).some((item) => item.kind === 'credit' || item.taken_off);
  if (!less) return;
  const now = { price_cents: booking.price_cents, back_cents: backOf(booking) };
  const asNow = (one) => one.price_cents === now.price_cents && one.back_cents === now.back_cents;
  const same = (one) => one.amount_cents === amount && (one.note || null) === (note || null);
  const mine = last && String(last.by) === String(operatorId);
  // Their own decision was the last thing that happened here: they know it, and only the same press once more is a question.
  if (mine && asNow(last) && !same(last)) return;
  const told = (booking.proposal?.staff_told || []).filter((one) => String(one.by) === String(operatorId) && asNow(one));
  if (told.length && !told.some(same)) return;
  const at = last && `${rules.formatTime(last.at, day.timezone)} on ${rules.formatDay(DateTime.fromISO(last.at).setZone(day.timezone).toISODate())}`;
  const name = mine || !last ? 'You' : (await require('./caseFile').staff().catch(() => [])).find((one) => String(one.id) === String(last.by))?.name || 'Somebody else at Pantopus';
  const sum = last && rules.formatReceipt(last.amount_cents);
  const what = last ? `${name} ${last.refund_id ? `gave back ${sum}` : `took ${sum} off`} at ${at}.` : 'This visit got cheaper, or money went back, since it was booked.';
  // A refund that the household's bank sent back stays counted as given back, and is made again from the list of those (../returnedRefunds.js), never by a second decision here.
  const owed = now.back_cents ? await giveBack().notArrived(booking) : 0;
  const stands = booking.status === 'cancelled' ? 'The charge was canceled, so there is nothing to take off or give back.' : `It costs ${rules.formatReceipt(now.price_cents)} now${now.back_cents ? `, and ${rules.formatReceipt(now.back_cents)} was given back` : ''}.${owed ? ` Their bank sent ${rules.formatReceipt(owed)} of it back to us. Make that refund again in Stripe.` : ''}`;
  await money.patch(booking.id, { proposal: { ...(booking.proposal || {}), staff_told: [...(booking.proposal?.staff_told || []), { by: operatorId, amount_cents: amount, note: note || null, ...now, at: nowIso() }].slice(-10) } }, asRead(booking));
  throw Object.assign(new CrewDayError(409, 'CHANGED', `Nothing was done now. ${what} ${stands}${booking.status === 'cancelled' ? '' : ' To do more, write a different note.'}`), { now: booking.id });
}
/** The visit as it is now, and that nothing was done a second time: never silent, since somebody may really have meant it twice. */
function saidAlready(booking, day, was) {
  const sum = rules.formatReceipt(was.amount_cents);
  const more = (booking.price_cents || 0) > (booking.refunded_cents || 0) && booking.status !== 'cancelled' ? ' To do it once more, write a different note.' : '';
  return { ...booking, repeat_text: `You already ${was.refund_id ? `gave back ${sum}` : `took ${sum} off`} at ${rules.formatTime(was.at, day.timezone)}.${more}` };
}

/**
 * POST /api/admin/street-days/visits/:id/problem { action: note|release|refund|resolve, amount_cents, note, seen? }
 * `amount_cents` goes with every refund, also one of all that is left: a missing one is an empty box or one the page
 * couldn't read, never "all of it". `seen` { price_cents, refunded_cents }: what the page showed. A refund sent twice answers with `repeat_text`.
 */
async function operatorAction(bookingId, operatorId, body = {}) {
  try {
    return await act(bookingId, operatorId, body);
  } catch (err) {
    // Two at the very same moment: the other one was written first. Once more, on the visit as it is now: the same press answers as a repeat, and anybody else reads what was decided.
    if (body.action !== 'refund' || err.code !== 'CHANGED' || err.now) throw err;
    return act(bookingId, operatorId, body);
  }
}

async function act(bookingId, operatorId, body) {
  if (body.action === 'refund' && body.amount_cents == null) throw new CrewDayError(422, 'AMOUNT_NEEDED', 'Refresh this page and enter the amount.', { field: 'amount_cents' });
  // A charge that already went through is seen first, so nothing below asks the card again or "cancels" money taken.
  let booking = await money.settled(await bookings.loadBooking(bookingId));
  if (!booking || booking.status === 'unverified') throw new CrewDayError(404, 'NOT_FOUND', "We couldn't find that visit.");
  const day = await store.getDay(booking.crew_day_id);
  const note = bookings.text(body.note, 1000);
  const tell = (after, line) => notices.problemUpdate(day, after, [line, again.theirs(note)].filter(Boolean).join(' ')).catch(() => {});
  const open = booking.problem_status === 'open';
  if (body.action === 'take') return require('./caseFile').take(booking, day, operatorId);
  if (body.action === 'hand_over') return require('./caseFile').handOver(booking, day, operatorId, body);
  if (body.action === 'note') {
    if (!note) throw invalid('Write the note.', 'note');
    await store.addEvent({ day, booking, actorUserId: operatorId, actorRole: 'operator', kind: 'operator_note', data: { note }, visibleTo: 'both' });
    await tell(booking, null);
    return booking;
  }
  // An urgent stop that came too late can wait for an answer on a visit with no open problem.
  if (!open && !['refund', 'clear'].includes(body.action)) throw new CrewDayError(409, 'NO_OPEN_PROBLEM', 'This visit has no open problem.');
  const was = body.action === 'refund' ? madeBefore(booking, operatorId, Number(body.amount_cents), note) : null;
  if (was && !giveBack().pending(booking)) return saidAlready(booking, day, was);
  const accepting = booking.proposal?.case?.offer;
  if (open && accepting?.kind === 'lower_price' && accepting.status === 'accepted' && Date.parse(accepting.answered_at) > Date.now() - ACCEPTING_MS) {
    throw new CrewDayError(409, 'CHANGED', 'The household just accepted the crew\'s offer. Refresh to see how it settled.');
  }
  if (body.action === 'cover') return require('./cases').answerCover(booking, day, operatorId, body);
  if (body.action === 'clear') {
    if (!note) throw invalid('Write a note for the crew.', 'note');
    return require('./stops').clear(booking, day, operatorId, note);
  }
  if (['release', 'resolve'].includes(body.action) && booking.proposal?.case?.stopped && (rules.stopped(booking) || (booking.status === 'done' && booking.price_cents === booking.proposal.case.original_total_cents))) {
    throw new CrewDayError(409, 'STOPPED_WORK', 'This work was stopped, so its full price can\'t be charged. Take off what wasn\'t done, or all of it.');
  }
  if (giveBack().pending(booking) && body.action !== 'note') {
    // The same press again goes on with the same refund. Anything else waits until it is back.
    const { from_cents: from, to_cents: to, operator_id: by, at } = giveBack().refundOf(booking);
    if (body.action === 'refund' && Number(body.amount_cents) === to - from && String(by) === String(operatorId)) {
      const after = await giveBack().goOn(booking.id);
      if (giveBack().pending(after)) throw new CrewDayError(409, 'REFUND_PENDING', `You already decided this at ${rules.formatTime(at, day.timezone)}. ${giveBack().text(after, 'operator')}`);
      return saidAlready(after, day, { amount_cents: to - from, at, refund_id: true });
    }
    throw new CrewDayError(409, 'REFUND_PENDING', `${giveBack().looked(booking) ? '' : 'A refund is still on its way. '}${giveBack().text(booking, 'operator')}`);
  }
  if (body.action === 'release' || body.action === 'resolve') {
    if (!note) throw invalid('Write a note for the household and the crew.', 'note');
    // A late report that support accepts is charged when its household's 24 hours are over, never sooner.
    const looking = rules.lateReport(booking) && Date.parse(booking.charge_due_at) > Date.now();
    const settled = await settle(booking, day, operatorId, body.action === 'release' ? 'released' : 'resolved', note,
      body.action === 'release' && booking.status === 'done' && !looking ? { charge_due_at: nowIso() } : {});
    if (settled.status === 'paid') await money.resumePayout(settled);
    const after = body.action === 'release' && settled.status === 'done' && !looking ? await money.charge(settled, { reason: 'released' }) : settled;
    await tell(after, after.status === 'paid' && settled.status === 'done' ? await cards.chargedText(after) : looking ? `We checked the crew's late report. ${again.chargesItself(after) ? `We'll charge ${rules.formatReceipt(after.price_cents)} ${rules.formatDeadline(after.charge_due_at, day.timezone)}, unless you report a problem.` : again.LOOK}` : 'Your case is closed.');
    return after;
  }
  if (body.action !== 'refund') throw invalid('Pick note, clear, release, refund or resolve.', 'action');
  const left = (booking.price_cents || 0) - (booking.refunded_cents || 0);
  const amount = Number(body.amount_cents);
  if (body.seen != null && (body.seen.price_cents !== booking.price_cents || body.seen.refunded_cents !== (booking.refunded_cents || 0))) {
    throw new CrewDayError(409, 'CHANGED', 'This changed since you opened it. Refresh and look again before you decide.');
  }
  if (body.seen == null && Number.isInteger(amount) && amount > 0) await mustHaveSeen(booking, day, operatorId, amount, note);
  if (!Number.isInteger(amount) || amount <= 0 || amount > left) throw invalid(`Give back from $0.01 to ${rules.formatReceipt(left)}.`, 'amount_cents');
  const decision = { by: operatorId, amount_cents: amount, note, at: nowIso(), price_cents: booking.price_cents - (booking.status === 'paid' ? 0 : amount), back_cents: backOf(booking) + (booking.status === 'paid' ? amount : 0) };
  if (booking.status === 'paid') {
    if (await giveBack().begun(booking)) throw new CrewDayError(409, 'REFUND_PENDING', 'An earlier refund for this visit is still on its way. Refresh in a few minutes to see what went back, then decide.');
    // Written down first, with the crew's open offer closed, so nobody accepts it while this money goes back.
    const now = booking.proposal?.case || {};
    const refund = giveBack().decided(booking, amount, { by: 'support', resolution: amount === left ? 'refunded' : 'partial_refund', note, operator_id: operatorId });
    const taken = await bookings.transition(booking, ['paid'], { proposal: { ...(booking.proposal || {}), staff_money: staffMoney(booking, { ...decision, at: refund.at, refund_id: refund.id, to_cents: refund.to_cents }), case: { ...now, original_total_cents: now.original_total_cents ?? booking.price_cents, refund, ...(now.offer?.status === 'open' ? { offer: { ...now.offer, status: 'replaced' } } : {}) } } }, asRead(booking));
    await money.pausePayout(taken).catch((err) => logger.warn('crewDay.payout_not_paused', { bookingId: booking.id, error: err.message }));
    return backOrSay(await giveBack().goOn(taken.id));
  }
  // Stopped work nobody priced: support decides on it as if it had been reported.
  if (rules.stopped(booking) && booking.started_at) booking = await require('./stops').asReported(booking, operatorId);
  // Taken by its bank before the work: there is no charge of ours to refund.
  if (again.tookEarly(booking)) throw new CrewDayError(409, 'NOTHING_TO_REFUND', 'The bank has taken money for this visit before its work. Refund it in Stripe; this page follows within ten minutes.');
  if (!['done', 'payment_failed'].includes(booking.status)) throw new CrewDayError(409, 'NOTHING_TO_REFUND', 'There is no payment of this visit to give back.');
  if (booking.charge_claimed_at && Date.parse(booking.charge_claimed_at) > Date.now() - 15 * 60 * 1000) {
    throw new CrewDayError(409, 'CHANGED', 'A charge may be going through right now. Refresh in a minute and try again.');
  }
  await require('./debits').mustBeFree(booking);
  // Before the charge, money off means less is charged; all of it means nothing is.
  if (amount === left) {
    const cancelled = await settle(booking, day, operatorId, 'refunded', note, { money_off: decision, status: 'cancelled', cancelled_by: 'operator', cancelled_at: nowIso(), cancel_reason: 'waived' });
    await money.letGo(cancelled);
    // Read again: letting go may have found that its bank has the money already, and then nobody reads that they pay nothing.
    const after = await bookings.readAfter(cancelled);
    await tell(after, `We cancelled the ${rules.formatReceipt(left)} charge. You pay nothing.${again.asksBank(after) && !again.bankTook(after) ? ` ${again.nothing(after)}` : ''}`);
    return after;
  }
  const workTax = require('./workTax');
  const own = workTax.staysOnDate(booking);
  // A payment that nobody knows the end of is for the old sum: first its bank answers.
  if (own && (again.silent(booking) || again.checking(booking))) throw new CrewDayError(409, 'CHANGED', 'We\'re still finding out what its bank did with the last payment. Try again in a few minutes.');
  const said = own && booking.price_cents - amount >= 50 ? await workTax.lowered(day, booking, booking.price_cents - amount) : null;
  // With its own sales tax it can be one cent more than was pressed.
  const total = said ? said.terms.total_cents : booking.price_cents - amount;
  if (total < 50) throw invalid('A card can\'t be charged less than $0.50. Take a little less off, or cancel the whole charge.', 'amount_cents');
  const lowered = await settle(booking, day, operatorId, 'partial_refund', note, { money_off: { ...decision, price_cents: total }, charge_due_at: nowIso(),
    // Nobody in the household said yes to this charge: it is asked, unless the hold they approved can be taken for less.
    pay: again.mark(booking, total, { by: 'support' }),
    ...(said ? workTax.loweredTo(day, booking, said, 'support') : { price_cents: total, tax_cents: rules.taxInside(total, require('./taxAdded').rateOf(day, booking)),
      line_items: [...booking.line_items, { kind: 'credit', id: crypto.randomUUID(), label: 'Taken off by Pantopus support', price_cents: -amount }] }) });
  const after = await money.chargeLower(lowered);
  await tell(after, `We took ${rules.formatReceipt(booking.price_cents - total)} off.${after.status === 'paid' ? ` ${await cards.chargedText(after)}` : ''}`);
  return after;
}

module.exports = { KINDS, labelOf, reportable, report, gaveBack, operatorAction, dueAt, nextBusinessDayFivePm };
