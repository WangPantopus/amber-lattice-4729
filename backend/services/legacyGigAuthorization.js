// Recovery for assigned payments created before bid-acceptance receipts existed, and for a task whose hold has ended
// (services/gigHold.js says when): its poster holds the same amount again. One that still stands: services/gigHoldRenewal.js.
// Provider reads may reconcile an outcome; only a durable lease permits mutation.
const db = require('../config/supabaseAdmin');
const { getStripeClient } = require('../stripe/getStripeClient');
const { conflict, providerId, assertIntentBinding } = require('../stripe/gigPaymentProof');
const logger = require('../utils/logger');
const { readGigAuthorizationDeadline, requireLiveAuthorization } = require('../stripe/gigAuthorizationDeadline');
const { canRenew, dollars, AGAIN_AHEAD_MS, DAY_MS } = require('./gigHold');
const { loadTaskPersonName } = require('../utils/listingCreatorIdentity');
const stripe = getStripeClient();
const RETRY_WINDOW_MS = 10 * 60 * 1000;
// Nobody asks later than ten minutes after the first time, and always with the same key. Stripe keeps a key for a day at least, so all of it is one payment.
// One ask is over within a minute (three tries of fifteen seconds, getStripeClient), so after that nothing is on its way any more. The database waits a quarter
// of an hour (fail_legacy_gig_authorization); a minute more here, for its clock.
const SILENCE_MS = 16 * 60 * 1000;
// An attempt that ended without a payment at Stripe: the request was refused, or never arrived.
const REFUSED = 'refused';
// How long a poster who may be at the page is left alone before the helper hears that nothing is held (the same as jobs/authorizeUpcomingGigs.js, part 2).
const AT_THE_PAGE_MS = 15 * 60 * 1000;
// The job looks each hour. Not further back than it needs: a notice that somebody deleted would come again.
const UNTOLD_MS = 3 * 60 * 60 * 1000;
const SDK_STATES = new Set(['requires_payment_method', 'requires_confirmation', 'requires_action']);

async function rpc(name, args) {
  const { data, error } = await db.rpc(name, args);
  if (error || !data) throw Object.assign(new Error('Authorization progress could not be saved. Check status before retrying.'),
    { statusCode: 503, code: 'authorization_unknown' });
  if (data.error === 'FORBIDDEN') throw Object.assign(new Error('Your permission to manage this gig changed.'), { statusCode: 403 });
  if (data.error === 'BID_RECOVERY') throw Object.assign(conflict('Recover this bid through its existing checkout.'), { code: 'use_bid_payment_recovery' });
  if (data.error) throw Object.assign(conflict('Authorization changed. Check its current status before retrying.'),
    { code: `legacy_authorization_${data.error.toLowerCase()}` });
  return data;
}
async function proof(payment, attempt, intent) {
  assertIntentBinding({ ...payment, stripe_payment_intent_id: attempt.intent_id || intent?.id }, intent);
  if (!intent?.id || (!attempt.adopted && !attempt.discovered_legacy && intent.metadata?.legacy_authorization_id !== attempt.id)
      || ![...SDK_STATES, 'requires_capture', 'processing', 'canceled'].includes(intent.status)) {
    throw conflict('The provider authorization needs reconciliation.');
  }
  const deadline = intent.status === 'requires_capture'
    ? requireLiveAuthorization(await readGigAuthorizationDeadline(stripe, { ...payment, stripe_payment_intent_id: intent.id }, intent)) : null;
  return {
    id: intent.id, customer: providerId(intent.customer), capture_method: intent.capture_method,
    currency: intent.currency, amount: intent.amount, payer_id: intent.metadata.payer_id,
    payee_id: intent.metadata.payee_id, gig_id: intent.metadata.gig_id,
    attempt_id: intent.metadata.legacy_authorization_id || null, status: intent.status,
    capture_before: deadline?.captureBefore || null, charge_id: deadline?.chargeId || null,
    amount_capturable: intent.amount_capturable, discovered_legacy: attempt.discovered_legacy === true,
  };
}
/** Stripe read the request and made nothing. Never a lost answer, a busy Stripe, a key that is in use, or keys of ours that it doesn't know. */
function isRefusal(error) {
  return ['StripeCardError', 'StripeInvalidRequestError'].includes(error?.type) && [400, 402, 404].includes(error.statusCode)
    && error.rawType !== 'idempotency_error' && !['idempotency_key_in_use', 'lock_timeout', 'rate_limit'].includes(error.code);
}
const isCustomerGone = error => isRefusal(error) && error.code === 'resource_missing' && error.param === 'customer';
/** The payments since then. Of a customer that Stripe doesn't know any more: everybody's, because one may have been made before. */
async function listFrom(payment, query) {
  try {
    return await stripe.paymentIntents.list({ customer: payment.stripe_customer_id, ...query });
  } catch (error) {
    if (!isCustomerGone(error)) throw error;
    return stripe.paymentIntents.list(query);
  }
}
async function discover(payment, attempt) {
  if (attempt.intent_id) return stripe.paymentIntents.retrieve(attempt.intent_id);
  const historical = !attempt.requested_at && !payment.stripe_payment_intent_id;
  if (!attempt.requested_at && !historical) return null;
  const created = Date.parse(historical ? payment.created_at : attempt.created_at);
  if (!Number.isFinite(created)) throw conflict('The authorization operation time needs review.');
  const matches = [];
  let after;
  for (let page = 0; page < 10; page += 1) {
    const batch = await listFrom(payment, { limit: 100,
      created: { gte: Math.max(0, Math.floor(created / 1000) - 300) }, ...(after ? { starting_after: after } : {}) });
    if (!Array.isArray(batch?.data)) throw conflict('Provider discovery is incomplete.');
    matches.push(...batch.data.filter(item => item.metadata?.legacy_authorization_id === attempt.id
      || (historical && !item.metadata?.legacy_authorization_id && !item.metadata?.acceptance_attempt_id
        && item.metadata?.gig_id === payment.gig_id && item.metadata?.payer_id === payment.payer_id
        && item.metadata?.payee_id === payment.payee_id)));
    if (matches.length > 1) throw conflict('Multiple matching authorizations require review.');
    if (!batch.has_more) {
      if (!matches.length) return null;
      const found = await stripe.paymentIntents.retrieve(matches[0].id);
      if (historical && !found.metadata?.legacy_authorization_id && !found.metadata?.acceptance_attempt_id) attempt.discovered_legacy = true;
      return found;
    }
    after = batch.data.at(-1)?.id;
    if (!after) break;
  }
  throw conflict('Provider discovery is incomplete.');
}
const isEnded = attempt => attempt.provider_status === REFUSED;
/** Nothing was asked of Stripe since a hold was refused. */
const notAskedAgain = data => data.refused_before === true && !data.attempt.requested_at && !data.attempt.intent_id;
/** A payment that turns up for an attempt that has ended: it is let go, whoever finds it first. */
async function letGoLate(intent, attempt) {
  if (intent.status === 'canceled') return;
  await stripe.paymentIntents.cancel(intent.id, {}, { idempotencyKey: `legacy-gig-late:${attempt.id}` });
  const after = await stripe.paymentIntents.retrieve(intent.id);
  if (after.status !== 'canceled') throw Object.assign(new Error('A hold that was to be let go still stands.'), { statusCode: 503, code: 'authorization_unknown' });
  logger.warn('A hold that came after its attempt had ended was let go', { attemptId: attempt.id, paymentIntentId: intent.id });
}
function withinWindow(attempt) {
  if (!attempt.requested_at) return true;
  const created = Date.parse(attempt.requested_at);
  return Number.isFinite(created) && Date.now() - created <= RETRY_WINDOW_MS;
}
function response(data, intent) {
  const { payment, attempt } = data;
  const cancelPending = attempt.cancel_requested === true;
  // A first hold opens the day before the work; one made again six days before, so that it lasts until then.
  // Work that has started doesn't wait for its date.
  const scheduled = ['in_progress', 'completed'].includes(data.gig?.status) ? NaN : Date.parse(data.gig?.scheduled_start);
  const opens = scheduled - (payment.stripe_payment_intent_id ? AGAIN_AHEAD_MS : DAY_MS);
  const gone = !intent || intent.status === 'canceled';
  const availableAt = gone && !cancelPending && Number.isFinite(opens) && opens > Date.now() ? new Date(opens).toISOString() : null;
  const ready = !cancelPending && intent?.status === 'requires_capture' && payment.payment_status === 'authorized';
  const secret = !cancelPending && !ready && SDK_STATES.has(intent?.status) && intent.confirmation_method === 'automatic'
    && typeof intent.client_secret === 'string' && intent.client_secret.length > 0 ? intent.client_secret : null;
  const ended = !intent && isEnded(attempt);
  const oldUnknown = !intent && !notAskedAgain(data) && !attempt.requested_at && !payment.stripe_payment_intent_id
    && (payment.payment_status !== 'ready_to_authorize' || payment.payment_attempted_at != null);
  const canRetry = !cancelPending && !availableAt && !oldUnknown && Boolean(secret || ended || intent?.status === 'canceled' || (!intent && withinWindow(attempt)));
  return {
    gigId: payment.gig_id, paymentId: payment.id, payerId: payment.payer_id, payeeId: payment.payee_id, authorizationAttemptId: attempt.id,
    paymentIntentId: availableAt ? null : intent?.id || attempt.intent_id || null, amountCents: payment.amount_total, currency: 'usd',
    paymentStatus: payment.payment_status, providerStatus: intent?.status || null,
    authorizationReady: ready, alreadyAuthorized: ready,
    cancellationPending: cancelPending, authorizationAvailableAt: availableAt,
    recoveryState: cancelPending || availableAt ? 'pending' : ready ? 'ready' : secret ? 'action_required' : ended ? 'failed'
      : intent?.status === 'processing' || (!intent && canRetry) ? 'pending' : 'needs_review',
    canRetry, canRenew: ready && canRenew(data.gig, payment), ...(secret ? { clientSecret: secret } : {}),
  };
}

const notHeldKey = payment => `gig-hold-refused:${payment.id}:helper`;
/** The helper hears that the money is held after all: after an earlier hold, or after they were told that it isn't held. The first hold of a task has its own notices. */
async function tellHeldAgain(data) {
  const { payment, attempt, gig } = data;
  const count = { count: 'exact', head: true };
  const [earlier, told] = await Promise.all([
    db.from('GigLegacyAuthorization').select('id', count).eq('payment_id', payment.id).eq('superseded', true),
    db.from('Notification').select('id', count).eq('user_id', payment.payee_id).eq('idempotency_key', notHeldKey(payment))]);
  if (earlier.error || told.error) throw new Error(`What the helper knows could not be read: ${(earlier.error || told.error).message}`);
  if (!earlier.count && !told.count) return;
  const poster = await loadTaskPersonName(payment.payer_id, 'The poster', payment.payee_id);
  const next = gig.status === 'completed' ? 'They can confirm your work now.' : gig.status === 'assigned' ? 'You can start as planned.' : 'You can carry on.';
  await require('./notificationService').createNotification({ userId: payment.payee_id, type: 'gig_reminder',
    title: `The money for “${gig.title || 'your task'}” is held now`, body: `${poster}’s card holds it. ${next}`,
    icon: '💳', link: `/gigs/${gig.id}`, metadata: { gig_id: gig.id, reminder: 'held_again' }, idempotencyKey: `gig-held-again:${payment.id}:${attempt.intent_id}` });
}

/** The helper hears once that nothing is held, whatever the reason was. */
async function tellHelperNotHeld({ payment, gig }) {
  const poster = await loadTaskPersonName(payment.payer_id, 'the poster', payment.payee_id);
  await require('./notificationService').createNotification({ userId: payment.payee_id, type: 'gig_reminder',
    title: `The money for “${gig.title || 'your task'}” isn’t held yet`,
    body: `We’ve asked ${poster} to hold it, and we tell you when it’s held. Please don’t set off or start before that.`,
    icon: '💳', link: `/gigs/${gig.id}`, metadata: { gig_id: gig.id, reminder: 'not_held' }, idempotencyKey: notHeldKey(payment) });
}
/** A card was declined, or its bank wants to hear from the poster: what the poster reads, once for each attempt, whoever tells it first. */
function declinedNotice(gig, paymentId, attemptId) {
  return { type: 'payment_auth_failed', title: 'Payment authorization failed',
    body: `Your payment for "${gig.title || 'a gig'}" needs your attention. Please update your payment to keep your booking.`,
    icon: '⚠️', link: `/gigs/${gig.id}`, metadata: { gig_id: gig.id, payment_id: paymentId }, idempotencyKey: declinedKey(attemptId) };
}
const declinedKey = attemptId => `gig-hold-declined:${attemptId}`;
/** Nothing is held, and nobody was at the page: the poster hears it, and the helper, once each until something is held. */
async function tellNotHeld({ payment, gig }) {
  const title = gig.title || 'your task';
  const helper = await loadTaskPersonName(payment.payee_id, 'your helper', payment.payer_id);
  const starts = Date.parse(gig.scheduled_start);
  const end = !Number.isFinite(starts) ? '' : starts - Date.now() > 2 * 60 * 60 * 1000
    ? ' If it isn’t held two hours before the start, the task is called off.' : ' If it isn’t held soon, the task is called off.';
  await require('./gigSides').tellPoster({ id: gig.id, user_id: payment.payer_id }, { type: 'payment_auth_failed',
    title: `The money for “${title}” couldn’t be held`,
    body: `Nothing was charged. Open the task and hold ${dollars(payment.amount_total)}, so ${helper} can start.${end}`,
    icon: '⚠️', link: `/gigs/${gig.id}`, metadata: { gig_id: gig.id, payment_id: payment.id }, idempotencyKey: `gig-hold-refused:${payment.id}` }, { ringsAll: true });
  await tellHelperNotHeld({ payment, gig });
}
/**
 * What was written down and not said, because the server stopped in between or the poster may have been at the page: a hold that Stripe refused, and one that
 * was asked for without the poster and declined. Each is told once, and only while the task still waits for its money.
 */
async function tellRefused(now = Date.now()) {
  const waiting = async (ms, narrow) => {
    const { data, error } = await narrow(db.from('GigLegacyAuthorization').select('id, payment:Payment!inner(*)'))
      .eq('payment.payment_status', 'authorization_failed').gte('verified_at', new Date(now - UNTOLD_MS).toISOString())
      .lte('verified_at', new Date(now - ms).toISOString()).order('verified_at').limit(200);
    if (error) throw new Error(`The holds that failed could not be read: ${error.message}`);
    return data;
  };
  const refused = await waiting(RETRY_WINDOW_MS, query => query.eq('provider_status', REFUSED));
  const declined = await waiting(AT_THE_PAGE_MS, query => query.eq('off_session', true).eq('superseded', false).eq('cancel_requested', false)
    .in('provider_status', ['requires_payment_method', 'requires_action']));
  const each = async (rows, tell) => {
    for (const row of new Map(rows.map(one => [one.payment.id, one])).values()) {
      const { payment } = row;
      const { data: gig, error } = await db.from('Gig').select('id, title, scheduled_start').eq('id', payment.gig_id).eq('payment_id', payment.id).eq('status', 'assigned')
        .eq('payment_status', 'authorization_failed').maybeSingle(); // (read again: somebody may hold it at this moment)
      if (error) throw new Error(`The task of a hold that failed could not be read: ${error.message}`);
      if (gig) await tell({ payment, gig, attemptId: row.id });
    }
  };
  await each(refused, tellNotHeld);
  await each(declined, tellDeclined);
}
/** A card that was declined while nobody was at the page: the poster is asked, and the helper hears that nothing is held yet. */
async function tellDeclined({ payment, gig, attemptId }) {
  await require('./gigSides').tellPoster({ id: gig.id, user_id: payment.payer_id }, declinedNotice(gig, payment.id, attemptId), { ringsAll: true });
  await tellHelperNotHeld({ payment, gig });
}

/**
 * The hold of a task's assigned payment: how it stands, and the next step. `mode`: 'check' makes no hold, 'resume' makes or continues one, 'cancel' calls the
 * task off two hours before its start. Answers `recoveryState`: 'ready' (held), 'action_required' (the payer finishes it with `clientSecret`), 'pending',
 * 'failed' (Stripe made no payment: nothing is held, and the payer's next 'resume' holds it with any card; both people are told, by the next run of the hourly
 * job when the payer was at the page), or 'needs_review'.
 * Throws `authorization_unknown` while Stripe's answer isn't known.
 */
async function recover({ gigId, actorId, mode = 'check', scheduler = false, expectedPaymentId, expectedTerms, second = false }) {
  const args = { p_gig_id: gigId, p_actor_id: actorId || null, p_scheduler: scheduler };
  let data = await rpc('begin_legacy_gig_authorization', { ...args, p_replace: false });
  const checkExpected = () => {
    const p = data.payment;
    if ((expectedPaymentId && p.id !== expectedPaymentId) || (expectedTerms && (
      (expectedTerms.payerId && p.payer_id !== expectedTerms.payerId) || p.payee_id !== expectedTerms.payeeId
      || p.amount_total !== expectedTerms.amount || String(expectedTerms.currency || 'usd').toLowerCase() !== 'usd'))) {
      throw conflict('The assigned payment terms changed.');
    }
  };
  checkExpected();
  // (Nothing is expected for an attempt that has ended. What a full list doesn't show, Stripe's own message brings: turnedUp.)
  let intent = await discover(data.payment, data.attempt).catch((err) => { if (isEnded(data.attempt) && err.statusCode === 409) return null; throw err; });
  let ownedLease = null;
  let paymentChanged = false;
  let refusedNow = false;
  const record = async () => {
    const previousStatus = data.payment.payment_status;
    const previousIntent = data.payment.stripe_payment_intent_id;
    const receipt = await proof(data.payment, data.attempt, intent);
    data = await rpc('record_legacy_gig_authorization', { ...args, p_attempt_id: data.attempt.id,
      p_expected_verified_at: data.attempt.verified_at, p_proof: receipt, p_lease_id: ownedLease });
    checkExpected();
    const changed = previousStatus !== data.payment.payment_status
      || previousIntent !== data.payment.stripe_payment_intent_id;
    paymentChanged ||= changed;
    if (changed && data.payment.payment_status === 'authorized') {
      tellHeldAgain(data).catch((err) => logger.warn('The helper was not told of a new hold', { gigId, error: err.message }));
    }
  };
  // Written down as not held: with our lease because Stripe refused, without one because no answer came in all the time it could.
  const endAttempt = async ({ tell = true } = {}) => {
    data = await rpc('fail_legacy_gig_authorization', { ...args, p_attempt_id: data.attempt.id, p_lease_id: ownedLease });
    checkExpected();
    if (!data.ended) return;
    paymentChanged = true;
    refusedNow = Boolean(ownedLease);
    logger.warn('A hold ended without a payment at Stripe', { gigId, attemptId: data.attempt.id, refused: Boolean(ownedLease) });
    // (One that was to follow an earlier hold leaves the payment canceled: both know already, jobs/remindAboutHolds.js.)
    if (tell && data.payment.payment_status === 'authorization_failed') {
      await tellNotHeld(data).catch((err) => logger.warn('A hold that failed is told in the next run', { gigId, error: err.message }));
    }
  };
  const publicResult = () => ({ ...response(data, intent), actorId: scheduler ? null : actorId, paymentChanged,
    // For the hourly job: Stripe refused it in this very call, and it isn't the silence of an earlier one.
    ...(scheduler && refusedNow ? { refused: true } : {}) });
  if (isEnded(data.attempt) && intent) { await letGoLate(intent, data.attempt); intent = null; }
  if (!intent && !isEnded(data.attempt) && Date.now() - Date.parse(data.attempt.requested_at) > SILENCE_MS) await endAttempt({ tell: mode !== 'cancel' }); // (Called off next, both hear only that.)
  // Its day has passed and Stripe hasn't ended it yet: it can't be charged any more, and it stands in the way of the next.
  if (mode === 'resume' && intent?.status === 'requires_capture' && Date.parse(data.payment.authorization_expires_at) <= Date.now()) {
    await stripe.paymentIntents.cancel(intent.id, {}, { idempotencyKey: `gig-hold-over:${data.attempt.id}` });
    intent = await stripe.paymentIntents.retrieve(intent.id);
  }
  if (intent) await record();
  if (mode === 'cancel') {
    if (!scheduler) throw conflict('Automatic cancellation is not available through this action.');
    if (SDK_STATES.has(intent?.status) || (data.attempt.cancel_requested && intent?.status === 'requires_capture')) {
      data = await rpc('claim_legacy_gig_authorization', { ...args, p_attempt_id: data.attempt.id, p_cancel: true });
      checkExpected();
      ownedLease = data.attempt.lease_id;
      await stripe.paymentIntents.cancel(intent.id, {}, { idempotencyKey: `legacy-gig-cancel:${data.attempt.id}` });
      intent = await stripe.paymentIntents.retrieve(intent.id);
      await record();
    }
    if (intent?.status === 'canceled' || (!intent && (isEnded(data.attempt) || notAskedAgain(data)))) {
      const cancelled = await rpc('finish_legacy_gig_auto_cancel', { p_gig_id: gigId,
        p_attempt_id: data.attempt.id, p_verified_at: data.attempt.verified_at });
      return { ...publicResult(), cancelled: cancelled.cancelled };
    }
    return publicResult();
  }
  if (data.attempt.cancel_requested || (!intent && !response(data,intent).canRetry) || response(data, intent).authorizationAvailableAt
      || mode === 'check' || intent?.status === 'requires_capture' || intent?.status === 'processing') {
    return publicResult();
  }
  // Stripe refused the card: the next hold is its payer's own step, with another one.
  if (isEnded(data.attempt) && scheduler) return publicResult();
  if (intent?.status === 'canceled' || isEnded(data.attempt)) {
    data = await rpc('begin_legacy_gig_authorization', { ...args, p_replace: true });
    checkExpected();
    intent = null;
  }
  // Existing actionable intents belong to the SDK. Reconfirming/replacing one
  // on the server could lose the payer's active authentication challenge.
  if (intent && (!scheduler || !data.attempt.off_session || intent.status !== 'requires_confirmation')) return publicResult();
  const claimed = await rpc('claim_legacy_gig_authorization', { ...args, p_attempt_id: data.attempt.id });
  data = claimed;
  ownedLease = data.attempt.lease_id;
  checkExpected();
  const p = data.payment;
  const a = data.attempt;
  try {
    if (intent) {
      intent = await stripe.paymentIntents.confirm(intent.id,
        { payment_method: p.stripe_payment_method_id, off_session: true }, { idempotencyKey: `legacy-gig-confirm:${a.id}` });
    } else {
      intent = await stripe.paymentIntents.create({ amount: p.amount_total, currency: 'usd',
        customer: p.stripe_customer_id, capture_method: 'manual', confirmation_method: 'automatic',
        // Cards only, as at the pick (stripeService.createPaymentIntentForGig): the hold and its end are built for them.
        payment_method_types: ['card'],
        metadata: { payer_id: p.payer_id, payee_id: p.payee_id, gig_id: p.gig_id,
          platform_fee: String(p.amount_platform_fee), legacy_authorization_id: a.id,
          ...(p.metadata?.acceptance_attempt_id ? { acceptance_attempt_id: p.metadata.acceptance_attempt_id } : {}),
          ...(a.off_session ? { off_session: 'true' } : {}) },
        // After a refusal the payer chooses a card on the page.
        ...(p.stripe_payment_method_id && !data.refused_before ? { payment_method: p.stripe_payment_method_id } : {}),
        ...(a.off_session ? { off_session: true, confirm: true } : {}),
      }, { idempotencyKey: `legacy-gig-create:${a.id}` });
    }
  } catch (error) {
    // Authentication-required errors can contain a created intent. Retrieve it
    // before binding; neither the error status nor its embedded object is proof.
    const candidate = providerId(error.payment_intent || error.raw?.payment_intent);
    const unknown = () => Object.assign(new Error('Authorization outcome is unknown. Check status before retrying.'), { statusCode: 503, code: 'authorization_unknown' });
    if (candidate) intent = await stripe.paymentIntents.retrieve(candidate);
    else if (intent || !isRefusal(error)) throw unknown();
    else {
      // Stripe made nothing. Looked up all the same: an earlier ask of this attempt may have arrived.
      try { intent = await discover(p, a); } catch { throw unknown(); }
      if (!intent) {
        const named = Boolean(p.stripe_payment_method_id) && !data.refused_before;
        await endAttempt({ tell: scheduler });
        // Stripe has deleted the customer: the payer gets a new one, and holds the amount again with that (begin_legacy_gig_authorization).
        const next = ['customer', 'payment_method'].includes(error.param) ? await require('../stripe/stripeService').replaceGoneCustomer(p.stripe_customer_id, p.payer_id) : null;
        // At the page it goes on at once, without the saved card.
        return !scheduler && !second && (named || next) ? recover({ gigId, actorId, mode, expectedPaymentId, expectedTerms, second: true }) : publicResult();
      }
    }
  }
  await record();
  return publicResult();
}

/** Stripe says a hold stands that no payment knows (stripeWebhooks): bound if its attempt still waits for it, let go if that has ended. */
async function turnedUp(intent) {
  const { data: attempt, error } = await db.from('GigLegacyAuthorization').select('id, intent_id, provider_status, lease_until, renewal_state, payment:Payment!inner(id, gig_id, payer_id)')
    .eq('id', intent.metadata.legacy_authorization_id).maybeSingle();
  if (error) throw new Error(`The attempt of a hold could not be read: ${error.message}`);
  if (!attempt || attempt.intent_id || attempt.renewal_state) return null;
  if (isEnded(attempt)) { await letGoLate(intent, attempt); return null; }
  // Whoever asked for it writes it down at this moment; what they leave, the next check finds.
  if (Date.parse(attempt.lease_until) > Date.now()) return null;
  try {
    return await recover({ gigId: attempt.payment.gig_id, actorId: attempt.payment.payer_id, expectedPaymentId: attempt.payment.id, mode: 'check' });
  } catch (err) {
    if (err.statusCode !== 409) throw err;
    logger.warn('A hold that turned up could not be bound', { attemptId: attempt.id, code: err.code });
    return null;
  }
}

module.exports = { SILENCE_MS, turnedUp, tellRefused, tellDeclined, tellHelperNotHeld, declinedKey, recover, discover, proof, response };
