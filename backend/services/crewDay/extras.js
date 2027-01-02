'use strict';

/**
 * Extra work found at a visit (docs/product/crew-day/README.md). Someone who may set prices proposes it, with what was
 * found, the minutes it takes and its price. The household has at most ten minutes, less when the work would stop fitting
 * sooner, and hears once more after five. Silence is never a yes: the proposal expires by itself, by this server's clock on
 * every read, and the original agreement goes on. A yes takes the payer's own tap, enough time left on the route, and a
 * hold for the added amount alone (./money.holdExtra); the first hold is never touched.
 *
 * A worker who may not set prices tells whoever does with a note, which the household never sees.
 */

const crypto = require('crypto');
const { DateTime } = require('luxon');

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const rules = require('./rules');
const { agreedMinutes, ownMinutes, toldAt } = require('./dayTime');
const store = require('./store');
const bookings = require('./bookings');
const cards = require('./cards');
const money = require('./money');
const notices = require('./notices');
const photos = require('./photos');
const days = require('./days');
const paidRoutes = require('./paidRoutes');
const claims = require('./claims');
const pilot = require('./pilot');

const { CrewDayError, ON_ROUTE } = rules;
const m = rules.formatMoney;
const invalid = (message, field) => new CrewDayError(422, 'VALIDATION', message, field ? { field } : {});
const nowIso = () => new Date().toISOString();
const MINUTE = 60 * 1000;
const REMIND_AFTER = 5;
// Less than this isn't time to read a proposal and answer it.
const SHORTEST_ANSWER = 2;
const ENDS = ['approved', 'declined', 'withdrawn', 'expired'];
/** What stays when a proposal comes or goes: the extras already approved. */
const kept = (extra) => (extra?.holds?.length ? { holds: extra.holds } : {});
const closed = () => new CrewDayError(409, 'EXTRA_CLOSED', 'This proposal is no longer open. Your original agreement stands as it was.');
const noTime = (message) => new CrewDayError(409, 'EXTRA_NO_TIME', message);
const sameOpen = (id) => (q) => q.eq('extra->>id', id).eq('extra->>status', 'open');
/** Open, and no card is being asked for it: only then may it end (./claims.js). */
const unasked = (id) => (q) => sameOpen(id)(q).is('extra->claim', null);
/** One write on the visit as it was read, and on the one it is now if something else came first: what somebody wrote since stays. Null once `may` no longer holds. */
async function anew(booking, may, put) {
  let now = booking;
  for (let attempt = 0; attempt < 5 && now && may(now); attempt += 1) {
    /* eslint-disable no-await-in-loop -- the next try only when something else was written on the visit in between */
    const done = await put(now, (q) => q.eq('updated_at', now.updated_at)).catch((err) => { if (err.code === 'CHANGED') return null; throw err; });
    if (done) return done;
    now = await money.readBooking(booking.id);
    /* eslint-enable no-await-in-loop */
  }
  return null;
}
const stillOpen = (id) => (b) => b.extra?.id === id && b.extra.status === 'open' && !b.extra.claim;
const changed = () => new CrewDayError(409, 'CHANGED', 'This visit just changed. Refresh and try again.');
const beingAsked = () => new CrewDayError(409, 'CHANGED', 'The card for this is being checked right now. Try again in a moment.');
const saidYes = () => new CrewDayError(409, 'BANK_SILENT', 'You said yes to this, and we\'re still finding out what your bank did with it. You can\'t decline it now. Refresh in a moment.');

// ── Whether it fits ────────────────────────────────────────────

/**
 * Minutes to spare on the route once this home's own work, the extra and every home still to come are done: null when the
 * crew never said how long a home takes and nothing else can be told. The extra goes on from the work at this home, so it
 * must also end before the crew's next other job. Times of a calendar outside Pantopus (./calendars.js) count as they are now; when they can't be read, this throws.
 * `adding`: work that nobody agreed to yet. It never begins while somebody is busy in such a calendar.
 */
async function spareMinutes(booking, day, minutes, { now = Date.now(), adding = false } = {}) {
  const { data, error } = await supabaseAdmin.from('CrewDayBooking').select('id, status, service_date, window_end, started_at, missed_at, hold_state, extra, option_id')
    .eq('crew_day_id', day.id).eq('service_date', booking.service_date).in('status', ON_ROUTE).is('missed_at', null);
  if (error) throw store.unavailable('extra_route', error);
  const others = data.filter((b) => b.id !== booking.id && b.hold_state !== 'failed');
  // Extra work a household agreed to before is part of what its home takes.
  const left = (b) => Math.max(0, (day.minutes_per_home ? ownMinutes(b, day) + agreedMinutes(b) : 0) - (b.started_at ? (now - Date.parse(b.started_at)) / MINUTE : 0));
  const at = DateTime.fromMillis(now, { zone: day.timezone });
  const opens = rules.localInstant(booking.service_date, booking.window_start, day.timezone);
  // On its way there, the crew begins when it told this home it comes.
  const told = toldAt(booking) && DateTime.fromISO(toldAt(booking), { zone: day.timezone });
  const start = told ? DateTime.max(at, told) : booking.started_at || at > opens ? at : opens;
  // A home's hours say when the crew comes. The work may go on until the day's own end, also when every home agreed to an earlier arrival.
  const end = [booking, ...others, ...(booking.service_date === day.service_date ? [day] : [])].map((b) => rules.localInstant(booking.service_date, b.window_end, day.timezone)).reduce((a, b) => DateTime.max(a, b));
  const here = left(booking) + minutes;
  if (start >= end) return -here;
  const own = booking.service_date === day.service_date;
  const [from, to] = [start.toFormat('HH:mm'), end.toFormat('HH:mm')];
  const places = require('./places');
  // A home that moved has its own hours: an entry of exactly those is this visit.
  const outside = await places.outsideTimes(own ? day : { ...day, service_date: booking.service_date, window_start: booking.window_start, window_end: booking.window_end }, { window_start: from, window_end: to });
  if (adding && outside.some((job) => job.start <= from)) return -here;
  const typed = own ? day.busy || [] : [];
  const busy = outside.length ? places.together([...typed, ...outside]) : typed;
  const free = days.freeMinutes(from, to, busy);
  // Each start for itself: one that follows work under way, or begins within it, ends the free time too.
  const next = [...typed, ...outside].map((job) => rules.localInstant(booking.service_date, job.start, day.timezone)).filter((job) => job > start).sort((a, b) => a - b)[0];
  const untilNext = next ? next.diff(start, 'minutes').minutes : Infinity;
  return Math.floor(Math.min(free - here - others.reduce((sum, b) => sum + left(b), 0), untilNext - here));
}

/** Whether what is left on the route still fits today, for whoever is working it. Null while it does, or nobody can tell. */
async function shortText(booking, day) {
  if (!ON_ROUTE.includes(booking.status) || booking.missed_at || rules.stopped(booking) || !day.minutes_per_home || !day.confirmed_at || booking.service_date !== rules.todayIn(day.timezone)) return null;
  // The page opens without this line when a calendar can't be read.
  const spare = await spareMinutes(booking, day, 0).catch((err) => { logger.warn('crewDay.short_unread', { bookingId: booking.id, error: err.message }); return null; });
  return spare !== null && spare < 0 ? `About ${Math.ceil(-spare / 5) * 5} minutes short for the homes left today.` : null;
}

// ── Reading ────────────────────────────────────────────────────

/** The open proposal as both sides read it; null when there is none, or its time has passed. */
async function open(booking, day, { withPhotos = true } = {}) {
  if (!rules.extraOpen(booking)) return null;
  const { id, status, description, amount_cents: amount, total_cents: total, sent_at: sentAt, minutes = null, photo_paths: paths = [], remind_at: remindAt = null } = booking.extra;
  const expiresAt = rules.extraExpiresAt(booking.extra);
  return { id, status, description, amount_cents: amount, total_cents: total, sent_at: sentAt, minutes, ...(withPhotos ? { photos: await photos.signedUrls(paths) } : {}),
    additional_cents: amount, additional_tax_cents: rules.taxInside(total, day.tax_rate_bp) - booking.tax_cents, remind_at: remindAt, expires_at: expiresAt,
    can_decline: !claims.of(booking, 'extra'), // Its own yes may be with the bank right now: that can't be taken back before the bank has answered.
    expires_text: `Answer by ${rules.formatTime(expiresAt, day.timezone)}`, server_now: nowIso() };
}

const LAST = {
  household: { approved: (x) => `You approved ${x} more.`, declined: () => 'You kept the original work.', withdrawn: () => 'The crew took it back. Your original agreement stands.', expired: () => 'The time to answer passed, so nothing was added. Your original agreement stands.' },
  crew: { approved: (x) => `They approved ${x} more.`, declined: () => 'They kept the original work.', withdrawn: () => 'You took it back.', expired: () => 'They didn\'t answer in time, so nothing was added. Go on with the original work.' },
};
/** An open proposal for someone on the route who may not see amounts: what is being decided, and until when. */
async function waiting(booking, day) {
  const now = await open(booking, day, { withPhotos: false });
  return now && { id: now.id, description: now.description, minutes: now.minutes, expires_at: now.expires_at, expires_text: now.expires_text, server_now: now.server_now };
}

/** What became of the latest proposal, until the next one. `seesMoney` false: without its amount. */
function last(booking, side, { seesMoney = true } = {}) {
  const { extra } = booking;
  if (!extra?.id) return null;
  const lapsed = extra.status === 'open' && Date.parse(rules.extraExpiresAt(extra)) <= Date.now();
  const status = lapsed ? 'expired' : extra.status;
  if (!ENDS.includes(status)) return null;
  return { id: extra.id, status, description: extra.description, amount_cents: seesMoney ? extra.amount_cents : null, minutes: extra.minutes ?? null, ended_at: lapsed ? rules.extraExpiresAt(extra) : extra.answered_at || null,
    text: `${rules.inLine(extra.description)}: ${status === 'approved' && !seesMoney ? 'They approved it.' : LAST[side][status](m(extra.amount_cents))}` };
}

/** What a worker told whoever sets prices. The crew's alone. */
async function note(booking, { withPhotos = true } = {}) {
  const told = ON_ROUTE.includes(booking.status) ? booking.extra?.note : null;
  if (!told) return null;
  return { description: told.description, minutes: told.minutes ?? null, ...(withPhotos ? { photos: await photos.signedUrls(told.photo_paths || []) } : {}), at: told.at, by_name: told.by_name || null };
}

// ── The crew ───────────────────────────────────────────────────

function minutesFrom(value) {
  if (value === undefined || value === null) return null;
  const minutes = Number(value);
  if (!Number.isInteger(minutes) || minutes < 5 || minutes > 240) throw invalid('Say how long it takes, from 5 minutes to 4 hours.', 'minutes');
  return minutes;
}

function foundFrom(booking, body) {
  const description = bookings.text(body.description, 200);
  if (!description) throw invalid('Say what the extra work is.', 'description');
  const paths = photos.validPaths(booking, 'extra', body.photo_paths ?? [], { min: 0, max: 4 });
  if (!paths) throw invalid('Add up to four photos.', 'photo_paths');
  return { description, minutes: minutesFrom(body.minutes), photo_paths: paths };
}

/** Extra work is a new paid commitment: both people at Pantopus have to be on duty for this day. */
function mustBeCovered(day, booking) {
  if (!pilot.binds(day) || pilot.dutyStands(day, booking.service_date)) return;
  require('./checks').refused({ day, booking, gate: 'people' });
  throw new CrewDayError(409, 'NEEDS_DUTY', 'Extra work can\'t be added right now. Nothing was added, and the agreed work stays as it is.');
}

/** POST /homes/:id/extra { description, amount_cents, minutes?, photo_paths? }: more work, as a proposal that ends by itself. */
async function propose(bookingId, userId, body = {}) {
  const { booking, day } = await bookings.crewBooking(bookingId, userId);
  if (!(await days.crewAccess(day.business_user_id, userId, 'profile.edit')).hasAccess) {
    throw new CrewDayError(403, 'NOT_ALLOWED', 'Only someone who sets prices for the business can propose extra work. Send them a note instead.');
  }
  if (!ON_ROUTE.includes(booking.status)) throw new CrewDayError(409, 'NOT_ON_ROUTE', "Extra work can be proposed until the home's work is reported done.");
  if (rules.stopped(booking)) throw new CrewDayError(409, 'STOPPED', 'Work is stopped at this home. Go on first, or agree with the household on what was done.');
  if (rules.extraOpen(booking)) throw new CrewDayError(409, 'EXTRA_OPEN', 'The household is still deciding on the last one.');
  const found = foundFrom(booking, body);
  const amount = Number(body.amount_cents);
  if (!Number.isInteger(amount) || amount < 100 || booking.price_cents + amount > 1000000) throw invalid('Set a price from $1.', 'amount_cents');
  // Only of a card that nobody has asked yet. Whatever else is missing stays between the home and Pantopus.
  if (rules.offRoute(booking) || (booking.hold_state !== 'placed' && (booking.hold_state || booking.started_at))) throw require('./sure').notOnRouteYet(booking);
  if (booking.hold_state !== 'placed') throw new CrewDayError(409, 'EXTRA_TOO_EARLY', `Extra work can be proposed once this home's card is holding its total, from ${rules.holdHours(day)} hours before the visit.`);
  await paidRoutes.mustBeOpen('crew', { cents: amount, about: { day, booking } });
  pilot.mustAllowExtras(day);
  mustBeCovered(day, booking);
  await require('./calendars').look(day);
  const now = Date.now();
  const spare = await spareMinutes(booking, day, found.minutes || 0, { now, adding: true });
  if (spare < SHORTEST_ANSWER) throw noTime("There isn't enough time left on the route for it. Finish the original work, and offer this for another day.");
  const answerIn = Math.min(rules.EXTRA_ANSWER_MINUTES, spare);
  const at = (minutes) => new Date(now + minutes * MINUTE).toISOString();
  const { photo_paths: paths, ...said } = found;
  const extra = { id: crypto.randomUUID(), ...said, photo_paths: paths, amount_cents: amount, total_cents: booking.price_cents + amount, status: 'open', sent_at: at(0), expires_at: at(answerIn),
    remind_at: answerIn > REMIND_AFTER ? at(REMIND_AFTER) : null };
  await lapse(booking, day);
  const before = booking.extra?.id || null;
  const updated = await anew(booking, (now) => now === booking || (ON_ROUTE.includes(now.status) && (now.extra?.id || null) === before && now.extra?.status !== 'open' && now.price_cents === booking.price_cents && now.hold_state === 'placed' && !rules.stopped(now)),
    (now, asRead) => bookings.transition(now, ON_ROUTE, { extra: { ...kept(now.extra), ...(now.extra?.note && now.extra.note.at !== booking.extra?.note?.at ? { note: now.extra.note } : {}), ...extra } }, (q) => asRead(before ? q.eq('extra->>id', before).neq('extra->>status', 'open')
      : q.or('extra.is.null,extra->>id.is.null')).eq('price_cents', booking.price_cents)));
  if (!updated) throw changed();
  await store.addEvent({ day, booking: updated, actorUserId: userId, actorRole: 'crew', kind: 'extra_proposed', data: { ...said, photos: paths.length, id: extra.id, amount_cents: amount, total_cents: extra.total_cents, expires_at: extra.expires_at }, visibleTo: 'both' });
  await notices.extraProposed(day, updated).catch(() => {});
  return updated;
}

/** POST /homes/:id/extra/price { added_cents }: what this price would mean for the home, its sales tax inside, before it is proposed. Keeps nothing, and asks nobody. */
async function priceOf(bookingId, userId, body = {}) {
  const { booking, day } = await bookings.crewBooking(bookingId, userId);
  if (!(await days.crewAccess(day.business_user_id, userId, 'profile.edit')).hasAccess) throw new CrewDayError(403, 'NOT_ALLOWED', 'Only someone who sets prices for the business can propose extra work.');
  if (booking.line_items?.[0]?.tax_basis?.tax) throw new CrewDayError(409, 'EXTRA_CLOSED', "Extra work can't be added to this visit in Pantopus yet. The agreed price stays.");
  const added = body.added_cents;
  if (!Number.isInteger(added) || added < 100 || booking.price_cents + added > 1000000) throw invalid('Set a price from $1.', 'added_cents');
  const total = booking.price_cents + added;
  // As it is when the home says yes (answer): the tax of the new total, less the tax it has agreed to.
  const tax = rules.taxInside(total, day.tax_rate_bp) - booking.tax_cents;
  return { before_tax_cents: added - tax, tax_cents: tax, added_cents: added, new_total_cents: total, more_held_cents: added };
}

/** DELETE /homes/:id/extra: whoever works the route takes the proposal back, to keep to the next homes. */
async function withdraw(bookingId, userId) {
  const { booking, day } = await bookings.crewBooking(bookingId, userId);
  if (!rules.extraOpen(booking)) return booking;
  if (claims.of(booking, 'extra')) throw beingAsked();
  const updated = await anew(booking, stillOpen(booking.extra.id), (now, asRead) => bookings.transition(now, ON_ROUTE, { extra: { ...now.extra, status: 'withdrawn', answered_at: nowIso() } }, (q) => asRead(unasked(booking.extra.id)(q))));
  if (!updated) throw changed();
  await store.addEvent({ day, booking: updated, actorUserId: userId, actorRole: 'crew', kind: 'extra_withdrawn', data: { id: booking.extra.id }, visibleTo: 'both' });
  await notices.extraEnded(day, updated).catch(() => {});
  return updated;
}

/** POST /homes/:id/extra-note { description, minutes?, photo_paths? }: what a worker found, for whoever sets prices. No price, and never shown to the household. */
async function tell(bookingId, userId, body = {}) {
  const { booking, day } = await bookings.crewBooking(bookingId, userId);
  if (!ON_ROUTE.includes(booking.status)) throw new CrewDayError(409, 'NOT_ON_ROUTE', "The work at this home isn't open any more.");
  if (rules.extraOpen(booking)) throw new CrewDayError(409, 'EXTRA_OPEN', 'The household is already deciding on extra work.');
  const found = foundFrom(booking, body);
  await lapse(booking, day);
  const { data: person } = await supabaseAdmin.from('User').select('first_name, name').eq('id', userId).maybeSingle();
  const now = await bookings.loadBooking(booking.id);
  const updated = await bookings.transition(now, ON_ROUTE, { extra: { ...(now.extra || { status: 'none' }), note: { ...found, at: nowIso(), by: userId, by_name: person?.first_name || person?.name || null } } }, (q) => q.eq('updated_at', now.updated_at));
  await store.addEvent({ day, booking: updated, actorUserId: userId, actorRole: 'crew', kind: 'extra_noted', data: { description: found.description, minutes: found.minutes, photos: found.photo_paths.length }, visibleTo: 'crew' });
  await notices.extraNoted(day, updated, userId).catch(() => {});
  return updated;
}

// ── The household ──────────────────────────────────────────────

/**
 * POST /visits/:id/extra-answer { id, approve, total_cents, setup_intent_id? | payment_method_id? }: the payer's own answer,
 * for exactly the total it saw. Every refusal leaves the original agreement as it was.
 */
async function answer(bookingId, who, body = {}) {
  const { booking, day } = await bookings.householdBooking(bookingId, who);
  const { extra } = booking;
  if (typeof body.approve !== 'boolean') throw invalid('Approve or keep the original.', 'approve');
  if (!extra?.id || extra.id !== body.id) throw closed();
  if (extra.status === (body.approve ? 'approved' : 'declined')) return booking;
  if (extra.status === 'expired' || (extra.status === 'open' && !rules.extraOpen(booking) && ON_ROUTE.includes(booking.status))) {
    await lapse(booking, day);
    if (!body.approve) return bookings.loadBooking(booking.id);
    throw new CrewDayError(409, 'EXTRA_EXPIRED', 'The time to answer has passed, so nothing was added. Your original agreement stands.');
  }
  if (!rules.extraOpen(booking)) throw closed();
  if (!body.approve) {
    if (claims.of(booking, 'extra')) throw saidYes();
    const declined = await anew(booking, stillOpen(extra.id), (now, asRead) => bookings.transition(now, ON_ROUTE, { extra: { ...now.extra, status: 'declined', answered_at: nowIso() } }, (q) => asRead(unasked(extra.id)(q))));
    if (!declined) throw changed();
    return answered(day, declined, who, 'extra_declined');
  }
  if (Number(body.total_cents) !== extra.total_cents || extra.total_cents !== booking.price_cents + extra.amount_cents) {
    throw new CrewDayError(409, 'QUOTE_CHANGED', 'The new total changed. Check it and approve again.');
  }
  // Somebody of the crew may have become busy since it was proposed. When that can't be read, the proposal stays open and nothing is held.
  await require('./calendars').look(day);
  if (await spareMinutes(booking, day, extra.minutes || 0, { adding: true }) < 0) {
    await end(booking, day, 'no_time');
    throw noTime("There isn't enough time left today, so nothing was added. The crew goes on with the original work.");
  }
  pilot.mustAllowExtras(day, 'household');
  mustBeCovered(day, booking);
  const card = body.setup_intent_id || body.payment_method_id ? await cards.chosen(booking, body) : null;
  // What an earlier try left, then its claim and the room for it in one step (./paidRoutes.js): another server may be approving something this very moment.
  await claims.mustBeSettled(booking.id, 'extra');
  const same = (now) => ON_ROUTE.includes(now.status) && now.price_cents === booking.price_cents && now.extra?.id === extra.id && now.extra.status === 'open' && now.extra.amount_cents === extra.amount_cents;
  const read = async () => { const now = await bookings.loadBooking(booking.id); if (!now || !same(now)) throw changed(); return now; };
  let visit = await read();
  // What a bank was asked at the truck and never answered is asked first: one question at a time.
  if (visit.proposal?.walk_unsure) { await require('./walkUp').mustBeKnown(visit); visit = await read(); }
  const mark = await paidRoutes.take({ kind: 'extra', extraId: extra.id, visit, cents: extra.amount_cents, about: { day, booking }, same });
  // Written before the bank is asked. Whoever settles it meanwhile takes the mark away, and then nothing is added here.
  const mine = await claims.asking(booking.id, 'extra', mark);
  if (!mine) throw new CrewDayError(409, 'CHANGED', 'This visit just changed. Refresh and try again.');
  const plain = claims.without(mine.extra);
  const tax = rules.taxInside(extra.total_cents, day.tax_rate_bp);
  const updated = await money.holdExtra(mine, day, {
    card, guard: (q) => claims.stands('extra', mark)(sameOpen(extra.id)(q)),
    // `on`: the card it is held on, only to be named. Another card for the visit later leaves this hold where it is.
    hold: { id: extra.id, label: extra.description, amount_cents: extra.amount_cents, tax_cents: tax - booking.tax_cents, on: { payment_method_id: (card || booking).payment_method_id, card_brand: (card || booking).card_brand, card_last4: (card || booking).card_last4 } },
    fields: { price_cents: extra.total_cents, tax_cents: tax, extra: { ...plain, status: 'approved', answered_at: nowIso() },
      line_items: [...booking.line_items, { kind: 'extra', id: extra.id, label: extra.description, price_cents: extra.amount_cents }],
      consent_text: cards.extraConsent(booking, extra, card), consent_at: nowIso() },
  }).catch(async (err) => {
    // Declined, or no answer at all: its room is free only once the bank says that nothing is held.
    if (await claims.settle(booking.id, 'extra', { mine: mark }) === 'unknown') throw claims.UNSURE();
    throw err;
  });
  if (!updated) {
    // The same tap twice, or the crew was quicker.
    const became = await claims.settle(booking.id, 'extra', { mine: mark });
    const now = await bookings.loadBooking(booking.id);
    if (now.extra?.id === extra.id && now.extra.status === 'approved') return now;
    if (became === 'unknown') throw claims.UNSURE();
    if (rules.extraOpen(now)) throw new CrewDayError(409, 'CHANGED', 'Your card is being checked right now. Refresh in a moment to see where it stands.');
    throw closed();
  }
  return answered(day, updated, who, 'extra_approved');
}

async function answered(day, updated, who, kind) {
  await store.addEvent({ day, booking: updated, actorUserId: who.userId, actorRole: 'household', kind, data: { id: updated.extra.id, amount_cents: updated.extra.amount_cents, total_cents: updated.price_cents }, visibleTo: 'both' });
  await notices.extraAnswered(day, updated).catch(() => {});
  return updated;
}

// ── The clock ──────────────────────────────────────────────────

/** Writes down that a proposal ended with no answer. Not while its card is being asked: that yes came in time. */
async function end(booking, day, why = 'no_answer') {
  const ended = await anew(booking, stillOpen(booking.extra.id), (now, asRead) => money.patch(now.id, { extra: { ...now.extra, status: 'expired', answered_at: why === 'no_time' ? nowIso() : rules.extraExpiresAt(now.extra), why } },
    (q) => asRead(money.unclaimed('hold_claimed_at')(unasked(booking.extra.id)(q)))));
  if (!ended) return null;
  await store.addEvent({ day, booking: ended, actorRole: 'system', kind: 'extra_expired', data: { id: ended.extra.id, why }, visibleTo: 'both' });
  await notices.extraEnded(day, ended).catch(() => {});
  return ended;
}
const lapse = async (booking, day) => (booking.extra?.status === 'open' && !rules.extraOpen(booking) ? end(booking, day) : null);

// A reminder somebody is sending is left alone this long: the server that claimed it may have stopped.
const REMINDING_MS = 90 * 1000;

/** A reminder that is due and that nobody is sending right now: from its claim, and again from when it began to send. */
const reminderDue = ({ extra }, now = Date.now()) => Boolean(extra?.remind_at) && Date.parse(extra.remind_at) <= now && !extra.reminded_at
  && ![extra.reminding_at, extra.sending_at].some((at) => Date.parse(at) > now - REMINDING_MS);

/**
 * Writes down what became of a reminder, whatever happened to its proposal meanwhile, but only while the claim in `booking`
 * still stands: one that another server took over is that server's to finish. Null then.
 */
const noteReminder = (booking, fields) => money.patchExtra(booking.id, (extra) => (extra.id === booking.extra.id && extra.reminding_at === booking.extra.reminding_at
  ? { ...extra, reminding_at: null, sending_at: null, ...fields } : null));
/** The row still says what was read of one of the reminder's times. */
const asReadAt = (query, key, at) => (at ? query.eq(`extra->>${key}`, at) : query.is(`extra->>${key}`, null));

/**
 * One more word to the household, once, while there is still time. It is claimed first, and the proposal is looked at again in
 * the moment the reminder leaves, so none goes out for one that was answered, taken back or ran out in between. Only a
 * reminder that arrived is written down as sent; one that couldn't be sent is tried again by the next run. When a server
 * stopped in the middle of an email nobody knows whether it left: then it stays at that one.
 */
async function remind(bookingId) {
  const booking = await money.readBooking(bookingId);
  if (!booking || !rules.extraOpen(booking) || !reminderDue(booking)) return false;
  const { extra } = booking;
  if (extra.sending_at && !booking.household_user_id) {
    await noteReminder(booking, { reminded_at: extra.sending_at });
    return false;
  }
  const claimed = await money.patch(booking.id, { extra: { ...extra, reminding_at: nowIso(), sending_at: null } }, (q) => {
    const open = money.unclaimed('hold_claimed_at')(unasked(extra.id)(q)).is('extra->>reminded_at', null);
    // Both as read: a sender that seemed to have stopped may have begun to send since.
    return asReadAt(asReadAt(open, 'reminding_at', extra.reminding_at), 'sending_at', extra.sending_at).eq('updated_at', booking.updated_at);
  });
  if (!claimed) return false;
  const leaving = async () => {
    const now = await anew(claimed, (one) => stillOpen(extra.id)(one) && one.extra.reminding_at === claimed.extra.reminding_at,
      (one, asRead) => money.patch(one.id, { extra: { ...one.extra, sending_at: nowIso() } }, (q) => asRead(money.unclaimed('hold_claimed_at')(unasked(extra.id)(q)).eq('extra->>reminding_at', claimed.extra.reminding_at))));
    return Boolean(now) && rules.extraOpen(now);
  };
  // An account's email waits behind others after its notice: asked once more in the moment it leaves.
  const opened = async () => {
    const now = await money.readBooking(booking.id);
    return Boolean(now) && now.extra?.id === extra.id && rules.extraOpen(now) && !money.claimLive(now.hold_claimed_at);
  };
  const became = await notices.extraReminder(await store.getDay(claimed.crew_day_id), claimed, leaving, opened);
  if (became === 'closed') return false;
  await noteReminder(claimed, became === 'arrived' ? { reminded_at: nowIso() } : {});
  return became === 'arrived';
}

async function expire(bookingId) {
  const booking = await money.readBooking(bookingId);
  return Boolean(booking && await lapse(booking, await store.getDay(booking.crew_day_id)));
}

const PAGE = 200;
// Several homes at a time, and never past the next minute's run.
const AT_ONCE = 8;
const RUN_MS = 45 * 1000;

/** The visits whose open proposal is due, the one that waits longest first, however many there are. */
async function due(filter, by) {
  const ids = [];
  for (let from = 0; ; from += PAGE) {
    // eslint-disable-next-line no-await-in-loop -- one page after the other
    const { data, error } = await filter(supabaseAdmin.from('CrewDayBooking').select('id').eq('extra->>status', 'open')).order(by).order('id').range(from, from + PAGE - 1);
    if (error) throw store.unavailable('extras_due', error);
    ids.push(...data.map((row) => row.id));
    if (data.length < PAGE) return ids;
  }
}

/**
 * The clock's run: reminders due, then proposals nobody answered. One that fails is left for the next run and holds up no
 * other.
 */
async function run() {
  const now = nowIso();
  const [reminders, over] = await Promise.all([
    due((q) => q.lte('extra->>remind_at', now).is('extra->>reminded_at', null).gt('extra->>expires_at', now), 'extra->>remind_at'),
    // One without a time to end is from before it was kept: worked out from when it was sent.
    due((q) => q.or(`extra->>expires_at.is.null,extra->>expires_at.lte.${now}`), 'extra->>expires_at'),
  ]);
  const result = { extras_reminded: 0, extras_expired: 0, extras_failed: 0 };
  const waiting = [...reminders.map((id) => [id, remind, 'extras_reminded']), ...over.map((id) => [id, expire, 'extras_expired'])];
  const until = Date.now() + RUN_MS;
  await Promise.all(Array.from({ length: AT_ONCE }, async () => {
    while (waiting.length && Date.now() < until) {
      const [id, step, counted] = waiting.shift();
      try {
        if (await step(id)) result[counted] += 1; // eslint-disable-line no-await-in-loop -- one of a few lanes
      } catch (err) {
        result.extras_failed += 1;
        logger.warn('crewDay.extra_later', { bookingId: id, step: counted, error: err.message });
      }
    }
  }));
  if (waiting.length) logger.warn('crewDay.extras_left_for_next_run', { left: waiting.length });
  return result;
}

/** The report of the work names the extra work that was approved, and is paid with it, also when whoever wrote it left it out. Amounts stay out of it. */
function inReport(booking, said) {
  const names = (booking.line_items || []).filter((item) => item.kind === 'extra').map((item) => rules.withoutAmounts(item.label)).filter(Boolean);
  const left = [...new Set(names)].filter((name) => !said.toLowerCase().includes(name.toLowerCase()));
  if (!left.length) return said;
  const line = `Approved extra work: ${left.join(', ')}`.slice(0, 240).replace(/[.\s]+$/, '');
  // The database keeps 500 characters of a report.
  const room = 500 - line.length - 3;
  return `${said.length > room ? `${said.slice(0, room - 1).trimEnd()}…` : said.replace(/([^.!?…])$/, '$1.')} ${line}.`;
}

module.exports = { inReport, shortText, open, waiting, last, note, propose, priceOf, withdraw, tell, answer, run, spareMinutes };
