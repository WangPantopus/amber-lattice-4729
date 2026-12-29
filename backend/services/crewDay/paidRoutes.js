'use strict';

/**
 * Whether Crew Days may take NEW paid commitments, and how much money is at risk (docs/product/crew-day/README.md).
 *
 * Closed until every value below is configured, and only the founder configures them, after confirming the funding, what
 * the processor really holds Pantopus liable for, and who runs the days. Nothing here, in an app or in a flag's default opens it.
 * Closed or paused: nobody opens a day, reserves or adds extra work. Asking, questions, prices and quotes work, and every
 * home that reserved carries on: its hold, its visit, its charge and its refund. A street's payment link takes no new
 * payment either, also one that was out before (businessMoney/crewDayLinks.js); what was paid on it stays.
 *
 *   CREW_DAY_PAID_ROUTES=on            the founder's yes
 *   CREW_DAY_RESERVE_CENTS             the money set aside for Crew Days
 *   CREW_DAY_CONTINGENCY_CENTS         the part of it that is never counted on
 *   CREW_DAY_MAX_OUTSTANDING_CENTS     the most that may be outstanding, over every day together
 *   CREW_DAY_MAX_LOSS_CENTS            this much unrecovered loss pauses everything new until the founder looks
 *   CREW_DAY_NEXT_REVIEW               optional: the date of the next review, shown to staff
 *
 * Outstanding: the total of every home that reserved and isn't settled. A paid one counts until its household's fourteen days
 * to report a problem are over, or its bank dispute is. The two older ways count too: a day asked for through a request
 * (dispatch/crewDays.js) and a street's payment link (businessMoney/crewDayLinks.js). Loss: what went back to payers after the crew had been paid and
 * hasn't come back from the crew, with the bank's fee for a lost dispute. A record that can't be read counts as closed.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const rules = require('./rules');
const store = require('./store');

const { CrewDayError } = rules;
const LIMITS = { reserve_cents: 'CREW_DAY_RESERVE_CENTS', max_outstanding_cents: 'CREW_DAY_MAX_OUTSTANDING_CENTS', contingency_cents: 'CREW_DAY_CONTINGENCY_CENTS', max_loss_cents: 'CREW_DAY_MAX_LOSS_CENTS' };
const SUPPORT_DAYS = 14;
const DISPUTE_FEE_CENTS = 1500;
// A household whose card is being taken right now counts for this long.
const CLAIM_MS = 2 * 60 * 1000;
const PAGE = 1000;
// A day asked for through a request: booked and not settled, then settled.
const ASKED_OPEN = ['scheduled', 'changed', 'in_motion', 'reported_done', 'needs_attention'];
const ASKED_SETTLED = ['confirmed', 'recorded'];
const TEXT = {
  household: { closed: 'Paid Crew Days haven\'t opened yet. You can check your price and ask the crew. No card is needed.', paused: 'New reservations are paused right now. Your price and your questions stay open. No card was used.' },
  crew: { closed: 'Pantopus hasn\'t opened paid Crew Days yet. You can save a draft, answer questions and send prices.', paused: 'New paid reservations are paused while Pantopus reviews them. Homes that already reserved carry on.' },
};

function configured() {
  const limits = Object.fromEntries(Object.entries(LIMITS).map(([key, name]) => [key, /^\d{1,9}$/.test(String(process.env[name] || '').trim()) ? Number(process.env[name]) : null]));
  const missing = Object.keys(LIMITS).filter((key) => limits[key] === null);
  return { limits, missing, on: String(process.env.CREW_DAY_PAID_ROUTES || '').trim() === 'on' };
}
/** The most that may be outstanding: never more than the reserve without its contingency. */
const ceiling = (limits) => Math.max(0, Math.min(limits.max_outstanding_cents, limits.reserve_cents - limits.contingency_cents));

async function rows(query, where) {
  const { data, error } = await query.limit(PAGE);
  if (error) throw store.unavailable(where, error);
  // More than one page is far beyond any limit here, and a sum over part of it would be too low.
  if (data.length === PAGE) throw store.unavailable(where, new Error('too many to add up'));
  return data;
}

async function outstanding(exceptId = null) {
  const now = Date.now();
  const since = new Date(now - SUPPORT_DAYS * 24 * 60 * 60 * 1000).toISOString();
  const waiting = rules.COMMITTED.filter((status) => status !== 'paid').join(',');
  const [homes, disputed, links, asked] = await Promise.all([
    rows(supabaseAdmin.from('CrewDayBooking').select('id, price_cents, refunded_cents').or(`status.in.(${waiting}),and(status.eq.paid,paid_at.gte.${since}),and(status.eq.paid,problem_status.eq.open),`
      + `and(status.eq.price_offered,consent_at.gte.${new Date(now - CLAIM_MS).toISOString()})`), 'exposure_homes'),
    rows(supabaseAdmin.from('Payment').select('amount_total, metadata').eq('payment_status', 'disputed').not('metadata->>crew_day_booking_id', 'is', null), 'exposure_disputes'),
    rows(supabaseAdmin.from('Payment').select('amount_total, refunded_amount').not('metadata->>crew_day_link_id', 'is', null).or(`captured_at.gte.${since},payment_status.eq.disputed`), 'exposure_links'),
    rows(supabaseAdmin.from('Dispatch').select('price_cents').eq('route_mode', 'crew_day').gt('price_cents', 0).or(`status.in.(${ASKED_OPEN.join(',')}),and(status.in.(${ASKED_SETTLED.join(',')}),updated_at.gte.${since})`), 'exposure_dispatch'),
  ]);
  const counted = new Set(homes.map((b) => b.id));
  return homes.filter((b) => b.id !== exceptId).reduce((sum, b) => sum + b.price_cents - (b.refunded_cents || 0), 0)
    + disputed.reduce((sum, p) => sum + DISPUTE_FEE_CENTS + (counted.has(p.metadata.crew_day_booking_id) ? 0 : p.amount_total), 0)
    + links.reduce((sum, p) => sum + p.amount_total - (p.refunded_amount || 0), 0) + asked.reduce((sum, d) => sum + d.price_cents, 0);
}

async function losses() {
  const payments = await rows(supabaseAdmin.from('Payment').select('id, refunded_amount, amount_to_payee, transfer_completed_at, dispute_status, metadata')
    .not('metadata->>crew_day_booking_id', 'is', null).or('refunded_amount.gt.0,dispute_status.eq.lost'), 'exposure_losses');
  const ids = payments.map((p) => p.id);
  // In parts: a long list of ids doesn't fit into one request, and an answer that can't be read closes everything.
  const parts = Array.from({ length: Math.ceil(ids.length / 100) }, (_, i) => ids.slice(i * 100, (i + 1) * 100));
  const recoveries = (await Promise.all(parts.map((some) => rows(supabaseAdmin.from('PaymentRefundRecovery').select('payment_id, debt_amount').in('payment_id', some), 'exposure_recoveries')))).flat();
  const debtOf = new Map(recoveries.map((r) => [r.payment_id, r.debt_amount]));
  return payments.reduce((sum, p) => sum + (p.dispute_status === 'lost' ? DISPUTE_FEE_CENTS + (Number(p.metadata.dispute_excess_cents) || 0) : 0)
    + (debtOf.get(p.id) ?? (p.transfer_completed_at ? Math.min(p.refunded_amount || 0, p.amount_to_payee) : 0)), 0);
}

/** Where paid routes stand: { state, reasons, limits, outstanding_cents, loss_cents }. `reasons` are for staff alone. */
async function standing({ exceptId = null } = {}) {
  const { limits, missing, on } = configured();
  const [outstandingCents, lossCents] = await Promise.all([outstanding(exceptId), losses()]);
  const closed = [...(on ? [] : ['The founder hasn\'t opened paid routes.']), ...(missing.length ? [`Not configured: ${missing.join(', ')}.`] : [])];
  const paused = closed.length ? [] : [
    ...(lossCents >= limits.max_loss_cents ? [`Unrecovered loss reached ${rules.formatReceipt(limits.max_loss_cents)}. The founder reviews before anything new.`] : []),
    ...(outstandingCents >= ceiling(limits) ? [`Outstanding reached ${rules.formatReceipt(ceiling(limits))}.`] : [])];
  return { state: closed.length ? 'closed' : paused.length ? 'paused' : 'open', reasons: [...closed, ...paused], limits, outstanding_cents: outstandingCents, loss_cents: lossCents };
}

/** GET /api/admin/street-days/exposure */
const exposure = async () => ({ ...await standing(), next_review: /^\d{4}-\d{2}-\d{2}$/.test(process.env.CREW_DAY_NEXT_REVIEW || '') ? process.env.CREW_DAY_NEXT_REVIEW : null });

const refusal = (state, reader) => new CrewDayError(409, 'PAID_ROUTES_PAUSED', TEXT[reader][state]);

/** Refuses a new paid commitment of `cents` while routes are closed or paused, or when it would pass the limit. */
async function mustBeOpen(reader, { cents = 0, exceptId = null } = {}) {
  const now = await standing({ exceptId });
  if (now.state !== 'open') throw refusal(now.state, reader);
  if (now.outstanding_cents + cents > ceiling(now.limits)) throw refusal('paused', reader);
}

let kept = null;
/** What a page says: { open, text }. A few seconds old at most; what decides is asked afresh (`mustBeOpen`). */
async function view(reader) {
  if (!kept || Date.now() - kept.at > 10 * 1000) {
    const { on, missing } = configured();
    kept = { at: Date.now(), state: !on || missing.length ? Promise.resolve('closed') : standing().then((now) => now.state).catch((err) => {
      logger.warn('crewDay.exposure_unread', { error: err.message });
      return 'paused';
    }) };
  }
  const state = await kept.state;
  return { open: state === 'open', text: state === 'open' ? null : TEXT[reader][state] };
}

module.exports = { mustBeOpen, view, exposure };
