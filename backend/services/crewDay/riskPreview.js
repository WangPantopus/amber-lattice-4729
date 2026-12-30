'use strict';

/**
 * What the risk model (./risk.js) says of today's charges, for staff alone (docs/product/crew-day/README.md). It reads and answers. It keeps nothing, changes no
 * limit, setting, payout or reserve, and nothing that lets a commitment in asks it.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const clock = require('./clock');
const commitment = require('./commitment');
const risk = require('./risk');
const store = require('./store');

const DAY = 24 * 60 * 60 * 1000;
// A dispute may come at the very end of the time, and takes a while to be decided.
const SETTLED_AFTER = 30;

/** GET /api/admin/street-days/risk */
async function preview(now = Date.now()) {
  const config = commitment.configured(process.env, now);
  const [exposure, payments] = await Promise.all([
    require('./paidRoutes').exposure(),
    clock.everyRow(() => supabaseAdmin.from('Payment').select('id, payee_id, amount_total, captured_at, dispute_id, metadata').not('captured_at', 'is', null).or('metadata->>crew_day_booking_id.not.is.null,metadata->>crew_day_link_id.not.is.null'), 'risk_payments'),
  ]);
  const paymentOf = new Map(payments.map((p) => [`payment:${p.id}`, p]));
  const days = await store.daysById(exposure.counted.map((one) => one.day_id));
  const lostOf = new Map(exposure.losses.map((one) => [`payment:${one.payment_id}`, one.cents]));
  const charges = exposure.counted.map((one) => {
    const payment = paymentOf.get(one.key);
    // One that was paid and has no end to its time waits for a case, a dispute or a date nobody can read.
    return { key: one.key, crew: payment?.payee_id || days.get(String(one.day_id))?.business_user_id || null, cents: one.cents, risk_cents: one.risk_cents, open_case: one.disputed || (Boolean(payment) && !one.until), since: payment?.captured_at || null, lost_cents: lostOf.get(one.key) || 0 };
  });
  // The page of today shows a part of a long list: the rest counts whole, as nobody's.
  const rest = exposure.outstanding_cents - charges.reduce((sum, one) => sum + one.risk_cents, 0);
  if (rest > 0) charges.push({ key: 'rest', crew: null, cents: rest, risk_cents: rest, open_case: false, since: null, lost_cents: 0 });
  const counted = new Set(exposure.counted.map((one) => one.key));
  const old = payments.filter((p) => !counted.has(`payment:${p.id}`) && Date.parse(p.captured_at) < now - (config.count_days + SETTLED_AFTER) * DAY);
  const [recoveries, receipts, disputes] = await Promise.all([
    reads(payments.map((p) => p.id), 'PaymentRefundRecovery', 'payment_id, target_amount, recovered_amount, debt_amount, updated_at', 'risk_recoveries'),
    reads(payments.map((p) => p.id), 'PaymentRefundReceipt', 'payment_id, provider_created_at', 'risk_receipts'),
    // When the bank first said so: its own message.
    old.some((p) => p.dispute_id) ? disputedAt(old.filter((p) => p.dispute_id)) : new Map(),
  ]);
  const backAt = receipts.reduce((map, r) => map.set(r.payment_id, Math.max(map.get(r.payment_id) || 0, Date.parse(r.provider_created_at))), new Map());
  const answer = risk.model({
    now, charges, count_days: config.count_days, floor_cents: Math.max(config.limits?.protected_cents || 0, commitment.RULES.sets.first.protected_cents),
    finished: old.map((p) => ({ crew: p.payee_id, cents: p.amount_total, loss_cents: lostOf.get(`payment:${p.id}`) || 0, claim_days: disputes.has(p.dispute_id) ? Math.max(0, (disputes.get(p.dispute_id) - Date.parse(p.captured_at)) / DAY) : null })),
    recoveries: recoveries.map((r) => ({ asked_cents: r.target_amount, back_cents: r.recovered_amount, days: backAt.has(r.payment_id) && !r.debt_amount ? Math.max(0, (Date.parse(r.updated_at) - backAt.get(r.payment_id)) / DAY) : NaN })),
  });
  return { ...answer, gaps: [...answer.gaps, ...(rest > 0 ? ['Only the largest charges could be read one by one. The rest counts whole.'] : [])], changes_nothing: true, text: 'A preview. It changes no limit, no payout and no reserve, and nothing that decides reads it.' };
}

async function reads(ids, table, columns, where) {
  if (!ids.length) return [];
  const { data, error } = await store.inParts(ids, 50, (some) => supabaseAdmin.from(table).select(columns).in('payment_id', some).limit(1000));
  if (error) throw store.unavailable(where, error);
  return data;
}
/** Map of dispute id → when the bank's first message about it came. */
async function disputedAt(payments) {
  const { data, error } = await store.inParts(payments.map((p) => p.dispute_id), 50, (some) => supabaseAdmin.from('StripeWebhookEvent').select('created_at, dispute:event_data->object->>id').eq('event_type', 'charge.dispute.created').in('event_data->object->>id', some).limit(1000));
  if (error) throw store.unavailable('risk_disputes', error);
  return data.reduce((map, e) => map.set(e.dispute, Math.min(map.get(e.dispute) || Infinity, Date.parse(e.created_at))), new Map());
}

module.exports = { preview };
