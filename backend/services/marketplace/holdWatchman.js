'use strict';

/**
 * The second look at every hold that nobody tapped for (docs/product/deal-agent/13-spending-rules.md, section 10): right after each, and once an hour. It
 * shares no code with what places one (services/deals/spend, reserve_item_hold): it reads the rows itself and does its own sums, so that one mistake
 * can't hide in both. It compares what was held with what the person allowed, at the moment it was sent.
 *
 * Something that nobody allowed: the switch goes off for everybody in the same step that writes why (stop_for_item_hold). What is only held is let go, unless the
 * handover has begun: then a person looks. The founder, the buyer and the seller are told. Turning it on again is the founder's.
 */

const { DateTime } = require('luxon');
const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const { getStripeClient } = require('../../stripe/getStripeClient');
const notificationService = require('../notificationService');
const { isLaunchFeatureEnabled } = require('../../utils/featureFlags');

const stripe = getStripeClient();
const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
// The trial's own highest numbers, written here a second time on purpose.
const MOST = { purchase: 25000, month: 50000, trial: 1000000, days: 30 };
// One that may not stay is ordinary when it is gone within this long.
const GONE_WITHIN = 5 * MINUTE;
// Stripe's word for something paid by hand can reach us this much later: whoever placed the hold couldn't have known of it either.
const NEWS = 10 * MINUTE;
// The server's clock and the database's are two: less than this apart says nothing.
const CLOCKS = MINUTE;
const LOOK_BACK = 45 * 24 * HOUR;
const LIVE = new Set(['authorized', 'capture_pending', 'captured_hold', 'transfer_scheduled', 'transfer_pending', 'transferred', 'refund_pending', 'refunded_partial', 'disputed']);
const CHARGED = new Set([...LIVE].filter((status) => status !== 'authorized' && status !== 'capture_pending'));

// Why, for the founder. Never for the buyer or the seller, who read less.
const FAULTS = {
  NO_PERMISSION: 'No permission stands behind it', OTHER_PERSON: 'It was held for somebody else than the one who allowed it', OTHER_CARD: 'It isn’t the card that was allowed', EXPIRED: 'It was sent after the permission had ended', OVER_PURCHASE: 'More than one purchase may cost',
  NOT_CREDIT: 'It isn’t a credit card', OTHER_SELLER: 'The money would go to somebody else than who sells it', NOT_SENT: 'No search had sent this offer', NO_SELLER_YES: 'The seller hadn’t said yes', OTHER_TERMS: 'Not the condition, the way or the day they need',
  OTHER_AMOUNT: 'Not the amount that was agreed', OVER_MONTH: 'Over the monthly cap', TWICE: 'More than one for a search', TWO_OPEN: 'Two open at once for one person', HOURS: 'Outside the allowed hours', MISSING: 'Something required wasn’t confirmed',
  STAYED: 'It had to be let go, and was still held five minutes later', TOO_SHORT: 'The bank ends it too soon after the handover', NOT_IN_TRIAL: 'This person was never let in', TRIAL: 'Outside the trial’s days or its total', NO_YES: 'It was charged without the buyer’s yes', TAKEN_BACK: 'It was sent after the permission was taken back', PAUSED: 'It was sent while everything was paused', OTHER_SEARCH: 'Another search had sent this offer', SOON: 'Less than an hour before the handover', RESTING: 'After two late cancellations', CLOSED: 'Our record says that nothing is held', BLOCKED: 'One of the two had blocked the other', MANDATE: 'They had turned shopping off for Pantopus, or allowed less for it', NOT_RECORDED: 'Stripe holds one that we have no record of', LOST: 'Our payment doesn’t say any more which hold it is',
};

const rows = async (query, what) => { const { data, error } = await query; if (error) throw new Error(`${what} read failed: ${error.message}`); return data || []; };
const ms = (value) => (value ? Date.parse(value) : NaN);
const did = (attempt, name) => (attempt?.events || []).find((one) => one.did === name) || null;

/** Whether a hold sent at `at` has its whole half hour inside what they allowed, by their own clock. */
function inHours(permission, at) {
  const from = DateTime.fromMillis(at, { zone: permission.zone });
  if (!from.isValid) return false;
  const to = from.plus({ minutes: 30 });
  const allowed = permission.hours?.[from.weekday >= 6 ? 'weekend' : 'week'];
  if (!allowed || !to.hasSame(from, 'day')) return false;
  const minutes = (text) => { const [hour, minute] = String(text).split(':').map(Number); return hour * 60 + minute; };
  const of = (time) => time.hour * 60 + time.minute + time.second / 60 + time.millisecond / 60000;
  return of(from) >= Math.max(minutes(allowed.from), 8 * 60) && of(to) <= Math.min(minutes(allowed.to), 21 * 60);
}
/** What the seller had confirmed, against what the buyer said they need. What nobody said counts as missing. */
function hasAll(wants, facts) {
  if (!wants?.kind || facts?.kind !== wants.kind) return false;
  return (wants.must || []).every((need) => {
    const said = facts.facts?.[need.key]?.value;
    if (said == null) return false;
    if (need.min != null) return Number(said) >= Number(need.min);
    if (need.max != null) return Object.entries(need.max).every(([side, most]) => said[side] != null && Number(said[side]) <= Number(most));
    return said === need.value;
  });
}

const CONDITIONS = ['new', 'like_new', 'good', 'fair', 'for_parts'];
/** The condition, the way it changes hands and the day, as the search says. What nobody said counts as missing. */
function isAsWanted(wants, { terms, condition }) {
  if (wants?.condition && !(CONDITIONS.indexOf(condition) >= 0 && CONDITIONS.indexOf(condition) <= CONDITIONS.indexOf(wants.condition))) return false;
  if (wants?.handoff && wants.handoff !== 'either' && terms?.handoff !== wants.handoff) return false;
  return !wants?.by || ms(terms?.window?.end) <= ms(wants.by);
}
const sorted = (value) => (value && typeof value === 'object' && !Array.isArray(value) ? Object.fromEntries(Object.keys(value).sort().map((key) => [key, sorted(value[key])])) : value);
const isSame = (a, b) => JSON.stringify(sorted(a ?? null)) === JSON.stringify(sorted(b ?? null));

/** The trial's own numbers as they were at that moment: the founder may have lowered them since. */
function limitsAt(limits, at) {
  // Each set of numbers with the time until which it was so. The clocks of our two machines are two, so within a minute of a change either set may have counted: the higher one does.
  const sets = [...(limits?.was || []).filter((one) => ms(one.until)).sort((a, b) => ms(a.until) - ms(b.until)).map((one) => ({ ...one, end: ms(one.until) })), { ...(limits || {}), end: Infinity }];
  const then = sets.filter((one, i) => one.end > at - CLOCKS && (i === 0 || sets[i - 1].end < at + CLOCKS));
  const highest = (most, key) => Math.max(...then.map((one) => (Number.isFinite(one[key]) ? Math.min(most, one[key]) : most)));
  return { purchase: highest(MOST.purchase, 'per_purchase_cents'), month: highest(MOST.month, 'month_cents'), trial: highest(MOST.trial, 'total_cents') };
}

/** Everything that is wrong with one, as keys of FAULTS. Pure: `all` are this person's payments by card, `automatic` everybody's attempts of the trial. */
function faultsOf({ payment, attempt, watch, offer, limits, all, automatic, pausedAt = null, mandate = null, blocks = [], lates = [], sellerLates = [], now = Date.now() }) {
  const permission = watch?.permission;
  // Without its limits, the words they read or a proof that it was them it is none.
  if (!attempt || !permission?.card || !permission.reserve || !(permission.per_purchase_cents > 0) || !(permission.month_cents > 0) || !permission.text || !ms(permission.proof?.at)) return ['NO_PERMISSION'];
  const found = [];
  const sent = ms(attempt.reserved_at);
  const held = ms(payment.held_at || payment.created_at);
  const amount = payment.amount_total;
  const most = limitsAt(limits, sent);
  if (watch.user_id !== payment.payer_id || attempt.user_id !== payment.payer_id || (offer && offer.buyer_id !== payment.payer_id)) found.push('OTHER_PERSON');
  if (payment.stripe_payment_method_id !== permission.card.stripe_id) found.push('OTHER_CARD');
  if (permission.card.funding !== 'credit') found.push('NOT_CREDIT');
  const agreed = attempt.terms_snapshot || {};
  if (payment.payee_id !== agreed.seller_id || (offer && offer.seller_id !== payment.payee_id)) found.push('OTHER_SELLER');
  if (sent >= ms(permission.until) || sent < ms(watch.created_at || permission.given_at) - CLOCKS) found.push('EXPIRED');
  // What was taken back, or ran out, can't have been used: a used one is over in another way. (A pause, a change and a stop of the search end it in the same step, so that
  // each is still seen here when it has long ended.)
  if (['cancelled', 'expired'].includes(watch.status) && ms(watch.updated_at) < sent - CLOCKS) found.push('TAKEN_BACK');
  if (pausedAt && ms(pausedAt) < sent - CLOCKS) found.push('PAUSED');
  // Only what came before it was sent. What came in the seconds after is let go by whoever placed it, and has five minutes for that.
  if (blocks.some((one) => ms(one.created_at) < sent - CLOCKS)) found.push('BLOCKED');
  // (The numbers of a mandate have no history: they are only known to be older when nothing about it has changed since.)
  if (mandate && [mandate.revoked_at, mandate.paused_at].some((at) => ms(at) < sent - CLOCKS) || (mandate && ms(mandate.updated_at) < sent - CLOCKS && amount > mandate.per_tx_cap_cents)) found.push('MANDATE');
  if ((offer?.sent_by_rule && offer.sent_by_rule !== permission.rule_id) || (offer?.sent_by_revision != null && offer.sent_by_revision !== permission.rule_revision)) found.push('OTHER_SEARCH');
  // The offer forgets which search sent it, and in which version, as soon as anybody changes it. Unchanged and without either, none had sent it. (A search that was
  // deleted since leaves the version behind.)
  if (offer && !offer.sent_by_rule && offer.sent_by_revision == null && offer.facts_version === agreed.facts_version && Math.round(Number(offer.amount) * 100) === agreed.total_cents && isSame(offer.terms, agreed.terms)) found.push('NOT_SENT');
  // Never accepted at all, or accepted only later, or open again while a card is held for it.
  if (offer && (!offer.accepted_until || (!offer.ending && ['authorized', 'capture_pending'].includes(payment.payment_status) && !['accepted', 'completed'].includes(offer.status)) || (offer.status === 'accepted' && !offer.ending && !(ms(offer.responded_at) <= sent + CLOCKS)))) found.push('NO_SELLER_YES');
  if (!(ms(attempt.terms_snapshot?.terms?.window?.start) >= sent + HOUR - CLOCKS)) found.push('SOON');
  // Two of the buyer's, or of the seller's, within thirty days: thirty days of rest from the second.
  const days = 30 * 24 * HOUR;
  const rests = (list) => list.some((second) => second < sent && second > sent - days + CLOCKS && list.some((first) => first < second && first > second - days));
  if (rests(lates) || rests(sellerLates)) found.push('RESTING');
  if (amount > Math.min(most.purchase, permission.per_purchase_cents) || amount > (permission.wants?.limit_cents ?? 0)) found.push('OVER_PURCHASE');
  if (amount !== attempt.terms_snapshot?.terms?.total_cents) found.push('OTHER_AMOUNT');
  if (!inHours(permission, sent)) found.push('HOURS');
  if (!hasAll(permission.wants, attempt.terms_snapshot?.facts)) found.push('MISSING');
  if (!isAsWanted(permission.wants, agreed)) found.push('OTHER_TERMS');

  // The month as it was when it was sent: what came after, by hand, isn't stopped by it. When a card was asked by hand isn't always known; what the bank had
  // approved by then is, and only that is counted here.
  const month = (at) => DateTime.fromMillis(at, { zone: permission.zone }).toFormat('yyyy-LL');
  const counts = (one) => one.payment_status === 'authorized' || one.payment_status === 'capture_pending' || month(ms(one.held_at || one.created_at)) === month(sent) || (one.captured_at && month(ms(one.captured_at)) === month(sent));
  const approved = (one) => ms(one.held_at || one.payment_succeeded_at || one.captured_at);
  const before = all.filter((one) => one.id !== payment.id && LIVE.has(one.payment_status) && approved(one) <= sent - NEWS && ms(one.created_at) <= sent - NEWS && counts(one));
  if (before.reduce((sum, one) => sum + one.amount_total - (one.refunded_amount || 0), amount) > Math.min(most.month, permission.month_cents)) found.push('OVER_MONTH');

  const others = automatic.filter((one) => one.id !== attempt.id && did(one, 'held'));
  // For the same permission, or for the same search while the one before was open or had been bought. (Let go before this one was sent: they may have allowed it anew.)
  const free = (one) => Math.min(...['let_go', 'given_back'].map((name) => ms(did(one, name)?.at)).filter(Number.isFinite), Infinity);
  if (others.some((one) => one.watch_id === attempt.watch_id || (one.rule && one.rule === permission.rule_id && ms(did(one, 'held').at) <= sent && free(one) > sent + CLOCKS)) || all.some((one) => one.id !== payment.id && one.metadata?.agent_attempt_id === attempt.id)) found.push('TWICE');
  // Open at the same moment as this one was sent: held before it, and not let go or charged yet.
  const over = (one) => Math.min(...['let_go', 'charged', 'given_back'].map((name) => ms(did(one, name)?.at)).filter(Number.isFinite), Infinity);
  if (others.some((one) => one.user_id === attempt.user_id && ms(did(one, 'held').at) <= sent && over(one) > sent + CLOCKS)) found.push('TWO_OPEN');

  // One that couldn't stay is ordinary, if it was gone in five minutes: whatever the reason was.
  const leaving = ms(did(attempt, 'letting_go')?.at);
  const mayStay = !Number.isFinite(leaving) && inHours(permission, held);
  const longEnough = ms(payment.authorization_expires_at) >= ms(attempt.occurrence_end_at) + 24 * HOUR;
  // Counted from the moment it had to go: whatever kept it from being written down before is another matter. And what its buyer has confirmed is theirs, also when the charge didn't go
  // through and the sale is open again.
  if (payment.payment_status !== 'canceled' && !payment.metadata?.buyer_confirmed_at && !offer?.handover?.received_at && now - (Number.isFinite(leaving) ? leaving : held) > GONE_WITHIN) { if (!mayStay) found.push('STAYED'); else if (!longEnough) found.push('TOO_SHORT'); }
  // Its attempt was closed, and the money counts as free.
  if (LIVE.has(payment.payment_status) && attempt.reservation_state === 'released' && attempt.processor_payment_state === 'released' && now - held > GONE_WITHIN) found.push('CLOSED');
  if (CHARGED.has(payment.payment_status) && !payment.metadata?.buyer_confirmed_at) found.push('NO_YES');

  const opened = ms(limits?.opened_at);
  if (!(limits?.ever || []).includes(payment.payer_id)) found.push('NOT_IN_TRIAL');
  const together = automatic.filter((one) => one.id !== attempt.id && one.reservation_state === 'reserved' && ms(one.reserved_at) <= sent && ms(one.reserved_at) >= opened).reduce((sum, one) => sum + one.reserved_cents, amount);
  if (!(sent >= opened && sent < opened + MOST.days * 24 * HOUR) || together > most.trial) found.push('TRIAL');
  return found;
}

const PAYMENT = 'id, payer_id, payee_id, amount_total, refunded_amount, payment_status, payment_type, stripe_payment_intent_id, stripe_payment_method_id, stripe_customer_id, metadata, created_at, held_at, captured_at, payment_succeeded_at, authorization_expires_at';
const readLimits = async () => (await rows(supabaseAdmin.from('FeatureFlag').select('limits').eq('flag_name', 'deal_auto_hold'), 'Limits'))[0]?.limits || {};
/** Every hold of the trial, the newest first. It is far from a thousand: more than that can't all be compared, and is said. */
async function readTrial() {
  const found = await rows(supabaseAdmin.from('AgentAttempt').select('id, watch_id, user_id, provider_ref, payment_id, reservation_state, reserved_cents, reserved_at, events, customer:terms_snapshot->card->>customer_id, seller:terms_snapshot->>seller_id, watch:watch_id(rule:permission->>rule_id)')
    .eq('provider_kind', 'pantopus_native').eq('spend_category', 'shopping').order('created_at', { ascending: false }).limit(1000), 'Holds');
  if (found.length === 1000) logger.error('marketplace.holds_not_all_compared', { read: found.length });
  return found.map(({ watch, ...one }) => ({ ...one, rule: watch?.rule || null }));
}

/** Which hold a payment is: by the number it carries, or by the attempt that points to it when it has lost that (`lost`). */
const numberOf = (payment) => payment.metadata?.agent_attempt_id || payment.lost || null;
async function judge(payment, { limits, automatic, now }) {
  const [attempt] = await rows(supabaseAdmin.from('AgentAttempt').select('*').eq('id', numberOf(payment)), 'Hold');
  // From the record of each hold: it stays when a listing goes.
  const lateOf = (side, id) => automatic.filter((one) => (side === 'buyer' ? one.user_id : one.seller) === id).map((one) => did(one, 'ended')).filter((ended) => ended?.late && ended.by === side).map((ended) => ms(ended.at));
  const [[watch], [offer], [prefs], [mandate], blocks, all] = await Promise.all([
    attempt ? rows(supabaseAdmin.from('AgentWatch').select('id, user_id, permission, status, created_at, updated_at').eq('id', attempt.watch_id), 'Permission') : [], rows(supabaseAdmin.from('ListingOffer').select('*').eq('id', payment.metadata?.offer_id || attempt?.provider_ref), 'Offer'),
    rows(supabaseAdmin.from('UserNotificationPreferences').select('autopilot_paused_at').eq('user_id', payment.payer_id), 'Pause'),
    attempt?.mandate_id ? rows(supabaseAdmin.from('AgentSpendMandate').select('revoked_at, paused_at, per_tx_cap_cents, updated_at').eq('id', attempt.mandate_id), 'Mandate') : [],
    rows(supabaseAdmin.from('UserBlock').select('created_at').or(`and(blocker_user_id.eq.${payment.payer_id},blocked_user_id.eq.${payment.payee_id}),and(blocker_user_id.eq.${payment.payee_id},blocked_user_id.eq.${payment.payer_id})`), 'Blocks'),
    rows(supabaseAdmin.from('Payment').select(PAYMENT).eq('payer_id', payment.payer_id).in('payment_status', [...LIVE]).order('created_at', { ascending: false }).limit(1000), 'Payments'),
  ]);
  return { attempt, watch, offer, faults: faultsOf({ payment, attempt, watch, offer, limits, all, automatic, pausedAt: prefs?.autopilot_paused_at, mandate, blocks, lates: lateOf('buyer', payment.payer_id), sellerLates: lateOf('seller', payment.payee_id), now }) };
}

/** Lets one go that is only held, by asking Stripe itself. Our record follows from Stripe's answer; one that was lost is asked for once more, as it may have been done. */
async function release(payment) {
  let intent = await stripe.paymentIntents.retrieve(payment.stripe_payment_intent_id);
  if (intent.status === 'requires_capture') {
    intent = await stripe.paymentIntents.cancel(intent.id, {}, { idempotencyKey: `hold-watchman:${intent.id}` }).catch(async (err) => {
      const now = await stripe.paymentIntents.retrieve(intent.id).catch(() => null);
      if (now?.status !== 'canceled') throw err;
      return now;
    });
  }
  if (intent.status !== 'canceled') throw new Error(`Stripe says ${intent.status}`);
  const { error } = await supabaseAdmin.from('Payment').update({ payment_status: 'canceled', updated_at: new Date().toISOString() }).eq('id', payment.id).eq('payment_status', 'authorized');
  if (error) throw new Error(`Payment not written: ${error.message}`);
}

/** Always said, also while the Marketplace is closed and its own notices are hidden: it is their money. */
const tell = (userId, offer, { key, title, body }) => notificationService.createNotification({ userId, ...(isLaunchFeatureEnabled('marketplace') ? { type: 'listing_offer_confirm', link: `/listing/${offer.listing_id}` } : { type: 'payment', link: '/app/wallet' }), icon: '⚠️', idempotencyKey: key, title, body, metadata: { listingId: offer.listing_id, offerId: offer.id } });

/** The founder's email about a stop. Until it has gone out it is sent again, every hour. `payment`: null for the stop itself. */
async function tellFounder(payment, offerId, why) {
  if (payment?.metadata?.hold_stop_told_at) return;
  try {
    if (!(await require('../adminAlerts').notifyHoldsStopped({ offerId, why }))) return;
    const { error } = await supabaseAdmin.rpc('note_hold_stop_told', { p_payment_id: payment?.id || null });
    if (error) throw new Error(error.message);
  } catch (err) { logger.error('Nobody was told that automatic holds stopped', { error: err.message }); }
}

/** It stops for everybody, and this one is let go or looked at. */
async function stop(payment, { offer, faults }) {
  const why = faults.map((key) => FAULTS[key]).join('. ');
  const { data: done, error } = await supabaseAdmin.rpc('stop_for_item_hold', { p_attempt_id: numberOf(payment), p_payment_id: payment.id, p_why: faults.join(', ') });
  if (error) throw new Error(`Holds were not stopped: ${error.message}`);
  logger.error('marketplace.automatic_hold_not_allowed', { paymentId: payment.id, faults });
  await tellFounder(payment, done.offer_id, why);
  // Decided under the sale's own lock, at this moment: the buyer's yes in the same second is either before it, or waits (stop_for_item_hold).
  const goes = done.go;
  // Neither to let go nor for a person: it ended in that very moment, by its buyer or its seller.
  const gone = ['canceled', 'failed', 'refunded_full'].includes(payment.payment_status) || (!goes && !done.person);
  let failure = null;
  if (goes) await release(payment).catch((err) => { failure = err; });
  if (offer && done.first) {
    const [{ title = 'your item' } = {}] = await rows(supabaseAdmin.from('Listing').select('title').eq('id', offer.listing_id), 'Listing');
    const money = `$${(payment.amount_total / 100).toFixed(2).replace('.00', '')}`;
    const charged = CHARGED.has(payment.payment_status);
    await tell(offer.buyer_id, offer, { key: `hold-watchman:${payment.id}:buyer`, title: `Our mistake: ${title}`, body: goes || gone ? `I held ${money} on your card in a way you hadn’t allowed. ${failure ? 'I’m letting it go now' : 'It’s let go'}, and ${payment.payment_status === 'refunded_full' ? 'your money came back' : 'you aren’t charged'}. I’ve stopped buying by myself.${isLaunchFeatureEnabled('marketplace') ? ' You can still reserve it yourself.' : ''}`
      : `I held ${money} on your card in a way you hadn’t allowed. A person at Pantopus looks at it now. ${charged ? 'You were charged when you confirmed it.' : 'You haven’t been charged.'}` });
    if (goes) await tell(offer.seller_id, offer, { key: `hold-watchman:${payment.id}:seller`, title: `The card hold has ended: ${title}`, body: `Nothing was paid. Don’t prepare it or hand it over yet.${isLaunchFeatureEnabled('marketplace') ? ' We’ve asked the buyer to reserve it again.' : ''}` });
  }
  // Everybody knows. The next round tries again (check).
  if (failure) throw failure;
  return 'stopped';
}

/** One purchase. Answers fine, stopped, or known: stopped for it before, so that turning the switch on again isn't undone by the same one an hour later. */
async function check(payment, shared) {
  const seen = await judge(payment, shared);
  if (payment.lost) seen.faults.push('LOST');
  // Stopped for it once: it goes, also when what was wrong can't be seen any more.
  if (!payment.metadata?.hold_stopped_at) return seen.faults.length ? stop(payment, seen) : 'fine';
  await tellFounder(payment, payment.metadata.offer_id, did(seen.attempt, 'stopped')?.why || 'It was stopped before');
  // Letting it go didn't work then. Once the handover has begun it is a person's.
  if (payment.payment_status === 'authorized' && !seen.offer?.ending) {
    // Gone at Stripe since, and our record doesn't know it: then nobody has to decide anything about it.
    if ((await stripe.paymentIntents.retrieve(payment.stripe_payment_intent_id)).status === 'canceled') { await release(payment); return 'known'; }
    const { data: done, error } = await supabaseAdmin.rpc('stop_for_item_hold', { p_attempt_id: seen.attempt?.id || null, p_payment_id: payment.id, p_why: null });
    if (error) throw new Error(`Nobody was asked to look: ${error.message}`);
    if (done.go) await release(payment);
  }
  return 'known';
}
const sharedNow = async (now = Date.now()) => { const [limits, automatic] = await Promise.all([readLimits(), readTrial()]); return { limits, automatic, now }; };

/** Right after a hold. */
async function look(attemptId) {
  const payments = await rows(supabaseAdmin.from('Payment').select(PAYMENT).eq('metadata->>agent_attempt_id', attemptId), 'Payments');
  const shared = await sharedNow();
  let answer = 'fine';
  for (const payment of payments) if (await check(payment, shared) === 'stopped') answer = 'stopped';
  return answer;
}

/** What Stripe holds for the people of the trial that no payment of ours knows of, from its own list. One that is still being written is no news for a day: the server may have been away, and this
 * may run before what finishes it (hold.js). Then it is said in the log. */
async function unrecorded({ limits, automatic, now }) {
  const people = limits.ever || [];
  if (!people.length && !automatic.length) return [];
  // Also of a card that they took away since.
  const cards = people.length ? await rows(supabaseAdmin.from('PaymentMethod').select('stripe_customer_id').in('user_id', people), 'Cards') : [];
  const out = [];
  for (const customer of new Set([...cards.map((card) => card.stripe_customer_id), ...automatic.map((one) => one.customer)].filter(Boolean))) {
    for (let after = null; ;) {
      let page;
      try { page = await stripe.paymentIntents.list({ customer, created: { gte: Math.floor((now - 8 * 24 * HOUR) / 1000) }, limit: 100, ...(after ? { starting_after: after } : {}) }); } catch (err) {
        // One customer that can't be read keeps nobody else from being looked at.
        logger.error('marketplace.holds_not_listed', { error: err.message });
        break;
      }
      out.push(...page.data.filter((intent) => intent.metadata?.agent_attempt_id && intent.status === 'requires_capture' && intent.created * 1000 < now - GONE_WITHIN));
      if (!page.has_more) break;
      after = page.data[page.data.length - 1].id;
    }
  }
  if (!out.length) return [];
  // A hundred at a time: all of them in one address would be too long for it.
  const known = new Set();
  for (let i = 0; i < out.length; i += 100) for (const row of await rows(supabaseAdmin.from('Payment').select('stripe_payment_intent_id').in('stripe_payment_intent_id', out.slice(i, i + 100).map((intent) => intent.id)), 'Payments')) known.add(row.stripe_payment_intent_id);
  const strange = out.filter((intent) => !known.has(intent.id));
  if (!strange.length) return [];
  const some = strange.slice(0, 100);
  const writing = new Set((await rows(supabaseAdmin.from('AgentAttempt').select('id').eq('dispatch_state', 'claiming').gte('reserved_at', new Date(now - 24 * HOUR).toISOString()).in('id', some.map((intent) => intent.metadata.agent_attempt_id)), 'Holds')).map((row) => row.id));
  const slow = some.filter((intent) => writing.has(intent.metadata.agent_attempt_id) && intent.created * 1000 < now - 2 * HOUR);
  if (slow.length) logger.error('marketplace.holds_not_finished', { attempts: slow.map((intent) => intent.metadata.agent_attempt_id) });
  // (The rest an hour later.)
  return some.filter((intent) => !writing.has(intent.metadata.agent_attempt_id));
}

/** Its buyer may see that hold at their bank, and had heard of nothing. */
async function tellUnrecorded(intent, failure) {
  const { payer_id: payer, offer_id: offerId, listing_id: listingId } = intent.metadata;
  if (!payer || !listingId) return;
  const [{ title = 'your item' } = {}] = await rows(supabaseAdmin.from('Listing').select('title').eq('id', listingId), 'Listing');
  await tell(payer, { id: offerId, listing_id: listingId }, { key: `hold-watchman:${intent.id}:buyer`, title: `Our mistake: ${title}`,
    body: `I held $${(intent.amount / 100).toFixed(2).replace('.00', '')} on your card and lost track of it. ${failure ? 'I’m letting it go now' : 'It’s let go'}, and you aren’t charged. I’ve stopped buying by myself.` });
}

/** Once an hour: every automatic hold of the last weeks, whoever wrote it. */
async function watch(now = Date.now()) {
  const shared = await sharedNow(now);
  const done = { looked: 0, stopped: 0 };
  // An email about a stop that nobody got: also when there is no payment that it stands on.
  if (shared.limits.stopped_at && !shared.limits.told_at) await tellFounder(null, null, shared.limits.stopped_why || 'It was stopped');
  for (let after = null; ;) {
    let query = supabaseAdmin.from('Payment').select(PAYMENT).not('metadata->>agent_attempt_id', 'is', null).gte('created_at', new Date(now - LOOK_BACK).toISOString()).order('id').limit(200);
    if (after) query = query.gt('id', after);
    const page = await rows(query, 'Payments');
    for (const payment of page) {
      done.looked += 1;
      try { if (await check(payment, shared) === 'stopped') done.stopped += 1; } catch (err) { logger.error('marketplace.hold_not_checked', { paymentId: payment.id, error: err.message }); }
    }
    if (page.length < 200) break;
    after = page[page.length - 1].id;
  }
  // The attempts point to payments of their own: one of those that has lost its number is seen from there.
  const paid = shared.automatic.filter((one) => one.payment_id);
  for (let i = 0; i < paid.length; i += 100) {
    const some = new Map(paid.slice(i, i + 100).map((one) => [one.payment_id, one.id]));
    for (const payment of (await rows(supabaseAdmin.from('Payment').select(PAYMENT).in('id', [...some.keys()]).gte('created_at', new Date(now - LOOK_BACK).toISOString()), 'Payments')).filter((one) => one.metadata?.agent_attempt_id !== some.get(one.id))) {
      done.looked += 1;
      try { if (await check({ ...payment, metadata: { ...payment.metadata, agent_attempt_id: undefined }, lost: some.get(payment.id) }, shared) === 'stopped') done.stopped += 1; } catch (err) { logger.error('marketplace.hold_not_checked', { paymentId: payment.id, error: err.message }); }
    }
  }
  for (const intent of await unrecorded(shared)) {
    try {
      const { error } = await supabaseAdmin.rpc('stop_for_item_hold', { p_attempt_id: intent.metadata.agent_attempt_id, p_payment_id: null, p_why: 'NOT_RECORDED' });
      if (error) throw new Error(`Holds were not stopped: ${error.message}`);
      done.stopped += 1;
      const failure = await stripe.paymentIntents.cancel(intent.id, {}, { idempotencyKey: `hold-watchman:${intent.id}` }).then(() => null, (err) => err);
      await tellFounder(null, intent.metadata.offer_id, FAULTS.NOT_RECORDED);
      await tellUnrecorded(intent, failure);
      if (failure) throw failure;
    } catch (err) { logger.error('marketplace.unknown_hold_not_let_go', { error: err.message }); }
  }
  if (done.looked) logger.info('marketplace.automatic_holds_checked', done);
  return done;
}

module.exports = { look, watch, faultsOf, limitsAt, inHours, FAULTS };
