'use strict';

/**
 * Putting a reported problem right (docs/product/crew-day/README.md). While a report is open that visit's money waits, and
 * no other's does. The crew answers it: it comes back to finish, offers a lower price (from the agreed amount down to
 * nothing, by someone who may set prices), or explains with photos. The payer accepts, declines or asks Pantopus for help;
 * silence is never a yes, and support answers by the case's own time. After support decided, each side may appeal once.
 *
 * The case is kept on the booking as `proposal.case`: { offer, return, original_total_cents, with_support_at, closed_by,
 * decided, appeals, last_return }. `return` is only ever the visit that is agreed or waits for the payer's word: a new offer and
 * a decision by support each end it, so an open offer is always what there is to answer. Every step also stays in the events, so the first agreement and each change after it can be read.
 */

const crypto = require('crypto');
const { DateTime } = require('luxon');

const logger = require('../../utils/logger');
const rules = require('./rules');
const store = require('./store');
const days = require('./days');
const bookings = require('./bookings');
const money = require('./money');
const again = require('./again');
const notices = require('./notices');
const photos = require('./photos');
const problems = require('./problems');

const { CrewDayError } = rules;
const invalid = (message, field) => new CrewDayError(422, 'VALIDATION', message, field ? { field } : {});
const refuse = (code, message) => new CrewDayError(409, code, message);
const nowIso = () => new Date().toISOString();
const RETURN_WITHIN_DAYS = 21;
const APPEAL_DAYS = 14;
const MIN_CARD_CENTS = 50;

const caseOf = (booking) => booking.proposal?.case || {};
const withCase = (booking, fields) => ({ ...(booking.proposal || {}), case: { ...caseOf(booking), ...fields } });
const isOpen = (booking) => booking.problem_status === 'open';
/** What the home pays as things stand: the agreed total, less what already came back. */
const paysNow = (booking) => (booking.price_cents || 0) - (booking.refunded_cents || 0);
/** Its own sales tax was confirmed for it, and no card has paid yet: a lower price changes that decision in one move (./workTax.js, loweredTo). */
const ownTax = (booking) => booking.status !== 'paid' && require('./workTax').staysOnDate(booking);
const settledWork = (booking) => ['done', 'paid', 'payment_failed'].includes(booking.status);
const visitText = (visit) => `${rules.formatDay(visit.date, { long: true })}, ${rules.formatWindow(visit.window_start, visit.window_end)}`;
const unchanged = (booking) => (q) => q.eq('updated_at', booking.updated_at);
/** This offer, still open, on the visit as it was read: what was written on it in between, a decision about money for instance, is never written over. */
const sameOffer = (booking, offer) => (q) => unchanged(booking)(q.eq('problem_status', 'open').eq('proposal->case->offer->>id', offer.id).eq('proposal->case->offer->>status', 'open'));

function mustBeOpen(booking) {
  if (!isOpen(booking)) throw refuse('NO_OPEN_PROBLEM', 'This visit has no open problem.');
}

// ── The crew ───────────────────────────────────────────────────

function evidence(booking, body, min = 0, max = 4) {
  const paths = photos.validPaths(booking, 'answer', body.photo_paths ?? [], { min, max });
  if (!paths) throw invalid(min ? `Add one to ${max} photos.` : `Add up to ${max} photos.`, 'photo_paths');
  return paths;
}

function returnVisit(day, body) {
  const date = String(body.date || '');
  const today = rules.todayIn(day.timezone);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !DateTime.fromISO(date).isValid || date < today || date > DateTime.fromISO(today).plus({ days: RETURN_WITHIN_DAYS }).toISODate()) {
    throw invalid(`Pick a day in the next ${RETURN_WITHIN_DAYS} days.`, 'date');
  }
  const time = /^([01]\d|2[0-3]):[0-5]\d$/;
  // Without hours of its own it is offered in the pilot's.
  const { window_start: from, window_end: until } = require('./pilot').binds(day) ? require('./pilot').returnHours(date, day) : {};
  const [start, end] = [String(body.window_start || from || ''), String(body.window_end || until || '')];
  if (!time.test(start) || !time.test(end) || end <= start) throw invalid('Give the hours you come between, like 09:00 to 11:00.', time.test(start) ? 'window_end' : 'window_start');
  if (rules.localInstant(date, end, day.timezone) <= DateTime.now()) throw invalid('Pick hours that are still ahead.', 'window_end');
  return { date, window_start: start, window_end: end };
}

/**
 * Whether the day's own hours are free again: it is under way and nobody but `booking` is left on its route, as its board says it (words.crewDay).
 * Until then its hours belong to the homes still to come.
 */
async function routeIsOver(day, booking) {
  if (day.status !== 'in_progress') return false;
  const rows = (await store.bookingsByDay([day.id])).get(String(day.id)) || [];
  return !rows.some((b) => b.id !== booking.id && b.service_date === day.service_date && rules.ON_ROUTE.includes(b.status) && !b.missed_at);
}

/** A crew that may work and is free then. */
async function mustBeAble(day, booking, to) {
  if (!require('./pilot').binds(day)) return;
  if (!(await store.readiness(day.business_user_id)).ready) throw refuse('BUSINESS_NOT_READY', 'Your business can\'t take visits right now. Check its documents and payouts first, or offer a lower price.');
  const jobs = await require('./teams').only(day, (await days.jobsFor(day.business_user_id, to.date, day.timezone)).jobs);
  const during = (job) => job.start < to.window_end && job.end > to.window_start;
  let clash = jobs.find(during);
  if (jobs.some((job) => job.id === day.id && during(job)) && await routeIsOver(day, booking)) {
    // Its hours are free, but not the other jobs the crew noted within them.
    const noted = (day.busy || []).map((job) => ({ start: rules.hhmm(job.start), end: rules.hhmm(job.end) })).map((job) => ({ ...job, time_text: rules.formatWindow(job.start, job.end) }));
    clash = [...jobs.filter((job) => job.id !== day.id), ...noted].find(during);
  }
  if (clash) throw refuse('TIME_TAKEN', `You're busy ${rules.formatDay(to.date)}, ${clash.time_text}. Pick another time.`);
}

/** Staff on a return visit outside the pilot's hours { offer_id, on_duty, note }: somebody is there, and the home is asked; or nobody is. */
async function answerCover(booking, day, operatorId, body = {}) {
  const { offer } = caseOf(booking);
  if (!offer || offer.id !== body.offer_id || offer.status !== 'checking') throw refuse('OFFER_CLOSED', 'This offer doesn\'t wait for you any more. Refresh to see where it stands.');
  if (typeof body.on_duty !== 'boolean') throw invalid('Say whether somebody is on duty then.', 'on_duty');
  const note = bookings.text(body.note, 500);
  if (!body.on_duty && !note) throw invalid('Say when somebody is there, so that the crew can offer that.', 'note');
  if (rules.localInstant(offer.date, offer.window_end, day.timezone) <= DateTime.now()) throw refuse('OFFER_CLOSED', 'That time is over. The crew can offer another one.');
  const pilot = require('./pilot');
  if (body.on_duty && pilot.binds(day) && pilot.isDay(offer.date, day) && !pilot.dutyStands(day, offer.date)) throw refuse('NEEDS_DUTY', 'Name who is on duty that day first, and a backup. Once both have accepted, say yes here.');
  const sure = (q) => q.eq('proposal->case->offer->>id', offer.id).eq('proposal->case->offer->>status', 'checking').eq('problem_status', 'open').eq('updated_at', booking.updated_at);
  const answered = await bookings.transition(booking, [booking.status], { proposal: withCase(booking, { offer: { ...offer, status: body.on_duty ? 'open' : 'no_cover', cover: { by: operatorId, at: nowIso() }, ...(body.on_duty ? { sent_at: nowIso() } : {}) } }) }, sure);
  await store.addEvent({ day, booking: answered, actorUserId: operatorId, actorRole: 'operator', kind: 'return_cover', data: { offer_id: offer.id, on_duty: body.on_duty, ...(note ? { note } : {}) }, visibleTo: 'crew' });
  if (body.on_duty) {
    await store.addEvent({ day, booking: answered, actorRole: 'crew', kind: 'problem_offered', data: { ...offer, status: 'open' }, visibleTo: 'both' });
    await notices.caseAnswered(day, answered, offerTitle(offer), again.theirs(offer.note)).catch(() => {});
  } else await notices.caseForCrew(day, answered, 'Nobody at Pantopus is on duty then', `${again.theirs(note)} Offer another day, and the household is asked.`).catch(() => {});
  return answered;
}

/** POST /homes/:id/problem-answer { kind: finish | lower_price | explain, …, note, photo_paths? } */
async function propose(bookingId, userId, body = {}) {
  const { booking, day } = await bookings.crewBooking(bookingId, userId);
  mustBeOpen(booking);
  if (giveBack().pending(booking)) throw refuse('REFUND_PENDING', giveBack().looked(booking) ? 'You already agreed on this. The money hasn\'t gone back yet, and Pantopus is looking at it.' : 'You already agreed on this, and the money is on its way back.');
  const note = bookings.text(body.note, 1000);
  if (!note) throw invalid('Say what you found, or what you will do.', 'note');
  const paths = evidence(booking, body);
  if (body.kind === 'explain') {
    const told = await bookings.transition(booking, [booking.status], { problem_status: 'open' }, unchanged(booking));
    await store.addEvent({ day, booking: told, actorUserId: userId, actorRole: 'crew', kind: 'problem_explained', data: { note, photo_paths: paths }, visibleTo: 'both' });
    await notices.caseAnswered(day, told, 'The crew answered your report', again.theirs(note)).catch(() => {});
    return told;
  }
  if (!['finish', 'lower_price'].includes(body.kind)) throw invalid('Come back to finish, offer a lower price, or explain.', 'kind');
  const partial = rules.stopped(booking) && Boolean(booking.started_at);
  if (require('./stops').uncleared(booking)) throw refuse('NOT_CLEARED', require('./stops').NOT_CLEARED);
  if (!settledWork(booking) && !partial) throw refuse('NOT_REPORTED', 'This work wasn\'t reported done. Offer the household another time instead.');
  if (caseOf(booking).return?.status === 'booked') throw refuse('RETURN_BOOKED', 'You already agreed to come back. Report that visit when it is done.');
  let terms;
  // Any day both agree on. Outside the pilot's hours somebody at Pantopus first says that they are there, and only then the home is asked.
  let cover = false;
  if (body.kind === 'finish') {
    terms = returnVisit(day, body);
    await mustBeAble(day, booking, terms);
    cover = require('./pilot').needsCover(day, { date: terms.date, window_start: terms.window_start, window_end: terms.window_end });
  }
  else {
    if (!(await days.crewAccess(day.business_user_id, userId, 'profile.edit')).hasAccess) throw new CrewDayError(403, 'NOT_ALLOWED', 'Only someone who sets prices for the business can offer a lower price.');
    const total = body.total_cents;
    if (!Number.isInteger(total) || total < 0 || total > paysNow(booking)) throw invalid(`Offer a total from $0 to ${rules.formatReceipt(paysNow(booking))}.`, 'total_cents');
    // Stopped work is never charged in full, unless the crew came back and finished it.
    if (caseOf(booking).stopped && caseOf(booking).return?.status !== 'reported' && total >= paysNow(booking)) throw invalid(`The work was stopped before it was finished, so offer less than ${rules.formatReceipt(paysNow(booking))}.`, 'total_cents');
    if (booking.status !== 'paid' && total > 0 && total < MIN_CARD_CENTS) throw invalid('A card can\'t be charged less than $0.50. Offer that or more, or nothing at all.', 'total_cents');
    terms = { total_cents: total, tax_cents: rules.taxInside(total, require('./taxAdded').rateOf(day, booking)), back_cents: paysNow(booking) - total };
    // Its own sales tax was confirmed: the offer is what its home will pay to the cent, which can be one cent less than was typed.
    if (ownTax(booking) && total > 0 && total < booking.price_cents) {
      const said = await require('./workTax').lowered(day, booking, total);
      if (said.terms.total_cents < MIN_CARD_CENTS) throw invalid('A card can\'t be charged less than $0.50. Offer a little more, or nothing at all.', 'total_cents');
      terms = { total_cents: said.terms.total_cents, tax_cents: said.terms.tax_cents, back_cents: booking.price_cents - said.terms.total_cents };
    }
  }
  const offer = { id: crypto.randomUUID(), kind: body.kind, status: cover ? 'checking' : 'open', ...terms, note, photo_paths: paths, sent_at: nowIso() };
  // A price for stopped work: from here on the visit counts as reported, and its case ends like any other.
  const base = partial ? await require('./stops').asReported(booking, userId) : booking;
  const offered = await bookings.transition(base, [base.status], { proposal: { ...(base.proposal || {}), case: { ...require('./caseFile').withoutReturn(base), offer, original_total_cents: caseOf(booking).original_total_cents ?? booking.price_cents } } }, (q) => unchanged(base)(q.eq('problem_status', 'open')));
  if (cover) {
    await store.addEvent({ day, booking: offered, actorUserId: userId, actorRole: 'crew', kind: 'return_cover_asked', data: { date: offer.date, window_start: offer.window_start, window_end: offer.window_end }, visibleTo: 'crew' });
    await notices.caseNeedsSupport(day, offered, 'A crew wants to come back outside the usual hours').catch(() => {});
    return offered;
  }
  await store.addEvent({ day, booking: offered, actorUserId: userId, actorRole: 'crew', kind: 'problem_offered', data: { ...offer, replaces: caseOf(booking).offer?.status === 'open' ? caseOf(booking).offer.id : null }, visibleTo: 'both' });
  await notices.caseAnswered(day, offered, offerTitle(offer), again.theirs(note)).catch(() => {});
  return offered;
}

const offerTitle = (offer) => (offer.kind === 'finish' ? `The crew offers to come back ${visitText(offer)}`
  : offer.total_cents === 0 ? 'The crew offers to take the whole price off' : `The crew offers a lower price: ${rules.formatReceipt(offer.total_cents)}`);

/** POST /homes/:id/problem-done { note, photo_paths (1–8) }: the agreed return visit is finished. The household looks again. */
async function returned(bookingId, userId, body = {}) {
  const { booking, day } = await bookings.crewBooking(bookingId, userId);
  mustBeOpen(booking);
  const visit = caseOf(booking).return;
  if (visit?.status === 'reported') return booking;
  if (visit?.status !== 'booked') throw refuse('NO_RETURN_VISIT', 'No return visit was agreed for this home.');
  if (visit.date > rules.todayIn(day.timezone)) throw refuse('NOT_TODAY', `The return visit is on ${rules.formatDay(visit.date)}.`);
  const note = bookings.text(body.note, 500);
  if (!note) throw invalid('Say what you finished.', 'note');
  const paths = evidence(booking, body, 1, 8);
  const done = await bookings.transition(booking, [booking.status], { access_note: null, proposal: withCase(booking, { return: { ...visit, status: 'reported', note, photo_paths: paths, reported_at: nowIso() } }) }, (q) => unchanged(booking)(q.eq('problem_status', 'open')));
  await store.addEvent({ day, booking: done, actorUserId: userId, actorRole: 'crew', kind: 'problem_return_done', data: { note, photo_paths: paths }, visibleTo: 'both' });
  await notices.caseAnswered(day, done, 'The crew came back and finished', `${again.theirs(note)} Take a look, and say if it's right now.`).catch(() => {});
  return done;
}

// ── The household ──────────────────────────────────────────────

/** POST /visits/:id/problem-answer { offer_id?, answer: accept | decline | help, total_cents? } */
async function answer(bookingId, who, body = {}) {
  for (let attempt = 0; ; attempt += 1) {
    /* eslint-disable no-await-in-loop -- the next try only when something else was written on the visit in between */
    try {
      return await answerAsRead(bookingId, who, body);
    } catch (err) {
      if (err.code !== 'CHANGED' || attempt >= 4) throw err;
      // The very offer they answered still waits: nothing of this answer was written, and it still means the same.
      const now = await bookings.loadBooking(bookingId);
      const still = now?.problem_status === 'open' && body.offer_id && caseOf(now).offer?.id === body.offer_id && caseOf(now).offer.status === 'open' && !money.claimLive(now.charge_claimed_at);
      if (!still) throw err;
    }
    /* eslint-enable no-await-in-loop */
  }
}
async function answerAsRead(bookingId, who, body) {
  const found = await bookings.householdBooking(bookingId, who);
  const { day } = found;
  // A charge that went through meanwhile is seen first: it decides between charging less and giving back.
  const booking = await money.settled(found.booking);
  if (!['accept', 'decline', 'help'].includes(body.answer)) throw invalid('Accept, decline, or ask Pantopus for help.', 'answer');
  const { offer, return: visit } = caseOf(booking);
  const wanted = { accept: 'accepted', decline: 'declined' }[body.answer];
  if (wanted && offer && offer.id === body.offer_id && offer.status === wanted && visit?.status !== 'reported') return giveBack().pending(booking) ? giveBack().goOn(booking.id) : booking;
  // Its yes is the payment whose bank hasn't answered: it can't be taken back before we know. "Still not right" after a return visit is no such no: it takes nothing back.
  if (body.answer === 'decline' && offer && offer.id === body.offer_id && offer.kind === 'lower_price' && offer.status === 'accepted' && visit?.status !== 'reported' && (again.checking(booking) || again.silent(booking))) {
    throw refuse('BANK_SILENT', `You accepted this offer, and we're still finding out what your bank did with that payment. You can't decline it now. Nothing more is charged meanwhile.`);
  }
  mustBeOpen(booking);
  if (body.answer === 'help') return askHelp(day, booking, who);
  if (!offer || offer.id !== body.offer_id) throw refuse('OFFER_CLOSED', 'The crew changed its offer. Refresh to see where it stands.');
  // An open offer is newer than any return visit, and it is what the payer read.
  if (visit?.status === 'reported' && offer.status !== 'open') return afterReturn(day, booking, who, body.answer, body.charge_ok);
  if (offer.status !== 'open') throw refuse('OFFER_CLOSED', 'This offer is no longer open. Refresh to see where it stands.');
  if (body.answer === 'decline') {
    const declined = await bookings.transition(booking, [booking.status], { proposal: withCase(booking, { offer: { ...offer, status: 'declined', answered_at: nowIso() } }) }, sameOffer(booking, offer));
    return heard(day, declined, who, 'problem_offer_declined', offer, 'The household declined your offer', 'The report is still open. Make another offer, or Pantopus support answers it.');
  }
  if (offer.kind === 'finish') {
    const pilot = require('./pilot');
    if (pilot.binds(day) && !pilot.dutyStands(day, offer.date)) throw refuse('NEEDS_DUTY', pilot.dutyText('home', offer.date));
    const agreed = await bookings.transition(booking, [booking.status], { proposal: withCase(booking, { offer: { ...offer, status: 'accepted', answered_at: nowIso() },
      return: { status: 'booked', date: offer.date, window_start: offer.window_start, window_end: offer.window_end } }) }, sameOffer(booking, offer));
    return heard(day, agreed, who, 'problem_offer_accepted', offer, `Come back ${visitText(offer)}`, 'The household agreed. Payment waits until you report it finished and they say it\'s right.');
  }
  if (body.total_cents !== offer.total_cents || offer.total_cents !== paysNow(booking) - offer.back_cents) throw refuse('QUOTE_CHANGED', 'The offered total changed. Check it and accept again.');
  return acceptLower(day, booking, who, offer, body.charge_ok);
}

async function heard(day, booking, who, kind, offer, title, body, plain = null) {
  await store.addEvent({ day, booking, actorUserId: who.userId, actorRole: 'household', kind, data: { offer_id: offer.id, kind: offer.kind, ...(offer.total_cents === undefined ? {} : { total_cents: offer.total_cents }) }, visibleTo: 'both' });
  await notices.caseForCrew(day, booking, title, body, plain).catch(() => {});
  return booking;
}

async function askHelp(day, booking, who) {
  if (caseOf(booking).with_support_at) return booking;
  const asked = await bookings.transition(booking, [booking.status], { proposal: withCase(booking, { with_support_at: nowIso() }) }, (q) => unchanged(booking)(q.eq('problem_status', 'open')));
  await store.addEvent({ day, booking: asked, actorUserId: who.userId, actorRole: 'household', kind: 'problem_help', visibleTo: 'both' });
  await notices.caseNeedsSupport(day, asked, 'A household asked for help with its report').catch(() => {});
  return asked;
}

/** Whether what waits for the household's answer is the crew's return visit: an open offer is newer than any. */
const answersReturn = (booking) => caseOf(booking).return?.status === 'reported' && caseOf(booking).offer?.status !== 'open';
/** Whether this answer asks no card and leaves the sum and the card of a yes alone: it never waits for a payment that is under way (./tries.js). */
function asksNoCard(booking, body = {}) {
  const { offer } = caseOf(booking);
  if (['help', 'decline'].includes(body.answer)) return true;
  // Said to another offer than the one that stands by now: what it asks is for the answer itself to find out.
  if (body.answer !== 'accept' || !offer || offer.id !== body.offer_id) return false;
  // "It's right now" charges finished work at once. After a payment that didn't go through the clock goes on with the yes there is.
  if (answersReturn(booking)) return booking.status !== 'done';
  return offer.kind === 'finish';
}

/** The return visit was reported. "It's right now" closes the case and lets the money go on; "still not right" gives it back to the crew. */
async function afterReturn(day, booking, who, said, chargeOk = null) {
  const { offer, return: visit } = caseOf(booking);
  const guard = (q) => q.eq('problem_status', 'open').eq('proposal->case->return->>status', 'reported').eq('updated_at', booking.updated_at);
  if (said === 'decline') {
    const again = await bookings.transition(booking, [booking.status], { proposal: withCase(booking, { offer: { ...offer, status: 'declined', answered_at: nowIso() }, return: null, last_return: visit }) }, guard);
    return heard(day, again, who, 'problem_return_declined', offer, 'The household says it still isn\'t right', 'The report is still open. Make another offer, or Pantopus support answers it.');
  }
  // A yes whose bank hasn't answered stays as it is, with its sum, its card and its tries: the clock goes on asking about that very payment.
  const fine = await bookings.transition(booking, [booking.status], { ...closed(booking, 'resolved', null, booking.status === 'paid' || again.payOf(booking)?.approved ? null : again.mark(booking, booking.price_cents, { by: 'household', said: chargeOk })), ...(booking.status === 'done' ? { household_confirmed_at: booking.household_confirmed_at || nowIso() } : {}) }, guard);
  await heard(day, fine, who, 'problem_agreed', offer, 'The household says it\'s right now', 'The report is closed, and payment goes on.');
  if (fine.status === 'paid') await money.resumePayout(fine);
  return fine.status === 'done' ? money.charge(fine, { reason: 'agreed' }) : fine;
}

/** What closing a case by agreement writes. */
const closed = (booking, resolution, offer = null, pay = null) => ({ problem_status: 'resolved', problem_resolution: resolution, problem_resolved_at: nowIso(),
  proposal: { ...withCase(booking, { closed_by: 'agreement', ...(offer ? { offer: { ...offer, status: 'accepted', answered_at: nowIso() } } : {}) }), ...(pay ? { pay: { ...again.payOf(booking), ...pay, ...(pay.approved ? { first: null } : {}) } } : {}) } });

const giveBack = () => require('./giveBack');
/** All of what the two sides agreed on is back: the case is closed and the payout goes on. `booking` carries the finished refund. */
async function agreed(booking) {
  const { resolution, said_by: userId = null } = giveBack().refundOf(booking);
  const { offer } = caseOf(booking);
  const day = await store.getDay(booking.crew_day_id);
  const done = await bookings.transition(booking, ['paid', 'refunded'], closed(booking, resolution), unchanged(booking));
  if (done.status === 'paid') await money.resumePayout(done);
  return heard(day, done, { userId }, 'problem_agreed', offer, `The household accepted ${rules.formatReceipt(offer.total_cents)}`, 'The report is closed.', 'The household accepted your offer');
}

/** The payer accepted a lower price: less is charged, or the difference is given back. Tax, fee and the crew's share follow the new total. */
async function acceptLower(day, booking, who, offer, chargeOk = null) {
  const resolution = offer.total_cents === 0 ? 'refunded' : offer.back_cents > 0 ? 'partial_refund' : 'resolved';
  const told = (after) => heard(day, after, who, 'problem_agreed', offer, `The household accepted ${rules.formatReceipt(offer.total_cents)}`, 'The report is closed.', 'The household accepted your offer');
  if (booking.status === 'paid') {
    // The yes is written down with the sum that goes back: two taps are one decision, and the rest of a refund goes on by itself.
    const accepted = { ...offer, status: 'accepted', answered_at: nowIso() };
    const refund = giveBack().decided(booking, offer.back_cents, { by: 'offer', offer_id: offer.id, resolution, said_by: who.userId || null });
    const taken = await bookings.transition(booking, ['paid'], { proposal: withCase(booking, { offer: accepted, refund }) }, (q) => sameOffer(booking, offer)(q).eq('refunded_cents', booking.refunded_cents));
    return giveBack().goOn(taken.id);
  }
  // A lower sum is a new yes. While a bank is silent about the last one nobody knows what has to be paid, so this waits, and the offer stays open.
  if (again.silent(booking)) throw refuse('BANK_SILENT', again.OFFER_WAITS);
  // Not while its bank account is paying, and not where a charge began since this visit was read.
  await require('./debits').mustBeFree(booking);
  const guard = (q) => money.unclaimed('charge_claimed_at')(sameOffer(booking, offer)(q)).eq('price_cents', booking.price_cents).eq('charge_attempts', booking.charge_attempts || 0);
  // The price and, where the screen named the sum and the card, the yes to be charged for it: written down in one move.
  const pay = again.mark(booking, offer.total_cents, { by: 'household', said: chargeOk });
  if (offer.total_cents === 0) {
    const free = await bookings.transition(booking, ['done', 'payment_failed'], { ...closed(booking, resolution, offer), status: 'cancelled', cancelled_by: 'crew', cancelled_at: nowIso(), cancel_reason: 'price_dropped' }, guard);
    await money.letGo(free);
    const after = await bookings.readAfter(free);
    return told(after);
  }
  if (offer.back_cents === 0) {
    const same = await bookings.transition(booking, ['done', 'payment_failed'], { ...closed(booking, resolution, offer, pay), household_confirmed_at: nowIso() }, guard);
    await told(same);
    return money.charge(same, { reason: 'agreed' });
  }
  let less = { price_cents: offer.total_cents, tax_cents: offer.tax_cents, line_items: [...booking.line_items, { kind: 'credit', id: offer.id, label: 'Taken off by the crew', price_cents: -offer.back_cents }] };
  if (ownTax(booking)) {
    const workTax = require('./workTax');
    const said = await workTax.lowered(day, booking, offer.total_cents);
    if (said.terms.total_cents !== offer.total_cents || said.terms.tax_cents !== offer.tax_cents) throw refuse('QUOTE_CHANGED', 'The offered total changed. Check it and accept again.');
    less = workTax.loweredTo(day, booking, said, 'crew');
  }
  // The old hold is let go right after this (money.chargeLower). Until then it can't be taken: its bill is for another total than the visit has from here on.
  const lowered = await bookings.transition(booking, ['done', 'payment_failed'], { ...closed(booking, resolution, offer, pay), ...less, household_confirmed_at: nowIso() }, guard);
  await told(lowered);
  return money.chargeLower(lowered);
}

// ── An appeal ──────────────────────────────────────────────────

const mayAppeal = (booking, side) => booking.problem_status === 'resolved' && caseOf(booking).closed_by === 'support' && !caseOf(booking).appeals?.[side]
  && Date.parse(booking.problem_resolved_at) > Date.now() - APPEAL_DAYS * 24 * 60 * 60 * 1000;

/** POST …/problem-appeal { note }: once each, after support decided. The case is open again, with a new time to answer by. */
async function appeal(side, booking, day, userId, body = {}) {
  const note = bookings.text(body.note, 1000);
  if (!note) throw invalid('Say why the decision should be looked at again.', 'note');
  if (caseOf(booking).appeals?.[side]) throw refuse('ALREADY_APPEALED', 'You already asked for another look. Pantopus support answers it.');
  if (!mayAppeal(booking, side)) throw refuse('NOTHING_DECIDED', booking.problem_status === 'resolved' ? 'The time to appeal this decision has passed.' : 'Pantopus support hasn\'t decided this yet.');
  const again = await bookings.transition(booking, [booking.status], { problem_status: 'open', problem_due_at: problems.dueAt(booking, day),
    proposal: withCase(booking, { appeals: { ...caseOf(booking).appeals, [side]: { note, at: nowIso() } } }) }, (q) => unchanged(booking)(q.eq('problem_status', 'resolved')));
  if (again.status === 'paid') await money.pausePayout(again);
  await store.addEvent({ day, booking: again, actorUserId: userId, actorRole: side, kind: 'problem_appealed', data: { note }, visibleTo: 'both' });
  await notices.caseNeedsSupport(day, again, side === 'crew' ? 'A crew appealed a decision' : 'A household appealed a decision').catch(() => {});
  return again;
}
async function appealByHousehold(bookingId, who, body) {
  const { booking, day } = await bookings.householdBooking(bookingId, who);
  return appeal('household', booking, day, who.userId, body);
}
async function appealByCrew(bookingId, userId, body) {
  const { booking, day } = await bookings.crewBooking(bookingId, userId, 'profile.edit');
  return appeal('crew', booking, day, userId, body);
}

// ── A report of the work that came late ───────────────────────

/** What opens a case for it: its money waits, and support answers. One its household opened already goes on as it is. */
function lateCase(booking, day) {
  if (isOpen(booking)) return {};
  return { problem_status: 'open', problem_kind: 'other', problem_note: null, problem_photo_paths: [], problem_opened_at: nowIso(), problem_due_at: problems.dueAt(booking, day),
    problem_resolved_at: null, problem_resolution: null, proposal: { ...(booking.proposal || {}), case: { late: true, original_total_cents: booking.price_cents } } };
}

/** Its household looked and says the late work is fine: the case is closed, and the charge goes on. */
async function acceptLate(booking, pay = null) {
  return bookings.transition(booking, ['done'], { ...closed(booking, 'resolved', null, pay), household_confirmed_at: nowIso() }, unchanged(booking));
}

// ── A report made by mistake ───────────────────────────────────

/** One press opened it and nobody has said or decided anything since: its household can take it back. */
function mistaken(booking) {
  const { offer, return: visit, with_support_at: help, appeals, closed_by: by } = caseOf(booking);
  return isOpen(booking) && !caseOf(booking).late && !caseOf(booking).stopped && !caseOf(booking).incident && !booking.problem_note && !booking.problem_photo_paths?.length && !offer && !visit && !help && !appeals && !by;
}

/** POST /visits/:id/problem-withdraw: "It was a mistake." The money goes on from where it stood; the time to look isn't shortened by the pause. */
async function withdraw(bookingId, who) {
  const { booking, day } = await bookings.householdBooking(bookingId, who);
  if (!booking.problem_kind) return booking;
  if (!mistaken(booking)) throw refuse('REPORT_IN_USE', 'Your report already has details or an answer. Say how it should end instead.');
  const waited = Math.max(0, Date.now() - Date.parse(booking.problem_opened_at));
  const { case: _case, ...proposal } = booking.proposal || {};
  const back = await bookings.transition(booking, [booking.status], { problem_status: null, problem_kind: null, problem_opened_at: null, problem_due_at: null, proposal: Object.keys(proposal).length ? proposal : null,
    ...(booking.status === 'done' && booking.charge_due_at ? { charge_due_at: new Date(Date.parse(booking.charge_due_at) + waited).toISOString() } : {}) }, unchanged(booking));
  if (back.status === 'paid') await money.resumePayout(back);
  await store.addEvent({ day, booking: back, actorUserId: who.userId, actorRole: 'household', kind: 'problem_withdrawn', visibleTo: 'both' });
  await notices.problemWithdrawn(day, back).catch(() => {});
  return back;
}

// ── Reading ────────────────────────────────────────────────────

/** Where this visit's money stands, in one line. */
function moneyText(booking, side, seesMoney = true) {
  const you = side === 'household';
  const now = rules.formatReceipt(paysNow(booking));
  if (giveBack().pending(booking)) return giveBack().text(booking, side);
  // Staff reads about the household and the crew, never as one of them.
  if (side === 'operator' && isOpen(booking) && booking.status === 'paid') return `The household paid ${now}. The crew's payout waits until this is settled.`;
  if (isOpen(booking)) {
    if (booking.status === 'paid') return you ? `You paid ${now}. The crew's payout waits until this is settled.` : seesMoney ? 'The household paid. Your payout for this home waits until this is settled.' : 'The household paid.';
    if (settledWork(booking)) return you ? again.truly(booking, 'Nothing is charged until this is settled.') : 'The charge for this home waits until this is settled.';
    if (!you && (again.bankTook(booking) || again.gaveBack(booking))) return 'The charge for this home waits until this is settled.';
    return you ? again.truly(booking, 'Nothing has been charged.') : 'This home hasn\'t been charged.';
  }
  if (booking.status === 'cancelled') return you ? again.truly(booking, 'You pay nothing.') : 'This home pays nothing.';
  if (booking.status === 'refunded') return you ? `All of it went back to your ${rules.backTo(booking)}.` : 'All of it went back to the household.';
  if (booking.status === 'paid') return booking.refunded_cents ? `${rules.formatReceipt(booking.refunded_cents)} went back${you ? ` to your ${rules.backTo(booking)}` : ''}. ${you ? 'You paid' : 'The household paid'} ${now} in the end.` : `${you ? 'You paid' : 'The household paid'} ${now}.`;
  if (booking.status === 'payment_failed') return again.line(booking, side);
  if (again.checking(booking) && ['back', 'nothing'].includes(again.dueNow(booking).state)) return you ? again.line(booking, side) : 'Payment comes after the review.';
  if (again.checking(booking)) return you ? 'We\'re checking the payment. You don\'t have to do anything.' : 'Payment comes after the review.';
  if (!again.chargesItself(booking)) return you ? `${rules.formatReceipt(again.dueFor(booking, booking.price_cents))} is due after the review. It waits for approval.` : 'Payment comes after the review.';
  return `${now} is charged after the review.`;
}

const LINES = {
  problem_opened: (d) => (d.kind === 'other' && !d.note ? 'Reported a problem.' : `Reported: ${problems.KINDS[d.kind]}.${d.note ? ` ${d.note}` : ''}`),
  report_late: (d, day) => `The crew's report came after midnight, with no start time.${d.captured_at ? ` Their phone says the photos are from ${rules.formatDeadline(d.captured_at, day.timezone)}.` : ''}`,
  // The household reads that work stopped, never who is hurt or what the crew wrote about it.
  work_stopped: (d, day, side) => (side === 'household' ? require('./stops').REASONS[d.reason].home : `Stopped work: ${require('./stops').REASONS[d.reason].crew.toLowerCase()}.${d.note ? ` ${d.note}` : ''}`),
  stop_note: (d) => d.note,
  late_stop: (d) => `Pressed Stop, too late to stop the visit: ${require('./stops').REASONS[d.reason].crew.toLowerCase()}.${d.note ? ` ${d.note}` : ''}`,
  late_stop_sent: (d) => `Told Pantopus support: ${require('./stops').REASONS[d.reason].crew.toLowerCase()}.`,
  late_stop_answered: (d) => `Answered. ${d.note}`,
  stop_reported: (d) => [d.done.length ? `Done: ${d.done.join('. ')}.` : null, d.note].filter(Boolean).join(' ') || 'Added photos of what was done.',
  stop_cleared: (d) => `Said that work may go on. ${d.note}`,
  problem_note: (d) => d.note,
  problem_explained: (d) => d.note,
  return_cover_asked: (d) => `Wants to come back ${visitText(d)}. Pantopus checks that somebody is on duty.`,
  return_cover: (d) => (d.on_duty ? 'Pantopus is on duty then. The household was asked.' : `Nobody at Pantopus is on duty then. ${d.note}`),
  problem_offered: (d) => `${d.kind === 'finish' ? `Offered to come back ${visitText(d)}` : `Offered a total of ${rules.formatReceipt(d.total_cents)}`}. ${d.note}`,
  problem_offer_accepted: () => 'Accepted the return visit.',
  return_off: (d) => `The return visit on ${rules.formatDay(d.date)} can't take place.`,
  problem_offer_declined: () => 'Declined the offer.',
  photo_out: (d) => `Took a photo out of the report.${d.replaced ? ' Another one is in its place.' : ''}`,
  problem_return_done: (d) => `Came back and finished. ${d.note}`,
  problem_return_declined: () => 'Said it still isn\'t right.',
  problem_agreed: (d) => (d.total_cents === undefined ? 'Said it\'s right now. The report is closed.' : `Accepted ${rules.formatReceipt(d.total_cents)}. The report is closed.`),
  problem_help: () => 'Asked Pantopus for help.',
  problem_appealed: (d) => `Appealed the decision. ${d.note}`,
  operator_note: (d, day, side) => (side === 'crew' ? `To the household: ${d.note}` : d.note),
  problem_resolved: (d, day, side) => `Decided and closed the case.${d.note ? ` ${side === 'crew' ? 'To the household: ' : ''}${d.note}` : ''}`,
  refunded: (d) => `${rules.formatReceipt(d.amount_cents)} went back to the card.`,
  // For staff only.
  case_taken: (d) => `${d.name} took the case.`,
  case_handed: (d) => `${d.from ? `${d.from} had the case. ` : ''}${d.name} has it now.`,
  own_appeal: () => 'The same person made the first decision.',
};

/** What the crew may offer for coming back, and what it begins with. */
function returnDays(day) {
  const today = rules.todayIn(day.timezone);
  const pilot = require('./pilot');
  const bound = pilot.binds(day);
  const all = Array.from({ length: RETURN_WITHIN_DAYS + 1 }, (_, i) => DateTime.fromISO(today).plus({ days: i }).toISODate());
  return { first: today, until: all[all.length - 1], ...(bound ? pilot.returnHours(today, day) : { window_start: null, window_end: null }),
    hours: bound ? pilot.hours(day) : null,
    // The hours each day begins with, and whether the home is asked at once.
    dates: bound ? all.map((date) => ({ date, ...pilot.returnHours(date, day), hours_text: pilot.hoursText(date, day), at_once: !pilot.needsCover(day, { date, ...pilot.returnHours(date, day) }) })) : null,
    text: !bound ? null : day.pilot.no_limits ? 'Any day you both agree on. Where somebody at Pantopus is on duty, the home is asked at once. For another time Pantopus first makes sure of that.'
      : 'Any day you both agree on. Wednesday to Friday, in the pilot\'s hours, the home is asked at once. For another time Pantopus first makes sure somebody is on duty.' };
}

/** Before a lower price is accepted while its payment isn't clear, and no words of a tap that pays stand there (again.words): what accepting leads to, or why it waits. */
function beforeAccepting(booking, offer) {
  if (offer.kind !== 'lower_price' || booking.status === 'paid') return null;
  if (again.silent(booking)) return `${again.SILENT} You can accept this offer once we know.`;
  if (!offer.total_cents) return null;
  return again.checking(booking) ? `If you accept, nothing is charged yet. We ask you to pay ${rules.formatReceipt(offer.total_cents)} once your bank has answered.` : null;
}

/**
 * Its home's own yes to this very offer is running, or nobody knows yet how it ended: a no from another device would only meet that yes. On a paid visit no card is asked, and no clock takes a note
 * off that a stopped server left (./money.js, runCharges): there it counts for a moment only.
 */
const yesUnderWay = (booking, offer) => Boolean(offer?.id) && booking.proposal?.try?.offer_id === offer.id && (booking.status !== 'paid' || Date.now() - Date.parse(booking.proposal.try.at) < 30 * 1000);

/** The case as one side reads it, beside today's fields. `reader`: { canEdit, onRoute, seesMoney } for the crew. */
async function view(booking, day, side, events, reader = {}) {
  const now = caseOf(booking);
  const open = isOpen(booking);
  // A day that Pantopus still looks at, or has nobody for, isn't the home's yet.
  const { return: visit } = now;
  const offer = side === 'household' && ['checking', 'no_cover'].includes(now.offer?.status) ? null : now.offer;
  const works = side === 'crew' && (reader.canEdit || reader.onRoute);
  const answerBy = rules.caseOverdue(booking) ? rules.OVERDUE.theirs : booking.problem_due_at ? `Pantopus support answers by ${rules.formatDeadline(booking.problem_due_at, day.timezone)} if nothing is agreed.` : null;
  const showMoney = side !== 'crew' || reader.seesMoney;
  // Reported work, or work that stopped after it began, once support has answered an urgent stop.
  const priceable = settledWork(booking) || (rules.stopped(booking) && Boolean(booking.started_at) && !require('./stops').uncleared(booking));
  const signed = async (paths) => photos.signedUrls(paths || []);
  const visitView = async (one) => (one ? { ...(one.status === 'booked' && require('./pilot').unsure(day, one.date) ? { unsure_text: require('./pilot').unsureText(one.date) } : {}), status: one.status, visit_text: visitText(one), note: one.note || null, photos: await signed(one.photo_paths) } : null);
  const since = events.findLastIndex((e) => ['problem_opened', 'report_late', 'work_stopped'].includes(e.kind));
  return {
    ...require('./caseFile').facts(booking, day, side),
    offer: offer ? {
      id: offer.id, kind: offer.kind, status: offer.status, note: offer.note,
      // Whether its home can say yes, or no, this very moment: a lower price waits for a bank that is silent, a no doesn't, unless it is that offer's own yes that has no answer yet. What was accepted can't be declined.
      ...(side === 'household' ? { can_accept: open && offer.status === 'open' && !(offer.kind === 'lower_price' && booking.status !== 'paid' && again.silent(booking)), can_decline: open && offer.status === 'open' && !yesUnderWay(booking, offer) } : {}), photos: await signed(offer.photo_paths), visit_text: offer.date ? visitText(offer) : null,
      total_cents: showMoney ? offer.total_cents ?? null : null, tax_cents: showMoney ? offer.tax_cents ?? null : null, back_cents: showMoney ? offer.back_cents ?? null : null,
      answer_by_text: open && offer.status === 'open' ? [side === 'household' ? beforeAccepting(booking, offer) : null, answerBy].filter(Boolean).join(' ') || null : null,
      // What the tap that accepts has to say when it also pays: the sum, the card and what becomes of the hold.
      ...(side === 'household' && open && offer.status === 'open' && offer.total_cents !== undefined && booking.status !== 'paid' ? { pay: again.words(booking, offer.total_cents, { accepting: true }) } : {}),
      ...(side === 'crew' && reader.seesMoney && offer.total_cents !== undefined ? { you_keep_cents: offer.total_cents ? await money.keeps(day, booking, offer.total_cents, offer.tax_cents) : 0 } : {}),
    } : null,
    // Its own side asked for another look already; whose it was of the other side isn't said, and nothing of who of the crew did.
    ...((side === 'household' || (side === 'crew' && reader.canEdit)) && now.appeals?.[side] ? { my_appeal: true } : {}),
    return: await visitView(visit),
    // One that was made and is over: to be read, never to be answered.
    last_return: await visitView(now.last_return),
    history: events.slice(Math.max(0, since)).filter((e) => LINES[e.kind] && (showMoney || !['refunded'].includes(e.kind))).map((e) => ({ at: e.created_at, at_text: rules.formatDeadline(e.created_at, day.timezone),
      who: e.actor_role === side ? 'you' : ['system', 'operator'].includes(e.actor_role) ? 'pantopus' : e.actor_role,
      text: !showMoney && ['problem_offered', 'problem_agreed'].includes(e.kind) && e.data.total_cents !== undefined ? (e.kind === 'problem_agreed' ? 'Accepted. The report is closed.' : `Offered a lower price. ${e.data.note}`) : LINES[e.kind](e.data, day, side) })),
    can: {
      answer: side === 'household' && open && (offer?.status === 'open' || visit?.status === 'reported'),
      help: side === 'household' && open && !require('./caseFile').withPantopus(booking),
      withdraw: side === 'household' && mistaken(booking),
      appeal: (side === 'household' || Boolean(reader.canEdit)) && side !== 'operator' && mayAppeal(booking, side),
      propose: works && open && !giveBack().pending(booking) && visit?.status !== 'booked',
      lower_price: works && Boolean(reader.canEdit) && open && !giveBack().pending(booking) && priceable && paysNow(booking) > 0 && visit?.status !== 'booked',
      finish: works && open && !giveBack().pending(booking) && priceable && visit?.status !== 'booked',
      finish_done: works && open && visit?.status === 'booked' && visit.date <= rules.todayIn(day.timezone),
    },
    ...(works ? { return_days: returnDays(day) } : {}),
    with_support: Boolean(now.with_support_at || now.appeals), money_text: showMoney || open ? moneyText(booking, side, showMoney) : null,
    original_total_cents: showMoney ? now.original_total_cents ?? booking.price_cents : null,
  };
}

module.exports = { answersReturn, asksNoCard, answerCover, propose, returned, answer, agreed, withdraw, lateCase, acceptLate, mayAppeal, appealByHousehold, appealByCrew, view, caseOf };
