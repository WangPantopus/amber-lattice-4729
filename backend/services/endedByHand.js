/**
 * Staff end somebody's paid membership by hand, for a reason they write down. Nothing is given back by it.
 *
 * Stripe first, then ours. Where Stripe doesn't let us reach the subscription, only ours ends, and staff read that Stripe may still charge
 * there. No answer changes nothing here.
 *
 * Written down in "IdentityAuditLog" (action below), which only the server reads: who, why, when, and how far it got. Its id comes from the
 * subscription, so there is one for each: 'begun' → 'ended' (one press wins) → finished. A press after a stop, or Stripe's own message that
 * the subscription is over, goes on from there. 'over_before': it ended otherwise after all, and whoever ended it told them.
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
const over = () => fail(409, 'OVER', 'This membership is over already.');
const recordId = (subscriptionId) => idFrom('membership ended by staff', subscriptionId);
const recordOf = async (subscriptionId) => ok(await supabaseAdmin.from('IdentityAuditLog')
  .select('id, actor_user_id, target_id, metadata').eq('id', recordId(subscriptionId)).maybeSingle());
/** Whether an end at this moment came from one of the presses. The first one counts too: it may have worked without an answer. */
const ours = (at, { presses }) => presses.some((press) => Math.abs(Date.parse(at) - Date.parse(press)) <= SAME_END_MS);
/** When it was over. Who had asked to cancel at the end of a period has an earlier day in canceled_at. */
const endedAt = ({ ended_at: ended, canceled_at: canceled }) => new Date((ended || canceled || Date.now() / 1000) * 1000).toISOString();
const dayOf = (iso) => new Date(iso).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'America/Los_Angeles' });

/** What staff read: the member by the name they have on this Beacon and their number at Stripe, never by their account. */
function shown(membership, accountId, reachable, record) {
  const ended = record?.metadata.state === 'ended' ? record.metadata : null;
  const runs = leaving.isPaid(membership);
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
    runs,
    // A press that stopped half way, and it is over since: one more press finishes it.
    unfinished: !runs && record?.metadata.state === 'begun',
    // Asked before the press. null: Stripe gave no answer just now.
    reachable,
    ended: ended && { at: ended.at, reason: ended.reason, at_stripe: ended.at_stripe, why: ended.why || null, finished: ended.finished === true, told: ended.told || null },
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
 * The memberships behind a number of Stripe's: a creator's account (all that are paid for now, and those ended by hand that aren't finished
 * yet), a customer or a subscription.
 * { memberships, more }: `more` when there are too many to show, so that staff ask with the customer's number.
 */
async function find(number) {
  let halfDone = [];
  let query = supabaseAdmin.from('PersonaMembership').select(MEMBERSHIP).not('stripe_subscription_id', 'is', null);
  if (number.startsWith('acct_')) {
    const account = ok(await supabaseAdmin.from('StripeAccount').select('user_id').eq('stripe_account_id', number).maybeSingle());
    const personas = account ? ok(await supabaseAdmin.from('PublicPersona').select('id').eq('user_id', account.user_id)) : [];
    if (!personas.length) return { memberships: [], more: false };
    const ids = personas.map((one) => one.id);
    query = query.in('persona_id', ids).not('status', 'in', `(${leaving.OVER.join(',')})`);
    const open = ok(await supabaseAdmin.from('IdentityAuditLog').select('id, target_id').eq('action', ACTION).in('persona_id', ids)
      .in('metadata->>state', ['begun', 'ended']).is('metadata->>finished', null).limit(MOST));
    if (open.length) {
      halfDone = ok(await supabaseAdmin.from('PersonaMembership').select(MEMBERSHIP).in('id', open.map((one) => one.target_id)))
        .filter((one) => !leaving.isPaid(one) && open.some((record) => record.id === recordId(one.stripe_subscription_id)));
    }
  } else {
    query = query.eq(number.startsWith('cus_') ? 'stripe_customer_id' : 'stripe_subscription_id', number);
  }
  const rows = ok(await query.order('joined_at', { ascending: false }).order('id').limit(MOST + 1));
  const some = [...halfDone, ...rows.slice(0, MOST).filter((one) => !number.startsWith('acct_') || leaving.isPaid(one))];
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

/** What a refusal means here, or null when it says nothing about our reach. Over by what Stripe told us earlier counts as its word. */
async function outOfReach(err, subscriptionId) {
  if (err.nowhere || err.code === 'no_account') {
    const told = await lifecycle.endedByStripe(subscriptionId);
    return told ? { at_stripe: true, at: endedAt(told) } : { at_stripe: false, why: err.nowhere ? 'not_there' : 'no_account' };
  }
  return lifecycle.noAccess(err) ? noAccess() : null;
}

/**
 * How it is at Stripe, on any account of the creator's that we know. Over since `at`: { at_stripe: true, at }. Out of our reach:
 * { at_stripe: false, why }. null: it runs. Throws without an answer.
 */
async function atStripe(membership) {
  const id = membership.stripe_subscription_id;
  try {
    const { answer: now } = await lifecycle.onItsAccount(membership, (on) => getStripeClient().subscriptions.retrieve(id, on));
    return OVER_AT_STRIPE.includes(now.status) ? { at_stripe: true, at: endedAt(now) } : null;
  } catch (err) {
    const why = await outOfReach(err, id);
    if (!why) throw err;
    return why;
  }
}

/** The same once it is ended there. Throws when it still runs, too. */
async function endAtStripe(membership) {
  const before = await atStripe(membership);
  if (before) return before;
  const refusal = await leaving.refusedAtStripe(membership, membership.persona);
  if (!refusal) return { at_stripe: true, at: new Date().toISOString() };
  return await outOfReach(refusal, membership.stripe_subscription_id) || noAccess();
}

/** What is left to do once the end is written down: our row, and the two who hear of it. Every step can be done again. */
async function finish(record) {
  const { subscription_id: subscriptionId, at, at_stripe: atStripe } = record.metadata;
  const membership = ok(await supabaseAdmin.from('PersonaMembership').select(MEMBERSHIP)
    .eq('id', record.target_id).eq('stripe_subscription_id', subscriptionId).maybeSingle());
  let told = null;
  if (membership) {
    if (leaving.isPaid(membership)) {
      let closed = { status: 'canceled' };
      if (!atStripe) {
        // It may charge once more there. Without the paid level, that charge doesn't bring the membership back (as after a block).
        const free = await lifecycle.getTierByRank(membership.persona_id, 1);
        closed = free ? { status: 'expired', tier_id: free.id } : { status: 'removed' };
      }
      ok(await supabaseAdmin.from('PersonaMembership')
        .update({ ...closed, canceled_at: at, cancel_at_period_end: false, updated_at: new Date().toISOString() })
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
    told = 'member';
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
      told = 'both';
    }
  }
  const metadata = { ...record.metadata, finished: true, told: record.metadata.told || told };
  ok(await supabaseAdmin.from('IdentityAuditLog').update({ metadata }).eq('id', record.id));
  return { ...record, metadata };
}

/** One press, or Stripe's message, makes 'ended' of 'begun'. Whoever was slower goes on with what the quicker one wrote. */
async function settle(subscriptionId, metadata, actor = {}) {
  const [won] = ok(await supabaseAdmin.from('IdentityAuditLog').update({ ...actor, metadata: { ...metadata, state: 'ended' } })
    .eq('id', recordId(subscriptionId)).eq('metadata->>state', 'begun').select('id, actor_user_id, target_id, metadata'));
  const record = won || await recordOf(subscriptionId);
  if (record.metadata.state !== 'ended') throw over();
  return { record: record.metadata.finished ? record : await finish(record), won: Boolean(won) };
}

/** It ended otherwise: no press waits for it any more. */
const overBefore = async (record) => ok(await supabaseAdmin.from('IdentityAuditLog').update({ metadata: { ...record.metadata, state: 'over_before' } })
  .eq('id', record.id).eq('metadata->>state', 'begun').select('id'));

/** A press is written down before Stripe is asked. One after a stop keeps the time of those before. */
async function begin(membership, { subscriptionId, adminId, reason }, before) {
  const now = new Date().toISOString();
  const row = {
    actor_user_id: adminId,
    target_user_id: membership.user_id,
    persona_id: membership.persona_id,
    action: ACTION,
    target_type: 'PersonaMembership',
    target_id: membership.id,
  };
  const metadata = {
    state: 'begun', subscription_id: subscriptionId, presses: [now], reason,
    price_cents: membership.tier?.price_cents ?? null, interval: membership.tier?.billing_interval || null,
  };
  if (!before) {
    const { error } = await supabaseAdmin.from('IdentityAuditLog').insert({ id: recordId(subscriptionId), ...row, metadata });
    if (!error) return metadata;
    if (error.code !== '23505') throw error;
  }
  // The first, the last ones and this one: any of them may have worked without an answer.
  const [first, ...later] = (before || await recordOf(subscriptionId)).metadata.presses;
  const presses = [first, ...later.slice(-8), now];
  ok(await supabaseAdmin.from('IdentityAuditLog').update({ ...row, metadata: { ...metadata, presses } })
    .eq('id', recordId(subscriptionId)).neq('metadata->>state', 'ended'));
  return { ...metadata, presses };
}

/** What is written down or sent once Stripe has answered: when that fails, the press didn't change nothing (`goesOn`: what staff read). */
const afterStripe = (atStripeToo, work) => work().catch((err) => {
  throw Object.assign(err, { goesOn: `${atStripeToo ? 'It has ended at Stripe, but not' : 'Not'} everything here is done yet. Please press again in a few minutes: it goes on from there.` });
});

/**
 * @param {(what: { at_stripe: boolean }) => void} writeDown  for the admins' log, by the press that ended it. Never the reason: that stays in the record.
 */
async function end({ id, subscriptionId, adminId, reason }, writeDown) {
  const membership = ok(await supabaseAdmin.from('PersonaMembership').select(MEMBERSHIP)
    .eq('id', id).eq('stripe_subscription_id', subscriptionId).maybeSingle());
  let record = await recordOf(subscriptionId);
  if (!membership) throw fail(404, 'NOT_FOUND', "This membership isn't there any more.");
  const accountId = membership.persona && await leaving.accountOf(membership.persona);
  const paid = leaving.isPaid(membership);
  if (record?.metadata.state === 'ended') {
    // Paid for again: a late message of Stripe's wrote that. The row closes once more, and nobody hears twice.
    if (!record.metadata.finished || paid) record = await afterStripe(record.metadata.at_stripe, () => finish(record));
  } else {
    let metadata = record?.metadata;
    let there;
    if (paid) {
      metadata = await begin(membership, { subscriptionId, adminId, reason }, record);
      there = await endAtStripe(membership);
    } else {
      // By them, by Stripe or by a block, since the page was read. Or by a press that stopped half way: then this one finishes it.
      if (metadata?.state !== 'begun') throw over();
      there = await atStripe(membership);
      if (!there?.at_stripe) throw over();
      if (!ours(there.at, metadata)) { await overBefore(record); throw over(); }
    }
    const done = await afterStripe(there.at_stripe, () => settle(subscriptionId, { ...metadata, at: new Date().toISOString(), ...there }, { actor_user_id: adminId }));
    record = done.record;
    if (done.won) writeDown({ at_stripe: there.at_stripe });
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
  const { state, finished } = record?.metadata || {};
  if (state === 'begun' && ours(endedAt(subscription), record.metadata)) {
    await settle(subscription.id, { ...record.metadata, at_stripe: true, at: endedAt(subscription) });
    return true;
  }
  if (state === 'begun') await overBefore(record);
  if (state === 'ended' && !finished) await finish(record);
  return state === 'ended';
}

/** Ended by hand: what Stripe still sends about it, late, mustn't give the membership back. */
const isEnded = async (subscriptionId) => (await recordOf(subscriptionId))?.metadata.state === 'ended';

module.exports = { find, end, onStripeEnd, isEnded };
