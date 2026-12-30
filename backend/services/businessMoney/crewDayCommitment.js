'use strict';

// Server only. No payment, new hold or automatic retry here. The caller still
// needs a current quote, authority and consent, and must commit under the mark.
// Existing claims (including an uncertain provider result) stay with Crew Day.
const db = require('../../config/supabaseAdmin');
const { CrewDayError } = require('../crewDay/rules');
const commitment = require('../crewDay/commitment');

const changed = () => new CrewDayError(409, 'CHANGED', 'This visit changed. Refresh it before trying again.');
const closed = () => new CrewDayError(409, 'PAID_ROUTES_PAUSED', 'Paid visits are unavailable right now.');
const unsure = () => new CrewDayError(503, 'HOLD_UNSURE', 'We could not check this visit. Check its status before trying again.');
const whole = value => Number.isSafeInteger(value) && value >= 0;

async function rpc(name, args) {
  const { data, error } = await db.rpc(name, args);
  if (error || data == null) throw unsure();
  return data;
}

/**
 * One server-generated attempt per home or extra. target is the booking UUID.
 * Keep the exact updated_at from the last read, without truncating microseconds.
 * Only the transaction that writes a new claim gets a mark back. A lost reply
 * must go through claims.settle, never a second authorization.
 */
async function checkCommitment({ key, target, attemptId, expectedVersion, charges }) {
  const { updatedAt, quoteNo, extraId } = expectedVersion || {};
  const extra = extraId != null;
  if (!target || !attemptId || !updatedAt || !Array.isArray(charges) || charges.length !== 1
    || charges[0]?.key !== key || !whole(charges[0]?.cents) || !charges[0].cents
    || (extra ? quoteNo != null || key !== `extra:${extraId}` : !whole(quoteNo) || key !== `home:${target}`)) {
    throw changed();
  }
  // The existing pilot switch stays off. Never take a limit or a funding
  // assertion from a caller, or fall back to a per-process reservation.
  if (!commitment.configured().on) throw closed();
  try {
    const inputs = await rpc('crew_day_commitment_inputs');
    const now = Date.parse(inputs.at);
    if (!Number.isFinite(now) || !inputs.revision || inputs.unmatched !== 0) throw unsure();

    // Use the same payments, loss review, dispatches and open claims as the
    // operator view. The lock checks their revision after this multi-page read.
    const { standing } = require('../crewDay/paidRoutes');
    if (!standing) throw closed();
    const state = await standing(now);
    const { config, counted, outstanding_cents: outstanding, ceiling_cents: ceiling } = state;
    // The alarm check is part of the same snapshot. Older exports stay closed.
    if (state.state !== 'open' || state.woken !== true || !config.on || !config.funding.good || config.missing.length || state.stopped.length) throw closed();
    if (!whole(outstanding) || !whole(ceiling) || !whole(config.extra_cents)
      || ceiling !== commitment.ceiling(config) || !config.funding.good_until
      || counted.some(row => !whole(row.cents) || row.risk_cents !== commitment.atRisk(row, config))
      || counted.reduce((sum, row) => sum + row.risk_cents, 0) !== outstanding) throw unsure();
    if (counted.some(row => row.key === key)) throw changed();
    if (commitment.atRisk(charges[0], config) > ceiling - outstanding) throw closed();

    const result = await rpc('check_crew_day_commitment', {
      p_booking: target, p_updated_at: updatedAt, p_quote: quoteNo ?? null, p_extra: extraId ?? null,
      p_cents: charges[0].cents, p_mark: attemptId, p_inputs: inputs, p_valid_through: config.funding.good_until,
      p_outstanding: outstanding, p_overhead: config.extra_cents, p_ceiling: ceiling,
    });
    if (result === 'claimed') return attemptId;
    if (result === 'changed') throw changed();
    if (result === 'closed') throw closed();
    throw unsure();
  } catch (error) {
    if (error instanceof CrewDayError) throw error;
    throw unsure();
  }
}

module.exports = { checkCommitment };
