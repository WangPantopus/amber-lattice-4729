/**
 * Staff end somebody's paid membership by hand, for a reason they write down. Nothing is given back by it.
 *
 * Stripe first, then ours. Where Stripe doesn't let us reach the subscription, only ours ends, and staff read that Stripe may still charge
 * there. No answer changes nothing here.
 *
 * Written down in "IdentityAuditLog" (action below), which only the server reads: who, why, when, and how far it got. Its id comes from the
 * subscription, so there is one for each: 'begun' → 'ended' (one press wins) → told. A press after a stop, or Stripe's own message that the
 * subscription is over, goes on from there.
 */
const supabaseAdmin = require('../config/supabaseAdmin');
const logger = require('../utils/logger');
const lifecycle = require('./personaSubscriptionLifecycleService');
const leaving = require('./leavingMemberships');
const { getStripeClient } = require('../stripe/getStripeClient');
const { idFrom } = require('../utils/sentTwice');

const ACTION = 'persona_membership.ended_by_staff';
const OVER_AT_STRIPE = ['canceled', 'incomplete_expired'];
const MEMBERSHIP = '*, tier:PersonaTier!tier_id(rank, price_cents, billing_interval), persona:PublicPersona!persona_id(id, user_id, display_name)';
const MOST = 100;
// Stripe's message about an end we began: the two clocks may differ a little, and a request waits up to this long for its answer.
const SAME_END_MS = 2 * 60 * 1000;

const ok = ({ data, error }) => { if (error) throw error; return data; };
const fail = (statusCode, code, message) => Object.assign(new Error(message), { statusCode, code });
const recordId = (subscriptionId) => idFrom('membership ended by staff', subscriptionId);
const recordOf = async (subscriptionId) => ok(await supabaseAdmin.from('IdentityAuditLog')
  .select('id, actor_user_id, target_id, metadata').eq('id', recordId(subscriptionId)).maybeSingle());
const dayOf = (iso) => new Date(iso).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'America/Los_Angeles' });

/** What staff read: the member by the name they have on this Beacon and their number at Stripe, never by their account. */
function shown(membership, accountId, reachable, record) {
  const ended = record && record.metadata.state !== 'begun' ? record.metadata : null;
  return {
    id: membership.id,
    subscription_id: membership.stripe_subscription_id,
    customer_id: membership.stripe_customer_id || null,
    account_id: accountId || null,
    name: membership.persona?.display_name || 'a Beacon',
    member: membership.fan_handle,
    since: membership.joined_at,
    price_cents: (ended ? ended.price_cents : membership.tier?.price_cents) ?? null,
    interval: (ended ? ended.interval : membership.tier?.billing_interval) || null,
    runs: leaving.isPaid(membership),
    // Asked before the press. null: Stripe gave no answer just now.
    reachable,
    ended: ended && { at: ended.at, reason: ended.reason, at_stripe: ended.at_stripe, why: ended.why || null, told: ended.told === true },
  };
}

async function reachable(accountId) {
  if (!accountId) return false;
  const service = require('../stripe/stripeService');
  return service.reachesAccount(accountId).then(async (open) => { if (!open) await service.checkOwnAccount(); return open; }).catch((err) => {
    logger.warn('ended_by_hand.account_not_asked', { accountId, error: err.message });
    return null;
  });
}

/**
 * The memberships behind a number of Stripe's: a creator's account (all that are paid for now), a customer or a subscription.
 * { memberships, more }: `more` when there are too many to show, so that staff ask with the customer's number.
 */
async function find(number) {
  let query = supabaseAdmin.from('PersonaMembership').select(MEMBERSHIP).not('stripe_subscription_id', 'is', null);
  if (number.startsWith('acct_')) {
    const account = ok(await supabaseAdmin.from('StripeAccount').select('user_id').eq('stripe_account_id', number).maybeSingle());
    const personas = account ? ok(await supabaseAdmin.from('PublicPersona').select('id').eq('user_id', account.user_id)) : [];
    if (!personas.length) return { memberships: [], more: false };
    query = query.in('persona_id', personas.map((one) => one.id)).not('status', 'in', `(${leaving.OVER.join(',')})`);
  } else {
    query = query.eq(number.startsWith('cus_') ? 'stripe_customer_id' : 'stripe_subscription_id', number);
  }
  const rows = ok(await query.order('joined_at', { ascending: false }).order('id').limit(MOST + 1));
  const some = rows.slice(0, MOST).filter((one) => !number.startsWith('acct_') || leaving.isPaid(one));
  const accounts = new Map();
  for (const { persona } of some) {
    if (!persona || accounts.has(persona.user_id)) continue;
    const id = await leaving.accountOf(persona);
    accounts.set(persona.user_id, { id, reachable: await reachable(id) });
  }
  const records = some.length ? ok(await supabaseAdmin.from('IdentityAuditLog').select('id, metadata').in('id', some.map((one) => recordId(one.stripe_subscription_id)))) : [];
  return {
    memberships: some.map((one) => {
      const account = accounts.get(one.persona?.user_id);
      return shown(one, account?.id, account?.reachable ?? false, records.find((record) => record.id === recordId(one.stripe_subscription_id)));
    }),
    more: rows.length > MOST,
  };
}

/** Stripe refuses us this account. It may refuse our key everywhere, and then it could still be ended there: that throws, and nothing changes. */
async function noAccess() {
  await require('../stripe/stripeService').checkOwnAccount();
  return { at_stripe: false, why: 'no_access' };
}

/** Ended at Stripe: { at_stripe: true }. Out of our reach: { at_stripe: false, why }. Throws when it still runs there, or without an answer. */
async function endAtStripe(membership, accountId) {
  if (!accountId) return { at_stripe: false, why: 'no_account' };
  try {
    const now = await getStripeClient().subscriptions.retrieve(membership.stripe_subscription_id, {}, { stripeAccount: accountId });
    if (OVER_AT_STRIPE.includes(now.status)) return { at_stripe: true };
  } catch (err) {
    // Stripe keeps one that is over. One it doesn't know is on another account: the creator had that one before.
    if (err.code === 'resource_missing') return { at_stripe: false, why: 'not_there' };
    if (leaving.noAccess(err)) return noAccess();
    throw err;
  }
  return await leaving.overAtStripe(membership, membership.persona, accountId) ? { at_stripe: true } : noAccess();
}

/** What is left to do once the end is written down: our row, and the two who hear of it. Every step can be done again. */
async function finish(record) {
  const { subscription_id: subscriptionId, at, at_stripe: atStripe } = record.metadata;
  const membership = ok(await supabaseAdmin.from('PersonaMembership').select(MEMBERSHIP)
    .eq('id', record.target_id).eq('stripe_subscription_id', subscriptionId).maybeSingle());
  if (membership) {
    if (leaving.isPaid(membership)) {
      let over = { status: 'canceled' };
      if (!atStripe) {
        // It may charge once more there. Without the paid level, that charge doesn't bring the membership back (as after a block).
        const free = await lifecycle.getTierByRank(membership.persona_id, 1);
        over = free ? { status: 'expired', tier_id: free.id } : { status: 'removed' };
      }
      ok(await supabaseAdmin.from('PersonaMembership')
        .update({ ...over, canceled_at: at, cancel_at_period_end: false, updated_at: new Date().toISOString() })
        .eq('id', membership.id).eq('stripe_subscription_id', subscriptionId));
    }
    const { createNotification } = require('./notificationService');
    const name = membership.persona?.display_name || 'a Beacon';
    const day = dayOf(at);
    await createNotification({
      userId: membership.user_id,
      type: 'membership_ended',
      title: `Your membership with ${name} has ended`,
      body: atStripe ? `It ended on ${day}. Nothing more is charged for it.`
        : `It ended on ${day}. If you're still charged for it, write to our support and we help you.`,
      metadata: {},
      context: 'personal',
      idempotencyKey: `membership-ended-by-hand:${subscriptionId}`,
      orThrow: true,
    });
    if (membership.persona?.user_id) {
      await createNotification({
        userId: membership.persona.user_id,
        type: 'persona_membership_ended',
        title: 'A membership on your Beacon has ended',
        body: `@${membership.fan_handle}'s membership ended on ${day}. ${atStripe ? 'Nothing more is charged for it.'
          : `Pantopus can't reach it at Stripe, so it may still charge them there. Please cancel subscription ${subscriptionId} in your Stripe account.`}`,
        link: '/app/persona?tab=followers',
        metadata: { persona_id: membership.persona_id, membership_id: membership.id },
        context: 'audience',
        idempotencyKey: `membership-ended-by-hand-creator:${subscriptionId}`,
        orThrow: true,
      });
    }
  }
  const told = { ...record.metadata, told: true };
  ok(await supabaseAdmin.from('IdentityAuditLog').update({ metadata: told }).eq('id', record.id));
  return { ...record, metadata: told };
}

/** One press, or Stripe's message, makes 'ended' of 'begun'. Whoever was slower goes on with what the quicker one wrote. */
async function settle(subscriptionId, metadata, actor = {}) {
  const [won] = ok(await supabaseAdmin.from('IdentityAuditLog').update({ ...actor, metadata: { ...metadata, state: 'ended' } })
    .eq('id', recordId(subscriptionId)).eq('metadata->>state', 'begun').select('id, actor_user_id, target_id, metadata'));
  const record = won || await recordOf(subscriptionId);
  return { record: record.metadata.told ? record : await finish(record), won: Boolean(won) };
}

/**
 * @param {(what: { reason: string, at_stripe: boolean }) => void} writeDown  for the admins' log, by the press that ended it
 */
async function end({ id, subscriptionId, adminId, reason }, writeDown) {
  const membership = ok(await supabaseAdmin.from('PersonaMembership').select(MEMBERSHIP)
    .eq('id', id).eq('stripe_subscription_id', subscriptionId).maybeSingle());
  let record = await recordOf(subscriptionId);
  if (!membership) throw fail(404, 'NOT_FOUND', "This membership isn't there any more.");
  const accountId = membership.persona && await leaving.accountOf(membership.persona);
  if (!record || record.metadata.state === 'begun') {
    // By them, by Stripe or by a block, since the page was read.
    if (!leaving.isPaid(membership)) throw fail(409, 'OVER', 'This membership is over already.');
    const row = {
      actor_user_id: adminId,
      target_user_id: membership.user_id,
      persona_id: membership.persona_id,
      action: ACTION,
      target_type: 'PersonaMembership',
      target_id: membership.id,
      metadata: {
        state: 'begun', subscription_id: subscriptionId, at: new Date().toISOString(), reason,
        price_cents: membership.tier?.price_cents ?? null, interval: membership.tier?.billing_interval || null,
      },
    };
    const { error } = await supabaseAdmin.from('IdentityAuditLog').insert({ id: recordId(subscriptionId), ...row });
    if (error && error.code !== '23505') throw error;
    if (error) ok(await supabaseAdmin.from('IdentityAuditLog').update(row).eq('id', recordId(subscriptionId)).eq('metadata->>state', 'begun'));
    const there = await endAtStripe(membership, accountId);
    const done = await settle(subscriptionId, { ...row.metadata, ...there }, { actor_user_id: adminId });
    record = done.record;
    if (done.won) writeDown({ reason, at_stripe: there.at_stripe });
  } else if (!record.metadata.told) {
    record = await finish(record);
  }
  const after = ok(await supabaseAdmin.from('PersonaMembership').select(MEMBERSHIP).eq('id', id).maybeSingle());
  return shown(after || membership, accountId, record.metadata.at_stripe, record);
}

/**
 * Stripe says that a subscription is over. True when staff ended it by hand: the member reads that once, and gets no second message.
 * An end that had no answer and worked after all is finished here.
 */
async function onStripeEnd(subscription) {
  const record = await recordOf(subscription.id);
  if (!record) return false;
  const { state, at, told } = record.metadata;
  if (state === 'begun') {
    const endedAt = (subscription.canceled_at || subscription.ended_at || 0) * 1000;
    if (Math.abs(endedAt - Date.parse(at)) > SAME_END_MS) return false;
    await settle(subscription.id, { ...record.metadata, at_stripe: true });
  } else if (!told) {
    await finish(record);
  }
  return true;
}

module.exports = { find, end, onStripeEnd };
