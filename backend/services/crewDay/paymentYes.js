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
const asksBank = (b) => Boolean(b.proposal?.letting_go || b.proposal?.late_holds) || rules.betweenCards(b);
/** Whether its card may be asked by now: each trip has its own hours, and one that is decided by cards that hold asks them before it is sure (./rules.js). None is asked for a date that nobody at Pantopus is there for yet (./pilot.js). */
const near = (b, day) => rules.holdsCards(day) && !require('./pilot').unsure(day, b.service_date) && rules.hoursUntil(b.service_date, b.window_start, day.timezone) <= rules.holdHours(day);
const CHARGED = `It's charged after the work, ${cards.WHEN}`;
/** When a card is held that isn't yet: now, or as soon as enough homes are in (./cards.js, consentText). */
const from = (day) => (day.confirmed_at ? 'now' : 'as soon as enough homes are in, which can be now');

/**
 * What a new date does to the card a visit has, with the sum and, where it is known, the date. The words of the owner of payments (./cards.js, MOVES). `does` is what becomes of the hold, and part of the
 * code of the yes (facts), so a yes to one is never a yes to another, also where only our rule has changed and nothing on the visit: `keep` it stays, `replace` it goes first and a new one is
 * requested, `hold` one is held for the first time, `wait` the bank is still asked about an earlier one.
 */
function moves(b, day, to) {
  const cents = b.price_cents;
  const card = cards.label(b);
  const on = to ? `${rules.formatDay(to.date)}, ${rules.formatWindow(to.window_start, to.window_end)}: ` : '';
  const start = on ? 'Pantopus' : 'For the new date Pantopus';
  const charged = `It's charged after the work, ${cards.WHEN}`;
  // Its bank is still being asked about an earlier hold: a date can be picked all the same, and nothing is held for it before that is settled.
  if (asksBank(b)) return { does: 'wait', cents, text: `${on}${again.lookedInto(b) ? again.nothing(b) : 'Your bank is still being asked about the earlier hold.'} Once nothing of it is left, ${start} holds ${m(cents)} on ${card} for that date. ${charged}` };
  // Extra work with a hold of its own, on this card or another: every one of them goes, and the whole is held as one.
  const words = require('./words');
  const old = words.replaced(b);
  if (old) return { does: 'replace', cents, text: `${on}${start} cancels the ${old.count > 1 ? 'holds' : 'hold'} of ${old.text} before requesting ${m(cents)} on ${old.same ? 'the same card' : card}${on ? ' for that date' : ''}. Your bank may still show the old ${old.count > 1 ? 'holds' : 'hold'} for a while.` };
  if (b.hold_state !== 'placed') return { does: 'hold', cents, text: `${on}${start} holds ${m(cents)} on ${card} before the visit. ${charged}` };
  if (to && require('./money').goesAlong({ ...b, service_date: to.date, window_start: to.window_start, window_end: to.window_end }, day)) return { does: 'keep', cents, text: `${on}Your hold of ${m(cents)} on ${card} stays in place. ${charged}` };
  return { does: 'replace', cents, text: `${on}${start} cancels the hold on ${card}${words.timeOver(b.hold_expires_at) ? words.OVER : ''} before requesting ${m(cents)} on the same card${on ? ' for that date' : ''}. Your bank may still show the old hold for a while.` };
}

/** The holds of extra work that stay where they are when the visit gets another card, each with its own. One whose time is over isn't named: nobody can say that it stays. */
const staying = (b) => { const words = require('./words'); return rules.extraHolds(b).filter((hold) => !hold.paid && !words.timeOver(hold.expires_at)).map((hold) => ({ bill: hold.invoice_id, cents: hold.amount_cents, label: words.extraCardText(b, hold) })); };

/** What each way asks the card for, right now: { does, cents, text }, or null while it isn't offered. A way is added here with its first caller. */
/** Whether this is still one of the dates the crew sent, and the time to pick one hasn't passed. */
const stillSent = (b, to) => Date.parse(b.proposal?.deadline_at) > Date.now() && (b.proposal.dates || []).some((d) => d.date === to.date && rules.hhmm(d.window_start) === rules.hhmm(to.window_start) && rules.hhmm(d.window_end) === rules.hhmm(to.window_end));
/** What a yes to a date answers: the home's own request with where it stands and until when, or the crew's list of dates. The same day offered once more is another question. */
const question = (way, b) => (way === 'date' ? ['id', 'state', 'due_at', 'count'].map((key) => require('./askDate').askOf(b)?.[key] ?? null) : way === 'new_date' ? [b.proposal?.id, b.proposal?.deadline_at] : null);
/** Another card pays what nothing holds yet: extra work with a hold of its own that still stands is taken on the card it is held on, also after another card was given. */
const apartOn = (b) => rules.extraHolds(b).filter((hold) => !hold.paid && Date.parse(hold.expires_at) > Date.now() && (hold.on || hold.card)).map((hold) => ({ bill: hold.invoice_id, cents: hold.amount_cents, label: cards.label(hold.on || hold.card) }));
const WAYS = {
  /** Another card, or the same one confirmed: takes the place of a hold, holds now, pays finished work, or waits for its day. */
  card(b, day) {
    // While the bank is asked about an earlier hold, or hasn't said whether the new card holds, no other card is.
    if (asksBank(b) || require('./taxAdded').hasNoTotal(b)) return null;
    if (b.status === 'payment_failed') {
      const cents = rules.dueCents(b);
      const stay = apartOn(b);
      const on = stay.filter((one) => !(b.extras_gone || []).includes(one.bill));
      const rest = cents - on.reduce((sum, one) => sum + one.cents, 0);
      return b.problem_status === 'open' || again.checking(b) ? null : { does: 'pay', cents, stay, text: on.length && rest > 0 ? `Pay ${m(cents)} now: ${m(rest)} with this card, and ${on.map((one) => `${m(one.cents)} for extra work with ${one.label}, where it is on hold`).join(', and ')}. If ${on.length > 1 ? 'one of those holds' : 'that hold'} has ended, that part goes on this card too.` : `Pay ${m(cents)} with this card now.` };
    }
    if (rules.asking(b)) return { does: 'hold', cents: b.price_cents, text: `Hold ${m(b.price_cents)} on this card now. ${CHARGED}` };
    if (![...rules.ON_ROUTE, 'new_dates'].includes(b.status)) return null;
    const { price_cents: cents } = rules.basePart(b);
    if (b.hold_state === 'placed') {
      if (b.status !== 'booked' || b.started_at) return null;
      const stay = staying(b);
      return { does: 'swap', cents, stay, text: `Hold ${m(cents)} on this card. The hold ${stay.length ? `of ${m(cents)} ` : ''}on ${cards.label(b)} is let go first. ${stay.map((one) => `The hold of ${m(one.cents)} on ${one.label} for extra work stays. `).join('')}${CHARGED}` };
    }
    if (b.status === 'on_the_way' || b.started_at) return { does: 'hold', cents, text: `Hold ${m(cents)} on this card now. ${CHARGED}` };
    if (b.status === 'booked' && near(b, day)) return { does: 'hold', cents, text: `Hold ${m(cents)} on this card ${from(day)}. ${CHARGED}` };
    return { does: 'save', cents, text: `Save this card. We hold ${m(cents)} on it before the visit. ${CHARGED}` };
  },
  /** Asking for another date, and, with `to`, saying yes to the one the crew agreed to. */
  date: (b, day, to) => (b.status !== 'booked' || b.started_at || !b.payment_method_id || asksBank(b) || !(to ? require('./askDate').offers(b, to) : require('./askDate').mayAsk(b, day)) ? null : moves(b, day, to)),
  /** Picking one of the crew's dates. */
  new_date: (b, day, to) => (b.status !== 'new_dates' || !b.payment_method_id || !to || !stillSent(b, to) ? null : moves(b, day, to)),
  /** Moving to another open day of the same crew. What it does to the card hangs on that day and the visits it has, `on` (./anotherDay.js, forCard). */
  instead: (b, day, to, on) => (!b.payment_method_id || !to || !on ? null : require('./anotherDay').forCard(b, day, on)),
};

/** The holds whose time is over, by their bills, for the code of a yes to a date (facts). None: nothing is added, and the code is what it was. */
function overs(b) {
  const { timeOver } = require('./words');
  const all = [...(b.hold_state === 'placed' ? [[b.invoice_id, b.hold_expires_at]] : []), ...rules.extraHolds(b).filter((hold) => !hold.paid).map((hold) => [hold.invoice_id, hold.expires_at])];
  const over = all.filter(([, until]) => timeOver(until)).map(([bill]) => bill);
  return over.length ? [['over', ...over]] : [];
}
/**
 * Everything a yes is about, as the visit stands. Whatever is different by the time of the tap makes another code. Its card is in it, and `count`: how many yeses to a card are on record. That only
 * goes up, so a tap that was held up on its way never puts an earlier card back, also when the visit has the card again that it had when the tap was made. `about`: what a way's yes is about besides.
 */
const facts = (way, b, { does, cents, stay = [], about = question(way, b) }, count, to) => [way, does, about, to ? [to.date, rules.hhmm(to.window_start), rules.hhmm(to.window_end)] : null, b.id, b.household_user_id || null, cents, b.price_cents, b.tax_cents, CURRENCY, b.payment_method_id || null, count,
  (b.line_items || []).map((item) => [item.kind, item.id, item.label, item.price_cents]),
  // A yes to a date names the card of each hold that goes for it (moves).
  rules.extraHolds(b).map((h) => [h.id, h.amount_cents, Boolean(h.paid), ...(way === 'card' ? [] : [h.invoice_id, (h.on || h.card)?.payment_method_id || null])]),
  b.quote_no, TERMS, b.service_date, rules.hhmm(b.window_start), rules.hhmm(b.window_end), b.hold_state === 'placed' ? [b.invoice_id, b.hold_expires_at] : null,
  // A card that was refused has used its yes up: trying again is another one.
  b.status === 'payment_failed' ? b.charge_attempts || 0 : b.hold_state === 'failed' ? b.hold_attempts || 0 : null,
  // Whose time is over by now is part of what a yes to a date says (moves), and it comes by itself, with nothing written on the visit.
  ...(way === 'card' ? [] : overs(b)),
  // Which hold stays, and on what card, is part of what a yes to another card says. None: nothing is added, and the code is what it was.
  ...(stay.length ? [['stay', ...stay.map((one) => [one.bill, one.label])]] : [])];
const codeOf = (list) => `y1.${crypto.createHash('sha256').update(JSON.stringify(list)).digest('base64url').slice(0, 32)}`;

// Of the yeses of one visit at most so many are read. The database cuts a longer answer off without a word (./store.js, MOST_ROWS), far above this; here it is refused instead of miscounted.
const MOST_YESES = 200;
/** The visit and the yeses to a card that are on record for it, in one read: neither can be older than the other. `full`: there may be more of them, so nothing goes by their number. */
async function together(bookingId, withSetup = false) {
  // A yes to a date gives no card: it isn't counted here, and never makes another yes too old.
  const fields = withSetup ? ', setup:data->>wallet_setup' : '';
  const { data, error } = await supabaseAdmin.from('CrewDayBooking').select(`*, yeses:CrewDayEvent(id, created_at, shown:data->>shown${fields})`).eq('id', bookingId).eq('yeses.kind', 'card_yes').eq('yeses.data->>way', 'card').limit(MOST_YESES, { referencedTable: 'yeses' }).maybeSingle();
  if (error || !data) throw store.unavailable('card_yeses', error || new Error('the visit is gone'));
  const { yeses, ...now } = data;
  return { now, yeses, full: yeses.length >= MOST_YESES };
}
/** For the page: { shown, total_cents, currency, text }, or null while this way isn't offered. `to`: the date it is about, where one is known; `on`: that other day itself. */
const offer = (way, booking, day, count, to = null, on = null) => asOffer(way, booking, WAYS[way](booking, day, to, on), count, to);
const asOffer = (way, booking, now, count, to) => now && { shown: codeOf(facts(way, booking, now, count, to)), total_cents: now.cents, currency: CURRENCY, text: now.text };
/** All of them that are offered right now, by their key. `new_date` has one for each of the crew's dates, by its date. */
async function page(booking, day) {
  const askDate = require('./askDate');
  const asked = askDate.askOf(booking);
  const agreed = askDate.live(booking) && asked.state === 'offered';
  const all = (count) => {
    const date = agreed ? offer('date', booking, day, count, asked.offer) : askDate.canAsk(booking, day) ? offer('date', booking, day, count) : null;
    const dates = booking.status === 'new_dates' ? (booking.proposal?.dates || []).map((to) => [to.date, offer('new_date', booking, day, count, to)]).filter(([, one]) => one) : [];
    return Object.fromEntries(Object.entries({ card: offer('card', booking, day, count), date, new_date: dates.length ? Object.fromEntries(dates) : null }).filter(([, one]) => one));
  };
  if (!Object.keys(all(0)).length) return {};
  const { yeses, full } = await together(booking.id);
  return full ? {} : all(yeses.length);
}

/** The number of one yes: the same words on the same card, tapped twice in one moment or after an answer that got lost, are on record once. */
const idOf = (bookingId, way, shown, card) => require('../businessMoney/invoicePayments').uuidFrom(`crew-day-yes:${bookingId}:${way}:${shown}:${card.payment_method_id}`);
/** Whether this very yes, with this card, has done its work already: the tap that came twice, also after its answer got lost and the visit is paid by now. */
async function doneBefore(booking, way, shown, card) {
  // A card that wasn't used, because the payment from before it went through, isn't the visit's (./again.js, firstPaid).
  if (typeof shown !== 'string' || (booking.payment_method_id !== card.payment_method_id && !again.firstPaid(booking))) return false;
  // While its card is being asked nobody can say yet what came of it.
  const saved = [...rules.ON_ROUTE, 'new_dates'].includes(booking.status) && !booking.hold_state && !require('./money').claimLive(booking.hold_claimed_at);
  if (!(booking.hold_state === 'placed' || booking.status === 'paid' || saved)) return false;
  const { data, error } = await supabaseAdmin.from('CrewDayEvent').select('id').eq('id', idOf(booking.id, way, shown, card)).eq('booking_id', booking.id).maybeSingle();
  if (error) throw store.unavailable('card_yes', error);
  return Boolean(data);
}

// A wallet consent precedes its turn and any work. Even the exact form
// on the same card cannot prove completion. A used form or consent can
// only lead back to the visit, including after another card took its place.
const seenWallet = ({ yeses, full }, setup, shown) => full || yeses.some(one => one.setup === setup || one.shown === shown);

async function walletAttempt(booking, body) {
  const setup = crypto.createHash('sha256').update(JSON.stringify([booking.id, String(body.setup_intent_id)])).digest('hex');
  return seenWallet(await together(booking.id, true), setup, body.yes.shown) ? null : setup;
}

/** A refusal before anything was asked. It takes the visit along as it is now (../../routes/crewDays.js). */
const refused = (now, message, extra = {}) => Object.assign(new CrewDayError(409, 'QUOTE_CHANGED', message, extra), { now });
const TURNS = 4;
// More words on dates than one visit can have between a page and its bank's answer.
const WORDS = 30;
/** The yeses that have had their turn after the turn `turn`, each { way, to, turn, shown, card, crew_day_id }, the day it found the visit on last: what the visit has since may be theirs, also with the same card. One that never got its turn isn't among them. */
async function turnsAfter(bookingId, turn) {
  const { data, error } = await supabaseAdmin.from('CrewDayEvent').select('crew_day_id, way:data->>way, to:data->to, turn:data->turn, shown:data->>shown, card:data->>payment_method_id').eq('booking_id', bookingId).eq('kind', 'card_yes').not('data->turn', 'is', null).limit(1000);
  if (error) throw store.unavailable('card_yes_turns', error);
  return data.filter((one) => Number(one.turn) > turn);
}
const goneOn = (now) => refused(now, 'This visit has changed while your bank was asking you. Look at how it stands now.');
/**
 * When a home comes back from its bank's own page: whether the visit still has the card, the attempt and the sum that its app read before it sent the word on. `shown` is the code of the
 * visit's card (`yes.card.shown`). Apps from before this send none, and nothing is compared. One that is there and empty, or a visit that offers no card now, is never "the same".
 */
async function mustBeSame(booking, day, shown) {
  if (shown === undefined) return booking;
  const { now, yeses, full } = await together(booking.id);
  const same = (visit) => typeof shown === 'string' && shown !== '' && !full && offer('card', visit, day, yeses.length)?.shown === shown;
  // The bank told us before the app did: this very attempt is held already, or has paid. Paying counts one more attempt, and uses the yes up.
  const { pay: _pay, ...rest } = now.proposal || {};
  const told = now.hold_state === 'placed' ? { ...now, hold_state: 'failed' } : now.status === 'paid' ? { ...now, status: 'payment_failed', charge_attempts: now.charge_attempts - 1, proposal: rest } : null;
  if (same(now) || (told && same(told))) return now;
  // A word on another date raises the visit's number too (./askDate.js, write), and a bank's approval can take minutes. That is no yes and overtakes none: the code still fits with the number of
  // then, as long as no yes has had its turn since.
  const last = Math.max(0, ...(await turnsAfter(now.id, 0)).map((one) => Number(one.turn)));
  for (let number = now.hold_attempts - 1; number >= last && number >= now.hold_attempts - WORDS; number -= 1) if (same({ ...now, hold_attempts: number }) || (told && same({ ...told, hold_attempts: number }))) return now;
  throw goneOn(now);
}

/**
 * At the tap: the yes that came with it, checked against the visit as it is now and put on record. Answers { total_cents, payment_method_id, booking }: what the card may be asked
 * for, which one, and the visit it is for; or { repeated: true } where the same tap did its work already. Refuses everything else, and then nothing was asked, saved or sent.
 *
 * Of two taps from the same page one wins. Its yes goes on record, and only then it takes its turn with a write that needs the visit exactly as it was compared: whoever reads the
 * visit after that sees this yes too, and whoever read it before can't write any more. The turn raises a number of the visit that never comes down, so it hangs on no server's clock. Everything that follows is written under the same condition (./money.js, useCard).
 */
async function take(way, { booking, day, who, card = null, walletSetup = null, body, to = null, on = null }) {
  const said = body.yes;
  if (!said || typeof said.shown !== 'string') throw new CrewDayError(409, 'REVIEW_PAYMENT', 'Review this payment on the website, or update the app. Nothing was asked of your card.');
  for (let turn = 0; turn < TURNS; turn += 1) {
    /* eslint-disable no-await-in-loop -- the next try only when something else on the visit was written in between */
    const snapshot = await together(booking.id, Boolean(walletSetup));
    const { now, yeses, full } = snapshot;
    if (walletSetup && (seenWallet(snapshot, walletSetup, said.shown) || now.updated_at !== booking.updated_at ||
        now.household_user_id !== booking.household_user_id || now.link_version !== booking.link_version)) return { statusOnly: true };
    // The card that comes with the tap, or the one the visit has.
    const asked = card || { payment_method_id: now.payment_method_id, card_brand: now.card_brand, card_last4: now.card_last4 };
    const id = idOf(now.id, way, said.shown, asked);
    if (full) {
      if (card && await doneBefore(now, way, said.shown, card)) return { repeated: true, booking: now };
      throw Object.assign(new CrewDayError(409, 'TOO_MANY_CARDS', 'The card of this visit was changed too often to change it here again. Write to Pantopus support, and we help you.'), { now });
    }
    const own = yeses.find((one) => one.id === id);
    if (walletSetup && own) return { statusOnly: true };
    const others = yeses.filter((one) => one.id !== id);
    // What is kept is what the home read: also which hold for extra work its bank had ended by then.
    if (way === 'card' && now.status === 'payment_failed') now.extras_gone = await require('./money').extrasGone(now);
    const what = WAYS[way](now, day, to, on);
    const offered = asOffer(way, now, what, others.length, to);
    // What becomes of the hold by a yes to a date is kept with it. A yes to a card has no such word.
    const kept = way === 'card' ? {} : { does: what?.does };
    const same = offered?.shown === said.shown && offered.total_cents === said.total_cents;
    // A card is being asked or charged this moment: nothing is written in between.
    const busy = require('./money').claimLive(now.hold_claimed_at) || require('./money').claimLive(now.charge_claimed_at) || (own && again.checking(now));
    if (busy || !same) {
      if (!same && card && !walletSetup && await doneBefore(now, way, said.shown, card)) return { repeated: true, booking: now };
      // Another card was given from the very page this tap was made on, or after this one had its turn.
      const late = others.some((one) => one.shown === said.shown || (own && Date.parse(one.created_at) > Date.parse(own.created_at)));
      if (!same && late) throw refused(now, 'Your card for this visit has changed since. Look at it and choose again if you want another one.', { card_changed: true });
      // This very yes had its turn a moment ago, and its card isn't on the visit yet.
      const inTurn = own && offer(way, { ...now, hold_attempts: now.hold_attempts - 1 }, day, others.length, to, on)?.shown === said.shown;
      if (busy || inTurn) throw Object.assign(require('./money').busyNow(), { now });
      if (asksBank(now)) throw Object.assign(require('./money').asksBank(now), { now });
      throw refused(now, 'The amount or this visit changed. Check both and try again.');
    }
    const record = { ...(walletSetup ? { wallet_setup: walletSetup } : {}), way, shown: offered.shown, text: offered.text, total_cents: offered.total_cents, price_cents: now.price_cents, tax_cents: now.tax_cents, currency: CURRENCY, terms: TERMS, quote_no: now.quote_no,
      date: now.service_date, ...(to ? { to } : {}), ...kept, earlier_hold: now.hold_state === 'placed' ? { invoice_id: now.invoice_id, until: now.hold_expires_at } : null,
      payment_method_id: asked.payment_method_id, card_brand: asked.card_brand, card_last4: asked.card_last4 };
    if (!own) {
      // Not a line in a log: without this record nobody could show what the home said yes to, so the card isn't asked either.
      const { error } = await supabaseAdmin.from('CrewDayEvent').insert({ id, crew_day_id: day.id, booking_id: now.id, actor_user_id: who.userId || now.household_user_id || null, actor_role: 'household', kind: 'card_yes', visible_to: 'household',
        data: record });
      if (error && error.code !== '23505') throw store.unavailable('card_yes_kept', error);
      if (error && walletSetup) return { statusOnly: true };
    }
    const { patch, asRead } = require('./money');
    const ours = await patch(now.id, { hold_attempts: now.hold_attempts + 1 }, (q) => asRead(now)(now.payment_method_id ? q.eq('payment_method_id', now.payment_method_id) : q.is('payment_method_id', null)));
    if (ours) {
      // On record with it, before anything comes of it: which turn this yes has had. One that never got its turn has none, and has done nothing.
      const { error: unturned } = await supabaseAdmin.from('CrewDayEvent').update({ data: { ...record, turn: ours.hold_attempts } }).eq('id', id);
      if (unturned) throw store.unavailable('card_yes_turn', unturned);
      // The tap that is running has had its turn, and with a card of its own the visit gets that one (./tries.js).
      await require('./tries').tell(now.id, () => ({ turn: ours.hold_attempts, ...(card ? { card: card.payment_method_id } : {}) }));
      return { total_cents: offered.total_cents, payment_method_id: asked.payment_method_id, booking: ours, text: offered.text, ...kept };
    }
    /* eslint-enable no-await-in-loop */
  }
  throw new CrewDayError(409, 'CHANGED', 'This visit just changed. Refresh and try again.');
}

/** What a yes to a date keeps on the visit, for the moment it moves (stillCovers). */
const terms = ({ booking, total_cents, payment_method_id, does }, to = null) => ({ total_cents, payment_method_id, does, turn: booking.hold_attempts, items: require('./askDate').itemsOf(booking), words: TERMS, at: new Date().toISOString(), ...(to ? { to } : {}), ...(booking.hold_state === 'placed' ? { hold_until: booking.hold_expires_at } : {}) });

/**
 * Whether a yes that said `said` about the hold allows what would become of it now. A hold that stands goes only where the yes said so. A yes to one that stays allows no new one. And one that stays
 * asks the bank for nothing: a yes from before any date was known allows that too, a yes to a very date only if it said so. A replacement that has begun waits, then holds anew: that is the same one.
 */
const allows = (said, now, exact) => ({ replace: said === 'replace', keep: said === 'keep' || !exact }[now] ?? said !== 'keep');

/**
 * Whether the home's earlier yes still allows its visit to move to `to` { date, window_start, window_end } with a new hold in place of the old one: { ok, why }. For the
 * moment right before that happens, with the visit as it was just read. Whether the old hold is gone only the bank knows, and is asked before this. `why`:
 *  - `none`: no yes to a date is on record;
 *  - `words`: its words don't say that the hold is replaced: those of the reservation, or those beside a yes to this very date. Or it doesn't say what becomes of the hold (`does`), as from an older server;
 *  - `over`: it is older than a day, or the hold it named has ended;
 *  - `changed`: something else would become of the hold (`allows`); the card, the sum, its parts, or the date and hours are others by now, or another yes of this home had its turn since (`turn`): another card above all, also when the first
 *    one is back. A hold that the clock places, or a bank that can't be reached, raises the visit's number too and is no yes: it ends nothing. One without a `turn` covers nothing.
 * Whoever goes on after this writes only on the visit as it was read (./money.js, asRead): a yes that has its turn in between makes that write fail.
 */
async function stillCovers(booking, day, to, now = Date.now()) {
  const { askOf, itemsOf, inPart, YES_HOURS } = require('./askDate');
  const no = (why) => ({ ok: false, why });
  const { terms: yes, dates = [] } = askOf(booking) || {};
  if (!yes) return no('none');
  const hours = (one) => [one.date, rules.hhmm(one.window_start), rules.hhmm(one.window_end)].join(' ');
  const exact = Boolean(yes.to) && hours(yes.to) === hours(to);
  if (!yes.does || yes.words !== TERMS || !(exact || String(booking.consent_text || '').includes(cards.MOVES))) return no('words');
  if (!(now - Date.parse(yes.at) <= YES_HOURS * 60 * 60 * 1000) || (yes.hold_until && Date.parse(yes.hold_until) <= now)) return no('over');
  const named = yes.to ? exact : dates.some((d) => d.date === to.date && inPart(d.part, rules.hhmm(to.window_start)));
  // Extra work with a hold of its own: on the new date the whole is one hold, and that is another yes.
  const same = Number.isInteger(yes.turn) && yes.total_cents === booking.price_cents && yes.payment_method_id === booking.payment_method_id && yes.items === itemsOf(booking) && !rules.extraHolds(booking).length;
  return named && same && allows(yes.does, moves(booking, day, to).does, exact) && !(await turnsAfter(booking.id, yes.turn)).length ? { ok: true, why: null } : no('changed');
}

module.exports = { TERMS, CURRENCY, together, offer, page, turnsAfter, take, terms, mustBeSame, goneOn, doneBefore, walletAttempt, stillCovers };
