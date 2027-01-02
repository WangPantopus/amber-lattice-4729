/**
 * Somebody deletes their account while a paid membership runs: their own to a Beacon, or their members' to theirs. The
 * subscription lives at Stripe, on the creator's account, and would go on taking money with no row here to say so. So each is
 * ended there first, and the account isn't deleted until Stripe has said that it is over.
 *
 * A member who leaves gets nothing back. When a creator leaves, each member gets the days they don't use any more back, by a
 * block's sum (personaBlockService), and hears once that the membership is over.
 *
 * Any failure stops the deletion, and the next try goes on where it stopped, one membership after the other. What is left to do
 * is read from Stripe, never from the row here, which the webhook may have closed meanwhile: a subscription ended for a creator
 * who leaves carries the reason in its cancellation, the time it ended fixes the sum, and a refund is found again by its reason.
 * One that we can't finish at all (Stripe refuses, or the creator's account there isn't known) goes to staff: see endedByStaff.
 * One that Stripe has on no account that we know goes to staff too, and the deletion goes on.
 * Whatever stops it from then on, the answer also says which memberships have ended.
 *
 * The same for an earlier membership of somebody who stays, before its subscription's id would be lost: see endEarlier.
 */
const supabaseAdmin = require('../config/supabaseAdmin');
const logger = require('../utils/logger');
const lifecycle = require('./personaSubscriptionLifecycleService');
const { endedByStripe, noAccess } = lifecycle;
const { getStripeClient } = require('../stripe/getStripeClient');
const { computeProratedRefund } = require('./personaBlockService');
const { readAllRows, money } = require('./businessMoney/shared');
const { periodOf, priceOf } = require('../stripe/subscriptionShapes');

/** A membership that is over here. Its subscription may still run: a block writes this also when Stripe gave no answer. */
const OVER = ['canceled', 'expired', 'blocked', 'removed'];

const readOne = async (table, columns, key, value) => {
  const { data, error } = await supabaseAdmin.from(table).select(columns).eq(key, value).maybeSingle();
  if (error) throw error;
  return data;
};

/** A subscription that is over at Stripe. */
const ENDED = ['canceled', 'incomplete_expired'];
const REASON = 'creator_left';
const CHECKOUT_LIFE_MS = 24 * 60 * 60 * 1000;

/** Nobody paid for the period, or nothing is left to give back on its payment. */
const nothingToGiveBack = (err) => ['NOTHING_PAID', 'charge_already_refunded', 'charge_disputed'].includes(err?.code);

/** What is stopped when a subscription can't be ended: `reply` is the answer, true only before the deletion changes anything. */
const notEnded = (whose, cause, did = 'end') => Object.assign(new Error('A membership could not be ended'), {
  cause,
  status: cause?.staffKnow ? 409 : 503,
  reply: {
    error: cause?.staffKnow
      ? `We couldn't ${did} ${whose}. Nothing was deleted. Our staff know. Contact support, and we finish it with you.`
      : `We couldn't ${did} ${whose} yet. Nothing was deleted. Please try again: we go on from where it stopped.`,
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

/** The same, also for the row that staff's word itself ended: at that very moment. */
const lastsFor = (said, m) => holds(said, m) || Boolean(said && m.status === 'canceled' && Date.parse(m.canceled_at) === Date.parse(said.at));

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
const isFinal = (err) => err.code === 'no_account' || nowhere(err) || (lifecycle.refused(err) && err.statusCode !== 401);
/** Stripe has it on none of the creator's accounts that we know. */
const nowhere = (err) => err?.nowhere === true;

/**
 * The last word to staff about a subscription: { round, account, no_access, stays, goes_on, refund_cents, said, finished }, or null. `stays`:
 * nobody is deleting an account. `goes_on`: somebody is, and it doesn't wait for this one. `account`: where Stripe refused, if it isn't the
 * creator's present one. `said`: what they then said of it, { at, by, note }, written down before anything is done. `finished`: who it is
 * for has heard. `creator`: the creator leaves, not the member; each side has its own notices. One that is refused again after that (it
 * was charged after all) is a new round, and everybody hears again.
 */
async function lastNotice(subscriptionId, creator = false) {
  const { data: all, error } = await supabaseAdmin.from('Notification').select('id, metadata').eq('type', NOT_ENDED).eq('metadata->>subscription_id', subscriptionId);
  if (error) throw error;
  const data = all.filter((one) => Boolean(one.metadata.creator) === creator);
  if (!data.length) return null;
  const round = Math.max(...data.map((one) => one.metadata.round));
  const rows = data.filter((one) => one.metadata.round === round);
  return {
    round, rows, no_access: rows[0].metadata.no_access === true, stays: rows[0].metadata.stays === true, refund_cents: rows[0].metadata.refund_cents ?? null,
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

/** It went through after all: nobody waits for staff's word any more. */
const settle = (membership, creator = false) => lastNotice(membership.stripe_subscription_id, creator)
  .then((notice) => notice && !notice.said && noteOn(notice, { said: { at: new Date().toISOString(), by: 'stripe', note: null }, finished: true }))
  .catch((err) => logger.warn('leavingMemberships.notice_left', { membershipId: membership.id, error: err.message }));

/** Ended because its creator leaves: the member hears of it from here, once the money is settled. */
const tellsItself = (subscription) => subscription.cancellation_details?.comment === REASON;
/** The moment it ended, in seconds. (canceled_at may be older: the day a member set theirs to run out.) */
const endOf = (subscription) => subscription.ended_at || subscription.canceled_at;

/**
 * What the days after its end are worth, in cents, all by Stripe: every try asks for the same sum, whatever the row says by then. The
 * member may follow for free or pay for another level meanwhile. Null when Stripe doesn't say when it ended, or for which period.
 */
function daysAfterEnd(membership, subscription) {
  const period = periodOf(subscription);
  if (!endOf(subscription) || !period) return null;
  const iso = (seconds) => new Date(seconds * 1000).toISOString();
  return computeProratedRefund({
    current_period_start: iso(period.start), current_period_end: iso(period.end), tier: { price_cents: priceOf(subscription) ?? membership.tier?.price_cents },
  }, endOf(subscription) * 1000);
}

/** What a member should still get, in cents, of one that we ended for a creator who leaves: null once they have heard, or for another end. */
async function daysNotGivenBack(membership, subscription) {
  if (!tellsItself(subscription) || await readOne('Notification', 'id', 'idempotency_key', toldKey(membership))) return null;
  return daysAfterEnd(membership, subscription) || null;
}

/**
 * It has ended and its days weren't given back, and a new try can help. But the creator may never try again, and the row may lose this
 * subscription, so staff hear now, once. What they give back by hand comes off the sum of a later try.
 */
const tellDaysOwed = (membership, err) => lifecycle.tellStaffRefundNotMade(membership, REASON, {
  code: err.code,
  message: err.message,
  why: `A creator is deleting their account. A member's membership has ended, and ${err.refundCents ? money(err.refundCents) : 'the money'} for the days they don't use wasn't given back. If the creator tries again, that gives it back. If they don't, somebody has to do it at Stripe: see there first whether the period was paid for, and what was given back since it ended${err.account ? ` (account ${err.account})` : ''}.`,
});

/**
 * Trying again can't help. False when it is over after all: Stripe told us so, or staff said so of one that isn't paid for
 * here and hasn't changed since. Whatever else the row reads, it may still run. So staff hear, once a round, with what Stripe said, and
 * the next try asks Stripe again all the same. It throws when they couldn't be told, so that nobody reads that they know.
 * `err`: why it can't be ended. `stays`: nobody deletes an account (endEarlier).
 */
async function leftToStaff(membership, err, { creator = null, stays = false } = {}) {
  const id = membership.stripe_subscription_id;
  const last = await lastNotice(id, Boolean(creator));
  const paid = isPaid(membership);
  const gone = await endedByStripe(id);
  let cents = err.refundCents ?? null;
  if (creator && cents === null && gone) cents = await daysNotGivenBack(membership, gone);
  // Over, or finished by staff's word. A sum that wasn't given back stays open until staff have said how the member got it.
  if ((!paid && lastsFor(last?.said, membership)) || (gone && cents === null)) return false;
  const closed = noAccess(err);
  const goesOn = nowhere(err) && !stays;
  const at = `subscription ${id}${err.account ? `, account ${err.account}` : ''}`;
  const what = cents === null ? 'End it' : `Give ${money(cents)} back`;
  let why = `Stripe refused ${cents === null ? 'to end it' : 'the refund'}${err.code ? ` (${err.code})` : ''}. ${what} at Stripe: ${at}.`;
  if (err.code === 'no_account') why = `the creator's Stripe account isn't known here. ${what} at Stripe: ${at}.`;
  if (nowhere(err)) {
    why = `Stripe doesn't have it on any account of the creator's that we know (${err.asked.join(', ')}), so it was sold on another one. Look for it at Stripe. ${what} there: subscription ${id}.`;
  }
  if (closed) why = `we have no access to the creator's account at Stripe any more. Through Pantopus it can neither be ended nor paid back: only Stripe's support can, ${at}.`;
  let who = paid ? 'Somebody is deleting their account and still pays for a membership'
    : 'Somebody is deleting their account. A membership of theirs has ended here, but Stripe never told us so, and it may still run there';
  if (creator) who = paid ? 'A creator is deleting their account, and a member still pays for a membership with them' : "A creator is deleting their account. A member's membership has ended here, but Stripe never told us so, and it may still run there";
  if (creator && cents !== null) who = `A creator is deleting their account. A member's membership has ended, and ${money(cents)} for the days they don't use wasn't given back`;
  let extra = creator && cents === null && paid ? " The member gets the days they don't use back." : '';
  if (extra && goesOn) {
    // By our own record of the period: Stripe's can't be read. Nobody has paid for one that is overdue.
    const days = membership.status === 'past_due' ? 0 : computeProratedRefund(membership);
    extra = days ? ` We couldn't give back the days they don't use, about ${money(days)}: give them back there, too.` : " We can't say whether days they don't use have to go back: look there, too.";
  }
  const again = last?.finished || (last?.said && !lastsFor(last.said, membership));
  const round = (last?.round || 1) + (again ? 1 : 0);
  // Told before about somebody who stayed, and now they delete their account: the same notice, and they hear the words for that.
  if (last && !again && !stays && last.stays) await noteOn(last, { stays: false, goes_on: goesOn || undefined });
  if (stays) who = 'Somebody left a paid membership earlier. It has ended here, but Stripe never told us so, and it may still run there and charge them';
  // Stripe sends a payment again for about three days. An older one has no other trace than the creator's account.
  const charged = stays ? " Look at all payments since they left, too: one older than three days doesn't reach Pantopus again, so you decide whether it goes back." : '';
  let heard = 'they hear that they can delete their account';
  if (stays) heard = 'they hear that it is over';
  if (creator) heard = 'the creator hears that they can delete their account';
  const then = goesOn ? 'The account is deleted all the same, so there is nothing to press here.' : `Then say so here, and ${heard}.`;
  await lifecycle.tellStaff(`membership-not-ended:${id}:${creator ? 'creator:' : ''}${round}`, {
    type: NOT_ENDED,
    title: cents === null ? "A membership couldn't be ended" : "A member's unused days weren't given back",
    body: `${who}: ${why}${extra}${charged} ${then}`,
    link: goesOn ? null : `/app/admin/memberships?membership=${membership.id}&subscription=${id}${creator ? '&creator=1' : ''}`,
    metadata: {
      membership_id: membership.id, subscription_id: id, round,
      stripe_status: err.statusCode || null, stripe_code: err.code || null, account: err.account || null, no_access: closed, stays, ...(goesOn ? { goes_on: true } : {}),
      ...(creator ? { creator: true, persona_id: creator.id, refund_cents: cents } : {}),
    },
  }, { orThrow: true });
  return cents === null ? 'end' : 'refund';
}

/** The creator keeps the subscription at Stripe, but not the name, handle and picture of who has left. Never stops the deletion. */
const clearName = (membership, accountId) => getStripeClient().subscriptions
  .update(membership.stripe_subscription_id, { metadata: { fan_handle: '', fan_display_name: '', fan_avatar_url: '' } }, { stripeAccount: accountId })
  .catch((err) => err.code !== 'resource_missing' && logger.warn('leavingMemberships.name_left', { membershipId: membership.id, error: err.message }));

/** Ends it at Stripe. Null when nothing of it runs any more; else why that can't be done, once staff know. It throws when a new try can help. */
async function endAtStripe(membership, persona, stays = false) {
  let refusal = null;
  const accountId = await lifecycle.cancelSubscriptionImmediately({ ...membership, persona }).catch((err) => {
    if (!isFinal(err)) throw err;
    refusal = err;
  });
  if (accountId && !stays) await clearName(membership, accountId);
  return refusal && await leftToStaff(membership, refusal, { stays }) ? refusal : null;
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
  if (!refusal) await settle(membership);
  return !refusal;
}

const UNTOLD_MS = 60 * 60 * 1000;
const LOOK_BACK_MS = 48 * 60 * 60 * 1000;
/**
 * Stripe says that one was ended for a creator who leaves, and an hour later the member has had no word: the server stopped in between, and
 * the creator hasn't tried again. Staff hear, by the key of `tellDaysOwed`, so once in all. Nothing is given back from here. Read from
 * Stripe's message, as the row may have another subscription by now.
 */
async function tellDaysUntold() {
  const ago = (ms) => new Date(Date.now() - ms).toISOString();
  const ended = await readAllRows((from, to) => supabaseAdmin.from('StripeWebhookEvent').select('event_data', { count: 'exact' })
    .eq('event_type', 'customer.subscription.deleted').eq('event_data->object->cancellation_details->>comment', REASON)
    .gte('created_at', ago(LOOK_BACK_MS)).lt('created_at', ago(UNTOLD_MS)).order('id').range(from, to));
  for (const { event_data: { object: subscription } } of ended) {
    const membership = { id: null, stripe_subscription_id: subscription.id };
    const due = await daysNotGivenBack(membership, subscription);
    if (!due || await lifecycle.staffAskedAt(subscription.id, REASON) !== null || await lastNotice(subscription.id, true)) continue;
    const persona = subscription.metadata?.persona_id && await readOne('PublicPersona', 'user_id', 'id', subscription.metadata.persona_id);
    await tellDaysOwed(membership, { message: 'The member has had no word', refundCents: due, account: persona && await accountOf(persona) });
  }
}

/**
 * Somebody left earlier, and theirs still ran until now. What they paid since goes back when Stripe's message about the payment comes
 * (stripeWebhooks). Stripe sends it for about three days: when one was never handled, staff hear before the subscription is ended.
 */
async function tellPaidUnheard(membership, account) {
  const id = membership.stripe_subscription_id;
  const left = membership.canceled_at ? Date.parse(membership.canceled_at) : 0;
  const { data: invoices } = await getStripeClient().invoices.list({ subscription: id, status: 'paid', limit: 100 }, { stripeAccount: account });
  const since = invoices.filter((invoice) => invoice.amount_paid > 0 && (invoice.status_transitions?.paid_at || 0) * 1000 > left);
  if (!since.length) return;
  const { data: heard, error } = await supabaseAdmin.from('StripeWebhookEvent').select('invoice:event_data->object->>id')
    .eq('event_type', 'invoice.paid').eq('processed', true).in('event_data->object->>id', since.map((invoice) => invoice.id));
  if (error) throw error;
  const unheard = since.filter((invoice) => !heard.some((one) => one.invoice === invoice.id));
  if (!unheard.length) return;
  const message = `Payments after they left never reached us: ${unheard.map((invoice) => invoice.id).join(', ')}`;
  await lifecycle.tellStaffRefundNotMade(membership, 'left_before', {
    message,
    why: `A membership had ended here earlier, but it ran on at Stripe and charged ${money(unheard.reduce((sum, invoice) => sum + invoice.amount_paid, 0))} that Pantopus never heard of, so nothing of it was given back. It is ended there now. Look at all payments since it ended here${left ? ` (${new Date(left).toISOString().slice(0, 10)})` : ''}, and decide which go back (account ${account}).`,
  }, { orThrow: true });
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
    let refusal = null;
    await lifecycle.onItsAccount({ ...membership, persona }, (on) => getStripeClient().subscriptions.retrieve(membership.stripe_subscription_id, on)).catch((err) => { refusal = err; });
    // One that Stripe doesn't have stops no deletion.
    if (!refusal || nowhere(refusal) || !isFinal(refusal)) continue;
    if (await leftToStaff(membership, refusal)) names.push(persona?.display_name || 'a Beacon');
  }
  return names;
}

/** The notice's own words, for who doesn't have the app open. Stripe's message about the end writes none for these: see `tellsItself`. */
async function mail(membership, { title, body }) {
  try {
    const member = await readOne('User', 'email', 'id', membership.user_id);
    if (member?.email) await require('./emailService').sendMembershipEndedEmail({ toEmail: member.email, title, body });
  } catch (err) {
    logger.warn('leavingMemberships.mail_left', { membershipId: membership.id, error: err.message });
  }
}

const toldKey = (membership) => `membership-ended:${membership.stripe_subscription_id}`;
/** Once: that it is over, and about the money. Never why, nor that an account was deleted. `mayRun`: Stripe has it where we can't reach it. */
const tell = (membership, persona, refund, mayRun = false) => require('./notificationService').createNotification({
  userId: membership.user_id,
  type: 'membership_ended',
  title: `Your membership with ${persona.display_name || 'a Beacon'} has ended`,
  // One given before for another reason (a missed reply) was told of then.
  body: mayRun ? "If you're still charged for it, write to our support and we help you."
    : `You won't be charged again.${refund?.metadata?.pantopus_reason === REASON ? ` ${money(refund.amount)} for the days you didn't use goes back to your card.` : ''}`,
  link: null,
  metadata: {},
  context: 'personal',
  idempotencyKey: toldKey(membership),
  orThrow: true,
}).then((notice) => notice && mail(membership, notice));

/**
 * A member's membership to this Beacon: over at once, then the unused days back, then the word to them. True when it ended for this.
 * What throws says how far it came: `running` (Stripe wouldn't end it), or `refundCents` (it has ended, and this wasn't given back; null when
 * the sum isn't known). One that Stripe has on no account that we know throws too: see leftToStaff.
 */
async function endMember(membership, persona) {
  const { subscriptions } = getStripeClient();
  const found = await lifecycle.onItsAccount({ ...membership, persona }, (on) => subscriptions.retrieve(membership.stripe_subscription_id, on));
  const { account } = found;
  let subscription = found.answer;
  if (!ENDED.includes(subscription.status)) {
    // One that is over here (a block or their own leaving, whose end at Stripe failed) only ends: what it gives back was decided then.
    if (!isPaid(membership)) await tellPaidUnheard(membership, account);
    subscription = await subscriptions.cancel(subscription.id, isPaid(membership) ? { cancellation_details: { comment: REASON } } : {}, { stripeAccount: account })
      .catch((err) => { throw Object.assign(err, { running: true, account }); });
  }
  const forThis = tellsItself(subscription);
  if (forThis) {
    const due = daysAfterEnd(membership, subscription);
    if (due === null) throw Object.assign(new Error('When the membership ended, or its period, is unknown'), { refundCents: null, account });
    const refund = due ? await lifecycle.issueRefund({ ...membership, persona, sold_on: account }, { sum: () => due, since: endOf(subscription), reason: REASON, staffHear: false })
      .catch((err) => {
        if (nothingToGiveBack(err)) return null;
        throw Object.assign(err, { refundCents: due, account });
      }) : null;
    await tell(membership, persona, refund);
  }
  await close(membership);
  await settle(membership, true);
  return forThis;
}

/** Trying again can't help with a member's. (One that somebody ended between our reading and our ending is found over the next time.) */
const isFinalFor = (err) => err.code === 'PAYMENT_NOT_FOUND' || (isFinal(err) && !(err.running && err.code === 'resource_missing'));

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

/** A member's: something may still be to do at Stripe, also when the webhook closed the row between two tries. */
const mayBeLeft = (m) => !OVER.includes(m.status) || !m.canceled_at || !m.current_period_end || Date.parse(m.canceled_at) < Date.parse(m.current_period_end);

const fail = (statusCode, code, message) => Object.assign(new Error(message), { statusCode, code });
const stillRunning = () => fail(409, 'STILL_RUNNING', 'Stripe says that this membership still runs. End it at Stripe first, then press the button again.');
const notThere = () => fail(404, 'NOT_FOUND', "This membership isn't there any more.");

/**
 * The membership a staff notice is about, with its Beacon. Only one that a deletion couldn't end, and only with the subscription the
 * notice names: who joins the same Beacon again keeps the row, and pays for a new one that nobody asked us to end.
 */
async function notEndedOne(id, subscriptionId, creator) {
  const notice = await lastNotice(subscriptionId, creator);
  const membership = notice?.rows[0].metadata.membership_id === id
    ? await readOne('PersonaMembership', '*, tier:PersonaTier!tier_id(rank, price_cents, billing_interval)', 'id', id) : null;
  if (!membership || membership.stripe_subscription_id !== subscriptionId) throw notThere();
  const persona = await readOne('PublicPersona', 'id, user_id, display_name', 'id', membership.persona_id);
  // A creator's is over only once the member's days were given back too, so the row alone doesn't say it.
  const over = (!creator && surelyOver(membership)) || (!isPaid(membership) && lastsFor(notice.said, membership));
  return { membership, persona, accountId: notice.account || (persona && await accountOf(persona)), notice, over };
}

/** What staff read of it: never who the member is. */
async function forStaff(id, subscriptionId, creator = false) {
  const { membership, persona, accountId, notice, over } = await notEndedOne(id, subscriptionId, creator);
  return {
    id, name: persona?.display_name || 'a Beacon', paid: membership.tier?.rank !== 1 && (isPaid(membership) || surelyOver(membership)), price_cents: membership.tier?.price_cents ?? null, interval: membership.tier?.billing_interval || null,
    subscription_id: subscriptionId, account_id: accountId || null, no_access: notice.no_access, stays: notice.stays, over, told: notice.finished, creator, refund_cents: notice.refund_cents,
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
  if (ENDED.includes(subscription.status)) return null;
  throw stillRunning();
}

/** The same for a creator's: it is ended and given back as the deletion would. False when only staff's word is left. */
async function finishedAtStripe(membership, persona) {
  try {
    await endMember(membership, persona);
    return true;
  } catch (err) {
    if (!isFinalFor(err)) throw err;
    if (err.running) throw stillRunning();
    return false;
  }
}

/** Another membership waits for staff before this person can delete their account: one of their own, or one of their members'. */
async function othersWait(userId, membershipId) {
  for (const other of await withSubscription('user_id', userId)) {
    if (other.id === membershipId || surelyOver(other)) continue;
    const notice = await lastNotice(other.stripe_subscription_id);
    if (notice && !notice.finished && !notice.goes_on && (isPaid(other) || !lastsFor(notice.said, other))) return true;
  }
  const { data: personas, error } = await supabaseAdmin.from('PublicPersona').select('id').eq('user_id', userId);
  if (error) throw error;
  for (const { id } of personas) {
    const { data, error: noticeError } = await supabaseAdmin.from('Notification').select('id').eq('type', NOT_ENDED).eq('metadata->>creator', 'true')
      .eq('metadata->>persona_id', id).neq('metadata->>membership_id', membershipId).is('metadata->said', null).is('metadata->goes_on', null).limit(1);
    if (noticeError) throw noticeError;
    if (data.length) return true;
  }
  return false;
}

/**
 * Staff say that it is over. Stripe is asked to end it once more; only when it lets us neither end nor read it, doesn't have it, or the
 * account isn't known, does their word count, with how they know. Pressed again after a stop, it goes on where it stopped.
 * @param {(what: { by: string, note: string | null }) => void} writeDown  `by`: 'stripe', 'staff' (their word) or 'over_before'
 */
async function endedByStaff(id, subscriptionId, note, writeDown, creator = false) {
  const { membership, persona, notice, over } = await notEndedOne(id, subscriptionId, creator);
  if (notice.finished) {
    if (over) return forStaff(id, subscriptionId, creator);
    throw fail(409, 'FINISHED', "This was finished before, and they have the membership again. You get a new notice if it can't be ended the next time.");
  }
  let by = 'over_before';
  if (!over) {
    const asked = { ...membership, sold_on: notice.account };
    by = (creator ? await finishedAtStripe(asked, persona) : !await refusedAtStripe(asked, persona)) ? 'stripe' : 'staff';
    if (by === 'staff' && !note) {
      throw fail(409, 'NOTE_NEEDED', notice.refund_cents === null ? "We can't end it at Stripe. Say how you know that nobody is charged for it any more."
        : "Stripe doesn't let us give it back. Say how the member got it.");
    }
  }
  if (!over || !notice.said) await noteOn(notice, { said: { at: new Date().toISOString(), by, note: note || null } });
  const { said } = notice.rows[0].metadata;
  if (creator && said.by === 'staff' && (isPaid(membership) || notice.refund_cents !== null)) await tell(membership, persona, null);
  if (!over && isPaid(membership)) {
    const { data, error } = await supabaseAdmin.from('PersonaMembership')
      .update({ status: 'canceled', canceled_at: said.at, cancel_at_period_end: false, updated_at: said.at })
      .eq('id', id).eq('stripe_subscription_id', subscriptionId).select('id');
    if (error) throw error;
    if (!data.length) throw notThere();
  }
  writeDown({ by: said.by, note: said.note });
  const person = creator ? persona.user_id : membership.user_id;
  const waits = !notice.stays && await othersWait(person, id);
  if (creator && waits) {
    // A creator may have many members: they hear once, with the last one that staff finish.
    await noteOn(notice, { finished: true });
    return forStaff(id, subscriptionId, creator);
  }
  let title = `Your ${notice.stays ? 'earlier ' : ''}membership with ${persona?.display_name || 'a Beacon'} has ended`;
  if (creator) title = "Your members' memberships have ended";
  let body = waits ? 'Another membership still has to end before you can delete your account. We tell you when it has.' : 'You can delete your account now.';
  if (notice.stays) body = 'Nothing more is charged for it.';
  await require('./notificationService').createNotification({
    userId: person,
    type: 'membership_ended',
    title,
    body,
    link: notice.stays ? null : '/app/profile/settings',
    metadata: {},
    context: 'personal',
    idempotencyKey: `membership-ended-by-staff:${subscriptionId}:${creator ? 'creator:' : ''}${notice.round}`,
    orThrow: true,
  });
  await noteOn(notice, { finished: true });
  return forStaff(id, subscriptionId, creator);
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
  let over = 0;
  const stuck = [];
  try {
    const { data: personas, error } = await supabaseAdmin.from('PublicPersona').select('id, user_id, display_name').eq('user_id', userId);
    if (error) throw error;
    for (const persona of personas || []) {
      const accountId = await accountOf(persona);
      const members = (await withSubscription('persona_id', persona.id)).filter((m) => m.user_id !== userId && mayBeLeft(m));
      if (accountId) await closeCheckouts(persona, accountId).catch((err) => logger.warn('leavingMemberships.checkouts_left', { personaId: persona.id, error: err.message }));
      for (const membership of members) {
        let refusal = null;
        try {
          if (await endMember(membership, persona)) over += 1;
        } catch (err) {
          if (err.refundCents !== undefined) over += 1;
          if (!isFinalFor(err)) {
            if (err.refundCents !== undefined) await tellDaysOwed(membership, err);
            throw err;
          }
          refusal = err;
        }
        const left = refusal && await leftToStaff(membership, refusal, { creator: persona });
        if (left && !nowhere(refusal)) stuck.push(left);
        if (nowhere(refusal)) {
          // Nothing waits for it. `left`: it may still run somewhere, and the member reads what to do then.
          if (left && isPaid(membership)) { await tell(membership, persona, null, true); over += 1; }
          await close(membership, Boolean(left));
        } else if (refusal && !left) {
          // Over after all. A late message may have made the row paid again, and nobody could delete this account then.
          await close(membership);
        }
      }
    }
    if (stuck.length) throw Object.assign(new Error('Staff must finish some'), { staffKnow: true, refundsOnly: stuck.every((what) => what === 'refund') });
  } catch (err) {
    const many = stuck.length > 1 && err.staffKnow;
    if (err.refundsOnly || (!err.staffKnow && err.refundCents !== undefined)) {
      throw notEnded(many ? `the unused days of ${stuck.length} of your members` : "one of your members' unused days", err, 'give back');
    }
    throw notEnded(many ? `${stuck.length} of your members' memberships` : "one of your members' memberships", err);
  } finally {
    if (over) ended(over === 1 ? "One of your members' memberships has ended." : `${over} of your members' memberships have ended.`, true);
  }
}

/** One that began while the deletion ran (a checkout paid just now), right before the account goes. */
async function anyRunning(userId) {
  const { data: personas, error } = await supabaseAdmin.from('PublicPersona').select('id').eq('user_id', userId);
  if (error) throw error;
  const rows = [await withSubscription('user_id', userId)];
  for (const { id } of personas || []) rows.push(await withSubscription('persona_id', id));
  return rows.flat().some(isPaid);
}

/** What the person reads before they press delete: one sentence for each membership that ends. */
async function notices(userId) {
  const own = (await withSubscription('user_id', userId)).filter(isPaid);
  const sentences = await Promise.all(own.map(async ({ persona_id: personaId, tier }) => {
    const persona = await readOne('PublicPersona', 'display_name', 'id', personaId);
    return `Your membership with ${persona?.display_name || 'a Beacon'} ends today. The rest of the ${tier?.billing_interval === 'year' ? 'year' : 'month'} isn't paid back.`;
  }));
  const { data: personas, error } = await supabaseAdmin.from('PublicPersona').select('id, display_name').eq('user_id', userId);
  if (error) throw error;
  for (const persona of personas || []) {
    const members = (await withSubscription('persona_id', persona.id)).filter((m) => m.user_id !== userId && isPaid(m)).length;
    if (members) {
      sentences.push(`${members === 1 ? '1 person pays' : `${members} people pay`} for ${persona.display_name || 'your Beacon'}. ${members === 1 ? 'Their membership ends' : 'Their memberships end'} today, and the days they don't use are paid back from your payout account. Whoever has less than $1.00 of it left gets their whole last payment back.`);
    }
  }
  return sentences;
}

module.exports = { endAll, endEarlier, anyRunning, notices, forStaff, endedByStaff, tellsItself, tellDaysUntold };
