/**
 * Somebody deletes their account while a paid membership of theirs runs. The subscription lives at Stripe, on the creator's
 * account, and would go on charging their card with no row here to say so. So each is ended there first, at once and with
 * nothing back, and the account isn't deleted until Stripe has said that it is over.
 *
 * Any failure stops the deletion. The next try goes on where it stopped: one that is over at Stripe already counts as done.
 * One that we can't end at all (Stripe refuses, or the creator's account there isn't known) goes to staff: see endedByStaff.
 * Whatever stops it from then on, the answer also says which memberships have ended.
 */
const supabaseAdmin = require('../config/supabaseAdmin');
const lifecycle = require('./personaSubscriptionLifecycleService');
const { readAllRows } = require('./businessMoney/shared');

/** A membership that is over here. Its subscription may still run: a block writes this also when Stripe gave no answer. */
const OVER = ['canceled', 'expired', 'blocked', 'removed'];

const readOne = async (table, columns, key, value) => {
  const { data, error } = await supabaseAdmin.from(table).select(columns).eq(key, value).maybeSingle();
  if (error) throw error;
  return data;
};

/** What is stopped when a subscription can't be ended: `reply` is the answer, true only before the deletion changes anything. */
const notEnded = (whose, cause) => Object.assign(new Error('A membership could not be ended'), {
  cause,
  status: cause?.staffKnow ? 409 : 503,
  reply: {
    error: cause?.staffKnow
      ? `We couldn't end ${whose}. Nothing was deleted. Our staff know. Contact support, and we finish it with you.`
      : `We couldn't end ${whose} yet. Nothing was deleted. Please try again: we go on from where it stopped.`,
    code: 'MEMBERSHIP_NOT_ENDED',
  },
});

const withSubscription = (column, value) => readAllRows((from, to) => supabaseAdmin.from('PersonaMembership')
  .select('*, tier:PersonaTier!tier_id(price_cents, billing_interval)', { count: 'exact' }).eq(column, value).not('stripe_subscription_id', 'is', null).order('id').range(from, to));

const accountOf = async (persona) => (await readOne('StripeAccount', 'stripe_account_id', 'user_id', persona.user_id))?.stripe_account_id || null;

/** Nothing is left at Stripe to end: 'canceled' is only ever written on Stripe's word, and another one ran to the end of its period. */
const surelyOver = (m) => m.status === 'canceled' || (OVER.includes(m.status)
  && Boolean(m.canceled_at && m.current_period_end) && Date.parse(m.canceled_at) >= Date.parse(m.current_period_end));

/** Paid for now. Who left a paid membership and follows for free still has that subscription's id on the row. */
const isPaid = (m) => !OVER.includes(m.status) && m.tier?.price_cents !== 0;

/** The row here says so once Stripe has. */
async function close(membership) {
  if (!isPaid(membership)) return;
  const now = new Date().toISOString();
  const { error } = await supabaseAdmin.from('PersonaMembership')
    .update({ status: 'expired', canceled_at: now, cancel_at_period_end: false, updated_at: now }).eq('id', membership.id);
  if (error) throw error;
}

const NOT_ENDED = 'membership_not_ended';
/** Stripe's answer once the creator's account there is closed to us: nothing on it can be ended or given back through Pantopus. */
const noAccess = (err) => err.statusCode === 403 || err.code === 'account_invalid';
/** Trying again can't help. A 401 is our own key and isn't Stripe's word about this one. */
const isFinal = (err) => lifecycle.refused(err) && err.statusCode !== 401;

/**
 * Staff hear, once, with what Stripe said; the next try asks Stripe again all the same. It throws when they couldn't be told, so that
 * nobody reads that they know. `err`: Stripe's refusal, or none when the creator's account isn't known here.
 */
async function leaveToStaff(membership, accountId, err = null) {
  const closed = Boolean(err && noAccess(err));
  const at = `subscription ${membership.stripe_subscription_id}${accountId ? `, account ${accountId}` : ''}`;
  let why = `Stripe refused to end it${err?.code ? ` (${err.code})` : ''}. End it at Stripe: ${at}.`;
  if (!err) why = `the creator's Stripe account isn't known here. End it at Stripe: ${at}.`;
  if (closed) why = `we have no access to the creator's account at Stripe any more. Through Pantopus it can neither be ended nor paid back: only the creator or Stripe's support can, ${at}.`;
  await lifecycle.tellStaff(`membership-not-ended:${membership.stripe_subscription_id}`, {
    type: NOT_ENDED,
    title: "A membership couldn't be ended",
    body: `Somebody is deleting their account and still pays for a membership: ${why} Then say so here, and they hear that they can delete their account.`,
    link: `/app/admin/memberships?membership=${membership.id}`,
    metadata: { membership_id: membership.id, stripe_status: err?.statusCode || null, stripe_code: err?.code || null, no_access: closed },
  }, { orThrow: true });
  throw Object.assign(err || new Error('The account the membership is billed on is unknown'), { staffKnow: true });
}

/** Their own membership to somebody's Beacon: over at once, nothing back. */
async function endOwn(membership, persona) {
  const accountId = persona && await accountOf(persona);
  if (!accountId) await leaveToStaff(membership, null);
  try {
    await lifecycle.cancelSubscriptionImmediately({ ...membership, persona });
  } catch (err) {
    if (isFinal(err)) await leaveToStaff(membership, accountId, err);
    throw err;
  }
  await close(membership);
}

const fail = (statusCode, code, message) => Object.assign(new Error(message), { statusCode, code });

/** The membership a staff notice is about, with its Beacon. Only one that a deletion couldn't end: staff end no other. */
async function notEndedOne(id) {
  const { data: notices, error } = await supabaseAdmin.from('Notification').select('metadata').eq('type', NOT_ENDED).eq('metadata->>membership_id', id).limit(1);
  if (error) throw error;
  const membership = notices?.length ? await readOne('PersonaMembership', '*, tier:PersonaTier!tier_id(price_cents, billing_interval)', 'id', id) : null;
  if (!membership) throw fail(404, 'NOT_FOUND', "This membership isn't there any more.");
  const persona = await readOne('PublicPersona', 'id, user_id, display_name', 'id', membership.persona_id);
  return { membership, persona, accountId: persona && await accountOf(persona), noAccess: notices[0].metadata.no_access === true };
}

/** What staff read of it: never who the member is. */
async function forStaff(id) {
  const { membership, persona, accountId, noAccess: closed } = await notEndedOne(id);
  return {
    id, name: persona?.display_name || 'a Beacon', price_cents: membership.tier?.price_cents ?? null, interval: membership.tier?.billing_interval || null,
    subscription_id: membership.stripe_subscription_id, account_id: accountId || null, no_access: closed, over: surelyOver(membership),
  };
}

/**
 * Staff say that it is over. Stripe is asked to end it once more; only when it refuses, or the account isn't known, does their word
 * count, with how they know. The member hears that they can delete their account now.
 */
async function endedByStaff(id, note) {
  const { membership, persona, accountId } = await notEndedOne(id);
  if (!surelyOver(membership)) {
    let ended = false;
    if (accountId) {
      ended = await lifecycle.cancelSubscriptionImmediately({ ...membership, persona }).then(() => true, (err) => {
        if (isFinal(err)) return false;
        throw err;
      });
    }
    if (!ended && !note) throw fail(409, 'NOTE_NEEDED', "Stripe doesn't let us end it. Say how you know that nobody is charged for it any more.");
    const now = new Date().toISOString();
    const { error } = await supabaseAdmin.from('PersonaMembership')
      .update({ status: 'canceled', canceled_at: now, cancel_at_period_end: false, updated_at: now }).eq('id', id);
    if (error) throw error;
  }
  await require('./notificationService').createNotification({
    userId: membership.user_id,
    type: 'membership_ended',
    title: `Your membership with ${persona?.display_name || 'a Beacon'} has ended`,
    body: 'You can delete your account now.',
    link: '/app/profile/settings',
    metadata: {},
    context: 'personal',
    idempotencyKey: `membership-ended-by-staff:${membership.stripe_subscription_id}`,
    orThrow: true,
  });
  return forStaff(id);
}

/**
 * Before the deletion changes anything. Throws with `reply` when one can't be ended; those already ended stay ended.
 * @param {(sentence: string) => void} ended  called for each one that has ended, with what the person is told
 */
async function endAll(userId, ended) {
  const own = await withSubscription('user_id', userId).catch((err) => { throw notEnded('your memberships', err); });
  const left = own.filter((membership) => !surelyOver(membership));
  for (const membership of left) {
    let persona = null;
    try {
      persona = await readOne('PublicPersona', 'id, user_id, display_name', 'id', membership.persona_id);
      await endOwn(membership, persona);
    } catch (err) {
      throw notEnded(persona?.display_name ? `your membership with ${persona.display_name}` : 'one of your memberships', err);
    }
    if (isPaid(membership)) ended(`Your membership with ${persona.display_name || 'a Beacon'} has ended.`);
  }
}

/** One that began while the deletion ran (a checkout paid just now), right before the account goes. */
async function anyRunning(userId) {
  return (await withSubscription('user_id', userId)).some(isPaid);
}

/** What the person reads before they press delete: one sentence for each membership that ends. */
async function notices(userId) {
  const running = (await withSubscription('user_id', userId)).filter(isPaid);
  return Promise.all(running.map(async ({ persona_id: personaId, tier }) => {
    const persona = await readOne('PublicPersona', 'display_name', 'id', personaId);
    return `Your membership with ${persona?.display_name || 'a Beacon'} ends today. The rest of the ${tier?.billing_interval === 'year' ? 'year' : 'month'} isn't paid back.`;
  }));
}

module.exports = { endAll, anyRunning, notices, forStaff, endedByStaff };
