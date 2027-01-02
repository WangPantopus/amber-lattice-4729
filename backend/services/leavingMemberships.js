/**
 * Somebody deletes their account while a paid membership of theirs runs. The subscription lives at Stripe, on the creator's
 * account, and would go on charging their card with no row here to say so. So each is ended there first, at once and with
 * nothing back, and the account isn't deleted until Stripe has said that it is over.
 *
 * Any failure stops the deletion. The next try goes on where it stopped: one that is over at Stripe already counts as done.
 * One that we can't end at all (Stripe refuses, or the creator's account there isn't known) goes to staff: see endedByStaff.
 * One that Stripe has on no account that we know goes to staff too, and the deletion goes on.
 * Whatever stops it from then on, the answer also says which memberships have ended.
 *
 * The same for an earlier membership of somebody who stays, before its subscription's id would be lost: see endEarlier.
 */
const supabaseAdmin = require('../config/supabaseAdmin');
const lifecycle = require('./personaSubscriptionLifecycleService');
const { endedByStripe, noAccess } = lifecycle;
const { getStripeClient } = require('../stripe/getStripeClient');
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
  .select('*, tier:PersonaTier!tier_id(rank, price_cents, billing_interval)', { count: 'exact' }).eq(column, value).not('stripe_subscription_id', 'is', null).order('id').range(from, to));

const accountOf = async (persona) => (await readOne('StripeAccount', 'stripe_account_id', 'user_id', persona.user_id))?.stripe_account_id || null;

/**
 * Over on Stripe's own word, or staff's: nothing else writes 'canceled'. Every other ended row may still run at Stripe, whatever wrote
 * it: a block and a refund end it here also when Stripe's own end failed.
 */
const surelyOver = (m) => m.status === 'canceled';

/** Paid for now. Rank 1 is the free one: who left a paid membership and follows for free still has that subscription's id on the row. */
const isPaid = (m) => !OVER.includes(m.status) && m.tier?.rank !== 1;

/**
 * Whether staff's word that it is over still holds: only while the row hasn't changed since. A payment makes an ended one active again,
 * and a later refund or block ends that here without Stripe's word. The same moment counts as later. (A payment moves only updated_at.)
 */
const holds = (said, m) => Boolean(said) && Math.max(Date.parse(m.updated_at), Date.parse(m.canceled_at || 0)) < Date.parse(said.at);

/**
 * The row here says so once Stripe has. Not if it has a newer subscription meanwhile: that one wasn't ended. `mayRun`: it may charge once
 * more somewhere, and without the paid level that doesn't bring the membership back.
 */
async function close(membership, mayRun = false) {
  const paid = isPaid(membership);
  if (!paid && !mayRun) return;
  const now = new Date().toISOString();
  const free = mayRun && await lifecycle.getTierByRank(membership.persona_id, 1);
  const level = free ? { tier_id: free.id } : { status: 'removed' };
  const { error } = await supabaseAdmin.from('PersonaMembership')
    .update({ ...(paid ? { status: 'expired', canceled_at: now, cancel_at_period_end: false } : {}), ...(mayRun ? level : {}), updated_at: now })
    .eq('id', membership.id).eq('stripe_subscription_id', membership.stripe_subscription_id);
  if (error) throw error;
}

const NOT_ENDED = 'membership_not_ended';
/** Trying again can't help. A 401 is our own key and isn't Stripe's word about this one. */
const isFinal = (err) => nowhere(err) || err.code === 'no_account' || (lifecycle.refused(err) && err.statusCode !== 401);
/** Stripe has it on none of the creator's accounts that we know. */
const nowhere = (err) => err?.code === 'resource_missing';

/**
 * The last word to staff about a subscription: { round, account, no_access, stays, goes_on, said, finished }, or null. `stays`: nobody is deleting an account.
 * `goes_on`: somebody is, and it doesn't wait for this one. `account`: where Stripe refused, if it isn't the creator's present one. `said`: what they then said of it,
 * { at, by, note }, written down before anything is done. `finished`: the member has heard. One that is refused again after that (it
 * was charged after all) is a new round, and everybody hears again.
 */
async function lastNotice(subscriptionId) {
  const { data, error } = await supabaseAdmin.from('Notification').select('id, metadata').eq('type', NOT_ENDED).eq('metadata->>subscription_id', subscriptionId);
  if (error) throw error;
  if (!data.length) return null;
  const round = Math.max(...data.map((one) => one.metadata.round));
  const rows = data.filter((one) => one.metadata.round === round);
  return {
    round, rows, no_access: rows[0].metadata.no_access === true, stays: rows[0].metadata.stays === true,
    goes_on: rows[0].metadata.goes_on === true, account: rows[0].metadata.account || null,
    said: rows.find((one) => one.metadata.said)?.metadata.said || null, finished: rows.some((one) => one.metadata.finished),
  };
}

/** Writes on the notices of this round what has happened since. */
async function noteOn(notice, what) {
  for (const row of notice.rows) {
    Object.assign(row.metadata, what);
    const { error } = await supabaseAdmin.from('Notification').update({ metadata: row.metadata }).eq('id', row.id);
    if (error) throw error;
  }
}

/**
 * Trying again can't help. False when it is over after all: Stripe told us so, or staff said so of one that isn't paid for
 * here and hasn't changed since. Whatever else the row reads, it may still run. So staff hear, once a round, with what Stripe said, and
 * the next try asks Stripe again all the same. It throws when they couldn't be told, so that nobody reads that they know.
 * `err`: why it can't be ended. `stays`: nobody deletes an account (endEarlier).
 */
async function leftToStaff(membership, err, stays = false) {
  const last = await lastNotice(membership.stripe_subscription_id);
  const paid = isPaid(membership);
  if ((!paid && holds(last?.said, membership)) || await endedByStripe(membership.stripe_subscription_id)) return false;
  const closed = noAccess(err);
  const goesOn = nowhere(err) && !stays;
  const at = `subscription ${membership.stripe_subscription_id}${err.account ? `, account ${err.account}` : ''}`;
  let why = `Stripe refused to end it${err.code ? ` (${err.code})` : ''}. End it at Stripe: ${at}.`;
  if (err.code === 'no_account') why = `the creator's Stripe account isn't known here. End it at Stripe: ${at}.`;
  if (nowhere(err)) {
    why = `Stripe doesn't have it on any account of the creator's that we know (${err.asked.join(', ')}), so it was sold on another one. Look for it at Stripe and end it there: subscription ${membership.stripe_subscription_id}.`;
  }
  if (closed) why = `we have no access to the creator's account at Stripe any more. Through Pantopus it can neither be ended nor paid back: only Stripe's support can, ${at}.`;
  const again = last?.finished || (last?.said && !holds(last.said, membership));
  const round = (last?.round || 1) + (again ? 1 : 0);
  // Told before about somebody who stayed, and now they delete their account: the same notice, and they hear the words for that.
  if (last && !again && !stays && last.stays) await noteOn(last, { stays: false, goes_on: goesOn });
  let who = paid ? 'Somebody is deleting their account and still pays for a membership'
    : 'Somebody is deleting their account. A membership of theirs has ended here, but Stripe never told us so, and it may still run there';
  if (stays) who = 'Somebody left a paid membership earlier. It has ended here, but Stripe never told us so, and it may still run there and charge them';
  const then = goesOn ? 'Their account is deleted all the same, so there is nothing to press here.'
    : `Then say so here, and they hear that ${stays ? 'it is over' : 'they can delete their account'}.`;
  // Stripe sends a payment again for about three days. An older one has no other trace than the creator's account.
  const charged = stays ? " Look at all payments since they left, too: one older than three days doesn't reach Pantopus again, so you decide whether it goes back." : '';
  await lifecycle.tellStaff(`membership-not-ended:${membership.stripe_subscription_id}:${round}`, {
    type: NOT_ENDED,
    title: "A membership couldn't be ended",
    body: `${who}: ${why}${charged} ${then}`,
    link: goesOn ? null : `/app/admin/memberships?membership=${membership.id}&subscription=${membership.stripe_subscription_id}`,
    metadata: {
      membership_id: membership.id, subscription_id: membership.stripe_subscription_id, round,
      stripe_status: err.statusCode || null, stripe_code: err.code || null, account: err.account || null, no_access: closed, stays, goes_on: goesOn,
    },
  }, { orThrow: true });
  return true;
}

/** Ends it at Stripe. Null when nothing of it runs any more; else why that can't be done, once staff know. It throws when a new try can help. */
async function endAtStripe(membership, persona, stays = false) {
  let refusal = null;
  await lifecycle.cancelSubscriptionImmediately({ ...membership, persona }).catch((err) => {
    if (!isFinal(err)) throw err;
    refusal = err;
  });
  return refusal && await leftToStaff(membership, refusal, stays) ? refusal : null;
}

/**
 * Their own membership to somebody's Beacon: over at once, nothing back. One that Stripe has on no account that we know doesn't hold the
 * deletion up: staff know, and should it be charged again, Stripe's message about it ends it there and the money goes back (stripeWebhooks).
 * True when it is surely over.
 */
async function endOwn(membership, persona) {
  const refusal = await endAtStripe(membership, persona);
  if (refusal && !nowhere(refusal)) throw Object.assign(refusal, { staffKnow: true });
  await close(membership, Boolean(refusal));
  return !refusal;
}

/**
 * What an earlier membership may have left running (a block or a refund whose end at Stripe failed), before its row goes, is let go or gets
 * another subscription: without its id nothing here would know of it. Not for one that is paid for now.
 * True when nothing of it runs any more. False when we can't end it: staff know, and the id has to stay on the row. Throws when a new try
 * can help, and when staff couldn't be told.
 */
async function endEarlier(membership, creatorId) {
  if (!membership?.stripe_subscription_id || surelyOver(membership)) return true;
  return !await endAtStripe(membership, { user_id: creatorId }, true);
}

/** After one that staff must finish: which of the others they must finish too, as far as it shows without ending them. */
async function alsoLeftToStaff(memberships) {
  const names = [];
  for (const membership of memberships) {
    const persona = await readOne('PublicPersona', 'id, user_id, display_name', 'id', membership.persona_id);
    const accountId = persona && await accountOf(persona);
    let refusal = Object.assign(new Error('The account the membership is billed on is unknown'), { code: 'no_account' });
    if (accountId) {
      refusal = null;
      await getStripeClient().subscriptions.retrieve(membership.stripe_subscription_id, { stripeAccount: accountId }).catch((err) => { refusal = Object.assign(err, { account: accountId }); });
      // One that Stripe doesn't have there stops no deletion.
      if (!refusal || nowhere(refusal) || !isFinal(refusal)) continue;
    }
    if (await leftToStaff(membership, refusal)) names.push(persona?.display_name || 'a Beacon');
  }
  return names;
}

const fail = (statusCode, code, message) => Object.assign(new Error(message), { statusCode, code });
const notThere = () => fail(404, 'NOT_FOUND', "This membership isn't there any more.");

/**
 * The membership a staff notice is about, with its Beacon. Only one that a deletion couldn't end, and only with the subscription the
 * notice names: who joins the same Beacon again keeps the row, and pays for a new one that nobody asked us to end.
 */
async function notEndedOne(id, subscriptionId) {
  const notice = await lastNotice(subscriptionId);
  const membership = notice?.rows[0].metadata.membership_id === id
    ? await readOne('PersonaMembership', '*, tier:PersonaTier!tier_id(rank, price_cents, billing_interval)', 'id', id) : null;
  if (!membership || membership.stripe_subscription_id !== subscriptionId) throw notThere();
  const persona = await readOne('PublicPersona', 'id, user_id, display_name', 'id', membership.persona_id);
  return { membership, persona, accountId: notice.account || (persona && await accountOf(persona)), notice, over: surelyOver(membership) || (!isPaid(membership) && holds(notice.said, membership)) };
}

/** What staff read of it: never who the member is. */
async function forStaff(id, subscriptionId) {
  const { membership, persona, accountId, notice, over } = await notEndedOne(id, subscriptionId);
  return {
    id, name: persona?.display_name || 'a Beacon', paid: membership.tier?.rank !== 1 && (isPaid(membership) || surelyOver(membership)), price_cents: membership.tier?.price_cents ?? null, interval: membership.tier?.billing_interval || null,
    subscription_id: subscriptionId, account_id: accountId || null, no_access: notice.no_access, stays: notice.stays, over, told: notice.finished,
  };
}

/**
 * Null once it is over at Stripe, ended now if need be. Else why we can't say so: Stripe lets us neither end nor read it, or doesn't have it
 * on any account that we know. It throws while it runs there, and without an answer.
 */
async function refusedAtStripe(membership, persona) {
  let refusal;
  try {
    await lifecycle.cancelSubscriptionImmediately({ ...membership, persona });
    return null;
  } catch (err) {
    if (!isFinal(err)) throw err;
    refusal = err;
  }
  if (!refusal.account || nowhere(refusal)) return refusal;
  let subscription;
  try {
    subscription = await getStripeClient().subscriptions.retrieve(membership.stripe_subscription_id, { stripeAccount: refusal.account });
  } catch (err) {
    if (!isFinal(err)) throw err;
    return refusal;
  }
  if (['canceled', 'incomplete_expired'].includes(subscription.status)) return null;
  throw fail(409, 'STILL_RUNNING', 'Stripe says that this membership still runs. End it at Stripe first, then press the button again.');
}

/** Another membership of theirs waits for staff. */
async function othersWait(userId, membershipId) {
  for (const other of await withSubscription('user_id', userId)) {
    if (other.id === membershipId || surelyOver(other)) continue;
    const notice = await lastNotice(other.stripe_subscription_id);
    if (notice && !notice.finished && !notice.goes_on && (isPaid(other) || !holds(notice.said, other))) return true;
  }
  return false;
}

/**
 * Staff say that it is over. Stripe is asked to end it once more; only when it lets us neither end nor read it, doesn't have it, or the
 * account isn't known, does their word count, with how they know. Pressed again after a stop, it goes on where it stopped.
 * @param {(what: { by: string, note: string | null }) => void} writeDown  `by`: 'stripe', 'staff' (their word) or 'over_before'
 */
async function endedByStaff(id, subscriptionId, note, writeDown) {
  const { membership, persona, notice, over } = await notEndedOne(id, subscriptionId);
  if (notice.finished) {
    if (over) return forStaff(id, subscriptionId);
    throw fail(409, 'FINISHED', "This was finished before, and they have the membership again. You get a new notice if it can't be ended the next time.");
  }
  let by = 'over_before';
  if (!over) {
    by = await refusedAtStripe({ ...membership, sold_on: notice.account }, persona) ? 'staff' : 'stripe';
    if (by === 'staff' && !note) throw fail(409, 'NOTE_NEEDED', "We can't end it at Stripe. Say how you know that nobody is charged for it any more.");
  }
  const now = new Date().toISOString();
  if (!over || !notice.said) await noteOn(notice, { said: { at: now, by, note: note || null } });
  if (!over && isPaid(membership)) {
    const { data, error } = await supabaseAdmin.from('PersonaMembership')
      .update({ status: 'canceled', canceled_at: now, cancel_at_period_end: false, updated_at: now })
      .eq('id', id).eq('stripe_subscription_id', subscriptionId).select('id');
    if (error) throw error;
    if (!data.length) throw notThere();
  }
  const { said } = notice.rows[0].metadata;
  writeDown({ by: said.by, note: said.note });
  let next = 'Nothing more is charged for it.';
  if (!notice.stays) {
    next = await othersWait(membership.user_id, id)
      ? 'Another membership still has to end before you can delete your account. We tell you when it has.' : 'You can delete your account now.';
  }
  await require('./notificationService').createNotification({
    userId: membership.user_id,
    type: 'membership_ended',
    title: `Your ${notice.stays ? 'earlier ' : ''}membership with ${persona?.display_name || 'a Beacon'} has ended`,
    body: next,
    link: notice.stays ? null : '/app/profile/settings',
    metadata: {},
    context: 'personal',
    idempotencyKey: `membership-ended-by-staff:${subscriptionId}:${notice.round}`,
    orThrow: true,
  });
  await noteOn(notice, { finished: true });
  return forStaff(id, subscriptionId);
}

/**
 * Before the deletion changes anything. Throws with `reply` when one can't be ended; those already ended stay ended.
 * @param {(sentence: string, sure: boolean) => void} ended  called for each one that has ended, with what the person is told
 */
async function endAll(userId, ended) {
  const own = await withSubscription('user_id', userId).catch((err) => { throw notEnded('your memberships', err); });
  const left = own.filter((membership) => !surelyOver(membership));
  for (const [at, membership] of left.entries()) {
    let persona = null;
    let sure = true;
    try {
      persona = await readOne('PublicPersona', 'id, user_id, display_name', 'id', membership.persona_id);
      sure = await endOwn(membership, persona);
    } catch (err) {
      const also = err?.staffKnow ? await alsoLeftToStaff(left.slice(at + 1)).catch(() => []) : [];
      if (also.length) throw notEnded(`your memberships with ${[persona?.display_name || 'a Beacon', ...also].join(' and ')}`, err);
      throw notEnded(persona?.display_name ? `your ${isPaid(membership) ? '' : 'earlier '}membership with ${persona.display_name}` : 'one of your memberships', err);
    }
    // One that isn't surely over is said at every try: the last email takes it from here.
    if (isPaid(membership) || !sure) ended(`Your membership with ${persona?.display_name || 'a Beacon'} has ended.${sure ? '' : " If you're still charged for it, write to our support."}`, sure);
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

module.exports = { endAll, endEarlier, anyRunning, notices, forStaff, endedByStaff };
