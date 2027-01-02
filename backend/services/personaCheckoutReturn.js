/**
 * The payment page (Stripe Checkout) of a paid membership, kept in sight until it is paid or closed.
 *
 * A membership begins with Stripe's message `customer.subscription.created`. If that message is lost, the person has paid and has no
 * membership, and could pay a second time. So each page is written down before it is made, and is looked at again:
 *   - before another page is made (`pageFor`): one that is paid counts, one that is open is given again or closed;
 *   - when the person comes back (`foundOnReturn`): a short look, and the answer as before when Stripe is slow.
 * Whether they are a member is read from the SUBSCRIPTION. A page stays "complete" after a refund, a block or the end.
 *
 * Written down in "IdentityAuditLog" (action below), which only the server reads: what is sold, on which account, and the page's number.
 * Never its address, and the number alone opens nothing.
 */
const supabaseAdmin = require('../config/supabaseAdmin');
const logger = require('../utils/logger');
const { getStripeClient } = require('../stripe/getStripeClient');
const shapes = require('../stripe/subscriptionShapes');

const ACTION = 'persona_membership.checkout';
/** Recorded here and not by Stripe's message: the only trace of it once its row is gone. Read by the webhook (tellStaffEndedUnrecorded). */
const RECORDED = 'persona_membership.recorded_on_return';
// More than the month a payment is for: who paid and comes back later than that hasn't paid twice for the same one.
const LOOK_BACK_MS = 35 * 24 * 60 * 60 * 1000;
// Stripe keeps an idempotency key for at least a day, and a page lives for a day.
const SAME_PAGE_MS = 20 * 60 * 60 * 1000;
// Longer than one request can take to make a page: what is older was left half done.
const BEING_MADE_MS = 2 * 60 * 1000;
const ON_RETURN_MS = 2000;
const ROUNDS = 4;
const RUNS = ['active', 'trialing', 'past_due'];
const OVER = ['canceled', 'incomplete_expired'];
const ENDED_HERE = ['expired', 'canceled', 'removed', 'blocked'];
/** Rank 1 is free: who left a paid membership and follows for free still has the old subscription's id on the row. */
const isPaid = (m) => Boolean(m) && !ENDED_HERE.includes(m.status) && m.tier?.rank !== 1;

/** Nobody can say whether they paid already: no new page, because they may have. */
function unclear(why, err) {
  logger.warn('persona.checkout.unclear', { why, error: err?.message });
  return Object.assign(new Error('The last payment could not be checked'), { code: 'checkout_unclear' });
}

const optsOf = (row) => ({ stripeAccount: row.metadata.stripe_account_id, timeout: 8000, maxNetworkRetries: 1 });
const numberOf = (row) => row.metadata.checkout_session_id || null;
const ageOf = (row) => Date.now() - new Date(row.created_at || Date.now()).getTime();
/** What a page sells. Another level or another price is another page. */
const soldBy = (tier) => [tier.id, tier.price_cents, tier.currency, tier.billing_interval].join(' ');

/**
 * This person's pages for this creator that may still be open or paid, oldest first. One that was looked at and is over is put aside and
 * never asked about again, so there are hardly ever more than one or two.
 */
async function pagesOf(personaId, fanUserId) {
  const { data, error } = await supabaseAdmin
    .from('IdentityAuditLog')
    .select('id, created_at, metadata')
    .eq('actor_user_id', fanUserId)
    .eq('action', ACTION)
    .eq('persona_id', personaId)
    .is('metadata->>dropped', null)
    .gte('created_at', new Date(Date.now() - LOOK_BACK_MS).toISOString())
    .order('created_at', { ascending: false })
    .limit(50);
  if (error) throw unclear('pages could not be read', error);
  return (data || []).sort((a, b) => new Date(a.created_at) - new Date(b.created_at) || (a.id < b.id ? -1 : 1));
}

/** Nothing more to find behind this one. One that has its number meanwhile is left alone, unless `numbered`. */
async function drop(row, why, { numbered = false } = {}) {
  let query = supabaseAdmin.from('IdentityAuditLog').update({ metadata: { ...row.metadata, dropped: why } }).eq('id', row.id);
  if (!numbered) query = query.is('metadata->>checkout_session_id', null);
  const { error } = await query;
  if (error) throw unclear('a page could not be put aside', error);
}

/** Written before anybody gets the page's address. False when another request put this attempt aside meanwhile. */
async function keepNumber(row, sessionId) {
  const { data, error } = await supabaseAdmin
    .from('IdentityAuditLog')
    .update({ metadata: { ...row.metadata, checkout_session_id: sessionId } })
    .eq('id', row.id)
    .is('metadata->>dropped', null)
    .select('id');
  if (error) throw unclear('the page\'s number could not be kept', error);
  return (data || []).length > 0;
}

async function membershipOf(personaId, fanUserId) {
  const { data, error } = await supabaseAdmin
    .from('PersonaMembership')
    .select('id, status, stripe_subscription_id, tier:PersonaTier!tier_id(rank)')
    .eq('persona_id', personaId)
    .eq('user_id', fanUserId)
    .maybeSingle();
  if (error) throw unclear('the membership could not be read', error);
  return data || null;
}

/** Staff hear of it once for a key: the person can only be told to try again. */
const tellStaff = (key, body) => require('./personaSubscriptionLifecycleService').tellStaff(key, {
  type: 'membership_checkout_unclear', title: 'A payment for a membership needs a look', body,
});

async function isBlocked(personaId, fanUserId) {
  const { data, error } = await supabaseAdmin
    .from('PersonaBlock').select('id').eq('persona_id', personaId).eq('blocked_user_id', fanUserId).maybeSingle();
  if (error) throw unclear('a block could not be read', error);
  return Boolean(data);
}

/** True when what was paid last on a subscription went back whole, or the bank is taking it back. */
async function moneyWentBack(stripe, invoice, opts) {
  if (!(invoice?.amount_paid > 0)) return false;
  const source = await shapes.paymentOf(stripe, invoice, opts);
  if (!source) return false;
  const charge = source.charge
    ? await stripe.charges.retrieve(source.charge, {}, opts)
    : (await stripe.paymentIntents.retrieve(source.payment_intent, { expand: ['latest_charge'] }, opts)).latest_charge;
  return Boolean(charge?.refunded || charge?.disputed);
}

/** What Stripe answers: null for what it doesn't have, `checkout_unclear` when it can't say. */
const reader = (opts, what) => (promise, why) => promise.catch(async (err) => {
  if (err?.code === 'resource_missing') return null;
  // The creator's account there is closed to us. Trying again won't help.
  if (err?.statusCode === 403 || err?.code === 'account_invalid') {
    await tellStaff(`membership-pages-unreadable:${opts.stripeAccount}`,
      `Pantopus can't read the Stripe account ${opts.stripeAccount} any more. Somebody who opened a payment page there may have paid${what ? `: see page ${what}` : ''}.`);
  }
  throw unclear(why, err);
});

/**
 * How a page stands at Stripe: { open, url }, { over }, or { member } once the membership it paid for is here. Throws `checkout_unclear`
 * when that can't be said, and `persona_block_active` once what a blocked person paid is ended and given back.
 */
async function look(row, who) {
  const stripe = getStripeClient();
  const opts = optsOf(row);
  const read = reader(opts, numberOf(row));
  const session = await read(stripe.checkout.sessions.retrieve(numberOf(row), {}, opts), 'the page could not be read');
  if (session?.status === 'open') return { open: true, url: session.url };
  const subscriptionId = session?.status === 'complete' ? session.subscription?.id || session.subscription : null;
  const subscription = subscriptionId
    ? await read(stripe.subscriptions.retrieve(subscriptionId, { expand: ['latest_invoice'] }, opts), 'the subscription could not be read')
    : null;
  const now = subscription ? await settle(subscription, opts, who) : { over: session?.status || 'not at Stripe' };
  // Settled for good: never asked about again. One that is recorded is found on the membership's row from now on.
  await drop(row, now.member ? 'recorded' : now.over, { numbered: true });
  if (now.blocked) throw Object.assign(new Error('The person is blocked'), { code: 'persona_block_active' });
  return now;
}

/** What somebody has of a subscription they paid for: { member }, { over: why }, or { over, blocked }. Throws like `look`. */
async function settle(subscription, opts, { personaId, fanUserId }) {
  const stripe = getStripeClient();
  const read = reader(opts);
  const { personaWebhookHandlers } = require('../stripe/stripeWebhooks');
  const over = OVER.includes(subscription.status);
  const unclearToStaff = async (key, body, why) => {
    await tellStaff(`membership-${key}:${subscription.id}`, `${body} Subscription ${subscription.id}, account ${opts.stripeAccount}.`);
    throw unclear(why);
  };

  const before = await membershipOf(personaId, fanUserId);
  const ours = before?.stripe_subscription_id === subscription.id;
  if (ours && over) return { over: subscription.status };
  // Recorded since the caller looked: by its message, or on their other phone.
  if (ours && isPaid(before)) return { member: true };
  if (ours) {
    await unclearToStaff('ended-here-still-runs', "A membership has ended here, and its subscription still runs at Stripe and charges the member. End it there.",
      'it ended here and still runs');
  }

  // Blocked after they paid: the message's own way ends it and gives the payment back, once. Also when it is over already: the end may
  // have worked and the refund not.
  if (await isBlocked(personaId, fanUserId)) {
    try {
      await personaWebhookHandlers.handlePersonaSubscriptionCreated(subscription, opts.stripeAccount);
    } catch (err) {
      throw unclear('what a blocked person paid could not be given back', err);
    }
    const ended = await read(stripe.subscriptions.retrieve(subscription.id, {}, opts), 'the subscription could not be read again');
    if (ended && !OVER.includes(ended.status)) throw unclear(`subscription ${subscription.id} of a blocked person still runs`);
    return { over: 'blocked', blocked: true };
  }

  if (over) {
    await personaWebhookHandlers.tellStaffEndedUnrecorded(subscription, opts.stripeAccount)
      .catch((err) => { throw unclear('staff could not be told', err); });
    return { over: subscription.status };
  }
  // Its first payment is still on its way.
  if (subscription.status === 'incomplete') throw unclear('the subscription is incomplete');
  if (!RUNS.includes(subscription.status)) {
    await unclearToStaff('unrecorded-not-running', `Somebody has a subscription without a membership, and it is ${subscription.status} at Stripe. End it there, or set it right.`,
      `the subscription is ${subscription.status}`);
  }
  if (await moneyWentBack(stripe, subscription.latest_invoice, opts).catch((err) => { throw unclear('the payment could not be read', err); })) {
    await unclearToStaff('paid-back-still-runs', "Somebody's payment went back, or their bank is taking it back, and the subscription still runs without a membership. End it at Stripe, or set it right.",
      'the payment went back and it still runs');
  }

  // As if the lost message came now: the same checks, and the same one row and one welcome when it comes at this moment too.
  logger.warn('persona.checkout.message_missing', { subscriptionId: subscription.id, personaId });
  try {
    await personaWebhookHandlers.handlePersonaSubscriptionCreated(subscription, opts.stripeAccount, { justRead: true });
  } catch (err) {
    // Its message, or another subscription's, was quicker: once more, now that the row is there.
    logger.info('persona.checkout.recorded_elsewhere', { subscriptionId: subscription.id, error: err.message });
    await personaWebhookHandlers.handlePersonaSubscriptionCreated(subscription, opts.stripeAccount)
      .catch((again) => { throw unclear('the membership could not be recorded', again); });
  }
  const after = await membershipOf(personaId, fanUserId);
  if (after?.stripe_subscription_id === subscription.id) {
    const { error } = await supabaseAdmin.from('IdentityAuditLog')
      .insert({ actor_user_id: fanUserId, persona_id: personaId, action: RECORDED, metadata: { subscription_id: subscription.id } });
    if (error) logger.error('persona.checkout.trace_not_kept', { subscriptionId: subscription.id, error: error.message });
    // It can have ended between our reading and our writing: then the row says so by now.
    return ENDED_HERE.includes(after.status) ? { over: 'ended since' } : { member: true };
  }
  const still = await read(stripe.subscriptions.retrieve(subscription.id, {}, opts), 'the subscription could not be read again');
  // A member by another one meanwhile: this one was ended, and its payment went back.
  if (!still || OVER.includes(still.status)) return isPaid(after) ? { member: true } : { over: 'ended since' };
  // The level it was for is gone, or it isn't on this creator's account.
  await unclearToStaff('not-recorded', 'Somebody paid for a membership that Pantopus can\'t record: its level is gone, or the creator has another Stripe account now. Give the payment back at Stripe and end it, or set it right.',
    'it could not be recorded');
  return null;
}

/**
 * A subscription of theirs that runs and that no page here leads to: one paid before pages were written down, or longer ago than we look
 * back. Checkout makes a new customer each time, so there is none to ask for. Stripe's search finds it by what we wrote on it. It can be a
 * minute behind: one paid just now is found by its page, and each one found is read again, because it may have ended just now. Stripe has
 * no search for businesses in India: a creator there sells no paid level.
 */
async function findRunning(opts, who) {
  const stripe = getStripeClient();
  const read = reader(opts);
  const found = await read(stripe.subscriptions.search({
    query: `metadata['fan_user_id']:'${who.fanUserId}' AND metadata['persona_id']:'${who.personaId}'`, limit: 100,
  }, opts), 'their subscriptions could not be looked up');
  /* eslint-disable no-await-in-loop -- the first that runs is the answer */
  for (const hit of found?.data || []) {
    if (!OVER.includes(hit.status) && hit.metadata?.fan_user_id === who.fanUserId && hit.metadata?.persona_id === who.personaId) {
      const one = await read(stripe.subscriptions.retrieve(hit.id, { expand: ['latest_invoice'] }, opts), 'a subscription that was found could not be read');
      // An incomplete one isn't paid yet. Should it be after all, its message finds the other one.
      const now = one && ![...OVER, 'incomplete'].includes(one.status) ? await settle(one, opts, who) : {};
      if (now.blocked) throw Object.assign(new Error('The person is blocked'), { code: 'persona_block_active' });
      if (now.member) return true;
    }
  }
  /* eslint-enable no-await-in-loop */
  return false;
}

/** Closes an open page. A payment can be quicker than we are: then that one counts. */
async function close(row, who) {
  try {
    await getStripeClient().checkout.sessions.expire(numberOf(row), {}, optsOf(row));
  } catch (err) {
    const now = await look(row, who);
    if (now.open) throw unclear('an open page could not be closed', err);
    return now;
  }
  await drop(row, 'closed', { numbered: true });
  return { over: true };
}

/** What Stripe's answer to making a page means for the attempt: keep it, or put it aside and go on or stop. */
async function notMade(row, err) {
  const status = err?.statusCode;
  // The key was used with other values (a new fee, another fan name). The page it made was never given to anybody: a number is written
  // first. So nobody can have paid it, and it closes by itself after a day.
  if (err?.type === 'StripeIdempotencyError' && status !== 409) return drop(row, 'made with other values');
  // No answer, or still being made: the same key brings the same page next time.
  if (String(err?.type || '').startsWith('Stripe') && (!status || [409, 429].includes(status))) throw unclear('no answer about a new page', err);
  await drop(row, 'not made');
  // Stripe repeats such an answer for this key, so the next try needs a new one.
  if (status >= 500) throw unclear('Stripe could not make a page', err);
  throw err;
}

/**
 * The page on which this person pays for this level: { url, sessionId }, or { member: true } when it turns out that they paid before.
 * `make(key)` makes one at Stripe with that idempotency key. Two presses at once end with one page: the older attempt stays.
 */
async function pageFor({ persona, tier, fanUserId, stripeAccountId, make }) {
  const who = { personaId: persona.id, fanUserId };
  const sold = soldBy(tier);
  const looked = new Set();
  if (await findRunning({ stripeAccount: stripeAccountId, timeout: 8000, maxNetworkRetries: 1 }, who)) return { member: true };
  /* eslint-disable no-await-in-loop -- one page after another, each look decides about the next step */
  for (let round = 0; round < ROUNDS; round += 1) {
    const pages = await pagesOf(persona.id, fanUserId);
    for (const row of pages.filter((one) => numberOf(one) && !looked.has(one.id)).reverse()) {
      let now = await look(row, who);
      if (now.open && now.url && row.metadata.sold === sold) return { url: now.url, sessionId: numberOf(row) };
      if (now.open) now = await close(row, who);
      if (now.member) return { member: true };
      looked.add(row.id);
    }
    // The caller's reading is older than these looks: their message or their other phone may have recorded it since.
    if (isPaid(await membershipOf(persona.id, fanUserId))) return { member: true };

    let mine = null;
    for (const row of pages.filter((one) => !numberOf(one))) {
      if (row.metadata.sold === sold && ageOf(row) < SAME_PAGE_MS) mine ||= row;
      else if (ageOf(row) < BEING_MADE_MS) throw unclear('a page for another level is being made');
      else await drop(row, 'left half done');
    }

    const older = (rows, row) => rows.some((one) => one.id !== row.id && !looked.has(one.id)
      && rows.indexOf(one) < rows.findIndex((each) => each.id === row.id));
    const fresh = !mine;
    if (fresh) {
      const { data, error } = await supabaseAdmin.from('IdentityAuditLog').insert({
        actor_user_id: fanUserId, persona_id: persona.id, action: ACTION, target_type: 'PersonaTier', target_id: tier.id,
        metadata: { sold, stripe_account_id: stripeAccountId },
      }).select('id, created_at, metadata').single();
      if (error || !data) throw unclear('a new page could not be written down', error);
      mine = data;
      if (older(await pagesOf(persona.id, fanUserId), mine)) {
        await drop(mine, 'another press was first');
        continue;
      }
    }

    let session;
    try {
      session = await make(`persona-checkout:${mine.id}`);
    } catch (err) {
      await notMade(mine, err);
      continue;
    }
    const kept = await keepNumber(mine, session.sessionId);
    mine = { ...mine, metadata: { ...mine.metadata, checkout_session_id: session.sessionId } };
    if (!kept || older(await pagesOf(persona.id, fanUserId), mine)) {
      const now = await close(mine, who);
      if (now.member) return { member: true };
      continue;
    }
    // One made before, by another press or before we stopped: the next round reads how it stands now.
    if (fresh) return { url: session.url, sessionId: session.sessionId };
  }
  /* eslint-enable no-await-in-loop */
  throw unclear('too many presses at once');
}

/**
 * Somebody opens the creator's page or their membership, perhaps on the way back from paying. True when a membership whose message
 * didn't come was recorded now. `membership`: the row as it is, with its tier's rank. Never throws and never waits long: then the answer is the one from before, and the next look finds it.
 */
async function foundOnReturn({ personaId, fanUserId, membership }) {
  if (!personaId || !fanUserId) return false;
  if (isPaid(membership)) return false;
  const work = (async () => {
    const paid = (await pagesOf(personaId, fanUserId)).filter(numberOf).slice(-2).reverse();
    for (const row of paid) {
      // eslint-disable-next-line no-await-in-loop -- the newest first; the second only if that one wasn't paid
      if ((await look(row, { personaId, fanUserId })).member) return true;
    }
    return false;
  })().catch((err) => {
    if (!['checkout_unclear', 'persona_block_active'].includes(err.code)) logger.warn('persona.checkout.return_look_failed', { personaId, error: err.message });
    return false;
  });
  let timer;
  const late = new Promise((resolve) => { timer = setTimeout(() => resolve(false), ON_RETURN_MS); });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

module.exports = { pageFor, foundOnReturn, ACTION };
