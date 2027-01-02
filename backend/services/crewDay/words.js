'use strict';

/**
 * What a home and a day say about themselves, in words: where it stands, who acts next and by when. Written once here, so
 * the private link, the web, iPhone and Android always say the same thing.
 *
 * A state is { key, tone, title, body, who, deadline_at, deadline_line }. `deadline_line` says what happens then, whole
 * ("Reserve by Thu, Dec 31 at 8 AM"). `who` is whose move it is: 'you' (the reader), 'crew', 'household', 'pantopus' or null. `tone`: 'info', 'good', 'warn' or 'neutral'. An action is { key, label, style }.
 */

const { DateTime } = require('luxon');

const rules = require('./rules');
const cards = require('./cards');
const again = require('./again');
const asks = require('./asks');
const pilot = require('./pilot');

const m = rules.formatMoney;
const count = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const act = (key, label, style = 'secondary') => ({ key, label, style });

/** The card an extra is held on, or null when nobody can say: one approved before that was kept, or a payment whose card was asked anew since. */
const extraCard = (b, hold) => (b.status === 'payment_failed' || again.payOf(b)?.approved ? null : hold.on || hold.card || null);
const extraCardText = (b, hold) => { const card = extraCard(b, hold); return card ? cards.label(card) : again.payOf(b) ? 'your card' : 'an earlier card'; };
/** Whether a hold with this end can't be called certain: its time is over, or its end is missing or can't be read. */
const ranOut = (at) => !(Date.parse(at) > Date.now());
/** Beside a hold whose end is known and has passed. Whether anything of it still stands only its bank knows, so nobody says that it is gone. */
const OVER = ' (its time is over)';
const timeOver = (at) => Date.parse(at) <= Date.now();
/**
 * What is held for this visit and on which card, the visit's own first: [{ label, card, what, cents, ended }]. Extra work can be on another card: approved with it, or left there when the
 * visit got a new one. Two parts are one only where they are on the very same card: two cards can have the same brand and last four. `ended`: its time is over, or nobody can
 * read when it is, and only the bank knows whether anything of it stands. What was charged already isn't in it.
 */
function heldParts(b) {
  const all = [{ label: cards.label(b), card: b.payment_method_id || null, what: 'the agreed visit', cents: rules.basePart(b).price_cents, ended: ranOut(b.hold_expires_at) },
    ...rules.extraHolds(b).filter((hold) => !hold.paid).map((hold) => ({ label: extraCardText(b, hold), card: extraCard(b, hold)?.payment_method_id || null, what: 'extra work', cents: hold.amount_cents, ended: ranOut(hold.expires_at) }))];
  return all.reduce((list, part) => {
    const same = part.card && list.find((one) => one.card === part.card && one.ended === part.ended);
    if (!same) return [...list, part];
    return list.map((one) => (one === same ? { ...one, cents: one.cents + part.cents, what: one.what.includes('extra work') ? one.what : `${one.what} and extra work` } : one));
  }, []);
}
const inOne = (list) => (list.length < 3 ? list.join(' and ') : `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}`);
/** "Visa ending 4242 is holding $217.60 and Visa ending 1881 is holding $30." What each is for stands there where the card alone doesn't tell them apart. */
function isHolding(b) {
  const parts = heldParts(b);
  const [stand, over] = [parts.filter((one) => !one.ended), parts.filter((one) => one.ended)];
  const alike = stand.some((one) => !one.card) || new Set(stand.map((one) => one.label)).size < stand.length;
  const now = inOne(stand.map((one) => `${one.label} is holding ${m(one.cents)}${stand.length > 1 && alike ? ` for ${one.what}` : ''}`));
  return [now && `${now[0].toUpperCase()}${now.slice(1)}.`, over.length && `We can't say for certain whether the hold of ${inOne(over.map((one) => `${m(one.cents)} on ${one.label} for ${one.what}`))} still stands.`].filter(Boolean).join(' ');
}
/** "$217.60 on Visa ending 4242 and $30 on Visa ending 1881" */
const sumsOnCards = (b) => inOne(heldParts(b).map((one) => `${m(one.cents)} on ${one.label}`));
/**
 * The same in two pieces, for the line of the card: each card, and what each holds, in the same order. With one hold certain and another not, every sum has its card beside it,
 * and what it is for where the card alone doesn't tell them apart: "Visa ending 4242: $217.60 not certain. Visa ending 1881: $30 on hold, not charged."
 */
function cardLine(b) {
  const parts = heldParts(b);
  const names = parts.filter((one, i) => !one.card || parts.findIndex((other) => other.card === one.card) === i).map((one) => one.label);
  const state = (one) => (one.ended ? 'not certain' : 'on hold, not charged');
  if (parts.every((one) => one.ended === parts[0].ended)) return { card_text: inOne(names), card_status: `${inOne(parts.map((one) => m(one.cents)))} ${state(parts[0])}` };
  const alike = new Set(parts.map((one) => one.label)).size < parts.length;
  return { card_text: inOne(names), card_status: parts.map((one) => `${one.label[0].toUpperCase()}${one.label.slice(1)}: ${m(one.cents)}${alike ? ` for ${one.what}` : ''} ${state(one)}.`).join(' ') };
}
/**
 * The holds that a new date takes the place of, where extra work is held apart: on the new date the whole is one hold on the visit's card (./money.js, moveVisit). { text, count, same } or null when
 * there is only the visit's own. Each as its bank has it, "$217.60 on Visa ending 4242 and $30.00 on Visa ending 1881 (its time is over)"; `same`: all of them are on the very card the visit has.
 */
function replaced(b) {
  const extras = rules.extraHolds(b).filter((hold) => !hold.paid);
  if (!extras.length) return null;
  const sum = rules.formatReceipt;
  const all = [...(b.hold_state === 'placed' ? [[rules.basePart(b).price_cents, cards.label(b), b.hold_expires_at]] : []), ...extras.map((hold) => [hold.amount_cents, extraCardText(b, hold), hold.expires_at])]
    .map(([cents, label, until]) => [sum(cents), label, timeOver(until) ? OVER : '']);
  const same = Boolean(b.payment_method_id) && extras.every((hold) => extraCard(b, hold)?.payment_method_id === b.payment_method_id);
  return { text: same ? `${inOne(all.map(([held, , over]) => `${held}${over}`))} on ${cards.label(b)}` : inOne(all.map(([held, label, over]) => `${held} on ${label}${over}`)), count: all.length, same };
}
/** Whether the visit has holds to speak of, certain or not: one that was charged, or that its bank is being asked about, has words of its own. */
const hasHolds = (b) => b.hold_state === 'placed' && !['paid', 'refunded'].includes(b.status) && !again.asksBank(b);
/** For the step of the card: "$217.60 set aside. Not charged.", and what isn't certain beside it. */
function setAside(b) {
  const over = heldParts(b).filter((one) => one.ended).map((one) => m(one.cents));
  return [heldNow(b) && `${m(heldNow(b))} set aside. Not charged.`, over.length && `${inOne(over)} not certain.`].filter(Boolean).join(' ');
}
/** What surely stands, in cents. */
const heldNow = (b) => heldParts(b).reduce((sum, one) => sum + (one.ended ? 0 : one.cents), 0);
/** That nothing was charged, said only of what surely stands: of a hold whose time is over nobody but the bank knows. */
const notCharged = (b) => (heldParts(b).every((one) => !one.ended) ? 'Nothing has been charged' : heldNow(b) ? `The ${m(heldNow(b))} hasn't been charged` : 'Your bank can show you where it stands');

const visitText = (b, long = true) => `${rules.formatDay(b.service_date, { long })}, ${rules.formatWindow(b.window_start, b.window_end)}`;

const ENDED_WORDS = {
  household: 'You left this Crew Day.',
  new_dates_declined: 'The new dates didn\'t work, so your visit was cancelled.',
  day_off: 'That day couldn\'t take place, and you ended your visit. You pay nothing.',
  no_day_offered: 'That day couldn\'t take place, and no other day came up in time, so your visit ended. You pay nothing.',
  no_new_date: 'No new date was picked in time, so your visit was cancelled.',
  quote_expired: 'The price wasn\'t accepted in time, so your request closed.',
  walk_up_not_held: 'Your card wasn\'t held in time, so there was no visit. Nothing was charged.',
  price_not_ready: 'The crew didn\'t get to your price before booking closed.',
  total_not_known: 'We couldn\'t confirm the sales tax for this visit in time. Nothing was charged.',
  no_spot: 'Booking closed before a spot opened.',
  no_room: 'We couldn\'t confirm your visit in time, so it\'s canceled. Nothing was charged.',
  card_not_fixed: 'No card was held for your visit in time, so your spot was released.',
  minimum_not_met: 'Not enough homes joined in time, so the day isn\'t going ahead.',
  crew_cancelled_day: 'The crew called off this day.',
  day_cancelled: 'The crew called off this day.',
  missed: 'The crew didn\'t come and no new time was set, so your visit was cancelled.',
  released: 'The crew released your home.',
  operator: 'Pantopus called off this day.',
  waived: 'Pantopus support cancelled the charge.',
  price_dropped: 'The crew took the whole price off.',
};

/** Reasons whose note only Pantopus's clock writes: about a hold, and so again.truly looks at it like at any sentence of ours. */
const OUR_NOTES = ['minimum_not_met', 'card_not_fixed'];
/** Whether what ended a visit says something of its home's card: that is for the home and for Pantopus's staff, never for the crew. */
const ofItsCard = (reason, note) => ['card_not_fixed', 'no_room'].includes(reason) || (Boolean(note) && OUR_NOTES.includes(reason));
/** Why a home's visit ended, for its household. */
/** `mark`: what stands around a reason that a person wrote, for a text that passes again.truly. */
function endedText(b, mark = (said) => said) {
  const [reason, ...rest] = String(b.cancel_reason || '').split('|');
  return [ENDED_WORDS[reason] || 'This visit was cancelled.', OUR_NOTES.includes(reason) ? rest.join('|') : mark(rest.join('|'))].filter(Boolean).join(' ');
}

/** Where a household stands on its own page. */
function household(b, day, crewName, { closing = false, paid = null } = {}) {
  const state = (key, tone, title, body, who = null, deadline = null, verb = 'By') => ({ key, tone, title, body: again.truly(b, body, 'household', [day.title, crewName]), who,
    deadline_at: deadline || null, deadline_line: deadline ? `${verb} ${rules.formatDeadline(deadline, day.timezone)}` : null });
  if (b.bank_debit?.hidden && !['paid', 'refunded'].includes(b.status) && b.problem_status !== 'open') {
    return state('bank_pays', 'info', 'Payment is waiting', 'Pantopus needs to check the payment before it can go ahead.');
  }
  const waiting = !day.confirmed_at && day.commitment === 'conditional';
  const minimum = `${count(day.min_homes || 0, 'home')} by ${rules.formatDeadline(day.decide_by, day.timezone)}`;
  switch (b.status) {
    case 'question':
      return state('question', 'info', b.last_crew_message_at ? `${crewName} answered` : `${crewName} has your question`,
        closing ? 'You can keep talking here.' : 'You haven\'t asked for a price or reserved a spot. Check your price whenever you like.', 'crew');
    case 'waitlisted':
      return state('waitlisted', 'neutral', 'You\'re on the waitlist', 'Every spot is taken right now. If one opens, we\'ll email you your price. No card needed.', null);
    case 'price_pending': {
      const why = require('./taxAdded').stateOf(b);
      if (why) return state('price_pending', 'info', why.title, why.body, ['edit_details', 'price_again', 'use_address'].includes(why.action) ? 'you' : null);
      return b.reply_late_at
        ? state('reply_late', 'warn', `${crewName} is late with your price`, 'You can keep waiting, ask about another day, or close your request. You haven\'t reserved a spot and no card was used.', 'crew')
        : state('price_pending', 'info', 'Price requested', 'You haven\'t reserved a spot or added a card.', 'crew', b.reply_due_at, `${crewName} answers by`);
    }
    case 'price_offered':
      if (closing) return state('price_ready', 'neutral', `Your price was ${m(b.price_cents)}. Not reserved.`, 'This day isn\'t taking more homes. You pay nothing.', null);
      if (paid && !paid.open) return state('price_ready', 'good', `Your price is ${m(b.price_cents)}. Not reserved yet.`, paid.text, null, b.quote_expires_at, 'Price good until');
      return state('price_ready', 'good', `Your price is ${m(b.price_cents)}. Not reserved yet.`, `${b.tax_cents ? 'Including tax. ' : ''}${waiting ? `The day goes ahead with ${minimum}. If it falls short, you pay nothing.` : 'Reserve to take your spot. No payment today.'}`, 'you', b.quote_expires_at, 'Reserve by');
    case 'new_dates': {
      const why = { rain: 'Rain moved your visit', missed: 'A new time for your missed visit', blocked: 'Let\'s find another time', crew: 'The crew needs another time', unsure: `Your ${pilot.weekday(b.service_date)} visit can't take place` }[b.proposal?.reason] || 'New dates for your visit';
      const took = again.bankTook(b) ? `${again.tookText(b)} ` : '';
      if (!b.proposal?.dates?.length) return state('new_dates', 'warn', why, `${took || 'Nothing is held or charged. '}${crewName} can offer you another day at the same ${m(b.price_cents)}, or you can end it free. Without a new day your spot is released${took ? '' : ', and you pay nothing'}.`, 'crew', b.proposal?.deadline_at, 'Another day by');
      return state('new_dates', 'warn', why, `${b.proposal?.note ? `${again.theirs(b.proposal.note)} ` : ''}${took}Pick a date at the same ${m(b.price_cents)}, or cancel free. Without an answer your spot is released${took ? '' : ' and you pay nothing'}.`, 'you', b.proposal?.deadline_at, 'Pick a date by');
    }
    case 'booked':
      if (rules.asking(b)) return state('walk_up_asking', 'info', ...require('./walkUp').askingWords(b), b.hold_state === 'failed' ? 'you' : null);
      if (stopSeen(b)) return stopState(b, crewName, state);
      // Money that its bank took too early comes before all that is said of its card, its hold or its day. A missed visit says it in its own words.
      if (again.bankTook(b) && !b.started_at && !b.missed_at) return lookingInto(b, state);
      if (rules.skipped(b)) return state('skipped', 'warn', `${crewName} will try again today`, 'They went on to the next home for now. Tell them when the gate is ready, and they send a new arrival time. Nothing is charged.', 'you');
      if (awaitingReport(b, day)) return reportState(crewName, state);
      if (b.missed_at) return state('missed', 'warn', b.cant_get_in_at ? `${crewName} couldn't get in` : `${crewName} didn't make it`, `${again.nothing(b)} The crew can offer a new time, or you can cancel free.`, 'crew');
      if (again.asking(b)) return askingCard(b, state);
      if (lostHold(b, day, state)) return lostHold(b, day, state);
      if (b.hold_state === 'failed') return state('card_problem', 'warn', ...refusedHold(b), 'you', b.hold_fix_by, 'Update your card by');
      if (rules.betweenCards(b)) return state('confirmed', 'info', 'We\'re checking your new card', `The earlier hold is gone. We don't know yet whether ${m(rules.basePart(b).price_cents)} is held on ${cards.label(b)}, so we're asking your bank. Nothing was charged. We'll tell you if your card needs attention.`, null, rules.bankUntil(b, day), WAITS);
      if (rules.changingCard(b)) {
        return state('confirmed', 'info', 'We\'re changing your card', `Your bank hasn't confirmed yet that the hold of ${lostOn(b)} is gone. As soon as it does, we ask you to confirm ${cards.label(b.proposal.new_card)}. We never hold it on both, and nothing was charged.${again.lookedInto(b) ? ' Pantopus is looking into it too.' : ''}`, null, rules.bankUntil(b, day), WAITS);
      }
      if (rules.extraOpen(b)) return extraState(b, state);
      if (b.cant_get_in_at) return state('blocked', 'warn', `${crewName} can't get in`, 'Open the gate or tell them how to get in. If they can\'t, they\'ll offer you another time.', 'you');
      if (lateState(b, day, crewName, state)) return lateState(b, day, crewName, state);
      if (pilot.unsure(day, b.service_date)) return state('unsure', 'warn', pilot.unsureTitle(b.service_date), `You hear by ${pilot.noonBefore(b.service_date)}. Your visit stays yours until then, and nothing is charged.`, null);
      if (waiting) return state('reserved', 'info', 'Your spot is reserved', `The day goes ahead with ${minimum}. We'll tell you either way. ${soFar(b, day)}`, null);
      if (b.hold_state === 'placed') return state('ready', 'good', 'Ready for your visit', `${isHolding(b)} ${notCharged(b)}.`, null);
      return state('confirmed', 'good', 'Your visit is confirmed', `${crewName} is coming. We'll hold ${m(rules.basePart(b).price_cents)} on ${cards.label(b)} ${rules.holdWords(day)} before, and charge it after the work.`, null);
    case 'on_the_way':
      if (stopSeen(b)) return stopState(b, crewName, state);
      if (again.bankTook(b) && !b.started_at && !b.missed_at) return lookingInto(b, state);
      if (rules.extraOpen(b)) return extraState(b, state);
      if (b.started_at) return state('working', 'good', `${crewName} is working at your home`, 'You\'ll get photos and a summary when it\'s done.', 'crew');
      if (again.asking(b)) return askingCard(b, state);
      if (lostHold(b, day, state)) return lostHold(b, day, state);
      if (b.cant_get_in_at) return state('blocked', 'warn', `${crewName} can't get in`, 'Open the gate or tell them how to get in. If they can\'t, they\'ll offer you another time.', 'you');
      if (awaitingReport(b, day)) return reportState(crewName, state);
      if (lateState(b, day, crewName, state)) return lateState(b, day, crewName, state);
      if (b.proposal?.route?.here_at) return state('here', 'good', `${crewName} is outside`, 'They\'re at your home. If a gate is locked, open it or tell them how to get in.', null);
      return state('on_the_way', 'good', `${crewName} is on the way`, `Expected ${rules.formatInstantWindow(b.eta_start, b.eta_end, day.timezone)}.`, null);
    case 'done':
      if (b.problem_status === 'open') return problemState(b, day, state, pausedText(b));
      if (require('./debits').cantAsk(b.bank_debit)) return state('bank_pays', 'warn', 'Your bank account can\'t pay this visit', 'Nothing is charged. Go back to your card, and it pays for the work.', 'you');
      if (require('./debits').waiting(b.bank_debit)) return state('bank_pays', 'info', 'Your payment is waiting', "Your card won't be charged while the bank payment waits.", null);
      if (require('./debits').waitsForStaff(b.bank_debit)) return state('bank_pays', 'info', 'Your bank took its payment back', 'Nothing is charged right now. Pantopus looks at it and writes to you.', null);
      if (require('./debits').busy(b.bank_debit)) return state('bank_pays', 'info', 'Your bank payment is on its way', `${m(b.bank_debit.cents)} from ${cards.label({ card_brand: b.bank_debit.bank_name, card_last4: b.bank_debit.bank_last4 })}. That can take until ${rules.formatDay(b.bank_debit.expected_on)}. Your card isn't charged meanwhile.`, null);
      if (again.checking(b)) { const said = again.household(b, crewName); return state('review', 'info', said.title, said.body, null); }
      if (!b.charge_due_at) return state('review', 'info', `${crewName} reported the work done`, 'Take a look at the photos. Nothing is charged before you had 24 hours for it. If something\'s wrong, tell us.', 'you');
      if (!again.chargesItself(b)) return state('review', 'info', `${crewName} reported the work done`, again.LOOK, 'you');
      return state('review', 'info', `${crewName} reported the work done`, `Take a look. If it's right, you don't have to do anything. If something's wrong, tell us before the ${m(b.price_cents)} charge.`, 'you', b.charge_due_at, `${m(b.price_cents)} will be charged`);
    case 'payment_failed':
      if (b.problem_status === 'open') return problemState(b, day, state, pausedText(b));
      { const said = again.household(b, crewName, b.holds_gone === true); return state('payment_failed', again.checking(b) ? 'info' : 'warn', said.title, said.body, again.checking(b) ? null : 'you'); }
      return state('payment_failed', 'warn', 'Your card didn\'t go through', `The work is done and ${m(rules.dueCents(b))} is due. Use another card to pay ${crewName}.`, 'you');
    case 'paid':
      if (b.problem_status === 'open') return problemState(b, day, state, 'The crew\'s payout is on hold.');
      if (require('./giveBack').pending(b)) return problemState(b, day, state, '');
      return state('paid', 'good', `Paid ${rules.formatReceipt(b.price_cents)}`, b.refunded_cents ? `${rules.formatReceipt(b.refunded_cents)} of it was refunded.` : 'Your receipt is ready.', null);
    case 'refunded':
      return state('refunded', 'neutral', `Refunded ${rules.formatReceipt(b.refunded_cents)}`, `All of it went back to your ${rules.backTo(b)}. Your bank can take a few days to show it.`, null);
    case 'declined':
      return state('declined', 'neutral', `${crewName} can't take your home this time`, `${b.cancel_reason ? `${again.theirs(b.cancel_reason)} ` : ''}${again.owes(b)}`, null);
    default:
      if (rules.doneFree(b)) return state('refunded', again.bankTook(b) ? 'warn' : 'good', again.bankTook(b) ? 'The work is done' : 'The work is done. You pay nothing.', `${endedText(b, again.theirs)} ${again.nothing(b)}`, null);
      return state('cancelled', 'neutral', 'Your visit was cancelled', `${endedText(b, again.theirs)} ${again.owes(b)}`, null);
  }
}

/** The visit's hours ended an hour ago or more, nobody tapped Start, and nothing was reported: until midnight, nobody calls it missed. */
const awaitingReport = (b, day) => rules.ON_ROUTE.includes(b.status) && Boolean(day.confirmed_at) && !b.started_at && !b.missed_at && !b.cant_get_in_at && !rules.skipped(b) && b.hold_state !== 'failed' && !rules.extraOpen(b)
  && rules.localInstant(b.service_date, b.window_end, day.timezone).plus({ hours: 1 }) <= DateTime.now();
/** What a lost hold was for: the visit without extra work that is held apart, unless that goes with it. */
const lostCents = (b) => (b.proposal?.letting_go?.also ? b.price_cents : rules.basePart(b).price_cents);
/** The same with its card, or with each of them where all of it goes. */
const lostOn = (b) => (b.proposal?.letting_go?.also ? sumsOnCards(b) : `${m(lostCents(b))} on ${cards.label(b)}`);
/** What its card does before a trip is sure. One that is decided by cards that hold has them held before that. */
const soFar = (b, day) => (again.asksBank(b) ? again.nothing(b)
  : b.hold_state === 'placed' ? `${isHolding(b)} ${notCharged(b)}, and if too few homes are in, the hold ends.`
    : rules.byHeldCards(day) ? 'Nothing is held or charged yet.' : 'No charge or hold today.');
/** Before the work, a card that doesn't hold: [title, body]. Its bank may only be waiting for the home. Beside extra work that is held apart nobody says that nothing is held. */
function refusedHold(b) {
  const sum = m(rules.basePart(b).price_cents);
  if (b.hold_failure === 'authentication_required') return ['Your bank wants your approval', `Your bank only lets us hold ${sum} on ${cards.label(b)} once you approve it with them. Until then it isn't held, and nothing was charged. Approve it, or use another card, to keep your visit.`];
  const none = rules.extraHolds(b).some((hold) => !hold.paid) ? '' : 'Nothing is held now. ';
  return ['Your card needs attention', `${none}Add a card to keep your visit. The ${sum} hold on ${cards.label(b)} didn't go through, and nothing was charged.`];
}
/** For the moment its bank is asked. After a card that failed, this one takes its place. */
const askingCard = (b, state) => state('confirmed', 'info', b.hold_state === 'failed' ? 'Your card is being changed' : 'Your card is being checked', 'This takes a moment. You don\'t have to do anything.', null);
/** While its bank says nothing about a change of cards, beside the time until which its place is kept (rules.bankUntil). */
const WAITS = 'Your spot waits for your bank until';
/** Before the work, its hold is lost: first the bank is asked whether anything of it stands, then the household confirms its card again. */
function lostHold(b, day, state) {
  const sum = m(lostCents(b));
  if (rules.unknownCard(b)) {
    return state('card_problem', 'info', 'We\'re checking your new card', `We don't know yet whether ${m(rules.basePart(b).price_cents)} is held on ${cards.label(b)}. We're asking your bank what it did. Please don't try again yet.${again.lookedInto(b) ? ' Pantopus is looking into it too.' : ''}`, null, rules.bankUntil(b, day), WAITS);
  }
  // Its day was decided before its bank had answered (./money.js, notCounted).
  if (b.hold_state === 'failed' && b.proposal?.letting_go) {
    return state('card_problem', 'info', 'We\'re changing your card', `Your bank hasn't confirmed yet that the hold of ${lostOn(b)} is gone, so we can't count on it and haven't asked ${b.proposal.new_card ? cards.label(b.proposal.new_card) : 'another card'}. ${again.lookedInto(b) ? 'Pantopus is looking into it.' : 'We go on asking your bank. Nothing was charged.'}`, null, rules.bankUntil(b, day), WAITS);
  }
  const { NO_TOTAL, hasNoTotal, newTotalText } = require('./taxAdded');
  if (hasNoTotal(b)) return state('card_problem', 'info', NO_TOTAL.title, NO_TOTAL.body, null);
  const anew = newTotalText(b);
  if (anew) return state('card_problem', 'warn', anew.title, anew.body, 'you', b.hold_fix_by, 'Agree by');
  if (b.hold_state === 'failed' && b.hold_failure === again.CONFIRM) return state('card_problem', 'warn', 'Please confirm your new card', `The earlier hold is gone, and nothing was charged. Confirm that we hold ${sum} on ${cards.label(b)} to keep your spot.`, 'you', b.hold_fix_by, 'Confirm your card by');
  if (b.hold_state === 'failed' && b.hold_failure === again.LOST) return state('card_problem', 'warn', 'Please confirm your card again', `We couldn't keep the hold of ${sum} on ${cards.label(b)}. Nothing was charged. Confirm your card to keep your spot.`, 'you', b.hold_fix_by, 'Confirm your card by');
  if (b.hold_state === 'placed' && again.lookedInto(b) && b.proposal.letting_go.lost) return lookingInto(b, state);
  return b.hold_state === 'placed' && b.proposal?.letting_go?.lost ? checkingHold(b, state) : null;
}
const lookingInto = (b, state) => state('confirmed', 'warn', 'We\'re looking into the hold on your card', again.bankTook(b) ? again.tookText(b) : `Something about the hold of ${lostOn(b)} doesn't match, and Pantopus is looking into it. No other card is asked meanwhile. You don't have to do anything.`, null);
const checkingHold = (b, state) => state('confirmed', 'info', 'We\'re checking the hold on your card', `We couldn't confirm the hold of ${lostOn(b)}, so we're asking your bank. You don't have to do anything yet.`, null);
/** A late crew, for its home: asked, or it can't come any more. Null when neither holds. For apps that show no questions of their own too. */
function lateState(b, day, crewName, state) {
  const late = require('./late');
  const agreed = rules.formatWindow(b.window_start, b.window_end);
  if (late.live(b)) {
    const { offer, due_at: due } = late.askOf(b);
    return state('late_asked', 'warn', `${crewName} asks to come ${rules.formatWindow(offer.window_start, offer.window_end)}`, `${late.lateOr({ offer })} Nothing changes unless you say yes: without an answer your visit stays ${agreed}.`, 'you', due, 'Answer by');
  }
  return b.proposal?.cant_reach ? state('late', 'warn', `${crewName} may not make it today`, `They're running late and can't come ${agreed} any more. They'll offer you another day, and your visit moves only if you say yes. You can also end it free.`, 'crew') : null;
}
const reportState = (crewName, state) => state('waiting_report', 'info', `Waiting to hear from ${crewName}`, 'Your visit\'s time has passed. If the work is done, they send photos by midnight and you get 24 hours to look. Nothing has been charged. If nobody came, tell us.', 'crew');
/** A stop this household is told of: not a wrong address before its own visit began. */
const stopSeen = (b) => rules.stopped(b) && !(b.proposal.stop.reason === 'wrong_home' && !b.started_at);
const stopState = (b, crewName, state) => state('stopped', 'warn', b.started_at ? `${crewName} stopped before finishing` : `${crewName} can't start yet`,
  `${require('./stops').REASONS[b.proposal.stop.reason].home} ${b.started_at ? 'Nothing is charged until you agree on what was done.' : 'Nothing is charged. They can start later, or offer you another time.'}`, 'crew');
const extraState = (b, state) => state('extra', 'warn', 'Extra work proposed', `${again.theirs(rules.inLine(b.extra.description))}, ${m(b.extra.amount_cents)} more${b.extra.minutes ? ` and about ${b.extra.minutes} more minutes` : ''}. Your original ${m(b.price_cents)} agreement stands unless you approve.`, 'you', rules.extraExpiresAt(b.extra), 'Answer by');
/** Of its money while a report is open: a payment whose bank hasn't answered isn't paused. */
const pausedText = (b) => (again.silent(b) && !again.bankTook(b) && !again.asksBank(b) ? again.SILENT_CASE : 'The charge is paused.');
/** A reported problem, for its household: whose move it is now. */
function problemState(b, day, state, paused) {
  const said = problemWords(b, day, state, paused);
  if (!said.deadline_at || !rules.caseOverdue(b)) return said;
  return { ...said, deadline_at: null, deadline_line: null, body: `${said.body} ${/^We'll/.test(said.deadline_line) ? rules.OVERDUE.ours : rules.OVERDUE.theirs}` };
}
function problemWords(b, day, state, paused) {
  const onItsWay = require('./giveBack').text(b, 'household');
  if (onItsWay) return state('refunding', 'info', require('./giveBack').looked(b) ? 'Pantopus is looking at your refund' : 'Your money is on its way back', onItsWay, null);
  const { offer, return: visit } = b.proposal?.case || {};
  const late = rules.lateReport(b) && offer?.status !== 'open' && !visit;
  const at = (v) => `${rules.formatDay(v.date)}, ${rules.formatWindow(v.window_start, v.window_end)}`;
  const theirs = (title, body) => state('problem', 'warn', title, `${body} ${paused}`, 'you', b.problem_due_at, 'Pantopus support steps in by');
  if (visit?.status === 'reported') return theirs('The crew came back and finished', 'Take a look, and say if it\'s right now.');
  if (visit?.status === 'booked') return state('problem', 'info', `The crew comes back ${at(visit)}`, `${pilot.unsure(day, visit.date) ? `${pilot.unsureText(visit.date)} ` : ''}${paused}`, 'crew');
  if (offer?.status === 'open') return offer.kind === 'finish' ? theirs('The crew offers to come back', `${at(offer)}.`) : theirs(offer.total_cents ? `The crew offers ${rules.formatReceipt(offer.total_cents)}` : 'The crew offers to take the whole price off', 'Accept it, decline it, or ask us for help.');
  if (b.proposal?.case?.stopped && !visit && offer?.status !== 'open') return state('problem', 'warn', 'The crew stopped before finishing', 'You agree with them on a price for what was done. Until then nothing is charged. You can ask us for help at any time.', 'crew', b.problem_due_at, 'Pantopus support steps in by');
  if (late) return state('problem', 'warn', 'The crew sent its report late', 'It came after midnight, with no start time, so Pantopus is checking it. Nothing is charged unless you say it looks good.', 'you', b.problem_due_at, 'We\'ll answer by');
  const { with_support_at: asked, appeals } = b.proposal?.case || {};
  if (b.proposal?.case?.after_report && !b.problem_note && !asked && !appeals) return state('problem', 'info', 'Pantopus is checking something with your crew', `${b.proposal.case.incident === 'we_broke' ? 'Something was damaged, and the crew reported it. ' : ''}Nothing is charged until that is done.`, 'pantopus');
  if (asked || appeals) return state('problem', 'warn', 'Pantopus support has your report', paused, 'pantopus', b.problem_due_at, 'We\'ll answer by');
  if (!b.problem_note && !b.problem_photo_paths?.length) return state('problem', 'warn', 'You reported a problem', `${paused} Say what is wrong, so the crew can put it right.`, 'you', b.problem_due_at, 'Pantopus support steps in by');
  return state('problem', 'warn', 'The crew has your report', `${paused} They can come back, offer a lower price or explain. You can ask us for help at any time.`, 'crew', b.problem_due_at, 'Pantopus support steps in by');
}
/** The same, for the crew. */
function crewProblem(b, day, state, line, canEdit) {
  if (require('./giveBack').pending(b)) return state('reported', require('./giveBack').looked(b) ? 'Pantopus checks the refund' : 'Refund on its way', 'info', 'You agreed on this. The report closes once the household has its money.');
  const { offer, return: visit } = b.proposal?.case || {};
  if (visit?.status === 'booked') return state('ready', 'Come back', 'warn', `${rules.formatDay(visit.date)}, ${rules.formatWindow(visit.window_start, visit.window_end)}. ${pilot.unsure(day, visit.date) ? `${pilot.unsureText(visit.date)} ` : ''}${line}`);
  if (offer?.status === 'checking') return state('reported', 'Pantopus checks the day', 'info', line);
  if (visit?.status === 'reported' || offer?.status === 'open') return state('reported', 'Waiting for their answer', 'info', line);
  if (b.proposal?.case?.stopped) return state('needs_reply', 'Stopped', 'warn', `${canEdit ? 'Offer a price for what was done.' : 'Your manager offers a price for what was done.'} ${line}`);
  if (rules.lateReport(b)) return state('reported', 'Late report', 'warn', 'Pantopus looks at it before anyone is charged.');
  return require('./reported').home(b, day, state, line);
}

/** Stopped work, for its crew: what comes next for whoever reads it. Only those who set prices offer one. */
function stoppedLine(b, canEdit) {
  const { REASONS, uncleared } = require('./stops');
  const { reason, report } = b.proposal.stop;
  const next = !b.started_at ? 'Nothing has started here.' : report ? 'What was done is noted.' : 'Say what was done.';
  const then = uncleared(b) ? ' Pantopus support answers first.' : !b.started_at ? '' : canEdit ? ' Then offer a price for it.' : ' Your manager offers a price for it.';
  return `${REASONS[reason].crew}. ${next}${then}`;
}

/** What a household can do now, most useful first. */
function householdActions(b, day, { near = false, taking = false, reserving = true, reportable = false } = {}) {
  const out = [];
  const leave = act('leave', 'Cancel free', 'quiet');
  if (b.status === 'question' && taking) out.push(act('check_price', 'Check my price', 'primary'));
  if (b.status === 'waitlisted') out.push(act('leave', 'Leave the waitlist', 'quiet'));
  if (b.status === 'price_pending') {
    const why = require('./taxAdded').stateOf(b);
    if (why?.action === 'price_again') out.push(act('price_again', 'Try again', 'primary'));
    // Nobody asks by itself whether that is known by now.
    if (why?.action === 'message_crew') out.push(act('price_again', 'Check again'));
    if (why?.key === 'address_corrected' && taking) out.push(act('use_address', 'Use this address', 'primary'));
    const edit = { address_corrected: ['Fix it myself'], address_unclear: ['Fix my address', 'primary'] }[why?.key] || ['Change my details'];
    out.push(...(taking ? [act('edit_details', ...edit)] : []), ...(b.reply_late_at ? [act('ask_another_day', 'Ask about another day')] : []), act('leave', 'Withdraw request', 'quiet'));
  }
  if (b.status === 'price_offered') out.push(...(taking ? [...(reserving ? [act('reserve', `Review and reserve for ${m(b.price_cents)}`, 'primary')] : []), act('edit_details', 'Change my details')] : []), act('leave', 'Decline', 'quiet'));
  if (b.status === 'new_dates') out.push(...(b.proposal?.dates?.length ? [act('pick_date', 'Pick a date', 'primary'), act('cancel_dates', 'None of these, cancel free', 'quiet')] : [act('cancel_dates', 'End it free', 'quiet')]));
  // At the truck, while its card is asked: nothing of a visit, for there is none.
  if (rules.asking(b)) return [...(b.hold_state === 'failed' ? [act('fix_card', 'Try another card', 'primary')] : []), leave];
  if (rules.ON_ROUTE.includes(b.status)) {
    if (b.hold_state === 'failed' && b.hold_failure !== again.ROOM && !again.asking(b) && !rules.waitsForBank(b)) out.push(act('fix_card', b.hold_failure === again.TOTAL ? 'See the new total' : [again.LOST, again.CONFIRM].includes(b.hold_failure) ? 'Confirm my card' : 'Update my card', 'primary'));
    if (rules.extraOpen(b)) out.push(act('approve_extra', `Approve new total of ${m(b.extra.total_cents)}`, 'primary'), act('decline_extra', 'Keep the original'), ...(b.hold_state !== 'failed' && b.status === 'booked' && !b.started_at && !b.proposal?.letting_go && !rules.betweenCards(b) && !again.asking(b) ? [act('fix_card', 'Use another card', 'quiet')] : []));
    if (near && !b.started_at && !b.missed_at && !b.gate_ready_at) out.push(act('gate_ready', 'Gate is ready', b.cant_get_in_at ? 'primary' : 'secondary'));
    if (!b.started_at && !b.missed_at && !rules.extraOpen(b)) out.push(act('access', b.access_note ? 'Edit access instructions' : 'Add access instructions', b.access_note || out.some((a) => a.style === 'primary') ? 'secondary' : 'primary'));
    if (!b.started_at) out.push(leave);
  }
  if (b.status === 'done' && !require('./debits').pausesCard(b) && !again.checking(b) && (b.problem_status !== 'open' || rules.lateReport(b))) out.push(act('looks_good', `Looks good, pay ${m(b.price_cents)}`, 'primary'));
  if (b.status === 'payment_failed' && b.problem_status !== 'open' && !again.checking(b)) out.push(act('fix_card', again.waits(b) || again.bankAsks(b) ? 'Review and pay' : 'Pay with another card', 'primary'));
  if (['paid', 'refunded'].includes(b.status)) out.push(act('receipt', 'Open card receipt'));
  if (b.problem_status === 'open') out.push(act('add_to_report', 'Add a note or photo'));
  else if (reportable && !b.missed_at) out.push(act('report', 'Something\'s wrong', b.status === 'done' ? 'secondary' : 'quiet'));
  return b.bank_debit?.hidden ? out.filter(a => ['report', 'add_to_report', 'gate_ready', 'access', 'leave'].includes(a.key)) : out;
}

/** The crew set this price itself, for this home (not from its list). */
const isOwnQuote = (b) => (b.line_items || []).some((item) => item.kind === 'quote');

/** A home's own question for another day that its crew hasn't answered, or null. */
const askedDay = (b) => { const { live, askOf } = require('./askDate'); return live(b) && askOf(b).state === 'open' ? askOf(b) : null; };

/** For Pantopus's staff alone: what is wrong with a home's card, or null. The crew reads only that it isn't on the route yet. */
function cardForStaff(b, day, state) {
  const at = (iso) => rules.formatDeadline(iso, day.timezone);
  const checked = (looked) => state('waiting', 'Card is being checked', 'warn', `${looked ? 'Pantopus is looking into it.' : 'We\'re asking its bank.'} Go on to the next home meanwhile.`);
  if (b.proposal?.letting_go?.lost) return checked(again.lookedInto(b));
  // A new card was asked after the one that was refused, and nobody knows how that ended.
  if (rules.unknownCard(b)) return checked(again.lookedInto(b));
  if (b.hold_state === 'failed' && b.hold_failure === again.ROOM) return state('waiting', 'No room for its new total', 'warn', `Off the route. It ends ${at(b.hold_fix_by)} without room.`, b.hold_fix_by);
  if (b.hold_state === 'failed' && b.hold_failure === again.TOTAL) return state('waiting', 'Has to agree to its new total', 'warn', `Off the route. Agrees by ${at(b.hold_fix_by)}`, b.hold_fix_by);
  if (b.hold_state === 'failed') return state('waiting', 'Card needs attention', 'warn', b.status === 'booked' ? `Off the route. Fixes its card by ${at(b.hold_fix_by)}` : 'Off the route until it is fixed.', b.hold_fix_by);
  return b.status === 'booked' && (rules.changingCard(b) || (rules.betweenCards(b) && !again.asking(b))) ? checked(again.bankTook(b)) : null;
}

/** A home on the crew's list: its group, its chip and one line. `money` false: whoever reads it may not see amounts. `staff`: read by Pantopus, with what is wrong with a card. */
function crewHome(b, day, { needsReply = false, money = true, canEdit = true, staff = false } = {}) {
  const at = (iso) => rules.formatDeadline(iso, day.timezone);
  const state = (group, label, tone, line = null, deadline = null) => ({ group, label, tone, line: again.truly(b, line, 'crew', [day.title]), deadline_at: deadline });
  const asked = needsReply ? 'Wrote to you' : null;
  const { NOT_YET, keepsText } = require('./sure');
  const off = !rules.ON_ROUTE.includes(b.status) ? null : staff ? cardForStaff(b, day, state) : rules.offRoute(b) ? state('reserved', NOT_YET, 'warn', canEdit ? keepsText(b, day) : null) : null;
  switch (b.status) {
    case 'question': return state(needsReply ? 'needs_reply' : 'waiting', needsReply ? 'Question' : 'Answered', needsReply ? 'warn' : 'neutral', needsReply ? 'Asked a question. No price or spot yet.' : 'Hasn\'t asked for a price.');
    case 'waitlisted': return state('waitlist', 'Waitlist', 'neutral', 'Gets a price if a spot opens.');
    case 'price_pending': if (require('./taxAdded').waits(b)) return state('waiting', 'Waiting for its total', 'info', 'We can\'t confirm the sales tax at its address yet. You don\'t have to do anything.');
      return state('needs_reply', 'Needs a quote', 'warn', b.reply_late_at ? 'Your time to answer has passed.' : `Answer by ${at(b.reply_due_at)}`, b.reply_due_at);
    case 'price_offered': return state(needsReply ? 'needs_reply' : 'waiting', needsReply ? 'Question' : isOwnQuote(b) ? 'Quote sent' : 'Has its price', needsReply ? 'warn' : 'info', `${money ? `${m(b.price_cents)}, good` : 'Good'} until ${at(b.quote_expires_at)}`, b.quote_expires_at);
    case 'new_dates':
      if (!b.proposal?.dates?.length) return state('needs_reply', 'Needs another day', 'warn', `Offer it another day by ${at(b.proposal?.deadline_at)}, or it ends free.`, b.proposal?.deadline_at);
      return state('waiting', 'Picking a date', 'warn', `Answers by ${at(b.proposal?.deadline_at)}`, b.proposal?.deadline_at);
    case 'booked':
      if (rules.stopped(b)) return state('needs_reply', 'Stopped', 'warn', stoppedLine(b, canEdit));
      if (b.missed_at) return state('needs_reply', b.cant_get_in_at ? 'Blocked' : 'Missed', 'warn', 'Offer a new time, or release this home.');
      if (off) return off;
      if (rules.extraOpen(b)) return state('ready', 'Deciding on extra', 'warn', `${again.theirs(rules.inLine(b.extra.description))}${money ? `, ${m(b.extra.amount_cents)}` : ''}. They have until ${rules.formatTime(rules.extraExpiresAt(b.extra), day.timezone)}.`, rules.extraExpiresAt(b.extra));
      if (rules.skipped(b)) return state('ready', 'Skipped for now', 'warn', 'At the end of today\'s route until there is a way in. The card hold stays.');
      if (!b.started_at && require('./late').live(b)) return state('waiting', `Asked about ${b.proposal.late_ask.offer?.early ? 'an earlier' : 'a later'} time`, 'warn', `Answers by ${at(b.proposal.late_ask.due_at)}`, b.proposal.late_ask.due_at);
      if (!b.started_at && b.proposal?.cant_reach) return state('needs_reply', 'Can\'t be reached today', 'warn', 'Offer another time. It stays as it is until it says yes.');
      if (b.cant_get_in_at) return state('ready', 'Can\'t get in', 'warn', 'We asked the household.');
      // It waits for the crew as a price does. Once the crew has answered, it is the home's turn.
      if (askedDay(b)) return state('needs_reply', 'Asks for another day', 'warn', `Answer by ${at(askedDay(b).due_at)}. Its visit stays as it is until then.`, askedDay(b).due_at);
      if (needsReply) return state('needs_reply', 'Question', 'warn', asked);
      if (pilot.unsure(day, b.service_date)) return state('reserved', 'Not sure yet', 'warn', pilot.unsureText(b.service_date));
      if (!day.confirmed_at) return state('reserved', 'Reserved', 'info');
      return b.hold_state === 'placed' ? state('ready', b.gate_ready_at ? 'Gate is ready' : 'Ready', 'good', 'Card hold placed.') : state('reserved', 'Reserved', 'good', again.asking(b) ? null : `Card hold is placed ${rules.holdWords(day)} before.`);
    case 'on_the_way':
      if (rules.stopped(b)) return state('needs_reply', 'Stopped', 'warn', stoppedLine(b, canEdit));
      if (off) return off;
      if (rules.extraOpen(b)) return state('ready', 'Deciding on extra', 'warn', `${again.theirs(rules.inLine(b.extra.description))}${money ? `, ${m(b.extra.amount_cents)}` : ''}. They have until ${rules.formatTime(rules.extraExpiresAt(b.extra), day.timezone)}.`, rules.extraExpiresAt(b.extra));
      if (b.started_at) return state('ready', 'Working', 'good', null);
      if (rules.skipped(b)) return state('ready', 'Skipped for now', 'warn', 'At the end of today\'s route until there is a way in. The card hold stays.');
      if (!b.started_at && require('./late').live(b)) return state('waiting', `Asked about ${b.proposal.late_ask.offer?.early ? 'an earlier' : 'a later'} time`, 'warn', `Answers by ${at(b.proposal.late_ask.due_at)}`, b.proposal.late_ask.due_at);
      if (!b.started_at && b.proposal?.cant_reach) return state('needs_reply', 'Can\'t be reached today', 'warn', 'Offer another time. It stays as it is until it says yes.');
      if (b.cant_get_in_at) return state('ready', 'Can\'t get in', 'warn', 'We asked the household.');
      return state('ready', b.gate_ready_at ? 'Gate is ready' : 'On the way', 'good', `Told ${rules.formatInstantWindow(b.eta_start, b.eta_end, day.timezone)}`);
    case 'done':
      if (b.problem_status === 'open') return crewProblem(b, day, state, 'Payment is paused for this home only.', canEdit);
      if (require('./debits').waiting(b.bank_debit)) return state('reported', 'Payment is waiting', 'info', 'The bank payment has not gone through yet.');
      if (require('./debits').waitsForStaff(b.bank_debit)) return state('reported', 'Payment is looked at', 'info', 'The household\'s bank payment didn\'t stay. Pantopus is looking at it.');
      if (require('./debits').busy(b.bank_debit)) return state('reported', 'Payment on its way', 'info', `From the household's bank, until ${rules.formatDay(b.bank_debit.expected_on)}. It counts once it has arrived.`);
      if (!b.charge_due_at) return state('reported', 'In review', 'info', 'We\'re telling the household. Its 24 hours to look start then.');
      if (!again.chargesItself(b)) return state('reported', 'In review', 'info', 'Payment comes after the household has looked.');
      return state('reported', 'In review', 'info', `Charged ${at(b.charge_due_at)}, or sooner if they confirm.`, b.charge_due_at);
    case 'payment_failed': return state('reported', again.CREW.title, 'info', again.CREW.body);
    case 'paid': return b.problem_status === 'open' ? crewProblem(b, day, state, money ? 'Your payout for this home is on hold.' : 'The household has paid.', canEdit)
      : state('reported', b.refunded_cents ? 'Partly refunded' : 'Paid', 'good', null);
    case 'refunded': return state('reported', 'Refunded', 'neutral', null);
    case 'declined': return state('ended', 'You declined', 'neutral', null);
    default:
      if (rules.doneFree(b)) return state('reported', 'Done, no charge', 'neutral', b.cancel_reason === 'waived' ? 'Pantopus support cancelled the charge.' : 'You took the whole price off.');
      return state('ended', { household: 'Left', crew: 'Released', operator: 'Cancelled', system: 'Closed' }[b.cancelled_by] || 'Closed', 'neutral', null);
  }
}

/** What the crew can do for one home now. */
function crewActions(b, day, { canEdit, today }) {
  const out = [];
  const edit = (...list) => { if (canEdit) out.push(...list); };
  const added = require('./taxAdded').itemOf(b);
  if (added && ['price_pending', 'price_offered'].includes(b.status)) edit(act('decline', 'Can\'t take this home', 'quiet'));
  else if (b.status === 'price_pending') edit(act('quote', 'Send a private quote', 'primary'), ...(asks.may(b, 'photo') ? [act('ask_photo', 'Ask for one more photo')] : []), ...(asks.may(b, 'address') ? [act('ask_address', 'Ask to see the address')] : []), act('decline', 'Can\'t take this home', 'quiet'));
  else if (b.status === 'price_offered') edit(act('quote', 'Change the quote'), act('decline', 'Can\'t take this home', 'quiet'));
  if (['question', 'waitlisted'].includes(b.status)) edit(act('decline', b.status === 'question' ? 'Close this question' : 'Can\'t take this home', 'quiet'));
  if (rules.ON_ROUTE.includes(b.status)) {
    if (rules.stopped(b)) {
      const { urgent } = require('./stops').REASONS[b.proposal.stop.reason];
      if (b.started_at) out.push(act('stop_report', b.proposal.stop.report ? 'Change what was done' : 'Say what was done', b.proposal.stop.report ? 'secondary' : 'primary'));
      if (!urgent || b.proposal.stop.cleared_at) out.push(act('resume', 'Go on with the work'));
      if (!b.started_at) { out.push(act('new_time', 'Offer another time')); edit(act('release', 'Release this home', 'quiet')); }
      return out;
    }
    const holds = !rules.offRoute(b) && day.confirmed_at && !b.missed_at;
    if (today && holds) {
      if (rules.skipped(b)) out.push(act('access_restored', 'There\'s a way in now', 'primary'));
      else if (!b.started_at) out.push(act('on_the_way', b.status === 'on_the_way' ? 'Change arrival time' : 'On our way', b.status === 'on_the_way' ? 'secondary' : 'primary'), act('start', 'Start work', b.status === 'on_the_way' ? 'primary' : 'secondary'), ...(b.status === 'on_the_way' && !b.proposal?.route?.here_at ? [act('here', 'We\'re here')] : []), act('cant_get_in', 'Can\'t get in'), ...(b.cant_get_in_at ? [act('skip', 'Skip for now')] : []));
      if (b.started_at) out.push(act('done', 'Add photos and report done', 'primary'));
      // Start was never tapped: the work can be reported all the same, but not at a home the crew skipped until there is a way in.
      else if (!rules.skipped(b) && rules.localInstant(b.service_date, b.window_start, day.timezone) <= DateTime.now()) out.push(act('done', 'Report finished work', 'quiet'));
    }
    if ((today || b.started_at) && !b.missed_at) out.push(act('stop', b.started_at ? 'Stop work' : 'Report a problem', 'quiet'));
    if (!b.started_at && day.confirmed_at && b.service_date < rules.todayIn(day.timezone)) out.push(act('done', 'Send a late report', 'secondary'));
    if (rules.extraOpen(b)) out.push(act('withdraw_extra', 'Take back the extra work'));
    // From when the card holds the total. Whoever may not set a price tells someone who does.
    else if (holds && (b.hold_state === 'placed' || b.started_at) && !canEdit) out.push(act('extra_note', 'Tell a manager about extra work'));
    else if (holds && b.hold_state === 'placed' && pilot.setting.extras() && pilot.binds(day)) out.push(act('extra', 'Propose extra work'));
    if (!b.started_at) { out.push(act('new_time', 'Offer another time', b.missed_at ? 'primary' : 'secondary')); edit(act('release', 'Release this home', 'quiet')); }
  }
  if (b.status === 'new_dates') { out.push(b.proposal?.dates?.length ? act('new_time', 'Change the dates') : act('new_time', 'Offer another day', 'primary')); edit(act('release', 'Release this home', 'quiet')); }
  return out;
}

/** How many homes the crew has started or finished: calling off the day leaves those as they are. */
const worked = (rows) => rows.filter((b) => rules.workDone(b) || (b.started_at && rules.ON_ROUTE.includes(b.status))).length;
/** Homes calling off the day would still end. */
const callable = (rows) => rows.filter((b) => rules.LEAVABLE.includes(b.status) && !b.started_at).length;

/** What calling off the day does now, or null when there is nothing left to call off. */
function callOff(day, rows) {
  if (['cancelled', 'done'].includes(day.status) || (worked(rows) && !callable(rows))) return null;
  return worked(rows) ? 'Homes you haven\'t started hear now and pay nothing. Homes you started or finished stay as they are. This can\'t be undone.'
    : 'Every home hears now and pays nothing. This can\'t be undone.';
}

const OUTCOMES = { released: 'Closed by Pantopus support', resolved: 'Closed by Pantopus support', refunded: 'Pantopus support gave everything back', partial_refund: 'Pantopus support took money off' };
/** How a report ended, with support's own note. */
const outcomeText = (b, note) => {
  if (b.problem_status !== 'resolved') return null;
  if (b.proposal?.case?.closed_by === 'agreement') return 'Settled between you and the crew.';
  // Money that was charged goes back; before a charge there is less to pay, or nothing.
  const ended = b.problem_resolution === 'partial_refund' && b.refunded_cents ? 'Pantopus support gave money back'
    : b.problem_resolution === 'refunded' && b.status === 'cancelled' ? 'Pantopus support cancelled the charge' : OUTCOMES[b.problem_resolution] || OUTCOMES.resolved;
  return `${ended}${note ? `: ${note}` : '.'}`;
};

/** What another card does the moment it is given: pays finished work, takes over the hold, or waits for the hold to come. */
function cardChange(b) {
  if (require('./debits').pausesCard(b)) return 'Your card stays on file while your bank payment waits.';
  const total = rules.formatMoney(rules.basePart(b).price_cents);
  if (b.status === 'payment_failed') return `${rules.formatMoney(again.dueFor(b, b.price_cents))}, charged now for finished work.`;
  return b.hold_state === 'placed' || b.hold_state === 'failed' ? `${total}, held now, charged after the work.`
    : `${total}. The card is saved now, held a day or two before the visit and charged after the work.`;
}

/**
 * Where a whole day stands, for its crew. `opens` false: for somebody who opens none of its homes. Homes are counted then, and nothing tells that one
 * of them reported a problem or pays late. That homes aren't on the route yet, and how many, reads only who plans the day or sees its money (`canEdit`, `seesMoney`):
 * whoever works it has the stops that stand. Why they aren't reads only Pantopus (`staff`).
 */
function crewDay(day, rows, { onRoute = false, opens = true, canEdit = false, seesMoney = false, staff = false } = {}) {
  const committed = rows.filter((b) => require('./moved').holds(b, day)).length;
  const at = (iso) => rules.formatDeadline(iso, day.timezone);
  const state = (key, label, tone, title, body) => (opens ? require('./reported').onDay({ key, label, tone, title, body }, day, rows) : { key, label, tone, title, body });
  const served = opens ? (b) => ['paid', 'refunded'].includes(b.status) || rules.doneFree(b) : rules.workDone;
  if (day.status === 'draft') return state('draft', 'Draft', 'neutral', 'Not open yet', 'Check the offer, then open it for booking.');
  if (day.status === 'awaiting_crew') return state('awaiting_crew', 'Needs your OK', 'warn', 'Pantopus set this up for you', 'Check the date, homes, scope, price and fee. Nobody can open the link until you approve it.');
  if (day.status === 'pending_review') return state('pending_review', 'With Pantopus', 'info', 'Waiting for Pantopus', 'We check a crew\'s first days until its documents are verified. We\'ll tell you within a business day.');
  if (day.status === 'declined') return state('declined', 'Needs changes', 'warn', 'Pantopus asked for changes', day.review_note || 'Edit the day and open it again.');
  // Pantopus had nobody: never the crew's doing, and it reads so at once.
  const off = pilot.calledOff(day);
  const another = 'You can open another day, also in the same week if it\'s free.';
  // Not where money of a home whose work wasn't done was taken, went back or is still being asked about: that is for Pantopus to settle, and the crew isn't told of it here.
  // Whoever opens none of the homes reads nothing about it either way: also a sentence that is missing would tell them.
  const took = !opens || !rows.every((b) => again.untouched(b) || (rules.workDone(b) && !rules.doneFree(b)));
  const nobody = took ? '' : 'Nobody was charged. ';
  if (day.status === 'cancelled' && off && !worked(rows)) return state('cancelled', 'Cancelled', 'neutral', 'Pantopus had nobody for this day', `It couldn't take place. ${nobody}${another}`);
  if (day.status === 'cancelled') return day.cancel_reason === 'minimum_not_met'
    ? state('fell_through', 'Closed', 'neutral', 'Minimum not reached', took ? 'We told every home.' : 'We told every home, and nobody was charged.')
    : state('cancelled', 'Cancelled', 'neutral', 'This day was called off', `${day.cancelled_by === 'operator' && day.cancel_reason ? `${day.cancel_reason} ` : ''}${worked(rows) ? `Homes you had started or finished stay as they were.${took ? '' : ' Nobody else was charged.'}` : nobody}`.trim());
  if (day.status === 'done') return state('done', 'Done', 'good', 'This day is finished', `${count(rows.filter(served).length, 'home')} served.`);
  const without = rows.filter((b) => b.status === 'new_dates' && !b.proposal?.dates?.length).length;
  if (without) return state('moving', 'Needs another day', 'warn', `${count(without, 'home')} without a day`, `${off ? `Pantopus had nobody for ${rules.formatDay(day.service_date)}. ` : ''}Offer ${without === 1 ? 'it' : 'each of them'} another day. Nobody pays for the one that can\'t take place.`);
  if (off) {
    const waiting = rows.filter((b) => b.status === 'new_dates').length;
    return waiting ? state('moving', 'Moving', 'warn', `Waiting on ${count(waiting, 'home')}`, `Pantopus had nobody for ${rules.formatDay(day.service_date)}. That visit is off for them until they pick a date.`)
      : state('called_off', 'Called off', 'neutral', 'Pantopus had nobody for this day', `${committed ? `${count(committed, 'home')} moved to another day. ` : nobody}${another}`);
  }
  if (['open', 'in_progress'].includes(day.status) && pilot.unsure(day, day.service_date) && rows.some((b) => b.service_date === day.service_date && rules.ON_ROUTE.includes(b.status) && !b.started_at)) return state('unsure', 'Not sure yet', 'warn', pilot.unsureTitle(day.service_date), `You hear by ${pilot.noonBefore(day.service_date)}. Until then it takes no new homes.`);
  if (rows.some((b) => b.status === 'new_dates')) {
    const waiting = rows.filter((b) => b.status === 'new_dates').length;
    return state('moving', 'Moving', 'warn', `Waiting on ${count(waiting, 'home')}`, 'The original visit is off for them until they pick a date.');
  }
  // The title names the homes a crew can count on, as its button does (./sure.js); one that isn't on the route yet is said beside them.
  // A home that already moved to another date is no question for this day's title.
  const counts = canEdit || seesMoney || staff;
  const { fixing: refused, fixing_text: said } = counts ? require('./sure').sureHomes(day, rows.filter((b) => b.service_date === day.service_date), { staff }) : { fixing: 0, fixing_text: null };
  // Until when one can come back is that home's own.
  const fixing = canEdit || staff || !refused ? said : `${count(refused, 'home isn\'t', 'homes aren\'t')} on the route yet.`;
  // How many cards hold, beside homes that aren't on the route yet, would say what those are missing.
  const cards = staff || (counts && !refused);
  const sure = Math.max(0, committed - refused);
  const beside = fixing ? `${fixing} ` : '';
  if (!day.confirmed_at) {
    const more = Math.max(0, day.min_homes - committed);
    const bar = fixing ? { progress: { done: Math.min(sure, day.min_homes), of: day.min_homes } } : {};
    if (pilot.takesNone(day) && more) return { ...state('forming', 'Forming', 'warn', `${sure} of ${day.min_homes} homes committed`, `${beside}It takes no new homes. Go anyway at the same prices by ${at(day.decide_by)}, or it ends and nobody pays.`), ...bar };
    if (rules.byHeldCards(day)) {
      const held = rows.filter((b) => b.status === 'booked' && b.hold_state === 'placed' && !rules.notHeld(b)).length;
      const near = rules.hoursUntil(day.service_date, day.window_start, day.timezone) <= rules.holdHours(day);
      // What the bar under it counts: the same as its title.
      const progress = { done: Math.min(near && cards ? held : sure, day.min_homes), of: day.min_homes };
      return { ...state('forming', 'Forming', 'info', near && cards ? `${held} of ${day.min_homes} cards hold` : `${sure} of ${day.min_homes} homes committed`,
        `${near && (staff || !refused) ? '' : beside}Decided ${at(day.decide_by)}${!staff && refused ? '. ' : ', by cards that hold. '}${more ? `${count(more, 'more home')} needed. ` : ''}${near ? (!staff && refused ? '' : more ? 'No card is asked before enough homes are in. ' : 'A home whose card can\'t is asked in private to fix it. ') : `Cards are asked ${rules.holdHours(day)} hours before. `}Or go anyway at the same prices. If it falls short, nobody pays.`), progress };
    }
    return { ...state('forming', 'Forming', 'info', `${sure} of ${day.min_homes} homes committed`, `${beside}${count(more, 'more home')} needed by ${at(day.decide_by)}. Go anyway at the same prices, or wait. If it falls short, nobody pays.`), ...bar };
  }
  if (day.status === 'in_progress') {
    const still = rows.filter((b) => rules.ON_ROUTE.includes(b.status) && !b.missed_at);
    // Those that moved to another date only once the day's own are done.
    const todo = still.filter((b) => !require('./moved').later(b, day)).length || still.length;
    if (todo) return state('in_progress', 'Under way', 'good', onRoute ? 'You\'re on the route' : 'The crew is on the route', `${count(todo, 'home')} still to do.`);
    return !rows.some(rules.workDone)
      ? state('wrapping_up', 'No homes left', 'neutral', 'No homes left on the route', 'Nobody on this day is left to visit, and nobody is charged for work that wasn\'t done.')
      : state('wrapping_up', 'Work done', 'good', 'Every home is reported done', opens && rows.some((b) => b.status === 'done' && b.problem_status !== 'open')
        ? (rows.some(require('./debits').pausesCard)
          ? 'Households can review the work. Some payments are waiting.' : 'Each household has 24 hours to look before its card is charged.') : 'The route is finished.');
  }
  const left = require('./places').leftOf(day, committed);
  return state('open', 'Confirmed', 'good', sure ? `Confirmed with ${count(sure, 'home')}` : 'You\'re committed to this day',
    beside + (pilot.takesNone(day) ? 'It takes no new homes. Every reservation stands.' : left > 0 ? `${count(left, 'spot')} open. Every reservation stands, whoever else joins.` : 'The route is full. New homes join a waitlist.'));
}

/** One line of the private thread, for things that aren't messages. Null: not shown in the conversation. `money` false: no amounts. */
function threadLine(event, day, side, { money = true } = {}) {
  const you = side === 'household';
  const d = event.data || {};
  const the = you ? 'The crew' : 'You';
  const them = you ? 'You' : 'The household';
  switch (event.kind) {
    case 'quote_requested': return `${them} asked for a price.`;
    case 'quote_accepted': return `${them} accepted ${money ? m(d.total_cents) : 'the price'} and reserved.`;
    case 'extra_approved': return `${them} approved the extra work.${money ? ` New total ${m(d.total_cents)}.` : ''}`;
    case 'extra_declined': return `${them} kept the original agreement.`;
    case 'extra_expired': return d.why === 'no_time' ? 'There wasn\'t enough time left for the extra work. The original agreement stands.' : 'The time to answer passed. The original agreement stands.';
    case 'extra_withdrawn': return `${the} took back the extra work.`;
    case 'dates_offered':
      if (!d.dates.length) return 'The visit can\'t take place that day.';
      return `${the} offered ${d.dates.map((x) => rules.formatDay(x.date)).join(', ')}.`;
    case 'date_picked': return `${them} picked ${rules.formatDay(d.date)}.`;
    case 'date_asked': return `${them} asked for another day: ${require('./askDate').askedText(d.dates)}.${d.note ? ` ${d.note}` : ''}`;
    case 'date_agreed': return `${the} can come ${require('./askDate').timeText(d.to)}.`;
    case 'date_refused': return `${the} can't come another day. The visit stays as it is.${d.note ? ` ${d.note}` : ''}`;
    case 'date_kept': return `${them} kept the visit as it is.`;
    case 'other_day_moved': return `${them} moved the visit to ${rules.formatDay(d.to.date)}.`;
    case 'date_moved': return `The visit moved to ${require('./askDate').timeText(d.to)}.`;
    case 'date_waits': return `The visit is to move to ${require('./askDate').timeText(d.to)}. We're finishing it.`;
    case 'date_ask_ended': return d.by === 'bank' ? 'Moving the visit couldn\'t be finished in time. It stays as it is.' : d.by === 'household' ? `${them} took back the question about another day.` : 'The question about another day ended. The visit stays as it is.';
    case 'ask_sent': return d.kind === 'photo' ? `${the} asked for one more photo.${d.note ? ` ${d.note}` : ''}` : `${the} asked to see the address.`;
    case 'ask_answered': return d.answer === 'photo' ? `${them} sent a photo.` : `${them} said to quote without ${d.kind === 'photo' ? 'another photo' : 'the address'}.`;
    case 'late_asked': return `Crew asked to come ${rules.formatWindow(d.offer.window_start, d.offer.window_end)}.`;
    case 'late_accepted': return `${them} said yes to ${rules.formatWindow(d.offer.window_start, d.offer.window_end)}.`;
    case 'late_kept': return `${them} kept the agreed time.`;
    case 'late_unanswered': return `Nobody answered about coming ${d.offer?.early ? 'earlier' : 'later'}. The visit stays as agreed.`;
    case 'address_shared': return `${them} shared the address for this price.`;
    case 'address_closed': return `${them} stopped sharing the address.`;
    case 'work_stopped': return `${the} stopped work. ${require('./stops').REASONS[d.reason][you ? 'home' : 'crew']}${you || !d.note ? '' : ` ${d.note}`}`;
    case 'stop_reported': return `${the} said what was done.`;
    case 'work_resumed': return `${the} went on with the work.`;
    case 'stop_cleared': return `Pantopus support said that work may go on. ${d.note}`;
    case 'existing_damage': return `${the} noted damage that was there before: ${d.note}`;
    case 'crew_here': return `${the} ${you ? 'is' : 'are'} outside.`;
    case 'visit_skipped': return `${the} went on to the next home and will try again today.`;
    case 'access_restored': return `${the} can get in now.`;
    case 'gate_ready': return `${them} said the gate is ready.`;
    case 'cant_get_in': return `${the} couldn't get in: ${d.note}`;
    case 'on_the_way': return `${the} ${you ? 'is' : 'are'} on the way, expected ${rules.formatInstantWindow(d.eta_start, d.eta_end, day.timezone)}.`;
    case 'work_reported': return `${the} reported the work done.`;
    case 'photo_out': return `${event.actor_role === 'operator' ? 'Pantopus' : the} took a photo out of the report.${d.replaced ? ' Another one is in its place.' : ''}`;
    case 'household_confirmed': return `${them} said it looks good.`;
    case 'charged': return money ? `${m(d.amount_cents)} was charged${d.back_cents ? `, and ${m(d.back_cents)} of it went back` : ''}.` : null;
    case 'refunded': return money ? `${m(d.amount_cents)} was refunded.` : null;
    case 'problem_opened': return `${them} reported a problem${d.note ? `: ${d.note}` : '.'}`;
    case 'review_not_told': return 'The home couldn\'t be told that the work is done.';
    case 'review_sent_again': return d.arrived ? 'Staff sent the notice again, and it arrived.' : 'Staff sent the notice again. It didn\'t arrive.';
    case 'review_reached': return `Staff reached the home another way: ${d.note}`;
    case 'report_late': return 'The report came after midnight, with no start time. Pantopus is checking it.';
    case 'problem_withdrawn': return `${them} took the report back. It was a mistake.`;
    case 'problem_note': return `${them} added: ${d.note}`;
    case 'operator_note': return `Pantopus support${side === 'crew' ? ' to the household' : ''}: ${d.note}`;
    case 'problem_explained': return `${the} answered the report: ${d.note}`;
    case 'problem_offered': return d.kind === 'finish' ? `${the} offered to come back ${rules.formatDay(d.date)}.` : `${the} offered a lower price.`;
    case 'problem_offer_accepted': return `${them} accepted the return visit.`;
    case 'problem_offer_declined': return `${them} declined the offer.`;
    case 'problem_return_done': return `${the} came back and finished.`;
    case 'problem_return_declined': return `${them} said it still isn't right.`;
    case 'problem_agreed': return `${them} agreed, and the report is closed.`;
    case 'problem_help': return `${them} asked Pantopus support for help.`;
    case 'problem_appealed': return `${event.actor_role === side ? 'You' : side === 'household' ? 'The crew' : 'The household'} appealed the decision.`;
    case 'problem_resolved': return `Pantopus support closed the case.${d.note ? ` ${side === 'crew' ? 'To the household: ' : ''}${d.note}` : ''}`;
    case 'hold_failed': return !you ? null : d.room ? 'We\'re looking at your new total.' : d.total_cents ? `Your total changed from ${m(d.was_cents)} to ${m(d.total_cents)}.` : 'Your card needs attention.';
    default: return null;
  }
}

module.exports = { ofItsCard, extraCard, extraCardText, ranOut, timeOver, OVER, cardLine, heldNow, hasHolds, setAside, replaced, awaitingReport, household, householdActions, crewHome, crewActions, crewDay, threadLine, visitText, count, endedText, isOwnQuote, callOff, outcomeText, cardChange };
