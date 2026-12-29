'use strict';

/**
 * "Something's wrong": a household's report pauses the charge (or, once charged, the crew's payout) for that home alone
 * and opens a case Pantopus support owns, answered by 5 PM the next business day. The crew sees the note so it can put it
 * right (./cases.js); every other home carries on. Support adds notes, lets the charge go ahead, takes money off, gives it back, or
 * closes the case; the household keeps a private record of what was decided.
 */

const crypto = require('crypto');
const { DateTime } = require('luxon');

const supabaseAdmin = require('../../config/supabaseAdmin');
const rules = require('./rules');
const store = require('./store');
const bookings = require('./bookings');
const money = require('./money');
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

/** What a case is called: one opened by a late report says so until its household adds words of its own. */
const labelOf = (booking) => ((booking.proposal?.case?.stopped || booking.proposal?.case?.incident) && !booking.problem_note ? 'Work stopped' : booking.proposal?.case?.late && !booking.problem_note ? 'Report came late' : KINDS[booking.problem_kind]);
const reportable = (booking, day) => REPORTABLE.includes(booking.status) && booking.service_date <= rules.todayIn(day.timezone)
  && !(booking.paid_at && Date.parse(booking.paid_at) < Date.now() - AFTER_CHARGE_DAYS * 24 * 60 * 60 * 1000);

/**
 * POST /bookings/:id/problem { kind?, note?, photo_paths? }: opens the case; again, adds a note or photos to it. One press
 * with nothing said yet pauses the money at once; what is wrong can follow.
 */
async function report(bookingId, who, body = {}) {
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
    const updated = await bookings.transition(booking, [booking.status], { problem_photo_paths: all, ...first });
    await store.addEvent({ day, booking: updated, actorUserId: who.userId, actorRole: 'household', kind: 'problem_note', data: { note: note || 'Added photos.', photos: added.length }, visibleTo: 'both' });
    if (first.problem_note) await notices.problemReported(day, updated).catch(() => {});
    return updated;
  }
  const kind = body.kind || 'other';
  if (!reportable(booking, day)) throw new CrewDayError(409, 'NOT_REPORTABLE', 'You can report a problem from the day of your visit.');
  // The case is open before anything else: the charge asks for it first.
  const updated = await bookings.transition(booking, [booking.status], { problem_status: 'open', problem_kind: kind, problem_note: note, problem_photo_paths: all,
    problem_opened_at: nowIso(), problem_due_at: nextBusinessDayFivePm(day.timezone), problem_resolved_at: null, problem_resolution: null,
    proposal: { ...(booking.proposal || {}), case: { original_total_cents: booking.price_cents } } });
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

async function settle(booking, day, operatorId, resolution, note, fields = {}) {
  const now = booking.proposal?.case || {};
  const proposal = { ...(booking.proposal || {}), case: { ...now, original_total_cents: now.original_total_cents ?? booking.price_cents, closed_by: 'support', ...(now.offer?.status === 'open' ? { offer: { ...now.offer, status: 'replaced' } } : {}) } };
  const updated = await bookings.transition(booking, [booking.status], { proposal, problem_status: 'resolved', problem_resolution: resolution, problem_resolved_at: nowIso(), ...fields },
  (q) => asRead(booking)(['done', 'payment_failed'].includes(booking.status) ? money.unclaimed('charge_claimed_at')(q) : q));
  await store.addEvent({ day, booking: updated, actorUserId: operatorId, actorRole: 'operator', kind: 'problem_resolved', data: { resolution, ...(note ? { note } : {}) }, visibleTo: 'both' });
  return updated;
}

// A refund the bank refused for good is asked for again under the next of these; anything else keeps its first one.
const REFUND_TRIES = 3;

/**
 * The request a refund is known by at the payment company: the same decision (`key`) asks for the same refund however often
 * it is tried, so one whose answer was lost is found again and never made twice.
 */
async function refundRequestId(key, paymentId, amount) {
  const { uuidFrom } = require('../businessMoney/invoicePayments');
  const ids = Array.from({ length: REFUND_TRIES }, (_, n) => uuidFrom(`crew-day-refund:v1:${key}:${paymentId}:${amount}:${n}`));
  const { data, error } = await supabaseAdmin.from('PaymentRefundRequest').select('id, status').in('id', ids);
  if (error) throw store.unavailable('refund_requests', error);
  const refused = new Set(data.filter((r) => ['failed', 'canceled'].includes(r.status)).map((r) => r.id));
  const id = ids.find((one) => !refused.has(one));
  if (!id) throw new CrewDayError(409, 'REFUND_FAILED', 'The bank refused this refund several times. Pantopus support has to look at the payment.');
  return id;
}

/** Money back, after the charge: all of it, or part (the crew's share is priced again for what is left). `key` names the decision. */
async function refundPaid(booking, amount, operatorId, { key, description = 'Crew Day support refund' }) {
  // The latest extra first, the visit's own payment last.
  const payments = [...((await money.paymentsOf([booking])).get(String(booking.id)) || [])].reverse();
  if (!payments.length) throw new CrewDayError(409, 'NO_PAYMENT', "We couldn't find this visit's payment.");
  let left = amount;
  for (const payment of payments) {
    /* eslint-disable no-await-in-loop -- a payment or two */
    const kept = payment.amount_total - (payment.refunded_amount || 0);
    const part = Math.min(left, kept);
    if (part <= 0) continue;
    const result = await require('../paymentRefundService').create({ paymentId: payment.id, amount: part === kept ? null : part,
      reason: 'other', actorId: operatorId, actorMode: 'policy', businessPartial: true, requestId: await refundRequestId(key, payment.id, part), description });
    if (!result?.success) throw new CrewDayError(502, 'REFUND_FAILED', "The refund didn't go through. Check the payment and try again.");
    left -= part;
    /* eslint-enable no-await-in-loop */
  }
}

/** POST /api/admin/crew-days/bookings/:id/problem { action: note|release|refund|resolve, amount_cents?, note } */
async function operatorAction(bookingId, operatorId, body = {}) {
  // A charge that already went through is seen first, so nothing below asks the card again or "cancels" money taken.
  let booking = await money.settled(await bookings.loadBooking(bookingId));
  if (!booking || booking.status === 'unverified') throw new CrewDayError(404, 'NOT_FOUND', "We couldn't find that visit.");
  const day = await store.getDay(booking.crew_day_id);
  const note = bookings.text(body.note, 1000);
  const tell = (after, line) => notices.problemUpdate(day, after, [line, note].filter(Boolean).join(' ')).catch(() => {});
  const open = booking.problem_status === 'open';
  if (body.action === 'note') {
    if (!note) throw invalid('Write the note.', 'note');
    await store.addEvent({ day, booking, actorUserId: operatorId, actorRole: 'operator', kind: 'operator_note', data: { note }, visibleTo: 'both' });
    await tell(booking, null);
    return booking;
  }
  if (!open && body.action !== 'refund') throw new CrewDayError(409, 'NO_OPEN_PROBLEM', 'This visit has no open problem.');
  const accepting = booking.proposal?.case?.offer;
  if (open && accepting?.kind === 'lower_price' && accepting.status === 'accepted' && Date.parse(accepting.answered_at) > Date.now() - ACCEPTING_MS) {
    throw new CrewDayError(409, 'CHANGED', 'The household just accepted the crew\'s offer. Refresh to see how it settled.');
  }
  if (body.action === 'clear') {
    if (!note) throw invalid('Write a note for the crew.', 'note');
    return require('./stops').clear(booking, day, operatorId, note);
  }
  if (['release', 'resolve'].includes(body.action) && booking.proposal?.case?.stopped && (rules.stopped(booking) || (booking.status === 'done' && booking.price_cents === booking.proposal.case.original_total_cents))) {
    throw new CrewDayError(409, 'STOPPED_WORK', 'This work was stopped, so its full price can\'t be charged. Take off what wasn\'t done, or all of it.');
  }
  if (body.action === 'release' || body.action === 'resolve') {
    if (!note) throw invalid('Write a note for the household and the crew.', 'note');
    // A late report that support accepts is charged when its household's 24 hours are over, never sooner.
    const looking = rules.lateReport(booking) && Date.parse(booking.charge_due_at) > Date.now();
    const settled = await settle(booking, day, operatorId, body.action === 'release' ? 'released' : 'resolved', note,
      body.action === 'release' && booking.status === 'done' && !looking ? { charge_due_at: nowIso() } : {});
    if (settled.status === 'paid') await money.resumePayout(settled);
    const after = body.action === 'release' && settled.status === 'done' && !looking ? await money.charge(settled, { reason: 'released' }) : settled;
    await tell(after, after.status === 'paid' && settled.status === 'done' ? `We charged ${rules.formatReceipt(after.price_cents)} to ${cards.label(after)}.` : looking ? `We checked the crew's late report. We'll charge ${rules.formatReceipt(after.price_cents)} ${rules.formatDeadline(after.charge_due_at, day.timezone)}, unless you report a problem.` : 'Your case is closed.');
    return after;
  }
  if (body.action !== 'refund') throw invalid('Pick note, clear, release, refund or resolve.', 'action');
  const left = (booking.price_cents || 0) - (booking.refunded_cents || 0);
  const amount = body.amount_cents == null ? left : Number(body.amount_cents);
  if (!Number.isInteger(amount) || amount <= 0 || amount > left) throw invalid(`Give back from $0.01 to ${rules.formatReceipt(left)}.`, 'amount_cents');
  if (booking.status === 'paid') {
    // The crew's open offer closes first, so nobody accepts it while this money goes back.
    const offer = booking.proposal?.case?.offer;
    const withOffer = (from, status) => ({ proposal: { ...from.proposal, case: { ...from.proposal.case, offer: { ...offer, status } } } });
    const taken = offer?.status === 'open' ? await bookings.transition(booking, ['paid'], withOffer(booking, 'replaced'), asRead(booking)) : booking;
    try {
      await refundPaid(taken, amount, operatorId, { key: `support:${booking.id}:${booking.refunded_cents || 0}` });
    } catch (err) {
      if (taken !== booking) await bookings.transition(taken, ['paid'], withOffer(taken, 'open'), asRead(taken)).catch(() => {});
      throw err;
    }
    const now = await bookings.loadBooking(booking.id);
    const settled = await settle(now, day, operatorId, amount === left ? 'refunded' : 'partial_refund', note);
    if (settled.status === 'paid') await money.resumePayout(settled);
    await tell(settled, `We refunded ${rules.formatReceipt(amount)} to ${cards.label(settled)}. Your bank can take a few days to show it.`);
    return settled;
  }
  // Stopped work nobody priced: support decides on it as if it had been reported.
  if (rules.stopped(booking) && booking.started_at) booking = await require('./stops').asReported(booking, operatorId);
  if (!['done', 'payment_failed'].includes(booking.status)) throw new CrewDayError(409, 'NOTHING_TO_REFUND', 'Nothing has been charged for this visit.');
  if (booking.charge_claimed_at && Date.parse(booking.charge_claimed_at) > Date.now() - 15 * 60 * 1000) {
    throw new CrewDayError(409, 'CHANGED', 'A charge may be going through right now. Refresh in a minute and try again.');
  }
  // Before the charge, money off means less is charged; all of it means nothing is.
  if (amount === left) {
    const cancelled = await settle(booking, day, operatorId, 'refunded', note, { status: 'cancelled', cancelled_by: 'operator', cancelled_at: nowIso(), cancel_reason: 'waived' });
    await money.letGo(cancelled);
    await tell(cancelled, `We cancelled the ${rules.formatReceipt(left)} charge. You pay nothing.`);
    return cancelled;
  }
  const total = booking.price_cents - amount;
  if (total < 50) throw invalid('A card can\'t be charged less than $0.50. Take a little less off, or cancel the whole charge.', 'amount_cents');
  const lowered = await settle(booking, day, operatorId, 'partial_refund', note, { price_cents: total, tax_cents: rules.taxInside(total, day.tax_rate_bp), charge_due_at: nowIso(),
    line_items: [...booking.line_items, { kind: 'credit', id: crypto.randomUUID(), label: 'Taken off by Pantopus support', price_cents: -amount }] });
  // Its holds were for more: they are let go, the extras' with them, and what is left is one charge.
  await money.letGo(lowered);
  const after = await money.charge(await bookings.loadBooking(lowered.id), { reason: 'lowered' });
  await tell(after, `We took ${rules.formatReceipt(amount)} off.${after.status === 'paid' ? ` We charged ${rules.formatReceipt(total)} to ${cards.label(after)}.` : ''}`);
  return after;
}

module.exports = { KINDS, labelOf, reportable, report, refundPaid, operatorAction, nextBusinessDayFivePm };
