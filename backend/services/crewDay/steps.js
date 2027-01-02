'use strict';

/**
 * A visit in steps, in the same words for every app: what paying means before a household reserves (`card`), who will read
 * its address and from when (`whoSees`), and where a reserved visit stands (`visit`). Each step is { key, title, text, state }
 * with `state` done, now, next or failed. It only says what the other files decide: it changes nothing.
 */

const { DateTime } = require('luxon');

const rules = require('./rules');
const again = require('./again');
const access = require('./access');
const words = require('./words');
const pilot = require('./pilot');

/** What a household says before it reserves; kept with its yes. */
const PERMISSION = 'I own this home or have permission to arrange this work.';

const step = (key, title, text, state) => ({ key, title, text: text || null, state });
const m = (cents) => rules.formatMoney(cents);
const startOf = (booking, day) => rules.localInstant(booking.service_date, booking.window_start, day.timezone);
const near = (booking, day) => startOf(booking, day).diffNow('hours').hours <= rules.holdHours(day);

/** When the card is asked to hold the total, in words. A day that needs a minimum is decided by cards that hold; one opened before that rule, before any is held. */
function holdTime(booking, day) {
  // Two people from Pantopus haven't both accepted for that date: until then no card is asked (./money.js, placeHold), before a home reserves and after.
  if (pilot.unsure(day, booking.service_date)) return 'Only once the day is sure';
  const forming = rules.byHeldCards(day) && !day.confirmed_at;
  if (near(booking, day) && forming) return 'Once enough homes are in';
  if (near(booking, day) && rules.holdsCards(day)) return null;
  const from = rules.formatDeadline(startOf(booking, day).minus({ hours: rules.holdHours(day) }).toUTC().toISO(), day.timezone);
  return rules.holdsCards(day) && !forming ? `From ${from}` : `From ${from}, if enough homes are in`;
}

/** When the card is used, before reserving. */
function card(booking, day) {
  const total = m(booking.price_cents);
  const when = holdTime(booking, day);
  const soon = near(booking, day) && rules.byHeldCards(day) && !day.confirmed_at && !pilot.unsure(day, booking.service_date);
  return [
    // Inside the time for holds, this home may be the one that makes it enough: then its card holds at once, as it agrees to (./cards.js, consentText).
    step('reserve', 'When you reserve', !when ? `We hold ${total} right away. Nothing is charged.`
      : soon ? `We save your card. As soon as enough homes are in, which can be right away, we hold ${total} on it. If your card can't, we ask you to fix it.` : 'We save your card. Nothing is held.', 'next'),
    ...(day.confirmed_at || rules.byHeldCards(day) ? [] : [step('decide', rules.formatDeadline(day.decide_by, day.timezone), `The day needs ${day.min_homes} homes by then. If it falls short, you pay nothing.`, 'next')]),
    ...(when && !soon ? [step('hold', when, `We hold ${total}. If your card can't, we ask you to fix it.`, 'next')] : []),
    ...(!day.confirmed_at && rules.byHeldCards(day) ? [step('decide', rules.formatDeadline(day.decide_by, day.timezone), `The day goes ahead if ${day.min_homes} homes' cards hold by then. If not, any hold is let go and you pay nothing.`, 'next')] : []),
    step('look', 'After the work', 'You get photos and 24 hours to look.', 'next'),
    step('charge', 'Then', `We charge ${total}, unless you report a problem.`, 'next'),
  ];
}

/** Who reads the address and the access instructions, and from when: the rule in ./access.js, said before anyone agrees. */
function whoSees(booking, day, crewName) {
  const reserved = rules.COMMITTED.includes(booking.status);
  const planner = startOf(booking, day).minus({ hours: access.PLANNER_HOURS });
  const evening = DateTime.fromISO(booking.service_date, { zone: day.timezone }).minus({ days: 1 }).set({ hour: access.EVENING_HOUR });
  const from = (at) => (at > DateTime.now() ? `from ${rules.formatDeadline(at.toUTC().toISO(), day.timezone)}` : reserved && day.confirmed_at ? 'now' : 'as soon as you reserve');
  const going = day.confirmed_at ? '' : ', once the day is going ahead';
  return [
    { key: 'address', text: `The person who plans ${rules.whose(crewName)} day sees your address ${from(planner)}${going}.` },
    { key: 'access', text: `The people coming to your home see it, with any access instructions you add, ${from(evening)}${going}.` },
    { key: 'after', text: 'It closes for the crew when the work is reported or the visit is off.' },
    { key: 'neighbors', text: 'Neighbors never see that you booked.' },
  ];
}

/** A reserved visit from its yes to its receipt. Null before a home reserves, and when it ended without the work. */
function visit(booking, day) {
  const free = rules.doneFree(booking);
  if (!rules.COMMITTED.includes(booking.status) && booking.status !== 'refunded' && !free) return null;
  const at = (iso) => rules.formatDeadline(iso, day.timezone);
  const worked = rules.workDone(booking);
  const settled = ['paid', 'refunded'].includes(booking.status) || free;
  const failed = booking.status === 'payment_failed';
  const paused = booking.problem_status === 'open';
  const total = m(booking.price_cents);
  const out = [step('reserved', 'Reserved', booking.quote_accepted_at && at(booking.quote_accepted_at), 'done')];

  // Nothing here says more than the state above it (./words.js).
  const unsure = rules.ON_ROUTE.includes(booking.status) && !booking.started_at && pilot.unsure(day, booking.service_date);
  const undecided = !day.confirmed_at && rules.byHeldCards(day);
  if (!day.confirmed_at && !undecided) out.push(step('decide', 'Enough homes', `Decided by ${at(day.decide_by)}`, 'now'));
  else if (day.confirmed_at && day.commitment === 'conditional') out.push(step('decide', unsure ? 'Enough homes are in' : 'The day is going ahead', at(day.confirmed_at), 'done'));

  const moving = booking.status === 'new_dates' || Boolean(booking.missed_at);
  // By every hold of the visit, not by its first one alone. After the work, one that nobody can call certain any more says nothing here: the payment has its own words.
  const stands = booking.hold_state === 'placed' && !booking.proposal?.letting_go?.lost && !rules.changingCard(booking) && !settled;
  if (stands && words.heldNow(booking)) out.push(step('hold', 'Card held', words.setAside(booking), 'done'));
  else if (stands && !worked && !moving) out.push(step('hold', 'Card hold', words.setAside(booking), 'now'));
  else if (!moving && !worked && rules.waitsForBank(booking) && !again.asking(booking)) out.push(step('hold', 'Checking your new card', again.bankTook(booking) ? 'Pantopus is looking into it.' : `We're asking your bank. Your spot waits for it until ${at(rules.bankUntil(booking, day))}.`, 'now'));
  else if (booking.proposal?.letting_go?.lost && !worked) out.push(step('hold', 'Checking your card hold', again.lookedInto(booking) ? 'Pantopus is looking into it.' : 'We\'re asking your bank.', 'now'));
  else if (worked) out.push(step('hold', 'Card saved', booking.card_last4 ? `Ending ${booking.card_last4}` : null, 'done'));
  else if (again.asking(booking)) out.push(step('hold', 'Checking your card', 'This takes a moment.', 'now'));
  else if (booking.hold_state === 'failed' && booking.hold_failure === again.ROOM) out.push(step('hold', 'Checking your new total', 'Pantopus is looking at it. Nothing was charged.', 'now'));
  else if (booking.hold_state === 'failed' && booking.hold_failure === again.TOTAL) out.push(step('hold', 'Agree to your new total', `${booking.hold_fix_by ? `By ${at(booking.hold_fix_by)}. ` : ''}Nothing was charged.`, 'failed'));
  else if (booking.hold_state === 'failed') out.push([again.LOST, again.CONFIRM].includes(booking.hold_failure) ? step('hold', booking.hold_failure === again.CONFIRM ? 'Confirm your new card' : 'Confirm your card again', booking.hold_fix_by ? `By ${at(booking.hold_fix_by)}. Nothing was charged.` : 'Nothing was charged.', 'failed')
    : step('hold', 'Card hold didn\'t work', booking.hold_fix_by ? `Fix it by ${at(booking.hold_fix_by)}` : 'Use another card.', 'failed'));
  else out.push(step('hold', 'Card hold', moving ? 'When your visit has a new date' : `${holdTime(booking, day) || 'Soon'}. ${m(rules.basePart(booking).price_cents)}.`, rules.holdsCards(day) && !moving && !unsure ? 'now' : 'next'));
  if (undecided) out.push(step('decide', 'Enough homes', `Decided ${at(day.decide_by)}, by cards that hold`, stands ? 'now' : 'next'));

  const window = `${rules.formatDay(booking.service_date)}, ${rules.formatWindow(booking.window_start, booking.window_end)}`;
  const halted = Boolean(booking.proposal?.case?.stopped) && booking.problem_status === 'open' && !(booking.proposal.stop?.reason === 'wrong_home' && !booking.started_at);
  if (halted) out.push(step('visit', 'Crew stopped', at(booking.proposal.stop?.at || booking.problem_opened_at), 'failed'));
  else if (worked) out.push(step('visit', 'Crew came', booking.started_at && booking.started_at !== booking.done_at ? at(booking.started_at) : `Reported ${at(booking.done_at)}`, 'done'));
  else if (moving) out.push(step('visit', 'Crew arrives', booking.status === 'new_dates' && booking.proposal?.dates?.length ? 'You\'re picking a new date' : 'Waiting for a new time', 'failed'));
  else if (booking.started_at) out.push(step('visit', 'Crew arrives', `Here now. Started at ${rules.formatTime(booking.started_at, day.timezone)}`, 'now'));
  else if (rules.skipped(booking)) out.push(step('visit', 'Crew arrives', 'They\'ll try again today', 'now'));
  else if (words.awaitingReport(booking, day)) out.push(step('visit', 'Crew came?', 'Waiting for their report', 'now'));
  else if (booking.cant_get_in_at) out.push(step('visit', 'Crew arrives', 'Outside, and can\'t get in', 'failed'));
  else out.push(step('visit', 'Crew arrives', booking.proposal?.route?.here_at && booking.status === 'on_the_way' ? 'Outside your home now' : booking.status === 'on_the_way' && booking.eta_start ? `On the way, ${rules.formatInstantWindow(booking.eta_start, booking.eta_end, day.timezone)}` : window, booking.status === 'on_the_way' ? 'now' : 'next'));

  const bankWait = require('./debits').pausesCard(booking);
  const looked = settled || failed || Boolean(booking.household_confirmed_at);
  out.push(step('look', 'You look at the work', halted ? 'Nothing is charged until you agree on what was done.' : rules.lateReport(booking) ? 'The report came late. Nothing is charged by itself.' : paused ? 'You reported a problem. The money waits.' : bankWait ? 'You can still report a problem.' : booking.status === 'done' && !looked ? (booking.charge_due_at ? `Until ${at(booking.charge_due_at)}` : 'Your 24 hours start when you have the photos.') : 'Photos and 24 hours',
    paused ? 'now' : looked ? 'done' : worked ? 'now' : 'next'));
  out.push(free ? step('paid', 'Nothing to pay', null, 'done')
    : booking.status === 'refunded' ? step('paid', 'Refunded', rules.formatReceipt(booking.refunded_cents), 'done')
      : settled ? step('paid', 'Paid, with a private receipt', booking.paid_at && at(booking.paid_at), 'done')
        : bankWait ? step('paid', 'Payment is waiting', 'Your card is not charged meanwhile.', 'now')
        : again.checking(booking) && again.dueNow(booking).state === 'back' ? step('paid', 'Your money for extra work goes back first', 'Please don\'t pay a second time.', 'now')
        : again.checking(booking) && again.dueNow(booking).state === 'nothing' ? step('paid', 'Nothing more is charged', `You paid for extra work already.${again.dueNow(booking).over_cents ? ' Our team looks at what goes back to you.' : ''}`, 'now')
        : again.checking(booking) ? step('paid', 'We\'re checking your payment', 'Please don\'t pay a second time.', 'now')
          : failed && (again.waits(booking) || again.bankAsks(booking)) ? step('paid', 'Your payment waits', 'Approve it, and it\'s done.', 'now')
          : failed ? step('paid', 'Your card didn\'t go through', 'Use another card to pay.', 'failed') : step('paid', 'Paid, with a private receipt', null, 'next'));
  return out.map((one) => ({ ...one, text: again.truly(booking, one.text, 'short') }));
}

/** Of a trip that isn't sure yet, for a home that has a visit on it: what decides it, and until when. */
const unsure = (day) => (!day.min_homes || !day.decide_by ? 'It isn\'t certain yet.' : rules.byHeldCards(day) ? `It goes ahead if ${day.min_homes} homes' cards hold by ${rules.formatDeadline(day.decide_by, day.timezone)}. If not, you pay nothing.`
  : `It goes ahead with ${day.min_homes} homes by ${rules.formatDeadline(day.decide_by, day.timezone)}. If not, you pay nothing.`);

module.exports = { unsure, PERMISSION, card, whoSees, visit };
