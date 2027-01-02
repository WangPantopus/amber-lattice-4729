/**
 * Somebody deletes their account while a paid membership runs: their own to a Beacon, or their members' to theirs. The
 * subscription lives at Stripe, on the creator's account, and would go on taking money with no row here to say so. So each is
 * ended there first, and the account isn't deleted until Stripe has said that it is over.
 *
 * A member who leaves gets nothing back, as when they cancel. When a creator leaves, each member gets the days they don't use
 * any more back, by a block's sum (personaBlockService), and hears once that the membership is over.
 *
 * Any failure stops the deletion, and the next try goes on where it stopped, one membership after the other. What is left to do
 * is read from Stripe, never from the row here, which the webhook may have closed meanwhile: a subscription ended for this
 * carries the reason in its cancellation, the time it ended fixes the sum, and a refund is found again by its reason.
 */
const supabaseAdmin = require('../config/supabaseAdmin');
const logger = require('../utils/logger');
const lifecycle = require('./personaSubscriptionLifecycleService');
const { computeProratedRefund } = require('./personaBlockService');
const { getStripeClient } = require('../stripe/getStripeClient');
const { readAllRows, money } = require('./businessMoney/shared');

/** A membership that is over here. */
const OVER = ['canceled', 'expired', 'blocked', 'removed'];
/** A subscription that is over at Stripe. */
const ENDED = ['canceled', 'incomplete_expired'];
const REASON = 'creator_left';
const CHECKOUT_LIFE_MS = 24 * 60 * 60 * 1000;

const readOne = async (table, columns, key, value) => {
  const { data, error } = await supabaseAdmin.from(table).select(columns).eq(key, value).maybeSingle();
  if (error) throw error;
  return data;
};

/** Nobody paid for the period, or nothing is left to give back on its payment. */
const nothingToGiveBack = (err) => ['NOTHING_PAID', 'charge_already_refunded', 'charge_disputed'].includes(err?.code);

/** What is stopped when a subscription can't be ended: `reply` is the answer, true only before the deletion changes anything. */
const notEnded = (whose, cause, did = 'end') => Object.assign(new Error('A membership could not be ended'), {
  cause,
  reply: {
    error: `We couldn't ${did} ${whose} yet. Nothing was deleted. Please try again.`,
    code: 'MEMBERSHIP_NOT_ENDED',
  },
});

const withSubscription = (column, value) => readAllRows((from, to) => supabaseAdmin.from('PersonaMembership')
  .select('*', { count: 'exact' }).eq(column, value).not('stripe_subscription_id', 'is', null).order('id').range(from, to));

const accountOf = async (persona) => (await readOne('StripeAccount', 'stripe_account_id', 'user_id', persona.user_id))?.stripe_account_id || null;

/** The row here says so once Stripe has. */
async function close(membership) {
  if (OVER.includes(membership.status)) return;
  const now = new Date().toISOString();
  const { error } = await supabaseAdmin.from('PersonaMembership')
    .update({ status: 'expired', canceled_at: now, cancel_at_period_end: false, updated_at: now }).eq('id', membership.id);
  if (error) throw error;
}

/** Their own membership to somebody's Beacon: over at once, nothing back. */
async function endOwn(membership, persona) {
  if (!persona || !(await accountOf(persona))) {
    if (OVER.includes(membership.status)) return;
    throw new Error('The account the membership is billed on is unknown');
  }
  await lifecycle.cancelSubscriptionImmediately({ ...membership, persona });
  await close(membership);
}

/** A member's membership to this Beacon: over at once, then the unused days back, then the word to them. */
async function endMember(membership, persona, accountId) {
  const { subscriptions } = getStripeClient();
  const on = { stripeAccount: accountId };
  let subscription;
  try {
    subscription = await subscriptions.retrieve(membership.stripe_subscription_id, on);
  } catch (err) {
    if (err?.code !== 'resource_missing') throw err;
    await close(membership);
    return;
  }
  if (!ENDED.includes(subscription.status)) {
    // One that is over here (a block whose own end failed) only ends: what it gives back was decided then.
    subscription = await subscriptions.cancel(subscription.id, OVER.includes(membership.status) ? {} : { cancellation_details: { comment: REASON } }, on);
  }
  if (subscription.cancellation_details?.comment === REASON) {
    const tier = membership.tier_id ? await readOne('PersonaTier', 'id, price_cents', 'id', membership.tier_id) : null;
    // The moment it ended, so that every try asks for the same sum. (canceled_at may be older: the day a member set theirs to run out.)
    const ended = (subscription.ended_at || subscription.canceled_at) * 1000;
    if (!ended) throw new Error('When the membership ended is unknown');
    const refund = await lifecycle.issueRefund({ ...membership, persona, tier }, { sum: (m) => computeProratedRefund(m, ended), reason: REASON })
      .catch(async (err) => {
        if (nothingToGiveBack(err)) return;
        // Stripe's own no stays one however often they try: staff hear of it, once.
        if (lifecycle.refused(err)) await lifecycle.tellStaffRefundNotMade(membership, REASON, err);
        throw Object.assign(err, { overButUnpaid: true });
      });
    await tell(membership, persona, refund);
  }
  await close(membership);
}

/** Checkout pages for this Beacon that are still open: closed, so nobody pays for what is gone. One that is paid all the same is ended by the webhook. */
async function closeCheckouts(persona, accountId) {
  const { sessions } = getStripeClient().checkout;
  const on = { stripeAccount: accountId };
  let after;
  do {
    const page = await sessions.list({
      status: 'open', limit: 100, created: { gte: Math.floor((Date.now() - CHECKOUT_LIFE_MS) / 1000) },
      ...(after ? { starting_after: after } : {}),
    }, on);
    for (const session of page.data) {
      if (session.metadata?.persona_id === persona.id) await sessions.expire(session.id, {}, on);
    }
    after = page.has_more ? page.data[page.data.length - 1].id : null;
  } while (after);
}

/** Something may still be to do at Stripe: it isn't over here, or it was ended before the time paid for. */
const mayBeLeft = (m) => !OVER.includes(m.status) || !m.canceled_at || !m.current_period_end || Date.parse(m.canceled_at) < Date.parse(m.current_period_end);

/**
 * Before the deletion changes anything. Throws with `reply` when one can't be ended; those already ended stay ended.
 * @returns {Promise<number>} how many were ended
 */
async function endAll(userId) {
  let count = 0;
  const own = await withSubscription('user_id', userId).catch((err) => { throw notEnded('your memberships', err); });
  for (const membership of own) {
    let persona = null;
    try {
      persona = await readOne('PublicPersona', 'id, user_id, display_name', 'id', membership.persona_id);
      await endOwn(membership, persona);
      count += 1;
    } catch (err) {
      throw notEnded(persona?.display_name ? `your membership to ${persona.display_name}` : 'one of your memberships', err);
    }
  }
  try {
    const { data: personas, error } = await supabaseAdmin.from('PublicPersona').select('id, user_id, display_name').eq('user_id', userId);
    if (error) throw error;
    for (const persona of personas || []) {
      const accountId = await accountOf(persona);
      const members = (await withSubscription('persona_id', persona.id)).filter((m) => m.user_id !== userId && mayBeLeft(m));
      if (!accountId) {
        if (members.every((m) => OVER.includes(m.status))) continue;
        throw new Error('The account the memberships are billed on is unknown');
      }
      await closeCheckouts(persona, accountId).catch((err) => logger.warn('leavingMemberships.checkouts_left', { personaId: persona.id, error: err.message }));
      for (const membership of members) {
        await endMember(membership, persona, accountId);
        count += 1;
      }
    }
  } catch (err) {
    throw err?.overButUnpaid ? notEnded("one of your members' unused days", err, 'give back') : notEnded("one of your members' memberships", err);
  }
  return count;
}

/** Once: that it is over, and about the money. Never why, nor that an account was deleted. */
const tell = (membership, persona, refund) => require('./notificationService').createNotification({
  userId: membership.user_id,
  type: 'membership_ended',
  title: `Your membership to ${persona.display_name || 'a Beacon'} has ended`,
  // One given before for another reason (a missed reply) was told of then.
  body: refund?.metadata?.pantopus_reason === REASON ? `You won't be charged again. ${money(refund.amount)} for the days you didn't use goes back to your card.` : "You won't be charged again.",
  link: null,
  metadata: {},
  context: 'personal',
  idempotencyKey: `membership-ended:${membership.stripe_subscription_id}`,
  orThrow: true,
});

/** One that began while the deletion ran (a checkout paid just now), right before the account goes. */
async function anyRunning(userId) {
  const { data: personas, error } = await supabaseAdmin.from('PublicPersona').select('id').eq('user_id', userId);
  if (error) throw error;
  const rows = [await withSubscription('user_id', userId)];
  for (const { id } of personas || []) rows.push(await withSubscription('persona_id', id));
  return rows.flat().some((m) => !OVER.includes(m.status));
}

module.exports = { endAll, anyRunning };
