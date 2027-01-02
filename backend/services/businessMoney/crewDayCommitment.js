'use strict';

// Server only. No payment and no new hold here. Only a check that wrote nothing
// is repeated, never one whose answer was lost. The caller still
// needs a current quote, authority and consent, and must commit under the mark.
// Existing claims (including an uncertain provider result) stay with Crew Day.
const db = require('../../config/supabaseAdmin');
const { CrewDayError } = require('../crewDay/rules');
const commitment = require('../crewDay/commitment');
const { readByIds } = require('./shared');

// `reason` is for the server's own records. Routes send only code, words and `extra`.
const because = (error, reason) => Object.assign(error, { reason });
const changed = reason => because(new CrewDayError(409, 'CHANGED', 'This visit changed. Refresh it before trying again.'), reason);
const closed = reason => because(new CrewDayError(409, 'PAID_ROUTES_PAUSED', 'Paid visits are unavailable right now.'), reason);
const unsure = reason => because(new CrewDayError(503, 'HOLD_UNSURE', 'We could not check this visit. Check its status before trying again.'), reason);
const TRIES = 4;
// As crew_day_commitment_inputs() has it: nothing of these can be taken any more.
const GONE = ['canceled', 'authorization_failed', 'failed'];
const OTHERS = Symbol('only other visits moved');
const whole = value => Number.isSafeInteger(value) && value >= 0;

// Every charge counts across reviews. Only an actual recovery reduces its
// loss. Older readers without the gross amount, recoveries and stop history
// cannot support a new commitment.
function checkLosses(state) {
  const { config, losses, history } = state;
  if (!Array.isArray(losses) || !Array.isArray(history) || !whole(config.max_loss_cents)
    || !whole(state.lost_cents) || !whole(state.recovered_cents) || !whole(state.loss_cents)) throw unsure('unread');
  let lost = 0;
  let recovered = 0;
  for (const row of losses) {
    if (!whole(row.lost_cents) || !whole(row.recovered_cents) || !whole(row.loss_cents)
      || row.lost_cents - row.recovered_cents !== row.loss_cents) throw unsure('unread');
    lost += row.lost_cents;
    recovered += row.recovered_cents;
  }
  if (lost !== state.lost_cents || recovered !== state.recovered_cents || lost - recovered !== state.loss_cents) throw unsure('unread');
  if (state.loss_cents >= Math.min(config.max_loss_cents, commitment.RULES.max_loss_cents)
    || (history.length && history[0]?.state !== 'under')) throw closed('loss');
}

// Read the crew from the booking, never from the request. The database
// revision covers both the booking and its day, including a change of crew.
// Keep unassigned exposure against either limit until its owner is known.
function effectiveCeiling(owner, state) {
  const { config, counted, outstanding_cents: outstanding, ceiling_cents: pilot } = state;
  if (!config.business || typeof commitment.businessCeiling !== 'function') throw closed('business');
  const { cents } = commitment.businessCeiling(config, owner);
  if (!whole(cents) || cents > pilot) throw unsure('unread');
  const used = counted.reduce((risk, row) => (
    !row.business_user_id || row.business_user_id === owner ? risk + row.risk_cents : risk
  ), 0);
  if (used >= cents) throw closed('business');
  // The lock subtracts global outstanding. Pass it only the smaller of the
  // two remaining allowances, expressed against that same global total.
  return outstanding + Math.min(pilot - outstanding, cents - used);
}

async function rpc(name, args) {
  const { data, error } = await db.rpc(name, args);
  if (error || data == null) throw unsure('unread');
  return data;
}

// Somebody else's tap moves the revision of every visit. This is what has to
// stay as it was for one more try: the visit, its day and whose day it is.
async function visitOf(target) {
  const { data, error } = await db.from('CrewDayBooking').select('updated_at, day:crew_day_id(updated_at, business_user_id)')
    .eq('id', target).maybeSingle();
  if (error || !data?.day?.business_user_id) throw unsure('unread');
  return { updatedAt: data.updated_at, dayAt: data.day.updated_at, owner: data.day.business_user_id };
}

// A hold that no visit points at any more, and that its bank hasn't answered
// for, has to be in the count with all it may take. It has a line of its own
// (late), or it is the one that a line of its visit stands for. Which one that
// is, its bill says, never a sum: two holds can't share a line, and the line
// of a smaller extra doesn't cover a larger hold. Anything else makes the count
// too small, and is refused. A request's day has one line for all its charges,
// and that line is the taken one's as soon as one was taken: a hold beside it
// is in no count.
async function checkUnmatched(inputs, { counted, charges }) {
  if (inputs.unmatched === 0) return;
  const holds = inputs.unmatched_holds;
  if (!Array.isArray(holds) || holds.length !== inputs.unmatched || holds.some(hold => !whole(hold.cents))) throw closed('unmatched');
  const cents = rows => rows.reduce((sum, row) => sum + row.cents, 0);
  const late = new Map(counted.filter(row => row.key.startsWith('late:')).map(row => [row.key.slice(5), row.cents]));
  const inVisit = holds.filter((hold) => {
    if (late.has(hold.payment)) {
      if (late.get(hold.payment) < hold.cents) throw closed('unmatched');
      return false;
    }
    const day = hold.dispatch && `dispatch:${hold.dispatch}`;
    return !(day && !charges.some(row => row.key === day)
      && cents(counted.filter(row => row.key === day)) >= cents(holds.filter(one => one.dispatch === hold.dispatch)));
  });
  if (!inVisit.length) return;
  if (inVisit.some(hold => !hold.booking)) throw closed('unmatched');
  const ids = [...new Set(inVisit.map(hold => hold.booking))];
  // Every hold of these visits that may still take something, also those that the visit points at: they have their lines too.
  const [visits, payments] = await Promise.all([
    readByIds(ids, some => db.from('CrewDayBooking').select('id, quote_accepted_at, hold_attempts, charge_attempts, invoice_id, proposal, extra').in('id', some)),
    readByIds(ids, some => db.from('Payment').select('id, amount_total, payment_status, metadata').in('metadata->>crew_day_booking_id', some).is('captured_at', null)),
  ]);
  const live = payments.filter(one => !GONE.includes(one.payment_status));
  if (inVisit.some(hold => !live.some(one => one.id === hold.payment && one.amount_total === hold.cents))) throw closed('unmatched');
  const bills = await readByIds(live.filter(one => !one.metadata.invoice_id).map(one => one.id), some => db.from('BusinessInvoice').select('id, payment_id').in('payment_id', some));
  const lines = new Map(counted.filter(row => ids.includes(row.booking_id) && !/^(late|payment):/.test(row.key)).map(row => [row.key, row.cents]));
  for (const one of live.filter(payment => !late.has(payment.id))) {
    const visit = visits.find(row => row.id === one.metadata.crew_day_booking_id);
    const line = visit && lineOf(visit, one.metadata.invoice_id || bills.find(bill => bill.payment_id === one.id)?.id);
    if (!line || !lines.has(line) || lines.get(line) < one.amount_total) throw closed('unmatched');
    lines.delete(line);
  }
}

// The line that `bill` stands under, as paidRoutes.standing writes it: extra work that was approved or is being approved, or the visit itself where
// something says that the bill is its own. Null for any other: that hold is in no line.
function lineOf(visit, bill) {
  if (!bill) return null;
  const { billOf } = require('../crewDay/money');
  const held = visit.extra?.holds?.find(hold => hold.invoice_id === bill);
  if (held) return `extra:${held.id}`;
  const claim = visit.extra?.claim;
  if (claim && [claim.mark, ...(claim.marks || [])].some(mark => billOf(visit, 'extra', mark) === bill)) return `extra:${visit.extra.id}`;
  const own = [visit.invoice_id, visit.proposal?.letting_go?.invoice_id, billOf(visit, 'hold'), billOf(visit, 'charge')];
  return own.includes(bill) ? `home:${visit.id}` : null;
}

// The moment that everything is judged at, and what the lock compares later.
async function readInputs() {
  const inputs = await rpc('crew_day_commitment_inputs');
  const now = Date.parse(inputs.at);
  if (!Number.isFinite(now) || !inputs.revision || !whole(inputs.unmatched)) throw unsure('unread');
  return { inputs, now };
}

/**
 * All that is asked before the lock: whether these charges of this crew, each with its extra, still fit together. One with the `key` of a charge of this crew
 * that counts already takes its place: only what it is more than that one is asked for. Without a charge: whether any room is left. Writes nothing. `key`: the home or extra that wants in, which mustn't count already. Answers what the lock needs.
 */
async function mustFit({ inputs, now, owner, charges, key = null }) {
  // Use the same payments, loss review, dispatches and open claims as the
  // operator view. The lock checks their revision after this multi-page read.
  const { standing } = require('../crewDay/paidRoutes');
  if (!standing) throw closed('standing');
  const state = await standing(now);
  const { config, counted, outstanding_cents: outstanding, ceiling_cents: ceiling } = state;
  // The alarm check is part of the same snapshot. Older exports stay closed.
  if (state.state !== 'open' || state.woken !== true || !config.on || !config.funding.good || config.missing.length || state.stopped.length) throw closed('standing');
  checkLosses(state);
  if (!whole(outstanding) || !whole(ceiling) || !whole(config.extra_cents)
    || ceiling !== commitment.ceiling(config) || !config.funding.good_until
    || counted.some(row => !whole(row.risk_cents) || !whole(row.cents) || row.risk_cents !== commitment.atRisk(row, config))
    || counted.reduce((sum, row) => sum + row.risk_cents, 0) !== outstanding) throw unsure('unread');
  if (key && counted.some(row => row.key === key)) throw changed('changed');
  await checkUnmatched(inputs, state);
  const limit = effectiveCeiling(owner, state);
  const added = charges.reduce((sum, charge) => {
    const there = charge.key ? counted.filter(row => row.key === charge.key && row.business_user_id === owner) : [];
    return sum + (there.length === 1 ? Math.max(0, charge.cents - there[0].cents) : commitment.atRisk(charge, config));
  }, 0);
  if (!whole(added) || (charges.length ? added > 0 && added > limit - outstanding : limit <= outstanding)) throw closed('room');
  return { config, outstanding, limit };
}

/** One check. Answers the mark, or OTHERS where the database wrote nothing because another visit moved meanwhile. */
async function once({ key, target, attemptId, updatedAt, quoteNo, extraId, charge, first }) {
  const { inputs, now } = await readInputs();

  // After the revision, so that a day that changes hands meanwhile is noticed
  // by it. No later try may see another visit, day or crew than the first.
  const visit = await visitOf(target);
  if (visit.updatedAt !== updatedAt) throw changed('changed');
  const same = one => one.updatedAt === visit.updatedAt && one.dayAt === visit.dayAt && one.owner === visit.owner;
  if (first.visit && !same(first.visit)) throw changed('changed');
  first.visit = visit;

  const { config, outstanding, limit } = await mustFit({ inputs, now, owner: visit.owner, charges: [charge], key });

  const result = await rpc('check_crew_day_commitment', {
    p_booking: target, p_updated_at: updatedAt, p_quote: quoteNo ?? null, p_extra: extraId ?? null,
    p_cents: charge.cents, p_mark: attemptId, p_inputs: inputs, p_valid_through: config.funding.good_until,
    p_outstanding: outstanding, p_overhead: config.extra_cents, p_ceiling: limit,
  });
  if (result === 'claimed') return attemptId;
  if (result === 'closed') throw closed('room');
  if (result !== 'changed') throw unsure('unread');
  // The database says one word for both. It wrote nothing either way.
  if (!same(await visitOf(target))) throw changed('changed');
  if ((await rpc('crew_day_commitment_inputs')).revision === inputs.revision) throw changed('changed');
  return OTHERS;
}

/**
 * One server-generated attempt per home or extra. target is the booking UUID.
 * Keep the exact updated_at from the last read, without truncating microseconds.
 * Only the transaction that writes a new claim gets a mark back. A lost reply
 * must go through claims.settle, never a second authorization.
 * Throws CHANGED and PAID_ROUTES_PAUSED where nothing was written, and
 * HOLD_UNSURE where that isn't known.
 */
async function checkCommitment({ key, target, attemptId, expectedVersion, charges }) {
  const { updatedAt, quoteNo, extraId } = expectedVersion || {};
  const extra = extraId != null;
  if (!target || !attemptId || !updatedAt || !Array.isArray(charges) || charges.length !== 1
    || charges[0]?.key !== key || !whole(charges[0]?.cents) || !charges[0].cents
    || (extra ? quoteNo != null || key !== `extra:${extraId}` : !whole(quoteNo) || key !== `home:${target}`)) {
    throw changed('changed');
  }
  // The existing pilot switch stays off. Never take a limit or a funding
  // assertion from a caller, or fall back to a per-process reservation.
  if (!commitment.configured().on) throw closed('switch');
  try {
    const first = {};
    for (let left = TRIES; left; left -= 1) {
      const mark = await once({ key, target, attemptId, updatedAt, quoteNo, extraId, charge: charges[0], first });
      if (mark !== OTHERS) return mark;
      if (left > 1) await new Promise(resolve => { setTimeout(resolve, 50 + Math.floor(Math.random() * 250)); });
    }
    throw changed('busy');
  } catch (error) {
    if (error instanceof CrewDayError && ['CHANGED', 'PAID_ROUTES_PAUSED', 'HOLD_UNSURE'].includes(error.code)) throw error;
    throw unsure('unread');
  }
}

/**
 * Before a day opens: whether these charges, { cents } each, would find room with this crew now. The same questions as for a home that books, without
 * a visit, a mark or a claim. It keeps no room and promises none: each home still goes through checkCommitment. Without charges: whether any is left.
 *
 * For a visit that counts already and whose sales tax changed, at the same price before tax: { key: 'home:<id>', cents: its new total }. Ask only when that
 * total is higher, right before it is written: one that is the same or lower puts nothing more at risk. Dearer work or an extra asks for its own room
 * through checkCommitment, with a claim. Nothing is kept here, so if another home books in the same moment the limit can be over by this one rise.
 * That is accepted: the next booking counts anew.
 *
 * Answers true, or throws PAID_ROUTES_PAUSED with the same `reason`, or HOLD_UNSURE where something can't be read.
 */
async function mayCommit({ businessUserId, charges = [] }) {
  if (!businessUserId || !Array.isArray(charges) || charges.some(one => !whole(one?.cents) || !one.cents)
    || new Set(charges.map(one => one.key).filter(Boolean)).size !== charges.filter(one => one.key).length) throw unsure('unread');
  if (!commitment.configured().on) throw closed('switch');
  try {
    await mustFit({ ...await readInputs(), owner: businessUserId, charges });
    return true;
  } catch (error) {
    if (error instanceof CrewDayError && ['PAID_ROUTES_PAUSED', 'HOLD_UNSURE'].includes(error.code)) throw error;
    throw unsure('unread');
  }
}

module.exports = { checkCommitment, mayCommit };
