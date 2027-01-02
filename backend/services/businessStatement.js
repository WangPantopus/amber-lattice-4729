/**
 * A business's monthly statement (the business graph's shared contract 5.4; Plans for the holidays 11.3 and 11.5;
 * Wave A, spec section 6A). GET /api/businesses/:businessId/statement?month=YYYY-MM and its CSV, behind
 * `business_statement`, for staff with finance.view.
 *
 * The month is the business's own: from its first midnight to the next month's where the business is (its primary
 * location's time zone, the one Insights counts its days in; UTC for a business with none), and every day on the
 * statement is a day there. A sale at 11:30 PM on December 31 is December's.
 *
 * Sales are Payment rows paid to the business (or, for an invoice, to its owner's wallet for it) and captured in the
 * month, a task the business was hired for included. Per payment:
 *
 *   paid − refunded − Pantopus's fee − the business's card fee = its share
 *
 * and each share is exactly one of: paid out (sent to its payout account, so no longer in its wallet), held while a dispute is open (`disputed_held_cents`, never
 * "on its way"), or on its way (`waiting_cents`). So, for the month,
 *
 *   paid − refunded − Pantopus's fee − card fees = paid out + on its way + held in disputes
 *
 * which the server checks before answering (a CRITICAL alert if it is ever off by a cent). A payment refunded in full
 * counts nothing to anyone. Tips are on their own line with their share of the card fee: round(card fee × tip ÷ total)
 * inside a bill or invoice (WA L&I), the whole fee for a tip on its own. Pass-through sales tax (`tax_cents`) is the
 * business's as seller, unless Pantopus collects it and sends it in (`tax_held_cents`, in none of its shares); Pantopus takes nothing on it, nor on what customers paid to have an order brought or sent (`fulfillment_cents`, and
 * in it `item_charges_cents`, what big items cost on top): those two are there only in a month that has any. `deal_cents` is what the plans' deals took off.
 *
 * What the business recorded as paid to it at the counter (`recorded_by_you`, recordedSales) never went through Pantopus: it is a
 * group of its own with no fee, and in none of the figures above. `by_location` (only for a business that has had more than one
 * location) parts every figure by the location each sale's own record names; what names none is "No location", never guessed.
 *
 * A fee that Pantopus corrected since ("This was already my customer", businessMoney/feeCorrection.js) changes no month that is over: the sale stays in its
 * month at the fee it was sold at, and what came back is an amount of its own in the month it was decided (`fee_corrections`, and `fee_corrected_cents`
 * in the totals, both only in a month that has any). In such a month the identity above has it on the left, added.
 *
 * What the business paid for its mail campaigns is a section of its own (`marketing_spend`): it is money the business
 * spent, never part of a sale, so it is in none of the figures above.
 */
const { DateTime } = require('luxon');
const supabaseAdmin = require('../config/supabaseAdmin');
const logger = require('../utils/logger');
const { readAllRows, readByIds, orderFulfillment, taxHeld: taxHeldOf, feesNow, backInAll } = require('./businessMoney/shared');
const { capturedFeeCents, feeWorkerShare } = require('../stripe/gigPaymentProof');
const fees = require('./businessMoney/feeCorrection');
const { refundedAtShare, keptBy } = require('./walletSettlementService');

const CAPTURED = ['captured_hold', 'transfer_scheduled', 'transfer_pending', 'transferred', 'refunded_partial', 'refunded_full',
  'refund_pending', 'disputed'];
const PAYMENT_COLUMNS = 'id, payer_id, payee_id, gig_id, amount_total, refunded_amount, amount_platform_fee, amount_to_payee, amount_processing_fee, '
  + 'tip_cents, payment_status, payment_type, sold_type, sold_id, fee_basis, fee_pct, captured_at, transfer_completed_at, '
  + 'stripe_transfer_id, dispute_id, dispute_status, booking_id, metadata';

// What each sale is called on the statement (M1's "What you sold").
const FEATURE_LABELS = {
  invoice: 'Invoices', pay_link: 'Pay-links & QR', plan_spot: 'Plans · Spots', plan_bill: 'Plans · Bills', booking: 'Bookings',
  package: 'Packages', catalog_order: 'Storefront orders', gift_card: 'Gift cards', tip: 'Tips', task: 'Tasks', sale: 'Other sales',
};

const RECORDED_LABEL = 'Recorded by you, not paid through Pantopus';
const NO_LOCATION = 'No location';

/** The month `month` (YYYY-MM; this one when none is given) where the business is: { month, time_zone, from, to }. */
function monthRange(month, timeZone = 'UTC') {
  const now = DateTime.now().setZone(timeZone);
  // No month: this one. A month that isn't YYYY-MM: refused.
  if (month !== undefined && month !== null && month !== '' && !/^\d{4}-\d{2}$/.test(String(month))) return null;
  const value = month ? String(month) : now.toFormat('yyyy-MM');
  const start = DateTime.fromFormat(value, 'yyyy-MM', { zone: timeZone });
  if (!start.isValid) return null;
  return { month: value, time_zone: timeZone, from: start.toUTC().toISO(), to: start.plus({ months: 1 }).toUTC().toISO() };
}

/** The day of a time where the business is, as YYYY-MM-DD. */
const dayIn = (at, timeZone) => DateTime.fromISO(String(at).replace(' ', 'T'), { zone: timeZone }).toISODate();

/**
 * The card fee the business bears on a payment: all of it where it pays the card fee, a tip's share
 * (round(fee × tip ÷ total), WA L&I) where Pantopus pays the sale's, 0 otherwise and on a full refund. The figure
 * settled from the charge (metadata.business_card_fee_cents) once known; the estimate until then.
 */
function businessCardFee(p) {
  if (p.payment_status === 'refunded_full') return 0;
  if (p.metadata?.business_card_fee_cents != null) return Number(p.metadata.business_card_fee_cents);
  const whole = Number(p.metadata?.card_fee_cents ?? p.amount_processing_fee ?? 0);
  if (p.metadata?.card_fee_by === 'business') return whole;
  const tip = p.tip_cents || 0;
  if (p.metadata?.tip_card_fee_by === 'business' && tip > 0 && p.amount_total > 0) return Math.round((whole * tip) / p.amount_total);
  return 0;
}

/** The card fee a payment's tip bears (its whole fee for a tip on its own). */
function tipCardFee(p, card) {
  if (p.payment_status === 'refunded_full') return 0;
  if (['plan_tip', 'invoice_tip', 'booking_tip'].includes(p.sold_type)) return card;
  const tip = p.tip_cents || 0;
  if (tip <= 0 || !p.amount_total) return 0;
  if (p.metadata?.tip_card_fee_cents != null) return Number(p.metadata.tip_card_fee_cents);
  const whole = Number(p.metadata?.card_fee_cents ?? p.amount_processing_fee ?? 0);
  return Math.round((whole * tip) / p.amount_total);
}

/** The statement's feature for a payment. */
function featureOf(p) {
  if (['plan_tip', 'invoice_tip', 'booking_tip', 'tip'].includes(p.sold_type)) return 'tip';
  if (p.sold_type && FEATURE_LABELS[p.sold_type]) return p.sold_type;
  if (p.metadata?.type === 'invoice_payment') return 'invoice';
  if (p.payment_type === 'booking_payment') return 'booking';
  if (p.payment_type === 'package_payment') return 'package';
  return 'sale';
}

/**
 * Whether a dispute keeps a payment's share from being paid out: one that is open, or lost. What the bank left of a
 * business payment after a lost one is paid out (processPendingTransfers), so nothing holds that.
 */
function disputeHolds(p) {
  if (p.payment_status === 'disputed') return true;
  if (!p.dispute_id || p.dispute_status === 'won') return false;
  return !(p.dispute_status === 'lost' && require('./businessMoney/refunds').isBusinessRepriceablePayment(p));
}

/**
 * Marks, with `in_wallet`, the payments whose share Pantopus released but the business's wallet still holds: Stripe is
 * clearing it, or refused the transfer, and the hourly payout job tries again (processPendingTransfers). A transfer
 * takes everything the wallet holds, so what is in it came with the newest credits.
 */
async function markInWallet(businessId, payments) {
  const released = payments.filter((p) => String(p.payee_id) === String(businessId)
    && (p.payment_status === 'transferred' || p.transfer_completed_at));
  if (!released.length) return payments;
  const { data: wallet, error } = await supabaseAdmin.from('Wallet').select('balance').eq('user_id', businessId).maybeSingle();
  if (error) throw new Error(`Failed to read the business's wallet: ${error.message}`);
  let left = Number(wallet?.balance || 0);
  if (left <= 0) return payments;
  const { data: credits, error: creditsError } = await supabaseAdmin.from('WalletTransaction').select('payment_id, amount, type')
    .eq('user_id', businessId).eq('direction', 'credit').or('type.in.(gig_income,tip_income),and(type.eq.adjustment,metadata->>fee_correction.eq.true)')
    .order('created_at', { ascending: false }).order('id', { ascending: false }).limit(1000);
  if (creditsError) throw new Error(`Failed to read the business's wallet: ${creditsError.message}`);
  const held = new Set();
  for (const credit of credits || []) {
    if (left <= 0) break;
    held.add(credit.type === 'adjustment' ? `fee:${credit.payment_id}` : credit.payment_id);
    left -= Number(credit.amount);
  }
  for (const p of released) {
    if (held.has(p.id)) p.in_wallet = true;
    // What a corrected fee gave back, which came with an entry of its own.
    if (held.has(`fee:${p.id}`)) p.correction_in_wallet = true;
  }
  return payments;
}

/** paid_out | disputed_held | waiting for a payment's share (see the file's notes; `in_wallet` from markInWallet). */
function bucketOf(p) {
  // (Or Pantopus paid it itself, outside the payout job.)
  if (((p.payment_status === 'transferred' || p.transfer_completed_at) && !p.in_wallet) || p.metadata?.paid_by_hand) return 'paid_out';
  if (disputeHolds(p)) return 'disputed_held';
  return 'waiting';
}

/** The same for what a corrected fee gave back: with the payment's own share, or for a payment that was paid out before, by its own entry in the wallet. */
function bucketOfCorrection(p) {
  if (!fees.toWallet(p)) return bucketOf(p);
  return p.correction_in_wallet ? 'waiting' : 'paid_out';
}

/**
 * Whether money went back that the stored share doesn't leave out, and never will: after the payout, or where the payout itself takes its part (a task, a tip, a
 * Marketplace item, a request). Any other share is worked out anew before it is paid out, and then these are its figures. Of a Crew Day visit with its own tax
 * terms it is known to the cent at once what that will be, so it is said from the refund on.
 */
function wentBackSince(p) {
  return p.payment_status !== 'refunded_full' && capturedFeeCents(p) === null && (p.refunded_amount || 0) > refundedAtShare(p)
    && Number.isSafeInteger(p.amount_to_payee) && Boolean(p.gig_id || p.transfer_completed_at || p.stripe_transfer_id || ['listing_offer_checkout', 'dispatch'].includes(p.metadata?.type)
      || require('./businessMoney/refunds').hasVisitTerms(p.metadata));
}

/**
 * The fees on what is left after such a refund, so that the share is what the wallet keeps (walletSettlementService.keptBy). Both shrink with the payment.
 * Pantopus's is rounded down, and a part cent goes to the payee; where the business pays the card fee too, that is the rest, so the line adds up.
 */
function feesAfterRefund(p, kept, { fee, card, taxHeld }) {
  const [left, then] = [p.amount_total - p.refunded_amount, p.amount_total - refundedAtShare(p)];
  const both = Math.max(0, left - taxHeld - kept.cents);
  const pantopus = Math.min(both, kept.priced ? kept.priced.platformFeeCents : card ? Math.floor((fee * left) / then) : both);
  return { fee: pantopus, card: both - pantopus };
}

/** One payment's figures for the statement. Pure. */
function lineOf(payment) {
  const now = feesNow(payment);
  // What staff wrote down as given to the payer another way went back too: it is no fee, and not in the share.
  const p = now.metadata?.paid_outside ? { ...now, refunded_amount: backInAll(now) } : now;
  const otherWay = (p.refunded_amount || 0) - (now.refunded_amount || 0);
  const full = p.payment_status === 'refunded_full';
  const refunded = p.refunded_amount || 0;
  const stored = { fee: full ? 0 : (p.amount_platform_fee || 0), card: businessCardFee(p) };
  // Sales tax that Pantopus collects and sends in is not the business's.
  const taxHeld = taxHeldOf(p);
  const { fee, card } = wentBackSince(p) ? feesAfterRefund(p, keptBy(payment), { ...stored, taxHeld }) : stored;
  const tipCard = tipCardFee(p, stored.card);
  const share = full ? 0 : (p.amount_total - refunded - fee - card - taxHeld);
  const { total: paidToSend, itemCharges } = orderFulfillment(p);
  // Refunds consume goods, delivery, large-item charges, tax and tip in order.
  const left = full ? 0 : Math.max(0, p.amount_total - refunded);
  const tip = full ? 0 : (['plan_tip', 'invoice_tip', 'booking_tip'].includes(p.sold_type) ? p.amount_total : (p.tip_cents || 0));
  const tax = full ? 0 : p.metadata?.tax_collected_by === 'pantopus' ? taxHeld : Number(p.metadata?.tax_cents || 0);
  const fulfillment = Math.min(paidToSend, Math.max(0, left - tip - tax));
  return { full, refunded, ...(otherWay ? { otherWay } : {}), fee, card, share, tip: paidToSend ? Math.min(tip, left) : tip,
    tax: paidToSend ? Math.min(tax, Math.max(0, left - tip)) : tax,
    ...(taxHeld ? { taxHeld } : {}),
    ...(fulfillment ? { fulfillment, itemCharges: Math.min(itemCharges, fulfillment) } : {}), tipCard: tipCard === stored.card ? card : stored.card > card ? Math.min(card, Math.floor((tipCard * card) / stored.card)) : tipCard, bucket: bucketOf(p) };
}

/**
 * A payment by what was really taken. Of a task that ended in a late-cancel or no-show fee, only the fee was (metadata.gig_fee, as on
 * its receipt) and the rest of the hold went back: the helper's share is the one its wallet is paid (settle_gig_fee_wallet_income),
 * less the same part of a refund, and Pantopus's fee is what is left. Every other payment is answered as it is.
 */
function asCaptured(p) {
  const taken = capturedFeeCents(p);
  if (taken === null || !Number.isSafeInteger(p.amount_to_payee) || !(p.amount_total > 0)) return p;
  const share = feeWorkerShare(p, taken);
  const refunded = p.refunded_amount || 0;
  const back = feeWorkerShare(p, refunded);
  return { ...p, amount_total: taken, amount_to_payee: share, amount_platform_fee: (taken - refunded) - (share - back) };
}

/** The month's payments to and for the business (deduplicated), each by what was really taken (asCaptured) and at the fee it was sold at (feeCorrection.asSold). */
async function monthPayments(businessId, range) {
  // Every payment of the month, however many: read in ranges (the database's API answers at most 1,000 rows at a
  // time), so a busy month is never cut short and still said to add up.
  const read = (whose) => readAllRows((from, to) => whose(supabaseAdmin.from('Payment').select(PAYMENT_COLUMNS, { count: 'exact' }))
    .in('payment_status', CAPTURED).gte('captured_at', range.from).lt('captured_at', range.to)
    .order('captured_at').order('id').range(from, to));
  let toBusiness;
  let forBusiness;
  try {
    [toBusiness, forBusiness] = await Promise.all([
      read((q) => q.eq('payee_id', businessId)),
      // For it, to someone else (an invoice paid to its owner's wallet before it had a payout account): a payment to the
      // business itself is the read above's already.
      read((q) => q.eq('metadata->>business_user_id', businessId).neq('payee_id', businessId)),
    ]);
  } catch (err) {
    throw new Error(`Failed to read the month's sales: ${err.message}`);
  }
  const byId = new Map([...toBusiness, ...forBusiness].map((p) => [p.id, fees.asSold(asCaptured(p))]));
  return [...byId.values()].sort((a, b) => String(a.captured_at).localeCompare(String(b.captured_at)));
}

/** The payments whose fee was corrected in this time, whenever they were made, oldest decision first: rows as they are now, for feeCorrection.correctedCents. */
async function corrections(businessId, range, read = PAYMENT_COLUMNS) {
  let found;
  try {
    found = await readAllRows((from, to) => supabaseAdmin.from('Payment').select(read, { count: 'exact' })
      .or(`payee_id.eq.${businessId},metadata->>business_user_id.eq.${businessId}`)
      .gte('metadata->fee_correction->>at', range.from).lt('metadata->fee_correction->>at', range.to).order('id').range(from, to));
  } catch (err) {
    throw new Error(`Failed to read the corrected fees: ${err.message}`);
  }
  return found.filter((p) => fees.correctedCents(p)).sort((a, b) => fees.correctionOf(a).at.localeCompare(fees.correctionOf(b).at));
}

// What business_insights_payments answers for each payment of the window: the fields lineOf reads, then the metadata
// keys it reads (migration 20261212100000).
const LINE_FIELDS = ['amount_total', 'refunded_amount', 'amount_platform_fee', 'amount_processing_fee', 'tip_cents', 'payment_status',
  'sold_type', 'fee_basis'];
const LINE_METADATA = ['business_card_fee_cents', 'card_fee_cents', 'card_fee_by', 'tip_card_fee_by', 'tip_card_fee_cents', 'tax_cents'];

/**
 * For summing lineOf over a window, and comparing its paid total with the window before (Insights revenue): prefers
 * the SQL-aggregated business_insights_payments_summary RPC (O(1) payload) and falls back to business_insights_payments
 * only while the migration has not yet been applied. Answers { current, summary, previousPaidCents, corrected }. `corrected`: what to add where a fee was
 * corrected, so that the window says what the statement says: a sale of it stands at the fee it was sold at, and what was corrected in it is income of it.
 */
async function linePayments(businessId, { from, to, prevFrom, prevTo }) {
  const insightsDb = require('./businessInsights/db');
  const params = {
    p_business_user_id: businessId, p_statuses: CAPTURED, p_from: from, p_to: to, p_prev_from: prevFrom, p_prev_to: prevTo,
  };
  let { data, error } = await insightsDb.rpc('business_insights_payments_summary', params);
  if (error && (error.code === 'PGRST202' || error.code === '42883')) {
    ({ data, error } = await insightsDb.rpc('business_insights_payments', params));
  }
  if (error) throw new Error(`Failed to read the sales: ${error.message}`);
  const summary = data?.summary ? {
    gross: Number(data.summary.gross_cents) || 0,
    refunded: Number(data.summary.refunded_cents) || 0,
    fees: Number(data.summary.fees_cents) || 0,
    net: Number(data.summary.net_cents) || 0,
    tips: Number(data.summary.tips_cents) || 0,
    count: Number(data.summary.paid_transactions) || 0,
    pantopus: Number(data.summary.pantopus_cents) || 0,
    own: Number(data.summary.own_cents) || 0,
  } : null;
  const current = (data?.rows || []).map((row) => {
    const p = { metadata: {} };
    LINE_FIELDS.forEach((field, i) => { p[field] = row[i]; });
    LINE_METADATA.forEach((key, i) => {
      const value = row[i + LINE_FIELDS.length];
      if (value !== null && value !== undefined) p.metadata[key] = value;
    });
    return p;
  });
  return { current, summary, previousPaidCents: Number(data?.previous_paid_cents) || 0, corrected: await correctedIn(businessId, { from, to }) };
}

async function correctedIn(businessId, range) {
  const out = { fees: 0, net: 0, pantopus: 0, own: 0 };
  // Of this business alone, and few: every one since the first of them that could touch the window.
  const list = await corrections(businessId, { from: range.from, to: '9999' });
  for (const p of list) {
    const taken = Date.parse(p.captured_at);
    if (!fees.toWallet(p) && taken >= Date.parse(range.from) && taken < Date.parse(range.to)) {
      const [now, sold] = [lineOf(p), lineOf(fees.asSold(p))];
      out.fees += sold.fee + sold.card - now.fee - now.card;
      out.net += sold.share - now.share;
      out.pantopus += p.amount_total;
      out.own -= p.amount_total;
    }
    if (Date.parse(fees.correctionOf(p).at) < Date.parse(range.to)) {
      out.fees -= fees.correctedCents(p);
      out.net += fees.correctedCents(p);
    }
  }
  return out;
}

/**
 * The month's payouts: what the business's wallet sent to its own payout account (withdrawals, without those Stripe
 * refused and gave back), and, flagged, what went
 * to its owner's own wallet for it before it had a payout account (legacy owner-wallet invoice payments).
 */
async function monthPayouts(businessId, range) {
  let sent;
  let legacy;
  try {
    [sent, legacy] = await Promise.all([
      readAllRows((from, to) => supabaseAdmin.from('WalletTransaction').select('amount, created_at, type', { count: 'exact' })
        .eq('user_id', businessId).eq('direction', 'debit').eq('type', 'withdrawal').neq('status', 'reversed').gte('created_at', range.from).lt('created_at', range.to)
        .order('created_at').order('id').range(from, to)),
      readAllRows((from, to) => supabaseAdmin.from('Payment').select('id, payee_id, transfer_completed_at', { count: 'exact' })
        .eq('metadata->>business_user_id', businessId).neq('payee_id', businessId).not('transfer_completed_at', 'is', null)
        .gte('transfer_completed_at', range.from).lt('transfer_completed_at', range.to)
        .order('transfer_completed_at').order('id').range(from, to)),
    ]);
  } catch (err) {
    throw new Error(`Failed to read the month's payouts: ${err.message}`);
  }
  const out = sent.map((t) => ({ sent_on: dayIn(t.created_at, range.time_zone), cents: Number(t.amount), to: 'payout_account' }));
  const legacyIds = legacy.map((p) => p.id);
  if (legacyIds.length) {
    let credits;
    try {
      credits = await readByIds(legacyIds, (ids) => supabaseAdmin.from('WalletTransaction').select('amount, created_at, payment_id')
        .in('payment_id', ids).eq('type', 'gig_income').eq('direction', 'credit'));
    } catch (err) {
      throw new Error(`Failed to read the owner-wallet payouts: ${err.message}`);
    }
    for (const t of credits) out.push({ sent_on: dayIn(t.created_at, range.time_zone), cents: Number(t.amount), to: 'owner_wallet', legacy: true });
  }
  return out.sort((a, b) => a.sent_on.localeCompare(b.sent_on));
}

/**
 * What the business paid Pantopus for its mail campaigns in the month, from the campaigns' own ledger
 * (CampaignLedgerEntry, append-only), each amount in the month its money moved: budgets charged to its card, and unspent
 * budget sent back to it. `disputed_cents` is a budget its bank took back (less one the bank returned to Pantopus). `returned_cents` is
 * a refund of an earlier month that its bank sent back to Pantopus (less one made in its place); one of the same month never reached it,
 * so `refunded_cents` leaves it out.
 * `net_cents` is what left the business for good or is still with a running campaign; `used_cents` is the reads that were settled in the month, whenever their campaign was paid for.
 */
async function marketingSpend(businessId, range) {
  const types = { funded: 'paid_cents', unspent_refunded: 'refunded_cents', read_settled: 'used_cents', dispute_hold: 'disputed_cents',
    dispute_reversed: 'disputed_cents', refund_returned: 'refunded_cents', refund_repaid: 'refunded_cents' };
  let campaigns;
  try {
    campaigns = await readAllRows((from, to) => supabaseAdmin.from('AdCampaign').select('id, name', { count: 'exact' })
      .eq('business_user_id', businessId).not('funded_at', 'is', null).order('id').range(from, to));
  } catch (err) {
    throw new Error(`Failed to read the month's mail campaigns: ${err.message}`);
  }
  const rows = new Map();
  for (let i = 0; i < campaigns.length; i += 100) {
    const ids = campaigns.slice(i, i + 100).map((c) => c.id);
    let entries;
    try {
      entries = await readAllRows((from, to) => supabaseAdmin.from('CampaignLedgerEntry').select('campaign_id, entry_type, amount_cents', { count: 'exact' })
        .in('campaign_id', ids).in('entry_type', Object.keys(types)).gte('created_at', range.from).lt('created_at', range.to)
        .order('id').range(from, to));
    } catch (err) {
      throw new Error(`Failed to read the month's mail campaigns: ${err.message}`);
    }
    for (const entry of entries) {
      const row = rows.get(entry.campaign_id) || { paid_cents: 0, refunded_cents: 0, disputed_cents: 0, used_cents: 0, reads: 0 };
      row[types[entry.entry_type]] += Number(entry.amount_cents) * (['dispute_reversed', 'refund_returned'].includes(entry.entry_type) ? -1 : 1);
      if (entry.entry_type === 'read_settled') row.reads += 1;
      rows.set(entry.campaign_id, row);
    }
  }
  const list = campaigns.filter((c) => rows.has(c.id)).map((c) => {
    const row = rows.get(c.id);
    return { campaign_id: c.id, name: c.name, paid_cents: row.paid_cents, refunded_cents: Math.max(0, row.refunded_cents), returned_cents: Math.max(0, -row.refunded_cents), disputed_cents: row.disputed_cents,
      net_cents: row.paid_cents - row.refunded_cents - row.disputed_cents, used_cents: row.used_cents, reads: row.reads };
  }).sort((a, b) => b.paid_cents - a.paid_cents || String(a.name).localeCompare(String(b.name)));
  const sum = (key) => list.reduce((total, row) => total + row[key], 0);
  return { paid_cents: sum('paid_cents'), refunded_cents: sum('refunded_cents'), returned_cents: sum('returned_cents'), disputed_cents: sum('disputed_cents'), net_cents: sum('net_cents'), used_cents: sum('used_cents'),
    reads: sum('reads'), campaigns: list };
}

/**
 * A payment whose share on this statement differs from what Pantopus pays out for it (Payment.amount_to_payee), once
 * that share is settled: priced by the Wave A engine (metadata.card_fee_by), its card fee reported where the business
 * bears one, any partial refund re-priced, nothing disputed or still being refunded. The statement's own identity
 * holds by construction; this is what catches the statement and the payout disagreeing.
 */
function shareDrift(p, line) {
  if (!p.metadata?.card_fee_by || line.full) return null;
  if (!['captured_hold', 'transfer_scheduled', 'transfer_pending', 'transferred', 'refunded_partial'].includes(p.payment_status)) return null;
  if (p.dispute_id) return null;
  const owesCard = p.metadata.card_fee_by === 'business' || (p.metadata.tip_card_fee_by === 'business' && (p.tip_cents || 0) > 0);
  if (owesCard && !p.metadata.card_fee_reported_at) return null;
  if (line.refunded > 0 && String(p.metadata.repriced_refunded_amount ?? '') !== String(line.refunded)) return null;
  if (!Number.isInteger(p.amount_to_payee) || p.amount_to_payee === line.share) return null;
  return { payment_id: p.id, statement_cents: line.share, payout_cents: p.amount_to_payee };
}

const HOUR_MS = 60 * 60 * 1000;
/** Whether a note names an order by its number: "P-106", "order 106", "#106", or "106" alone. */
const namesOrder = (note, number) => new RegExp(`(^|(?<![a-z])p|order|#)[\\s#-]*(p-?)?${String(number).replace(/\D/g, '')}(?!\\d)`, 'i').test(String(note || '').trim());

/**
 * Of these orders, the ones whose money a payment through Pantopus already is: the customer paid at the counter's QR code (or by a
 * payment link), and the shop marked the order paid as well. A payment that was opened from an order names it (business_order_id,
 * businessMoney/orderPayment.js), and that decides, also once it was given back: then only money taken after that is the shop's own.
 * Nothing ties any other to an order but its note, so it has to name the order's number (numbers start again each day), be for the
 * order's exact amount before a tip, and have been taken after the order was placed and no later than an hour after it was marked
 * paid. One refunded in full is no payment. A payment is one order's: the nearest in time.
 * Without the number in the note nothing says they are the same sale, and none is guessed.
 */
async function paidThroughPantopus(businessId, orders) {
  const found = new Set();
  if (!orders.length) return found;
  const named = require('./businessMoney/orderPayment');
  const own = await named.paymentsOf(orders);
  for (const order of orders) if (named.moneyOf(own.get(order.id), order.at)) found.add(order.id);
  const took = new Set([...own.values()].flat().map((one) => one.payment_id));
  const from = Math.min(...orders.map((o) => Date.parse(o.created_at)));
  const to = Math.max(...orders.map((o) => Date.parse(o.at))) + HOUR_MS;
  const invoices = await readAllRows((a, b) => supabaseAdmin.from('BusinessInvoice')
    .select('id, memo, line_items, subtotal_cents, tax_cents, payment_id, paid_at', { count: 'exact' })
    .eq('business_user_id', businessId).in('way_in', ['counter_qr', 'pay_link']).not('payment_id', 'is', null).is('business_order_id', null)
    .gte('paid_at', new Date(from).toISOString()).lte('paid_at', new Date(to).toISOString()).order('id').range(a, b));
  const noted = invoices.flatMap((i) => {
    const notes = [i.memo, ...(Array.isArray(i.line_items) ? i.line_items : []).map((line) => line?.description)];
    const paidAt = Date.parse(i.paid_at);
    return orders.filter((o) => [i.subtotal_cents, i.subtotal_cents + (i.tax_cents || 0)].includes(o.total_cents)
      && paidAt >= Date.parse(o.created_at) && paidAt <= Date.parse(o.at) + HOUR_MS && notes.some((note) => namesOrder(note, o.order_number)))
      .map((o) => ({ order: o.id, payment: i.payment_id, apart: Math.abs(Date.parse(o.at) - paidAt) }));
  }).sort((a, b) => a.apart - b.apart);
  const pairs = noted.filter((one) => !took.has(one.payment));
  if (!pairs.length) return found;
  const payments = await readByIds([...new Set(pairs.map((one) => one.payment))], (ids) => supabaseAdmin.from('Payment')
    .select('id, amount_total, refunded_amount, payment_status').in('id', ids));
  const stands = new Set(payments.filter((p) => CAPTURED.includes(p.payment_status) && p.payment_status !== 'refunded_full'
    && (p.refunded_amount || 0) < p.amount_total).map((p) => p.id));
  for (const one of pairs) {
    if (found.has(one.order) || !stands.delete(one.payment)) continue;
    found.add(one.order);
  }
  return found;
}

/**
 * The month's sales the business recorded as paid to it directly, in cash or its own way: shop orders paid at pickup, by the order's
 * own page's rule (orderViews.paymentState). Where the counter's payment was recorded, they count on the day it was; an order
 * without a pickup code counts on the day it was marked picked up, which says both. One the clock closed says neither and is left
 * out. No order with a card payment is here, nor one paid through Pantopus at the counter (paidThroughPantopus). Oldest first.
 */
async function recordedSales(businessId, range) {
  const views = require('./businessCommerce/orderViews');
  const read = (whose) => readAllRows((from, to) => whose(supabaseAdmin.from('BusinessOrder')
    .select('id, order_number, customer_user_id, location_id, status, payment_mode, total_cents, tax_cents, created_at, accepted_at, completed_at, '
      + 'pickup_window_end_at, pickup_code_required, pickup_proof, handed_over_by_user_id, counter_paid_at', { count: 'exact' }))
    .eq('business_user_id', businessId).eq('payment_mode', 'pay_at_pickup').is('payment_id', null).gt('total_cents', 0)
    .order('id').range(from, to));
  let orders;
  let paid;
  try {
    orders = (await Promise.all([
      read((q) => q.in('status', [...views.OPEN, 'completed']).gte('counter_paid_at', range.from).lt('counter_paid_at', range.to)),
      read((q) => q.eq('status', 'completed').is('counter_paid_at', null).gte('completed_at', range.from).lt('completed_at', range.to)),
    ])).flat().filter((o) => o.counter_paid_at || (views.paymentState(o, null) === 'collected_at_pickup' && !views.unconfirmed(o)))
      .map((o) => ({ ...o, at: o.counter_paid_at || o.completed_at }));
    paid = await paidThroughPantopus(businessId, orders);
  } catch (err) {
    throw new Error(`Failed to read the month's recorded sales: ${err.message}`);
  }
  return orders.filter((o) => !paid.has(o.id)).sort((a, b) => Date.parse(a.at) - Date.parse(b.at) || String(a.id).localeCompare(String(b.id)));
}

/**
 * The month by location: { rows, nameOf(sale) }, or null for a business that never had a second one. Each payment and each recorded
 * sale is in exactly one row, so every column adds up to the statement's own total.
 */
async function byLocation(businessId, payments, lines, recorded, corrected = []) {
  const places = require('./businessPlans/comparison');
  const locations = await places.locationsOf(businessId);
  if (locations.length < 2) return null;
  const origin = await places.origins(businessId, [...payments, ...corrected.filter((p) => !lines.has(p.id))], null);
  const known = new Map(locations.map((l) => [l.id, l]));
  const placeOf = (sale) => {
    const id = origin.has(sale.id) ? origin.get(sale.id).location_id : sale.location_id;
    return known.has(id) ? id : null;
  };
  const rows = new Map([...known.keys(), null].map((id) => [id, { location_id: id, name: id ? places.nameOf(known.get(id)) : NO_LOCATION,
    closed: id ? known.get(id).is_active !== true : false, sales: 0, paid_cents: 0, refunded_cents: 0, pantopus_fee_cents: 0, card_fee_cents: 0,
    yours_cents: 0, paid_out_cents: 0, waiting_cents: 0, disputed_held_cents: 0, recorded_sales: 0, recorded_cents: 0, ...(corrected.length ? { fee_corrected_cents: 0 } : {}) }]));
  for (const p of payments) {
    const [row, l] = [rows.get(placeOf(p)), lines.get(p.id)];
    row.sales += 1;
    row.paid_cents += p.amount_total;
    row.refunded_cents += l.refunded;
    row.pantopus_fee_cents += l.fee;
    row.card_fee_cents += l.card;
    if (l.taxHeld) row.tax_held_cents = (row.tax_held_cents || 0) + l.taxHeld;
    row.yours_cents += l.share;
    row[`${l.bucket}_cents`] += l.share;
  }
  for (const p of corrected) {
    const [row, cents] = [rows.get(placeOf(p)), fees.correctedCents(p)];
    row.fee_corrected_cents += cents;
    row.yours_cents += cents;
    row[`${bucketOfCorrection(p)}_cents`] += cents;
  }
  for (const o of recorded) {
    const row = rows.get(placeOf(o));
    row.recorded_sales += 1;
    row.recorded_cents += o.total_cents;
  }
  return { rows: [...rows.values()].filter((row) => row.sales || row.recorded_sales || row.fee_corrected_cents), nameOf: (sale) => rows.get(placeOf(sale)).name };
}

async function alertOff(businessId, month, totals, gap, drift = []) {
  logger.error('businessStatement.identity_off', { businessId, month, gap });
  try {
    const { sendAlert, SEVERITY } = require('./alertingService');
    await sendAlert({
      severity: SEVERITY.CRITICAL, title: 'Business statement does not add up',
      message: drift.length
        ? `Statement ${month} for ${businessId}: ${drift.length} payment(s) differ from their payout (first ${drift[0].payment_id}).`
        : `Statement ${month} for ${businessId} is off by ${gap} cents.`,
      metadata: { businessId, month, gap, totals, drift: drift.slice(0, 20) }, dedup_key: `statement-off:${businessId}:${month}`,
    });
  } catch (_) { /* logged above */ }
}

async function statementFor(businessId, monthParam) {
  // The zone Insights counts in, so the two can be compared. One that can't be read fails the statement: a month cut at
  // the wrong hour would look right and not be.
  const range = monthRange(monthParam, await require('./businessInsights').timezoneOf(businessId));
  if (!range) return null;
  const [sold, corrected] = await Promise.all([monthPayments(businessId, range), corrections(businessId, range)]);
  await markInWallet(businessId, [...sold, ...corrected]);
  const payments = sold;

  // What deals took off: a check's discount, a spot's saving or money back.
  const billIds = payments.filter((p) => p.sold_type === 'plan_bill' && p.sold_id).map((p) => p.sold_id);
  const spotIds = payments.filter((p) => p.sold_type === 'plan_spot' && p.sold_id).map((p) => p.sold_id);
  const [checks, spots] = await Promise.all([
    readByIds(billIds, (ids) => supabaseAdmin.from('BusinessInvoice').select('id, discount_cents').in('id', ids)),
    readByIds(spotIds, (ids) => supabaseAdmin.from('PlanRequest').select('id, deal_cents').in('id', ids)),
  ]);
  const discountOf = new Map([...checks.map((c) => [c.id, c.discount_cents || 0]), ...spots.map((r) => [r.id, r.deal_cents || 0])]);

  const totals = { sales: 0, customers: 0, paid_cents: 0, refunded_cents: 0, pantopus_fee_cents: 0, card_fee_cents: 0, paid_out_cents: 0,
    waiting_cents: 0, disputed_held_cents: 0, tax_cents: 0, tips_cents: 0, tip_card_fee_cents: 0, deal_cents: 0, yours_cents: 0 };
  const features = new Map();
  const channels = new Map();
  const payers = new Set();
  let guests = 0;
  const lines = new Map();
  for (const p of payments) {
    const l = lineOf(p);
    lines.set(p.id, l);
    totals.sales += 1;
    // Someone who paid without an account is a customer too: one a payment, since nothing says two are the same person.
    if (p.payer_id) payers.add(p.payer_id);
    else guests += 1;
    totals.paid_cents += p.amount_total;
    totals.refunded_cents += l.refunded;
    totals.pantopus_fee_cents += l.fee;
    totals.card_fee_cents += l.card;
    totals.yours_cents += l.share;
    totals[`${l.bucket}_cents`] += l.share;
    totals.tips_cents += l.tip;
    totals.tip_card_fee_cents += l.tipCard;
    totals.tax_cents += l.tax;
    if (l.taxHeld) totals.tax_held_cents = (totals.tax_held_cents || 0) + l.taxHeld;
    if (l.fulfillment) {
      totals.fulfillment_cents = (totals.fulfillment_cents || 0) + l.fulfillment;
      totals.item_charges_cents = (totals.item_charges_cents || 0) + l.itemCharges;
    }
    if (!l.full) totals.deal_cents += discountOf.get(p.sold_id) || 0;

    const feature = featureOf(p);
    const key = p.sold_type || (p.metadata?.type === 'invoice_payment' ? 'invoice' : p.payment_type);
    const row = features.get(key) || { sold_type: key, sales: 0, paid_cents: 0, pantopus_fee_cents: 0 };
    row.sales += 1; row.paid_cents += p.amount_total; row.pantopus_fee_cents += l.fee;
    features.set(key, row);

    // The (what was sold × who brought the customer × rate) table, M1 and M2. Paid and kept are after refunds.
    const basis = p.fee_basis === 'own' ? 'own' : 'pantopus';
    const rate = p.fee_pct !== null && p.fee_pct !== undefined ? Number(p.fee_pct) : null;
    const channelKey = `${feature}:${basis}:${rate}`;
    const channel = channels.get(channelKey) || { feature, label: FEATURE_LABELS[feature] || 'Other sales', brought_by: basis,
      rate_pct: rate, sales: 0, net_paid_cents: 0, pantopus_fee_cents: 0, card_fee_cents: 0, card_fee_included: true };
    channel.sales += 1;
    channel.net_paid_cents += p.amount_total - l.refunded;
    channel.pantopus_fee_cents += l.fee;
    channel.card_fee_cents += l.card;
    if (p.metadata?.card_fee_by === 'business') channel.card_fee_included = false;
    channels.set(channelKey, channel);
  }
  totals.customers = payers.size + guests;
  for (const p of corrected) {
    const cents = fees.correctedCents(p);
    totals.fee_corrected_cents = (totals.fee_corrected_cents || 0) + cents;
    totals.yours_cents += cents;
    totals[`${bucketOfCorrection(p)}_cents`] += cents;
  }

  // The accounting identity, checked before answering, and each settled share against what is paid out for it.
  const left = totals.paid_cents - totals.refunded_cents - totals.pantopus_fee_cents - totals.card_fee_cents - (totals.tax_held_cents || 0) + (totals.fee_corrected_cents || 0);
  const right = totals.paid_out_cents + totals.waiting_cents + totals.disputed_held_cents;
  const drift = payments.map((p) => shareDrift(p, lines.get(p.id))).filter(Boolean);
  if (left !== right || drift.length) await alertOff(businessId, range.month, totals, left - right, drift);

  // Who brought each customer, from the customer record.
  const customers = await readByIds([...payers], (ids) => supabaseAdmin.from('BusinessCustomer')
    .select('user_id, first_met_at, first_way_in, first_basis, first_feature').eq('business_user_id', businessId).in('user_id', ids));
  const customerOf = new Map(customers.map((c) => [c.user_id, c]));
  const isNew = (c) => c && Date.parse(c.first_met_at) >= Date.parse(range.from) && Date.parse(c.first_met_at) < Date.parse(range.to);
  const wayRows = new Map();
  for (const p of payments) {
    const c = customerOf.get(p.payer_id);
    const basis = p.fee_basis || c?.first_basis || 'pantopus';
    const wayIn = c?.first_way_in || (basis === 'own' ? 'business' : 'map_list');
    const key = `${wayIn}:${basis}`;
    const row = wayRows.get(key) || { way_in: wayIn, basis, rate_pct: Number(p.fee_pct || 0), customers: new Set(), new: new Set(), fee_cents: 0 };
    row.customers.add(p.payer_id || p.id);
    if (isNew(c)) row.new.add(p.payer_id);
    row.fee_cents += lines.get(p.id).fee;
    wayRows.set(key, row);
  }
  // Someone who paid without an account is one a payment here too, as in totals.customers.
  const payerKey = (p) => p.payer_id || p.id;
  const pantopusPayers = new Set(payments.filter((p) => (p.payer_id ? p.fee_basis || customerOf.get(p.payer_id)?.first_basis : p.fee_basis || 'pantopus') === 'pantopus').map(payerKey));
  const newIds = [...pantopusPayers].filter((id) => isNew(customerOf.get(id)));
  const recorded = await recordedSales(businessId, range);
  const split = await byLocation(businessId, payments, lines, recorded, corrected);
  const names = await require('./businessMoney/shared').personNames([...payers, ...recorded.map((o) => o.customer_user_id)]);
  const planIds = [...new Set([...payments, ...corrected].map((p) => p.metadata?.plan_id).filter(Boolean))];
  const posts = await readByIds(planIds, (ids) => supabaseAdmin.from('Post').select('id, title').in('id', ids));
  const titleOf = new Map(posts.map((x) => [x.id, x.title]));
  const whatOf = (p) => titleOf.get(p?.metadata?.plan_id)
    || ({ invoice: p?.metadata?.way_in === 'crew_day' ? 'A Crew Day' : 'An invoice', pay_link: p?.metadata?.way_in === 'counter_qr' ? 'At the counter' : 'A payment link', booking: 'A booking',
      package: 'A package', tip: 'A tip', task: 'A task',
      // A storefront order (Wave D) by its number, so the owner can match it to the order queue.
      catalog_order: p?.metadata?.order_number ? `Order ${p.metadata.order_number}` : 'A storefront order',
      gift_card: 'A gift card' }[featureOf(p || {})] || 'A sale');
  const newFromPantopus = newIds.map((id) => {
    const first = payments.filter((p) => p.payer_id === id)[0];
    const c = customerOf.get(id);
    return {
      first_name: names.get(String(id))?.first || 'Customer',
      what: whatOf(first),
      on: dayIn(c.first_met_at, range.time_zone), way_in: c.first_way_in || 'map_list',
      paid_cents: first?.amount_total || 0, fee_cents: first ? lines.get(first.id).fee : 0,
    };
  });

  const [payouts, marketing, giftCardOrders] = await Promise.all([monthPayouts(businessId, range), marketingSpend(businessId, range),
    require('./businessCommerce/orderTender').statementPart(businessId, range)]);
  const pantopusFeeOnPantopus = payments.filter((p) => pantopusPayers.has(payerKey(p))).reduce((sum, p) => sum + lines.get(p.id).fee, 0);

  return {
    month: range.month,
    // Where the month and every day on this statement are counted.
    time_zone: range.time_zone,
    headline: {
      pantopus_customers: pantopusPayers.size,
      pantopus_new: newIds.length,
      pantopus_fee_cents: pantopusFeeOnPantopus,
      pantopus_fee_per_customer_cents: pantopusPayers.size ? Math.round(pantopusFeeOnPantopus / pantopusPayers.size) : 0,
      own_fee_cents: totals.pantopus_fee_cents - pantopusFeeOnPantopus,
    },
    totals,
    adds_up: left === right && drift.length === 0,
    by_feature: [...features.values()].sort((a, b) => b.paid_cents - a.paid_cents),
    by_channel: [...channels.values()].sort((a, b) => b.net_paid_cents - a.net_paid_cents),
    by_way_in: [...wayRows.values()].map((r) => ({ way_in: r.way_in, basis: r.basis, rate_pct: r.rate_pct, customers: r.customers.size, new: r.new.size, fee_cents: r.fee_cents })),
    new_from_pantopus: newFromPantopus,
    payouts,
    // What the business paid for its own mail campaigns: beside its sales, in none of their totals.
    marketing_spend: marketing,
    net_after_marketing_cents: totals.yours_cents - marketing.net_cents,
    // Fees that Pantopus corrected in this month, of sales of any month: in `yours_cents`, and no customer's name. Absent when there were none.
    ...(corrected.length ? { fee_corrections: corrected.map((p) => ({ payment_id: p.id, on: dayIn(fees.correctionOf(p).at, range.time_zone), sold_on: dayIn(p.captured_at, range.time_zone),
      what: whatOf(p), cents: fees.correctedCents(p), payout: bucketOfCorrection(p), ...(split ? { location: split.nameOf(p) } : {}) })) } : {}),
    // What gift cards paid of its orders (Phase C1): money it was paid when the gift cards were sold, so in none of the
    // totals above; the sales tax in it is the business's to report. Absent when there were none.
    ...(giftCardOrders ? { gift_card_orders: giftCardOrders } : {}),
    // Paid to the business directly: in none of the totals above. Absent when there were none.
    ...(recorded.length ? { recorded_by_you: {
      label: RECORDED_LABEL, sales: recorded.length, paid_cents: recorded.reduce((sum, o) => sum + o.total_cents, 0),
      tax_cents: recorded.reduce((sum, o) => sum + (o.tax_cents || 0), 0),
      list: recorded.map((o) => ({ order_id: o.id, on: dayIn(o.at, range.time_zone), what: `Order ${o.order_number}`,
        customer: o.customer_user_id ? names.get(String(o.customer_user_id))?.first || 'Customer' : 'Guest',
        paid_cents: o.total_cents, tax_cents: o.tax_cents || 0, ...(split ? { location: split.nameOf(o) } : {}) })),
    } } : {}),
    ...(split ? { by_location: split.rows } : {}),
    sales: payments.map((p) => {
      const l = lines.get(p.id);
      return {
        payment_id: p.id, on: dayIn(p.captured_at, range.time_zone), feature: featureOf(p), what: whatOf(p),
        customer: p.payer_id ? names.get(String(p.payer_id))?.first || 'Customer' : 'Guest', brought_by: p.fee_basis === 'own' ? 'own' : 'pantopus',
        rate_pct: p.fee_pct !== null && p.fee_pct !== undefined ? Number(p.fee_pct) : null,
        paid_cents: p.amount_total, refunded_cents: l.refunded, ...(l.otherWay ? { refunded_another_way_cents: l.otherWay } : {}), tip_cents: l.tip, tax_cents: l.tax, ...(l.fulfillment ? { fulfillment_cents: l.fulfillment, item_charges_cents: l.itemCharges } : {}), pantopus_fee_cents: l.fee,
        card_fee_cents: l.card, yours_cents: l.share, payout: l.bucket, ...(split ? { location: split.nameOf(p) } : {}),
      };
    }),
  };
}

// ── The CSV ──────────────────────────────────────────────────

/** A cell a spreadsheet won't run as a formula (=, +, -, @, tab, carriage return get a leading '), quoted. */
function csvCell(value) {
  let text = value === null || value === undefined ? '' : String(value);
  // An amount below zero is a number, not a formula.
  if (/^[=+\-@\t\r]/.test(text) && !/^-\d+(\.\d+)?$/.test(text)) text = `'${text}`;
  return /[",\n\r]/.test(text) || text.startsWith("'") ? `"${text.replace(/"/g, '""')}"` : text;
}

function dollars(cents) {
  return (Number(cents || 0) / 100).toFixed(2);
}

/** The month's statement as CSV: one row a sale, then the totals and payouts. */
function statementCsv(statement) {
  const rows = [['Date', 'What', 'Feature', 'Customer', 'Brought by', 'Rate %', 'Paid', 'Refunded', 'Tip', 'Sales tax', 'Pantopus fee', 'Card fee', 'Yours', 'Payout']];
  // At the end, and only in a month with such orders: every other month's file stays as it was.
  const { fulfillment_cents: sent = 0, item_charges_cents: charges = 0 } = statement.totals;
  if (sent) rows[0].push('Delivery and shipping fee', 'Big item charges');
  // And where each was sold, only for a business with more than one location.
  const places = statement.by_location || null;
  if (places) rows[0].push('Location');
  for (const s of statement.sales) {
    rows.push([s.on, s.what, FEATURE_LABELS[s.feature] || s.feature, s.customer, s.brought_by === 'own' ? 'You' : 'Pantopus',
      s.rate_pct ?? '', dollars(s.paid_cents), dollars(s.refunded_cents), dollars(s.tip_cents), dollars(s.tax_cents),
      dollars(s.pantopus_fee_cents), dollars(s.card_fee_cents), dollars(s.yours_cents),
      { paid_out: 'Paid out', waiting: 'On its way', disputed_held: 'Held (dispute)' }[s.payout],
      ...(sent ? [dollars((s.fulfillment_cents || 0) - (s.item_charges_cents || 0)), dollars(s.item_charges_cents)] : []), ...(places ? [s.location] : [])]);
  }
  const t = statement.totals;
  rows.push([]);
  rows.push(['Totals', statement.month, `Days in ${statement.time_zone}`]);
  for (const [label, cents] of [['Paid by customers', t.paid_cents], ['Refunded', t.refunded_cents], ['Pantopus fee', t.pantopus_fee_cents],
    ['Card fees', t.card_fee_cents], ...(t.tax_held_cents ? [['Sales tax Pantopus sends in', t.tax_held_cents]] : []), ...(t.fee_corrected_cents ? [['Fees corrected', t.fee_corrected_cents]] : []), ['Yours', t.yours_cents], ['Paid out', t.paid_out_cents], ['On its way', t.waiting_cents],
    ['Held in disputes', t.disputed_held_cents], ['Tips', t.tips_cents], ['Card fee on tips', t.tip_card_fee_cents],
    ['Sales tax collected', t.tax_cents], ...(sent ? [['Delivery and shipping fees', sent - charges], ['Big item charges', charges]] : []), ['Deals', t.deal_cents]]) rows.push([label, dollars(cents)]);
  if (statement.fee_corrections) {
    rows.push([]);
    rows.push(['Fees corrected (in Yours above)']);
    rows.push(['Date', 'What', 'Sold on', 'Yours', 'Payout', ...(places ? ['Location'] : [])]);
    for (const c of statement.fee_corrections) rows.push([c.on, c.what, c.sold_on, dollars(c.cents), { paid_out: 'Paid out', waiting: 'On its way', disputed_held: 'Held (dispute)' }[c.payout], ...(places ? [c.location] : [])]);
  }
  if (statement.gift_card_orders) {
    const g = statement.gift_card_orders;
    rows.push(['Orders paid with gift cards (not in the totals above)', dollars(g.paid_cents)]);
    rows.push(['Sales tax in those orders', dollars(g.tax_cents)]);
    rows.push(['Tips in those orders', dollars(g.tips_cents)]);
    if (g.fulfillment_cents) rows.push(['Delivery and shipping in those orders', dollars(g.fulfillment_cents)]);
  }
  if (statement.recorded_by_you) {
    const own = statement.recorded_by_you;
    rows.push([]);
    rows.push([`${own.label} (not in the totals above)`]);
    rows.push(['Date', 'What', 'Customer', 'Paid to you', 'Sales tax in it', ...(places ? ['Location'] : [])]);
    for (const o of own.list) rows.push([o.on, o.what, o.customer, dollars(o.paid_cents), dollars(o.tax_cents), ...(places ? [o.location] : [])]);
    rows.push(['All of them', '', '', dollars(own.paid_cents), dollars(own.tax_cents)]);
  }
  if (places?.length) {
    const columns = [['Sales', 'sales'], ['Paid by customers', 'paid_cents'], ['Refunded', 'refunded_cents'], ['Pantopus fee', 'pantopus_fee_cents'],
      ['Card fees', 'card_fee_cents'], ...(t.tax_held_cents ? [['Sales tax Pantopus sends in', 'tax_held_cents']] : []), ...(statement.fee_corrections ? [['Fees corrected', 'fee_corrected_cents']] : []), ['Yours', 'yours_cents'], ['Paid out', 'paid_out_cents'], ['On its way', 'waiting_cents'],
      ['Held in disputes', 'disputed_held_cents'], [RECORDED_LABEL, 'recorded_cents']];
    const cell = (key, n) => (key === 'sales' ? n : dollars(n));
    rows.push([]);
    rows.push(['By location', ...columns.map(([label]) => label)]);
    for (const l of places) rows.push([l.closed ? `${l.name} (closed)` : l.name, ...columns.map(([, key]) => cell(key, l[key] || 0))]);
    rows.push(['All locations', ...columns.map(([, key]) => cell(key, places.reduce((sum, l) => sum + (l[key] || 0), 0)))]);
  }
  rows.push([]);
  rows.push(['Payouts', 'Sent on', 'To']);
  for (const p of statement.payouts) rows.push(['', p.sent_on, p.to === 'owner_wallet' ? "Owner's wallet (before payouts were set up)" : 'Payout account', dollars(p.cents)]);
  const m = statement.marketing_spend;
  if (m.campaigns.length) {
    rows.push([]);
    rows.push(['Mail campaigns (not in the totals above)', 'Paid', 'Unspent refunded', 'Disputed', 'Net', 'Verified reads', 'Used']);
    // Below zero in a month in which the bank sent an earlier month's refund back, so that each row still adds up.
    for (const c of m.campaigns) rows.push([c.name, dollars(c.paid_cents), dollars(c.refunded_cents - c.returned_cents), dollars(c.disputed_cents), dollars(c.net_cents), c.reads, dollars(c.used_cents)]);
    rows.push(['All campaigns', dollars(m.paid_cents), dollars(m.refunded_cents - m.returned_cents), dollars(m.disputed_cents), dollars(m.net_cents), m.reads, dollars(m.used_cents)]);
    rows.push(['Yours, less mail campaigns', dollars(statement.net_after_marketing_cents)]);
  }
  return `${rows.map((r) => r.map(csvCell).join(',')).join('\r\n')}\r\n`;
}

// Insights revenue (services/businessInsights/revenue.js) adds up the same lines in SQL (linePayments), a task's late-cancel or no-show fee
// included (asCaptured), so the two agree to the cent.
module.exports = { statementFor, statementCsv, monthRange, marketingSpend, monthPayments, markInWallet, linePayments, businessCardFee, lineOf, shareDrift, featureOf, bucketOf, disputeHolds,
  csvCell, FEATURE_LABELS, CAPTURED, PAYMENT_COLUMNS, asCaptured, recordedSales, corrections };
