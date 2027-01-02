'use strict';

/**
 * Crew Day rules shared by the routes, the notices and the jobs: services, statuses, local times, money and copy
 * formats (docs/product/crew-day/README.md).
 */

const crypto = require('crypto');
const { DateTime } = require('luxon');

const DEFAULT_TIMEZONE = 'America/Los_Angeles';

// label: the service tag and the request chips; day: the title's first words ("Gutter Day on Maple Lane");
// included: what the New Crew Day wizard prefills ("Outside only" is the day's own `outside_only` line, never an item).
const SERVICES = {
  gutter_cleaning: {
    label: 'Gutter cleaning',
    day: 'Gutter Day',
    included: ['Cleans every gutter by hand', 'Flushes each downspout', 'Bags the debris and takes it away'],
  },
  leaf_cleanup: {
    label: 'Leaf cleanup',
    day: 'Leaf Day',
    included: ['Rakes leaves from the lawn and beds', 'Clears the walkways and the driveway', 'Bags the leaves and takes them away'],
  },
  roof_moss: {
    label: 'Roof moss',
    day: 'Roof Moss Day',
    included: ['Removes moss from the roof by hand', 'Treats the roof against regrowth', 'Clears what falls into the gutters'],
  },
  holiday_lights: {
    label: 'Holiday lights',
    day: 'Holiday Lights Day',
    included: ['Hangs lights along the roofline', 'Uses clips that leave no marks', 'Tests every strand before leaving'],
  },
  window_washing: {
    label: 'Window washing',
    day: 'Window Day',
    included: ['Washes every outside window', 'Wipes the frames and sills', 'Leaves no streaks or drips'],
  },
  pressure_washing: {
    label: 'Pressure washing',
    day: 'Pressure Washing Day',
    included: ['Washes the driveway and walkways', 'Rinses the front steps', 'Clears the moss and stains it can'],
  },
  other: { label: 'Something else', day: 'Crew Day', included: [] },
};
const SERVICE_KEYS = Object.keys(SERVICES);

// ── Where a home stands ─────────────────────────────────────────
// It takes a spot once it is committed: its price accepted and its card saved. Before that it has only asked.
const COMMITTED = ['booked', 'new_dates', 'on_the_way', 'done', 'paid', 'payment_failed'];
const ASKING = ['price_pending', 'price_offered'];
const ENDED = ['cancelled', 'declined', 'refunded'];
// A day in one of these never opened: once its date is over it holds no request any more.
const NOT_OPENED = ['draft', 'declined', 'awaiting_crew', 'pending_review'];
// Everything still going on, asked or committed.
const LIVE = ['question', 'waitlisted', ...ASKING, ...COMMITTED];
/**
 * Whether the price a home was given stands, whatever its crew's list says now: until it runs out, and for good once the home agreed. visitTax.visitOf has the same rule. Its option has
 * to stay on the list meanwhile (./days.js, usedIn).
 */
const priceStands = (b) => (b.status === 'price_offered' ? Date.parse(b.quote_expires_at) > Date.now() : COMMITTED.includes(b.status) && Boolean(b.quote_accepted_at));
// Before the crew has started the work: what a household can still leave free.
const LEAVABLE = ['question', 'waitlisted', ...ASKING, 'booked', 'new_dates', 'on_the_way'];
// The work is still to do on the home's day.
const ON_ROUTE = ['booked', 'on_the_way'];
/** Its card was refused and isn't fixed yet: off the route until it is, and nobody counts on it. */
const cardRefused = (b) => ON_ROUTE.includes(b.status) && b.hold_state === 'failed';
/** A home that a crew can count on: it reserved, and its card holds or isn't due yet. crew_day_confirm_early counts again when the crew confirms, and from 20261231130397 on in this very way: before it, a home that is changing its card still counted there. */
const sure = (b) => COMMITTED.includes(b.status) && !notHeld(b);
const WORK_DONE = ['done', 'paid', 'payment_failed', 'refunded'];
/** The work was done and then nothing is owed: the crew took the whole price off, or support did. Its row is closed as `cancelled`. */
const doneFree = (b) => b.status === 'cancelled' && Boolean(b.done_at) && ['price_dropped', 'waived'].includes(b.cancel_reason);
/** A home at the truck whose card is being asked (./walkUp.js): its place is taken, and nobody at the crew knows of it yet. */
const asking = (b) => b.status === 'booked' && b.proposal?.walk_up?.state === 'asking';
const workDone = (b) => WORK_DONE.includes(b.status) || doneFree(b);
/** Somebody's own words inside a sentence of ours: without the mark they end in, which ours would follow. */
const inLine = (words) => String(words ?? '').replace(/[\s.,;:!?\u2026]+$/, '') || String(words ?? '');
/** "Cedar's", and "Cedar Gutters'". */
const whose = (name) => `${name}${/s$/i.test(name) ? '\'' : '\'s'}`;
/** Stopped before it was finished (./stops.js), and not yet on its way to another price. */
const stopped = (b) => ON_ROUTE.includes(b.status) && !b.missed_at && Boolean(b.proposal?.stop);
/** Passed over for now, before any work: it waits at the end of today's route until there is a way in. */
const skipped = (b) => ON_ROUTE.includes(b.status) && !b.started_at && !b.missed_at && Boolean(b.proposal?.route?.skipped_at) && !b.proposal.route.restored_at;
/** Reported after midnight without a tap on Start: a person looks before any money moves, unless its household says it is fine. */
/** An open case whose time to answer is over. Nothing ends by itself then: Pantopus support has it in its queue, and an answer still counts. */
const caseOverdue = (b) => b.problem_status === 'open' && Boolean(b.problem_due_at) && Date.parse(b.problem_due_at) <= Date.now();
const OVERDUE = { theirs: 'The time to answer is over. Pantopus support looks at it.', ours: 'Pantopus support\'s answer is late. We\'re still looking at it.' };
const lateReport = (b) => b.problem_status === 'open' && b.proposal?.case?.late === true && !b.problem_note;
// Days a household can reach by link: open, started or finished.
const LIVE_DAY_STATUSES = ['open', 'in_progress', 'done'];

const CAPACITY = { min: 1, max: 8 };
const RADIUS_M = { min: 100, max: 1600 };
// A day can be set up at most this far ahead.
const HORIZON_DAYS = 30;
// The card is held once the visit is this near (or at once, for a nearer one), on days opened before the dates below.
const HOLD_WITHIN_HOURS = 48;
// On days opened since: a trip that goes anyway holds cards a day before. One with a minimum holds them 36 hours before and is
// decided at 24, by cards that hold.
const HOLD_HOURS = { guaranteed: 24, conditional: 36 };
const DECIDE_HELD_HOURS = 24;
/** How much longer that decision waits for a card that is being changed, or for a home whose lost hold its bank is asked about: once for a day, counted from its time to decide. As long as crew_day_decide_held waits for a card that is being asked. */
const DECIDE_WAIT_MS = 30 * 60 * 1000;
const decideEnd = (day) => Date.parse(day.decide_by) + DECIDE_WAIT_MS;
/** Whether that waiting is also for homes whose hold is lost: only where homes are counted, never where a least sum has to come together. */
const waitsForLost = (day) => byHeldCards(day) && !day.confirmed_at && !day.worth?.min_proceeds_cents;
/** What a day carries from the moment it opens, so that a change of the rule never reaches a day people already joined. */
const holdRule = (commitment) => ({ hold_hours: HOLD_HOURS[commitment], ...(commitment === 'conditional' ? { minimum: 'held' } : {}) });
/** Whether the minimum of this day is counted in cards that hold, not in saved ones. */
const byHeldCards = (day) => day.commitment === 'conditional' && day.pilot?.minimum === 'held';
/** How many hours before a visit its card is asked. A crew that chose to go anyway holds as for any trip that does. */
const holdHours = (day) => (byHeldCards(day) && day.confirmed_by === 'crew' ? HOLD_HOURS.guaranteed : day.pilot?.hold_hours || HOLD_WITHIN_HOURS);
/** Until when a visit that changed cards was told that it keeps its place, for the date it has now (./money.js, swapped). */
const swapTime = (b) => b.proposal?.swap?.[b.service_date] || null;
/** Its earlier hold ended for another card, and that one doesn't hold yet: nobody has refused it, and nobody can say that it holds. `hold_fix_by` and `proposal.swap` of this very date stand beside no hold at all only then (./money.js, swapped). */
const betweenCards = (b) => ON_ROUTE.includes(b.status) && !b.started_at && !b.hold_state && Boolean(b.hold_fix_by && swapTime(b));
/** Another card waits until the bank has let the first hold go, and it hasn't said so yet. */
const changingCard = (b) => ON_ROUTE.includes(b.status) && b.hold_state === 'placed' && Boolean(b.proposal?.letting_go && b.proposal.new_card);
/** The mark of a lost hold, of this visit's own or where it has no other that stands. */
const lostMark = (b) => Boolean(b.proposal?.letting_go?.lost) && !(b.hold_state === 'placed' && b.invoice_id && b.proposal.letting_go.invoice_id !== b.invoice_id);
/**
 * Its hold is lost, and its bank hasn't said yet whether anything of it stands: until then nobody counts on it, and its place is kept. An earlier hold that its bank is still asked about, beside
 * one of the visit's own that stands, is not this (./money.js, remember). crew_day_confirm_early has the same from 20261231130747 on.
 */
const holdLost = (b) => ON_ROUTE.includes(b.status) && !b.started_at && !b.missed_at && lostMark(b);
/** Its place is kept, and its card doesn't hold: in no number and no sum that somebody counts on. */
const notHeld = (b) => cardRefused(b) || betweenCards(b) || changingCard(b) || holdLost(b);
/**
 * After a card that was refused, or a hold that was let go for it, another one was asked, and nobody knows how that ended. The refusal is the earlier card's: from the write that claims the visit for the new one, before its bank is
 * asked, nobody says any more that nothing is held or charged. The claim ends with the bank's answer, or the visit names this very bill instead (./money.js, afterSilentCard, takeUpClaims).
 */
const unknownCard = (b) => (b.proposal?.letting_go ? (cardRefused(b) || betweenCards(b)) && Boolean(b.proposal.letting_go.silent) : cardRefused(b) && Boolean(b.hold_claimed_at));
/** Its bank owes an answer about a change of cards: whether the earlier hold is gone, or whether the new card is held. Nothing of it is the home's fault, and no other card is offered or taken. */
const waitsForBank = (b) => betweenCards(b) || changingCard(b) || (cardRefused(b) && Boolean(b.proposal?.letting_go || b.hold_claimed_at));
/** Reserved, and not one of the stops that stand now: what its crew reads of it is that alone, never why (./sure.js). Work that began goes on, and a stop or a missed visit says what it is itself. */
const offRoute = (b) => ON_ROUTE.includes(b.status) && !b.started_at && !b.missed_at && !stopped(b) && notHeld(b);
/** Whoever works there still needs its address and the ways to stop: work that began keeps them whatever its card does, until it is done or called off. */
const stillServed = (b) => Boolean(b.started_at) || (!notHeld(b) && !lostMark(b));
/**
 * How long it keeps its place while its bank says nothing (the owner of payments, January 1): until the crew's route is made, 6 PM the evening before. A change made later than that has an hour. Only
 * for silence: once a card was refused, `hold_fix_by` counts.
 */
function bankUntil(b, day) {
  const route = DateTime.fromISO(b.service_date, { zone: day.timezone }).minus({ days: 1 }).set({ hour: 18, minute: 0 });
  const since = b.proposal?.letting_go?.since || (unknownCard(b) && b.hold_claimed_at) || b.proposal?.swap_at;
  return (since ? DateTime.max(route, DateTime.fromISO(since).plus({ hours: 1 })) : route).toUTC().toISO();
}
/** Cards may be asked: the day goes ahead, or its minimum is counted in them. */
const holdsCards = (day) => Boolean(day.confirmed_at) || byHeldCards(day);
/** "24 hours", or as before the "24 to 48 hours", for a sentence that goes on with "before". */
const holdWords = (day) => (day.pilot?.hold_hours ? `${holdHours(day)} hours` : '24 to 48 hours');
// A conditional day is decided before any card is held.
const DECIDE_BEFORE_HOURS = 48;
const CHARGE_DELAY_HOURS = 24;
// A report may come this long after the visit's hours, and only then the household's 24 hours begin.
const LATE_REPORT_HOURS = 12;
// A visit that moves keeps its hold only where this much is left after a late report and the home's full time to look; else the home says yes to a new one. Proposed in the
// plan (D14) and careful either way: the time to look is never made shorter. With 0 it is as before.
const MOVED_SPARE_HOURS = 6;

class CrewDayError extends Error {
  constructor(status, code, message, extra = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}

// Share codes: 8 characters without look-alikes (no 0, 1, i, l, o), matching the table's CHECK.
const CODE_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';
function newShareCode() {
  let code = '';
  for (let i = 0; i < 8; i += 1) code += CODE_ALPHABET[crypto.randomInt(CODE_ALPHABET.length)];
  return code;
}
const SHARE_CODE_PATTERN = /^[a-hjkmnp-z2-9]{8}$/;

function titleFor(service, streetLabel) {
  const prefix = (SERVICES[service] || SERVICES.other).day;
  return `${prefix} on ${streetLabel}`.slice(0, 80);
}

// ── Local times ─────────────────────────────────────────────────
// Dates are YYYY-MM-DD in the day's timezone, windows HH:MM local; instants are ISO strings in UTC.
function hhmm(time) {
  return String(time || '').slice(0, 5);
}

function localInstant(date, time, timezone) {
  const at = DateTime.fromISO(`${date}T${hhmm(time)}`, { zone: timezone || DEFAULT_TIMEZONE });
  return at.isValid ? at : null;
}

function windowStartsAt(date, start, timezone) {
  return localInstant(date, start, timezone)?.toUTC().toISO() || null;
}

function windowEndsAt(date, end, timezone) {
  return localInstant(date, end, timezone)?.toUTC().toISO() || null;
}


function todayIn(timezone, now = new Date()) {
  return DateTime.fromJSDate(now).setZone(timezone || DEFAULT_TIMEZONE).toISODate();
}

/** Hours until a home's arrival window starts (negative once it has). */
function hoursUntil(date, start, timezone, now = new Date()) {
  const at = localInstant(date, start, timezone);
  return at ? at.diff(DateTime.fromJSDate(now), 'hours').hours : null;
}

// "Sat, Mar 6 at 6 PM", in the day's zone: how a deadline is always said.
function formatDeadline(iso, timezone) {
  const at = DateTime.fromISO(String(iso)).setZone(timezone || DEFAULT_TIMEZONE);
  return at.isValid ? `${at.toFormat('ccc, LLL d')} at ${formatTime(iso, timezone)}` : '';
}

/** The sales tax inside a tax-included total. */
function taxInside(totalCents, taxRateBp) {
  const rate = Number(taxRateBp) || 0;
  return rate > 0 ? totalCents - Math.round((totalCents * 10000) / (10000 + rate)) : 0;
}

// ── Extra work ──────────────────────────────────────────────────
// Kept on the booking as `extra`: { id, status, … } the latest proposal, `holds` one entry for each approved extra whose
// money is held apart from the visit's own hold, `note` what a worker told whoever sets prices.
const EXTRA_ANSWER_MINUTES = 10;

const extraExpiresAt = (extra) => extra.expires_at || DateTime.fromISO(extra.sent_at).plus({ minutes: EXTRA_ANSWER_MINUTES }).toUTC().toISO();
/** The household can still answer it: sent, on a visit still to be done, and in time by this server's clock. */
const extraOpen = (b, now = Date.now()) => b.extra?.status === 'open' && ON_ROUTE.includes(b.status) && Date.parse(extraExpiresAt(b.extra)) > now;

/** Approved extras with a hold of their own: [{ id, label, amount_cents, tax_cents, invoice_id, expires_at, paid, … }]. */
/** A price written into the words of a scope or of extra work, for someone who may not see it. */
const withoutAmounts = (text) => (text ? text.replace(/(\s+(for|at|of|is))?\s*\$\s?\d[\d,]*(\.\d{1,2})?/gi, '').replace(/\s{2,}/g, ' ').trim() || null : text);

const extraHolds = (b) => b.extra?.holds || [];

/** The part of a home's agreement its first hold is for: all of it but the extras held apart. */
function basePart(b) {
  const holds = extraHolds(b);
  if (!holds.length) return b;
  const apart = new Set(holds.map((h) => h.id));
  const sum = (key) => holds.reduce((total, h) => total + h[key], 0);
  return { ...b, price_cents: b.price_cents - sum('amount_cents'), tax_cents: b.tax_cents - sum('tax_cents'), line_items: b.line_items.filter((item) => !apart.has(item.id)) };
}

/** What was taken off a visit's price, in cents: as a line of its own, or inside the one line of a visit whose own sales tax was confirmed (./workTax.js, loweredTo). */
const takenOff = (b) => (b.line_items || []).reduce((total, item) => total + (item.kind === 'credit' ? -item.price_cents : item.taken_off?.cents || 0), 0);

/** What was charged for extra work and had gone back before the visit was paid, in cents: a line of its own, so that the lines still add up to all that was taken (./money.js, asTaken). */
const givenBackBefore = (b) => (b.line_items || []).reduce((total, item) => total + (item.kind === 'given_back' ? item.price_cents : 0), 0);
/** What is still to pay of the agreed total: an extra whose own hold was already charged is not asked for again. */
const dueCents = (b) => b.price_cents - extraHolds(b).reduce((total, h) => total + (h.paid ? h.amount_cents : 0), 0);

// ── Copy formats (01-spec.md "Copy") ────────────────────────────
// "Tue, Nov 17"
function formatDay(date, { long = false } = {}) {
  const at = DateTime.fromISO(String(date));
  if (!at.isValid) return '';
  return at.toFormat(long ? 'cccc, LLL d' : 'ccc, LLL d');
}

// "December 2026" from "2026-12"
function formatMonth(month) {
  const at = DateTime.fromFormat(String(month), 'yyyy-MM');
  return at.isValid ? at.toFormat('LLLL yyyy') : '';
}

// "9 AM", "9:30 AM"
function formatClock(time) {
  const [h, m] = hhmm(time).split(':').map(Number);
  if (!Number.isFinite(h)) return '';
  const hour12 = ((h + 11) % 12) + 1;
  return `${hour12}${m ? `:${String(m).padStart(2, '0')}` : ''}`;
}
function meridiem(time) {
  return Number(hhmm(time).split(':')[0]) < 12 ? 'AM' : 'PM';
}

// "9 AM–1 PM", "10–11 AM", "11 AM–12 PM"
function formatWindow(start, end) {
  if (!start || !end) return '';
  if (meridiem(start) === meridiem(end)) return `${formatClock(start)}–${formatClock(end)} ${meridiem(end)}`;
  return `${formatClock(start)} ${meridiem(start)}–${formatClock(end)} ${meridiem(end)}`;
}

// A window from two instants, in the day's zone ("expected 10–11 AM").
function formatInstantWindow(startIso, endIso, timezone) {
  const zone = timezone || DEFAULT_TIMEZONE;
  const a = DateTime.fromISO(String(startIso)).setZone(zone);
  const b = DateTime.fromISO(String(endIso)).setZone(zone);
  if (!a.isValid || !b.isValid) return '';
  return formatWindow(a.toFormat('HH:mm'), b.toFormat('HH:mm'));
}

// "tomorrow", "today", or "Wed, Nov 18" for an instant, in the day's zone.
function formatDayRelative(iso, timezone, now = new Date()) {
  const zone = timezone || DEFAULT_TIMEZONE;
  const at = DateTime.fromISO(String(iso)).setZone(zone);
  if (!at.isValid) return '';
  const today = DateTime.fromJSDate(now).setZone(zone).startOf('day');
  const days = Math.round(at.startOf('day').diff(today, 'days').days);
  if (days === 0) return 'today';
  if (days === 1) return 'tomorrow';
  return `on ${at.toFormat('ccc, LLL d')}`;
}

// "11:42 AM" in the day's zone
function formatTime(iso, timezone) {
  const at = DateTime.fromISO(String(iso)).setZone(timezone || DEFAULT_TIMEZONE);
  return at.isValid ? `${formatClock(at.toFormat('HH:mm'))} ${at.toFormat('a')}` : '';
}

// Whole dollars without cents ("$180"); "$180.50" when there are cents. Receipts use formatReceipt.
function formatMoney(cents) {
  const n = Number(cents) || 0;
  const dollars = n / 100;
  return Number.isInteger(dollars)
    ? `$${dollars.toLocaleString('en-US')}`
    : `$${dollars.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}
function formatReceipt(cents) {
  return `$${((Number(cents) || 0) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

// ── Places ─────────────────────────────────────────────────────
function distanceMeters(a, b) {
  const rad = (d) => (d * Math.PI) / 180;
  const dLat = rad(b.latitude - a.latitude);
  const dLng = rad(b.longitude - a.longitude);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.latitude)) * Math.cos(rad(b.latitude)) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371000 * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** "1420 Maple Street, 2B" and "1420 maple st #2b" are one home. */
function addressKey(address) {
  const words = { street: 'st', avenue: 'ave', road: 'rd', drive: 'dr', lane: 'ln', court: 'ct', place: 'pl', circle: 'cir', boulevard: 'blvd',
    parkway: 'pkwy', terrace: 'ter', trail: 'trl', highway: 'hwy', north: 'n', south: 's', east: 'e', west: 'w', northeast: 'ne', northwest: 'nw',
    southeast: 'se', southwest: 'sw', apartment: '', apt: '', unit: '', suite: '', ste: '' };
  const line = String(address.line).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().split(' ').map((w) => words[w] ?? w).filter(Boolean).join(' ');
  return `${line}|${String(address.zip || address.city || '').toLowerCase().slice(0, 40)}`.slice(0, 240);
}

/** Words passed between strangers, without a phone number or an email address in them: "Call [removed]." Null when nothing else was said. */
function withoutContact(text) {
  if (!text) return text || null;
  const said = text.replace(/\b[\w.%+-]+@[\w.-]+\.[a-z]{2,}\b/gi, '[removed]').replace(/(?:\+?1[\s.-]?)?(?:\(\d{3}\)|\b\d{3})[\s.-]?\d{3}[\s.-]?\d{4}\b/g, '[removed]').replace(/\s{2,}/g, ' ').trim();
  return /[\p{L}\p{N}]/u.test(said.replaceAll('[removed]', '')) ? said : null;
}

function inArea(day, point) {
  if (!point || !Number.isFinite(Number(point.latitude)) || !Number.isFinite(Number(point.longitude))) return false;
  const center = { latitude: Number(day.center_latitude), longitude: Number(day.center_longitude) };
  return distanceMeters(center, { latitude: Number(point.latitude), longitude: Number(point.longitude) })
    <= Number(day.radius_m) && !(day.pilot?.barriers || []).some((line) => require('./travel').crosses(line, center, point));
}

function timezoneFor(latitude, longitude) {
  try {
    // geo-tz ships its own boundary data; a failed lookup keeps the pilot's zone.
    const { find } = require('geo-tz');
    return find(Number(latitude), Number(longitude))[0] || DEFAULT_TIMEZONE;
  } catch {
    return DEFAULT_TIMEZONE;
  }
}

function webUrl(pathname) {
  const base = String(process.env.APP_URL || process.env.WEB_APP_URL || 'https://pantopus.com').replace(/\/+$/, '');
  return `${base}${pathname}`;
}

/** Pure: whether a bank account paid the visit, also where its bank took it back later. One taken back before the visit was paid never did (./debits.js, decide). */
const bankPaid = (debit) => ['settled', 'returned'].includes(debit?.state) && !/^taken_back_/.test(debit.reason || '');
/** Where money of this visit goes back to: what paid it. `bank_debit` is set by whoever read the visit (./debits.js, mark). */
const backTo = (b) => (!bankPaid(b.bank_debit) ? 'card' : extraHolds(b).length ? 'card and bank account' : 'bank account');

module.exports = { takenOff, backTo, bankPaid,
  asking,
  DEFAULT_TIMEZONE,
  SERVICES,
  SERVICE_KEYS,
  COMMITTED,
  priceStands,
  ASKING,
  ENDED,
  NOT_OPENED,
  LIVE,
  LEAVABLE,
  ON_ROUTE,
  cardRefused,
  changingCard,
  notHeld, holdLost, decideEnd, waitsForLost,
  offRoute,
  stillServed,
  sure,
  WORK_DONE,
  doneFree,
  workDone,
  lateReport,
  caseOverdue,
  OVERDUE,
  skipped,
  stopped,
  LIVE_DAY_STATUSES,
  CAPACITY,
  RADIUS_M,
  HORIZON_DAYS,
  HOLD_WITHIN_HOURS,
  DECIDE_HELD_HOURS,
  holdRule,
  byHeldCards, betweenCards, swapTime, unknownCard, waitsForBank, bankUntil,
  holdHours,
  holdsCards,
  holdWords,
  DECIDE_BEFORE_HOURS,
  CHARGE_DELAY_HOURS,
  LATE_REPORT_HOURS,
  MOVED_SPARE_HOURS,
  CrewDayError,
  newShareCode,
  SHARE_CODE_PATTERN,
  titleFor,
  hhmm,
  localInstant,
  windowStartsAt,
  windowEndsAt,
  hoursUntil,
  formatDeadline,
  taxInside,
  EXTRA_ANSWER_MINUTES,
  extraExpiresAt,
  extraOpen,
  extraHolds,
  withoutAmounts,
  basePart,
  dueCents, givenBackBefore,
  inLine,
  whose,
  todayIn,
  formatDay,
  formatMonth,
  formatWindow,
  formatInstantWindow,
  formatDayRelative,
  formatTime,
  formatMoney,
  formatReceipt,
  distanceMeters,
  addressKey,
  withoutContact,
  inArea,
  timezoneFor,
  webUrl,
};
