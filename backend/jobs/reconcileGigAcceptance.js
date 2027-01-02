const db = require('../config/supabaseAdmin');
const logger = require('../utils/logger');
const stripeService = require('../stripe/stripeService');
const { assertPaymentTerms } = require('../stripe/gigPaymentProof');

// Stripe has an intent in its list within seconds. After this nobody can expect it to turn up by itself.
const SILENT_MS = 30 * 60_000;
// What staff read of it, only what is true. Nothing of `reconciliation_required`: the database or Stripe didn't answer, and the next round asks again.
const SAID = {
  provider_outcome_unresolved: ['A task’s payment can’t be found', 'for half an hour Stripe hasn’t shown us the payment that was begun for it', 'Look for the attempt at Stripe.'],
  several_found: ['A task has more than one payment', 'more than one payment was made for the same attempt, and we can’t tell which one counts', 'Look at them at Stripe.'],
  found_unusable: ['A task’s payment doesn’t fit', 'there is a payment for it that we can’t take in as it is', 'Compare it with the task at Stripe.'],
};
// Behind the reason, once staff heard: a notice's own key goes when they delete the notice.
const TOLD = ':staff_told';
/** Until it is settled, neither its poster nor its helper can end it, and the task can't be stopped: staff hear of it once. Answers whether anybody did. */
async function tellStaff(attempt, [title, what, next]) {
  const staff = await require('../services/crewDay/caseFile').staff();
  for (const { id } of staff) {
    await require('../services/notificationService').createNotification({ userId: id, type: 'gig_ending', icon: '⚠️', link: `/gigs/${attempt.gig_id}`,
      title, body: `Task ${attempt.gig_id}: ${what} (attempt ${attempt.id}). Until it’s settled, the task, the offer and the helper’s hours stay taken. ${next}`,
      metadata: { gig_id: attempt.gig_id }, idempotencyKey: `checkout-not-found:${attempt.id}:${id}`, orThrow: true });
  }
  return staff.length > 0;
}

// Discover existing provider objects only. Neither list absence nor this job
// can create/cancel/confirm an authorization or assign a worker.
async function reconcileGigAcceptance() {
  const now = new Date();
  const { data: attempts, error } = await db.from('GigPaymentAcceptance').select('*')
    .eq('state', 'initializing').is('payment_id', null).lte('recovery_after', now.toISOString())
    .lt('created_at', new Date(now.getTime() - 30_000).toISOString()).order('recovery_after').limit(10);
  if (error || !Array.isArray(attempts)) throw new Error('Payment recovery queue unavailable');
  let recovered = 0;
  for (const attempt of attempts) {
    const told = String(attempt.recovery_error).endsWith(TOLD);
    const { data: claimed, error: claimError } = await db.from('GigPaymentAcceptance')
      .update({ recovery_after: new Date(now.getTime() + 15 * 60_000).toISOString(), recovery_error: told ? attempt.recovery_error : null })
      .eq('id', attempt.id).eq('state', 'initializing').is('payment_id', null)
      .eq('recovery_after', attempt.recovery_after).select('id').maybeSingle();
    if (claimError) throw new Error('Payment recovery claim unavailable');
    if (!claimed) continue;
    let reason = null;
    try {
      const { data: saved, error: savedError } = await db.from('Payment').select('*')
        .eq('gig_id', attempt.gig_id).eq('payer_id', attempt.payer_id)
        .contains('metadata', { acceptance_attempt_id: attempt.id }).maybeSingle();
      if (savedError) throw Object.assign(new Error('Payment recovery read unavailable'), { several: savedError.code === 'PGRST116' });
      const payment = saved || await stripeService.recoverGigPayment(attempt);
      if (!payment) reason = 'provider_outcome_unresolved';
      else {
        assertPaymentTerms(payment, { gigId: attempt.gig_id, payerId: attempt.payer_id, payeeId: attempt.payee_id, amount: attempt.amount });
        const { data, error: bindError } = await db.rpc('bind_paid_gig_acceptance', { p_attempt_id: attempt.id, p_payment_id: payment.id });
        if (bindError || !data?.attempt || data.error) throw Object.assign(new Error('Payment recovery bind unavailable'), data?.error === 'TERMS_CHANGED' ? { statusCode: 409 } : {});
        recovered += 1;
      }
    } catch (err) {
      reason = err.several ? 'several_found' : err.statusCode === 409 && !err.unsure ? 'found_unusable' : 'reconciliation_required';
    }
    if (reason) {
      // Answers whether it is still open: its poster may have ended it meanwhile, and then nothing is left for staff to settle.
      const note = async (words) => {
        const { data: written, error: saveError } = await db.from('GigPaymentAcceptance').update({ recovery_error: words })
          .eq('id', attempt.id).eq('state', 'initializing').is('payment_id', null).select('id');
        if (saveError) throw new Error('Payment recovery outcome unavailable');
        return written.length > 0;
      };
      const open = await note(told ? `${reason}${TOLD}` : reason);
      if (open && !told && SAID[reason] && now.getTime() - Date.parse(attempt.created_at) > SILENT_MS) {
        const heard = await tellStaff(attempt, SAID[reason]).catch((err) => { logger.error('Staff were not told of a payment that isn’t settled', { attemptId: attempt.id, error: err.message }); return false; });
        if (heard) await note(`${reason}${TOLD}`);
      }
    }
  }
  return { recovered };
}
module.exports = reconcileGigAcceptance;
