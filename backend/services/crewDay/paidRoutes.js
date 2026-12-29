'use strict';

/**
 * The one door to a NEW paid commitment on a Crew Day (docs/product/crew-day/README.md). What the rules are stands in
 * ./commitment.js; this reads the records they are used on, and lets one more in or doesn't.
 *
 * Closed or stopped: nobody opens a day, reserves, joins at the truck or adds extra work. Asking, questions, prices and quotes
 * work, and every home that reserved carries on: its hold, its visit, its charge and its refund.
 *
 *  - Two servers can never both give away the last room, without a lock and without a table (`take`). Each writes its claim on
 *    its own row first, and only then adds everything up, other claims included. Both have written before either counts, so
 *    whoever counts last sees both. When both are refused, each takes its claim back, waits a moment by chance and tries again.
 *  - A claim is good for two minutes. What makes the commitment does it only while its own claim still stands (`stands`): one
 *    that ran out while a bank was asked commits nothing.
 *  - The two older ways, a day asked for through a request (dispatch/crewDays.js) and a street's payment link
 *    (businessMoney/crewDayLinks.js), take nothing new at all. What is on them counts.
 *  - A record that can't be read counts as closed.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const clock = require('./clock');
const rules = require('./rules');
const store = require('./store');
const commitment = require('./commitment');

const { CrewDayError } = rules;
const CLAIM_MS = 2 * 60 * 1000;
// The last moment a claim may still become a commitment: what is written then arrives while everybody still counts it.
const CLAIM_USABLE_MS = CLAIM_MS - 15 * 1000;
const TRIES = 4;
const REVIEWED = 'exposure_review';
// A day asked for through a request: booked and not settled, then settled.
const ASKED_OPEN = ['scheduled', 'changed', 'in_motion', 'reported_done', 'needs_attention'];
const ASKED_SETTLED = ['confirmed', 'recorded'];
const DECIDED = ['won', 'lost', 'warning_closed', 'charge_refunded', 'prevented'];
const TEXT = {
  household: { closed: 'Paid Crew Days haven\'t opened yet. You can check your price and ask the crew. No card is needed.', paused: 'New reservations are paused right now. Your price and your questions stay open. No card was used.' },
  crew: { closed: 'Pantopus hasn\'t opened paid Crew Days yet. You can save a draft, answer questions and send prices.', paused: 'New paid reservations are paused while Pantopus reviews them. Homes that already reserved carry on.' },
};
const money = () => require('./money');

// ── What counts ────────────────────────────────────────────────

const claimed = (at, now) => Boolean(at) && now - Date.parse(at) < CLAIM_MS;
const isDisputed = (p) => p.payment_status === 'disputed' || (Boolean(p.dispute_id) && !DECIDED.includes(p.dispute_status));
/** Something on it is still open: a report, a refund on its way, or the time to appeal. */
function openCase(booking) {
  const { mayAppeal } = require('./cases');
  return booking.problem_status === 'open' || require('./giveBack').pending(booking) || mayAppeal(booking, 'household') || mayAppeal(booking, 'crew');
}

/** Every charge that was taken, of visits and of links, as the rules want it. */
async function taken() {
  const payments = await clock.everyRow(() => supabaseAdmin.from('Payment').select('id, amount_total, refunded_amount, amount_to_payee, amount_platform_fee, amount_processing_fee, payment_status, captured_at, transfer_completed_at, dispute_id, dispute_status, dispute_evidence_submitted_at, metadata')
    .not('captured_at', 'is', null).or('metadata->>crew_day_booking_id.not.is.null,metadata->>crew_day_link_id.not.is.null'), 'exposure_payments');
  const [homes, recoveries] = await Promise.all([
    store.inParts([...new Set(payments.map((p) => p.metadata.crew_day_booking_id).filter(Boolean))], 100, (some) => supabaseAdmin.from('CrewDayBooking').select('id, crew_day_id, status, service_date, window_end, problem_status, problem_resolved_at, proposal, day:crew_day_id(timezone)').in('id', some)),
    store.inParts(payments.filter((p) => p.refunded_amount > 0 || p.dispute_id).map((p) => p.id), 100, (some) => supabaseAdmin.from('PaymentRefundRecovery').select('payment_id, target_amount, recovered_amount, debt_amount').in('payment_id', some)),
  ]);
  for (const read of [homes, recoveries]) if (read.error) throw store.unavailable('exposure_homes', read.error);
  const homeOf = new Map(homes.data.map((b) => [String(b.id), b]));
  const recoveryOf = new Map(recoveries.data.map((r) => [String(r.payment_id), r]));
  return payments.map((p) => {
    const home = homeOf.get(String(p.metadata.crew_day_booking_id)) || null;
    const recovery = recoveryOf.get(String(p.id)) || null;
    const disputed = isDisputed(p);
    const back = p.refunded_amount || 0;
    const sent = p.payment_status === 'transferred' || Boolean(p.transfer_completed_at);
    // What the crew has of it and hasn't given back, or will get.
    const crew = sent ? Math.max(0, p.amount_to_payee - (recovery?.recovered_amount || 0)) : p.payment_status === 'refunded_full' ? 0 : money().keptOf(p, recovery).net;
    return { key: `payment:${p.id}`, kind: home ? 'visit' : 'link', payment_id: p.id, booking_id: home?.id || null, day_id: home?.crew_day_id || null, cents: p.amount_total, back_cents: back, captured_at: p.captured_at,
      service_ends_at: home ? rules.windowEndsAt(home.service_date, home.window_end, home.day?.timezone) : null, open_case: Boolean(home) && openCase(home), disputed,
      dispute: p.dispute_id || null, dispute_state: p.dispute_status, contested: Boolean(p.dispute_evidence_submitted_at), sent, crew_cents: crew, card_fee_cents: p.amount_processing_fee ?? Math.round(p.amount_total * 0.029 + 30), more_cents: Number(p.metadata.dispute_excess_cents) || 0 };
  });
}

/** Homes that reserved and haven't paid, those whose card is being asked, and extra work being approved, each charge for itself. */
async function promised(now) {
  const waiting = rules.COMMITTED.filter((status) => status !== 'paid').join(',');
  const since = new Date(now - CLAIM_MS).toISOString();
  const homes = await clock.everyRow(() => supabaseAdmin.from('CrewDayBooking').select('id, crew_day_id, status, price_cents, tax_cents, line_items, consent_at, extra')
    .or(`status.in.(${waiting}),and(status.eq.price_offered,consent_at.gte.${since})`), 'exposure_promised');
  return homes.flatMap((b) => {
    const of = (more) => ({ booking_id: b.id, day_id: b.crew_day_id, ...more });
    const asking = b.status === 'price_offered';
    const adding = b.extra?.status === 'open' && claimed(b.extra.claimed_at, now);
    return [of({ key: `home:${b.id}`, kind: 'visit', cents: rules.basePart(b).price_cents, why: asking ? 'Its card is being asked' : 'Reserved, not paid', claim: asking }),
      ...rules.extraHolds(b).map((hold) => of({ key: `extra:${hold.id}`, kind: 'extra', cents: hold.amount_cents, why: 'Extra work, not paid' })),
      ...(adding ? [of({ key: `extra:${b.extra.id}`, kind: 'extra', cents: b.extra.amount_cents, why: 'Extra work being approved', claim: true })] : [])];
  });
}

/** Days asked for through a request, by their dispatch: booked, or settled within the same time. */
async function asked(config, now) {
  const since = new Date(now - config.count_days * 24 * 60 * 60 * 1000).toISOString();
  const rows = await clock.everyRow(() => supabaseAdmin.from('Dispatch').select('id, price_cents, status').eq('route_mode', 'crew_day').gt('price_cents', 0)
    .or(`status.in.(${ASKED_OPEN.join(',')}),and(status.in.(${ASKED_SETTLED.join(',')}),updated_at.gte.${since})`), 'exposure_dispatch');
  return rows.map((d) => ({ key: `dispatch:${d.id}`, kind: 'dispatch', cents: d.price_cents, why: ASKED_OPEN.includes(d.status) ? 'Asked for through a request' : 'Asked for through a request, settled' }));
}

async function reviews() {
  const { data, error } = await supabaseAdmin.from('CrewDayEvent').select('data, actor_user_id, created_at').eq('kind', REVIEWED).order('created_at', { ascending: false }).limit(200);
  if (error) throw store.unavailable('exposure_reviews', error);
  return (data || []).filter((e) => !commitment.missingIn(e.data).length).map((e) => ({ ...e.data, at: e.created_at, by: e.actor_user_id }));
}

/** Everything as it is this moment. Throws when any of it can't be read. */
async function standing(now = Date.now()) {
  const config = commitment.configured(process.env, now);
  // In this order: a home paid between the two reads is then in both, and never in neither.
  const waiting = await promised(now);
  const [charges, others, seen] = await Promise.all([taken(), asked(config, now), reviews()]);
  const counted = [...waiting, ...others, ...charges.map((charge) => ({ charge, found: commitment.counts(charge, config, now) })).filter(({ found }) => found)
    .map(({ charge, found }) => ({ key: charge.key, kind: charge.kind, booking_id: charge.booking_id, day_id: charge.day_id, cents: charge.cents, why: found.why, until: found.until }))]
    .map((one) => ({ ...one, risk_cents: commitment.atRisk(one, config) }));
  const losses = charges.map((charge) => ({ payment_id: charge.payment_id, booking_id: charge.booking_id, day_id: charge.day_id, dispute: charge.dispute, cents: charge.disputed ? 0 : commitment.lossOf({ ...charge, dispute: charge.dispute && (charge.dispute_state === 'won' ? 'won' : 'lost') }) })).filter((one) => one.cents > 0);
  const lossCents = losses.reduce((sum, one) => sum + one.cents, 0);
  const stopped = commitment.stops({ disputes: charges.filter((charge) => charge.dispute).map((charge) => charge.dispute), loss_cents: lossCents, reviews: seen }, config, now);
  const outstanding = counted.reduce((sum, one) => sum + one.risk_cents, 0);
  const closed = !config.on || config.missing.length > 0;
  return { config, counted, losses, stopped, reviews: seen, outstanding_cents: outstanding, loss_cents: lossCents, ceiling_cents: commitment.ceiling(config),
    state: closed ? 'closed' : stopped.length || outstanding >= commitment.ceiling(config) ? 'paused' : 'open',
    reasons: [...(config.on ? [] : ['The founder hasn\'t opened paid routes.']), ...config.missing.map((what) => `Missing: ${what}.`), ...stopped.map((one) => one.text),
      ...(!closed && outstanding >= commitment.ceiling(config) ? [`At risk is all there is room for, ${rules.formatReceipt(commitment.ceiling(config))}.`] : [])] };
}

// ── Letting one more in ────────────────────────────────────────

const refusal = (state, reader) => new CrewDayError(409, 'PAID_ROUTES_PAUSED', TEXT[reader][state === 'closed' ? 'closed' : 'paused']);
const roomFor = (now, key, cents, charges) => now.counted.filter((one) => one.key !== key).reduce((sum, one) => sum + one.risk_cents, 0) + cents + charges * now.config.extra_cents <= now.ceiling_cents;

/** Refuses while nothing new is taken, or when `cents` would find no room. For a step that commits nothing yet: it claims nothing. */
async function mustBeOpen(reader, { cents = 0, charges = cents ? 1 : 0 } = {}) {
  const now = await standing();
  if (now.state !== 'open' || !roomFor(now, null, cents, charges)) throw refusal(now.state, reader);
}

/**
 * Room for one commitment of `cents`, or a refusal. `key` names it as `promised` does. `claim()` writes the claim on its own row and
 * answers the time it wrote, `letGo(at)` takes that one back. Answers the time: what commits has to check it (`stands`).
 */
async function take({ key, cents, charges = 1, reader = 'household', claim, letGo }) {
  for (let left = TRIES; ; left -= 1) {
    /* eslint-disable no-await-in-loop -- one try after the other */
    const at = await claim();
    let now;
    try {
      now = await standing();
    } catch (err) {
      await letGo(at);
      throw err;
    }
    if (now.state !== 'closed' && !now.stopped.length && roomFor(now, key, cents, charges)) return at;
    await letGo(at);
    // Somebody else is being asked this very moment: one of the two may go, or give its room back.
    const rival = now.counted.some((one) => one.claim && one.key !== key);
    if (now.state === 'closed' || now.stopped.length || !rival || left <= 1) throw refusal(now.state, reader);
    await new Promise((resolve) => { setTimeout(resolve, 100 + Math.floor(Math.random() * 500)); });
    /* eslint-enable no-await-in-loop */
  }
}
/** Claims from before this moment have run out. */
const claimsSince = () => new Date(Date.now() - CLAIM_MS).toISOString();
/** Whether a claim may still become a commitment. */
const stands = (at) => Date.now() - Date.parse(at) < CLAIM_USABLE_MS;

/** The two older ways take nothing new, whatever else is open. */
const olderWay = (reader = 'household') => refusal('paused', reader);

/** While a dispute or a loss waits for its review, a visit isn't moved to a new date either: it stays as it is. */
async function mustNotBeStopped(reader = 'household') {
  const now = await standing();
  if (now.config.on && now.stopped.length) throw refusal('paused', reader);
}

let kept = null;
/** What a page says: { open, text }. A few seconds old at most; what decides is asked afresh. */
async function view(reader) {
  if (!kept || Date.now() - kept.at > 10 * 1000) {
    const { on, missing } = commitment.configured();
    kept = { at: Date.now(), state: !on || missing.length ? Promise.resolve('closed') : standing().then((now) => now.state).catch((err) => {
      logger.warn('crewDay.exposure_unread', { error: err.message });
      return 'paused';
    }) };
  }
  const state = await kept.state;
  return { open: state === 'open', text: state === 'open' ? null : TEXT[reader][state] };
}

// ── Staff ──────────────────────────────────────────────────────

/** GET /api/admin/street-days/exposure */
async function exposure() {
  const now = await standing();
  const { config } = now;
  const newest = now.reviews[0] || null;
  return { state: now.state, reasons: now.reasons, set: config.set, named_set: config.named, funding: config.funding, room_cents: now.state === 'open' ? now.ceiling_cents - now.outstanding_cents : 0,
    outstanding_cents: now.outstanding_cents, loss_cents: now.loss_cents, counted: now.counted.sort((a, b) => b.risk_cents - a.risk_cents).slice(0, 200).map(({ claim: _claim, ...one }) => one), losses: now.losses,
    stops: now.stopped, review: newest, review_waits_for_founder: Boolean(now.stopped.length && newest && !(config.reopened_at && config.reopened_at >= Date.parse(newest.at))), review_fields: commitment.REVIEW, next_review: newest?.next_review || null,
    limits: config.limits && { reserve_cents: config.limits.funded_cents, max_outstanding_cents: now.ceiling_cents, contingency_cents: config.limits.protected_cents, max_loss_cents: config.max_loss_cents } };
}

/** POST /exposure/review { cause, remedy, decision, next_review }: whole or not at all. It opens nothing by itself. */
async function review(userId, body = {}) {
  const said = Object.fromEntries(Object.keys(commitment.REVIEW).map((key) => [key, String(body[key] || '').trim().slice(0, 2000)]));
  const [missing] = commitment.missingIn(said);
  if (missing) throw new CrewDayError(422, 'VALIDATION', commitment.REVIEW[missing], { field: missing });
  const now = await standing();
  const first = [...now.losses, ...now.counted].find((one) => one.day_id)?.day_id || (await supabaseAdmin.from('CrewDay').select('id').eq('kind', 'offer').order('created_at', { ascending: false }).limit(1).maybeSingle()).data?.id;
  if (!first) throw new CrewDayError(409, 'NOTHING_TO_REVIEW', 'There is no Crew Day to review yet.');
  const all = [...new Set((await taken()).map((charge) => charge.dispute).filter(Boolean))];
  const { error } = await supabaseAdmin.from('CrewDayEvent').insert({ crew_day_id: first, actor_user_id: userId, actor_role: 'operator', kind: REVIEWED, visible_to: 'operator',
    data: { ...said, disputes: all, loss_cents: now.loss_cents, outstanding_cents: now.outstanding_cents, funding: now.config.funding } });
  if (error) throw store.unavailable(REVIEWED, error);
  return exposure();
}

module.exports = { take, stands, claimsSince, mustBeOpen, olderWay, mustNotBeStopped, view, exposure, review };
