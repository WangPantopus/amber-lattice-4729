'use strict';

/**
 * A request whose one side said that something is wrong (`needs_attention`), and what support decides about it on
 * /app/admin/handovers, as it does for Tasks (services/gigEnding.js):
 *
 *   confirm     the work counts as confirmed: a card hold is charged (or the money kept back goes on), once, and held
 *               payouts of a business's job go out. For an item: it goes on where it stood.
 *   give_back   the request is over and everything held or paid for it goes back in full.
 *
 * Both sides read the sentence support writes. Who decided, when and why stays on the row (`completion_proof.decision`).
 * Nothing is decided by a clock, and nothing can be decided here while a card's bank is looking at a payment, or once the
 * money was paid out. A decision that stopped halfway is finished by the same press again, and by the sweep.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const { money } = require('../businessMoney/shared');
const store = require('./store');
const notices = require('./notices');
const { fail, notFound, unavailable, invalidState } = require('./errors');

const payments = () => require('./payments');
const quotes = () => require('../quotes/quotes');
const PAID_OUT = ['transfer_scheduled', 'transfer_pending', 'transferred'];
const isItem = (row) => row.dispatch_kind === 'item';
const titleOf = (row) => (isItem(row) ? require('./goods/notices').titleOf(row) : notices.what(row));
const says = (decision) => (decision?.note ? ` They say: “${decision.note}”` : '');

/** The payments a request stands on: its own card holds, or its business's deposit and bill. */
async function paymentsOf(row) {
  if (!row.linked_quote_id) return payments().paymentsOf(row);
  const ids = (await Promise.all([quotes().depositPaymentOf(row.linked_quote_id, { strict: true }), quotes().billPaymentOf(row.linked_quote_id, { strict: true })])).filter(Boolean);
  return (await Promise.all(ids.map(payments().readPayment))).filter(Boolean);
}
const stillTaken = (payment) => (['authorized', 'capture_pending'].includes(payment.payment_status) || payments().CAPTURED_STATES.includes(payment.payment_status) || payment.payment_status === 'refunded_partial');
const centsOf = (list) => list.filter(stillTaken).reduce((sum, payment) => sum + payment.amount_total - (payment.refunded_amount || 0), 0);
const paidOut = (payment) => Boolean(payment.transfer_completed_at) || PAID_OUT.includes(payment.payment_status);

/** Where its money is, in one word, and why nothing can be decided here, if so. */
function moneyOf(list, row) {
  const live = list.filter((payment) => stillTaken(payment) || ['disputed', 'refund_pending'].includes(payment.payment_status) || paidOut(payment));
  const has = (status) => live.some((payment) => payment.payment_status === status);
  if (has('disputed')) return { state: 'disputed', stop: 'The card’s bank is looking at this payment. It decides first.' };
  if (has('refund_pending')) return { state: 'checking', stop: 'A refund of this was asked for. Nothing can be decided until the bank has confirmed it.' };
  // A charge Stripe never answered leaves the card held: support's own decision takes it up, or lets it go.
  const under = live.filter((payment) => payment.payment_status === 'capture_pending');
  if (under.some((payment) => row.linked_quote_id || isItem(row) || !payments().stalled(payment))) return { state: 'checking', stop: 'A payment for this is going through. Try again in a few minutes.' };
  if (live.some(paidOut)) return { state: 'paid_out', stop: 'The money was paid out already. Nothing can be moved from here.' };
  if (has('authorized') || under.length) return { state: 'held' };
  return { state: live.length ? 'charged' : 'none' };
}

// ── What support reads ───────────────────────────────────────

async function namesOf(rows) {
  const ids = [...new Set(rows.flatMap((row) => [row.origin_user_id, row.accepted_fulfiller_id]).filter(Boolean))];
  const { data, error } = ids.length ? await supabaseAdmin.from('User').select('id, name, username, email').in('id', ids) : { data: [] };
  if (error) throw new Error(`The people could not be read: ${error.message}`);
  return new Map((data || []).map((user) => [user.id, user]));
}
const nameOf = (users, id) => users.get(id)?.name || users.get(id)?.username || 'Somebody';

/** The requests that wait for a decision, whose hold ends first first. For admins alone. */
async function list({ id = null } = {}) {
  let query = supabaseAdmin.from('Dispatch').select('*').eq('status', 'needs_attention').order('updated_at', { ascending: true }).limit(100);
  if (id) query = query.eq('id', id);
  const { data: rows, error } = await query;
  if (error) throw new Error(`The requests could not be read: ${error.message}`);
  const users = await namesOf(rows);
  const out = await Promise.all(rows.map(async (row) => {
    const all = await paymentsOf(row);
    const { state, stop = null } = moneyOf(all, row);
    const ends = all.filter((payment) => payment.payment_status === 'authorized' && payment.authorization_expires_at).map((payment) => Date.parse(payment.authorization_expires_at));
    const cents = centsOf(all);
    const problem = row.completion_proof?.problem;
    return {
      id: row.id, item: isItem(row), title: titleOf(row), summary: isItem(row) ? null : row.scope_packet?.summary || null, amount_text: cents ? money(cents) : null, money: state, stop,
      hold_ends_at: ends.length ? new Date(Math.min(...ends)).toISOString() : null, since: row.updated_at,
      done_at: row.completion_proof?.reported_at || null, done_note: row.completion_proof?.notes || null, said: problem?.notes || null,
      asked_by: { id: row.origin_user_id, name: nameOf(users, row.origin_user_id) },
      done_by: { id: row.accepted_fulfiller_id, name: nameOf(users, row.accepted_fulfiller_id) },
    };
  }));
  const order = (row) => (row.hold_ends_at ? Date.parse(row.hold_ends_at) : Number.MAX_SAFE_INTEGER);
  return out.sort((x, y) => order(x) - order(y));
}

// ── What support decides ─────────────────────────────────────

/** @param {'confirm'|'give_back'} what */
async function decide({ dispatchId, adminId, what, note }) {
  const row = await store.readDispatch(dispatchId);
  if (!row) throw notFound();
  const before = row.completion_proof?.decision;
  // The same press again finishes what stopped halfway; anything else has been decided, or settled between the two.
  if (row.status !== 'needs_attention' && before?.what !== what) throw invalidState(row.id, 'This has changed. It doesn’t wait for a decision any more.');
  if (before?.begun && before.what !== what) throw invalidState(row.id, 'This was decided already. What is left of it follows by itself.');
  const all = await paymentsOf(row);
  const { state, stop } = moneyOf(all, row);
  const decision = before?.what === what ? before : { what, note, by: adminId, at: new Date().toISOString(), cents: centsOf(all), money: state };
  if (stop && row.status === 'needs_attention') throw fail(409, 'NOT_NOW', stop, { dispatchId: row.id });
  const proof = { ...(row.completion_proof || {}), decision: { ...decision, begun: undefined } };
  if (row.linked_quote_id && !isItem(row) && row.status === 'needs_attention' && !before?.begun) await begin(row, proof);
  const after = isItem(row) ? await decideItem(row, proof) : what === 'confirm' ? await confirm(row, proof, all) : await giveBack(row, proof);
  // Its refund isn't confirmed yet: the two are told when it ends (goods/money.js afterGiveBack).
  if (after.completion_proof?.giving_back) return after;
  await tell(after, decision).catch((err) => logger.warn('dispatch.decision_not_told', { dispatchId: row.id, error: err.message }));
  return after;
}

async function confirm(row, proof, all) {
  const lifecycle = require('./lifecycle');
  if (lifecycle.onRail(row) && all.length && !all.some(stillTaken)) {
    throw fail(409, 'NOT_HELD', 'The bank has ended the hold, so nothing can be charged. You can only end this one.', { dispatchId: row.id });
  }
  if (lifecycle.onRail(row)) await lifecycle.captureFor(row, row.status === 'needs_attention' ? { frozen: true } : {});
  let now = row;
  if (row.status === 'needs_attention') now = (await store.transition(row.id, ['needs_attention'], 'confirmed', { actor: 'team', completion_proof: proof })).dispatch;
  await lifecycle.releaseAfterConfirm(now);
  if (lifecycle.onRail(now)) await payments().unfreeze(now.id);
  return lifecycle.record(now);
}

async function giveBack(row, proof) {
  // A business's job is ended where its money is: its deposit and its bill go back first, then its quote is closed.
  if (row.linked_quote_id) {
    try {
      await quotes().endBySupport({ quoteId: row.linked_quote_id });
    } catch (err) {
      // Refused before anything went back (its customer is paying right now, say): it waits for a decision as before.
      if (!err.begun && row.status === 'needs_attention' && !row.completion_proof?.decision?.begun) await undoBegin(row);
      throw err;
    }
  }
  const now = row.status === 'needs_attention'
    ? (await store.transition(row.id, ['needs_attention'], 'cancelled', { actor: 'team', completion_proof: proof })).dispatch : row;
  // Let go or given back now, and by the sweep if that fails (a request that is over keeps nothing).
  if (!row.linked_quote_id) await payments().voidAll(now);
  return now;
}

/**
 * A business's job has two payments and a quote of its own, so what is decided about it takes several steps. The decision is
 * written down before the first: only one can be made, no new bill goes out from then on (quotes.bill), and the sweep
 * finishes one that stopped halfway, also after this server did.
 */
async function begin(row, proof) {
  const { data, error } = await supabaseAdmin.from('Dispatch').update({ completion_proof: { ...proof, decision: { ...proof.decision, begun: true } } })
    .eq('id', row.id).eq('status', 'needs_attention').is('completion_proof->decision->>begun', null).select('id');
  if (error) throw unavailable();
  if (!data?.length) throw invalidState(row.id, 'This has changed. Look at it again.');
}
async function undoBegin(row) {
  const { error } = await supabaseAdmin.from('Dispatch').update({ completion_proof: row.completion_proof || {} }).eq('id', row.id).eq('status', 'needs_attention');
  if (error) logger.error('dispatch.decision_not_taken_back', { dispatchId: row.id, error: error.message });
}

/** A decision that stopped halfway, made again by the sweep. */
async function finishBegun(row) {
  const { what, by, note } = row.completion_proof.decision;
  await decide({ dispatchId: row.id, adminId: by, what, note });
}

async function decideItem(row, proof) {
  const goods = require('./goods/handoff');
  const rail = require('./goods/money');
  const { isPaid } = require('./goods/policy');
  const resolved = { by: 'team', outcome: proof.decision.what === 'confirm' ? 'sorted' : 'give_back', at: proof.decision.at };
  const patch = { actor: 'team', completion_proof: { ...proof, resolved, call_off: undefined, deposit_proposal: undefined } };
  if (proof.decision.what === 'confirm') {
    const to = row.confirmed_at ? 'recorded' : goods.stoodAt(row);
    const now = row.status === 'needs_attention' ? (await store.transition(row.id, ['needs_attention'], to, patch)).dispatch : row;
    if (now.status === 'recorded') await goods.settleRecorded(now);
    return now;
  }
  const { refunded, pending } = isPaid(row.route_mode) ? await rail.giveBackAll(row) : { refunded: false };
  if (pending && row.status === 'needs_attention') return rail.awaitRefund(row, { how: 'support', keep: { resolved, decision: proof.decision } });
  const now = row.status === 'needs_attention' ? (await store.transition(row.id, ['needs_attention'], refunded ? 'refunded' : 'cancelled', patch)).dispatch : row;
  await require('./goods/floor').endFloor(row.id);
  return now;
}

// ── Who hears ────────────────────────────────────────────────

/** Who pays, and who is paid: for an item the owner is the one who is paid. */
const sidesOf = (row) => (isItem(row) ? { payer: row.accepted_fulfiller_id, payee: row.origin_user_id } : { payer: row.origin_user_id, payee: row.accepted_fulfiller_id });

/** What support decided, as one of the two reads it; null when support decided nothing. */
function noteFor(row, side) {
  const decision = row.completion_proof?.decision;
  if (!decision || decision.begun) return null;
  const amount = decision.cents ? money(decision.cents) : null;
  if (decision.what === 'confirm') {
    if (isItem(row)) return `Support looked at it: it goes on as before.${says(decision)}`;
    const goes = !amount ? '' : side === 'payee' ? ', and your payment is on its way' : decision.money === 'held' ? `, and your card is charged ${amount}` : `, and the ${amount} you paid goes to them`;
    return `Support looked at it: the work counts as confirmed${goes}.${says(decision)}`;
  }
  const back = !amount ? '' : side === 'payee' ? ' You aren’t paid for it: the money goes back.'
    : decision.money === 'held' ? ` The ${amount} hold on your card is released.` : ` The ${amount} goes back to your card.`;
  return `Support looked at it and ended this.${back}${says(decision)}`;
}

async function tell(row, decision) {
  const sides = sidesOf(row);
  const what = titleOf(row);
  const title = `Support decided: ${decision.what === 'give_back' ? `${what} has ended` : isItem(row) ? `${what} goes on` : `${what} counts as confirmed`}`;
  const send = (side) => {
    const userId = sides[side];
    const body = noteFor(row, side);
    const key = `dispatch-decided:${row.id}:${decision.what}:${side}`;
    if (!userId) return null;
    if (!isItem(row) && side === 'payee' && row.accepted_fulfiller_type === 'business') {
      return notices.toTeam(userId, { type: 'dispatch_status', title, body, link: notices.businessLink(userId, row.id), metadata: { dispatch_id: row.id, business_id: userId }, idempotencyKeyPrefix: key });
    }
    return notices.toPerson(userId, row, { type: 'dispatch_status', title, body, icon: isItem(row) ? '📦' : '🧰', idempotencyKey: key });
  };
  await Promise.all([send('payer'), send('payee')]);
  // A card that is charged without its owner's own press: they read it by email too.
  if (decision.what === 'confirm' && decision.money === 'held' && !isItem(row)) await require('./afterDone').emailRequester(row, title, [noteFor(row, 'payer')]);
}

/** Support hears by email that a request waits for them, from whom, and where to decide. Never throws. */
async function tellSupport(row, { side, notes = null }) {
  try {
    const [users, all] = await Promise.all([namesOf([row]), paymentsOf(row)]);
    const person = (id) => `${nameOf(users, id)}, ${users.get(id)?.email || 'no email on file'}`;
    const url = `${process.env.WEB_APP_URL || process.env.APP_URL || 'https://pantopus.com'}/app/admin/handovers?request=${row.id}`;
    const { state } = moneyOf(all, row);
    const cents = centsOf(all);
    const details = [['Request', titleOf(row)], ['Decide here', url], [isItem(row) ? 'Owner' : 'Asked by', person(row.origin_user_id)], [isItem(row) ? 'The other side' : 'Done by', person(row.accepted_fulfiller_id)],
      ['Reported by', side], ...(notes ? [['They said', notes]] : []), ['Money', cents ? `${money(cents)}, ${state === 'held' ? 'held on the card' : state === 'charged' ? 'charged and kept back' : state}` : 'none']];
    const line = 'Somebody said that something is wrong. Write to both, then decide. Nobody is paid before you do.';
    const escape = (value) => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    const sent = await require('../emailService').sendEmail({ to: process.env.SUPPORT_EMAIL || 'support@pantopus.com',
      subject: `[Request to decide] ${titleOf(row).replace(/\s+/g, ' ')}`.slice(0, 120),
      text: `${line}\n\n${details.map(([k, v]) => `${k}: ${v}`).join('\n')}`,
      html: `<p>${line}</p><p>${details.map(([k, v]) => `<strong>${escape(k)}:</strong> ${k === 'Decide here' ? `<a href="${escape(v)}">${escape(v)}</a>` : escape(v)}`).join('<br>')}</p>` });
    if (!sent?.success) throw new Error(sent?.error || 'not sent');
  } catch (err) {
    logger.error('dispatch.support_not_emailed', { dispatchId: row.id, error: err.message });
  }
}

module.exports = { list, decide, finishBegun, noteFor, tell, tellSupport };
