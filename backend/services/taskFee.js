'use strict';

/**
 * What Pantopus keeps of a task ("gig"), in whole cents: the one place that decides it. Everything that shows or charges a task's fee asks here (the bid
 * preview, what fits a helper, accepting a bid, the older checkout, automatic bookings); a receipt reads its payment.
 *
 * The helper bears it, with the card's own cost in it; the poster pays the task's price either way. Ordinarily it is the helper's rate
 * (stripeService.getEffectiveFeeRate: 15%, or one agreed for them). While `task_repeat_rate` is on for the helper, a task for a poster they already did
 * one for, done and paid through Pantopus (repeat_task_posters), costs REPEAT_PCT, at least REPEAT_MIN_CENTS, and never more than the ordinary fee.
 * Only these two people's own tasks count, so a rate says nothing about anybody else.
 *
 * What was decided is kept with the agreement, and never worked out again: `fee_basis` ('own' for a repeat: they are the helper's own customer already;
 * 'pantopus' otherwise) and `metadata.task_fee_version` on the payment, and before there is one `fee_terms` on the acceptance. With the switch off
 * neither is written, and the fee is what it always was.
 */

const supabaseAdmin = require('../config/supabaseAdmin');
const logger = require('../utils/logger');
const flags = require('./featureFlagService');
// Read when asked: stripeService asks here too.
const stripe = () => require('../stripe/stripeService');

const FLAG = 'task_repeat_rate';
const VERSION = 1;
const REPEAT_PCT = 5;
const REPEAT_MIN_CENTS = 125;

function unread(what, error) {
  logger.warn('task_fee.unread', { what, error: error.message });
  return Object.assign(new Error('We couldn’t work out the fee. Please try again.'), { status: 503, statusCode: 503, code: 'FEE_UNAVAILABLE' });
}

/** Whether the lower rate is on for this helper. Throws while that can't be read: a fee is never guessed. */
async function onFor(helperId) {
  const flag = await flags.getFlag(FLAG, { orThrow: true }).catch((err) => { throw unread('switch', err); });
  return Boolean(flag) && flags.isFeatureEnabled(FLAG, helperId);
}

/**
 * The rates of one helper for several posters, asked once: answers posterId → rate, which is what `priceTask` takes: { ordinaryPct, repeat, version }.
 * Without a poster it is the ordinary one. `gigId`: the task it is for, which is never its own earlier one.
 */
async function ratesFor(helperId, posterIds, { gigId = null } = {}) {
  const [ordinaryPct, on] = await Promise.all([stripe().getEffectiveFeeRate(helperId), onFor(helperId)]);
  const version = on ? VERSION : null;
  const wanted = [...new Set(posterIds.filter((id) => id && id !== helperId))];
  let known = new Set();
  if (on && posterIds.includes(undefined)) throw unread('poster', new Error('not named'));
  if (on && helperId && wanted.length) {
    const { data, error } = await supabaseAdmin.rpc('repeat_task_posters', { p_helper_id: helperId, p_poster_ids: wanted, p_gig_id: gigId });
    if (error) throw unread('earlier tasks', error);
    known = new Set((data || []).map((row) => row.poster_id));
  }
  return (posterId) => ({ ordinaryPct, repeat: known.has(posterId), version });
}
const rateFor = async ({ posterId, helperId, gigId = null }) => (await ratesFor(helperId, [posterId], { gigId }))(posterId);

/** The fee of a task at this price under a rate: { platformFee, amountToPayee, estimatedStripeFee, basis, version }. Basis and version are null while the switch is off. Pure. */
function priceTask(amountCents, { ordinaryPct, repeat, version }) {
  const ordinary = stripe().calculateFees(amountCents, ordinaryPct);
  if (!version) return { ...ordinary, basis: null, version: null };
  const lower = Math.max(REPEAT_MIN_CENTS, stripe().calculateFees(amountCents, REPEAT_PCT).platformFee);
  if (!repeat || lower >= ordinary.platformFee) return { ...ordinary, basis: 'pantopus', version };
  return { ...ordinary, platformFee: lower, amountToPayee: amountCents - lower, basis: 'own', version };
}
/** The lowest percent this rate can come to: where a search for a price begins. */
const lowestPct = ({ ordinaryPct, repeat }) => (repeat ? Math.min(ordinaryPct, REPEAT_PCT) : ordinaryPct);

/** A fee as its payment has it. */
const feeOf = (payment) => ({ platformFee: payment.amount_platform_fee, amountToPayee: payment.amount_to_payee, basis: payment.fee_basis || null, version: payment.metadata?.task_fee_version || null });

/**
 * THE fee of one task: what this helper's work for this poster costs at this price. `earlier`: a payment of the same agreement that was let go; a new one
 * for it keeps that fee, whatever the switch or the two have done since.
 */
async function taskFee({ posterId, helperId, gigId = null, amountCents, earlier = null }) {
  const rate = await rateFor({ posterId, helperId, gigId });
  const fee = priceTask(amountCents, rate);
  const kept = earlier && earlier.payer_id === posterId && earlier.payee_id === helperId && earlier.amount_total === amountCents ? feeOf(earlier) : null;
  return kept && (kept.version || fee.version) ? { ...fee, ...kept } : fee;
}

/** What a payment keeps of its fee: { columns, metadata }, both empty while the switch is off. */
const keptOn = ({ basis, version }) => (version ? { columns: { fee_basis: basis }, metadata: { task_fee_version: version } } : { columns: {}, metadata: {} });

/**
 * The fee of a bid that is being accepted ("GigPaymentAcceptance": id, gig_id, payer_id, payee_id, amount), decided once and written there before the bank is
 * asked: every retry, a resumed checkout and what is found at the bank afterwards read the same.
 */
async function agreedFee(attempt) {
  const row = () => supabaseAdmin.from('GigPaymentAcceptance');
  const read = async () => {
    const { data, error } = await row().select('fee_terms').eq('id', attempt.id).maybeSingle();
    if (error) throw unread('agreement', error);
    return data?.fee_terms || null;
  };
  const kept = attempt.fee_terms === undefined ? await read() : attempt.fee_terms;
  if (kept) return kept;
  const fee = await taskFee({ posterId: attempt.payer_id, helperId: attempt.payee_id, gigId: attempt.gig_id, amountCents: attempt.amount });
  const { data, error } = await row().update({ fee_terms: fee }).eq('id', attempt.id).is('fee_terms', null).select('fee_terms').maybeSingle();
  if (error) throw unread('agreement', error);
  const saved = data?.fee_terms || await read();
  if (!saved) throw unread('agreement', new Error('not kept'));
  return saved;
}

module.exports = { FLAG, VERSION, REPEAT_PCT, REPEAT_MIN_CENTS, taskFee, rateFor, ratesFor, priceTask, lowestPct, feeOf, keptOn, agreedFee };
