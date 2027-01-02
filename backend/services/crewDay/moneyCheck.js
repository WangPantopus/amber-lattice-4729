'use strict';

/**
 * Reads what the money check compares (./reconcile.js) and keeps one result a day (docs/product/crew-day/README.md). For staff, and for the
 * gate to new paid commitments, which asks it whether to pause.
 *
 *  - It moves nothing, holds nothing and closes nothing. It names the payments a difference touches, and only those may be held: a refund, a
 *    visit, support and every other home's money go on.
 *  - The bank's side comes from a reader that is handed in. This opens no connection to Stripe. Without a reader the answer says so, and
 *    never that the bank agrees. The clock hands one in from the day in CREW_DAY_BANK_CHECK on (`reader`), and every other look goes without.
 *  - What was paid before that day isn't compared with the bank: it stands as a group of its own and pauses nothing. Of what was paid since, each night asks about everything that isn't over, and
 *    about what had its last event within 180 days. A dispute or a refund on an older one is found in the bank's own lists.
 *  - Records are read one after the other while money moves. What nobody can explain is therefore read a second time, and counts when
 *    it is still there, with the sum of the second time: one whose sum moved meanwhile is no less open. With the bank the second look comes a few minutes later.
 *  - The gate also hears when there is no whole check: none yet, one older than 36 hours, or one without the bank's side. That is a reason of
 *    its own and says nothing about anybody's money.
 *  - Two people can settle a difference in writing (./moneySettled.js). It stays in the report, as settled, and only as long as nothing of it moves.
 *  - Kept as `money_check` in the history of the newest day, for staff alone: sums, cents and ids. No name, no address.
 */

const crypto = require('crypto');
const { DateTime } = require('luxon');

const supabaseAdmin = require('../../config/supabaseAdmin');
const returnedRefunds = require('../returnedRefunds');
const clock = require('./clock');
const commitment = require('./commitment');
const holdCheck = require('./holdCheck');
const reconcile = require('./reconcile');
const rules = require('./rules');
const store = require('./store');

const KEPT = 'money_check';
const OVERDUE_MS = 36 * 60 * 60 * 1000;
const FRESH_MS = 10 * 1000;
const SHOWN = 200;
const MINUTE = 60 * 1000;
const DAY_MS = 24 * 60 * MINUTE;
/** `again_ms`: how long after the first look with the bank the second comes. `tries`: how long after one that the bank didn't answer the next comes, in minutes. */
const TIMES = { again_ms: 3 * MINUTE, tries: [15, 30, 60, 120, 240] };
// A payment is asked about for so long after its last event, and the bank's own lists of disputes and refunds are read so far back each night.
const ASKED_MS = 180 * DAY_MS;
const LISTED_MS = 35 * DAY_MS;
// Never an address, a note or a name: they aren't needed here, so they aren't read.
const HOME = 'id, crew_day_id, status, quote_accepted_at, price_cents, refunded_cents, paid_at, invoice_id, extra, case:proposal->case, day:crew_day_id(business_user_id)';
// What a visit says of its holds, before its money is taken.
const HOLDING = 'id, crew_day_id, status, hold_state, service_date, started_at, price_cents, invoice_id, hold_expires_at, hold_claimed_at, charge_claimed_at, extra, letting_go:proposal->letting_go, late_holds:proposal->late_holds, day:crew_day_id(business_user_id)';
// As long as money.js lets somebody ask or charge a card.
const CLAIM_MS = 15 * 60 * 1000;
const BEFORE_PAID = ['booked', 'new_dates', 'on_the_way', 'done'];
// A payment whose money was taken, whether or not it says when.
const TAKEN = ['captured_hold', 'transfer_scheduled', 'transfer_pending', 'transferred', 'refunded_partial', 'refunded_full', 'disputed'];
const INVOICE = 'id, business_user_id, total_cents, tax_cents, fee_basis, payment_id, crew_day_booking_id, status, paid_at';
const INCOME = ['gig_income', 'tip_income'];

const groupBy = (rows, of) => rows.reduce((map, row) => { const key = String(of(row)); map.set(key, [...(map.get(key) || []), row]); return map; }, new Map());
const m = rules.formatReceipt;
const count = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`;

async function byIds(ids, table, columns, column, where, kind = null) {
  const wanted = [...new Set(ids.filter(Boolean).map(String))];
  if (!wanted.length) return [];
  // Few of each at a time: an answer has at most a thousand rows, and none may be cut off unseen.
  const { data, error } = await store.inParts(wanted, 50, (some) => { const rows = supabaseAdmin.from(table).select(columns).in(column, some); return (kind ? rows.eq('kind', kind) : rows).limit(1000); });
  if (error) throw store.unavailable(where, error);
  return data;
}

/** The payments whose money a wallet still holds: what is in it came with the newest credits, since a transfer takes all of it. */
function stillInWallet(balance, transactions) {
  const held = new Set();
  let left = balance;
  for (const tx of transactions.filter((one) => one.direction === 'credit' && INCOME.includes(one.type)).sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))) {
    if (left <= 0) break;
    held.add(String(tx.payment_id));
    left -= Number(tx.amount);
  }
  return held;
}

/** Our own records, as the rules want them. */
async function ours() {
  const ofCrewDays = () => supabaseAdmin.from('Payment').select('*').or('metadata->>crew_day_booking_id.not.is.null,metadata->>crew_day_link_id.not.is.null');
  // Before the payments: a hold is written down before its visit says that it is placed, so one that is placed meanwhile is never taken for a missing one.
  const holding = await clock.everyRow(() => supabaseAdmin.from('CrewDayBooking').select(HOLDING)
    // Every visit that isn't paid yet. A lost hold is asked about until its bank has answered, whatever became of its visit.
    .or(`status.in.(${BEFORE_PAID.join(',')}),proposal->letting_go->lost.not.is.null,proposal->late_holds.not.is.null`), 'check_holds');
  const closed = new Set((await byIds(holding.flatMap((b) => [b.invoice_id, ...rules.extraHolds(b).map((h) => h.invoice_id)]), 'BusinessInvoice', 'id, status', 'id', 'check_hold_invoices')).filter((i) => i.status === 'void').map((i) => String(i.id)));
  const [dated, undated, paidHomes, visitInvoices] = await Promise.all([
    clock.everyRow(() => ofCrewDays().not('captured_at', 'is', null), 'check_payments'),
    clock.everyRow(() => ofCrewDays().is('captured_at', null), 'check_uncaptured'),
    clock.everyRow(() => supabaseAdmin.from('CrewDayBooking').select(HOME).in('status', ['paid', 'refunded']), 'check_visits'),
    clock.everyRow(() => supabaseAdmin.from('BusinessInvoice').select(INVOICE).not('crew_day_booking_id', 'is', null).or('payment_id.not.is.null,status.eq.paid'), 'check_visit_invoices'),
  ]);
  // One that an invoice of a visit names, and that doesn't say itself that it is for a visit: nothing else would find it.
  const seen = new Set([...dated, ...undated].map((p) => p.id));
  const byPayment = new Map(visitInvoices.filter((i) => i.payment_id).map((i) => [i.payment_id, i]));
  const unmarked = (await byIds([...byPayment.keys()].filter((id) => !seen.has(id)), 'Payment', '*', 'id', 'check_unmarked'))
    .map((p) => ({ ...p, marked: false, metadata: { ...(p.metadata || {}), invoice_id: byPayment.get(p.id).id, crew_day_booking_id: byPayment.get(p.id).crew_day_booking_id } }));
  const taken = (p) => Boolean(p.captured_at) || TAKEN.includes(p.payment_status);
  const payments = [...dated, ...undated.filter(taken), ...unmarked.filter(taken)];
  const uncaptured = [...undated, ...unmarked].filter((p) => !taken(p));
  const ids = payments.map((p) => p.id);
  const known = new Set(paidHomes.map((b) => String(b.id)));
  const payees = [...new Set(payments.map((p) => String(p.payee_id)))];
  const [invoices, others, requests, receipts, refunds, recoveries, wallets, accounts, walletRows, payouts] = await Promise.all([
    byIds(payments.map((p) => p.metadata.invoice_id), 'BusinessInvoice', INVOICE, 'id', 'check_invoices'),
    byIds(payments.map((p) => p.metadata.crew_day_booking_id).filter((id) => id && !known.has(String(id))), 'CrewDayBooking', HOME, 'id', 'check_visits'),
    byIds(ids, 'PaymentRefundRequest', 'id, payment_id, amount_cents, status, operation, description, created_at', 'payment_id', 'check_requests'),
    byIds(ids, 'PaymentRefundReceipt', 'provider_refund_id, payment_id, request_id, amount_cents, status, provider_created_at', 'payment_id', 'check_receipts'),
    byIds(payments.filter((p) => p.refunded_amount > 0).map((p) => p.id), 'Refund', returnedRefunds.FIELDS, 'payment_id', 'check_refunds'),
    byIds(ids, 'PaymentRefundRecovery', '*', 'payment_id', 'check_recoveries'),
    byIds(payees, 'Wallet', 'user_id, balance', 'user_id', 'check_wallets'),
    byIds(payees, 'StripeAccount', 'user_id, stripe_account_id', 'user_id', 'check_accounts'),
    Promise.all(payees.map((id) => clock.everyRow(() => supabaseAdmin.from('WalletTransaction').select('id, user_id, type, amount, direction, payment_id, stripe_transfer_id, status, metadata, created_at').eq('user_id', id), 'check_wallet'))),
    Promise.all(payees.map((id) => clock.everyRow(() => supabaseAdmin.from('Payout').select('*').eq('user_id', id), 'check_payouts'))),
  ]);
  const paidFor = new Set(payments.map((p) => p.metadata.crew_day_booking_id));
  // Money was taken for a visit that is no reserved one, or not any more.
  const read = new Set(holding.map((b) => b.id));
  const early = await byIds(others.filter((b) => !holdCheck.WORKED.includes(b.status) && !read.has(b.id)).map((b) => b.id), 'CrewDayBooking', HOLDING, 'id', 'check_early');
  // When each extra was approved: the visit keeps the newest alone. The event has its id, its sum and no word of what it is.
  const approvals = await byIds([...paidHomes, ...others].filter((b) => b.extra && paidFor.has(b.id)).map((b) => b.id), 'CrewDayEvent', 'booking_id, created_at, id:data->>id', 'booking_id', 'check_extras', 'extra_approved');
  return { payments, uncaptured, approvals, holding: [...holding, ...early].map((b) => ({ ...b, business_user_id: b.day?.business_user_id || null })), closed, unpaid: visitInvoices.filter((i) => i.status === 'paid' && !i.payment_id && paidFor.has(i.crew_day_booking_id)), homes: [...paidHomes, ...others].map((b) => ({ ...b, proposal: { case: b.case }, business_user_id: b.day?.business_user_id || null })), invoices, requests, receipts, refunds, recoveries, wallets, accounts, transactions: walletRows.flat(), payouts: payouts.flat() };
}

/** A payout account the bank can be asked about. A crew without one is said by itself (`no_account`), before and whatever the bank answers. */
const isAccount = (one) => /^acct_[A-Za-z0-9]+$/.test(String(one.stripe_account_id || ''));

/** When the tax became Pantopus's to collect, in milliseconds: the day the founder saw it proven, CREW_DAY_PRODUCT=tax:2027-01-05,… Null without one, or before it. */
function taxFrom(env = process.env, now = Date.now()) {
  const date = String(env.CREW_DAY_PRODUCT || '').split(',').map((one) => /^\s*tax\s*:\s*(\d{4}-\d{2}-\d{2})\s*$/.exec(one)?.[1]).find(Boolean);
  return dayFrom(date, now);
}
/** When that day began, in milliseconds. Null without one, or before it. */
function dayFrom(date, now) {
  const from = date ? DateTime.fromISO(date, { zone: commitment.RULES.zone }).startOf('day') : null;
  return from?.isValid && from.toMillis() <= now ? from.toMillis() : null;
}
/** From when on the bank is asked: the first day of live payments, CREW_DAY_BANK_CHECK=2027-02-01. Null without one, with one that can't be read, or before it: then nobody asks it. */
const bankFrom = (env = process.env, now = Date.now()) => dayFrom(/^\s*(\d{4}-\d{2}-\d{2})\s*$/.exec(env.CREW_DAY_BANK_CHECK || '')?.[1], now);
/** What reads the bank's side for the clock, or null while nobody is to ask it. */
const reader = (env = process.env, now = Date.now()) => (bankFrom(env, now) === null ? null : require('../../stripe/crewDayStatement').bank);

// ── What the bank is asked about ───────────────────────────────

const paidAt = (p) => Date.parse(p.captured_at || p.created_at);
/** Whether something of a payment can still change, as far as we know: its share isn't in the wallet yet, a dispute is open, a refund hasn't ended, or money is owed either way. */
function unfinished(p, { credited, requests, receipts, refunds, recovery }) {
  const open = (status) => ['pending', 'requires_action'].includes(status);
  const back = returnedRefunds.standOfAll(refunds);
  return !(p.payment_status === 'refunded_full' || credited) || p.payment_status === 'disputed' || (p.dispute_id && !CLOSED.includes(p.dispute_status))
    || requests.some((one) => !['succeeded', 'failed', 'canceled'].includes(one.status)) || receipts.some((one) => open(one.status)) || refunds.some((one) => open(one.refund_status)) || back?.owed > 0 || back?.again > 0
    || (recovery && (recovery.debt_amount > 0 || recovery.recovered_amount < recovery.target_amount));
}
const ENDED = ['canceled', 'authorization_failed', 'failed'];
const CLOSED = ['won', 'lost', 'warning_closed', 'prevented', 'charge_refunded'];
/** When something last happened to it, in milliseconds, or null where an event has no date with us: then it counts as unfinished. */
function lastEvent(p, { receipts, refunds }) {
  const disputes = p.dispute_id ? [p.dispute?.closed_at || p.dispute?.event_at, ...Object.values(p.dispute?.earlier || {}).map((one) => one.closed_at)] : [];
  const dates = [p.captured_at || p.created_at, ...receipts.map((one) => one.provider_created_at), ...refunds.flatMap((one) => [one.refund_succeeded_at || one.created_at, ...(one.metadata?.returned ? [one.metadata.returned.at] : [])]), ...disputes].map((one) => Date.parse(one));
  return dates.every(Number.isFinite) ? Math.max(...dates) : null;
}
/**
 * What the bank is asked tonight: { asked: Set(payment ids), before: [payments], others: Map(intent => compared at all), since, sent_since }. `begins`: `bankFrom`, null for everything. `open`: what the last whole look
 * left open or waiting. Each of those is asked about again, whatever its age: only a look with the bank can find it gone.
 */
function questionOf(mine, begins, open, now) {
  const by = (rows) => groupBy(rows, (one) => one.payment_id);
  const [requests, receipts, refunds] = [by(mine.requests), by(mine.receipts), by(mine.refunds)];
  const credited = new Set(mine.transactions.filter((tx) => tx.payment_id && tx.direction === 'credit' && INCOME.includes(tx.type)).map((tx) => String(tx.payment_id)));
  const recoveryOf = new Map(mine.recoveries.map((one) => [String(one.payment_id), one]));
  const stillOpen = new Set(open.map((one) => String(one.payment_id)));
  const all = [...mine.payments, ...mine.uncaptured];
  const before = begins === null ? [] : all.filter((p) => paidAt(p) < begins);
  const early = new Set(before.map((p) => p.id));
  const wanted = (p) => {
    // First of all: also one from before that day, which the bank named for a dispute.
    if (begins === null || stillOpen.has(String(p.id))) return true;
    if (early.has(p.id)) return false;
    // A card that was asked and never paid: as long as it isn't over with us, or not long ago.
    if (!p.captured_at && !TAKEN.includes(p.payment_status)) return !ENDED.includes(p.payment_status) || now - paidAt(p) <= ASKED_MS;
    const id = String(p.id);
    const facts = { credited: credited.has(id), requests: requests.get(id) || [], receipts: receipts.get(id) || [], refunds: refunds.get(id) || [], recovery: recoveryOf.get(id) || null };
    const last = lastEvent(p, facts);
    return last === null || now - last <= ASKED_MS || unfinished(p, facts);
  };
  const asked = all.filter(wanted);
  const ids = new Set(asked.map((p) => String(p.id)));
  const sends = mine.transactions.filter((tx) => tx.type === 'withdrawal' && (begins === null || Date.parse(tx.created_at) >= begins));
  const dates = (rows) => rows.map((one) => Date.parse(one)).filter(Number.isFinite);
  // Far enough back for what left a wallet without a transfer's number, too: that can only be found by looking.
  const first = Math.min(...dates([...mine.payments.map((p) => p.captured_at), ...sends.filter((tx) => !tx.stripe_transfer_id).map((tx) => tx.created_at)]));
  // One that the bank has and we don't is only found by looking, so that is done from its day on while it is open.
  const nobodys = dates(open.filter((one) => one.what === 'bank_charge_unknown').map((one) => one.since));
  const since = begins === null ? (Number.isFinite(first) ? first : null) : Math.max(begins, Math.min(now - ASKED_MS, ...nobodys));
  return { asked, ids, before: before.filter((p) => !ids.has(String(p.id))), sends, others: new Map(all.filter((p) => !ids.has(String(p.id)) && p.stripe_payment_intent_id).map((p) => [p.stripe_payment_intent_id, !early.has(p.id)])), since, sent_since: begins === null ? since : begins };
}

/** Pure: everything compared. `bank`: what the reader answered, or null. `from`: see `taxFrom`. */
function compare(mine, bank, now, from = taxFrom(process.env, now), firstSeen = null) {
  const [requests, receipts, refunds, transactions, payouts] = [mine.requests, mine.receipts, mine.refunds].map((rows) => groupBy(rows, (r) => r.payment_id)).concat([mine.transactions, mine.payouts].map((rows) => groupBy(rows, (r) => r.user_id)));
  const invoiceOf = new Map(mine.invoices.map((i) => [String(i.id), i]));
  const homeOf = new Map(mine.homes.map((b) => [String(b.id), b]));
  const recoveryOf = new Map(mine.recoveries.map((r) => [String(r.payment_id), r]));
  const balanceOf = new Map(mine.wallets.map((w) => [String(w.user_id), Number(w.balance)]));
  const approvalsOf = groupBy(mine.approvals || [], (e) => e.booking_id);
  const accountOf = new Map(mine.accounts.filter(isAccount).map((a) => [String(a.user_id), a.stripe_account_id]));
  const byIntent = new Map((bank?.charges || []).map((c) => [c.intent_id, c]));
  // One that the bank wasn't asked about, and didn't name itself, is compared with our own records alone.
  const wasAsked = (p) => Boolean(bank) && (!bank.asked || bank.asked.has(String(p.id)) || byIntent.has(p.stripe_payment_intent_id));
  const txOfPayment = groupBy(mine.transactions.filter((tx) => tx.payment_id), (tx) => tx.payment_id);
  const payees = [...new Set(mine.payments.map((p) => String(p.payee_id)))];
  const wallets = new Map(payees.map((id) => {
    const rows = transactions.get(id) || [];
    const last = rows.filter((tx) => tx.type === 'withdrawal').sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))[0];
    return [id, { rows, held: stillInWallet(balanceOf.get(id) || 0, rows), refused_at: last?.status === 'reversed' ? last.created_at : null }];
  }));
  const charges = mine.payments.map((payment) => {
    const id = String(payment.id);
    const invoice = invoiceOf.get(String(payment.metadata.invoice_id)) || null;
    const wallet = wallets.get(String(payment.payee_id));
    const rows = txOfPayment.get(id) || [];
    return reconcile.charge({ payment, invoice, booking: homeOf.get(String(payment.metadata.crew_day_booking_id)) || null, business_user_id: invoice?.business_user_id || payment.payee_id, requests: requests.get(id) || [], receipts: receipts.get(id) || [],
      returned: returnedRefunds.standOfAll(refunds.get(id) || []), recovery: recoveryOf.get(id) || null, credits: rows.filter((tx) => tx.direction === 'credit' && INCOME.includes(tx.type)), debits: rows.filter((tx) => tx.direction === 'debit' && tx.type === 'adjustment'),
      in_wallet: wallet.held.has(id), refused_at: wallet.refused_at, approvals: (approvalsOf.get(String(payment.metadata.crew_day_booking_id)) || []).map((e) => ({ id: e.id, at: e.created_at })), tax_from: from, now, ...(wasAsked(payment) ? { bank: byIntent.get(payment.stripe_payment_intent_id) || null } : {}) });
  });
  const paidBy = groupBy(mine.payments, (p) => p.metadata.crew_day_booking_id);
  const visits = mine.homes.flatMap((booking) => {
    // One that stands for no visit any more is said on the payment itself.
    const on = [booking.invoice_id, ...rules.extraHolds(booking).map((h) => h.invoice_id)];
    const payments = (paidBy.get(String(booking.id)) || []).filter((p) => on.includes(p.metadata.invoice_id));
    // Its payment is there and names no invoice of it: that is said on the payment, and nothing is missing here.
    if (!payments.length && paidBy.has(String(booking.id))) return [];
    const of = (rows) => payments.flatMap((p) => rows.get(String(p.id)) || []);
    return [...reconcile.visit({ booking, payments, requests: of(requests), receipts: of(receipts), now }), ...reconcile.unmarked({ booking, payments, now })];
  });
  const cards = onCards(mine, bank ? byIntent : null, now, wasAsked);
  const holds = bank ? { ...cards, found: holdCheck.markBank(cards.found, onCards(mine, null, now).found) } : cards;
  const openOf = mine.payments.reduce((map, p) => map.set(String(p.payee_id), (map.get(String(p.payee_id)) || 0) + Math.max(0, reconcile.real(p.amount_total) - (p.refunded_amount || 0))), new Map());
  const crews = payees.map((id) => reconcile.crew({ business_user_id: id, balance: balanceOf.get(id) || 0, transactions: wallets.get(id).rows, payouts: payouts.get(id) || [], account_known: accountOf.has(id), open_cents: openOf.get(id) || 0, now, first_seen: firstSeen,
    ...(bank && accountOf.has(id) ? { transfers: bank.transfers.filter((t) => t.account_id === accountOf.get(id)), bank_payouts: bank.payouts.filter((p) => p.account_id === accountOf.get(id)) } : {}) })).map((crew) => (bank ? { ...crew, found: crew.found.map((one) => sentWord(one, bank)) } : crew));
  const ourIntents = new Set(mine.payments.map((p) => p.stripe_payment_intent_id));
  const others = new Map([...(mine.elsewhere || []).map((p) => [p.stripe_payment_intent_id, { known: 'elsewhere', payment_id: p.id }]), ...mine.uncaptured.map((p) => [p.stripe_payment_intent_id, { known: 'uncaptured', payment_id: p.id }])]);
  // Taken before the work was done: named with its visit, and not a second time here.
  const unknown = (bank?.charges || []).filter((c) => c.captured > 0 && !ourIntents.has(c.intent_id) && !holds.taken.has(c.intent_id) && !mine.foreign?.has(c.intent_id)).map((c) => ({ ...c, known: null, ...others.get(c.intent_id), ...(holds.maybe.has(c.intent_id) ? { maybe: holds.maybe.get(c.intent_id) } : {}) }));
  return { charges, holds: holds.sums, ...reconcile.together({ charges, visits: [...visits, ...holds.found, ...otherMode(mine, bank, now)], crews, unknown, unpaid: mine.unpaid, now }) };
}

/** What the bank says of a crew's transfers and payouts, where that has a reason of its own. */
function sentWord(one, bank) {
  if (!['bank_transfer_missing', 'bank_payout_missing'].includes(one.what)) return one;
  if (bank.sent_since && Date.parse(one.since) < bank.sent_since) return { ...one, state: 'known', late: false, text: 'From before live payments. The bank wasn\'t asked about it.' };
  // Nothing on record says which older account was a crew's own, so this is never taken for right by itself.
  const there = one.what === 'bank_transfer_missing' && bank.transfers.find((t) => t.wallet_tx_id === one.ref);
  // Two people can settle it in writing, for this very transfer.
  return there ? { ...one, basis: `another account ${there.id} ${there.amount}`, text: `${m(there.amount)}${there.amount === one.cents ? '' : ` of ${m(one.cents)}`} went to an account at the bank that isn't the crew's present one. It can be an older account of the same crew. Look at the transfer there.` } : one;
}
/** A payment that is for real at the bank while our key is for its test mode, or the other way round. */
function otherMode(mine, bank, now) {
  const ours = new Map([...mine.payments, ...mine.uncaptured].map((p) => [p.stripe_payment_intent_id, p]));
  return (bank?.charges || []).filter((c) => bank.key_live !== undefined && c.live !== bank.key_live).flatMap((c) => {
    const payment = ours.get(c.intent_id);
    const find = reconcile.finder({ payment_id: payment?.id || null, booking_id: c.booking_id || null, day_id: null, business_user_id: payment?.payee_id || null }, now);
    find.always('bank_mode', c.captured || c.amount, c.created_at, c.live ? `${m(c.captured || c.amount)} is a real payment at the bank, and our key is for its test mode.` : `${m(c.captured || c.amount)} is only a test payment at the bank, and our key is for real ones.`, { ref: c.intent_id });
    return find.found;
  });
}

/** What stands on the cards of visits that aren't paid yet, and of those that need no hold any more: { found, sums, taken: the bank's ids of what was taken early, maybe: of a charge that names no hold, those it could be of }. `byIntent`: the bank's side, or null. `wasAsked`: of which payments. */
function onCards(mine, byIntent, now, wasAsked = () => true) {
  const paymentsOf = groupBy([...mine.payments, ...mine.uncaptured].filter((p) => p.metadata.crew_day_booking_id), (p) => p.metadata.crew_day_booking_id);
  const at = (payment) => ({ payment, bank: byIntent && wasAsked(payment) ? byIntent.get(payment.stripe_payment_intent_id) || null : undefined });
  const taken = new Set();
  const maybe = new Map();
  const ourIntents = new Set([...mine.payments, ...mine.uncaptured].map((p) => p.stripe_payment_intent_id));
  const nobodys = groupBy([...(byIntent?.values() || [])].filter((c) => c.captured > 0 && c.booking_id && !ourIntents.has(c.intent_id)), (c) => c.booking_id);
  const visits = (mine.holding || []).map((booking) => {
    const base = rules.extraHolds(booking).reduce((left, h) => left - h.amount_cents, booking.price_cents);
    const hold = (ref, invoice, cents, expires) => ({ ref, invoice_id: invoice, cents, expires_at: expires, closed: mine.closed.has(String(invoice)) });
    const says = !BEFORE_PAID.includes(booking.status) ? [] : [...(booking.hold_state === 'placed' ? [hold(null, booking.invoice_id, base, booking.hold_expires_at)] : []), ...rules.extraHolds(booking).filter((h) => !h.paid).map((h) => hold(h.id, h.invoice_id, h.amount_cents, h.expires_at))];
    const payments = (paymentsOf.get(String(booking.id)) || []).map(at);
    payments.forEach(({ payment, bank }) => { if (bank?.captured > 0 && holdCheck.astray(booking, payment)) taken.add(payment.stripe_payment_intent_id); });
    const one = holdCheck.of({ booking: { ...booking, price_cents: base }, date_text: rules.formatDay(booking.service_date, { long: true }), holds: says, payments, charges: nobodys.get(String(booking.id)) || [], now,
      claimed: [booking.hold_claimed_at, booking.charge_claimed_at].some((when) => Date.parse(when) > now - CLAIM_MS) });
    for (const charge of one.matched) taken.add(charge.intent_id);
    for (const { charge, bills, cents } of one.unmatched) if (bills.length) maybe.set(charge.intent_id, { bills, cents });
    return one;
  });
  const read = new Set((mine.holding || []).map((b) => String(b.id)));
  const strays = mine.uncaptured.filter((p) => p.metadata.crew_day_booking_id && !read.has(String(p.metadata.crew_day_booking_id))).map((p) => holdCheck.stray({ ...at(p), booking_id: p.metadata.crew_day_booking_id, business_user_id: p.payee_id, now }));
  return { ...holdCheck.together(visits, strays), taken, maybe };
}

/** What the bank says, or why nobody can tell: { state: compared | not_connected | unreadable, data }. */
async function askBank(bank, mine, { begins = null, open = [], now = Date.now() } = {}) {
  if (typeof bank !== 'function') return { state: 'not_connected', data: null };
  try {
    const { asked, ids, before, sends, others, since, sent_since: sentSince } = questionOf(mine, begins, open, now);
    const iso = (ms) => (ms === null ? null : new Date(ms).toISOString());
    const data = await bank({ payments: asked.map((p) => ({ payment_id: p.id, intent_id: p.stripe_payment_intent_id, charge_id: p.stripe_charge_id })), withdrawals: sends.map((tx) => ({ wallet_tx_id: tx.id, transfer_id: tx.stripe_transfer_id })), accounts: mine.accounts.filter(isAccount).map((a) => a.stripe_account_id),
      since: iso(since), sent_since: iso(sentSince), changed_since: begins === null ? null : iso(Math.max(begins, now - LISTED_MS)), others });
    if (![data?.charges, data?.transfers, data?.payouts].every(Array.isArray)) throw new Error('its answer is incomplete');
    const taken = before.filter((p) => p.captured_at || TAKEN.includes(p.payment_status));
    // Asked for none of them, so what the lists brought of that time and nobody knows stays out as well, unless the bank named it for a dispute or a refund.
    const late = new Set(data.changed || []);
    const ours = new Set([...mine.payments, ...mine.uncaptured].map((p) => p.stripe_payment_intent_id));
    const charges = data.charges.filter((c) => begins === null || ours.has(c.intent_id) || late.has(c.intent_id) || Date.parse(c.created_at) >= begins);
    return { state: 'compared', data: { ...data, charges, asked: begins === null ? null : ids, sent_since: begins, before: { count: taken.length, cents: taken.reduce((sum, p) => sum + reconcile.real(p.amount_total), 0) } } };
  } catch (err) {
    require('../../utils/logger').warn('crewDay.money_check_bank_unread', { error: err.message });
    return { state: 'unreadable', data: null };
  }
}

async function once(bank, now, { firstSeen = null, begins = null, open = [] } = {}) {
  const mine = await ours();
  const asked = await askBank(bank, mine, { begins, open, now });
  // What the bank has and Crew Days don't know may still be a payment of ours that says nothing of a visit.
  const ourIntents = new Set([...mine.payments, ...mine.uncaptured].map((p) => p.stripe_payment_intent_id));
  const strange = (asked.data?.charges || []).filter((c) => c.captured > 0 && !ourIntents.has(c.intent_id)).map((c) => c.intent_id);
  mine.elsewhere = await byIds(strange, 'Payment', 'id, stripe_payment_intent_id', 'stripe_payment_intent_id', 'check_elsewhere');
  if (asked.data?.key_live === false) mine.foreign = await elsewhereAtBank(asked.data.charges.filter((c) => strange.includes(c.intent_id)), mine.elsewhere);
  return { ...compare(mine, asked.data, now, undefined, firstSeen), bank: asked.state, before_live: asked.data?.before || null, left_out: asked.data ? { not_crew_day: asked.data.not_ours || 0, other_database: mine.foreign?.size || 0 } : null };
}

/** In the bank's test mode another copy of Pantopus can use the same account: a test charge for a visit that isn't in this database is that one's. Of a real one it is never said. */
async function elsewhereAtBank(charges, elsewhere) {
  const known = new Set(elsewhere.map((p) => p.stripe_payment_intent_id));
  const open = charges.filter((c) => c.live === false && c.booking_id && !known.has(c.intent_id));
  const here = new Set((await byIds(open.map((c) => c.booking_id), 'CrewDayBooking', 'id', 'id', 'check_other_database')).map((b) => String(b.id)));
  return new Set(open.filter((c) => !here.has(String(c.booking_id))).map((c) => c.intent_id));
}

const BANK_TEXT = { compared: 'Compared with the bank\'s own records.', not_connected: 'Only our own records were compared. Nobody asked the bank.', unreadable: 'The bank\'s records couldn\'t be read, so only our own were compared.' };
/** What a difference is known by: another sum, another reason or other money taken or given back since makes it another one. */
function markOf(one, charge) {
  return crypto.createHash('sha256').update(JSON.stringify([one.key, one.state, one.cents, one.basis || one.text, charge ? [charge.now.charged, charge.now.back, charge.now.dispute] : null])).digest('hex').slice(0, 32);
}
const OPEN = ['unexplained', 'uncompared'];
const ofHold = new Set([...holdCheck.KINDS, ...holdCheck.KINDS.map((what) => `bank_${what}`)]);
/** What our own look says of a hold is gone from the list where the bank's side speaks of that very hold: the bank's says more. What it said of another one, or of a charge that names none, takes nothing away. A visit without
 * its payment and the bank's charge for that visit are one charge, but for a charge that names another bill. */
function onceEach(list) {
  const billsOf = (test) => new Set(list.filter(test).flatMap((one) => (one.bills || []).map((id) => `${one.booking_id}|${id}`)));
  const byBank = (one) => one.what.startsWith('bank_') && ofHold.has(one.what);
  const unknown = (one) => one.what === 'bank_charge_unknown';
  const onCard = billsOf(byBank);
  const charged = billsOf(unknown);
  const nameless = new Set(list.filter((one) => unknown(one) && !one.bills).map((one) => one.booking_id));
  const names = (one, bills) => (one.bills || []).some((id) => bills.has(`${one.booking_id}|${id}`));
  return list.filter((one) => {
    if (one.what === 'payment_missing') return !nameless.has(one.booking_id) && !(one.bills ? names(one, charged) : list.some((other) => unknown(other) && other.booking_id === one.booking_id));
    return !holdCheck.KINDS.includes(one.what) || !(names(one, onCard) || (one.what === 'taken_early' && names(one, charged)));
  });
}
/** The sum of what is open. A charge counts once, however much is wrong with it. One that names no hold, and could be of some that the visit remembers, counts only with what goes beyond these: both stand in the list. */
function centsOf(open) {
  const most = new Map();
  const groups = new Map();
  for (const one of open) {
    if (one.maybe) { const key = `${one.booking_id}|${[...one.maybe.bills].sort()}`; groups.set(key, [...(groups.get(key) || []), one]); } else { const key = one.payment_id || one.key; most.set(key, Math.max(most.get(key) || 0, one.cents)); }
  }
  const add = (rows, of) => rows.reduce((total, one) => total + of(one), 0);
  const beyond = [...groups.values()].map((rows) => Math.max(0, add(rows, (one) => one.maybe.cents) - add(open.filter((one) => one.what === 'taken_early' && one.booking_id === rows[0].booking_id && one.bills.some((id) => rows[0].maybe.bills.includes(id))), (one) => one.cents)));
  return [...most.values(), ...beyond].reduce((total, one) => total + one, 0);
}
/** Everything as it is this moment. Writes nothing. Throws when our own records can't be read. */
async function look({ bank = null, now = Date.now(), begins = null } = {}) {
  // Since when a difference is there, where the bank doesn't say it: since the look that first found it.
  const asks = typeof bank === 'function';
  const firstSeen = asks ? await firstSeenBefore() : null;
  const open = asks && begins !== null ? ((await kept(1, { whole: true }))[0]?.data.found || []).filter((one) => OPEN.includes(one.state) || one.state === 'waits') : [];
  const first = await once(bank, now, { firstSeen, begins, open });
  let seen = first;
  first.uncompared = onceEach(first.uncompared);
  if (OPEN.some((state) => first[state].length)) {
    // A refund or a charge between our look and the bank's is no difference: what stands has to stand a few minutes later too.
    if (asks && first.bank === 'compared') await new Promise((done) => { setTimeout(done, TIMES.again_ms); });
    seen = await once(bank, now, { firstSeen, begins, open: [...open, ...OPEN.flatMap((state) => first[state])] });
    seen.uncompared = onceEach(seen.uncompared);
    const before = new Set(OPEN.flatMap((state) => first[state]).map((one) => one.key));
    for (const state of OPEN) seen[state] = seen[state].filter((one) => before.has(one.key));
  }
  const chargeOf = new Map(seen.charges.map((one) => [one.payment_id, one]));
  const words = OPEN.some((state) => seen[state].length) ? await require('./moneySettled').settled() : new Map();
  const settled = [];
  for (const state of OPEN) {
    seen[state] = seen[state].map((one) => ({ ...one, mark: markOf(one, chargeOf.get(one.payment_id)) })).filter((one) => { const said = words.get(one.mark); if (said) settled.push({ ...one, was: state, state: 'settled', settled: said }); return !said; });
  }
  const { charges, sums, holds, waits, known, unexplained, uncompared, bank: state } = seen;
  const answer = { checked_at: new Date(now).toISOString(), bank: state, bank_text: BANK_TEXT[state], before_live: seen.before_live, left_out: seen.left_out, charges: charges.map(({ found: _found, ...one }) => one), charges_compared: 0, charges_known_of: 0, sums, holds, waits, known, unexplained, uncompared, settled, text: '' };
  return { ...answer, ...summary(answer) };
}
/** How many charges there are and were compared, and the report in a few sentences. */
function summary({ charges, sums, waits, known, unexplained, uncompared, settled }) {
  const late = waits.filter((one) => one.late).length;
  const outside = known.filter((one) => one.what === 'refund_outside').length;
  const without = new Set(uncompared.map((one) => one.payment_id).filter(Boolean));
  const ours = new Set(charges.map((one) => one.payment_id));
  // Those that we have, and those that somebody else says there are.
  const all = charges.length + new Set(uncompared.filter((one) => !ours.has(one.payment_id) && !['invoice_without_payment', 'no_account'].includes(one.what)).map((one) => one.key)).size;
  const compared = charges.filter((one) => !without.has(one.payment_id)).length;
  return { charges_compared: compared, charges_known_of: all,
    text: `${compared === all ? count(all, 'charge') : `${compared} of ${count(all, 'charge')} compared`}, ${m(sums.charged)}. ${unexplained.length ? `${count(unexplained.length, 'difference')} nobody can explain.` : 'Nothing unexplained.'} ${uncompared.length ? `${uncompared.length} couldn't be compared at all.` : ''} ${settled.length ? `${settled.length} settled by two people.` : ''} ${waits.length ? `${waits.length} still on the way${late ? `, ${late} later than usual` : ''}.` : ''} ${outside ? `${count(outside, 'charge')} with a refund made at Stripe itself, and no reason written down.` : ''}`.replace(/ +/g, ' ').trim() };
}

// ── Once a day ─────────────────────────────────────────────────

/** The newest kept results, the newest first. `whole`: only those with the bank's side. */
async function kept(limit = 1, { whole = false } = {}) {
  const all = supabaseAdmin.from('CrewDayEvent').select('id, data, created_at').eq('kind', KEPT);
  const { data, error } = await (whole ? all.eq('data->>bank', 'compared') : all).order('created_at', { ascending: false }).order('id').limit(limit);
  if (error) throw store.unavailable(KEPT, error);
  return data;
}
const idOf = (date) => { const h = crypto.createHash('sha256').update(`${KEPT}|${date}`).digest('hex'); return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`; };
// What only the bank's side can show is read from here until the next whole look, so its sentence is kept with it: sums, never a name.
const short = ({ key, state, what, cents, since, late, mark, text, payment_id: payment, booking_id: booking, day_id: day, business_user_id: crew, bills, maybe }) => ({ key, state, what, cents, since, late, mark, ...(OPEN.includes(state) || state === 'settled' ? { text } : {}), payment_id: payment, booking_id: booking, day_id: day, business_user_id: crew, ...(bills ? { bills } : {}), ...(maybe ? { maybe } : {}) });

/** A function (key) → when a kept look first said it, or undefined. */
async function firstSeenBefore() {
  const [[last], [whole]] = await Promise.all([kept(), kept(1, { whole: true })]);
  const map = new Map([...(whole?.data.found || []), ...(last?.data.found || [])].map((one) => [one.key, one.first_seen]));
  return (key) => map.get(key);
}

/** The day's look, kept. The clock may come as often as it likes: one a day, and another only while the bank's side was missing. `again`: a person asks for another. */
async function daily({ bank = null, now = Date.now(), again = false, userId = null } = {}) {
  const date = rules.todayIn(commitment.RULES.zone, new Date(now));
  const [[last], [whole]] = await Promise.all([kept(), kept(1, { whole: true })]);
  const today = last?.data.date === date ? (last.data.run || 1) : 0;
  // The bank didn't answer: not at once again, and longer each time. It goes by what is kept, so a restart changes nothing.
  if (!again && today && last.data.bank === 'unreadable' && now - Date.parse(last.created_at) < TIMES.tries[Math.min(today, TIMES.tries.length) - 1] * MINUTE) return { money_checks: 0, unexplained: 0 };
  if (!again && today && (last.data.bank === 'compared' || typeof bank !== 'function')) return { money_checks: 0, unexplained: 0 };
  const { data: day, error } = await supabaseAdmin.from('CrewDay').select('id').eq('kind', 'offer').order('created_at', { ascending: false }).limit(1).maybeSingle();
  if (error) throw store.unavailable(KEPT, error);
  if (!day) return { money_checks: 0, unexplained: 0 };
  const begins = bankFrom(process.env, now);
  const seen = await look({ bank, now, begins });
  const before = new Map([...(whole?.data.found || []), ...(last?.data.found || [])].map((one) => [one.key, one]));
  const found = [...seen.uncompared, ...seen.unexplained, ...seen.settled, ...seen.waits, ...seen.known].map((one) => ({ ...short(one), first_seen: before.get(one.key)?.first_seen || seen.checked_at, ...(before.get(one.key)?.told ? { told: before.get(one.key).told } : {}) }));
  // Staff hear of each difference once, by its mark, and only from a look with the bank. Before it is kept: one they couldn't be told of is told the next time.
  const untold = seen.bank === 'compared' ? found.filter((one) => OPEN.includes(one.state) && one.told !== one.mark) : [];
  if (untold.length && await require('./notices').moneyDiffers(day, untold.map((one) => ({ mark: one.mark, text: one.text })), now)) for (const one of untold) one.told = one.mark;
  const { error: unsaved } = await supabaseAdmin.from('CrewDayEvent').upsert([{ id: again ? crypto.randomUUID() : idOf(`${date}|${today + 1}`), crew_day_id: day.id, actor_user_id: userId, actor_role: userId ? 'operator' : 'system', kind: KEPT, visible_to: 'operator',
    data: { date, run: today + 1, bank: seen.bank, charges: seen.charges_known_of, compared: seen.charges_compared, sums: seen.sums, holds: seen.holds, before_live: seen.before_live, left_out: seen.left_out, found } }], { onConflict: 'id', ignoreDuplicates: true });
  if (unsaved) throw store.unavailable(KEPT, unsaved);
  fresh = null;
  return { money_checks: 1, unexplained: seen.unexplained.length + seen.uncompared.length };
}

// ── For the gate ───────────────────────────────────────────────

let fresh = null;
/** Everything that is open now: what our own records show, and what only the bank's showed when it was last compared. */
async function openNow(now = Date.now()) {
  const [seen, [last], [whole], words] = await Promise.all([look({ now }), kept(), kept(1, { whole: true }), require('./moneySettled').settled()]);
  // That stands until a later look with the bank finds it gone, or two people settled it.
  const byBank = (whole?.data.found || []).filter((one) => one.what.startsWith('bank_') && (OPEN.includes(one.state) || words.has(one.mark)))
    .map((one) => ({ ...one, late: false, text: one.text || 'Only the bank\'s record shows this.', seen_at: whole.created_at }));
  const fromBank = byBank.filter((one) => !words.has(one.mark));
  // A hold that only has to go is known to our own record too, by the same key: what the bank said of it is a sentence and nothing else, so its last word stands there, with its time.
  const said = new Map((whole?.data.found || []).filter((one) => one.what === 'hold_late' && one.text).map((one) => [one.key, one]));
  const lastWord = (one) => { const word = one.what === 'hold_late' ? said.get(one.key) : null; return word && word.cents === one.cents && word.text !== one.text ? { ...one, text: word.text, seen_at: whole.created_at } : one; };
  // Money that the visit remembers only since that look can be a charge of that sum which nobody could place then.
  const known = new Set((whole?.data.found || []).filter((one) => /^(bank_)?taken_early$/.test(one.what)).flatMap((one) => (one.bills || []).map((id) => `${one.booking_id}|${id}`)));
  const since = [...seen.uncompared, ...seen.unexplained].filter((one) => one.what === 'taken_early' && !one.payment_id && !one.bills.some((id) => known.has(`${one.booking_id}|${id}`)));
  const placed = (one) => { const bills = one.what === 'bank_charge_unknown' && !one.bills && !one.maybe ? since.filter((other) => other.booking_id === one.booking_id && other.cents === one.cents).flatMap((other) => other.bills) : []; return bills.length ? { ...one, maybe: { bills, cents: one.cents } } : one; };
  return { seen, last, open: onceEach([...seen.uncompared, ...seen.unexplained.map(lastWord), ...fromBank.map(placed)]), settled: [...seen.settled, ...byBank.filter((one) => words.has(one.mark)).map((one) => ({ ...one, state: 'settled', settled: words.get(one.mark) }))] };
}
/** Why there is no whole check to rely on, or null. */
function notWhole(last, now) {
  if (!last) return 'The money of Crew Days hasn\'t been checked yet.';
  if (now - Date.parse(last.created_at) > OVERDUE_MS) return 'The last check of the money is older than 36 hours.';
  if (last.data.bank !== 'compared') return last.data.bank === 'unreadable' ? 'The bank\'s records couldn\'t be read at the last check of the money.' : 'The last check of the money didn\'t ask the bank.';
  if (last.data.holds?.not_known_count) return `The bank's answer doesn't say what can still be taken of ${count(last.data.holds.not_known_count, 'hold')}.`;
  return null;
}
async function pauseNow(now, opened = null) {
  const { seen, last, open } = opened || await openNow(now);
  const cents = centsOf(open);
  const [alone, off] = [open.filter((one) => one.state === 'uncompared'), open.filter((one) => one.state !== 'uncompared')];
  const crews = alone.filter((one) => one.what === 'no_account').length;
  const missing = notWhole(last, now);
  const reasons = [
    alone.length ? { key: 'uncompared', text: [alone.length > crews ? `${count(alone.length - crews, 'charge')} couldn't be compared at all.` : null, crews ? `The payout account of ${count(crews, 'crew')} isn't known.` : null].filter(Boolean).join(' ') } : null,
    off.length ? { key: 'difference', text: `${count(off.length, 'difference')} in the money that nobody can explain.` } : null,
    missing ? { key: 'not_checked', text: missing } : null].filter(Boolean);
  const onVisits = new Set(open.filter((one) => !one.payment_id).map((one) => one.booking_id));
  return { pause: reasons.length > 0, reasons, text: reasons.map((one) => one.text).join(' ') || null, cents, since: open.map((one) => one.first_seen || one.since).filter(Boolean).sort()[0] || null,
    payment_ids: [...new Set([...open.map((one) => one.payment_id), ...seen.charges.filter((one) => one.booking_id && onVisits.has(one.booking_id)).map((one) => one.payment_id)].filter(Boolean))],
    // Only what is wrong with a wallet or an account itself touches all of a crew.
    business_user_ids: [...new Set(open.filter((one) => !one.payment_id && !one.booking_id).map((one) => one.business_user_id).filter(Boolean))], checked_at: last?.created_at || null, overdue: Boolean(missing) };
}
/**
 * Whether new paid commitments should wait: { pause, reasons: [{ key: uncompared | difference | not_checked, text }], text, cents, since, payment_ids, business_user_ids,
 * checked_at, overdue }. It asks, and whoever keeps the gate decides. What only waits never asks, however late. `not_checked` touches nobody's money and names
 * none. Throws when records can't be read.
 */
function asksForPause() {
  if (!fresh || Date.now() - fresh.at > FRESH_MS) {
    const mine = { at: Date.now(), answer: pauseNow(Date.now()) };
    fresh = mine;
    // An error isn't kept: the next one asks again.
    mine.answer.catch(() => { if (fresh === mine) fresh = null; });
  }
  return fresh.answer;
}

/** What staff read of the bank's side: since when it is asked, when it was last compared, since when it can't be read, and what was left out. `looks`: the kept ones, the newest first. */
function bankWords(looks, whole, now) {
  const when = (at) => rules.formatDeadline(at, commitment.RULES.zone);
  const date = /^\s*(\d{4}-\d{2}-\d{2})\s*$/.exec(process.env.CREW_DAY_BANK_CHECK || '')?.[1];
  const good = whole ? `Last compared with the bank's own records ${when(whole.created_at)}.` : 'Never compared with the bank\'s own records yet.';
  if (bankFrom(process.env, now) === null) {
    const later = date && DateTime.fromISO(date).isValid;
    return `The bank isn't asked. ${later ? `That begins on ${rules.formatDay(date, { long: true })}.` : 'The first day of live payments isn\'t set (CREW_DAY_BANK_CHECK).'}${whole ? ` ${good}` : ''}`;
  }
  const silent = [];
  for (const one of looks) { if (one.data.bank !== 'unreadable') break; silent.push(one); }
  const { before_live: before, left_out: left } = whole?.data || {};
  return [silent.length ? `The bank's records can't be read since ${when(silent.at(-1).created_at)}. They are asked again by themselves.` : null, good,
    before?.count ? `${count(before.count, 'payment')} from before live payments, ${m(before.cents)}, ${before.count === 1 ? 'isn\'t' : 'aren\'t'} compared with them.` : null,
    left?.other_database ? `${count(left.other_database, 'test charge')} of another copy of Pantopus ${left.other_database === 1 ? 'is' : 'are'} left out.` : null].filter(Boolean).join(' ');
}

/** GET /api/admin/street-days/money-check. What only the bank's side showed at the last whole look stands in it as well, with `seen_at`: the gate counts it too. */
async function page({ bank = null, now = Date.now() } = {}) {
  const [opened, live, days, causes, [whole]] = await Promise.all([openNow(now), bank ? look({ bank, now }) : null, kept(14), require('./moneySettled').written(), kept(1, { whole: true })]);
  let seen = live;
  if (!seen) {
    const of = (state) => opened.open.filter((one) => one.state === state).sort((a, b) => b.cents - a.cents);
    seen = { ...opened.seen, unexplained: of('unexplained'), uncompared: of('uncompared'), settled: opened.settled };
    seen = { ...seen, ...summary(seen) };
  }
  const cut = (list) => ({ total: list.length, cents: list.reduce((sum, one) => sum + one.cents, 0), shown: list.slice(0, SHOWN) });
  // A cause can be confirmed while its difference is still the one it was written for.
  const marks = new Set(opened.open.map((one) => one.mark));
  const settled = cut(seen.settled);
  const [pause, people] = await Promise.all([pauseNow(now, opened), namesOf([...causes.map((one) => one.written_by), ...settled.shown.flatMap((one) => [one.settled.written_by, one.settled.confirmed_by])])]);
  return { ...seen, ...(live ? {} : { bank_text: bankWords(days, whole, now) }), charges: seen.charges.slice(0, SHOWN), charges_total: seen.charges.length, waits: cut(seen.waits), known: cut(seen.known), unexplained: cut(seen.unexplained), uncompared: cut(seen.uncompared), settled, written: causes.map((one) => ({ ...one, stands: marks.has(one.mark) })), people, pause,
    days: days.map((one) => ({ date: one.data.date, at: one.created_at, bank: one.data.bank, charges: one.data.charges, compared: one.data.compared ?? null, unexplained: one.data.found.filter((f) => OPEN.includes(f.state)).length, waits: one.data.found.filter((f) => f.state === 'waits').length })) };
}
/** Who wrote and who confirmed, for staff: { id: name }. Only these two kinds of people, never a home. */
async function namesOf(ids) {
  const rows = await byIds(ids, 'User', 'id, name, first_name, username', 'id', 'check_people');
  return Object.fromEntries(rows.map((one) => [one.id, one.name || one.first_name || one.username || null]));
}

/** Something was settled: the next to ask is told the new state. */
const forget = () => { fresh = null; };

module.exports = { TIMES, ours, taxFrom, bankFrom, reader, compare, look, daily, openNow, asksForPause, forget, page };
