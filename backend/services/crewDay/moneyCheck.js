'use strict';

/**
 * Reads what the money check compares (./reconcile.js) and keeps one result a day (docs/product/crew-day/README.md). For staff, and for the
 * gate to new paid commitments, which asks it whether to pause.
 *
 *  - It moves nothing, holds nothing and closes nothing. It names the payments a difference touches, and only those may be held: a refund, a
 *    visit, support and every other home's money go on.
 *  - The bank's side comes from a reader that is handed in. This opens no connection to Stripe. Without a reader the answer says so, and
 *    never that the bank agrees.
 *  - Records are read one after the other while money moves. What nobody can explain is therefore read a second time, and counts only
 *    when it is still there, the same to the cent.
 *  - Kept as `money_check` in the history of the newest day, for staff alone: sums, cents and ids. No name, no address.
 */

const crypto = require('crypto');

const supabaseAdmin = require('../../config/supabaseAdmin');
const returnedRefunds = require('../returnedRefunds');
const clock = require('./clock');
const commitment = require('./commitment');
const reconcile = require('./reconcile');
const rules = require('./rules');
const store = require('./store');

const KEPT = 'money_check';
const OVERDUE_MS = 36 * 60 * 60 * 1000;
const FRESH_MS = 10 * 1000;
const SHOWN = 200;
// Never an address, a note or a name: they aren't needed here, so they aren't read.
const HOME = 'id, crew_day_id, status, price_cents, refunded_cents, paid_at, invoice_id, extra, case:proposal->case, day:crew_day_id(business_user_id)';
const INCOME = ['gig_income', 'tip_income'];

const groupBy = (rows, of) => rows.reduce((map, row) => { const key = String(of(row)); map.set(key, [...(map.get(key) || []), row]); return map; }, new Map());
const m = rules.formatReceipt;
const count = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`;

async function byIds(ids, table, columns, column, where) {
  const wanted = [...new Set(ids.filter(Boolean).map(String))];
  if (!wanted.length) return [];
  // Few of each at a time: an answer has at most a thousand rows, and none may be cut off unseen.
  const { data, error } = await store.inParts(wanted, 50, (some) => supabaseAdmin.from(table).select(columns).in(column, some).limit(1000));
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
  const [payments, uncaptured, paidHomes] = await Promise.all([
    clock.everyRow(() => ofCrewDays().not('captured_at', 'is', null), 'check_payments'),
    clock.everyRow(() => ofCrewDays().is('captured_at', null).not('stripe_payment_intent_id', 'is', null), 'check_uncaptured'),
    clock.everyRow(() => supabaseAdmin.from('CrewDayBooking').select(HOME).in('status', ['paid', 'refunded']), 'check_visits'),
  ]);
  const ids = payments.map((p) => p.id);
  const known = new Set(paidHomes.map((b) => String(b.id)));
  const payees = [...new Set(payments.map((p) => String(p.payee_id)))];
  const [invoices, others, requests, receipts, refunds, recoveries, wallets, accounts, walletRows, payouts] = await Promise.all([
    byIds(payments.map((p) => p.metadata.invoice_id), 'BusinessInvoice', 'id, business_user_id, total_cents, tax_cents, fee_basis, payment_id, crew_day_booking_id, status', 'id', 'check_invoices'),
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
  return { payments, uncaptured, homes: [...paidHomes, ...others].map((b) => ({ ...b, proposal: { case: b.case }, business_user_id: b.day?.business_user_id || null })), invoices, requests, receipts, refunds, recoveries, wallets, accounts, transactions: walletRows.flat(), payouts: payouts.flat() };
}

/** Pure: everything compared. `bank`: what the reader answered, or null. */
function compare(mine, bank, now) {
  const [requests, receipts, refunds, transactions, payouts] = [mine.requests, mine.receipts, mine.refunds].map((rows) => groupBy(rows, (r) => r.payment_id)).concat([mine.transactions, mine.payouts].map((rows) => groupBy(rows, (r) => r.user_id)));
  const invoiceOf = new Map(mine.invoices.map((i) => [String(i.id), i]));
  const homeOf = new Map(mine.homes.map((b) => [String(b.id), b]));
  const recoveryOf = new Map(mine.recoveries.map((r) => [String(r.payment_id), r]));
  const balanceOf = new Map(mine.wallets.map((w) => [String(w.user_id), Number(w.balance)]));
  const accountOf = new Map(mine.accounts.map((a) => [String(a.user_id), a.stripe_account_id]));
  const byIntent = new Map((bank?.charges || []).map((c) => [c.intent_id, c]));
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
    return reconcile.transaction({ payment, invoice, booking: homeOf.get(String(payment.metadata.crew_day_booking_id)) || null, business_user_id: invoice?.business_user_id || payment.payee_id, requests: requests.get(id) || [], receipts: receipts.get(id) || [],
      returned: returnedRefunds.standOfAll(refunds.get(id) || []), recovery: recoveryOf.get(id) || null, credits: rows.filter((tx) => tx.direction === 'credit' && INCOME.includes(tx.type)), debits: rows.filter((tx) => tx.direction === 'debit' && tx.type === 'adjustment'),
      in_wallet: wallet.held.has(id), refused_at: wallet.refused_at, now, ...(bank ? { bank: byIntent.get(payment.stripe_payment_intent_id) || null } : {}) });
  });
  const paidBy = groupBy(mine.payments, (p) => p.metadata.crew_day_booking_id);
  const visits = mine.homes.flatMap((booking) => {
    // One that stands for no visit any more is said on the payment itself.
    const on = [booking.invoice_id, ...rules.extraHolds(booking).map((h) => h.invoice_id)];
    const payments = (paidBy.get(String(booking.id)) || []).filter((p) => on.includes(p.metadata.invoice_id));
    const of = (rows) => payments.flatMap((p) => rows.get(String(p.id)) || []);
    return [...reconcile.visit({ booking, payments, requests: of(requests), receipts: of(receipts), now }), ...reconcile.unmarked({ booking, payments, now })];
  });
  const crews = payees.map((id) => reconcile.crew({ business_user_id: id, balance: balanceOf.get(id) || 0, transactions: wallets.get(id).rows, payouts: payouts.get(id) || [], now,
    ...(bank ? { transfers: bank.transfers.filter((t) => t.account_id === accountOf.get(id)), bank_payouts: bank.payouts.filter((p) => p.account_id === accountOf.get(id)) } : {}) }));
  const ourIntents = new Set(mine.payments.map((p) => p.stripe_payment_intent_id));
  return { charges, ...reconcile.together({ charges, visits, crews, unknown: (bank?.charges || []).filter((c) => c.captured > 0 && !ourIntents.has(c.intent_id)), now }) };
}

/** What the bank says, or why nobody can tell: { state: compared | not_connected | unreadable, data }. */
async function askBank(bank, mine) {
  if (typeof bank !== 'function') return { state: 'not_connected', data: null };
  try {
    const data = await bank({ payments: [...mine.payments, ...mine.uncaptured].map((p) => ({ payment_id: p.id, intent_id: p.stripe_payment_intent_id, charge_id: p.stripe_charge_id })), withdrawals: mine.transactions.filter((tx) => tx.type === 'withdrawal').map((tx) => ({ wallet_tx_id: tx.id, transfer_id: tx.stripe_transfer_id })), accounts: mine.accounts.map((a) => a.stripe_account_id),
      since: mine.payments.map((p) => p.captured_at).sort()[0] || null });
    if (![data?.charges, data?.transfers, data?.payouts].every(Array.isArray)) throw new Error('its answer is incomplete');
    return { state: 'compared', data };
  } catch (err) {
    require('../../utils/logger').warn('crewDay.money_check_bank_unread', { error: err.message });
    return { state: 'unreadable', data: null };
  }
}

async function once(bank, now) {
  const mine = await ours();
  const asked = await askBank(bank, mine);
  return { ...compare(mine, asked.data, now), bank: asked.state };
}

const BANK_TEXT = { compared: 'Compared with the bank\'s own records.', not_connected: 'Only our own records were compared. Nobody asked the bank.', unreadable: 'The bank\'s records couldn\'t be read, so only our own were compared.' };
/** Everything as it is this moment. Writes nothing. Throws when our own records can't be read. */
async function look({ bank = null, now = Date.now() } = {}) {
  const first = await once(bank, now);
  let seen = first;
  if (first.unexplained.length) {
    seen = await once(bank, now);
    const before = new Set(first.unexplained.map((one) => `${one.key}|${one.cents}`));
    seen.unexplained = seen.unexplained.filter((one) => before.has(`${one.key}|${one.cents}`));
  }
  const { charges, sums, waits, known, unexplained, bank: state } = seen;
  const late = waits.filter((one) => one.late).length;
  return { checked_at: new Date(now).toISOString(), bank: state, bank_text: BANK_TEXT[state], charges: charges.map(({ found: _found, ...one }) => one), sums, waits, known, unexplained,
    text: `${count(charges.length, 'charge')}, ${m(sums.charged)}. ${unexplained.length ? `${count(unexplained.length, 'difference')} nobody can explain.` : 'Nothing unexplained.'} ${waits.length ? `${waits.length} still on the way${late ? `, ${late} later than usual` : ''}.` : ''}`.trim() };
}

// ── Once a day ─────────────────────────────────────────────────

/** The newest kept results, the newest first. */
async function kept(limit = 1) {
  const { data, error } = await supabaseAdmin.from('CrewDayEvent').select('id, data, created_at').eq('kind', KEPT).order('created_at', { ascending: false }).order('id').limit(limit);
  if (error) throw store.unavailable(KEPT, error);
  return data;
}
const idOf = (date) => { const h = crypto.createHash('sha256').update(`${KEPT}|${date}`).digest('hex'); return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`; };
const short = ({ key, state, what, cents, since, late, payment_id: payment, booking_id: booking, business_user_id: crew }) => ({ key, state, what, cents, since, late, payment_id: payment, booking_id: booking, business_user_id: crew });

/** The day's look, kept. The clock may come as often as it likes: one a day. `again`: a person asks for another. */
async function daily({ bank = null, now = Date.now(), again = false, userId = null } = {}) {
  const date = rules.todayIn(commitment.RULES.zone, new Date(now));
  const [last] = await kept();
  if (!again && last?.data.date === date) return { money_checks: 0, unexplained: 0 };
  const { data: day, error } = await supabaseAdmin.from('CrewDay').select('id').eq('kind', 'offer').order('created_at', { ascending: false }).limit(1).maybeSingle();
  if (error) throw store.unavailable(KEPT, error);
  if (!day) return { money_checks: 0, unexplained: 0 };
  const seen = await look({ bank, now });
  const before = new Map((last?.data.found || []).map((one) => [one.key, one.first_seen]));
  const found = [...seen.unexplained, ...seen.waits, ...seen.known].map((one) => ({ ...short(one), first_seen: before.get(one.key) || seen.checked_at }));
  const { error: unsaved } = await supabaseAdmin.from('CrewDayEvent').upsert([{ id: again ? crypto.randomUUID() : idOf(date), crew_day_id: day.id, actor_user_id: userId, actor_role: userId ? 'operator' : 'system', kind: KEPT, visible_to: 'operator',
    data: { date, bank: seen.bank, charges: seen.charges.length, sums: seen.sums, found } }], { onConflict: 'id', ignoreDuplicates: true });
  if (unsaved) throw store.unavailable(KEPT, unsaved);
  fresh = null;
  return { money_checks: 1, unexplained: seen.unexplained.length };
}

// ── For the gate ───────────────────────────────────────────────

let fresh = null;
async function pauseNow(now) {
  const [seen, [last]] = await Promise.all([look({ now }), kept()]);
  // What only the bank's record shows stands until a later daily look finds it gone.
  const fromBank = (last?.data.found || []).filter((one) => one.state === 'unexplained' && one.what.startsWith('bank_'));
  const found = [...seen.unexplained, ...fromBank];
  const cents = found.reduce((total, one) => total + one.cents, 0);
  const onVisits = new Set(found.filter((one) => !one.payment_id).map((one) => one.booking_id));
  return { pause: found.length > 0, text: found.length ? `${count(found.length, 'difference')} in the money that nobody can explain, ${m(cents)}.` : null, cents, since: found.map((one) => one.first_seen || one.since).filter(Boolean).sort()[0] || null,
    payment_ids: [...new Set([...found.map((one) => one.payment_id), ...seen.charges.filter((one) => one.booking_id && onVisits.has(one.booking_id)).map((one) => one.payment_id)].filter(Boolean))],
    // Only what is wrong with a wallet or an account itself touches all of a crew.
    business_user_ids: [...new Set(found.filter((one) => !one.payment_id && !one.booking_id).map((one) => one.business_user_id).filter(Boolean))], checked_at: last?.created_at || null, overdue: !last || now - Date.parse(last.created_at) > OVERDUE_MS };
}
/**
 * Whether new paid commitments should wait: { pause, text, cents, since, payment_ids, business_user_ids, checked_at, overdue }. It asks, and whoever keeps the
 * gate decides. What nobody can explain is all that asks: nothing that only waits, however late. Throws when records can't be read.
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

/** GET /api/admin/street-days/money-check */
async function page({ bank = null } = {}) {
  const [seen, pause, days] = await Promise.all([look({ bank }), asksForPause(), kept(14)]);
  const cut = (list) => ({ total: list.length, cents: list.reduce((sum, one) => sum + one.cents, 0), shown: list.slice(0, SHOWN) });
  return { ...seen, charges: seen.charges.slice(0, SHOWN), charges_total: seen.charges.length, waits: cut(seen.waits), known: cut(seen.known), unexplained: cut(seen.unexplained), pause,
    days: days.map((one) => ({ date: one.data.date, at: one.created_at, bank: one.data.bank, charges: one.data.charges, unexplained: one.data.found.filter((f) => f.state === 'unexplained').length, waits: one.data.found.filter((f) => f.state === 'waits').length })) };
}

module.exports = { ours, compare, look, daily, asksForPause, page };
