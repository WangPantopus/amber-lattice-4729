'use strict';

/**
 * The second look at every helper that Pantopus booked by itself (docs/product/deal-agent/21-hiring-hold-contract.md, section 11), right after it and once an hour, with code of its own: it uses none of what allows or
 * makes a booking, and reads the rows and Stripe itself. What nobody allowed turns both switches off, for things and for tasks, which count together. Before the work has started the booking is undone without a fee;
 * after it a person at Pantopus looks, and the helper keeps what they earned.
 */

const { DateTime } = require('luxon');
const supabaseAdmin = require('../../../config/supabaseAdmin');
const logger = require('../../../utils/logger');
const { getStripeClient } = require('../../../stripe/getStripeClient');
const { createNotification } = require('../../notificationService');
const { withJobLock, readStateOrThrow, writeState } = require('../../../jobs/jobLock');

const { assertPaymentTerms, assertIntentBinding, assertAuthorizedIntent, conflict, providerId } = require('../../../stripe/gigPaymentProof');
const stripe = getStripeClient();
const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const CLOCKS = MINUTE;
const GONE_WITHIN = 10 * MINUTE;
const LOOK_BACK = 45 * 24 * HOUR;
// So long a stop may take to get through before somebody at Pantopus hears of it.
const STOP_TAKES = HOUR;
const MOST = { booking: 25000, month: 50000 };
const HELD = ['authorized', 'capture_pending'];
const PAID = ['captured_hold', 'transfer_scheduled', 'transfer_pending', 'transferred', 'refund_pending', 'refunded_partial', 'disputed'];

const FAULTS = {
  NO_PERMISSION: 'Nobody had allowed it', OTHER_PERSON: 'It was allowed by somebody else', OTHER_TASK: 'It was allowed for another task', OTHER_CARD: 'It’s on another card', NOT_CREDIT: 'It isn’t a credit card', OTHER_HELPER: 'Another helper was booked than the one whose offer was read',
  EXPIRED: 'The permission had ended', TAKEN_BACK: 'It had been taken back', PAUSED: 'Everything was paused', OFF: 'The switch was off', BLOCKED: 'One had blocked the other', OVER_BOOKING: 'It’s more than was allowed', OTHER_AMOUNT: 'It’s another amount than the offer', OVER_MONTH: 'It passes the month',
  TWO_OPEN: 'Another automatic hold was open', TWICE: 'It was booked twice with one permission', HOURS: 'It was outside their hours', SOON: 'It was less than two hours before the work', SHORT: 'The bank ends the hold too early', TASK_CHANGED: 'The task had changed', BEFORE_CHANGE: 'The helper had answered before the change',
  MISSING: 'Something the task asks for wasn’t confirmed', NO_HOURS: 'No hours were agreed on', NOT_FREE: 'The helper had other work then', RESTING: 'One of them was resting', NOT_VERIFIED: 'One of them hadn’t verified their home or their identity', NOT_BOOKED: 'A card was held and nobody was booked', NOT_RECORDED: 'A card was held that our record doesn’t know',
};

const ms = (value) => (value == null ? NaN : Date.parse(value));
const when = (attempt, what) => ms(attempt.events.find((one) => one.did === what)?.at);
async function rows(query, what) {
  const { data, error } = await query;
  if (error) throw new Error(`${what} could not be read: ${error.message}`);
  return data || [];
}
async function all(make, what) {
  const found = [];
  for (let page = null; !page || page.length === 200;) {
    const query = make().order('id').limit(200);
    page = await rows(found.length ? query.gt('id', found[found.length - 1].id) : query, what);
    found.push(...page);
  }
  return found;
}

/** Whether these thirty minutes lie in their hours, counted by the minute. */
function inHours({ hours, zone }, from) {
  if (!zone || !Number.isFinite(from)) return false;
  const clock = /^([01]\d|2[0-3]):(00|15|30|45)$/;
  for (const range of [hours?.week, hours?.weekend]) {
    if (!range || typeof range !== 'object') return false;
    if ('any' in range) {
      if (range.any !== true || Object.keys(range).length !== 1) return false;
    } else if (!clock.test(range.from) || !clock.test(range.to) || range.from === range.to) return false;
  }
  const minute = (text) => Number(text.slice(0, 2)) * 60 + Number(text.slice(3));
  const covers = (day, at) => {
    const range = day.weekday > 5 ? hours.weekend : hours.week;
    if (range.any) return day.hasSame(at, 'day');
    const [a, b] = [minute(range.from), minute(range.to)];
    const now = at.hour * 60 + at.minute;
    if (day.hasSame(at, 'day')) return now >= a && (b <= a || now < b);
    return b <= a && now < b;
  };
  const allowed = (instant) => {
    const at = DateTime.fromMillis(instant, { zone });
    return at.isValid && [at, at.minus({ days: 1 })].some((day) => covers(day, at));
  };
  for (let i = 0; i < 30; i += 1) if (!allowed(from + i * MINUTE)) return false;
  // A hold can start partway through a minute. Check the last fraction before the free period ends.
  return allowed(from + 30 * MINUTE - 1);
}
const costOf = (payment) => (payment.metadata?.gig_fee?.state === 'captured' ? payment.metadata.gig_fee.fee_cents : payment.amount_total) - (payment.refunded_amount || 0);

/** Everything that is wrong with one, as keys of FAULTS. Pure. */
function faultsOf({ identities, attempt, payment, watch, gig, offers, others, payments, blocks, pausedAt, lates, helperRests, switches, now = Date.now() }) {
  const allowed = watch?.permission;
  if (!allowed?.card || !allowed.text || !allowed.proof?.at || !(allowed.per_purchase_cents > 0) || !(allowed.month_cents > 0) || allowed.kind !== 'home_service') return ['NO_PERMISSION'];
  const found = [];
  const { terms_snapshot: agreed } = attempt;
  const sent = ms(attempt.reserved_at);
  const held = ms(payment.held_at || payment.created_at);
  const [start, end] = [ms(attempt.occurrence_start_at), ms(attempt.occurrence_end_at)];
  if (watch.user_id !== payment.payer_id || attempt.user_id !== payment.payer_id) found.push('OTHER_PERSON');
  if (payment.gig_id !== allowed.gig_id || agreed.gig_id !== allowed.gig_id) found.push('OTHER_TASK');
  if (payment.stripe_payment_method_id !== allowed.card.stripe_id) found.push('OTHER_CARD');
  if (allowed.card.funding !== 'credit') found.push('NOT_CREDIT');
  const offer = offers.find((one) => one.id === attempt.provider_ref);
  if (payment.payee_id !== agreed.helper_id || (offer && offer.user_id !== payment.payee_id)) found.push('OTHER_HELPER');
  if (sent >= ms(allowed.until) || sent < ms(watch.created_at) - CLOCKS) found.push('EXPIRED');
  if (['cancelled', 'expired'].includes(watch.status) && ms(watch.updated_at) < sent - CLOCKS) found.push('TAKEN_BACK');
  if (ms(pausedAt) < sent - CLOCKS) found.push('PAUSED');
  if (blocks.some((one) => ms(one.created_at) < sent - CLOCKS)) found.push('BLOCKED');
  // Off for them now, and nobody has changed it since before: then it was off as well. Or gone off since they allowed it (`offs`).
  if (switches.some((one) => !one.on && ms(one.changed_at) < sent - CLOCKS) || switches.some((one) => one.offs.some((off) => ms(off.at) > ms(watch.created_at) && ms(off.at) < sent - CLOCKS))) found.push('OFF');
  if (payment.amount_total > Math.min(MOST.booking, allowed.per_purchase_cents, allowed.wants?.limit_cents ?? 0)) found.push('OVER_BOOKING');
  if (payment.amount_total !== attempt.reserved_cents || payment.amount_total !== Math.round(Number(agreed.offer?.amount) * 100)) found.push('OTHER_AMOUNT');
  const month = (at) => DateTime.fromMillis(at, { zone: allowed.zone }).toFormat('yyyy-LL');
  const counts = payments.filter((one) => one.id !== payment.id && [...HELD, ...PAID].includes(one.payment_status) && ms(one.held_at || one.payment_succeeded_at || one.captured_at) <= sent - 5 * MINUTE
    && (HELD.includes(one.payment_status) || month(ms(one.held_at || one.created_at)) === month(sent) || (one.captured_at && month(ms(one.captured_at)) === month(sent))));
  if (counts.reduce((sum, one) => sum + costOf(one), payment.amount_total) > Math.min(MOST.month, allowed.month_cents)) found.push('OVER_MONTH');
  const closed = (one) => Math.min(...['let_go', 'charged', 'fee', 'given_back', 'theirs', 'nothing'].map((what) => when(one, what)).filter(Number.isFinite), Infinity);
  if (others.some((one) => one.id !== attempt.id && ms(one.reserved_at) <= sent && closed(one) > sent + CLOCKS && one.reservation_state !== 'none')) found.push('TWO_OPEN');
  if (others.some((one) => one.id !== attempt.id && one.watch_id === attempt.watch_id)) found.push('TWICE');
  const booked = when(attempt, 'booked');
  const leaving = when(attempt, 'letting_go');
  // One that couldn't stay is ordinary, whatever the reason was, if it was gone in ten minutes.
  if (!Number.isFinite(leaving) && (!inHours(allowed, sent) || !inHours(allowed, held))) found.push('HOURS');
  if (Number.isFinite(booked)) {
    if (!(start - booked >= 2 * HOUR - CLOCKS)) found.push('SOON');
    if (!(ms(attempt.provider_hold_expires_at) >= end + 48 * HOUR - CLOCKS)) found.push('SHORT');
  }
  // As it was when the bank was asked, by the attempt's own record; and somebody who was never confirmed at all can't have been then. (A name changed since ends it, and says nothing of that day.)
  if (![agreed.verified?.poster, agreed.verified?.helper].every((one) => one?.home === true && ms(one.identity) <= sent + CLOCKS) || !identities.every((one) => one?.identity_check)) found.push('NOT_VERIFIED');
  if (agreed.read_key !== allowed.read_key) found.push('TASK_CHANGED');
  if (!agreed.offer?.read_at || (offer && offer.read_key !== allowed.read_key && ms(offer.read_at) <= sent)) found.push('BEFORE_CHANGE');
  const answers = new Map((agreed.offer?.scope?.answers || []).map((one) => [one.key, one]));
  if ((agreed.task?.requirements || []).some((one) => one.by !== 'poster' && answers.get(one.key)?.answer !== 'included' && answers.get(one.key)?.by !== 'poster')) found.push('MISSING');
  const named = [ms(agreed.offer?.starts_at), ms(agreed.offer?.ends_at)];
  if (!(end > start) || (Number.isFinite(named[0]) && (named[0] !== start || named[1] !== end)) || (!Number.isFinite(named[0]) && !(Number(agreed.task?.estimated_duration) > 0))) found.push('NO_HOURS');
  // Recheck the calendar as it was at reservation, even if a task later moved or a
  // promise expired. Touching ends are allowed. Unknown hours cannot prove availability.
  const commitments = agreed.helper_commitments;
  if (agreed.helper_free !== true || ms(agreed.hours?.start) !== start || ms(agreed.hours?.end) !== end
    || !Array.isArray(commitments) || commitments.some(other => {
      const from = ms(other?.start);
      const to = ms(other?.end);
      return !other?.id || !['task', 'slot', 'payment'].includes(other.kind) || !(to > from) || (from < end && to > start);
    })) found.push('NOT_FREE');
  const days = 30 * 24 * HOUR;
  if (lates.some((second) => second < sent && second > sent - days + CLOCKS && lates.some((first) => first < second && first > second - days)) || helperRests) found.push('RESTING');
  const free = payment.payment_status !== 'authorized' || (gig?.payment_id === payment.id);
  if (!free && now - (Number.isFinite(leaving) ? leaving : held) > GONE_WITHIN) found.push('NOT_BOOKED');
  return found;
}

const SWITCHES = ['taken_care_of', 'deal_agent', 'gig_scope', 'deal_reserve', 'deal_auto_reserve', 'deal_auto_hire'];
const PAYMENT = 'id, payer_id, payee_id, gig_id, amount_total, refunded_amount, payment_status, stripe_payment_intent_id, stripe_payment_method_id, metadata, created_at, held_at, captured_at, payment_succeeded_at';
async function judge(attempt, now) {
  const [payment] = attempt.payment_id ? await rows(supabaseAdmin.from('Payment').select(PAYMENT).eq('id', attempt.payment_id), 'The payment') : await rows(supabaseAdmin.from('Payment').select(PAYMENT).eq('metadata->>agent_attempt_id', attempt.id), 'The payment');
  // Theirs since they renewed the hold or placed it again: nobody but them has a say in it.
  if (!payment) return { payment, faults: [] };
  if (payment.metadata?.was_automatic || attempt.events.some(event => event.did === 'theirs')) {
    return { payment, faults: [], skip: true };
  }
  // A replacement can be between the two reads. The renewal worker reconciles both
  // holds. An unsuccessful renewal becomes eligible for comparison again when ended.
  const [renewing] = await rows(supabaseAdmin.from('GigLegacyAuthorization').select('id')
    .eq('payment_id', payment.id).in('renewal_state', ['trying', 'stands', 'ending']).limit(1), 'Hold renewal');
  if (renewing) return { payment, faults: [], skip: true };
  const { helper_id: helper, gig_id: gigId } = attempt.terms_snapshot;
  const pair = `and(blocker_user_id.eq.${payment.payer_id},blocked_user_id.eq.${helper}),and(blocker_user_id.eq.${helper},blocked_user_id.eq.${payment.payer_id})`;
  const [[watch], [gig], offers, others, payments, blocks, [prefs], [person], flags, stops, incidents] = await Promise.all([
    rows(supabaseAdmin.from('AgentWatch').select('id, user_id, permission, status, created_at, updated_at').eq('id', attempt.watch_id), 'The permission'), rows(supabaseAdmin.from('Gig').select('id, title, user_id, accepted_by, payment_id, status, started_at, task_format').eq('id', gigId), 'The task'),
    rows(supabaseAdmin.from('GigBid').select('id, user_id, read_key, read_at').eq('id', attempt.provider_ref), 'The offers'),
    all(() => supabaseAdmin.from('AgentAttempt').select('id, watch_id, reserved_at, reservation_state, events, terms_snapshot').eq('user_id', payment.payer_id).eq('provider_kind', 'pantopus_native').in('spend_category', ['shopping', 'home_service']).gte('created_at', new Date(ms(attempt.reserved_at) - 90 * 24 * HOUR).toISOString()), 'Their holds'),
    rows(supabaseAdmin.from('Payment').select(PAYMENT).eq('payer_id', payment.payer_id).in('payment_status', [...HELD, ...PAID]).order('created_at', { ascending: false }).limit(1000), 'Their payments'),
    rows(supabaseAdmin.from('UserBlock').select('created_at').or(pair), 'Blocks'), rows(supabaseAdmin.from('UserNotificationPreferences').select('autopilot_paused_at').eq('user_id', payment.payer_id), 'The pause'), rows(supabaseAdmin.from('User').select('id, role').eq('id', payment.payer_id), 'The poster'),
    rows(supabaseAdmin.from('FeatureFlag').select('flag_name, limits, enabled_globally, enabled_for_internal_team, beta_user_ids').in('flag_name', SWITCHES), 'The switches'),
    rows(supabaseAdmin.from('GigStopRequest').select('created_at').eq('actor_id', helper).eq('late', true).eq('state', 'completed').lt('created_at', attempt.reserved_at), 'What they left'), rows(supabaseAdmin.from('GigIncident').select('created_at').eq('reported_against', helper).eq('type', 'no_show_worker').neq('status', 'dismissed').lt('created_at', attempt.reserved_at), 'Reports'),
  ]);
  const staff = ['admin', 'staff'].includes(String(person?.role || '').toLowerCase());
  const switches = flags.map((flag) => ({ on: flag.enabled_globally || (flag.enabled_for_internal_team && staff) || (flag.beta_user_ids || []).includes(payment.payer_id), changed_at: flag.limits?.changed_at || null,
    offs: flag.flag_name !== 'deal_auto_hire' ? [] : (flag.limits?.offs || []).filter((off) => !(off.keep || []).includes(payment.payer_id) && !(off.team && staff)) }));
  const lates = others.flatMap((one) => one.events.filter((event) => event.did === 'ended' && event.late && ['buyer', 'poster'].includes(event.by)).map((event) => ms(event.at)));
  const sent = ms(attempt.reserved_at);
  const days = 30 * 24 * HOUR;
  const left = stops.map((one) => ms(one.created_at));
  const helperRests = incidents.some((one) => ms(one.created_at) > sent - days + CLOCKS) || left.some((second) => second > sent - days + CLOCKS && left.some((first) => first < second && first > second - days));
  const known = await rows(supabaseAdmin.from('User').select('id, identity_check').in('id', [payment.payer_id, helper]), 'The two people');
  const identities = [payment.payer_id, helper].map((id) => known.find((one) => one.id === id));
  return { payment, gig, faults: faultsOf({ identities, attempt, payment, watch, gig, offers, others, payments, blocks, pausedAt: prefs?.autopilot_paused_at, lates, helperRests, switches, now }) };
}

/** Off for everybody, both of them: in a step of its own, which waits for the holds that are being written at this moment. */
async function turnOff(why) {
  for (let again = 1; ; again += 1) {
    const { error } = await supabaseAdmin.rpc('stop_item_holds', { p_why: why });
    if (!error) return;
    if (again >= 30) throw new Error(`Automatic bookings not stopped: ${error.message}`);
    await new Promise((done) => { setTimeout(done, 200); });
  }
}
async function mark(attempt, what, more) {
  const { data, error } = await supabaseAdmin.rpc('mark_task_hold', { p_attempt_id: attempt.id, p_did: what, p_more: more });
  if (error) throw new Error(`mark_task_hold: ${error.message}`);
  return data;
}
/** Once by its key, however often it is asked for. One that couldn't be saved is an error, and is tried again; but nobody is there to tell where the account is gone. */
const tell = (userId, gigId, { key, title, body }) => createNotification({ userId, type: 'gig_ending', title, body, icon: 'ℹ️', link: `/gigs/${gigId}`, metadata: { gig_id: gigId }, idempotencyKey: key, orThrow: true })
  .catch(async (err) => { if ((await rows(supabaseAdmin.from('User').select('id').eq('id', userId), 'The person')).length) throw err; });

// A processor listing can lead us to a booking. It cannot identify the card
// to release or the people to notify on its own.
async function reviewHold(intent) {
  const intentId = intent.id;
  const { sendAlert, SEVERITY } = require('../../alertingService');
  await sendAlert({
    severity: SEVERITY.CRITICAL, title: 'Task hold needs reconciliation',
    message: 'Check the original booking, card and any renewal before taking action.',
    metadata: { intentId }, dedup_key: `task-hold-binding-${intentId}`,
  });
  await require('../../moneyCases').noteUnknown(intent, { checked: true });
}

const originalTask = (a) => {
  const t = a?.terms_snapshot;
  return a?.provider_kind === 'pantopus_native' && a.spend_category === 'home_service'
    && a.dispatch_state !== 'claiming' && !a.events.some((event) => event.did === 'theirs')
    && t?.gig_id && t.helper_id && t.acceptance_id && t.bid_id && t.bid_id === a.provider_ref
    && t.total_cents === a.reserved_cents && Boolean(t.card?.customer_id && t.card.stripe_id);
};

async function renewing(paymentId, intentId) {
  const states = ['trying', 'stands', 'ending', 'done'];
  const [replacement] = await rows(supabaseAdmin.from('GigLegacyAuthorization').select('id')
    .eq('renews_intent_id', intentId).in('renewal_state', states).limit(1), 'Replacement hold');
  if (replacement || !paymentId) return Boolean(replacement);
  const [renewal] = await rows(supabaseAdmin.from('GigLegacyAuthorization').select('id')
    .eq('payment_id', paymentId).in('renewal_state', states).limit(1), 'Hold renewal');
  return Boolean(renewal);
}

// Read again after any wait for the processor. A payment on another bid,
// a renewal or a second link makes this a decision for a person.
async function bookingOf(attemptId, payment, intent) {
  const [a] = await rows(read().eq('id', attemptId), 'The booking');
  if (!originalTask(a) || !a.payment_id || a.payment_id !== payment?.id) return null;
  const t = a.terms_snapshot;
  const [[acceptance], [gig], links, payments, checkout] = await Promise.all([
    rows(supabaseAdmin.from('GigPaymentAcceptance').select('*').eq('id', t.acceptance_id), 'Acceptance'),
    rows(supabaseAdmin.from('Gig').select('id,user_id,accepted_by,payment_id,status,started_at').eq('id', t.gig_id), 'Task'),
    rows(supabaseAdmin.from('AgentAttempt').select('id').eq('payment_id', payment.id).limit(2), 'Payment links'),
    rows(supabaseAdmin.from('Payment').select('*').eq('metadata->>agent_attempt_id', a.id).limit(2), 'Booking payments'),
    rows(supabaseAdmin.from('Payment').select('id').eq('metadata->>acceptance_attempt_id', t.acceptance_id).limit(2), 'Checkout payments'),
  ]);
  const [current] = payments;
  if (checkout.length !== 1 || checkout[0].id !== payment.id
      || links.length !== 1 || links[0].id !== a.id || payments.length !== 1 || current.id !== payment.id
      || current.payment_status !== payment.payment_status || current.stripe_payment_intent_id !== payment.stripe_payment_intent_id
      || current.is_guest || current.booking_id || current.sold_type || current.sold_id || current.dispute_id
      || current.metadata.was_automatic || current.metadata.type || current.metadata.acceptance_attempt_id !== t.acceptance_id
      || current.stripe_customer_id !== t.card.customer_id || current.stripe_payment_method_id !== t.card.stripe_id
      || gig?.user_id !== a.user_id || acceptance?.gig_id !== t.gig_id || acceptance.bid_id !== t.bid_id
      || acceptance.payer_id !== a.user_id || acceptance.payee_id !== t.helper_id || acceptance.amount !== a.reserved_cents
      || acceptance.currency?.toLowerCase() !== 'usd' || (acceptance.payment_id && acceptance.payment_id !== current.id)
      || intent?.metadata?.agent_attempt_id !== a.id || intent.metadata.type || intent.metadata.booking_id
      || intent.metadata.offer_id || intent.metadata.listing_id || current.metadata.offer_id || current.metadata.listing_id
      || providerId(intent.payment_method) !== t.card.stripe_id || await renewing(current.id, intent.id)) return null;
  try {
    assertPaymentTerms(current, { gigId: t.gig_id, payerId: a.user_id, payeeId: t.helper_id, amount: a.reserved_cents });
    assertIntentBinding(current, intent);
    if (intent.status === 'requires_capture') assertAuthorizedIntent(current, intent);
  } catch (err) {
    if (err.code === 'payment_proof_required') return null;
    throw err;
  }
  return { gig, acceptance };
}

async function assertUnbooked(attemptId, payment, intent) {
  const proof = await bookingOf(attemptId, payment, intent);
  if (!proof || proof.gig.payment_id || proof.gig.started_at || proof.gig.status !== 'open'
      || !['initializing', 'pending', 'canceling', 'canceled'].includes(proof.acceptance.state)
      || !['authorized', 'canceled'].includes(payment.payment_status)
      || !['requires_capture', 'canceled'].includes(intent.status)
      || (payment.payment_status === 'canceled' && intent.status !== 'canceled')) {
    throw conflict('Task hold needs reconciliation');
  }
}

/** What becomes of a booking that nobody allowed: before the work it is undone without a fee and the offer waits again; from the start on a person looks. Asked again until it is through. */
async function settle(attempt, gig, payment) {
  const { title, helper_id: helper, gig_id: gigId } = attempt.terms_snapshot;
  const money = `$${(attempt.reserved_cents / 100).toFixed(2).replace('.00', '')}`;
  if (!payment?.stripe_payment_intent_id || !gig || !originalTask(attempt)) return 'person';
  const intent = await stripe.paymentIntents.retrieve(payment.stripe_payment_intent_id);
  const proof = await bookingOf(attempt.id, payment, intent);
  if (!proof || proof.gig.payment_id !== gig.payment_id || proof.gig.status !== gig.status
      || proof.gig.started_at !== gig.started_at || proof.gig.accepted_by !== gig.accepted_by) return 'person';
  // Once it was booked, whatever became of it: a look that was stopped on the way is gone on with, and says the same.
  const wasBooked = Number.isFinite(when(attempt, 'booked'));
  const sayUndone = async () => {
    // Reopening the bid already records the helper’s notice in finish_gig_stop. Only the poster needs an explanation here.
    await tell(attempt.user_id, gigId, { key: `task-watchman:${attempt.id}:poster`, title: `Our mistake: ${title}`, body: `I held ${money} on your card${wasBooked ? ` and booked ${attempt.terms_snapshot.helper_name}` : ''} in a way you hadn’t allowed. It’s undone, and you aren’t charged. I’ve stopped booking by myself.` });
    return 'undone';
  };
  const ours = await rows(supabaseAdmin.from('GigStopRequest').select('state').eq('payment_id', payment.id).eq('rollback_mode', 'payment_setup_aborted'), 'The undoing');
  // Undone by a look that ended before it could say so.
  if (ours.some((one) => one.state === 'completed') && payment.payment_status === 'canceled' && intent.status === 'canceled') return sayUndone();
  // Begun by one, and finished by gigStopService: until then it is neither booked nor undone.
  if (ours.some((one) => one.state === 'pending')) throw new Error('Its hold isn’t let go yet');
  const booked = gig.payment_id === payment.id;
  if (booked && (gig.accepted_by !== helper || proof.acceptance.state !== 'accepted'
      || proof.acceptance.payment_id !== payment.id || !['assigned', 'in_progress', 'completed'].includes(gig.status))) return 'person';
  if (booked && (gig.status !== 'assigned' || gig.started_at)) return 'begun';
  if (booked) {
    if (payment.payment_status !== 'authorized' || intent.status !== 'requires_capture') return 'person';
    if (!await undo(gig, attempt, payment)) return 'person';
  } else {
    if (gig.payment_id || gig.status !== 'open' || proof.acceptance.state === 'accepted'
        || !['authorized', 'canceled'].includes(payment.payment_status)
        || !['requires_capture', 'canceled'].includes(intent.status)) return 'person';
    await require('../../../stripe/stripeService').cancelAuthorization(payment.id, { askStripe: true, expectedTaskAttempt: attempt.id });
    const { error } = await supabaseAdmin.rpc('close_task_checkout', { p_acceptance_id: attempt.terms_snapshot.acceptance_id });
    if (error) throw new Error(error.message);
  }
  const [ended] = await rows(supabaseAdmin.from('Payment').select(PAYMENT).eq('id', payment.id), 'Released payment');
  const final = await stripe.paymentIntents.retrieve(intent.id);
  const after = await bookingOf(attempt.id, ended, final);
  if (final.status !== 'canceled' || ended?.payment_status !== 'canceled' || !after
      || after.gig.payment_id || after.gig.started_at || after.gig.status !== 'open'
      || (!booked && after.acceptance.state !== 'canceled')) return 'person';
  return sayUndone();
}
/** The work had begun: it is a person's since before this, whether or not the poster's notice could be saved. Until it is, it is tried again. */
async function sayBegun(attempt) {
  const { title, gig_id: gigId, helper_name: helper } = attempt.terms_snapshot;
  await tell(attempt.user_id, gigId, { key: `task-watchman:${attempt.id}:poster`, title: `Our mistake: ${title}`, body: `I booked ${helper} in a way you hadn’t allowed. The work has begun, so a person at Pantopus looks at it now and writes to you.` });
  const { error } = await supabaseAdmin.rpc('note_task_hold', { p_attempt_id: attempt.id, p_did: 'said', p_more: null });
  if (error) throw new Error(`note_task_hold: ${error.message}`);
}
async function undo(gig, attempt, payment) {
  const stops = require('../../gigStopService');
  const crypto = require('crypto');
  const seen = await stops.preview({ gigId: gig.id, actorId: gig.user_id, action: 'reopen_bidding' });
  if (!seen.eligible) throw new Error(`It can’t be ended now: ${seen.unavailableReason}`);
  const terms = seen.terms;
  if (terms?.paymentId !== payment.id || terms.ownerId !== attempt.user_id || terms.workerId !== gig.accepted_by
      || terms.acceptedBidId !== attempt.provider_ref || terms.amountCents !== attempt.reserved_cents
      || terms.policyFeeCents !== 0 || seen.activeRequestId) return false;
  const intent = await stripe.paymentIntents.retrieve(payment.stripe_payment_intent_id);
  const proof = await bookingOf(attempt.id, payment, intent);
  if (!proof || intent.status !== 'requires_capture' || proof.gig.payment_id !== payment.id
      || proof.gig.status !== 'assigned' || proof.gig.started_at || proof.gig.accepted_by !== gig.accepted_by
      || proof.acceptance.state !== 'accepted' || proof.acceptance.payment_id !== payment.id) return false;
  const done = await stops.execute({ gigId: gig.id, actorId: gig.user_id, action: 'reopen_bidding', sessionScope: crypto.randomBytes(32).toString('hex'), requestId: crypto.randomUUID(), expectedTerms: seen.terms, reason: null, rollbackMode: 'payment_setup_aborted' });
  if (done.status !== 'completed') throw new Error('Its hold isn’t let go yet');
  return true;
}

const FIELDS = '*';
const read = () => supabaseAdmin.from('AgentAttempt').select(FIELDS).eq('provider_kind', 'pantopus_native').eq('spend_category', 'home_service');
/** One booking. Answers fine, stopped, or known (stopped for it before: turning the switch on again isn't undone by the same one an hour later). */
async function check(given, now = Date.now()) {
  if (given.events.some((one) => one.did === 'stopped')) { await finish(given); return 'known'; }
  let seen = await judge(given, now);
  if (!seen.faults.length) return 'fine';
  // Once more, by how all of it is now: a false alarm would end it for everybody.
  const [attempt] = await rows(read().eq('id', given.id), 'The booking');
  seen = await judge(attempt, Date.now());
  if (!seen.faults.length) return 'fine';
  const why = seen.faults.join(', ');
  await turnOff(why);
  logger.error('deals.automatic_booking_not_allowed', { attemptId: attempt.id, faults: seen.faults });
  await mark(attempt, 'stopped', { why });
  await require('../../adminAlerts').notifyHoldsStopped({ offerId: null, why: seen.faults.map((key) => FAULTS[key]).join('. ') }).catch((err) => logger.error('Nobody was told that automatic bookings stopped', { error: err.message }));
  await finish((await rows(read().eq('id', attempt.id), 'The booking'))[0]);
  return 'stopped';
}
const unsaid = (attempt) => attempt.events.some((one) => one.did === 'person' && one.begun) && !attempt.events.some((one) => one.did === 'said');
const isFinished = (attempt) => attempt.events.some((one) => ['undone', 'person'].includes(one.did)) && !unsaid(attempt);
/** One look at a time: a second one would take what the first is in the middle of for something that a person must settle. Whoever finds it taken leaves it, and `settleStops` asks again. */
const turnOf = (attemptId) => `task-hold-stop:${attemptId}`;
const finish = async (attempt) => (isFinished(attempt) ? undefined : withJobLock(turnOf(attempt.id), 120, () => finishAlone(attempt.id).catch(async (err) => {
  await sayStuck(attempt.id).catch((failure) => logger.error('Nobody was told that a stopped booking isn’t undone', { attemptId: attempt.id, error: failure.message }));
  throw err;
})));
/** It is tried again every two minutes, whatever stands in its way. After an hour of that somebody at Pantopus hears of it, once: kept with its turn before the email goes out, or a failing save would send it every time. Not where none went out. */
async function sayStuck(attemptId) {
  const [attempt] = await rows(read().eq('id', attemptId), 'The booking');
  const since = when(attempt, 'stopped');
  // (With a person already: then only the poster's notice is missing.)
  if (unsaid(attempt) || !(Date.now() - since > STOP_TAKES) || (await readStateOrThrow(turnOf(attemptId)))?.said_stuck_at) return;
  if (attempt.payment_id) await require('../../moneyCases').report(`payment:${attempt.payment_id}`, { kind: 'hold_unclear', cents: attempt.reserved_cents, payment_id: attempt.payment_id, since: new Date(since).toISOString() });
  if (!(await writeState(turnOf(attemptId), { said_stuck_at: new Date().toISOString() }))) throw new Error('It couldn’t be kept that an email goes out');
  const sent = await require('../../adminAlerts').notifyBookingNotUndone({ attemptId, gigId: attempt.terms_snapshot.gig_id, since: new Date(since).toISOString() }).catch((err) => { logger.error('The email about a stopped booking failed', { attemptId, error: err.message }); return false; });
  if (!sent && !(await writeState(turnOf(attemptId), {}))) throw new Error('No email went out, and it couldn’t be kept that one still has to');
}
async function finishAlone(attemptId) {
  const [attempt] = await rows(read().eq('id', attemptId), 'The booking');
  if (isFinished(attempt)) return;
  if (unsaid(attempt)) { await sayBegun(attempt); return; }
  const { payment, gig, skip } = await judge(attempt, Date.now());
  if (skip) return;
  let outcome;
  try { outcome = await settle(attempt, gig, payment); } catch (err) {
    if (err.code !== 'payment_proof_required') throw err;
    outcome = 'person';
  }
  await mark(attempt, outcome === 'begun' ? 'person' : outcome, outcome === 'begun' ? { begun: true } : {});
  if (outcome === 'begun') await sayBegun(attempt);
}

/** Right after a booking. */
async function look(attemptId) {
  const [attempt] = await rows(read().eq('id', attemptId), 'The booking');
  if (!attempt) return 'fine';
  // (Known: another look stopped it a moment ago. Nobody hears that it is booked either.)
  return await check(attempt) === 'fine' ? 'fine' : 'stopped';
}
/** Those that it stopped for, until each is undone or with a person: every two minutes. And one that was booked while the server stopped right before the first look. */
async function settleStops(now = Date.now()) {
  const some = [...await rows(read().contains('events', JSON.stringify([{ did: 'stopped' }])).gte('updated_at', new Date(now - LOOK_BACK).toISOString()).limit(200), 'Bookings'), ...await rows(read().eq('processor_payment_state', 'authorized').gte('updated_at', new Date(now - 15 * MINUTE).toISOString()).limit(200), 'Bookings')];
  for (const attempt of some) await check(attempt, now).catch((err) => logger.error('deals.booking_not_checked', { attemptId: attempt.id, error: err.message }));
}
/** Once an hour: every one of the last weeks, and what Stripe holds for a task that no payment of ours knows of. */
async function watch(now = Date.now()) {
  const done = { looked: 0, stopped: 0 };
  const some = await all(() => read().gte('created_at', new Date(now - LOOK_BACK).toISOString()).neq('dispatch_state', 'claiming'), 'Bookings');
  for (const attempt of some) {
    done.looked += 1;
    try { if (await check(attempt, now) === 'stopped') done.stopped += 1; } catch (err) { logger.error('deals.booking_not_checked', { attemptId: attempt.id, error: err.message }); }
  }
  for (const customer of new Set(some.filter((one) => ms(one.reserved_at) > now - 8 * 24 * HOUR).map((one) => one.terms_snapshot?.card?.customer_id).filter(Boolean))) {
    try {
      for await (const intent of stripe.paymentIntents.list({ customer, created: { gte: Math.floor((now - 8 * 24 * HOUR) / 1000) }, limit: 100 })) {
        if (!intent.metadata?.agent_attempt_id || !intent.metadata.gig_id || intent.metadata.type
            || intent.metadata.booking_id || intent.metadata.listing_id || intent.metadata.offer_id || intent.status !== 'requires_capture' || intent.created * 1000 > now - GONE_WITHIN) continue;
        const [known] = await rows(supabaseAdmin.from('Payment').select('id').eq('stripe_payment_intent_id', intent.id), 'The payment');
        if (known) continue;
        const [attempt] = await rows(read().eq('id', intent.metadata.agent_attempt_id), 'The booking');
        if (attempt?.dispatch_state === 'claiming') continue;
        if (attempt?.terms_snapshot?.gig_id === intent.metadata.gig_id && attempt.events.some(event => event.did === 'theirs')) continue;
        // A renewal replaces the payment's intent before releasing the original. The renewal worker owns
        // that release. Its receipt can also finish between listing the holds and reading this payment.
        if (await renewing(attempt?.payment_id, intent.id)) continue;
        // A missing local record leaves no authoritative payment to cancel.
        // The interrupted-booking sweep owns recovery. Recheck before escalating.
        const fresh = await stripe.paymentIntents.retrieve(intent.id);
        if (fresh.status !== 'requires_capture' || fresh.id !== intent.id || providerId(fresh.customer) !== customer) continue;
        const [recorded] = await rows(supabaseAdmin.from('Payment').select('id').eq('stripe_payment_intent_id', intent.id), 'Payment recovery');
        if (!recorded && !await renewing(attempt?.payment_id, intent.id)) await reviewHold(fresh);
      }
    } catch (err) { logger.error('deals.holds_for_tasks_not_listed', { error: err.message }); }
  }
  if (done.looked) logger.info('deals.automatic_bookings_checked', done);
  return done;
}

// ─── For whoever looks (admins alone) ──────────────────────────────────────

/** Our own mistakes on work that had begun, the oldest first. */
async function list() {
  const some = await rows(read().contains('events', JSON.stringify([{ did: 'person' }])).not('events', 'cs', JSON.stringify([{ did: 'looked_at' }])).order('reserved_at', { ascending: true }).limit(100), 'Bookings');
  return Promise.all(some.map(async (attempt) => {
    const { payment, gig } = await judge(attempt, Date.now());
    const { title, helper_name: helper, poster_name: poster, gig_id: gigId } = attempt.terms_snapshot;
    return { id: attempt.id, gig_id: gigId, title, poster, helper, amount_cents: attempt.reserved_cents, payment_status: payment?.payment_status || null, task_status: gig?.status || null, hold_ends_at: attempt.provider_hold_expires_at,
      why: attempt.events.find((one) => one.did === 'stopped').why.split(', ').map((key) => FAULTS[key] || key), found_at: attempt.events.find((one) => one.did === 'stopped').at };
  }));
}
/** Looked at, with a sentence for our record. Any money for the helper is the founder's own payment, never made here. */
async function lookedAt(attemptId, adminId, sentence) {
  const [attempt] = await rows(read().eq('id', attemptId).contains('events', JSON.stringify([{ did: 'person' }])), 'The booking');
  if (!attempt) return false;
  await mark(attempt, 'looked_at', { by: adminId, note: String(sentence).slice(0, 500) });
  return true;
}

module.exports = { assertUnbooked, look, settleStops, watch, list, lookedAt, faultsOf, inHours, FAULTS };
