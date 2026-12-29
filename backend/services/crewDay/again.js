'use strict';

/**
 * When a home's card would have to be asked anew, its household says so first. A hold can end before the money is taken (a
 * case that stays open for days), and a price can go down below what is held. Neither ever becomes a new hold or a charge by
 * itself: the visit waits (`payment_failed`, with one of WHY as its reason) until the household approves this sum on this card.
 *
 * Kept on the booking as `proposal.pay`: { by, held_cents, asked_at, approved, reminded_at, support_at }. It is written in the
 * same move that lets a hold go or lowers a price, so a server that stops halfway leaves no visit that looks as if its card
 * had never been held. `approved` { total_cents, payment_method_id, at } is the household's yes: for one sum, one card and one
 * charge that isn't refused.
 *
 * What the crew reads never has the reason. What was let go is only said once the payment company says so (money.holdsGone).
 */

const rules = require('./rules');
const cards = require('./cards');

const { CrewDayError } = rules;
const WHY = { ended: 'hold_ended', lower: 'price_lowered', changed: 'total_changed' };
const m = (cents) => rules.formatReceipt(cents);

/**
 * The one place that decides whether a hold may be taken for less than it holds. Not yet: the shared payment code captures a
 * hold in full. Once it can take a part, this answers true, and a lower price is taken from the hold the household approved,
 * with nothing let go and nobody asked.
 */
const takesLess = () => false;

const payOf = (b) => b.proposal?.pay || null;
const withPay = (b, fields) => ({ ...(b.proposal || {}), pay: { ...payOf(b), ...fields } });
/** Waiting for the household to approve its payment. */
const waits = (b) => b.status === 'payment_failed' && Object.values(WHY).includes(b.charge_failure);
/** Finished work whose card was never held. */
const neverHeld = (b) => !b.invoice_id && !b.hold_state && !payOf(b);
/** The same, and nothing was added or taken off since: what was agreed at reservation covers its one charge (money.reservedFor has the sum). */
const asReserved = (b) => neverHeld(b) && !(b.line_items || []).some((item) => ['extra', 'credit'].includes(item.kind));

/** Every hold of this visit still stands, for all that is agreed. */
function stands(b, now = Date.now()) {
  return b.hold_state === 'placed' && Boolean(b.invoice_id) && Date.parse(b.hold_expires_at) > now
    && rules.extraHolds(b).every((hold) => hold.paid || Date.parse(hold.expires_at) > now);
}
/** When the first of its holds ends, or null when nothing is held. */
function endsAt(b) {
  if (b.hold_state !== 'placed' || !b.hold_expires_at) return null;
  return [b.hold_expires_at, ...rules.extraHolds(b).filter((hold) => !hold.paid).map((hold) => hold.expires_at)].filter(Boolean).sort((x, y) => Date.parse(x) - Date.parse(y))[0];
}
/** What is or was held for this visit, in cents; null when nothing ever was. */
const heldCents = (b) => (b.hold_state === 'placed' ? b.price_cents : payOf(b)?.held_cents ?? null);

/** Why the card would have to be asked anew to be paid `total`, or null when the hold that stands can be taken. */
function asks(b, total = b.price_cents) {
  if (total === 0) return null;
  if (waits(b)) return b.charge_failure;
  // A card that was refused: another one pays what is due, and a new price is a new question.
  if (b.status === 'payment_failed') return total === b.price_cents ? null : WHY.lower;
  if (b.status !== 'done') return null;
  if (neverHeld(b)) return total !== b.price_cents ? WHY.lower : asReserved(b) ? null : WHY.changed;
  if (!stands(b)) return WHY.ended;
  return total === b.price_cents || (total < b.price_cents && takesLess()) ? null : WHY.lower;
}

/** The household said yes to exactly what is due now, on the card that is saved now. */
function approved(b) {
  const yes = payOf(b)?.approved;
  return Boolean(yes) && yes.total_cents === rules.dueCents(b) && yes.payment_method_id === b.payment_method_id;
}

/** What is written with a new price, or with a yes, when the card has to be asked anew for it. Null when the hold that stands is taken. */
function mark(b, total, { by, said = null }) {
  const why = asks(b, total);
  return why && { why, by, held_cents: heldCents(b), approved: yesFrom(b, said, total) };
}

const dueFor = (b, total) => (total === b.price_cents ? rules.dueCents(b) : total);

/**
 * What stands beside a tap that pays: { total_cents, card_last4, card_text, button, text }, or null when that tap needs none.
 * An app that shows `text` sends back `charge_ok` with the sum and the card; one that doesn't, sends nothing, and is asked after.
 */
function words(b, total = b.price_cents, { accepting = false } = {}) {
  const why = asks(b, total);
  if (!why || !b.payment_method_id) return null;
  const due = dueFor(b, total);
  const button = `${accepting ? 'Accept and pay' : 'Pay'} ${m(due)}`;
  const held = heldCents(b);
  const then = why === WHY.ended ? ' Your bank ended the earlier hold, so nothing was charged.' : why === WHY.changed ? ' The total changed after you reserved.' : held ? ` The earlier hold of ${m(held)} is let go.` : '';
  return { total_cents: due, card_last4: b.card_last4, card_text: cards.label(b), button, text: `${button} with ${cards.label(b)}.${then}` };
}

/**
 * The yes that came with a tap, checked against what is true now: what to keep as `approved`, or null when this app showed no
 * words. Refuses one that was given for another sum or another card.
 */
function yesFrom(b, said, total = b.price_cents) {
  const shown = words(b, total);
  if (!shown || said == null) return null;
  if (said.total_cents !== shown.total_cents || String(said.card_last4 ?? '') !== String(shown.card_last4 ?? '')) {
    throw new CrewDayError(409, 'QUOTE_CHANGED', 'The amount or the card changed. Check both and try again.');
  }
  return { total_cents: shown.total_cents, payment_method_id: b.payment_method_id, at: new Date().toISOString() };
}

/** What a visit that waits, or whose new card was refused, says to its household. `gone`: the payment company let the earlier hold go. */
function household(b, crewName, gone) {
  const pay = payOf(b);
  const due = m(rules.dueCents(b));
  const hold = !pay?.held_cents ? '' : gone ? ` The earlier hold of ${m(pay.held_cents)} is gone.` : ` The earlier hold of ${m(pay.held_cents)} is being let go.`;
  if (!waits(b)) return { title: 'Your card didn\'t go through', body: `${cards.label(b).replace(/^y/, 'Y')} was refused. Nothing was charged.${hold} ${due} is still due to ${crewName}. Use another card to pay.` };
  const how = b.card_last4 ? `Pay with ${cards.label(b)}, or use another card.` : 'Add a card to pay.';
  if (b.charge_failure === WHY.ended) return { title: 'Approve your payment again', body: `The work is done and ${due} is due to ${crewName}. Your bank ended the hold on your card, so nothing was charged. ${how}` };
  if (b.charge_failure === WHY.changed) return { title: 'Approve your payment', body: `The work is done and ${due} is due to ${crewName}. The total changed after you reserved, so nothing was charged yet. ${how}` };
  return { title: 'Approve your payment again', body: `${pay?.by === 'household' ? `You accepted ${due}` : `Pantopus support lowered the price to ${due}`}. Nothing was charged.${hold} ${how}` };
}

const CREW = { title: 'Payment waits', body: 'We asked the household. You don\'t have to do anything.' };

module.exports = { WHY, takesLess, payOf, withPay, waits, neverHeld, asReserved, stands, endsAt, heldCents, asks, mark, approved, words, yesFrom, household, CREW };
