'use strict';

/**
 * What became of a refund that the customer's bank sent back (services/paymentRefundService notes it on the refund's own row,
 * "Refund".metadata.returned). The one place that says what really reached a customer, for the order, the receipt and the shop:
 *
 *   returned: { rev, at, status, repaid: [{ id, status, cents, at }], extra: [the same], settled: { at, by, note, cents }, log, told, telling_at }
 *
 * `repaid`: refunds made by hand at Stripe in its place, in one or more parts. `extra`: what was refunded there beyond what was owed
 * and can't be recorded. `settled`: an admin said that so much of it was settled another way; whatever is owed beyond that, is owed.
 * `settled.dispute`: the part of it that a lost dispute paid (paymentRefundService.coveredByDispute).
 * `rev` goes up with every change: a change is saved only on the note as it was read.
 *
 * Payment.refunded_amount never goes down: it is what the payee gave back, and their share is worked out from it. So it isn't what
 * the customer has: use `reachedOf` for anything a customer reads.
 */

const supabaseAdmin = require('../config/supabaseAdmin');
const logger = require('../utils/logger');

const PENDING = ['pending', 'requires_action'];
const FAILED = ['failed', 'canceled'];
const FIELDS = 'id, payment_id, stripe_refund_id, amount, refund_status, created_at, refund_succeeded_at, metadata';
const sum = (rows, of) => rows.reduce((total, row) => total + of(row), 0);

/**
 * How one refund that came back stands, in cents, or null for one that didn't come back: { cents, made (reached them after all), again
 * (made again, not confirmed), settled, owed, extra (refunded beyond it), gone (the same, also while Stripe hasn't confirmed it), over
 * (settled another way, and refunded as well) }. Pure.
 */
function standOf(refund) {
  const note = refund?.metadata?.returned;
  if (!note) return null;
  const cents = refund.amount;
  const repaid = Array.isArray(note.repaid) ? note.repaid : [];
  const made = Math.min(cents, sum(repaid.filter((one) => one.status === 'succeeded'), (one) => one.cents));
  const again = Math.min(cents - made, sum(repaid.filter((one) => PENDING.includes(one.status)), (one) => one.cents));
  const left = cents - made - again;
  const said = note.settled ? note.settled.cents ?? left : 0;
  const settled = Math.min(left, said);
  const extra = Array.isArray(note.extra) ? note.extra : [];
  return {
    cents, made, again, settled, owed: left - settled, extra: sum(extra.filter((one) => one.status === 'succeeded'), (one) => one.cents),
    gone: sum(extra.filter((one) => !FAILED.includes(one.status)), (one) => one.cents), over: Math.max(0, made + said - cents),
  };
}

/** The same for all the refunds of one payment, or null when none came back. Pure. */
function standOfAll(refunds) {
  const back = refunds.map((refund) => ({ stand: standOf(refund) })).filter(({ stand }) => stand);
  if (!back.length) return null;
  const total = (key) => sum(back, ({ stand }) => stand[key]);
  return { cents: total('cents'), made: total('made'), again: total('again'), settled: total('settled'), owed: total('owed'), extra: total('extra'), gone: total('gone'), over: total('over') };
}

/** When the last of a payment's refunds that did reach the customer went to them (ms), or null. Pure. */
function lastReachedAt(refunds) {
  const times = refunds.flatMap((refund) => {
    const note = refund.metadata?.returned;
    return note ? [...(note.repaid || []), ...(note.extra || [])].filter((one) => one.status === 'succeeded').map((one) => one.at) : [refund.refund_succeeded_at];
  }).map((at) => Date.parse(at)).filter(Number.isFinite);
  return times.length ? Math.max(...times) : null;
}

/** How the returned refunds of these payments stand: payment id → standOfAll. Throws when they can't be read: nothing may say "refunded" then. */
async function ofPayments(payments) {
  const ids = [...new Set((payments || []).filter((payment) => payment && (payment.refunded_amount || 0) > 0).map((payment) => payment.id))];
  if (!ids.length) return new Map();
  const { readByIds } = require('./businessMoney/shared');
  const rows = await readByIds(ids, (some) => supabaseAdmin.from('Refund').select(FIELDS).in('payment_id', some).not('metadata->>returned', 'is', null));
  const out = new Map();
  for (const id of ids) {
    const stand = standOfAll(rows.filter((row) => row.payment_id === id));
    if (stand) out.set(id, stand);
  }
  return out;
}

/** The same by payment ids alone, for whoever keeps a copy of what was refunded (an invoice, a spot at a plan). Throws when unread. */
async function byPaymentId(ids) {
  const { readByIds } = require('./businessMoney/shared');
  const rows = await readByIds((ids || []).filter(Boolean), (some) => supabaseAdmin.from('Refund').select(FIELDS).in('payment_id', some).not('metadata->>returned', 'is', null));
  const byPayment = new Map();
  for (const row of rows) byPayment.set(row.payment_id, [...(byPayment.get(row.payment_id) || []), row]);
  return new Map([...byPayment].map(([id, refunds]) => [id, standOfAll(refunds)]));
}

/** byPaymentId for lists and cards that are shown whatever happens: unread, they say what they said before, and the log does. */
async function shownFor(ids) {
  try {
    return await byPaymentId(ids);
  } catch (err) {
    logger.warn('Returned refunds not read for a view', { error: err.message });
    return new Map();
  }
}

/**
 * What a payer reads where a place shows `refunded` cents of one payment: { cents, note }. `cents`: what reached them; `note`: a sentence
 * about the rest, without its period, or null when nothing came back. Only for words: what may still be refunded or is paid out goes by
 * the payment itself. Pure.
 */
function payerReads(refunded, returned) {
  if (!returned) return { cents: refunded || 0, note: null };
  const cents = Math.max(0, (refunded || 0) - returned.cents + returned.made + returned.extra);
  return { cents, note: customerLines(returned, cents).words };
}

/** The word for how a refund stands once none of it is with the payer: "Your bank sent the refund back". Pure. */
const stateText = (returned) => (returned.owed > 0 ? 'Your bank sent the refund back' : returned.again > 0 ? 'Being refunded again' : 'Settled another way');

/** What of a payment's refunds reached the customer, in cents, with what was refunded by hand beyond what was owed. `returned`: its standOfAll, or null. Pure. */
const reachedOf = (payment, returned) => (returned ? Math.min(payment?.amount_total ?? Infinity, Math.max(0, (payment?.refunded_amount || 0) - returned.cents + returned.made + returned.extra))
  : payment?.refunded_amount || 0);

/** The payment as its customer may read it: with what reached them, and the status that goes with that. Never to decide anything. Pure. */
function asReached(payment, returned) {
  if (!payment || !returned) return payment;
  const reached = reachedOf(payment, returned);
  const status = !['refunded_full', 'refunded_partial'].includes(payment.payment_status) ? payment.payment_status
    : reached >= payment.amount_total ? 'refunded_full' : reached > 0 ? 'refunded_partial' : 'captured_hold';
  return { ...payment, refunded_amount: reached, payment_status: status };
}

const money = (cents) => require('./businessMoney/shared').money(cents);

/**
 * The customer's lines about it, for their order: { lines: [{ key, label, cents, text }], note }. `refunded`: what reached them in all,
 * a gift card's part too. `note` is null once nothing is owed or under way. Pure.
 */
function customerLines(returned, refunded) {
  const line = (key, label, cents) => (cents > 0 ? [{ key, label, cents, text: money(cents) }] : []);
  const note = returned.owed > 0 ? `Your bank sent ${money(returned.owed)} back, and Pantopus has to look at it.`
    : returned.again > 0 ? `Your bank sent a refund back. Pantopus is refunding ${money(returned.again)} again.` : null;
  return {
    lines: [...line('refunded', 'Refunded', refunded), ...line('again', 'Being refunded again', returned.again), ...line('sent_back', 'Sent back by your bank', returned.owed),
      ...line('settled', 'Settled another way', returned.settled)],
    note,
    // The same for a line of its own, where nothing is drawn: with what was settled another way.
    words: note?.replace(/\.$/, '') || (returned.settled > 0 ? `${money(returned.settled)} was settled another way` : null),
  };
}

/** The shop's sentence about it: that this money isn't theirs to refund again, whoever asks. `disputed`: the bank had or has the payment too. Pure. */
function shopNote(returned, firstName, { disputed = false } = {}) {
  if (!returned) return null;
  const what = `The bank sent back ${money(returned.cents)} of ${/s$/i.test(firstName) ? `${firstName}'` : `${firstName}'s`} refund`;
  if (returned.owed > 0) return `${what}. Pantopus is ${disputed ? 'looking at' : 'repaying'} it, so don't refund it again.`;
  if (returned.again > 0) return `${what}. Pantopus is refunding it again, so don't refund it yourself.`;
  return `${what}. ${returned.settled > 0 ? 'It was settled another way' : 'Pantopus refunded it again'}, so there is nothing left to refund for it.`;
}

/**
 * For the admins' page: the refunds that came back, those that are still owed first, newest first (`id`: only that one). Names no
 * customer: { id, refund_id, payment_id, about, returned_at, cents, …Text, repaid, settled, log }.
 */
async function listForAdmins({ id = null, limit = 100 } = {}) {
  let query = supabaseAdmin.from('Refund').select(`${FIELDS}, payment:payment_id(id, sold_type, payment_type, dispute_status, metadata)`).not('metadata->>returned', 'is', null);
  if (id) query = query.eq('id', id);
  const { data, error } = await query.order('created_at', { ascending: false }).limit(limit);
  if (error) throw new Error(`Returned refunds read failed: ${error.message}`);
  const { readByIds } = require('./businessMoney/shared');
  const steps = (row) => row.metadata.returned.log || [];
  const [orders, people] = await Promise.all([
    readByIds(data.map((row) => row.payment?.metadata?.order_id).filter(Boolean), (some) => supabaseAdmin.from('BusinessOrder').select('id, order_number').in('id', some)),
    readByIds([...new Set(data.flatMap((row) => steps(row).map((step) => step.by)).filter(Boolean))], (some) => supabaseAdmin.from('User').select('id, name').in('id', some)),
  ]);
  const numberOf = new Map(orders.map((order) => [order.id, order.order_number]));
  const nameOf = new Map(people.map((person) => [person.id, person.name]));
  return data.map((row) => {
    const note = row.metadata.returned;
    const stand = standOf(row);
    const number = numberOf.get(row.payment?.metadata?.order_id);
    return {
      id: row.id, refund_id: row.stripe_refund_id, payment_id: row.payment_id, about: number ? `Order ${number}` : String(row.payment?.sold_type || row.payment?.payment_type || 'payment').replace(/_/g, ' '),
      returned_at: note.at, ...stand, cents_text: money(stand.cents), owed_text: money(stand.owed), settled_cents: stand.settled, settled: Boolean(note.settled), owed_cents: stand.owed,
      can_settle: stand.owed > 0, dispute: row.payment?.dispute_status || null, repaid: (note.repaid || []).map((one) => ({ refund_id: one.id, status: one.status, cents: one.cents, text: money(one.cents) })),
      log: steps(row).map((step) => ({ did: step.did, text: step.cents ? money(step.cents) : null, at: step.at, by: step.by ? nameOf.get(step.by) || 'An admin' : 'Pantopus', note: step.note || null })),
    };
  }).sort((a, b) => (b.owed > 0) - (a.owed > 0));
}

module.exports = { listForAdmins, lastReachedAt, byPaymentId, shownFor, payerReads, stateText, PENDING, FAILED, FIELDS, standOf, standOfAll, ofPayments, reachedOf, asReached, customerLines, shopNote };
