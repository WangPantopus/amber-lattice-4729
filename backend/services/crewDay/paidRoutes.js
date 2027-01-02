'use strict';

/**
 * The one door to a NEW paid commitment on a Crew Day (docs/product/crew-day/README.md). What the rules are stands in
 * ./commitment.js; this reads the records they are used on, and lets one more in or doesn't.
 *
 * Closed or stopped: nobody opens a day, reserves, joins at the truck or adds extra work. Asking, questions, prices and quotes
 * work, and every home that reserved carries on: its hold, its visit, its charge and its refund.
 *
 *  - THE LOCK IS STILL TO COME: one step in the database that counts and claims at once, shared with the payment code. Until it is
 *    there nothing here is promised for two servers that take the last room at the same moment, and paid days stay closed.
 *    Meanwhile each writes its claim on its own row first and only then adds everything up, other claims included (`take`). When
 *    both are refused, each takes its claim back, waits a moment by chance and tries again.
 *  - A claim counts until it became a commitment, its own attempt took it back, or somebody found out what became of it
 *    (./claims.js). Time alone never gives room back, and a server that wakes up late can't commit on an old one.
 *  - The two older ways, a day asked for through a request (dispatch/crewDays.js) and a street's payment link
 *    (businessMoney/crewDayLinks.js), take nothing new at all. What is on them counts.
 *  - Losses are added up over everything the pilot ever charged: visits, extra work, links and days asked for through a request.
 *  - Three gates have to be open: money, people and product (./gates.js).
 *  - A record that can't be read counts as closed.
 */

const crypto = require('crypto');

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const clock = require('./clock');
const rules = require('./rules');
const store = require('./store');
const commitment = require('./commitment');
const checks = require('./checks');
const gates = require('./gates');
const lossStop = require('./lossStop');

const { CrewDayError } = rules;
const TRIES = 4;
// Of what counts, on staff's page; how many there are is said beside it.
const SHOWN = 200;
const REVIEWED = 'exposure_review';
// A day asked for through a request: booked and not settled, then settled.
const ASKED_OPEN = ['scheduled', 'changed', 'in_motion', 'reported_done', 'needs_attention'];
const ASKED_SETTLED = ['confirmed', 'recorded'];
const DECIDED = ['won', 'lost', 'warning_closed', 'charge_refunded', 'prevented'];
const TEXT = {
  household: { closed: 'Paid Crew Days haven\'t opened yet. You can check your price and ask the crew. No card is needed.', paused: 'New reservations are paused right now. Your price and your questions stay open. No card was used.',
    unpriced: 'This offer has no price you can choose yet. The crew can send a new one. Nothing was reserved, and no card was used.' },
  crew: { closed: 'Pantopus hasn\'t opened paid Crew Days yet. You can save a draft, answer questions and send prices.', paused: 'New paid reservations are paused while Pantopus reviews them. Homes that already reserved carry on.',
    unpriced: 'Give at least one option a price first. A day where every price comes after a look can\'t open yet.', sent: 'This offer has no price a home can choose. Send a new one with at least one price.' },
};
const money = () => require('./money');

// ── What counts ────────────────────────────────────────────────

const isDisputed = (p) => p.payment_status === 'disputed' || (Boolean(p.dispute_id) && !DECIDED.includes(p.dispute_status));
/** Something on it is still open: a report, a refund on its way, or the time to appeal. */
function openCase(booking) {
  const { mayAppeal } = require('./cases');
  return booking.problem_status === 'open' || require('./giveBack').pending(booking) || mayAppeal(booking, 'household') || mayAppeal(booking, 'crew');
}

const PAID = 'id, payee_id, sold_type, sold_id, fee_pct, tip_cents, amount_total, refunded_amount, amount_to_payee, amount_platform_fee, amount_processing_fee, payment_status, captured_at, transfer_completed_at, dispute_id, dispute_status, dispute_evidence_submitted_at, fee_basis, metadata';
/** Every charge that was taken, of visits, of links and of days asked for through a request, as the rules want it. */
async function taken() {
  const [own, requested] = await Promise.all([
    clock.everyRow(() => supabaseAdmin.from('Payment').select(PAID).not('captured_at', 'is', null).or('metadata->>crew_day_booking_id.not.is.null,metadata->>crew_day_link_id.not.is.null'), 'exposure_payments'),
    clock.everyRow(() => supabaseAdmin.from('Dispatch').select('id').eq('route_mode', 'crew_day').gt('price_cents', 0), 'exposure_asked'),
  ]);
  const older = await store.inParts(requested.map((d) => d.id), 100, (some) => supabaseAdmin.from('Payment').select(PAID).not('captured_at', 'is', null).eq('sold_type', 'dispatch').in('sold_id', some));
  if (older.error) throw store.unavailable('exposure_asked_payments', older.error);
  const byRequest = new Set(older.data.map((p) => p.id));
  const payments = [...own.filter((p) => !byRequest.has(p.id)), ...older.data];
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
    const got = p.amount_to_payee + require('../businessMoney/feeCorrection').walletCents(p);
    const gaveBack = sent ? Math.min(got, recovery?.recovered_amount || 0) : 0;
    const crew = sent ? got - gaveBack : p.payment_status === 'refunded_full' ? 0 : money().keptOf(p).net;
    const request = byRequest.has(p.id);
    return { key: request ? `dispatch:${p.sold_id}` : `payment:${p.id}`, kind: request ? 'dispatch' : home ? 'visit' : 'link', payment_id: p.id, business_user_id: p.payee_id, booking_id: home?.id || null, day_id: home?.crew_day_id || null, cents: p.amount_total, back_cents: back, captured_at: p.captured_at,
      service_ends_at: home ? rules.windowEndsAt(home.service_date, home.window_end, home.day?.timezone) : null, open_case: Boolean(home) && openCase(home), disputed,
      dispute: p.dispute_id || null, dispute_state: p.dispute_status, contested: Boolean(p.dispute_evidence_submitted_at), sent, crew_cents: crew, recovered_cents: gaveBack, card_fee_cents: p.amount_processing_fee ?? Math.round(p.amount_total * 0.029 + 30), more_cents: Number(p.metadata.dispute_excess_cents) || 0,
      basis: p.fee_basis || 'pantopus', card_by_crew: p.metadata.card_fee_by === 'business' };
  });
}

/**
 * Homes that reserved and haven't paid, claims that nobody has settled, and extra work, each charge for itself. And every hold that stands beside those, or that nobody can say is gone:
 * it counts until its bank has answered, whether its visit remembers it, still names it, or lost the write (./money.js, unsettledHolds).
 */
async function promised() {
  const waiting = rules.COMMITTED.filter((status) => status !== 'paid');
  const columns = 'id, crew_day_id, status, price_cents, tax_cents, line_items, proposal, extra, hold_state, invoice_id, quote_accepted_at, hold_attempts, charge_attempts, day:crew_day_id(business_user_id)';
  const [homes, { standing, captured }, bills] = await Promise.all([clock.everyRow(() => supabaseAdmin.from('CrewDayBooking').select(columns)
    .or(`status.in.(${waiting.join(',')}),proposal->claim.not.is.null,proposal->walk_unsure.not.is.null,extra->claim.not.is.null,proposal->letting_go->lost.not.is.null,proposal->late_holds.not.is.null`), 'exposure_promised'),
  require('./money').unsettledHolds(), require('./lostHolds').takenBills()]);
  const known = new Set(homes.map((b) => String(b.id)));
  const { data: rest, error } = await store.inParts([...standing.keys()].filter((id) => !known.has(id)), 100, (some) => supabaseAdmin.from('CrewDayBooking').select(columns).in('id', some));
  if (error) throw store.unavailable('exposure_standing', error);
  return [...homes, ...rest].flatMap((b) => {
    const of = (more) => ({ booking_id: b.id, day_id: b.crew_day_id, business_user_id: b.day?.business_user_id || null, ...more });
    const committed = waiting.includes(b.status);
    const claim = b.proposal?.claim || (b.proposal?.walk_unsure && { state: 'asking', since: b.proposal.walk_unsure.since });
    const adding = b.extra?.claim;
    const mark = b.proposal?.letting_go;
    const open = (one, why) => ({ claim: { waits_for_bank: one.state === 'asking', since: one.since }, why: one.state === 'asking' ? 'The bank hasn\'t said yet whether it holds anything' : why });
    const cents = rules.basePart(b).price_cents;
    // The hold that is being let go was captured, on record: it stands among the charges, and the mark says nothing more.
    const charged = captured.has(String(mark?.invoice_id));
    // Work that is done and paid, on record, only the visit hasn't heard of it yet: its line is that charge. A visit still to come owes its price all the same.
    const settled = ['done', 'payment_failed'].includes(b.status) && !mark && captured.get(String(b.invoice_id)) >= cents;
    const home = settled ? null : committed ? { cents, why: 'Reserved, not paid' } : claim ? { cents, ...open(claim, 'Is reserving right now') }
      : mark?.lost && !charged ? { cents: mark.cents ?? cents, why: 'Its hold was lost, and the bank hasn\'t said yet that nothing was taken' } : null;
    // Extra work that was charged stands among the charges.
    const extras = committed ? rules.extraHolds(b).filter((hold) => !(captured.get(String(hold.invoice_id)) >= hold.amount_cents)) : [];
    // What stands or may stand, each once: the bank was asked for it, its bill is there before that, and it is here until its bank has said that it is gone. Besides that the hold
    // that is being let go: its money may have been taken, and then somebody at Pantopus decides.
    const all = [...(standing.get(String(b.id)) || [])];
    if (mark?.invoice_id && !charged && !all.some((one) => one.invoice_id === mark.invoice_id)) all.push({ id: mark.invoice_id, invoice_id: mark.invoice_id, cents: mark.cents ?? cents });
    // The same for each other one that the visit remembers: it leaves the list as soon as its own bank has said that nothing is left of it (./money.js, withoutEnded).
    for (const one of b.proposal?.late_holds || []) if (one.invoice_id && !captured.has(String(one.invoice_id)) && !all.some((other) => other.invoice_id === one.invoice_id)) all.push({ id: one.invoice_id, invoice_id: one.invoice_id, cents: one.cents ?? cents });
    // The line of something stands for one of its bill's payments, the largest. Another one on the same bill counts beside it.
    const lineFor = (invoice) => { const [first] = all.filter((one) => one.invoice_id === invoice).sort((x, y) => y.cents - x.cents); if (first) all.splice(all.indexOf(first), 1); return first; };
    for (const one of extras) lineFor(one.invoice_id);
    // The visit's own line is for one of them, and only where something says so: its name on the visit, the mark that lets its hold go, or the bill's own id (money.billOf). Never its sum.
    // What nothing says counts beside it. Too much for a moment is right here; too little never is.
    const bill = (what, mark) => require('./money').billOf(b, what, mark);
    const said = committed && b.hold_state === 'placed' ? [b.invoice_id, bill('charge')] : committed ? [mark?.invoice_id, b.invoice_id, bill('hold'), bill('charge')] : claim ? [] : [mark?.invoice_id];
    // Money that was taken for one is no hold any more: a visit to come counts beside it, until somebody has decided. From the moment its bank said so, which is on record before staff are told
    // and before the visit has it. After the work it is what the work was for, unless the visit remembers it as lost.
    const saidSo = bills.get(String(b.id)) || new Set();
    const asked = committed ? require('./lostHolds').remembered(b.proposal) : [];
    const toCome = committed && !['done', 'payment_failed'].includes(b.status);
    const taken = new Set([...asked.filter((one) => one.taken_cents || saidSo.has(one.invoice_id)).map((one) => one.invoice_id), ...(toCome ? saidSo : [])]);
    const own = said.find((id) => id && !taken.has(id) && all.some((one) => one.invoice_id === id));
    // A visit to come counts with what it will hold; one that is over with what may still stand.
    if (home && own) { const line = lineFor(own); home.cents = committed ? Math.max(home.cents, line.cents) : line.cents; }
    // Extra work that is being approved has a line of its own: only the bill that was written for this very extra, under its claim, is the same.
    const extraBill = adding ? [adding.mark, ...(adding.marks || [])].map((one) => bill('extra', one)).find((id) => id && all.some((one) => one.invoice_id === id)) : null;
    if (extraBill) lineFor(extraBill);
    return [...(home ? [of({ key: `home:${b.id}`, kind: 'visit', ...home })] : []),
      ...all.map((one) => of({ key: `late:${one.id}`, kind: 'visit', cents: one.cents, why: 'A hold beside this visit\'s own, and the bank hasn\'t said yet that it is gone' })),
      ...extras.map((hold) => of({ key: `extra:${hold.id}`, kind: 'extra', cents: hold.amount_cents, why: 'Extra work, not paid' })),
      ...(adding ? [of({ key: `extra:${b.extra.id}`, kind: 'extra', cents: b.extra.amount_cents, ...open(adding, 'Extra work is being approved right now') })] : [])];
  });
}

// What a bank has said about a payment of which nothing is left.
const GONE = ['canceled', 'failed', 'authorization_failed'];
/** Holds of a street's payment link (../businessMoney/crewDayLinks.js) that weren't taken and aren't known to be gone. The link takes nothing new, so these are left from before. */
async function linkHolds() {
  const rows = await clock.everyRow(() => supabaseAdmin.from('Payment').select('id, payee_id, amount_total, payment_status').not('metadata->>crew_day_link_id', 'is', null).is('metadata->>crew_day_booking_id', null).is('captured_at', null), 'exposure_link_holds');
  return rows.filter((p) => !GONE.includes(p.payment_status)).map((p) => ({ key: `late:${p.id}`, kind: 'link', business_user_id: p.payee_id, cents: p.amount_total, why: 'A hold of a street\'s payment link, and the bank hasn\'t said yet that it is gone' }));
}

/** Days asked for through a request, by their dispatch: booked, or settled within the same time. */
async function asked(config, now) {
  const since = new Date(now - config.count_days * 24 * 60 * 60 * 1000).toISOString();
  const rows = await clock.everyRow(() => supabaseAdmin.from('Dispatch').select('id, price_cents, status, accepted_fulfiller_id').eq('route_mode', 'crew_day').gt('price_cents', 0)
    .or(`status.in.(${ASKED_OPEN.join(',')}),and(status.in.(${ASKED_SETTLED.join(',')}),updated_at.gte.${since})`), 'exposure_dispatch');
  return rows.map((d) => ({ key: `dispatch:${d.id}`, kind: 'dispatch', business_user_id: d.accepted_fulfiller_id || null, cents: d.price_cents, why: ASKED_OPEN.includes(d.status) ? 'Asked for through a request' : 'Asked for through a request, settled' }));
}

async function reviews() {
  const { data, error } = await supabaseAdmin.from('CrewDayEvent').select('data, actor_user_id, created_at').eq('kind', REVIEWED).order('created_at', { ascending: false }).limit(200);
  if (error) throw store.unavailable('exposure_reviews', error);
  return (data || []).filter((e) => !commitment.missingIn(e.data).length).map((e) => ({ ...e.data, at: e.created_at, by: e.actor_user_id }));
}

/**
 * Everything as it is this moment. Throws when any of it can't be read.
 * The database checks every new commitment against a list of its own of the tables read here (businessMoney/crewDayCommitment.js, and its migrations). Whoever adds a read that changes a
 * sum tells whoever keeps that list first: what it doesn't name can change between the count and the claim without anybody noticing.
 */
async function standing(now = Date.now()) {
  const config = commitment.configured(process.env, now);
  // In this order: a home paid between the two reads is then in both, and never in neither.
  const [waiting, links, past] = await Promise.all([promised(), linkHolds(), lossStop.history()]);
  const [charges, others, seen, settled] = await Promise.all([taken(), asked(config, now), reviews(), checks.settledLosses()]);
  // A request's day counts once, by its charge where that counts.
  const counting = new Set(charges.filter((charge) => commitment.counts(charge, config, now)).map((charge) => charge.key));
  const counted = [...waiting, ...links, ...others.filter((one) => !counting.has(one.key)), ...charges.map((charge) => ({ charge, found: commitment.counts(charge, config, now) })).filter(({ found }) => found)
    .map(({ charge, found }) => ({ key: charge.key, kind: charge.kind, booking_id: charge.booking_id, day_id: charge.day_id, business_user_id: charge.business_user_id, cents: charge.cents, why: found.why, until: found.until, disputed: charge.disputed }))]
    .map((one) => ({ ...one, risk_cents: commitment.atRisk(one, config) }));
  const known = charges.map((charge) => ({ payment_id: charge.payment_id, kind: charge.kind, booking_id: charge.booking_id, day_id: charge.day_id, business_user_id: charge.business_user_id, dispute: charge.dispute,
    ...commitment.lossesOf({ ...charge, dispute: charge.dispute && (charge.dispute_state === 'won' ? 'won' : 'lost') }) }));
  const losses = commitment.withSettled(known, settled).filter((one) => one.lost_cents > 0);
  const total = (key) => losses.reduce((sum, one) => sum + one[key], 0);
  const lossCents = total('loss_cents');
  // Remembered at once, by whoever sees it first: a step that takes money, the clock or staff's page.
  const history = await lossStop.note(past, { loss_cents: lossCents, recovered_cents: total('recovered_cents'), limit_cents: config.max_loss_cents, losses });
  const found = { disputes: charges.filter((charge) => charge.dispute).map((charge) => charge.dispute), loss_cents: lossCents, reviews: seen, remembered: history[0] || null };
  const stopped = commitment.stops(found, config, now);
  const outstanding = counted.reduce((sum, one) => sum + one.risk_cents, 0);
  // The other two gates (./gates.js). While the founder hasn't opened anything nobody has to be woken, and nothing is asked.
  const alarm = config.on ? await require('./alarms').readiness() : { ok: false, why: null };
  const product = config.on ? await gates.product(now) : { missing: [], reasons: [], shown: {}, differences: [] };
  const closed = !config.on || config.missing.length > 0 || product.missing.length > 0;
  const room = commitment.ceiling(config);
  const full = !config.on || config.missing.length || outstanding < room ? null : `${outstanding > room ? 'More is at risk than there is room for' : 'At risk is all there is room for'}, ${rules.formatReceipt(room)}.`;
  const three = config.on ? gates.all({ config, stopped, alarm, product, full, untold: require('./lostHolds').reason(await require('./lostHolds').unsettled(now)) }) : [];
  return { config, counted, charges, losses, lost_cents: total('lost_cents'), recovered_cents: total('recovered_cents'), history, found, stopped, woken: alarm.ok, product, gates: three, reviews: seen, outstanding_cents: outstanding, loss_cents: lossCents, ceiling_cents: room,
    state: closed ? 'closed' : three.some((gate) => !gate.open) ? 'paused' : 'open',
    reasons: config.on ? three.flatMap((gate) => gate.reasons) : ['The founder hasn\'t opened paid routes.', ...config.missing.map((what) => `Missing: ${what}.`), ...stopped.map((one) => one.text)] };
}
/** Whether the money gate is closed for more than want of room. */
const moneyShut = (now) => now.config.missing.length > 0 || now.stopped.length > 0 || now.product.differences.length > 0;
/** The gate that turns somebody away now, the first of the three; `room`: there is none for this one. Null while the founder's switch is off. */
const gateOf = (now, room = true) => {
  if (!now.config.on) return null;
  return !room || moneyShut(now) ? 'money' : now.gates.find((gate) => gate.key !== 'money' && !gate.open)?.key || 'money';
};
/** The three gates for one day, for staff: who is on duty then belongs to the people's. Empty while the founder's switch is off. */
async function gatesFor(day) {
  const pilot = require('./pilot');
  const covered = pilot.dutyStands(day, day.service_date);
  const now = await standing();
  const limit = commitment.businessCeiling(now.config, day.business_user_id);
  // A day that still has to open is closed by what keeps any day from opening.
  const opens = ['draft', 'pending_review'].includes(day.status);
  const own = { money: limit.own && riskOf(ofBusiness(now, day.business_user_id)) >= limit.cents ? `At risk with this crew is all it may have, ${rules.formatReceipt(limit.cents)}.` : null, people: covered ? null : `Not both people have accepted for ${rules.formatDay(day.service_date)}.` };
  return now.gates.map((gate) => {
    const more = [opens ? gate.no_new_day : null, own[gate.key]].filter(Boolean);
    return more.length ? { ...gate, open: false, reasons: [...gate.reasons, ...more] } : gate;
  });
}

// ── Letting one more in ────────────────────────────────────────

const UNREAD = () => new CrewDayError(503, 'HOLD_UNSURE', 'We couldn\'t check this just now. Nothing was charged. Please try again in a few minutes.');
const refusal = (state, reader) => new CrewDayError(409, 'PAID_ROUTES_PAUSED', TEXT[reader][state === 'closed' ? 'closed' : 'paused']);
const riskOf = (list) => list.reduce((sum, one) => sum + one.risk_cents, 0);
const ofBusiness = (now, id) => now.counted.filter((one) => id && String(one.business_user_id) === String(id));
/** Whether there is room for one more, over all businesses and with this one. Without an amount: whether there is any left. */
function roomFor(now, key, cents, charges, business = null) {
  const more = cents + charges * now.config.extra_cents;
  const others = (list) => riskOf(list.filter((one) => one.key !== key));
  if (others(now.counted) + more > now.ceiling_cents) return false;
  if (!business) return true;
  const limit = commitment.businessCeiling(now.config, business);
  const there = others(ofBusiness(now, business));
  return !limit.own || (more ? there + more <= limit.cents : there < limit.cents);
}

/**
 * Refuses while nothing new is taken, or when `cents` would find no room. For a step that commits nothing yet: it claims nothing.
 * `about`: { day, booking } of whoever is turned away, for the record. `business`: whose own limit counts, the day's unless it is said.
 * Where a crew is known it also asks what a home that books is asked (../businessMoney/crewDayCommitment.js, mayCommit), so no day opens that no home could book.
 */
async function mustBeOpen(reader, { cents = 0, charges = cents ? 1 : 0, about = {}, business = about.day?.business_user_id } = {}) {
  const now = await standing();
  const room = roomFor(now, null, cents, charges, business);
  if (now.state === 'open' && room && (!business || await mayBook(business, cents, charges))) return;
  checks.refused({ ...about, gate: gateOf(now, room) });
  throw refusal(now.state, reader);
}
/** Only the sum and the number of charges count there: `cents` is divided among them. Without an amount: whether any room is left. */
async function mayBook(business, cents, charges) {
  const each = charges ? Math.floor(cents / charges) : 0;
  const list = each ? Array.from({ length: charges }, (_, i) => ({ cents: i ? each : cents - each * (charges - 1) })) : [];
  try {
    return await require('../businessMoney/crewDayCommitment').mayCommit({ businessUserId: business, charges: list });
  } catch (err) {
    if (err.code !== 'PAID_ROUTES_PAUSED') throw UNREAD();
    logger.info('crewDay.opening_refused', { reason: err.reason || null });
    return false;
  }
}

/**
 * What a day needs room for before it is promised to anybody: { cents, charges }, its least number of homes at its dearest price, tax or its estimate included. A day that
 * comes in any case needs `visits`: one, or both of Trial A (./trials.js, visitsToHold). An option that gets its own price after a look has none yet, and nobody knows who takes paid
 * add-ons: such a home asks for its own room when it reserves, so a day with either can still fill up before its minimum, as it can when something else is reserved first. Where no
 * option has a price that can be read there is no sum, and nothing that is unknown fits.
 */
function leastOf({ commitment: kind, min_homes: least, price_options: options }, visits = 1) {
  const homes = kind === 'conditional' ? Math.max(1, least || 1) : visits;
  const prices = (options || []).filter((one) => !one.needs_look).map((one) => one.price_cents);
  const known = prices.length > 0 && prices.every((cents) => Number.isSafeInteger(cents) && cents > 0);
  return { cents: known ? homes * Math.max(...prices) : Infinity, charges: homes };
}
/** Nothing that waiting changes: a price is missing, and that is what whoever asks reads. `sent`: in an offer that went out already, which nobody can change. */
const unpriced = (reader, sent = false) => (reader === 'crew' && sent ? new CrewDayError(409, 'NEEDS_PRICE', TEXT.crew.sent) : reader === 'crew' ? new CrewDayError(422, 'VALIDATION', TEXT.crew.unpriced, { field: 'price_options' }) : new CrewDayError(409, 'NEEDS_PRICE', TEXT.household.unpriced));
/** Before an offer is sent: one without any price could never be chosen, and can't be changed any more. */
function mustHavePrice(offer) {
  if (!Number.isFinite(leastOf(offer).cents)) throw unpriced('crew');
}
/**
 * Refuses a day, or an offer of one, whose least number of homes finds no room now. It keeps no room: each home asks for its own when it reserves. `homes`: { cents, charges } of a
 * group whose homes and prices are known already (./tripGroups.js): these count at their own prices, and what is missing to the least number at the dearest one.
 */
async function mustHoldLeast(reader, day, { homes = null, sent = false, ...how } = {}) {
  const alone = leastOf(day, day.commitment === 'conditional' ? 1 : await require('./trials').visitsToHold());
  const missing = homes ? Math.max(0, alone.charges - homes.charges) : 0;
  const least = homes ? { cents: homes.cents + (missing && missing * (alone.cents / alone.charges)), charges: homes.charges + missing } : alone;
  const known = Number.isFinite(least.cents);
  await mustBeOpen(reader, { ...(known ? least : {}), ...how });
  if (!known) throw unpriced(reader, sent);
}
/**
 * For staff, whether the next route finds room: { needs_cents, room_cents, fits, from }. `from`: the first day on which there is room if nothing else is taken, or null
 * where nobody knows: something that counts has no end yet. `most_cents`: the whole limit, where even that is too small for it, else null.
 */
function roomAhead(now, { cents, charges }, business = null) {
  const limit = business ? commitment.businessCeiling(now.config, business) : { own: false };
  const left = (list, most) => Math.max(0, most - riskOf(list));
  const fits = (counted) => roomFor({ ...now, counted }, null, cents, charges, business);
  const ends = [...new Set(now.counted.map((one) => one.until).filter(Boolean))].sort((a, b) => Date.parse(a) - Date.parse(b));
  const fitsNow = fits(now.counted);
  const most = Math.min(now.ceiling_cents, limit.own ? limit.cents : Infinity);
  return { needs_cents: cents + charges * now.config.extra_cents, most_cents: cents + charges * now.config.extra_cents > most ? most : null, fits: fitsNow, room_cents: Math.min(left(now.counted, now.ceiling_cents), limit.own ? left(ofBusiness(now, business), limit.cents) : Infinity),
    from: fitsNow ? null : ends.find((end) => fits(now.counted.filter((one) => !one.until || Date.parse(one.until) > Date.parse(end)))) || null };
}

/** What one commitment is called everywhere it counts, as `promised` does. */
const keyOf = (kind, id) => `${kind}:${id}`;
/**
 * Room for one commitment of `cents`, or a refusal. There is one check for all of them (../businessMoney/crewDayCommitment.js): it counts what `standing` counts, and the
 * database writes the claim under one lock, only where nothing that counts has changed since. Answers the claim's mark: what commits writes only where it still stands
 * (./claims.js), and only ./claims.js moves it or gives it back.
 *
 * `kind`: 'home', or 'extra' with the `extraId`. `visit`: its row exactly as it was read last. `same(now)`: whether a row that was read again is still what was agreed to.
 * A refusal leaves no claim. Where no answer came there may be one: it is settled here, and never asked for again by itself.
 */
async function take({ kind, visit, extraId = null, cents, reader = 'household', about = {}, same }) {
  const claims = require('./claims');
  const { checkCommitment } = require('../businessMoney/crewDayCommitment');
  const key = keyOf(kind, extraId || visit.id);
  let row = visit;
  let again = true;
  for (let left = TRIES; ; left -= 1) {
    /* eslint-disable no-await-in-loop -- one try after the other */
    const mark = crypto.randomUUID();
    try {
      return await checkCommitment({ key, target: row.id, attemptId: mark, charges: [{ key, cents }], expectedVersion: { updatedAt: row.updated_at, ...(extraId ? { extraId } : { quoteNo: row.quote_no }) } });
    } catch (err) {
      if (err.code === 'CHANGED') {
        const now = again ? await money().readBooking(row.id) : null;
        // Only other homes moved, again and again: nothing of this one changed, and nothing was written.
        if (!again && err.reason === 'busy') throw UNREAD();
        if (!now || !same(now) || claims.of(now, kind)) throw err;
        again = false;
        row = now;
        continue; // eslint-disable-line no-continue -- once, for exactly the same agreement
      }
      if (err.code === 'HOLD_UNSURE') {
        // It may have been written and only the answer is lost. Under its own mark it is given back where it stands; what can't be settled now is the clock's (./claims.js, run).
        await claims.settle(row.id, kind, { mine: mark }).catch((late) => logger.warn('crewDay.claim_later', { bookingId: row.id, error: late.message }));
        throw UNREAD();
      }
      if (err.code !== 'PAID_ROUTES_PAUSED') throw err;
      const now = await standing();
      const room = roomFor(now, key, cents, 1, about.day?.business_user_id);
      // Only for want of room is it worth another try: somebody else who is being asked this very moment may go and give theirs back. Whatever else closes it stays closed.
      const rival = now.counted.some((one) => one.claim && one.key !== key);
      // Used up to the last cent, the money's gate is closed by that alone, and the check says `standing`.
      const full = now.outstanding_cents >= now.ceiling_cents && !moneyShut(now) && now.gates.every((gate) => gate.open || gate.key === 'money');
      const wantsRoom = ['room', 'business'].includes(err.reason) || (err.reason === 'standing' && full);
      // There is room by now, only no try is left: others kept coming between. Nothing is paused, and nobody is told so.
      if (wantsRoom && room && left <= 1) throw UNREAD();
      if (!wantsRoom || !(room || rival) || left <= 1) {
        // For staff the gate says "money" for several causes. The log has the check's own word.
        logger.info('crewDay.commitment_refused', { kind, reason: err.reason || null, gate: gateOf(now, room) });
        checks.refused({ ...about, gate: gateOf(now, room) });
        throw refusal(now.state, reader);
      }
    }
    await new Promise((resolve) => { setTimeout(resolve, 100 + Math.floor(Math.random() * 500)); });
    /* eslint-enable no-await-in-loop */
  }
}
/** The two older ways take nothing new, whatever else is open. */
const olderWay = (reader = 'household') => (reader === 'household'
  ? new CrewDayError(409, 'PAID_ROUTES_PAUSED', 'This group day no longer takes new reservations. No card was used.')
  : refusal('paused', reader));

const STAYS = {
  crew: 'Visits can\'t move to another day while Pantopus reviews something. This one stays as it is. You can answer later, or say no.',
  household: 'Visits can\'t move to another day right now. Yours stays as it is, and nothing changed.',
  // Its visit is off already, for rain or because the crew couldn't come.
  picking: 'We can\'t confirm a new date right now, and no card was asked. Try again before your time to answer is over, or cancel free.',
};
/** While a dispute or a loss waits for its review, a visit isn't moved to a new date either: it stays as it is. */
async function mustNotBeStopped(who) {
  const now = await standing();
  if (now.config.on && now.stopped.length) throw new CrewDayError(409, 'PAID_ROUTES_PAUSED', STAYS[who]);
}

let kept = null;
/** Where it stood a few seconds ago at most, for a page. What can't be read counts as stopped. */
function lately() {
  if (!kept || Date.now() - kept.at > 10 * 1000) {
    const { on, missing } = commitment.configured();
    // Not opened at all: nothing to add up, and nothing it could stop.
    kept = { at: Date.now(), now: !on ? Promise.resolve({ state: 'closed', stopped: false }) : standing().then((now) => ({ state: now.state, stopped: now.config.on && now.stopped.length > 0 })).catch((err) => {
      logger.warn('crewDay.exposure_unread', { error: err.message });
      return { state: missing.length ? 'closed' : 'paused', stopped: true };
    }) };
  }
  return kept.now;
}
/** What a page says: { open, text }. What decides is asked afresh. */
async function view(reader) {
  const { state } = await lately();
  return { open: state === 'open', text: state === 'open' ? null : TEXT[reader][state] };
}
/** Whether visits may move now, for a page that would offer it. */
const mayMove = async () => !(await lately()).stopped;

// ── Staff ──────────────────────────────────────────────────────

/** What is at risk with each business, the most first: [{ business_user_id, name, outstanding_cents, share_pct, limit_cents, own_limit, room_cents, charges }]. */
async function byBusiness(now) {
  const ids = [...new Set([...now.counted.map((one) => one.business_user_id).filter(Boolean).map(String), ...now.config.business.own.keys()])];
  const facts = await store.crewFacts(ids);
  return ids.map((id) => {
    const mine = ofBusiness(now, id);
    const [at, limit] = [riskOf(mine), commitment.businessCeiling(now.config, id)];
    return { business_user_id: id, name: facts.get(id)?.name || null, outstanding_cents: at, share_pct: now.outstanding_cents ? Math.round((at / now.outstanding_cents) * 100) : 0, limit_cents: limit.cents, own_limit: limit.own, room_cents: Math.max(0, limit.cents - at), charges: mine.length };
  }).sort((a, b) => b.outstanding_cents - a.outstanding_cents);
}

/** GET /api/admin/street-days/exposure */
async function exposure() {
  const now = await standing();
  const { config } = now;
  const newest = now.reviews[0] || null;
  // Whether only the founder's date is missing. Never said of a loss, which no review clears: each stop says itself what it needs.
  const covers = now.stopped.length > 0 && now.stopped.every((stop) => stop.key === 'dispute' && stop.needs === 'founder');
  // What somebody has to see comes first, however small it is: a bank that hasn't answered, then disputes, then other claims.
  const first = (one) => (one.claim?.waits_for_bank ? 3 : one.disputed ? 2 : one.claim ? 1 : 0);
  const shown = now.counted.sort((a, b) => first(b) - first(a) || b.risk_cents - a.risk_cents).slice(0, SHOWN)
    .map(({ claim, business_user_id: _crew, ...one }) => ({ ...one, disputed: one.disputed === true, waits_for_bank: claim?.waits_for_bank === true, claimed_at: claim?.since || null }));
  return { state: now.state, reasons: now.reasons, gates: now.gates, opened_by_founder: config.on, product_shown: now.product.shown, set: config.set, named_set: config.named, funding: config.funding, room_cents: now.state === 'open' ? now.ceiling_cents - now.outstanding_cents : 0,
    outstanding_cents: now.outstanding_cents, loss_cents: now.loss_cents, extra_cents: config.extra_cents, counted: shown, counted_total: now.counted.length,
    losses: now.losses.filter((one) => one.loss_cents > 0).map(({ business_user_id: _crew, ...one }) => ({ ...one, cents: one.loss_cents })),
    // Six things that are never one: what was lost, what came back, what is left of the limit, what is at risk, what can be used, and each stop.
    loss: { lost_cents: now.lost_cents, recovered_cents: now.recovered_cents, loss_cents: now.loss_cents, limit_cents: config.max_loss_cents, left_cents: Math.max(0, config.max_loss_cents - now.loss_cents),
      history: now.history.map(({ id: _id, ...one }) => one) },
    usable_cents: now.ceiling_cents, businesses: await byBusiness(now),
    stops: now.stopped, review: newest, review_covers_stops: covers, review_waits_for_founder: covers, review_fields: commitment.REVIEW, next_review: newest?.next_review || null,
    limits: config.limits && { reserve_cents: config.limits.funded_cents, max_outstanding_cents: now.ceiling_cents, contingency_cents: config.limits.protected_cents, max_loss_cents: config.max_loss_cents } };
}

/** The clock's minute: the loss stop is written down also while nobody reserves, and while paid days are closed. */
async function run() {
  const before = (await lossStop.history())[0]?.state || null;
  return { loss_stop_changes: Number(((await standing()).history[0]?.state || null) !== before) };
}

/** POST /exposure/review { cause, remedy, decision, next_review }: whole or not at all. It opens nothing by itself, and no loss at all. */
async function review(userId, body = {}) {
  const said = Object.fromEntries(Object.keys(commitment.REVIEW).map((key) => [key, String(body[key] || '').trim().slice(0, 2000)]));
  const [missing] = commitment.missingIn(said);
  if (missing) throw new CrewDayError(422, 'VALIDATION', commitment.REVIEW[missing], { field: missing });
  if (said.next_review <= rules.todayIn(commitment.RULES.zone)) throw new CrewDayError(422, 'VALIDATION', 'Pick a day after today for the next review.', { field: 'next_review' });
  const now = await standing();
  const first = [...now.losses, ...now.counted].find((one) => one.day_id)?.day_id || (await supabaseAdmin.from('CrewDay').select('id').eq('kind', 'offer').order('created_at', { ascending: false }).limit(1).maybeSingle()).data?.id;
  if (!first) throw new CrewDayError(409, 'NOTHING_TO_REVIEW', 'There is no Crew Day to review yet.');
  // Exactly the disputes this reading found: one that arrives while the review is written needs its own.
  const all = [...new Set(now.found.disputes)];
  const { error } = await supabaseAdmin.from('CrewDayEvent').insert({ crew_day_id: first, actor_user_id: userId, actor_role: 'operator', kind: REVIEWED, visible_to: 'operator',
    data: { ...said, disputes: all, loss_cents: now.loss_cents, outstanding_cents: now.outstanding_cents, funding: now.config.funding } });
  if (error) throw store.unavailable(REVIEWED, error);
  return exposure();
}

module.exports = { TEXT, standing, take, mustBeOpen, mustHoldLeast, mustHavePrice, leastOf, roomAhead, olderWay, mustNotBeStopped, mayMove, view, exposure, review, run, gatesFor };
