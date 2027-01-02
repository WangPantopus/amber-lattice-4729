'use strict';

/**
 * A number for each tap that takes money (docs/product/crew-day/README.md; the owner of payments, December 30). An answer can get lost on its way to a home. Then
 * nobody may guess: not from silence, not from a clock, not from another tap. Only what became of this very tap ends "not known".
 *
 *  - **The app** makes the number, keeps it, and sends it as `try_id`. The same request again carries the same number and has the same effect: none a second time.
 *  - **One line in the visit's history** stands for the number. Its own id is worked out from both, so the database lets one be first: the tap, or somebody who asks
 *    what became of it (`settle`). A number that never arrived is closed by that question, and a request that still comes under it is refused.
 *  - **The visit notes the tap that is running** (`proposal.try`), one at a time. Each write of that request goes through only while the note stands (`fenced`), a claim to
 *    ask a card above all. Settling takes the note away in one write, and never while a card is being asked. So a server that hung can't ask anything afterwards.
 *  - Before a tap counts as over without money, its bank has said that nothing of it stands (./money.js, allKnown).
 *  - A request without a number goes on as before.
 *  - **Without a visit** (a home reserves on its street): the number belongs to the request, the home and the person (`placeOf`, `runAt`, `settleAt`). No card is asked there. The line
 *    first says what is meant to be written (`claim`), and that it is done only once all of it stands (`keep`). Whoever settles it compares the two.
 */

const crypto = require('crypto');
const { AsyncLocalStorage } = require('node:async_hooks');

const logger = require('../../utils/logger');
const supabaseAdmin = require('../../config/supabaseAdmin');
const again = require('./again');
const rules = require('./rules');
const store = require('./store');

const { CrewDayError } = rules;
const money = () => require('./money');
const nowIso = () => new Date().toISOString();

const KIND = 'card_try';
/** The taps that take a number, each the last part of its address. The home's page lists them. */
const WAYS = ['pay', 'looks-good', 'problem-answer', 'extra-answer', 'card', 'card-check', 'new-date', 'ask-answer', 'instead'];
// A yes to a date, picked from the crew's or named by the crew. It can hold the card at once. A no, asking for a date and taking that back take no number.
const DATES = ['new-date', 'ask-answer'];
const hoursOf = (b) => [b.service_date, b.window_start, b.window_end].join(' ');
/** Those whose screen sends neither the sum nor the card: the number is bound to both as they are when it arrives. */
const UNSAID = ['looks-good', 'card-check'];
/** What the page lists. Nothing while servers from before this may still run beside this one: they would do such a tap without writing its number down (./switches.js). */
const offered = () => (require('./switches').on('tap_numbers') ? WAYS : undefined);
// A tap that began just now is left alone: it is about to answer by itself, and until then nobody knows its end. Settling it at once would be as safe, only less kind. No clock ever
// says that a tap is over. `own`: asked about by its own number; `other`: when another device taps.
const LEFT_ALONE_MS = { own: 5 * 1000, other: 30 * 1000 };
const justBegan = (line, ms) => Date.now() - Date.parse(line.at) < ms;
const TURNS = 5;

// ── One request ────────────────────────────────────────────────

const running = new AsyncLocalStorage();
/**
 * For whoever writes a visit (./money.js, ./bookings.js): { fields, still, wrote }. Outside a tap with a number nothing changes. `still`: only while the visit notes this tap.
 * Once it has the claim to ask a card, nobody can take the note away, and its own writes are free.
 */
function fenced(bookingId, fields) {
  const now = running.getStore();
  if (!now || now.over || String(now.booking_id) !== String(bookingId)) return { fields, still: (q) => q, wrote: () => {} };
  const kept = fields.proposal === undefined ? fields : { ...fields, proposal: { ...fields.proposal, try: now.note } };
  const claims = (value) => ['hold_claimed_at', 'charge_claimed_at'].some((key) => fields[key] !== undefined && Boolean(fields[key]) === value);
  // Where its screen named neither the sum nor the card: only while both are what they were when it arrived.
  const bound = (q) => (now.terms ? (now.terms.payment_method_id ? q.eq('payment_method_id', now.terms.payment_method_id) : q.is('payment_method_id', null)).eq('price_cents', now.terms.price_cents) : q);
  return { fields: kept, still: (q) => (now.asking ? q : bound(q.eq('proposal->try->>id', now.note.id))),
    wrote: (row) => { if (!row) now.missed = true; else if (claims(true)) { now.asking = true; now.asked = true; } else if (claims(false)) now.asking = false; } };
}

// ── The line ───────────────────────────────────────────────────

function idOf(raw) {
  const id = String(raw).toLowerCase();
  if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id)) throw new CrewDayError(422, 'VALIDATION', 'This request has no valid number.', { field: 'try_id' });
  return id;
}
function lineOf(bookingId, id) {
  const h = crypto.createHash('sha256').update(`pantopus:${KIND}:v1:${bookingId}:${id}`).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}
const sorted = (value) => (Array.isArray(value) ? value.map(sorted) : value && typeof value === 'object' ? Object.fromEntries(Object.keys(value).sort().map((key) => [key, sorted(value[key])])) : value);
const digest = (way, body) => crypto.createHash('sha256').update(JSON.stringify([way, sorted(body)])).digest('base64url');

async function read(bookingId, id) {
  const { data, error } = await supabaseAdmin.from('CrewDayEvent').select('id, data').eq('id', lineOf(bookingId, id)).maybeSingle();
  if (error) throw store.unavailable('try_read', error);
  return data?.data || null;
}
/** True for the one that is first. */
async function insert(booking, who, data) {
  const { error } = await supabaseAdmin.from('CrewDayEvent').insert({ id: lineOf(booking.id, data.try_id), crew_day_id: booking.crew_day_id, booking_id: booking.no_visit ? null : booking.id, actor_user_id: who.userId || null, actor_role: 'household', kind: KIND, data, visible_to: 'operator' });
  if (error && error.code !== '23505') throw store.unavailable('try_write', error);
  return !error;
}
/** From one state to the next, once: the line as it is then, or null when it was in another. */
async function turn(bookingId, line, state, more = {}) {
  let query = supabaseAdmin.from('CrewDayEvent').update({ data: { ...line, ...more, state } }).eq('id', lineOf(bookingId, line.try_id)).eq('data->>state', line.state);
  // tell() records a real turn without changing the state from asked.
  if (more.error?.code === 'CARD_STATUS_ONLY') query = query.is('data->>turn', null);
  const { data, error } = await query.select('data').maybeSingle();
  if (error) throw store.unavailable('try_turn', error);
  return data?.data || null;
}

/**
 * What the tap that is running has done so far, for its line: `more(line)` answers the fields. Written before the bank is asked, so whoever settles it later knows which bills are its own. When
 * the tap was closed meanwhile, or this can't be written, nothing goes on. Without a number nothing is written.
 */
async function tell(bookingId, more) {
  const now = running.getStore();
  if (!now || now.over || String(now.booking_id) !== String(bookingId)) return;
  const next = await turn(bookingId, now.line, 'asked', more(now.line));
  if (!next) throw new CrewDayError(409, 'TRY_CLOSED', 'This tap was closed meanwhile, so nothing was asked for it.');
  now.line = next;
}

// ── What became of it ──────────────────────────────────────────

const TEXT = {
  asked: 'We don\'t know yet how this ended. We\'re asking your bank, and nothing is asked twice.', void: 'This never reached us, so nothing was asked of your card.',
  declined: 'Your card didn\'t go through. This page shows where your visit stands.', refused: 'This didn\'t go through, and nothing of it stands at your bank. This page shows where your visit stands.',
  // A second press opens a new page of the bank and closes the one before, which then only says that it failed.
  needs_bank: 'Your bank wants you to approve this first, and nothing of it was taken. If your bank\'s page closed, open it again here.',
};
const ENDED = ['paid', 'held', 'done', 'declined', 'refused', 'needs_bank', 'void'];
const CARD_STATUS = { status: 409, code: 'CARD_STATUS_ONLY', message: "We can't confirm this card change. Check the visit before doing anything else." };
const statusOnly = line => line.error?.code === 'CARD_STATUS_ONLY';
// Before paymentYes.take records a turn, a lost reply may have been a
// duplicate setup. Older lines kept the consent but no setup indicator.
const cardSetup = line => line.way === 'card' && (line.checking_setup ?? Boolean(line.yes));
const unturnedSetup = line => line.state === 'asked' && cardSetup(line) && line.turn == null;
// An older worker could mark a duplicate paid or refused from a later
// visit. Neither the terminal label nor stored error text ties it to
// this setup. Project status on reread only, without rewriting history.
// What the card form itself was refused for (./cards.js, chosen), by the
// request's own answer and before any yes was on record. That stays true
// whatever the visit shows by now, so its own words are said again.
const FORM_REFUSED = ['PAYMENT_METHOD_INVALID', 'WALLET_NOT_HERE', 'WALLET_FORM_OLD', 'CARD_UNREAD'];
const formRefused = line => line.state === 'refused' && line.turn == null && FORM_REFUSED.includes(line.error?.code);
const ambiguousCard = line => cardSetup(line) && !formRefused(line) && ENDED.includes(line.state) && line.state !== 'void' &&
  !(Number.isSafeInteger(line.turn) && line.turn > 0);
const forRead = line => ambiguousCard(line) ? { ...line, error: CARD_STATUS } : line;
/** The visit as it is, and the tap by that very read. */
const status = (line, booking) => ({ booking, try: view(line, booking) });
const currentVisit = async (id, who) => (await require('./bookings').householdBooking(id, who, { readOnly: true })).booking;

/** Whether a tap began after the bank had answered for all that was tried (`known_at`): what stands from before isn't its doing, and it ends without it. */
const began = (b, line) => again.answered(b) && Boolean(line?.at) && Date.parse(line.at) > Date.parse(b.proposal.case.known_at);
// A yes that waits for nothing but money on its way back asks nobody (./again.js, backFirst): what may be pressed meanwhile the visit itself says, and a charge turns back while it is (./money.js, mustLetGo).
/** Whether something of this visit is still being asked, or will be by itself, besides the tap `line`. */
const pending = (b, line = null, now = Date.now(), id = line?.try_id) => Boolean(money().claimLive(b.hold_claimed_at) || money().claimLive(b.charge_claimed_at) || b.proposal?.letting_go || b.proposal?.late_holds || b.proposal?.claim || b.extra?.claim
  || (b.proposal?.try && b.proposal.try.id !== id) || (!again.backFirst(b) && (again.silent(b) || (again.unanswered(b) && !began(b, line))))
  // Nothing was taken so far, but its hold stands, and it is taken once the report is closed: that tap isn't over.
  || (again.answered(b) && b.proposal.case.known_open === true && !began(b, line))
  || (b.status === 'done' && b.problem_status !== 'open' && (b.household_confirmed_at || (b.charge_due_at && Date.parse(b.charge_due_at) <= now))));

/**
 * Whether the hold or the payment the visit has now is this tap's doing: the bill that stood on it when the tap arrived, unless it gave another card, or one that it asked a bank for itself. Else
 * only what somebody finished with this tap's own yes, the clock above all: no card has taken its turn and no hold was begun since (`hold_attempts`, `turn`), or its card was only saved and is held by now. `later`: another yes to a card has had its
 * turn since, so that hold may be that one's, also with the same card (withLater).
 */
function own(b, { before, way, bills = [], turn: since = before.hold_attempts, card = null, later = false }) {
  return (b.invoice_id && (bills.includes(b.invoice_id) || (way !== 'card' && b.invoice_id === before.invoice_id))) || (b.hold_attempts || 0) === since || Boolean(card && !bills.length && !later && b.payment_method_id === card);
}
/**
 * The line as `seen` needs it, with the yeses that had their turn after this one's: asked only where nothing else tells. `later`: there is one. `redated`: one of them was to a date, or for a
 * date to another day of the crew. The next one to a day found the visit where this one had, `stayed`: this tap hadn't moved it.
 */
async function withLater(bookingId, line) {
  if (!line.turn || !(line.way === 'instead' || DATES.includes(line.way) || (line.card && !line.bills?.length))) return line;
  const after = await require('./paymentYes').turnsAfter(bookingId, line.turn);
  const next = after.filter((one) => one.way === 'instead').sort((a, b) => a.turn - b.turn)[0];
  return { ...line, later: after.length > 0, redated: after.some((one) => ['new_date', 'instead'].includes(one.way) || (one.way === 'date' && one.to)), stayed: line.way === 'instead' && next?.crew_day_id === line.before.crew_day_id };
}
/** What the visit itself says, with this tap's own money: paid, held since, or moved by it. Null when it says none of these, also where another card has paid or is held. */
function seen(b, line) {
  const { before, extra_id: extraId, way, bills = [] } = line;
  // It moved, to another day of the crew or to another date: with a hold that is this tap's, or its card comes later or stays as it was. While that card is being asked, nobody knows.
  if (way === 'instead' || DATES.includes(way)) {
    const moved = way === 'instead' ? String(b.crew_day_id) !== String(before.crew_day_id) : way === 'new-date' ? before.status === 'new_dates' && rules.ON_ROUTE.includes(b.status) : hoursOf(b) !== hoursOf(before);
    // Moved by this very tap: it has had its turn, and no other yes to a date since. Another time on the same day takes none (./late.js).
    if (!moved || line.stayed || (DATES.includes(way) && (line.redated || (!line.turn && b.service_date !== before.service_date)))) return null;
    // Its own bill, or where it had asked none yet, what the clock held on the same card with this tap's yes.
    if (b.hold_state === 'placed' && (own(b, line) || (!bills.length && !line.later && b.payment_method_id === line.payment_method_id))) return 'held';
    return pending(b, line) ? null : 'done';
  }
  // A yes to a lower price that is on record, while what was paid for extra work goes back first: no card is asked for it yet, so the tap itself is over.
  if (way === 'problem-answer' && again.backFirst(b) && Date.parse(again.payOf(b).approved?.at) >= Date.parse(line.at)) return 'done';
  // The same where no card was ever refused, so the work still reads as done: its yes is on the case, money goes back first or more was paid than it costs now, and no charge began since.
  const offer = b.proposal?.case?.offer;
  const due = again.dueNow(b);
  if (way === 'problem-answer' && b.status === 'done' && b.problem_status !== 'open' && offer?.status === 'accepted' && Date.parse(offer.answered_at) >= Date.parse(line.at) && (due.state === 'back' || due.over_cents > 0)
    && !b.charge_claimed_at && (b.charge_attempts || 0) === before.charge_attempts) return 'done';
  const [paid, held] = [['paid', 'refunded'].includes(b.status), b.hold_state === 'placed'];
  // The bank may tell us before the app does: then all that its word was for was there when it arrived. Whether it was this card, ./paymentYes.js (mustBeSame) has asked before.
  if (way === 'card-check' && b.invoice_id === before.invoice_id && (['paid', 'refunded'].includes(before.status) || (before.hold_state === 'placed' && held))) return 'done';
  if (paid) return ['paid', 'refunded'].includes(before.status) || !own(b, line) ? null : 'paid';
  const newHold = held && (b.invoice_id !== before.invoice_id || before.hold_state !== 'placed');
  if (['card', 'card-check'].includes(way) && newHold && rules.ON_ROUTE.includes(b.status)) return own(b, line) ? 'held' : null;
  if (way !== 'extra-answer' || !extraId || b.extra?.id !== extraId || b.extra.status !== 'approved') return null;
  const hold = rules.extraHolds(b).find((one) => one.id === extraId);
  return !hold || bills.includes(hold.invoice_id) ? 'held' : null;
}
/** Paid, with no report open: there is nothing to tap any more. */
const allPaid = (b) => ['paid', 'refunded'].includes(b.status) && b.problem_status !== 'open';
/** Whether the home may go on after this tap, by the visit as it is. */
const mayGoOn = (line, booking) => !pending(booking, line) && !allPaid(booking);
/**
 * For the app: { id, outcome, known, again, text }. `again`, for every tap that has ended, however it did: nothing of this visit is being asked any more, so its page, read anew in the
 * same answer, may offer payments again. Until then the app keeps its note of the tap, and no button.
 * `bank_answered`: true, and there only then: this tap hasn't ended, but its bank has said that nothing was taken for it. What it held, or its yes, stands until the report is closed, so the home may
 * accept another price meanwhile, also on the phone that tapped. Not for a number that no line knows (`unseen`): its tap may still be on its way.
 */
function view(line, booking) {
  if (unturnedSetup(line)) {
    return { id: line.try_id, outcome: 'asked', known: false, again: false, text: CARD_STATUS.message };
  }
  // The duplicate request ended. Its earlier wallet attempt remains
  // unproven, even if a later visit read shows a hold or payment. So
  // only the words stay neutral. The home goes on as after every other
  // ended tap: this one never had its turn, so it asked no card, and
  // no new hold is asked before the bank knows of every earlier one.
  if (statusOnly(line)) {
    return { id: line.try_id, outcome: 'refused', known: true, again: mayGoOn(line, booking), text: line.error.message };
  }
  const outcome = ENDED.includes(line.state) ? line.state : 'asked';
  return { id: line.try_id, outcome, known: outcome !== 'asked', again: outcome !== 'asked' && mayGoOn(line, booking), text: (formRefused(line) ? line.error.message : TEXT[outcome]) || null,
    ...(outcome === 'asked' && !line.unseen && again.answered(booking) && !began(booking, line) ? { bank_answered: true } : {}) };
}
// For a tap that has ended without anything of its own, while the visit has been taken care of since: by another yes that had its turn after this one. "Nothing of it stands" beside a hold on the
// very same card would read as if there were none, and there is nothing left to approve once another card holds.
const OVERTAKEN = {
  card: 'Another card request for this visit came after this one. This page shows where your visit stands.', date: 'Another answer about the date came after this one. This page shows where your visit stands.',
  approved: 'Your bank has approved this since. This page shows where your visit stands.',
};
/** The same, with those words where they are true. Never only because a hold is there: the clock may have held the visit's earlier card meanwhile. */
async function inWords(line, booking) {
  const shown = view(line, booking);
  if (statusOnly(line)) return shown;
  const { before, way } = line;
  if (!['refused', 'needs_bank'].includes(shown.outcome) || !before) return shown;
  const moved = DATES.includes(way) && hoursOf(booking) !== hoursOf(before);
  const newer = (booking.status === 'paid' && before.status !== 'paid') || (booking.hold_state === 'placed' && (before.hold_state !== 'placed' || booking.invoice_id !== before.invoice_id));
  if (!moved && !newer) return shown;
  // Words only: without an answer the usual ones stay.
  const after = await require('./paymentYes').turnsAfter(booking.id, line.turn ?? before.hold_attempts).catch(() => null);
  if (!after) return shown;
  // Two devices with the same page and card have one and the same yes. Where a server stopped right after this tap's yes had its turn, before its line knew, its card isn't on the visit; where the
  // other device used that yes, it is.
  const another = (one) => one.way === 'card' && !(line.turn === undefined && one.shown === line.yes?.shown && one.card !== booking.payment_method_id);
  const by = moved && after.some((one) => one.way !== 'card') ? 'date' : newer && after.some(another) ? 'card' : newer && after.some((one) => one.way !== 'card') ? 'date' : newer && !after.length && shown.outcome === 'needs_bank' ? 'approved' : null;
  return by ? { ...shown, text: OVERTAKEN[by] } : shown;
}
/**
 * It ended without money. `asked`: its card was asked and refused, as far as the visit says; else none was refused for it. `now`: the tap itself has just answered. Later only a
 * refusal that the visit didn't have before is one: a card that was asked and whose answer got lost wasn't refused by anybody.
 */
function without(b, { before, way }, now = false, asked = true) {
  if (way === 'card-check' && (again.bankAsks(b) || (b.hold_state === 'failed' && b.hold_failure === 'authentication_required'))) return 'needs_bank';
  const charge = b.status === 'payment_failed' && (now ? b.charge_attempts > before.charge_attempts : before.status !== 'payment_failed');
  // A hold that is gone, or that ended for another card the home has yet to confirm, was refused by nobody.
  const hold = b.hold_state === 'failed' && ![again.LOST, again.CONFIRM].includes(b.hold_failure) && (now ? asked && b.hold_attempts > before.hold_attempts : before.hold_state !== 'failed');
  if (!charge && !hold) return again.bankAsks(b) && b.charge_attempts > before.charge_attempts ? 'needs_bank' : 'refused';
  return again.bankAsks(b) || b.hold_failure === 'authentication_required' ? 'needs_bank' : again.waits(b) ? 'refused' : 'declined';
}

/** Takes the note off the visit, where it is still this tap's. */
async function unnoted(bookingId, id) {
  for (let left = TURNS; left > 0; left -= 1) {
    /* eslint-disable no-await-in-loop -- the next try only when something else changed the visit */
    const now = await money().readBooking(bookingId);
    if (now?.proposal?.try?.id !== id) return now;
    const { try: _note, ...rest } = now.proposal;
    const done = await money().patch(bookingId, { proposal: Object.keys(rest).length ? rest : null }, money().asRead(now));
    if (done) return done;
    /* eslint-enable no-await-in-loop */
  }
  return money().readBooking(bookingId);
}

/**
 * How a tap that arrived has ended, or null while nobody can say. Its bank is asked under the visit's claim, and in the write that gives the claim back the note goes: from
 * then on nothing of that request can reach a card.
 */
async function ending(bookingId, given) {
  let booking = await money().readBooking(bookingId);
  // Another card was being asked after a refused one when that server went away: taken up as by the clock, which remembers what its bank hasn't spoken about, or gives the home its time again.
  if (money().leftAsking(booking)) {
    await money().takeUp(bookingId);
    booking = await money().readBooking(bookingId);
  }
  // The line after the visit: whatever that tap did to the visit, its line has known before.
  let line = await withLater(bookingId, await read(bookingId, given.try_id));
  const got = seen(booking, line);
  if (got) return got;
  if (pending(booking, line)) return null;
  const claimed = await money().claimToLetGo(bookingId);
  if (!claimed) return null;
  const mine = claimed.hold_claimed_at;
  let freed = null;
  try {
    line = await withLater(bookingId, await read(bookingId, given.try_id));
    const won = seen(claimed, line);
    if (won) return won;
    if (pending({ ...claimed, hold_claimed_at: null }, line) || !await money().allKnown(claimed, { mine })) return null;
    const { try: note, ...rest } = claimed.proposal || {};
    const fields = { hold_claimed_at: null, ...(note?.id === line.try_id ? { proposal: Object.keys(rest).length ? rest : null } : {}) };
    freed = await money().patch(bookingId, fields, (q) => q.eq('hold_claimed_at', mine).eq('updated_at', claimed.updated_at));
    return freed ? without(freed, line) : null;
  } finally {
    if (!freed) await money().unclaimQuietly(claimed);
  }
}

/** Looks what became of a number that arrived, and writes it down once it is known: the line as it is now. `patient`: one that began this long ago at most is left as it is. */
async function look(bookingId, line, patient = 0) {
  if (ENDED.includes(line.state)) return line;
  // Written down, and the visit doesn't note it yet: closed here, that request never gets to it.
  if (line.state === 'new') return await turn(bookingId, line, 'void') || look(bookingId, await read(bookingId, line.try_id), patient);
  if (justBegan(line, patient)) return line;
  // An unrelated hold or payment cannot settle this form. Keep the
  // unanswered number fenced if its neutral result cannot be recorded.
  if (unturnedSetup(line)) {
    try {
      // If a real turn won, leave this read pending. The next read will
      // follow that turn instead of guessing at its result here.
      return await turn(bookingId, line, 'refused', { ended_at: nowIso(), error: CARD_STATUS }) || line;
    } catch {
      return line;
    }
  }
  const end = await ending(bookingId, line).catch((err) => { logger.warn('crewDay.try_unsettled', { bookingId, error: err.message }); return null; });
  if (!end) return line;
  return await turn(bookingId, await read(bookingId, line.try_id), end, { ended_at: nowIso() }) || await read(bookingId, line.try_id);
}

/**
 * Finished work whose visit still notes a tap that nobody asks about any more: its server stopped, or couldn't write the end, and the app that had the number is gone. While the note stands
 * nothing is offered to pay with (./money.js, openPayment), so the clock finds its end, in the same way as the next tap would (noted). True once the note is off.
 */
async function settleLeft(booking) {
  const note = booking.proposal?.try;
  const line = await read(booking.id, note.id);
  if (line && !ENDED.includes(line.state) && !ENDED.includes((await look(booking.id, line, LEFT_ALONE_MS.other)).state)) return false;
  return (await unnoted(booking.id, note.id))?.proposal?.try?.id !== note.id;
}

/** POST /visits/:id/tries/:try_id/settle: { booking, try }. */
async function settle(bookingId, who, raw) {
  const id = idOf(raw);
  const { booking } = await require('./bookings').householdBooking(bookingId, who);
  let line = await read(booking.id, id);
  if (!line) {
    // Something of this visit is being asked, perhaps by a server from before this, which writes no line: that ends first.
    if (pending(booking, { try_id: id })) return { booking, try: view({ try_id: id, state: 'asked', unseen: true }, booking) };
    const never = { try_id: id, state: 'void', at: nowIso() };
    line = await insert(booking, who, never) ? never : await read(booking.id, id);
  }
  line = forRead(await look(booking.id, line, LEFT_ALONE_MS.own));
  if (unturnedSetup(line)) return { booking: await currentVisit(booking.id, who), try: view(line, booking) };
  const now = ENDED.includes(line.state) ? await unnoted(booking.id, id) : await money().readBooking(booking.id);
  if (statusOnly(line)) return status(line, await currentVisit(booking.id, who));
  return { booking: now, try: await inWords(line, now) };
}

// ── The tap ────────────────────────────────────────────────────

const refuse = (code, message, line, booking) => Object.assign(new CrewDayError(409, code, message), { try: view(line, booking) });
const notNow = (b) => (again.silent(b) || again.unanswered(b) ? `${again.SILENT} Nothing was asked for this one.` : 'Something else of this visit is still under way, so nothing was asked for this one.');
/** An answer that asks no card: "Decline", "Help", and "It's right now" after a payment whose bank is silent. It doesn't wait for that payment, and the visit's note stays the payment's. */
const asksNoCard = (way, booking, said) => (way === 'problem-answer' && require('./cases').asksNoCard(booking, said)) || (way === 'extra-answer' && said.approve === false);

/** The same number once more: what the first one did, and nothing else. */
async function repeated(booking, stored, asked, who) {
  const line = forRead(stored);
  if (line.state === 'void') throw refuse('TRY_CLOSED', 'This tap was closed before it reached us. Nothing was asked of your card. Look at the terms and tap again.', line, booking);
  const other = UNSAID.includes(line.way) && (line.price_cents !== booking.price_cents || line.payment_method_id !== booking.payment_method_id);
  if (line.asked !== asked || other) throw refuse('TRY_CHANGED', statusOnly(line) || unturnedSetup(line) ? CARD_STATUS.message : 'This isn\'t the request it was before, so nothing was asked. Look at the terms and tap again.', line, booking);
  if (unturnedSetup(line)) throw Object.assign(refuse('TRY_ASKED', CARD_STATUS.message, line, booking), { now: await currentVisit(booking.id, who) });
  if (!ENDED.includes(line.state)) throw refuse('TRY_ASKED', 'This is still under way. Nothing is asked twice.', line, booking);
  if (line.error) {
    const { booking: now, try: became } = statusOnly(line) ? status(line, await currentVisit(booking.id, who)) : { try: await inWords(line, booking) };
    throw Object.assign(new CrewDayError(line.error.status, line.error.code, line.error.message), { try: became, ...(now ? { now } : {}) });
  }
  return { booking, try: await inWords(line, booking) };
}
/** The visit notes this tap, or somebody else's that is still under way refuses it. */
async function noted(bookingId, note) {
  for (let left = TURNS; left > 0; left -= 1) {
    /* eslint-disable no-await-in-loop -- one after the other */
    const now = await money().readBooking(bookingId);
    const other = now.proposal?.try;
    // An earlier tap whose bank has said that nothing was taken, and whose visit has a report open since: an answer to that report takes its place.
    const passed = other && again.answered(now) && Date.parse(other.at) < Date.parse(now.proposal.case.known_at);
    if (other && other.id !== note.id && !passed) {
      const theirs = await read(bookingId, other.id);
      if (theirs && !ENDED.includes(theirs.state) && !ENDED.includes((await look(bookingId, theirs, LEFT_ALONE_MS.other)).state)) return null;
      if (await unnoted(bookingId, other.id)) continue; // eslint-disable-line no-continue
    }
    const done = await money().patch(bookingId, { proposal: { ...(now.proposal || {}), try: note } }, money().asRead(now));
    if (done) return done;
    /* eslint-enable no-await-in-loop */
  }
  return null;
}
/** What the visit says right after the tap itself has answered. */
function answered(b, line, result, ctx) {
  if (result?.approve) return 'needs_bank';
  const got = seen(b, line);
  if (got) return got;
  if (pending(b, line)) return null;
  // `hold_attempts` also goes up when a card only takes its turn (./paymentYes.js): without a claim to ask it, nobody refused it.
  const failed = without(b, line, true, ctx.asked);
  // It answered without an error, but the visit had changed and took nothing of it. The bank's word is about one payment: without that one it has done nothing.
  return failed === 'refused' && line.way !== 'card-check' && b.status !== 'payment_failed' && (ctx.asked || !ctx.missed || !ctx.terms) ? 'done' : failed;
}

/**
 * One tap. `act(body)` does it as it always did and answers { booking, approve } or the visit. Answers the same with `try`; an error carries `try` too.
 */
async function run(way, { bookingId, who, body }, act) {
  if (body.try_id === undefined || body.try_id === null) return act(body);
  const id = idOf(body.try_id);
  const { try_id: _id, ...said } = body;
  const { booking } = await require('./bookings').householdBooking(bookingId, who);
  const asked = digest(way, said);
  const line = { try_id: id, state: 'new', way, asked, at: nowIso(), price_cents: booking.price_cents, quote_no: booking.quote_no, payment_method_id: booking.payment_method_id, extra_id: way === 'extra-answer' ? booking.extra?.id || null : null, ...(said.yes?.shown ? { yes: { shown: String(said.yes.shown) } } : {}),
    before: { crew_day_id: booking.crew_day_id, service_date: booking.service_date, window_start: booking.window_start, window_end: booking.window_end, status: booking.status, hold_state: booking.hold_state, invoice_id: booking.invoice_id, hold_attempts: booking.hold_attempts || 0, charge_attempts: booking.charge_attempts || 0 } };
  if (!await insert(booking, who, line)) return repeated(booking, await read(booking.id, id), asked, who);
  if (asksNoCard(way, booking, said)) {
    const begun = await turn(booking.id, line, 'asked') || await read(booking.id, id);
    if (begun.state !== 'asked') return repeated(booking, begun, asked, who);
    const over = (end, more = {}) => turn(booking.id, begun, end, { ended_at: nowIso(), ...more }).catch(() => null);
    try {
      const result = await act(said);
      const now = result?.booking || result;
      return { ...(result?.booking ? result : { booking: now }), try: view(await over('done') || { ...begun, state: 'done' }, now) };
    } catch (err) {
      if (err instanceof CrewDayError && err.status < 500) err.try = view(await over('refused', { error: { status: err.status, code: err.code, message: err.message } }) || begun, booking);
      throw err;
    }
  }
  // A yes to an offer says to which: until it has an end nobody is offered the no to that one (./cases.js, yesUnderWay).
  const note = { id, at: line.at, ...(way === 'problem-answer' && said.answer === 'accept' && said.offer_id ? { offer_id: String(said.offer_id) } : {}) };
  if (!await noted(booking.id, note)) {
    const ended = await turn(booking.id, line, 'refused', { ended_at: nowIso() }) || await read(booking.id, id);
    const now = await money().readBooking(booking.id);
    // The same words as without a number (./cases.js, acceptLower).
    if (way === 'problem-answer' && again.silent(now)) throw refuse('BANK_SILENT', require('./cases').answersReturn(now) ? again.RIGHT_WAITS : again.OFFER_WAITS, ended, now);
    throw refuse('TRY_ASKED', notNow(now), ended, now);
  }
  const open = await turn(booking.id, line, 'asked', way === 'card' ? { checking_setup: Boolean(said.setup_intent_id && said.yes) } : {});
  if (!open) {
    const now = await unnoted(booking.id, id);
    return repeated(now, await read(booking.id, id), asked, who);
  }

  const ctx = { booking_id: booking.id, note, line: open, asking: false, asked: false, missed: false, over: false, terms: UNSAID.includes(way) ? { price_cents: line.price_cents, payment_method_id: line.payment_method_id } : null };
  let [result, failure] = [null, null];
  try {
    result = await running.run(ctx, () => act(said));
  } catch (err) {
    failure = err;
  }
  ctx.over = true;
  try {
    const now = await money().readBooking(booking.id);
    let end = null;
    if (!failure) end = answered(now, await withLater(booking.id, ctx.line), result, ctx);
    else if (failure.code === 'CARD_STATUS_ONLY') end = 'refused';
    // Refused by its bank, or by us before any card was asked.
    else if (failure.status === 402) end = 'declined';
    else if (failure instanceof CrewDayError && failure.status < 500 && !ctx.asked) end = pending(now, ctx.line) ? null : 'refused';
    let last = ctx.line;
    if (end) last = await turn(booking.id, ctx.line, end, { ended_at: nowIso(), ...(failure ? { error: { status: failure.status, code: failure.code, message: failure.message } } : {}) }) || await read(booking.id, id);
    else if (failure) last = await look(booking.id, ctx.line);
    const after = ENDED.includes(last.state) ? await unnoted(booking.id, id) : now;
    if (failure) Object.assign(failure, { try: await inWords(last, after) }, failure.code === 'CARD_STATUS_ONLY' ? { now: after }
      // The visit that goes with a refusal was read while this tap was noted on it. That note is off by now, so its page says where it really stands.
      : failure.now?.id === after.id && ENDED.includes(last.state) ? { now: { ...after, ...(failure.now.first_told ? { first_told: true } : {}) } } : {});
    else result = { ...(result?.booking ? result : { booking: result }), booking: after, try: await inWords(last, after) };
  } catch (err) {
    // What it did stands. Only its end isn't written down, and whoever asks finds it.
    logger.warn('crewDay.try_end_unwritten', { bookingId: booking.id, error: err.message });
    const unknown = { id, outcome: 'asked', known: false, again: false, text: TEXT.asked };
    if (failure) failure.try = unturnedSetup(ctx.line) ? view(ctx.line, booking) : unknown;
    else result = { ...(result?.booking ? result : { booking: result }), try: unknown };
  }
  if (failure) throw failure;
  return result;
}

// ── A number without a visit ───────────────────────────────────

const TEXT_AT = {
  asked: 'We don\'t know yet how this ended. Nothing is done twice.', void: 'This never reached us, so nothing was changed.', refused: 'This didn\'t go through. This page shows how it stands.',
};
/** Where such a number belongs: a street's request, one home of it, and the person who tapped. */
const placeOf = (requestId, homeId, userId) => ({ id: `${requestId}:${homeId}:${userId}`, crew_day_id: requestId, no_visit: true });
/** Nothing is ever asked at a bank here, so whatever has ended may be tapped again, with a new number. */
function viewAt(line) {
  const known = ENDED.includes(line.state);
  return { id: line.try_id, outcome: known ? line.state : 'asked', known, again: known, text: TEXT_AT[known ? line.state : 'asked'] || null };
}
const refuseAt = (code, message, line) => Object.assign(new CrewDayError(409, code, message), { try: viewAt(line) });
const closedAt = (line) => refuseAt('TRY_CLOSED', 'This was closed before it reached us, so nothing was changed. Look at it once more and tap again.', line);

/** What was meant is only of use until it is known how it ended. */
const over = () => ({ ended_at: nowIso(), meant: undefined });
/** The line with its end, if it can be known by now. `became`: see settleAt. */
async function endOf(place, given, became) {
  let line = given;
  for (let left = TURNS; left > 0 && !ENDED.includes(line.state) && !justBegan(line, LEFT_ALONE_MS.own); left -= 1) {
    // Whoever wrote a word in this line meanwhile was first: then it is looked at anew.
    line = await turn(place.id, line, await became(line), over()) || await read(place.id, line.try_id); // eslint-disable-line no-await-in-loop -- one after the other
  }
  return line;
}
/**
 * One tap with a number and without a visit. `act(body, tap)` does it. Before its first write it says exactly what it is going to write (`tap.claim(meant)`), and once all of that stands,
 * that it is done (`tap.keep()`). Both throw once the number was closed meanwhile, and then `act` leaves nothing behind. Answers { result, try }; `result` is null for the same number once
 * more, which does nothing: the caller reads its page. An error carries `try`. Without a number: { result }, as before. `became`: as for settleAt.
 */
async function runAt(way, { place, who, body }, act, became) {
  const { try_id: raw, ...said } = body;
  if (raw === undefined || raw === null) return { result: await act(said) };
  const id = idOf(raw);
  const line = { try_id: id, state: 'asked', way, asked: digest(way, said), at: nowIso() };
  if (!await insert(place, who, line)) {
    const known = await read(place.id, id);
    if (known.state === 'void') throw closedAt(known);
    // Its server may have stopped: then this says what became of it, and never that it went through because somebody had begun.
    const first = known.asked === line.asked ? await endOf(place, known, became) : known;
    if (first.asked !== line.asked) throw refuseAt('TRY_CHANGED', 'This isn\'t the request it was before, so nothing was changed. Look at it once more and tap again.', first);
    if (!ENDED.includes(first.state)) throw refuseAt('TRY_ASKED', 'This is still under way. Nothing is done twice.', first);
    if (first.error) throw Object.assign(new CrewDayError(first.error.status, first.error.code, first.error.message), { try: viewAt(first) });
    if (first.state !== 'done') throw refuseAt('TRY_REFUSED', TEXT_AT.refused, first);
    return { result: null, try: viewAt(first) };
  }
  let last = line;
  const go = async (state, more) => {
    const next = await turn(place.id, last, state, more);
    last = next || await read(place.id, id);
    if (last.state !== state) throw closedAt(last);
  };
  const tap = { numbered: true, claim: (meant) => go('claimed', { meant }), keep: async () => { if (last.state !== 'done') await go('done', over()); } };
  try {
    const result = await act(said, tap);
    await tap.keep();
    return { result, try: viewAt(last) };
  } catch (err) {
    // Refused by us: nothing of it stands. Anything else stays open until somebody asks for it.
    if (!err.try && err instanceof CrewDayError && err.status < 500) last = await turn(place.id, last, 'refused', { ...over(), error: { status: err.status, code: err.code, message: err.message } }).catch(() => null) || last;
    err.try = err.try || viewAt(last);
    throw err;
  }
}
/**
 * What became of such a number; one that never arrived is closed by asking. `became(line)`: 'done' or 'refused', by what stands of what that tap meant to write (`line.meant`), and never by
 * what somebody had begun. After 'refused' that tap can't write any more. Whoever calls this has made sure that the person may ask about that home.
 */
async function settleAt(place, who, raw, became) {
  const id = idOf(raw);
  const never = { try_id: id, state: 'void', at: nowIso() };
  const line = await read(place.id, id) || (await insert(place, who, never) ? never : await read(place.id, id));
  return viewAt(await endOf(place, line, became));
}
/** The taps whose server stopped while it wrote this reservation: [{ request_id, try_id }]. For the clock. */
async function halfDone(userId, reservationId) {
  const { data, error } = await supabaseAdmin.from('CrewDayEvent').select('crew_day_id, data').eq('kind', KIND).eq('actor_user_id', userId).eq('data->>state', 'claimed').eq('data->meant->>reservation_id', String(reservationId)).limit(20);
  if (error) throw store.unavailable('try_half', error);
  return data.map((one) => ({ request_id: one.crew_day_id, try_id: one.data.try_id }));
}

module.exports = { WAYS, offered, fenced, tell, run, settle, settleLeft, pending, placeOf, runAt, settleAt, halfDone };
