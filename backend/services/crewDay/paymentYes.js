'use strict';

/**
 * A home's yes to a hold or a charge, one rule for every way that asks a card (docs/product/crew-day/README.md; the owner of payments, December 30).
 *
 *  - **On the page** each way that is offered right now has { shown, total_cents, currency, text }. `shown` is a code for everything the yes is about: the visit, the
 *    sum and its parts, the quote, the words, the day, and the hold that stands. It is worked out from the visit each time and kept nowhere. It is no secret and
 *    opens nothing: who may tap at all is checked before.
 *  - **At the tap** the app sends it back, with the card's own id. It is worked out anew, and where anything is different by now nothing is asked.
 *  - An app that sends none reads that it can review this on the website. Only reserving still takes what older apps send (./bookings.js, reserve).
 *  - The yes is on record before the bank is asked. The same tap twice finds what the first one did.
 */

const crypto = require('crypto');

const rules = require('./rules');
const supabaseAdmin = require('../../config/supabaseAdmin');
const store = require('./store');
const cards = require('./cards');
const again = require('./again');

const { CrewDayError } = rules;
const m = rules.formatReceipt;
// Of the words a home agrees to, here and when it reserves. Another one whenever they change: a yes to older words is none to these.
const TERMS = '2026-12-30';
const CURRENCY = 'usd';

/** Its bank is being asked about an earlier hold, one or several (./money.js, marksOf). */
const asksBank = (b) => Boolean(b.proposal?.letting_go || b.proposal?.late_holds);
/** Whether its card may be asked by now: each trip has its own hours, and one that is decided by cards that hold asks them before it is sure (./rules.js). None is asked for a date that nobody at Pantopus is there for yet (./pilot.js). */
const near = (b, day) => rules.holdsCards(day) && !require('./pilot').unsure(day, b.service_date) && rules.hoursUntil(b.service_date, b.window_start, day.timezone) <= rules.holdHours(day);
const CHARGED = `It's charged after the work, ${cards.WHEN}`;
/** When a card is held that isn't yet: now, or as soon as enough homes are in (./cards.js, consentText). */
const from = (day) => (day.confirmed_at ? 'now' : 'as soon as enough homes are in, which can be now');

/** What a new date does to the card a visit has, with the sum and, where it is known, the date. The words of the owner of payments (./cards.js, MOVES). */
function moves(b, day, to) {
  const cents = b.price_cents;
  const card = cards.label(b);
  const on = to ? `${rules.formatDay(to.date)}, ${rules.formatWindow(to.window_start, to.window_end)}: ` : '';
  const start = on ? 'Pantopus' : 'For the new date Pantopus';
  const charged = `It's charged after the work, ${cards.WHEN}`;
  // Its bank is still being asked about an earlier hold: a date can be picked all the same, and nothing is held for it before that is settled.
  if (asksBank(b)) return { does: 'move', cents, own: true, text: `${on}${again.lookedInto(b) ? again.nothing(b) : 'Your bank is still being asked about the earlier hold.'} Once nothing of it is left, ${start} holds ${m(cents)} on ${card} for that date. ${charged}` };
  if (b.hold_state !== 'placed') return { does: 'move', cents, own: true, text: `${on}${start} holds ${m(cents)} on ${card} before the visit. ${charged}` };
  if (to && require('./money').covers({ ...b, service_date: to.date, window_start: to.window_start, window_end: to.window_end }, day, { spare: rules.MOVED_SPARE_HOURS }) && !rules.extraHolds(b).length) return { does: 'move', cents, own: true, text: `${on}Your hold of ${m(cents)} on ${card} stays in place. ${charged}` };
  return { does: 'move', cents, own: true, text: `${on}${start} cancels the hold on ${card} before requesting ${m(cents)} on the same card${on ? ' for that date' : ''}. Your bank may still show the old hold for a while.` };
}

/** What each way asks the card for, right now: { does, cents, text }, or null while it isn't offered. `own`: it is the visit's own card, so the yes names that one. A way is added here with its first caller. */
const WAYS = {
  /** Another card, or the same one confirmed: takes the place of a hold, holds now, pays finished work, or waits for its day. */
  card(b, day) {
    // While the bank is asked about an earlier hold no other card is.
    if (asksBank(b)) return null;
    if (b.status === 'payment_failed') {
      const cents = rules.dueCents(b);
      return b.problem_status === 'open' || again.checking(b) ? null : { does: 'pay', cents, text: `Pay ${m(cents)} with this card now.` };
    }
    if (rules.asking(b)) return { does: 'hold', cents: b.price_cents, text: `Hold ${m(b.price_cents)} on this card now. ${CHARGED}` };
    if (![...rules.ON_ROUTE, 'new_dates'].includes(b.status)) return null;
    const { price_cents: cents } = rules.basePart(b);
    if (b.hold_state === 'placed') return b.status !== 'booked' || b.started_at ? null : { does: 'swap', cents, text: `Hold ${m(cents)} on this card. The hold on ${cards.label(b)} is let go first. ${CHARGED}` };
    if (b.status === 'on_the_way' || b.started_at) return { does: 'hold', cents, text: `Hold ${m(cents)} on this card now. ${CHARGED}` };
    if (b.status === 'booked' && near(b, day)) return { does: 'hold', cents, text: `Hold ${m(cents)} on this card ${from(day)}. ${CHARGED}` };
    return { does: 'save', cents, text: `Save this card. We hold ${m(cents)} on it before the visit. ${CHARGED}` };
  },
  /** Asking for another date, and, with `to`, saying yes to the one the crew agreed to. */
  date: (b, day, to) => (b.status !== 'booked' || b.started_at || !b.payment_method_id || asksBank(b) ? null : moves(b, day, to)),
  /** Picking one of the crew's dates. */
  new_date: (b, day, to) => (b.status !== 'new_dates' || !b.payment_method_id || !to ? null : moves(b, day, to)),
};

/** Everything a yes is about, as the visit stands. Whatever is different by the time of the tap makes another code. */
const facts = (way, b, { does, cents, own = false }, to) => [way, does, own ? b.payment_method_id : null, to ? [to.date, rules.hhmm(to.window_start), rules.hhmm(to.window_end)] : null, b.id, b.household_user_id || null, cents, b.price_cents, b.tax_cents, CURRENCY,
  (b.line_items || []).map((item) => [item.kind, item.id, item.label, item.price_cents]), rules.extraHolds(b).map((h) => [h.id, h.amount_cents, Boolean(h.paid)]),
  b.quote_no, TERMS, b.service_date, rules.hhmm(b.window_start), rules.hhmm(b.window_end), b.hold_state === 'placed' ? [b.invoice_id, b.hold_expires_at] : null,
  // A card that was refused has used its yes up: trying again is another one.
  b.status === 'payment_failed' ? b.charge_attempts || 0 : b.hold_state === 'failed' ? b.hold_attempts || 0 : null];
const codeOf = (list) => `y1.${crypto.createHash('sha256').update(JSON.stringify(list)).digest('base64url').slice(0, 32)}`;

/** For the page: { shown, total_cents, currency, text }, or null while this way isn't offered. */
function offer(way, booking, day, to = null) {
  const now = WAYS[way](booking, day, to);
  return now && { shown: codeOf(facts(way, booking, now, to)), total_cents: now.cents, currency: CURRENCY, text: now.text };
}
/** All of them that are offered right now, by their key. `new_date` has one for each of the crew's dates, by its date. */
function page(booking, day) {
  const askDate = require('./askDate');
  const asked = askDate.askOf(booking);
  const agreed = askDate.live(booking) && asked.state === 'offered';
  const all = { card: offer('card', booking, day), date: agreed ? offer('date', booking, day, asked.offer) : askDate.canAsk(booking, day) ? offer('date', booking, day) : null };
  const dates = booking.status === 'new_dates' ? (booking.proposal?.dates || []).map((to) => [to.date, offer('new_date', booking, day, to)]).filter(([, one]) => one) : [];
  if (dates.length) all.new_date = Object.fromEntries(dates);
  return Object.fromEntries(Object.entries(all).filter(([, one]) => one));
}

/** Whether this very yes, with this card, has done its work already: the tap that came twice, also after its answer got lost and the visit is paid by now. */
async function doneBefore(booking, way, shown, card) {
  if (typeof shown !== 'string') return false;
  if (booking.payment_method_id !== card.payment_method_id || !(booking.hold_state === 'placed' || booking.status === 'paid')) return false;
  const { data, error } = await supabaseAdmin.from('CrewDayEvent').select('data, created_at').eq('booking_id', booking.id).eq('kind', 'card_yes').order('created_at', { ascending: false }).limit(1);
  if (error) throw store.unavailable('card_yes', error);
  const [last] = data;
  return last?.data.way === way && last.data.shown === shown && last.data.payment_method_id === card.payment_method_id;
}

/**
 * At the tap: the yes that came with it, checked against the visit as it is now and put on record. Answers { total_cents, payment_method_id }, what the card may be asked
 * for and which one, or { repeated: true } where the same tap did its work already. Refuses everything else, and then nothing was asked.
 */
async function take(way, { booking, day, who, card = null, body, to = null }) {
  const said = body.yes;
  if (!said || typeof said.shown !== 'string') throw new CrewDayError(409, 'REVIEW_PAYMENT', 'Review this payment on the website, or update the app. Nothing was asked of your card.');
  // While its bank is asked about an earlier hold no card is. Picking one of the crew's dates asks none by itself: it goes through, and the clock holds the card later (./money.js).
  if (asksBank(booking) && way !== 'new_date') throw require('./money').asksBank(booking);
  const now = offer(way, booking, day, to);
  const asked = card || { payment_method_id: booking.payment_method_id, card_brand: booking.card_brand, card_last4: booking.card_last4 };
  if (now?.shown !== said.shown || now.total_cents !== said.total_cents) {
    if (card && await doneBefore(booking, way, said.shown, card)) return { repeated: true };
    throw new CrewDayError(409, 'QUOTE_CHANGED', 'The amount or this visit changed. Check both and try again.');
  }
  // Not a line in a log: without this record nobody could show what the home said yes to, so the card isn't asked either.
  // Under a number of its own: the same yes, tapped twice in one moment or after an answer that got lost, stands there once.
  const id = require('../businessMoney/invoicePayments').uuidFrom(`crew-day-yes:${booking.id}:${way}:${now.shown}:${asked.payment_method_id}`);
  const { error } = await supabaseAdmin.from('CrewDayEvent').insert({ id, crew_day_id: day.id, booking_id: booking.id, actor_user_id: who.userId || booking.household_user_id || null, actor_role: 'household', kind: 'card_yes', visible_to: 'household',
    data: { way, shown: now.shown, text: now.text, total_cents: now.total_cents, price_cents: booking.price_cents, tax_cents: booking.tax_cents, currency: CURRENCY, terms: TERMS, quote_no: booking.quote_no,
      date: booking.service_date, ...(to ? { to } : {}), earlier_hold: booking.hold_state === 'placed' ? { invoice_id: booking.invoice_id, until: booking.hold_expires_at } : null,
      payment_method_id: asked.payment_method_id, card_brand: asked.card_brand, card_last4: asked.card_last4 } });
  if (error && error.code !== '23505') throw store.unavailable('card_yes_kept', error);
  return { total_cents: now.total_cents, payment_method_id: asked.payment_method_id };
}
/** What a yes to a date keeps on the visit, for the moment it moves (stillCovers). */
const terms = (booking, agreed, to = null) => ({ ...agreed, items: require('./askDate').itemsOf(booking), words: TERMS, at: new Date().toISOString(), ...(to ? { to } : {}), ...(booking.hold_state === 'placed' ? { hold_until: booking.hold_expires_at } : {}) });

/**
 * Whether the home's earlier yes still allows its visit to move to `to` { date, window_start, window_end } with a new hold in place of the old one: { ok, why }. For the
 * moment right before that happens, with the visit as it was just read. Whether the old hold is gone only the bank knows, and is asked before this. `why`:
 *  - `none`: no yes to a date is on record;
 *  - `words`: its words don't say that the hold is replaced: those of the reservation, or those beside a yes to this very date;
 *  - `over`: it is older than a day, or the hold it named has ended;
 *  - `changed`: the card, the sum, its parts, or the date and hours are others by now.
 */
function stillCovers(booking, _day, to, now = Date.now()) {
  const { askOf, itemsOf, inPart, YES_HOURS } = require('./askDate');
  const no = (why) => ({ ok: false, why });
  const { terms: yes, dates = [] } = askOf(booking) || {};
  if (!yes) return no('none');
  const hours = (one) => [one.date, rules.hhmm(one.window_start), rules.hhmm(one.window_end)].join(' ');
  const exact = Boolean(yes.to) && hours(yes.to) === hours(to);
  if (yes.words !== TERMS || !(exact || String(booking.consent_text || '').includes(cards.MOVES))) return no('words');
  if (!(now - Date.parse(yes.at) <= YES_HOURS * 60 * 60 * 1000) || (yes.hold_until && Date.parse(yes.hold_until) <= now)) return no('over');
  const named = yes.to ? exact : dates.some((d) => d.date === to.date && inPart(d.part, rules.hhmm(to.window_start)));
  // Extra work with a hold of its own: on the new date the whole is one hold, and that is another yes.
  const same = yes.total_cents === booking.price_cents && yes.payment_method_id === booking.payment_method_id && yes.items === itemsOf(booking) && !rules.extraHolds(booking).length;
  return named && same ? { ok: true, why: null } : no('changed');
}

module.exports = { TERMS, CURRENCY, offer, page, take, terms, doneBefore, stillCovers };
