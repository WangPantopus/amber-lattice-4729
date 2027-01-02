// Subscription lifecycle service for paid persona memberships.
//
// Audience Profile design v2 §7.3 (period mechanics) + §11.6 (fan
// cancel/downgrade UX). Drives:
//   * Mid-period upgrades — Stripe subscriptions.update with
//     proration_behavior: 'always_invoice'. The difference is charged
//     at once; new tier capabilities take effect when it succeeds.
//   * Mid-period downgrades — Stripe subscriptionSchedules with two
//     phases. Fan retains current tier through current_period_end,
//     then drops to the new tier. PersonaMembership.scheduled_tier_
//     change_id captures the pending change for UI display.
//   * Cancel at period end — Stripe subscriptions.update with
//     cancel_at_period_end: true. Free Followers cancel immediately
//     (no Stripe to talk to).
//   * Refund issuance — Stripe refunds.create against the latest
//     invoice's charge. Used by the SLA-missed refund-request flow.
//
// Sequential supabase reads only (no nested select) — same pattern
// as the rest of this codebase: the test mock doesn't parse Supabase
// nested-select syntax, and the service is more portable when each
// dependency is fetched explicitly.

const supabaseAdmin = require('../config/supabaseAdmin');
const logger = require('../utils/logger');
const { getStripeClient } = require('../stripe/getStripeClient');
const shapes = require('../stripe/subscriptionShapes');

// ---------------------------------------------------------------------------
// Loaders
// ---------------------------------------------------------------------------

// Load a membership row + its persona + tier in three sequential
// reads. Returns null when the membership doesn't exist; does NOT
// filter on status (callers may want to operate on past_due, etc.).
async function getMembershipWithStripe(membershipId) {
  if (!membershipId) return null;
  const { data: membership } = await supabaseAdmin
    .from('PersonaMembership')
    .select('*')
    .eq('id', membershipId)
    .maybeSingle();
  if (!membership) return null;

  let persona = null;
  if (membership.persona_id) {
    const { data: p } = await supabaseAdmin
      .from('PublicPersona')
      .select('id, user_id, handle, display_name')
      .eq('id', membership.persona_id)
      .maybeSingle();
    persona = p || null;
  }

  let tier = null;
  if (membership.tier_id) {
    const { data: t } = await supabaseAdmin
      .from('PersonaTier')
      .select('id, rank, name, price_cents, currency, billing_interval, stripe_price_id, msg_threads_per_period, creator_can_initiate_dm, reply_policy')
      .eq('id', membership.tier_id)
      .maybeSingle();
    tier = t || null;
  }

  return { ...membership, persona, tier };
}

// Look up the tier by (persona_id, rank). Used for the route layer's
// "give me the rank-3 tier on this persona" lookup.
async function getTierByRank(personaId, rank) {
  if (!personaId || !rank) return null;
  const { data } = await supabaseAdmin
    .from('PersonaTier')
    .select('id, rank, name, price_cents, currency, billing_interval, stripe_price_id, status')
    .eq('persona_id', personaId)
    .eq('rank', rank)
    .maybeSingle();
  return data || null;
}

// Look up the connected Stripe account id for the persona owner. The
// account row is keyed by user_id (gigs / marketplace share it).
async function getStripeAccountId(personaUserId) {
  if (!personaUserId) return null;
  const { data } = await supabaseAdmin
    .from('StripeAccount')
    .select('stripe_account_id')
    .eq('user_id', personaUserId)
    .maybeSingle();
  return data?.stripe_account_id || null;
}

// ---------------------------------------------------------------------------
// Lifecycle operations
// ---------------------------------------------------------------------------

function lifecycleError(message, code, status) {
  const err = new Error(message);
  err.code = code;
  err.status = status;
  return err;
}

// Stripe answers 402 (a card error) when it can't collect the upgrade's
// charge: declined, or the bank wants the fan to confirm it.
function isPaymentDeclined(err) {
  return err?.type === 'StripeCardError' || err?.statusCode === 402;
}

function scheduleIdOf(subscription) {
  const schedule = subscription?.schedule;
  return (typeof schedule === 'string' ? schedule : schedule?.id) || null;
}

// Releases a subscription schedule, leaving the subscription as it is now.
// Tried twice; a schedule already released or canceled counts as released.
// Returns false, after logging, when it couldn't be released.
async function releaseSchedule(scheduleId, opts, membershipId) {
  const stripe = getStripeClient();
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    try {
      await stripe.subscriptionSchedules.release(scheduleId, {}, opts);
      return true;
    } catch (err) {
      if (/released|canceled|completed/i.test(String(err?.message || ''))) return true;
      if (attempt === 2) {
        logger.error('persona_lifecycle.upgrade_schedule_release_failed', {
          membershipId, scheduleId, error: err.message,
        });
      }
    }
  }
  return false;
}

// Mid-period upgrade. Audience-profile §7.3:
//   * Stripe subscription_update with proration_behavior=always_invoice and
//     payment_behavior=error_if_incomplete: the difference for the rest of
//     the period is charged now, and a declined card leaves the
//     subscription (and the membership) on the old tier.
//   * Only an active membership upgrades. One that is set to cancel at
//     period end is resumed by the upgrade.
//   * New tier's capabilities take effect once the charge succeeds.
//   * Quota for the new tier is granted at full amount for the
//     remainder of the current period (we don't pro-rate quotas).
async function upgrade(membership, newTier) {
  if (!membership || !newTier) throw new Error('upgrade requires membership + newTier');
  if (!membership.tier) throw new Error('Membership has no current tier');
  if (newTier.rank <= membership.tier.rank) {
    throw new Error('Use downgrade for same-rank or lower changes');
  }
  // A free follow may still have an earlier subscription's id. It is no way to pay for this one.
  if (!membership.stripe_subscription_id || membership.tier.rank === 1) {
    throw new Error('Membership has no Stripe subscription to upgrade');
  }
  if (!newTier.stripe_price_id) {
    throw new Error('Target tier has no Stripe Price configured');
  }
  if (membership.status !== 'active') {
    throw lifecycleError(
      'Your membership needs a successful payment before it can change tier.',
      'membership_not_active', 409,
    );
  }

  const stripeAccountId = await getStripeAccountId(membership.persona?.user_id);
  if (!stripeAccountId) throw new Error('Connected Stripe account not found for persona owner');

  const stripe = getStripeClient();
  const opts = { stripeAccount: stripeAccountId };

  // Read the current subscription to grab the line item id we need
  // to swap.
  const subscription = await stripe.subscriptions.retrieve(
    membership.stripe_subscription_id, opts,
  );
  const itemId = subscription?.items?.data?.[0]?.id;
  if (!itemId) {
    throw new Error('Stripe subscription has no line item to update');
  }

  const resume = !!subscription.cancel_at_period_end;
  const update = {
    items: [{ id: itemId, price: newTier.stripe_price_id }],
    proration_behavior: 'always_invoice',
    payment_behavior: 'error_if_incomplete',
    metadata: { persona_tier_id: newTier.id },
  };
  if (resume) update.cancel_at_period_end = false;
  let updated;
  try {
    updated = await stripe.subscriptions.update(membership.stripe_subscription_id, update, opts);
  } catch (err) {
    if (isPaymentDeclined(err)) {
      logger.info('persona_lifecycle.upgrade_payment_declined', {
        membershipId: membership.id, code: err.code || err.type,
      });
      throw lifecycleError(
        "Your card was declined, so your tier hasn't changed.",
        'upgrade_payment_declined', 402,
      );
    }
    throw err;
  }

  // A downgrade the fan scheduled earlier rides on a subscription schedule
  // whose next phase would move the price back down at period end and
  // undo this upgrade; the upgrade replaces it, so the schedule is
  // released. The upgrade stands even if that fails: the pending change
  // then stays on the membership, so the fan still sees the downgrade the
  // bill will make (the tier always follows the price Stripe bills).
  const scheduleId = scheduleIdOf(updated) || scheduleIdOf(subscription);
  const scheduleReleased = scheduleId
    ? await releaseSchedule(scheduleId, opts, membership.id)
    : true;

  // Stripe has charged the difference and moved the subscription. Record
  // the new tier now so the fan sees it at once; the
  // customer.subscription.updated webhook writes the same tier.
  const local = {
    tier_id: newTier.id,
    updated_at: new Date().toISOString(),
  };
  if (scheduleReleased) local.scheduled_tier_change_id = null;
  if (resume) local.cancel_at_period_end = false;
  await supabaseAdmin
    .from('PersonaMembership')
    .update(local)
    .eq('id', membership.id);

  logger.info('persona_lifecycle.upgrade', {
    membershipId: membership.id,
    fromRank: membership.tier.rank,
    toRank: newTier.rank,
  });
}

// Scheduled period-end downgrade. Audience-profile §7.3:
//   * Stripe subscriptionSchedules.create from_subscription so the
//     schedule wraps the live subscription.
//   * subscriptionSchedules.update with two phases:
//       phase 1 = current tier through current_period_end
//       phase 2 = new tier starting at current_period_end
//     Both proration_behavior=none.
//   * Fan retains current tier capabilities through period_end, then
//     drops automatically when the schedule advances.
//   * scheduled_tier_change_id records the pending change for UI.
async function downgrade(membership, newTier) {
  if (!membership || !newTier) throw new Error('downgrade requires membership + newTier');
  if (!membership.tier) throw new Error('Membership has no current tier');
  if (newTier.rank >= membership.tier.rank) {
    throw new Error('Use upgrade for same-rank or higher changes');
  }
  if (!membership.stripe_subscription_id) {
    throw new Error('Membership has no Stripe subscription to downgrade');
  }

  const stripeAccountId = await getStripeAccountId(membership.persona?.user_id);
  if (!stripeAccountId) throw new Error('Connected Stripe account not found for persona owner');

  const stripe = getStripeClient();
  const opts = { stripeAccount: stripeAccountId };

  const subscription = await stripe.subscriptions.retrieve(
    membership.stripe_subscription_id, opts,
  );

  const period = shapes.periodOf(subscription);
  if (!period) throw new Error('The subscription has no period to change it after');

  // Bind a schedule to the live subscription if one isn't already
  // attached. Stripe disallows two schedules per subscription so we
  // re-use the existing one when present.
  let scheduleId = subscription.schedule;
  if (!scheduleId) {
    const created = await stripe.subscriptionSchedules.create({
      from_subscription: subscription.id,
    }, opts);
    scheduleId = created.id;
  }

  // Re-shape phases: keep what's there as phase 1 (clipped to
  // current_period_end), append phase 2 with the new tier's price.
  const schedule = await stripe.subscriptionSchedules.retrieve(scheduleId, opts);
  const existingPhases = (schedule.phases || []).map((p) => ({
    items: (p.items || []).map((it) => ({
      price: typeof it.price === 'string' ? it.price : it.price?.id,
      quantity: it.quantity,
    })),
    start_date: p.start_date,
    end_date: p.end_date,
    proration_behavior: 'none',
  }));
  if (existingPhases.length === 0) {
    // Defensive fallback: if Stripe returned no phases (test fixtures,
    // unusual states), seed a single phase from the live subscription.
    const itemId = subscription?.items?.data?.[0]?.id;
    const itemPrice = subscription?.items?.data?.[0]?.price?.id
      || (membership.tier?.stripe_price_id);
    existingPhases.push({
      items: [{ price: itemPrice, quantity: 1 }],
      start_date: period.start,
      end_date: period.end,
      proration_behavior: 'none',
    });
    void itemId;
  } else {
    existingPhases[existingPhases.length - 1].end_date = period.end;
  }
  existingPhases.push({
    items: [{ price: newTier.stripe_price_id, quantity: 1 }],
    proration_behavior: 'none',
    iterations: 1,
  });

  await stripe.subscriptionSchedules.update(scheduleId, {
    phases: existingPhases,
    end_behavior: 'release',
  }, opts);

  await supabaseAdmin
    .from('PersonaMembership')
    .update({
      scheduled_tier_change_id: newTier.id,
      updated_at: new Date().toISOString(),
    })
    .eq('id', membership.id);

  logger.info('persona_lifecycle.downgrade_scheduled', {
    membershipId: membership.id,
    fromRank: membership.tier.rank,
    toRank: newTier.rank,
    scheduleId,
  });
}

// Cancel at period end. Audience-profile §7.3:
//   * Free Follower (no Stripe subscription) cancels immediately.
//   * Paid memberships flip cancel_at_period_end on Stripe; status
//     stays 'active' until subscription.deleted webhook fires after
//     period_end.
async function cancelAtPeriodEnd(membership) {
  if (!membership) throw new Error('cancelAtPeriodEnd requires membership');

  if (!membership.stripe_subscription_id) {
    // Free tier: terminal status now.
    await supabaseAdmin
      .from('PersonaMembership')
      .update({
        status: 'canceled',
        canceled_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      })
      .eq('id', membership.id);
    logger.info('persona_lifecycle.cancel_immediate_free', {
      membershipId: membership.id,
    });
    return { immediate: true };
  }

  const stripeAccountId = await getStripeAccountId(membership.persona?.user_id);
  if (!stripeAccountId) throw new Error('Connected Stripe account not found for persona owner');

  const stripe = getStripeClient();
  await stripe.subscriptions.update(membership.stripe_subscription_id, {
    cancel_at_period_end: true,
  }, { stripeAccount: stripeAccountId });

  await supabaseAdmin
    .from('PersonaMembership')
    .update({
      cancel_at_period_end: true,
      updated_at: new Date().toISOString(),
    })
    .eq('id', membership.id);

  logger.info('persona_lifecycle.cancel_at_period_end', {
    membershipId: membership.id,
  });
  return { immediate: false, scheduledFor: membership.current_period_end };
}

// The invoice that paid for the current period: the subscription's first
// invoice or its latest renewal. An upgrade's proration invoice
// (billing_reason subscription_update) is newer but pays only the
// difference, so it is passed over for the period's own invoice.
const PERIOD_INVOICE_REASONS = new Set(['subscription_create', 'subscription_cycle']);
async function periodInvoice(stripe, subscription, opts) {
  const latestId = typeof subscription.latest_invoice === 'string'
    ? subscription.latest_invoice : subscription.latest_invoice?.id;
  const latest = await stripe.invoices.retrieve(latestId, opts);
  if (!latest?.billing_reason || PERIOD_INVOICE_REASONS.has(latest.billing_reason)) return latest;
  const { data: invoices } = await stripe.invoices.list({
    subscription: subscription.id, status: 'paid', limit: 20,
  }, opts);
  return (invoices || []).find((inv) => PERIOD_INVOICE_REASONS.has(inv.billing_reason)) || null;
}

const refundError = (code, message) => Object.assign(new Error(message), { code });

const notMadeKey = (subscriptionId, reason) => `membership-refund-not-made:${subscriptionId}:${reason}`;

/** When staff first heard that this refund wasn't made, in seconds: from then on one made by hand may be it. Null when they never did. */
async function staffAskedAt(subscriptionId, reason) {
  const key = `${notMadeKey(subscriptionId, reason)}:`;
  const { data, error } = await supabaseAdmin.from('Notification').select('created_at').eq('type', 'membership_refund_not_made')
    .gte('idempotency_key', key).lt('idempotency_key', `${key}~`).order('created_at', { ascending: true }).limit(1);
  if (error) throw error;
  return data[0] ? Math.floor(Date.parse(data[0].created_at) / 1000) : null;
}

// Staff hear once that a refund wasn't made, and why (`err.why` in their words,
// when neither of the two below fits). `orThrow` as in tellStaff.
async function tellStaffRefundNotMade(membership, reason, err, { orThrow = false } = {}) {
  const subscriptionId = membership.stripe_subscription_id;
  logger.error('persona_lifecycle.refund_not_made', { membershipId: membership.id, subscriptionId, reason, code: err.code || null, error: err.message });
  await tellStaff(notMadeKey(subscriptionId, reason), {
    type: 'membership_refund_not_made',
    title: "A membership's refund wasn't made",
    body: `${err.why || (err.code === 'PAYMENT_NOT_FOUND' ? 'Stripe shows no payment for the period it was for.' : 'Stripe refused it or gave no answer.')} Look at the creator's account at Stripe: subscription ${subscriptionId}.`,
    metadata: { membership_id: membership.id, reason },
  }, { orThrow });
}

// Each member of staff once for a key. `orThrow`: the notice is the only trace, so one that
// couldn't be written throws. Otherwise this never does.
async function tellStaff(key, notice, { orThrow = false } = {}) {
  try {
    const { createNotification } = require('./notificationService');
    const staff = await require('./crewDay/caseFile').staff();
    if (orThrow && !staff.length) throw new Error('there is nobody on staff to tell');
    for (const { id: userId } of staff) {
      await createNotification({ userId, icon: '⚠️', context: 'personal', ...notice, idempotencyKey: `${key}:${userId}`, orThrow });
    }
  } catch (error) {
    logger.error('persona_lifecycle.staff_not_told', { key, error: error.message });
    if (orThrow) throw error;
  }
}

// One refund of a payment for a reason. What Stripe has already is looked up
// first: one for the same reason is the answer. `cents` makes the sum from what
// was given back before: { ours, all }; nothing left means that the earlier one
// stands. One made by hand at Stripe counts as ours when it came after `since`
// (asked only when there is one): then it was for these days. `note` is what the
// creator reads of it at Stripe; nobody asked for such a refund, so it doesn't
// say that the customer did.
async function refundPayment(stripe, opts, { source, reason, key, cents, note = null, since = null }) {
  const made = async () => (await stripe.refunds.list({ ...source, limit: 100 }, opts)).data;
  const failed = (refund) => ['failed', 'canceled'].includes(refund.status);
  const same = (refund) => refund.metadata?.pantopus_reason === reason && !failed(refund);
  const earlier = await made();
  const standing = earlier.filter((refund) => !failed(refund));
  const before = standing.find(same);
  if (before) return before;
  const total = (refunds) => refunds.reduce((sum, refund) => sum + refund.amount, 0);
  const marked = (refund) => Boolean(refund.metadata?.pantopus_reason);
  const from = since && !standing.every(marked) ? await since() : null;
  const ours = standing.filter((refund) => marked(refund) || (from !== null && refund.created >= from));
  const amount = cents({ ours: total(ours), all: total(standing) });
  if (amount <= 0) return standing[0];

  // One refund per payment and reason. The amount stays out of the key: it
  // shrinks as the period runs, so two requests a moment apart ask for
  // different amounts, and Stripe answers the second with the first refund or
  // an idempotency error, never a second refund. Only one that failed makes
  // room for another.
  const again = earlier.filter((refund) => refund.metadata?.pantopus_reason === reason).length;
  const idempotencyKey = `${key}:${source.payment_intent || source.charge}:${reason}${again ? `:${again}` : ''}`;
  let refund;
  try {
    refund = await stripe.refunds.create({
      ...source, amount, ...(note ? {} : { reason: 'requested_by_customer' }),
      metadata: { pantopus_reason: reason, ...(note ? { pantopus_note: note } : {}) },
    }, { ...opts, idempotencyKey });
  } catch (err) {
    const other = err?.type === 'StripeIdempotencyError' || err?.code === 'idempotency_key_in_use'
      ? (await made()).find(same) : null;
    if (!other) throw err;
    return other;
  }
  if (failed(refund)) throw refundError('REFUND_FAILED', 'The refund failed at Stripe');
  return refund;
}

// Gives unused days of the current period back. `sum` makes the amount of the
// membership with the period as Stripe has it, never as stored here.
// Returns the refund, or null when nothing is due. When something is due and
// wasn't given back it throws: NOTHING_PAID for a period nobody paid for,
// PAYMENT_NOT_FOUND (staff are told, unless the caller does: `staffHear`) for one
// without a payment to refund.
//
// What Stripe already has is looked up first. A refund made for the same
// reason is the answer; those we made for another reason come off the sum, so
// the same days are never given back twice. So do those made by hand since
// `since` (in Stripe's seconds) or, without it, since staff were asked to.
async function issueRefund(membership, { sum = computeProratedRefundCents, reason = 'fan_request', staffHear = true, since = null } = {}) {
  if (!membership) throw new Error('issueRefund requires membership');
  if (!membership.stripe_subscription_id) return null;

  const stripe = getStripeClient();
  const { answer: subscription, account } = await onItsAccount(membership, (on) => stripe.subscriptions.retrieve(membership.stripe_subscription_id, on));
  const opts = { stripeAccount: account };
  const period = shapes.periodOf(subscription);
  if (!period) throw refundError('PERIOD_UNKNOWN', 'The subscription has no period');
  const due = Math.round(sum({
    ...membership,
    current_period_start: new Date(period.start * 1000).toISOString(),
    current_period_end: new Date(period.end * 1000).toISOString(),
  }));
  if (!(due > 0)) return null;

  const invoice = subscription.latest_invoice ? await periodInvoice(stripe, subscription, opts) : null;
  if (invoice?.amount_paid === 0) throw refundError('NOTHING_PAID', 'Nothing was paid for this period');
  const source = invoice ? await shapes.paymentOf(stripe, invoice, opts) : null;
  if (!source) {
    const err = refundError('PAYMENT_NOT_FOUND', 'No payment was found for this period');
    if (staffHear) await tellStaffRefundNotMade(membership, reason, err);
    throw err;
  }

  const refund = await refundPayment(stripe, opts, {
    source,
    reason,
    key: `persona-sub-refund:${membership.id}`,
    since: async () => since ?? staffAskedAt(membership.stripe_subscription_id, reason),
    // Never more than is left of what the fan paid on that invoice.
    cents: ({ ours, all }) => Math.min(due - ours, Number.isFinite(invoice.amount_paid) ? invoice.amount_paid - all : Infinity),
  });

  logger.info('persona_lifecycle.refund_issued', {
    membershipId: membership.id, refundId: refund.id, amountCents: refund.amount, reason,
  });
  return refund;
}

// An invoice paid after the membership was over goes back whole. Returns the
// refund, or null when nothing was paid.
async function refundInvoice(invoice, { stripeAccountId, reason }) {
  if (!(invoice.amount_paid > 0)) return null;
  const stripe = getStripeClient();
  const opts = { stripeAccount: stripeAccountId };
  const source = await shapes.paymentOf(stripe, invoice, opts);
  if (!source) throw refundError('PAYMENT_NOT_FOUND', 'No payment was found for this invoice');
  return refundPayment(stripe, opts, {
    source, reason, key: `persona-invoice-refund:${invoice.id}`, cents: ({ all }) => invoice.amount_paid - all,
    note: "Pantopus gave this back: it was paid after the membership had ended, or for one that couldn't start.",
  });
}

/** Stripe's own no, which trying again doesn't change: not a lost connection. */
const refused = (err) => err?.code === 'REFUND_FAILED' || (err?.statusCode >= 400 && err.statusCode < 500 && ![409, 429].includes(err.statusCode));

/** The period a membership is in, from Stripe: { start, end } in seconds, or null. */
async function periodAtStripe(membership) {
  const stripeAccountId = await getStripeAccountId(membership.persona?.user_id);
  if (!stripeAccountId) throw new Error('Connected Stripe account not found for persona owner');
  return shapes.periodOf(await getStripeClient().subscriptions.retrieve(membership.stripe_subscription_id, { stripeAccount: stripeAccountId }));
}

// Compute the prorated refund amount for a fan whose current period
// has remaining days. Returns 0 when the period is already over.
function computeProratedRefundCents(membership) {
  if (!membership?.tier?.price_cents) return 0;
  if (!membership.current_period_start || !membership.current_period_end) return 0;
  const start = new Date(membership.current_period_start).getTime();
  const end   = new Date(membership.current_period_end).getTime();
  const now   = Date.now();
  if (end <= now || end <= start) return 0;
  const totalMs = end - start;
  const remainingMs = end - now;
  const fraction = Math.max(0, Math.min(1, remainingMs / totalMs));
  return Math.round(membership.tier.price_cents * fraction);
}

/** Stripe's answer once an account there is closed to us: nothing on it can be ended or given back through Pantopus. */
const noAccess = (err) => err.statusCode === 403 || err.code === 'account_invalid';
/** What Stripe calls one that it doesn't have on the account it was asked on. */
const notThere = (err) => err.code === 'resource_missing' || /No such subscription/i.test(String(err.message || ''));

/** The subscription as Stripe told us that it is over, or null. */
async function endedByStripe(subscriptionId) {
  const { data, error } = await supabaseAdmin.from('StripeWebhookEvent').select('event_data').eq('event_type', 'customer.subscription.deleted')
    .eq('event_data->object->>id', subscriptionId).limit(1);
  if (error) throw error;
  return data[0]?.event_data.object || null;
}

/**
 * The next account at Stripe that a membership can have been sold on, after the `asked` ones: where its message came from (`sold_on`, by the
 * webhook), the one the creator has now, and any other that was written down when a payment page of this Beacon was made. Null: no more.
 */
async function nextAccount({ sold_on: soldOn, persona, persona_id: personaId }, asked) {
  if (soldOn && !asked.includes(soldOn)) return soldOn;
  if (persona?.user_id) {
    const { data, error } = await supabaseAdmin.from('StripeAccount').select('stripe_account_id').eq('user_id', persona.user_id).maybeSingle();
    if (error) throw error;
    if (data?.stripe_account_id && !asked.includes(data.stripe_account_id)) return data.stripe_account_id;
  }
  if (!personaId) return null;
  let pages = supabaseAdmin.from('IdentityAuditLog').select('metadata').eq('persona_id', personaId)
    .eq('action', require('./personaCheckoutReturn').ACTION).not('metadata->>stripe_account_id', 'is', null);
  if (asked.length) pages = pages.not('metadata->>stripe_account_id', 'in', `(${asked.join(',')})`);
  const { data, error } = await pages.order('created_at', { ascending: false }).limit(1);
  if (error) throw error;
  return data[0]?.metadata.stripe_account_id || null;
}

/**
 * Asks Stripe about a membership's subscription on the account it was sold on: { answer, account }. "No such subscription" says only that it
 * isn't on this one. The creator may have had another account before, so each one that we know is asked. Is it on none, that answer is
 * thrown with `nowhere`. Every error says on which `account`, and which ones were `asked`. 'no_account': none is known.
 */
async function onItsAccount(membership, ask) {
  const asked = [];
  let refusal = null;
  /* eslint-disable no-await-in-loop -- the next account only when this one doesn't have it */
  for (let account = await nextAccount(membership, asked); account; account = await nextAccount(membership, asked)) {
    asked.push(account);
    try {
      return { answer: await ask({ stripeAccount: account }), account };
    } catch (err) {
      Object.assign(err, { account, asked });
      if (!notThere(err) && !noAccess(err)) throw err;
      // One that we may not read says more than one that doesn't have it: it is probably there.
      if (!refusal || (notThere(refusal) && noAccess(err))) refusal = err;
    }
  }
  /* eslint-enable no-await-in-loop */
  if (!refusal) throw Object.assign(new Error('Connected Stripe account not found for persona owner'), { code: 'no_account', asked });
  throw Object.assign(refusal, notThere(refusal) ? { nowhere: true, code: 'resource_missing' } : {});
}

// Hard cancel: immediate (no period-end grace), distinct from the
// user-initiated cancelAtPeriodEnd in §11.6. Idempotent: one that is over
// already, by Stripe's word now or earlier, counts as ended. Returns the account
// it was on, or null when only our record of Stripe's word says that it is over.
async function cancelSubscriptionImmediately(membership) {
  const subscriptionId = membership?.stripe_subscription_id;
  if (!subscriptionId) return null;
  const { subscriptions } = getStripeClient();
  try {
    const { account } = await onItsAccount(membership, async (on) => {
      try {
        await subscriptions.cancel(subscriptionId, {}, on);
      } catch (err) {
        if (/already.*canceled/i.test(String(err?.message || ''))) return;
        if (!notThere(err)) throw err;
        // Stripe answers the same about one that is over and one it never had here. Only the first can still be read.
        const { status } = await subscriptions.retrieve(subscriptionId, on);
        if (!['canceled', 'incomplete_expired'].includes(status)) throw new Error(`Stripe did not end it: it is ${status}`);
      }
    });
    logger.info('persona_lifecycle.cancel_immediate', { membershipId: membership.id });
    return account;
  } catch (err) {
    if ((err.nowhere || err.code === 'no_account') && await endedByStripe(subscriptionId)) return null;
    throw err;
  }
}

module.exports = {
  getMembershipWithStripe,
  getTierByRank,
  getStripeAccountId,
  upgrade,
  downgrade,
  cancelAtPeriodEnd,
  cancelSubscriptionImmediately,
  endedByStripe,
  noAccess,
  onItsAccount,
  issueRefund,
  refundInvoice,
  refused,
  periodAtStripe,
  staffAskedAt,
  tellStaffRefundNotMade,
  tellStaff,
  computeProratedRefundCents,
};
