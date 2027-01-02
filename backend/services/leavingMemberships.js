/**
 * Somebody deletes their account while a paid membership of theirs runs. The subscription lives at Stripe, on the creator's
 * account, and would go on charging their card with no row here to say so. So each is ended there first, at once and with
 * nothing back, and the account isn't deleted until Stripe has said that it is over.
 *
 * Any failure stops the deletion. The next try goes on where it stopped: one that is over at Stripe already counts as done.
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
  reply: {
    error: `We couldn't end ${whose} yet. Nothing was deleted. Please try again.`,
    code: 'MEMBERSHIP_NOT_ENDED',
  },
});

const withSubscription = (column, value) => readAllRows((from, to) => supabaseAdmin.from('PersonaMembership')
  .select('*', { count: 'exact' }).eq(column, value).not('stripe_subscription_id', 'is', null).order('id').range(from, to));

const accountOf = async (persona) => (await readOne('StripeAccount', 'stripe_account_id', 'user_id', persona.user_id))?.stripe_account_id || null;

/** Nothing is left at Stripe to end: 'canceled' is only ever written on Stripe's word, and another one ran to the end of its period. */
const surelyOver = (m) => m.status === 'canceled' || (OVER.includes(m.status)
  && Boolean(m.canceled_at && m.current_period_end) && Date.parse(m.canceled_at) >= Date.parse(m.current_period_end));

/** The row here says so once Stripe has. */
async function close(membership) {
  if (OVER.includes(membership.status)) return;
  const now = new Date().toISOString();
  const { error } = await supabaseAdmin.from('PersonaMembership')
    .update({ status: 'expired', canceled_at: now, cancel_at_period_end: false, updated_at: now }).eq('id', membership.id);
  if (error) throw error;
}

/** Trying again can't help: staff hear, once. */
const tellStaffNotEnded = (membership, why) => lifecycle.tellStaff(`membership-not-ended:${membership.stripe_subscription_id}`, {
  type: 'membership_not_ended',
  title: "A membership couldn't be ended",
  body: `Somebody is deleting their account, and ${why}. Until it is ended their account stays. At Stripe: subscription ${membership.stripe_subscription_id}.`,
  metadata: { membership_id: membership.id },
});

/** Their own membership to somebody's Beacon: over at once, nothing back. */
async function endOwn(membership, persona) {
  if (!persona || !(await accountOf(persona))) {
    await tellStaffNotEnded(membership, "the creator's Stripe account isn't known here");
    throw new Error('The account the membership is billed on is unknown');
  }
  try {
    await lifecycle.cancelSubscriptionImmediately({ ...membership, persona });
  } catch (err) {
    if (lifecycle.refused(err)) await tellStaffNotEnded(membership, 'Stripe refused to end it, for example because the creator has disconnected their Stripe account');
    throw err;
  }
  await close(membership);
}

/**
 * Before the deletion changes anything. Throws with `reply` when one can't be ended; those already ended stay ended.
 * @returns {Promise<number>} how many were ended
 */
async function endAll(userId) {
  const own = await withSubscription('user_id', userId).catch((err) => { throw notEnded('your memberships', err); });
  const left = own.filter((membership) => !surelyOver(membership));
  for (const membership of left) {
    let persona = null;
    try {
      persona = await readOne('PublicPersona', 'id, user_id, display_name', 'id', membership.persona_id);
      await endOwn(membership, persona);
    } catch (err) {
      throw notEnded(persona?.display_name ? `your membership to ${persona.display_name}` : 'one of your memberships', err);
    }
  }
  return left.length;
}

/** One that began while the deletion ran (a checkout paid just now), right before the account goes. */
async function anyRunning(userId) {
  return (await withSubscription('user_id', userId)).some((m) => !OVER.includes(m.status));
}

/** What the person reads before they press delete: one sentence for each membership that ends. */
async function notices(userId) {
  const running = (await withSubscription('user_id', userId)).filter((m) => !OVER.includes(m.status));
  return Promise.all(running.map(async (membership) => {
    const [persona, tier] = await Promise.all([
      readOne('PublicPersona', 'display_name', 'id', membership.persona_id),
      membership.tier_id ? readOne('PersonaTier', 'billing_interval', 'id', membership.tier_id) : null,
    ]);
    return `Your membership with ${persona?.display_name || 'a Beacon'} ends today. The rest of the ${tier?.billing_interval === 'year' ? 'year' : 'month'} isn't paid back.`;
  }));
}

module.exports = { endAll, anyRunning, notices };
