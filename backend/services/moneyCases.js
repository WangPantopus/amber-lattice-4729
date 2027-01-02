'use strict';

/**
 * Money whose owner or outcome nobody knows, in one list for staff: what it is, how much, since when, what the bank says, who has it, and how it ended.
 * On /app/admin/handovers beside the other things to look at (routes/paymentOps.js, /open-money).
 *
 *  - What is unresolved is read from the payments, refunds, withdrawals and Stripe's messages themselves, each time. Nothing has to be reported for it, and
 *    what clears up by itself leaves the list.
 *  - Three things have no such trace, so they are written down when they happen: a payment at Stripe that we have no record of (noteUnknown), a hold whose
 *    records contradict each other (report, by services/marketplace/holdWatchman.js and services/deals/spend/taskWatchman.js), and what Stripe
 *    tells us of a charge on an account that it doesn't let us into any more (noteUnreadable).
 *  - Who has one and what they wrote is a row of GigIncident with the type 'money_case', one for each `subject` (payment:<id>, withdrawal:<id>, refund:<id>,
 *    event:<id>, account:<id of our StripeAccount>, return:<id>, intent:<Stripe's id>). Never on the payment: several money paths write its whole metadata.
 *
 *  - A return that a shop has back and whose refund hasn't gone out for three days is here too. Staff can settle it another way and say so (settle):
 *    then nothing more is sent for it.
 *
 * Nothing here charges a card, lets a hold go, or gives money back. A refund that staff made at Stripe instead of ours can be closed here (close): Stripe's own
 * list says whether, and then whatever is left of the payment is paid out as usual. "Resolved" is what a person says: one that is still the same for us stays in sight below,
 * and comes back by itself when something else becomes wrong with it. Two who press at once: a change is made only on the row as it was read.
 */

const db = require('../config/supabaseAdmin');
const logger = require('../utils/logger');
const { soldBy } = require('./walletOrigins');

const TYPE = 'money_case';
const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const MOST = 200;
/** Pages of one kind that one look reads at most. */
const PAGES = 50;
const REFUND_WAITS = ['pending', 'requires_action'];
/** Stripe's messages that are about money. */
const MONEY_EVENTS = ['payment_intent', 'charge', 'refund', 'transfer', 'payout', 'checkout.session', 'invoice', 'customer.subscription'];
/** How long a resolved one stays in sight. One that is still the same for us stays longer. */
const RESOLVED_SHOWN = 14 * DAY;
/** Stripe sends a message again for three days. Older ones than this belong to no open question. */
const EVENTS_BACK = 60 * DAY;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SUBJECT = /^(?:(payment|withdrawal|refund|event|account|return):([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})|(intent):(pi_[A-Za-z0-9_]{1,200}))$/;

const KINDS = {
  capture_unknown: { title: 'A charge began, and nobody knows how it ended', next: 'The payout job asks Stripe each hour. If Stripe says it was charged and this stays here, our record never heard of it.' },
  payout_none: { title: 'Refunded in part, and nobody is paid the rest', next: 'The payout job pays out this kind of sale only when it is whole. Whose the rest is has to be settled by hand.' },
  payout_stuck: { title: 'Charged, and the payee’s share is stuck', next: 'The payout job tries again each hour. Their wallet may or may not have it already: look there before anything is paid by hand.' },
  fee_unknown: { title: 'A late cancellation’s fee, and nobody knows whether it was charged', next: 'The task’s own job asks Stripe again. If this is still here after a day, look at Stripe and at the list of late fees: it may not end by itself. Until it is known, the helper isn’t paid the fee and the rest of the hold isn’t let go.' },
  hold_over: { title: 'A card hold that is past its end', next: 'We still count it as held. If Stripe says it’s gone, nobody was charged, and the seller isn’t paid for it.' },
  hold_left: { title: 'A card hold that nobody charged', next: 'It should have been charged at once. It lapses after seven days, and then the seller is never paid.' },
  not_charged: { title: 'A finished task whose card wasn’t charged', next: 'The poster confirmed the work and the charge didn’t go through. The helper isn’t paid until it does.' },
  hold_stopped: { title: 'A hold that nobody had allowed, still on the card', next: 'Automatic holds stopped because of it. Look at the sale before the hold is let go.' },
  hold_unclear: { title: 'A hold whose records contradict each other', next: 'The payment and the purchase or booking it was for don’t agree. Look at both, and at Stripe, before anything is let go or charged.' },
  half_back: { title: 'An item that was given back in part, with the rest paid out', next: 'Its owner gave everything back, and one payment had gone to them already. Agree with them how the rest goes back, then refund it.' },
  withdrawal_unknown: { title: 'A withdrawal that left the wallet, with no transfer recorded', next: 'The payout job settles these each hour: it finds the transfer, sends it, or gives the money back. Never send it by hand before Stripe’s list was looked at.' },
  account_gone: { title: 'Money in a wallet, and its owner’s Stripe account was disconnected', next: 'Nothing can be paid out to them, and the money stays in their wallet. Ask them what happened. Once Stripe says that we can reach their account again, they open their payment settings, and then it can be paid out. An account they closed can’t be replaced in Pantopus yet: please don’t pay anybody by hand.' },
  charge_unread: { title: 'Charges on a Stripe account that is closed to us', next: '' },
  refund_open: { title: 'A refund that isn’t through', next: 'Until it is, the payment is neither given back nor paid out.', stopped: 'Nothing more is sent by itself. If the money is still owed, give it back at Stripe and then close this here. Until then the payment is neither given back nor paid out.', task: 'It is part of calling off a task, which ends only with our own refund: please don’t give it back at Stripe. If it doesn’t go through, whoever looks after Pantopus’s code finishes it together with the task.', disputed: 'The bank has a dispute on this payment, and that comes first: until it is over, nothing is given back and this can’t be closed. If the bank decides for the seller, this goes on here.' },
  return_waits: { title: 'A shop has something back, and its refund hasn’t gone out', next: 'The shop’s wallet doesn’t have enough for it. It goes by itself once it does; until then the shop can’t withdraw that much. If you settle it with them another way, say so here, and nothing more is sent.',
    disputed: 'The bank has a dispute on this payment, so nothing goes by itself. See how it ends before anything is given back: the bank may take the same money. If it was settled, say so here, and nothing more is sent.',
    was_disputed: 'The bank had a dispute on this payment, so our refund doesn’t go by itself. See at Stripe how it ended. If the customer still has to get this money, give it back there. Then say so here, and nothing more is sent.',
    retried: 'It hasn’t gone through yet, and is tried again by itself. If you settle it with them another way, say so here, and nothing more is sent.',
    stopped: 'It can’t go by itself: a refund of it failed, or something else was given back on this order since. Look at the payment at Stripe. If you gave it back there, or settled it another way, say so here, and nothing more is sent.' },
  refund_refused: { title: 'A refund that didn’t go through', next: (what) => {
    const sum = (cents) => require('./businessMoney/shared').money(cents);
    if (!(what.owed_cents > 0)) return 'This money hasn’t gone back to the payer, and nobody is paid: it is held. Refund it, or its payee can give it back again. If you resolve this instead, the payee is paid after two days.';
    const note = 'If you resolve this without a refund, write in the note how the customer got their money back.';
    if (what.keeps_cents > 0) return `${sum(what.owed_cents)} still has to go back: refund exactly that. ${sum(what.keeps_cents)} of the deposit is the owner’s, and they get it two days after the rest went back. Until then all of it is held, also when you resolve this. ${note}`;
    return `${sum(what.owed_cents)} still has to go back: refund it. ${what.closed ? 'The request was called off or given back, so nobody is paid.' : 'Nothing of it is the owner’s, so nobody is paid.'} It is held until then. ${note}`;
  } },
  release_open: { title: 'Letting a card hold go that isn’t through', next: 'Nobody was charged. Until it is through, the customer’s bank still shows the hold.' },
  event_failed: { title: 'A message from Stripe that we couldn’t take in', next: 'Stripe sends it again for three days. What it says may be missing on our side.' },
  unknown_held: { title: 'Stripe holds a card for a payment we have no record of', next: 'Somebody may see this hold at their bank, and nothing of ours would ever charge it or let it go.' },
  unknown_taken: { title: 'Stripe took a payment we have no record of', next: 'Somebody was charged, and nothing of ours knows what for. Nobody is paid for it until it is found out.' },
};
/** What staff do about the charges that an account's case keeps (noteUnreadable), beside whatever else is wrong with it. */
const CHARGES_NEXT = 'Stripe told us of the charges below, and we can’t read what they were for. Nobody’s membership was changed. Look at each charge at Stripe by hand; if Stripe doesn’t show it to us there either, ask the creator.';
const CHARGE_NEXT = {
  went_back: 'If it paid for a membership with them and its money went back, that membership has to end here too. This page can’t do that: whoever looks after Pantopus’s code does.',
  refund_failed: 'Where the bank sent a refund back, the member didn’t get that money, and the creator still owes it to them.',
  payment: 'Where somebody paid, it was a renewal, or they paid on a page that was open before the account was closed to us. We couldn’t check their membership, so they may not have what they paid for. We can’t give the money back or end it: the creator has to do both at Stripe.',
};
const chargesNext = (charges) => [CHARGES_NEXT, ...new Set(unsettled(charges).map((one) => CHARGE_NEXT[one.what] || CHARGE_NEXT.went_back))].join(' ');
const SOLD = {
  task: 'A task', tip: 'A tip', invoice: 'An invoice', pay_link: 'A payment link', invoice_tip: 'A tip on an invoice', booking: 'A booking', booking_deposit: 'A booking deposit', booking_tip: 'A tip on a booking', package: 'A package',
  plan_spot: 'A spot in a plan', plan_bill: 'A plan’s bill', plan_tip: 'A tip in a plan', catalog_order: 'A shop order', catalog_item: 'A shop item', gift_card: 'A gift card', marketplace_order: 'A Marketplace sale', dispatch: 'A request',
  cancellation_fee: 'A cancellation or no-show fee', donation: 'A donation', gift: 'A gift',
};

const fail = (code, message, statusCode = 409) => Object.assign(new Error(message), { code, statusCode });
const unavailable = (what, error) => Object.assign(new Error(`Money cases: ${what} could not be read or saved: ${error?.message || 'no answer'}`), { statusCode: 503, code: 'UNAVAILABLE' });
const rows = async (query, what) => { const { data, error } = await query; if (error) throw unavailable(what, error); return data || []; };
const same = (a, b) => Boolean(a) && Boolean(b) && String(a) === String(b);
const parsed = (text) => { try { return JSON.parse(text) || {}; } catch { return {}; } };
const keyOf = (subject) => { const [, table, id, intent, intentId] = SUBJECT.exec(String(subject || '')) || []; return table || intent ? { table: table || intent, id: id || intentId } : null; };
const logOf = (row) => { const { log } = parsed(row?.resolution); return Array.isArray(log) ? log : []; };
/** The charges that were written down for an account, each once, the first one first. `settled`: when somebody resolved the case with it on it. */
const chargesOf = (row) => { const { charges } = parsed(row?.description); return Array.isArray(charges) ? charges : []; };
const unsettled = (charges) => charges.filter((one) => !one.settled);
const latest = (...at) => at.filter(Boolean).sort((a, b) => Date.parse(a) - Date.parse(b)).pop() || null;

// ── What is unresolved right now ───────────────────────────────

// Whole rows: whoever pays a share reckons it from all of its terms (jobs/processPendingTransfers.js shareOf).
const PAYMENT = '*, meta_type:metadata->>type, gig_fee:metadata->gig_fee';
/** The fee that is to be charged out of a task's hold, while it isn't yet, or null: the rest of the hold is let go with it. */
const feeToCome = (payment) => (payment.gig_fee?.state === 'pending' && Number.isSafeInteger(payment.gig_fee.fee_cents) ? payment.gig_fee.fee_cents : null);
/** `turned`: when our record of it last changed, where the same thing can go wrong with it a second time. */
const ofPayment = (kind, payment, { since, turned, cents = feeToCome(payment) ?? payment.amount_total }) => ({
  subject: `payment:${payment.id}`, kind, cents, currency: payment.currency, since, turned, sold: SOLD[feeToCome(payment) === null ? soldBy(payment) : 'cancellation_fee'] || null, payer_id: payment.payer_id, payee_id: payment.payee_id, guest: Boolean(payment.is_guest),
  gig_id: payment.gig_id, payment_id: payment.id, intent_id: payment.stripe_payment_intent_id,
});

/** A refund of which the bank gave the customer a part: what was asked for, what the bank took, and what is missing. */
const partWords = (asked, { tookCents, missingCents }) => `Asked for: ${money(asked)}. Taken by the bank in a dispute: ${money(tookCents)}${tookCents ? '' : ', as the bank gave it back to us'}. Still missing: ${money(missingCents)}. Nothing more is sent by itself. ${
  missingCents ? `Give the ${money(missingCents)} back at Stripe and then close this here.` : 'Close this here.'} Until then nobody is paid what is left of the payment.`;

/** A share that wasn't paid out, with the sum from whatever pays it. Null when nothing is left for anybody. */
function ofPayout(payment, since) {
  const { cents, none } = require('../jobs/processPendingTransfers').shareOf(payment);
  return cents === 0 ? null : ofPayment(none ? 'payout_none' : 'payout_stuck', payment, { since, turned: payment.updated_at, cents });
}

/** Whether somebody still has to look: nobody said how it ended, something else is wrong with it now, or the same thing went wrong again after that. */
function isOpen(row, problem) {
  if (!row || row.status === 'open') return true;
  // (What was written down opens its row itself: report.)
  if (!problem || problem.written) return false;
  return problem.kind !== parsed(row.description).kind || Date.parse(problem.turned || problem.since) > Date.parse(row.resolved_at);
}

/**
 * Everything that our own records leave open, by subject, and the rows that staff have for it. `only`: one of them. Of each kind it reads on, the oldest
 * first, until MOST of them wait for somebody: resolved ones never stand in the way of newer ones. `more`: a kind has more than that.
 */
async function problems(only = null, now = Date.now()) {
  const found = new Map();
  const cases = new Map();
  let more = false;
  const ago = (ms) => new Date(now - ms).toISOString();
  const wants = (table) => !only || only.table === table;
  const one = (query, column = 'id') => (only ? query.eq(column, only.id) : query);
  const reads = [];
  /** `query`: a fresh one for each page. `make`: its rows as problems, null for one that is none. */
  const collect = (what, query, make) => reads.push((async () => {
    const mine = [];
    for (let from = 0, waiting = 0; ; from += MOST) {
      if (from >= PAGES * MOST) { more = true; break; }
      const page = await rows(query().order('id').range(from, from + MOST - 1), what);
      const items = (await make(page)).filter(Boolean);
      for (const [subject, row] of await casesOf(items.map((item) => item.subject))) cases.set(subject, row);
      mine.push(...items);
      waiting += items.filter((item) => isOpen(cases.get(item.subject), item)).length;
      if (page.length < MOST) break;
      if (waiting >= MOST) { more = true; break; }
    }
    return mine;
  })());
  const payments = (what, where, make) => collect(what, () => where(one(db.from('Payment').select(PAYMENT))), make);
  if (wants('payment')) {
    payments('captures', (q) => q.eq('payment_status', 'capture_pending').lte('updated_at', ago(30 * MINUTE)).order('updated_at'), (list) => list.map((p) => ofPayment('capture_unknown', p, { since: p.updated_at })));
    payments('payouts', (q) => q.in('payment_status', ['transfer_scheduled', 'transfer_pending']).lte('updated_at', ago(30 * MINUTE)).order('updated_at'), (list) => list.map((p) => ofPayout(p, p.updated_at)));
    // What the payout job should have paid by now, by its own rules: also what is left after a part refund, and never what waits for its visit or plan, or for the bank's dispute.
    payments('waiting payouts', (q) => q.in('payment_status', ['captured_hold', 'refunded_partial']).is('transfer_completed_at', null).or(`cooling_off_ends_at.lte."${ago(2 * HOUR)}",and(cooling_off_ends_at.is.null,created_at.lte."${ago(50 * HOUR)}")`)
      .or(`payout_after.is.null,payout_after.lte."${ago(2 * HOUR)}"`).or(require('../jobs/processPendingTransfers').NO_OPEN_DISPUTE).order('cooling_off_ends_at'), (list) => list.map((p) => ofPayout(p, latest(p.cooling_off_ends_at || p.created_at, p.payout_after))));
    payments('stopped holds', (q) => q.eq('payment_status', 'authorized').not('metadata->>hold_stopped_at', 'is', null).order('created_at'), (list) => list.map((p) => ofPayment('hold_stopped', p, { since: p.metadata.hold_stopped_at })));
    collect('confirmed tasks', () => (only ? db.from('Gig').select('id, payment_id, owner_confirmed_at').eq('payment_id', only.id) : db.from('Gig').select('id, payment_id, owner_confirmed_at').not('payment_id', 'is', null))
      .eq('payment_status', 'authorized').lte('owner_confirmed_at', ago(30 * MINUTE)).order('owner_confirmed_at'), async (gigs) => {
      const held = await byId('Payment', PAYMENT, gigs.map((gig) => gig.payment_id));
      return gigs.map((gig) => (held.get(gig.payment_id)?.payment_status === 'authorized' ? ofPayment('not_charged', held.get(gig.payment_id), { since: gig.owner_confirmed_at }) : null));
    });
    // A task called off late: its fee is charged out of the hold, and the payment reads held until Stripe has answered (gigStopService.js).
    collect('late cancellation fees', () => (only ? db.from('GigStopRequest').select('id, payment_id, created_at, terms, late_fee').eq('payment_id', only.id) : db.from('GigStopRequest').select('id, payment_id, created_at, terms, late_fee').not('payment_id', 'is', null))
      .or('state.eq.pending,and(state.eq.completed,late_fee->>decided.eq.stand,late_fee->settled_at.is.null)').eq('financial_action', 'fee').lte('created_at', ago(30 * MINUTE)).order('created_at'), async (stops) => {
      const held = await byId('Payment', PAYMENT, stops.map((stop) => stop.payment_id));
      // One that somebody asked us to look at ends its stop first and waits for our answer: it counts from the moment we said that it stands.
      const waits = ({ late_fee: fee }) => fee?.waived_by || (fee?.asked_at && !(fee.decided === 'stand' && Date.parse(fee.decided_at) <= now - 30 * MINUTE));
      return stops.map((stop) => { const payment = waits(stop) ? null : held.get(stop.payment_id); return ['authorized', 'capture_pending'].includes(payment?.payment_status) ? { ...ofPayment('fee_unknown', payment, { since: stop.late_fee?.decided_at || stop.created_at, cents: stop.terms?.policyFeeCents ?? null }), sold: SOLD.cancellation_fee } : null; });
    });
    payments('ended holds', (q) => q.eq('payment_status', 'authorized').lte('authorization_expires_at', ago(6 * HOUR)).order('authorization_expires_at'), (list) => list.map((p) => ofPayment('hold_over', p, { since: p.authorization_expires_at })));
    // These are charged the moment the card is held. (A shop order, a request, a booking and a Marketplace sale wait for somebody's yes.)
    payments('left holds', (q) => q.eq('payment_status', 'authorized').lte('updated_at', ago(HOUR)).or('sold_type.in.(invoice,pay_link,invoice_tip,package,gift_card,gift,plan_spot,plan_bill,plan_tip),metadata->>type.in.(invoice_payment,gift_card,support_train_gift_fund,plan_payment,plan_check,plan_tip)').order('updated_at'),
      (list) => list.map((p) => ofPayment('hold_left', p, { since: p.held_at || p.updated_at })));
    // A refund made in Stripe's own pages has no request of ours: what is on its way is what Stripe told us (PaymentRefundReceipt).
    payments('refunds on their way', (q) => q.eq('payment_status', 'refund_pending').lte('updated_at', ago(HOUR)).order('updated_at'), async (list) => {
      const of = async (table, columns) => { const out = new Map(); for (const row of await inParts(list.map((p) => p.id), (ids) => db.from(table).select(columns).in('payment_id', ids).in('status', REFUND_WAITS), table)) out.set(row.payment_id, [...(out.get(row.payment_id) || []), row]); return out; };
      const [asked, told] = await Promise.all([of('PaymentRefundRequest', 'payment_id'), of('PaymentRefundReceipt', 'payment_id, provider_refund_id, amount_cents, provider_created_at')]);
      return list.map((p) => {
        if (asked.has(p.id)) return null;
        const waits = (told.get(p.id) || []).sort((a, b) => Date.parse(a.provider_created_at) - Date.parse(b.provider_created_at));
        return { ...ofPayment('refund_open', p, { since: waits[0]?.provider_created_at || p.updated_at, cents: waits.length ? waits.reduce((sum, one) => sum + one.amount_cents, 0) : null }), refund_id: waits[0]?.provider_refund_id };
      });
    });
  }
  if (wants('withdrawal')) {
    collect('withdrawals', () => one(db.from('WalletTransaction').select('id, user_id, amount, currency, created_at')).eq('type', 'withdrawal').is('stripe_transfer_id', null).neq('status', 'reversed').lte('created_at', ago(90 * MINUTE)).order('created_at'),
      (list) => list.map((tx) => ({ subject: `withdrawal:${tx.id}`, kind: 'withdrawal_unknown', cents: Number(tx.amount), currency: tx.currency, since: tx.created_at, payee_id: tx.user_id })));
  }
  if (wants('account')) {
    collect('disconnected accounts', () => one(db.from('StripeAccount').select('id, user_id, disconnected_at:requirements->>disconnected_at')).eq('payouts_enabled', false).not('requirements->>disconnected_at', 'is', null).order('requirements->>disconnected_at'), async (list) => {
      const wallets = new Map((await inParts(list.map((a) => a.user_id), (ids) => db.from('Wallet').select('user_id, balance, currency').in('user_id', ids).gt('balance', 0), 'wallets')).map((wallet) => [wallet.user_id, wallet]));
      return list.map((a) => { const wallet = wallets.get(a.user_id); return wallet ? { subject: `account:${a.id}`, kind: 'account_gone', cents: Number(wallet.balance), currency: wallet.currency, since: a.disconnected_at, payee_id: a.user_id } : null; });
    });
  }
  if (wants('refund')) {
    const refunds = require('./paymentRefundService');
    collect('refunds', () => one(db.from('PaymentRefundRequest').select(`id, operation, amount_cents, currency, status, created_at, provider_refund_id, provider_status, payment:payment_id(${PAYMENT})`)).in('status', REFUND_WAITS)
      // Also a newer one that the admins were told of: the email links to it.
      .or(`created_at.lte."${ago(HOUR)}",and(operation.eq.refund,provider_refund_id.is.null,provider_status.match."${refunds.ADMINS_TOLD}")`).order('created_at'), async (list) => {
      const tasks = new Set((await inParts(list.map((r) => r.id), (ids) => db.from('GigStopRequest').select('id').in('id', ids), 'called-off tasks')).map((stop) => stop.id));
      const missing = await refunds.missingByRequest(list);
      return list.map((r) => ({ ...(r.payment ? ofPayment('refund_open', r.payment, {}) : {}), subject: `refund:${r.id}`, kind: r.operation === 'release' ? 'release_open' : 'refund_open', cents: r.amount_cents, currency: r.currency, since: r.created_at, refund_id: r.provider_refund_id,
        ...(r.operation === 'refund' && r.status === 'pending' && !r.provider_refund_id ? (tasks.has(r.id) ? { task: true } : r.payment && refunds.inDispute(r.payment) ? { disputed: true } : { closes: true }) : {}), ...(refunds.waitsForPerson(r) ? { stopped: true } : {}),
        // It comes up again when a dispute of it ends, whatever somebody wrote about it before.
        ...(missing.has(r.id) ? { part: missing.get(r.id), turned: latest(r.created_at, ...require('./disputeDesk').entriesOf(r.payment.dispute).map((one) => one.closed_at)) } : {}) }));
    });
  }
  if (wants('return')) {
    // What a shop has back: three days after it pressed (due_at), while nobody settled it by hand (businessCommerce/orderReturns.js).
    collect('returns', () => one(db.from('AgentRequest').select('id, user_id, subject, outcome, due_at')).eq('kind', 'order_return').eq('status', 'waiting').eq('outcome->>state', 'refunding').is('outcome->hand', null).lte('due_at', ago(0)).order('due_at'), async (list) => {
      const orders = await byId('BusinessOrder', 'id, payment_id', list.map((r) => r.outcome.order_id));
      const paid = await byId('Payment', PAYMENT, [...orders.values()].map((order) => order.payment_id));
      return list.map((r) => {
        const payment = paid.get(orders.get(r.outcome.order_id)?.payment_id);
        return { ...(payment ? ofPayment('return_waits', payment, {}) : { sold: SOLD.catalog_order, payer_id: r.user_id, payee_id: r.subject.id }), subject: `return:${r.id}`, kind: 'return_waits', cents: r.outcome.back.cents, since: r.outcome.back.at, settles: true,
          ...(payment?.dispute_id ? (require('./paymentRefundService').inDispute(payment) ? { disputed: true } : { was_disputed: true }) : r.outcome.wait?.why === 'pantopus' ? { stopped: true } : r.outcome.wait?.why === 'balance' ? {} : { retried: true }) };
      });
    });
  }
  if (wants('event')) {
    collect('messages', () => one(db.from('StripeWebhookEvent').select('id, event_type, created_at, stripe_event_id, object_id:event_data->object->>id, intent_id:event_data->object->>payment_intent, amount:event_data->object->amount, total:event_data->object->amount_total, paid:event_data->object->amount_paid, currency:event_data->object->>currency'))
      .eq('processed', false).or(MONEY_EVENTS.map((name) => `event_type.like.${name}.*`).join(',')).lte('created_at', ago(HOUR)).gte('created_at', ago(EVENTS_BACK)).order('created_at'),
    (list) => list.map((e) => ({ subject: `event:${e.id}`, kind: 'event_failed', cents: [e.amount, e.total, e.paid].find(Number.isSafeInteger) ?? null, currency: e.currency, since: e.created_at, event: `${e.event_type} (${e.stripe_event_id})`, intent_id: e.intent_id || (String(e.object_id).startsWith('pi_') ? e.object_id : null) })));
  }
  for (const items of await Promise.all(reads)) for (const item of items) if (!found.has(item.subject)) found.set(item.subject, item);
  return { found, more, cases };
}

const ours = (columns = '*') => db.from('GigIncident').select(columns).eq('type', TYPE);
/** Rows for many ids, a hundred at a time. */
async function inParts(ids, query, what) {
  const wanted = [...new Set(ids.filter(Boolean))];
  const out = [];
  for (let i = 0; i < wanted.length; i += 100) out.push(...await rows(query(wanted.slice(i, i + 100)), what));
  return out;
}
const casesOf = async (subjects) => new Map((await inParts(subjects, (some) => ours().in('subject', some), 'list')).map((row) => [row.subject, row]));
const byId = async (table, columns, ids) => new Map((await inParts(ids, (some) => db.from(table).select(columns).in('id', some), table)).map((row) => [row.id, row]));

/** Of these refunds the ones that are still a case, by id, each with its sums. What is one is said in services/dispatch/payments.js (openRefund), and nowhere else. */
async function refusedStill(ids) {
  const { refundsOfMany, openRefund } = require('./dispatch/payments');
  const asked = await byId('PaymentRefundRequest', `id, payment_id, provider_refund_id, payment:payment_id(${PAYMENT})`, ids);
  const all = await refundsOfMany([...asked.values()].map((one) => one.payment_id));
  const requests = await byId('Dispatch', 'id, status, dispatch_kind, deposit_payment_id, completion_proof', [...asked.values()].map((one) => one.payment?.sold_id).filter(Boolean));
  const out = new Map();
  for (const [id, one] of asked) {
    if (!one.payment || one.payment.transfer_completed_at || !['captured_hold', 'refunded_partial', 'refund_pending'].includes(one.payment.payment_status)) continue;
    const open = openRefund(one.payment, all.get(one.payment_id), requests.get(one.payment.sold_id));
    if (open && same(open.asked.id, id)) out.set(id, { ...one, ...open, cents: open.owed_cents || open.asked.amount_cents });
  }
  return out;
}

/** What was written down when it happened, as it is now: null once a payment of ours knows it, or its hold is gone. */
async function written(list) {
  const out = new Map();
  // What was reported, whatever the list has called it since.
  const notes = list.map((row) => { const was = parsed(row.description); return { row, note: { ...was, kind: was.reported, since: was.reported_since || was.since }, key: keyOf(row.subject) }; });
  const ofAPayment = ['hold_unclear', 'half_back'];
  const held = await byId('Payment', PAYMENT, notes.filter((one) => ofAPayment.includes(one.note.kind) && one.key.table === 'payment').map((one) => one.key.id));
  const intents = notes.filter((one) => one.key.table === 'intent').map((one) => one.key.id);
  const known = new Set((await inParts(intents, (some) => db.from('Payment').select('stripe_payment_intent_id').in('stripe_payment_intent_id', some), 'payments')).map((row) => row.stripe_payment_intent_id));
  const refused = await refusedStill(notes.filter((one) => one.note.kind === 'refund_refused' && one.key.table === 'refund').map((one) => one.key.id));
  for (const { row, note, key } of notes) {
    if (note.kind === 'refund_refused') {
      const request = refused.get(key.id);
      if (request) out.set(row.subject, { ...ofPayment('refund_refused', request.payment, { since: note.since, cents: request.cents }), subject: row.subject, refund_id: request.provider_refund_id, written: true,
        owed_cents: request.owed_cents, keeps_cents: request.keeps_cents, closed: request.closed });
    } else if (note.kind === 'charge_unread' && key.table === 'account') {
      // (Its sums are the charges' own. The row may still have one of a wallet.)
      if (unsettled(chargesOf(row)).length) out.set(row.subject, { subject: row.subject, written: true, kind: note.kind, cents: null, since: note.since, payee_id: note.payee_id });
    } else if (key.table === 'intent') {
      if (!known.has(key.id)) out.set(row.subject, { subject: row.subject, written: true, kind: note.kind, cents: note.cents, currency: note.currency, since: note.since, sold: null, payer_id: note.payer_id, payee_id: note.payee_id, gig_id: note.gig_id, intent_id: key.id });
    } else if (ofAPayment.includes(note.kind)) {
      const payment = held.get(key.id);
      if (!payment) out.set(row.subject, { subject: row.subject, written: true, kind: note.kind, cents: note.cents, since: note.since, payment_id: key.id });
      else if (!['canceled', 'failed', 'refunded_full'].includes(payment.payment_status)) out.set(row.subject, { ...ofPayment(note.kind, payment, { since: note.since }), written: true });
    }
  }
  return out;
}

// ── For staff ──────────────────────────────────────────────────

const staff = () => require('./crewDay/caseFile').staff();

/**
 * The open ones, the oldest first, then the resolved ones of the last two weeks and those that are still the same for us. `find`: one of them, by its subject.
 * `more`: some kind has more than fit, and they come up as these are settled.
 */
async function list({ adminId, find = null }, now = Date.now()) {
  const only = find ? keyOf(find) : null;
  if (find && !only) throw fail('NOT_FOUND', 'This could not be found.', 404);
  const [{ found, more, cases }, kept, team] = await Promise.all([
    problems(only, now),
    // (Dismissed: Stripe let it go before anybody looked.)
    only ? rows(ours().eq('subject', find).neq('status', 'dismissed'), 'list')
      : Promise.all([rows(ours().eq('status', 'open').order('created_at').limit(1000), 'list'), rows(ours().eq('status', 'resolved').order('resolved_at', { ascending: false }).limit(1000), 'list')]).then((two) => two.flat()),
    staff(),
  ]);
  for (const row of kept) cases.set(row.subject, row);
  /** What our own records still say, whatever somebody wrote about it. */
  const live = new Set(found.keys());
  for (const [subject, problem] of await written([...cases.values()])) if (!found.has(subject)) found.set(subject, problem);
  const items = [];
  for (const subject of new Set([...found.keys(), ...cases.keys()])) {
    const problem = found.get(subject) || null;
    const row = cases.get(subject) || null;
    const was = parsed(row?.description);
    const open = isOpen(row, problem);
    // It cleared up, and nobody had it.
    if (open && !problem && !row.owner_user_id) continue;
    if (!open && !live.has(subject) && Date.parse(row.resolved_at) < now - RESOLVED_SHOWN && !only) continue;
    items.push({ problem, row, was, open, still: live.has(subject) });
  }
  const people = await byId('User', 'id, name, username', items.flatMap(({ problem, was }) => [problem?.payer_id || was.payer_id, problem?.payee_id || was.payee_id]).filter((id) => UUID.test(String(id))));
  const name = (id) => { const person = people.get(id); return person ? person.name || person.username || 'No name' : null; };
  const member = (id) => team.find((one) => same(one.id, id))?.name || 'Former staff';
  const view = ({ problem, row, was, open, still }) => {
    const what = { ...was, ...(problem || {}) };
    // Resolved before, and now something else is wrong with it: nobody has it.
    const owner = row?.status === 'open' ? row.owner_user_id : null;
    const kind = KINDS[what.kind] || { title: 'Money that nobody could place', next: '' };
    const charges = chargesOf(row);
    const next = open && problem ? (problem.task && kind.task) || (problem.disputed && kind.disputed) || (problem.was_disputed && kind.was_disputed) || (problem.part && partWords(problem.cents, problem.part)) || (problem.stopped && kind.stopped) || (problem.retried && kind.retried) || (typeof kind.next === 'function' ? kind.next(problem) : kind.next) : null;
    return {
      subject: problem?.subject || row.subject, kind: what.kind, state: open ? 'open' : 'resolved', title: kind.title, next: open && problem && unsettled(charges).length ? [next, chargesNext(charges)].filter(Boolean).join(' ') : next,
      /** Open, and nothing is wrong any more; resolved, and our records still say the same. */
      cleared: open && !problem, still: !open && still, sold: what.sold || null, amount_cents: what.cents ?? null, currency: String(what.currency || 'usd').toLowerCase(), since: what.since || row?.created_at || null,
      payer: name(what.payer_id) || (what.guest ? 'A guest' : null), payee: name(what.payee_id), gig_id: what.gig_id || null, payment_id: what.payment_id || null, intent_id: what.intent_id || null, event: what.event || null, charges,
      owner: owner ? { id: owner, name: member(owner), you: same(owner, adminId) } : null,
      log: logOf(row).map((step) => ({ did: step.did, by: member(step.by), at: step.at, note: step.note || null })),
      can: !open ? ['reopen'] : [...(same(owner, adminId) ? [] : ['take']), ...(!owner || same(owner, adminId) ? [...(problem?.closes ? ['close'] : []), problem?.settles ? 'settle' : 'resolve'] : [])],
    };
  };
  const at = (one) => Date.parse(one.since) || 0;
  const all = items.map(view);
  return { open: all.filter((one) => one.state === 'open').sort((a, b) => at(a) - at(b)), resolved: all.filter((one) => one.state === 'resolved').sort((a, b) => at(b) - at(a)).slice(0, MOST), more };
}

async function oneOf(subject, adminId) {
  const { open, resolved } = await list({ adminId, find: subject });
  const item = open[0] || resolved[0];
  if (!item) throw fail('GONE', 'This has cleared up by itself. It isn’t on the list any more.');
  return item;
}
const rowOf = async (subject) => (await rows(ours().eq('subject', subject), 'case'))[0] || null;
/** What the row keeps of it, for when our records don't show it any more. What was reported stays in its own field: see report. */
async function snapshot(subject) {
  const only = keyOf(subject);
  const { found } = await problems(only);
  const row = await rowOf(subject);
  const problem = found.get(subject) || (row ? (await written([row])).get(subject) : null);
  if (!problem) return null;
  const { reported, reported_since } = parsed(row?.description); // (Its charges: change)
  return JSON.stringify(Object.fromEntries(Object.entries({ ...problem, reported, reported_since }).filter(([key, value]) => !['subject', 'written', 'turned', 'closes', 'settles', 'stopped', 'retried', 'task', 'disputed', 'was_disputed'].includes(key) && value != null)));
}
/** The row that keeps who has it. Made when somebody first does something with it; the same press twice makes one. */
async function ensure(subject, description) {
  const before = await rowOf(subject);
  if (before) return before;
  const { data, error } = await db.from('GigIncident').insert({ type: TYPE, status: 'open', subject, description }).select('*').single();
  if (!error) return data;
  const now = error.code === '23505' ? await rowOf(subject) : null;
  if (!now) throw unavailable('case', error);
  return now;
}
/**
 * Writes only on the row as it was read: the same state, person and end, and for an account the same number of charges. Null when somebody was faster. Whatever
 * is written, the charges that the row has stay on it, each as `mark` makes it.
 */
async function change(row, values, mark = null) {
  const charges = chargesOf(row);
  const was = parsed(row.description);
  const kept = charges.length && (mark || (values.description && !chargesOf(values).length))
    ? { description: withCharges({ ...(values.description ? parsed(values.description) : was), reported: was.reported, reported_since: was.reported_since }, mark ? charges.map(mark) : charges) } : {};
  let query = db.from('GigIncident').update({ ...values, ...kept }).eq('id', row.id).eq('type', TYPE).eq('status', row.status);
  query = row.owner_user_id ? query.eq('owner_user_id', row.owner_user_id) : query.is('owner_user_id', null);
  query = row.resolved_at ? query.eq('resolved_at', row.resolved_at) : query.is('resolved_at', null);
  // (They are only ever added, so their number says whether one came in between.)
  if (keyOf(row.subject)?.table === 'account') query = charges.length ? query.like('description', `%"charges_count":${charges.length},%`) : query.or('description.is.null,description.not.like.*charges_count*');
  const { data, error } = await query.select('*').maybeSingle();
  if (error) throw unavailable('change', error);
  return data;
}
const withCharges = (what, charges) => JSON.stringify({ ...what, charges_count: charges.length, charges });
const step = (row, did, adminId, note = null) => JSON.stringify({ log: [...logOf(row), { did, by: adminId, at: new Date().toISOString(), ...(note ? { note } : {}) }] });
const nowWith = async (row) => fail('CHANGED', row?.owner_user_id ? `${(await staff()).find((one) => same(one.id, row.owner_user_id))?.name || 'Somebody else'} has this one.` : 'This has changed. Look at it again.');

/** Nobody has it, or `from` does and hands it over by word of mouth: what the page showed. Two who press at once: one has it, the other reads who. */
async function take({ subject, adminId, from = null }) {
  const item = await oneOf(subject, adminId);
  if (item.state !== 'open') throw fail('CLOSED', 'This is resolved already.');
  const description = await snapshot(subject);
  const row = await ensure(subject, description);
  if (row.status === 'open' && same(row.owner_user_id, adminId)) return row;
  if (row.status === 'open' && row.owner_user_id && !same(row.owner_user_id, from)) throw await nowWith(row);
  const given = await change(row, { owner_user_id: adminId, status: 'open', resolved_at: null, resolved_by: null, ...(description ? { description } : {}), resolution: step(row, 'taken', adminId) });
  if (given) return given;
  const now = await rowOf(subject);
  if (now?.status === 'open' && same(now.owner_user_id, adminId)) return now; // the same press twice
  throw await nowWith(now);
}

/** Whether staff closed a refused refund: its payee may be paid (services/dispatch/payments.js keptBack). Nothing else says so, also not one closed while it was only late. */
async function isLetGo(subject) {
  const row = await rowOf(subject);
  return row?.status === 'resolved' && parsed(row.description).reported === 'refund_refused';
}
async function letGo(subject) {
  const [request] = await rows(db.from('PaymentRefundRequest').select('payment:payment_id(sold_id)').eq('id', keyOf(subject).id), 'refund');
  if (!request?.payment?.sold_id) return;
  const [dispatch] = await rows(db.from('Dispatch').select('id, status').eq('id', request.payment.sold_id), 'request');
  if (['confirmed', 'recorded'].includes(dispatch?.status)) await require('./dispatch/payments').unfreeze(dispatch.id);
}

/** How it ended, for staff alone. `kind` and `charges`: what the page showed, and how many charges: something else may have become wrong meanwhile. It moves no money itself. */
async function resolve({ subject, adminId, note, kind, charges = 0 }) {
  const say = String(note || '').trim();
  if (say.length < 5 || say.length > 500) throw fail('NOTE', 'Write how it ended, in 5 to 500 letters.', 400);
  // A refused refund is let go with it, as far as it is the payee's: that goes out after its two days. (The same press again finishes that.)
  const ended = async (row) => { if (parsed(row.description).reported === 'refund_refused') await letGo(subject); return row; };
  const again = (row) => { const last = logOf(row).pop(); return row?.status === 'resolved' && same(row.resolved_by, adminId) && last?.did === 'resolved' && last.note === say; };
  const item = await oneOf(subject, adminId);
  // Written down alone it would still keep the shop's money.
  if (item.can.includes('settle')) throw fail('CHANGED', 'This has changed. Look at it again.');
  const before = await rowOf(subject);
  if (item.state !== 'open') { if (again(before)) return ended(before); throw fail('CLOSED', 'This is resolved already.'); }
  if (item.kind !== kind) throw fail('CHANGED', 'This has changed. Look at it again.');
  const description = await snapshot(subject);
  const row = before || await ensure(subject, description);
  if (row.status === 'open' && row.owner_user_id && !same(row.owner_user_id, adminId)) throw await nowWith(row);
  // One that came while they wrote: nobody has looked at it yet.
  if (chargesOf(row).length !== charges) throw fail('CHANGED', 'Another charge has come. Look at it again.');
  const at = new Date().toISOString();
  const done = await change(row, { owner_user_id: adminId, status: 'resolved', resolved_at: at, resolved_by: adminId, ...(description ? { description } : {}), resolution: step(row, 'resolved', adminId, say) },
    (one) => ({ ...one, settled: one.settled || at }));
  if (done) return ended(done);
  const now = await rowOf(subject);
  if (again(now)) return ended(now);
  throw await nowWith(now);
}

/** It wasn't over after all: whoever says so has it. What was settled with it is open again, and what was settled before that isn't. */
async function reopen({ subject, adminId }) {
  const row = await rowOf(subject);
  if (!row) throw fail('NOT_FOUND', 'This could not be found.', 404);
  if (row.status === 'open') { if (same(row.owner_user_id, adminId)) return row; throw await nowWith(row); }
  const done = await change(row, { owner_user_id: adminId, status: 'open', resolved_at: null, resolved_by: null, resolution: step(row, 'reopened', adminId) },
    ({ settled, ...one }) => (settled && Date.parse(settled) !== Date.parse(row.resolved_at) ? { ...one, settled } : one));
  if (done) return done;
  const now = await rowOf(subject);
  if (now?.status === 'open' && same(now.owner_user_id, adminId)) return now;
  throw await nowWith(now);
}

/**
 * Staff gave it back at Stripe: our own refund is closed, and what is left of the payment goes its usual way. Stripe's own list decides whether it may be
 * (paymentRefundService.closeByHand, which also keeps who closed it and when). The same press again answers the same, and finishes what was cut off.
 */
async function close({ subject, adminId }) {
  const key = keyOf(subject);
  if (key?.table !== 'refund') throw fail('NOT_FOUND', 'This could not be found.', 404);
  const before = await rowOf(subject);
  if (before?.status === 'open' && before.owner_user_id && !same(before.owner_user_id, adminId)) throw await nowWith(before);
  // Kept now: once it is closed our records don't show it any more.
  const description = await snapshot(subject);
  const refunds = require('./paymentRefundService');
  const request = await refunds.closeByHand(key.id, adminId);
  const { at, by, givenCents } = refunds.settledBy(request);
  const payment = (await byId('Payment', 'id, dispute', [request.payment_id])).get(request.payment_id);
  const took = refunds.tookOf(payment, request).since;
  const note = `Stripe shows ${money(givenCents)} given back since it was asked for.${took ? ` The bank gave the customer ${money(took)} after a dispute.` : ''} Our own refund of ${money(request.amount_cents)} isn’t sent any more.`;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const row = await rowOf(subject) || await ensure(subject, description || JSON.stringify({ kind: 'refund_open', cents: request.amount_cents, currency: request.currency, since: request.created_at, payment_id: request.payment_id }));
    if (logOf(row).some((one) => one.did === 'closed')) return row;
    const done = await change(row, { owner_user_id: by, status: 'resolved', resolved_at: new Date().toISOString(), resolved_by: by, ...(description ? { description } : {}),
      resolution: JSON.stringify({ log: [...logOf(row), { did: 'closed', by, at, note }] }) });
    if (done) return done;
  }
  throw unavailable('close');
}

/**
 * A return whose refund staff settled another way, with how: from here nothing more is sent for it, the shop's money is free, and the return ends
 * (orderReturns.settleByHand). Nobody is told the words but staff. The same press again answers the same, and finishes what was cut off.
 */
async function settle({ subject, adminId, note }) {
  const key = keyOf(subject);
  if (key?.table !== 'return') throw fail('NOT_FOUND', 'This could not be found.', 404);
  const say = String(note || '').trim();
  if (say.length < 5 || say.length > 500) throw fail('NOTE', 'Write how it ended, in 5 to 500 letters.', 400);
  const before = await rowOf(subject);
  if (before?.status === 'open' && before.owner_user_id && !same(before.owner_user_id, adminId)) throw await nowWith(before);
  // Kept now: once it is settled our records don't show it any more.
  const description = await snapshot(subject);
  const since = Date.parse(await require('./businessCommerce/orderReturns').settleByHand(key.id, { adminId }));
  // An order's returns come one after the other under this one name: only what was said since the shop had this one back is about this one.
  const settled = (row) => logOf(row).some((one) => one.did === 'settled' && Date.parse(one.at) >= since);
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const row = await rowOf(subject) || await ensure(subject, description || JSON.stringify({ kind: 'return_waits' }));
    if (settled(row)) return row;
    const done = await change(row, { owner_user_id: adminId, status: 'resolved', resolved_at: new Date().toISOString(), resolved_by: adminId, ...(description ? { description } : {}), resolution: step(row, 'settled', adminId, say) });
    if (done) return done;
  }
  throw unavailable('settle');
}

// ── What the bank says ─────────────────────────────────────────

const money = (cents, currency = 'usd') => (Number(cents) / 100).toLocaleString('en-US', { style: 'currency', currency: String(currency).toUpperCase() });
/** How a bank's dispute stands. `dispute`: Stripe's own, or null when it couldn't be read. */
function disputeWords(dispute) {
  if (dispute?.status === 'lost') return ` The bank gave ${money(dispute.amount, dispute.currency)} back to the customer after a dispute.`;
  if (dispute?.status === 'won') return ' The bank had a dispute on it, and it was decided for the seller.';
  if (['warning_closed', 'prevented', 'charge_refunded'].includes(dispute?.status)) return ' The bank had a dispute on it, and it is closed: look at how it ended.';
  if (dispute) return ' The bank has a dispute on it that isn’t decided yet.';
  return ' The bank has a dispute on it: look at how it ended.';
}
function intentWords(intent, dispute = null) {
  const charge = intent.latest_charge && typeof intent.latest_charge === 'object' ? intent.latest_charge : null;
  if (intent.status === 'succeeded') {
    const back = charge?.amount_refunded || 0;
    return `Charged: ${money(intent.amount_received, intent.currency)}.${back ? ` ${money(back, intent.currency)} of it was refunded.` : ' No refund was made.'}${charge?.disputed ? disputeWords(dispute) : ''}`;
  }
  if (intent.status === 'requires_capture') return `Held, not charged: ${money(intent.amount_capturable ?? intent.amount, intent.currency)}.`;
  if (intent.status === 'canceled') return 'Nothing is held, and nothing was charged.';
  if (intent.status === 'processing') return 'The bank is still working on it.';
  return 'Not held and not charged: the customer didn’t finish paying.';
}
/** When a hold that still stands ends, or null. */
const holdUntil = (intent) => { const at = intent.status === 'requires_capture' && intent.latest_charge?.payment_method_details?.card?.capture_before; return at ? new Date(at * 1000).toISOString() : null; };
const REFUND = { succeeded: 'The refund went through.', pending: 'The refund is on its way.', requires_action: 'The refund waits for the customer.', failed: 'The refund failed.', canceled: 'The refund was canceled.' };

/** Stripe's own answer, asked at this moment. It only reads. { text, asked_at, known, until }: `known` is false when Stripe couldn't say, `until`
 * is when a hold that stands ends. */
async function bank(subject) {
  const key = keyOf(subject);
  if (!key) throw fail('NOT_FOUND', 'This could not be found.', 404);
  const stripe = require('../stripe/getStripeClient').getStripeClient();
  const said = (text, known = true, until = null) => ({ text, known, until, asked_at: new Date().toISOString() });
  const { found } = await problems(key);
  const row = await rowOf(subject);
  const item = { ...parsed(row?.description), ...(found.get(subject) || {}), ...(key.table === 'intent' ? { intent_id: key.id } : {}) };
  if (key.table === 'payment' && !item.intent_id) item.intent_id = (await byId('Payment', 'id, stripe_payment_intent_id', [key.id])).get(key.id)?.stripe_payment_intent_id;
  try {
    if (key.table === 'withdrawal') {
      const [tx] = await rows(db.from('WalletTransaction').select('*').eq('id', key.id), 'withdrawal');
      const account = tx?.metadata?.stripe_account_id;
      if (!account) return said('We have no Stripe account for this withdrawal, so Stripe can’t be asked.', false);
      const transfer = await require('./walletService').findWithdrawalTransfer(stripe, tx, account);
      return transfer === undefined ? said('Stripe’s list couldn’t be read to its end.', false)
        : transfer ? said(`Sent: ${money(transfer.amount, transfer.currency)}, transfer ${transfer.id}.${transfer.reversed ? ' It was taken back.' : ''}`) : said('Stripe has no such transfer: nothing was sent.');
    }
    if (key.table === 'account') {
      const [account] = await rows(db.from('StripeAccount').select('stripe_account_id').eq('id', key.id), 'account');
      if (!account?.stripe_account_id) return said('We have no Stripe account for it, so Stripe can’t be asked.', false);
      // Its number, so that it can be looked up at Stripe. Only admins get this answer.
      const number = account.stripe_account_id;
      return said(await require('../stripe/stripeService').reachesAccount(number) ? `We can reach their account again (${number}).` : `We can’t reach their account (${number}): they disconnected it from us, or closed it.`);
    }
    const parts = [];
    let until = null;
    if (item.refund_id) parts.push(REFUND[(await stripe.refunds.retrieve(item.refund_id)).status] || 'Stripe knows the refund.');
    else if (key.table === 'refund' && item.kind !== 'release_open') {
      const stands = await require('./paymentRefundService').openAtStripe(key.id);
      parts.push(!stands || stands.own ? 'Our refund is there.' : `Our refund isn’t there. ${stands.givenCents ? `${money(stands.givenCents)} of this payment was given back there since it was asked for.` : 'Nothing was given back there since it was asked for.'}${stands.tookCents ? ` The bank gave the customer ${money(stands.tookCents)} of it after a dispute. Still missing: ${money(stands.missingCents)}.` : ''}`);
    }
    if (item.intent_id) {
      const intent = await stripe.paymentIntents.retrieve(item.intent_id, { expand: ['latest_charge'] });
      const dispute = intent.latest_charge?.disputed ? (await stripe.disputes.list({ payment_intent: intent.id, limit: 1 }).catch(() => null))?.data?.[0] : null;
      parts.push(intentWords(intent, dispute));
      until = holdUntil(intent);
    }
    return parts.length ? said(parts.join(' '), true, until) : said('We have no Stripe number for it, so Stripe can’t be asked.', false);
  } catch (err) {
    if (err.statusCode === 503 && err.code === 'UNAVAILABLE') throw err;
    if (err.code === 'resource_missing') return said('Stripe doesn’t know it.');
    logger.warn('Money case: Stripe was not read', { subject, error: err.message });
    return said('Stripe can’t be reached right now.', false);
  }
}

// ── Written down when it happens ───────────────────────────────

/**
 * Something that our records can't show by themselves. What was reported is kept in fields of its own (`reported`, `reported_since`), as the list may know the
 * same payment by another trouble: said again it changes nothing, and one that was resolved comes back only when something new is reported. Never throws:
 * whoever finds it has sent its own alarm, and goes on. Answers whether it is news: false when it was said before.
 */
async function report(subject, problem) {
  try {
    if (!keyOf(subject)) throw new Error('This is no subject of the list');
    const since = problem.since || new Date().toISOString();
    const said = { ...Object.fromEntries(Object.entries({ ...problem, since }).filter(([, value]) => value != null && value !== '')), reported: problem.kind, reported_since: since };
    const row = await ensure(subject, JSON.stringify(said));
    const was = parsed(row.description);
    // (A row made just now has this very moment on it.)
    if (was.reported === problem.kind) return was.reported_since === since;
    const description = JSON.stringify({ ...was, ...said });
    await change(row, row.status === 'open' ? { description } : { description, status: 'open', owner_user_id: null, resolved_at: null, resolved_by: null });
    return true;
  } catch (err) { logger.error('Unresolved money is not on the staff’s list', { subject, kind: problem?.kind, error: err.message }); }
}

/**
 * Stripe says that money is held or was taken. If it is one of ours (every payment we make says who pays) and no payment of ours knows it, staff read it. Asked
 * at Stripe once more: whoever found it a moment ago may have let it go. After the message was handled (stripe/stripeWebhooks.js); never throws.
 * `checked`: whoever calls knows that it is ours, and that the hold isn't being made again.
 */
async function noteUnknown(seen, { checked = false } = {}) {
  try {
    if (!seen?.id || !(checked || seen.metadata?.payer_id)) return;
    const known = async () => (await rows(db.from('Payment').select('id').eq('stripe_payment_intent_id', seen.id).limit(1), 'payment')).length > 0;
    if (await known()) return;
    const intent = await require('../stripe/getStripeClient').getStripeClient().paymentIntents.retrieve(seen.id).catch(() => seen);
    const kind = { succeeded: 'unknown_taken', requires_capture: 'unknown_held' }[intent.status];
    // A hold that is being made again for a task replaces the one before it: services/gigHoldRenewal.js keeps or lets it go.
    if (!kind || (kind === 'unknown_held' && seen.metadata?.renews_hold && !checked) || await known()) return;
    const { payer_id: payer, payee_id: payee, gig_id: gig } = seen.metadata || {};
    logger.error('Stripe has a payment that no record of ours knows', { intentId: seen.id, kind });
    await report(`intent:${seen.id}`, { kind, cents: kind === 'unknown_taken' ? intent.amount_received : intent.amount_capturable ?? intent.amount, currency: intent.currency, since: Number.isFinite(intent.created) ? new Date(intent.created * 1000).toISOString() : null,
      payer_id: UUID.test(payer) ? payer : null, payee_id: UUID.test(payee) ? payee : null, gig_id: UUID.test(gig) ? gig : null, guest: String(payer).startsWith('guest:') || null });
  } catch (err) { logger.error('A payment at Stripe could not be looked up for the staff’s list', { intentId: seen?.id, error: err.message }); }
}
/** Stripe let it go: nobody has to look any more, unless somebody is already. Never throws. */
async function noteGone(intent) {
  try {
    if (!intent?.id || !intent.metadata?.payer_id) return;
    const row = await rowOf(`intent:${intent.id}`);
    if (row?.status === 'open' && !row.owner_user_id) await change(row, { status: 'dismissed', resolved_at: new Date().toISOString() });
  } catch (err) { logger.warn('A hold that ended stays on the staff’s list', { intentId: intent?.id, error: err.message }); }
}

/**
 * Stripe told us of a charge on an account it doesn't let us into any more, so nobody here can read what it was for or how it stands. It goes on
 * that account's case, beside the ones before it; the same one said again changes nothing. A resolved case opens again for a new one, and then nobody has it.
 * `one`: { id, what, charge, subscription, cents, currency, customer }, with `what` 'refund' (given back; id is the charge), 'dispute', 'refund_failed' (the bank
 * sent the refund back) or 'payment' (paid, and we couldn't check the membership; id is the invoice). Unlike the others here it throws when it isn't on
 * the list: then Stripe's message has to come again. False when the account is none of ours.
 */
async function noteUnreadable(stripeAccountId, one) {
  const [account] = await rows(db.from('StripeAccount').select('id, user_id').eq('stripe_account_id', stripeAccountId).limit(1), 'account');
  if (!account) return false;
  const subject = `account:${account.id}`;
  const at = new Date().toISOString();
  const charge = Object.fromEntries(Object.entries({ ...one, account: stripeAccountId, at }).filter(([, value]) => value != null && value !== ''));
  const news = () => { logger.error('Stripe told of a charge on an account that is closed to us', { subject, what: charge.what, id: charge.id }); return true; };
  const first = { kind: 'charge_unread', since: at, payee_id: account.user_id, reported: 'charge_unread', reported_since: at };
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const row = await ensure(subject, withCharges(first, [charge]));
    const known = chargesOf(row).find((kept) => kept.id === charge.id && kept.what === charge.what);
    // (On a row made just now it stands with this very moment.)
    if (known) return known.at === at ? news() : true;
    const open = row.status === 'open';
    const was = parsed(row.description);
    const charges = [...chargesOf(row), charge];
    // What is waited for now began with the first one that nobody has looked at.
    const since = open && unsettled(chargesOf(row)).length ? was.reported_since : at;
    const description = withCharges({ ...first, ...was, reported: 'charge_unread', reported_since: since }, charges);
    if (await change(row, { description, ...(open ? {} : { status: 'open', owner_user_id: null, resolved_at: null, resolved_by: null }) })) return news();
  }
  throw unavailable('charge');
}

module.exports = { list, oneOf, take, resolve, close, settle, reopen, bank, report, isLetGo, noteUnknown, noteGone, noteUnreadable };
