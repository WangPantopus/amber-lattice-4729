'use strict';

/**
 * The bank itself is asked whether a visit's holds stand, right before a crew sets off to it, or before it starts where it never set off
 * (docs/product/crew-day/README.md, rule 3). Our own record says what we believe; only the bank knows.
 *
 *  - Once for each visit: not for a page, a list or a changed arrival time. Again when the answer is older than two hours: longer than a drive between two
 *    homes and the arrival hours most crews name, so that hardly any start asks twice, and short enough that a crew held up all morning isn't let in on it.
 *  - Under the visit's claim, so that no card is asked, swapped or let go meanwhile.
 *  - Every hold has to be there for exactly its sum. If one isn't, it goes the way of every lost hold (./money.js, endLost). If the bank doesn't answer in
 *    time, nothing is known and nothing changes: this visit waits, the others go on, and it counts to what is at risk like any other.
 */

const logger = require('../../utils/logger');
const { assertAuthorizedIntent } = require('../../stripe/gigPaymentProof');
const again = require('./again');
const rules = require('./rules');
const money = require('./money');

const { CrewDayError } = rules;
const GOOD_FOR_MS = 2 * 60 * 60 * 1000;
// Somebody stands at the truck and waits for the answer. The bank's own client would try for most of a minute.
const PATIENCE_MS = 8000;

const waits = () => new CrewDayError(409, 'HOLD_CHANGING', 'This home\'s bank hasn\'t answered yet. Go on to the next home, or try again in a minute.');
const holdsOf = (b) => [b.invoice_id, ...rules.extraHolds(b).filter((hold) => !hold.paid).map((hold) => hold.invoice_id)];
const same = (a, b) => a.length === b.length && a.every((id) => b.includes(id));
/** The bank said, not long ago, that these very holds stand. */
const fresh = (b, now = Date.now()) => Boolean(b.proposal?.bank) && now - Date.parse(b.proposal.bank.at) < GOOD_FOR_MS && same(b.proposal.bank.holds, holdsOf(b));

/** Whether the bank has this hold, for this sum and this payer. Throws when it can't be told. */
async function standsAtBank(invoiceId) {
  const [rail, stripe] = [require('../businessMoney/invoicePayments'), require('../../stripe/stripeService')];
  const invoice = await rail.readInvoice(invoiceId);
  const payment = invoice?.payment_id ? await rail.readPayment(invoice.payment_id) : null;
  if (!payment?.stripe_payment_intent_id) return false;
  const intent = await stripe.retrievePaymentIntent(payment.stripe_payment_intent_id);
  try {
    assertAuthorizedIntent(payment, intent);
  } catch (_) {
    logger.error('crewDay.hold_not_at_bank', { invoiceId, status: intent?.status, amount: intent?.amount_capturable, agreed: invoice.total_cents });
    return false;
  }
  return intent.amount_capturable === invoice.total_cents;
}

/** Answers the visit as it is now, with its holds confirmed; throws the refusal the crew reads. */
async function mustStand(booking) {
  if (booking.started_at || fresh(booking)) return booking;
  let claimed = await money.claimToLetGo(booking.id);
  // Somebody else asks right now, as a rule the same crew with a second tap: its answer is ours too.
  for (let i = 0; !claimed && i < 8; i += 1) {
    /* eslint-disable no-await-in-loop -- one look after the other */
    await new Promise((resolve) => { setTimeout(resolve, 400); });
    const now = await money.readBooking(booking.id);
    if (now?.started_at || (now && now.hold_state === 'placed' && !now.proposal?.letting_go && fresh(now))) return now;
    claimed = await money.claimToLetGo(booking.id);
    /* eslint-enable no-await-in-loop */
  }
  if (!claimed) throw waits();
  const holds = holdsOf(claimed);
  let timer;
  const late = new Promise((_, no) => { timer = setTimeout(() => no(new Error('no answer in time')), PATIENCE_MS); });
  let answers;
  try {
    if (!rules.ON_ROUTE.includes(claimed.status) || claimed.hold_state !== 'placed' || claimed.proposal?.letting_go) throw new Error('its hold changed just now');
    answers = await Promise.race([Promise.all(holds.map(standsAtBank)), late]);
  } catch (err) {
    logger.warn('crewDay.hold_not_confirmed', { bookingId: booking.id, error: err.message });
    await money.unclaimQuietly(claimed);
    throw waits();
  } finally {
    clearTimeout(timer);
  }
  if (answers.every(Boolean)) {
    const known = await money.patch(claimed.id, { hold_claimed_at: null, proposal: { ...(claimed.proposal || {}), bank: { at: new Date().toISOString(), holds } } }, (q) => money.own(claimed)(q.eq('updated_at', claimed.updated_at)));
    if (known) return known;
    // Something else of the visit changed in this moment: a note, a stop. The next tap asks again.
    await money.unclaimQuietly(claimed);
    throw waits();
  }
  const free = await money.unclaimQuietly(claimed);
  // Extra work held apart that isn't there any more: all of it is let go, and the household confirms the whole at once.
  const after = await money.endLost(free || claimed, { all: answers.slice(1).some((stands) => !stands) });
  if (after.proposal?.letting_go) throw again.lookedInto(after) ? new CrewDayError(409, 'HOLD_CHANGING', 'Pantopus is looking into this home\'s payment. Go on to the next home.') : waits();
  throw new CrewDayError(409, 'CARD_NEEDS_ATTENTION', "This home's card needs attention, so it's off the route. We've asked the household to fix it.");
}

module.exports = { mustStand, GOOD_FOR_MS, PATIENCE_MS };
