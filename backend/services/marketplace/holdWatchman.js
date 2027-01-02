'use strict';

/**
 * The second look at every hold that nobody tapped for (docs/product/deal-agent/13-spending-rules.md, section 10): right after each, and once an hour. It
 * shares no code with what places one (services/deals/spend, reserve_item_hold): it reads the rows itself and does its own sums, so that one mistake
 * can't hide in both. It compares what was held with what the person allowed, at the moment it was sent.
 *
 * Something that nobody allowed: the switch goes off for everybody first, in a step that waits for nothing of the sale (stop_item_holds_for), and what becomes of this one follows, tried again
 * until it is through (mark_item_hold_stopped). What is only held is let go, unless the
 * handover has begun: then a person looks. The founder, the buyer and the seller are told. Turning it on again is the founder's.
 */

const { DateTime } = require('luxon');
const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const { getStripeClient } = require('../../stripe/getStripeClient');
const { assertIntentBinding } = require('../../stripe/gigPaymentProof');
const { isHoldGoingBack } = require('../../stripe/paymentStateMachine');
const notificationService = require('../notificationService');
const { isLaunchFeatureEnabled } = require('../../utils/featureFlags');

const stripe = getStripeClient();
const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
// The highest numbers for a purchase and for a person's month, written here a second time on purpose.
const MOST = { purchase: 25000, month: 50000 };
// One that may not stay is ordinary when it is gone within this long.
const GONE_WITHIN = 5 * MINUTE;
// Stripe's word for something paid by hand can reach us this much later: whoever placed the hold couldn't have known of it either.
const NEWS = 10 * MINUTE;
// The server's clock and the database's are two: less than this apart says nothing.
const CLOCKS = MINUTE;
const LOOK_BACK = 45 * 24 * HOUR;
const LIVE = new Set(['authorized', 'capture_pending', 'captured_hold', 'transfer_scheduled', 'transfer_pending', 'transferred', 'refund_pending', 'refunded_partial', 'disputed']);
const CHARGED = new Set([...LIVE].filter((status) => status !== 'authorized' && status !== 'capture_pending'));
const isCharged = (payment) => CHARGED.has(payment.payment_status) && !isHoldGoingBack(payment);

// Why, for the founder. Never for the buyer or the seller, who read less.
const FAULTS = {
  NO_PERMISSION: 'No permission stands behind it', OTHER_PERSON: 'It was held for somebody else than the one who allowed it', OTHER_CARD: 'It isn’t the card that was allowed', EXPIRED: 'It was sent after the permission had ended', OVER_PURCHASE: 'More than one purchase may cost',
  NOT_CREDIT: 'It isn’t a credit card', OTHER_SELLER: 'The money would go to somebody else than who sells it', NOT_SENT: 'No search had sent this offer', NO_SELLER_YES: 'The seller hadn’t said yes', OTHER_TERMS: 'Not the condition, the way or the day they need',
  OTHER_AMOUNT: 'Not the amount that was agreed', OVER_MONTH: 'Over the monthly cap', TWICE: 'More than one for a search', TWO_OPEN: 'Two open at once for one person', HOURS: 'Outside the allowed hours', MISSING: 'Something required wasn’t confirmed',
  STAYED: 'It had to be let go, and was still held five minutes later', TOO_SHORT: 'The bank ends it too soon after the handover', OFF: 'It was sent while automatic holds were off for them', NO_YES: 'It was charged without the buyer’s yes', TAKEN_BACK: 'It was sent after the permission was taken back', PAUSED: 'It was sent while everything was paused', OTHER_SEARCH: 'Another search had sent this offer', SOON: 'Less than an hour before the handover', RESTING: 'After two late cancellations', CLOSED: 'Our record says that nothing is held', BLOCKED: 'One of the two had blocked the other', MANDATE: 'They had turned shopping off for Pantopus, or allowed less for it', NOT_RECORDED: 'Stripe holds one that we have no record of', LOST: 'Our payment doesn’t say any more which hold it is',
};

const rows = async (query, what) => { const { data, error } = await query; if (error) throw new Error(`${what} read failed: ${error.message}`); return data || []; };
const ms = (value) => (value ? Date.parse(value) : NaN);
const did = (attempt, name) => (attempt?.events || []).find((one) => one.did === name) || null;

/** A time of theirs in minutes, or null when it isn't written as 08:00, in quarters of an hour. */
const clockOf = (text) => { const [, hour, minute] = /^(\d\d):(00|15|30|45)$/.exec(String(text)) || []; return hour === undefined || Number(hour) > 23 ? null : Number(hour) * 60 + Number(minute); };
/** One kind of day: { any } , { from, to } in minutes, or null for whatever says neither. That is no permission, and never "any time". */
function dayOf(one) {
  if (!one || typeof one !== 'object') return null;
  if ('any' in one) return one.any === true && Object.keys(one).length === 1 ? { any: true } : null;
  const [from, to] = [clockOf(one.from), clockOf(one.to)];
  return from === null || to === null || from === to ? null : { from, to };
}
/** Whether a hold sent at `at` has its whole half hour inside what they allowed, by their own clock, minute by minute. Hours past midnight belong to the day on which they begin. */
function inHours(permission, at) {
  const days = { week: dayOf(permission.hours?.week), weekend: dayOf(permission.hours?.weekend) };
  if (!days.week || !days.weekend || !DateTime.fromMillis(at, { zone: permission.zone }).isValid) return false;
  const on = (date) => (date.weekday >= 6 ? days.weekend : days.week);
  const has = (ms_) => {
    const here = DateTime.fromMillis(ms_, { zone: permission.zone });
    const now = here.hour * 60 + here.minute;
    const [today, before] = [on(here), on(here.minus({ days: 1 }))];
    if (today.any || (now >= today.from && (today.to < today.from || now < today.to))) return true;
    return !before.any && before.to < before.from && now < before.to;
  };
  for (let minute = 0; minute < 30; minute += 1) if (!has(at + minute * MINUTE)) return false;
  return has(at + 30 * MINUTE - 1);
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

/** The highest numbers as they were at that moment: the founder may have lowered them since. */
function limitsAt(limits, at) {
  // Each set of numbers with the time until which it was so. The clocks of our two machines are two, so within a minute of a change either set may have counted: the higher one does.
  const sets = [...(limits?.was || []).filter((one) => ms(one.until)).sort((a, b) => ms(a.until) - ms(b.until)).map((one) => ({ ...one, end: ms(one.until) })), { ...(limits || {}), end: Infinity }];
  const then = sets.filter((one, i) => one.end > at - CLOCKS && (i === 0 || sets[i - 1].end < at + CLOCKS));
  const highest = (most, key) => Math.max(...then.map((one) => (Number.isFinite(one[key]) ? Math.min(most, one[key]) : most)));
  return { purchase: highest(MOST.purchase, 'per_purchase_cents'), month: highest(MOST.month, 'month_cents') };
}

const isStaff = (person) => ['admin', 'staff'].includes(String(person?.role || '').toLowerCase());
/**
 * Whether one of the switches it stands on was off for them at that moment, as far as it can be known: it is off for them now, and nobody has changed it since before. Both times are the
 * database's own, so the very next moment after a stop counts. With one that is on for our own people alone, whether they were one of them is only known while nothing about them has changed since (the database writes `updated_at` whenever a role changes).
 */
const wasOff = (limits, person, at) => (limits?.switches || []).some((one) => !one.everybody && !one.people.includes(person?.id) && ms(one.changed_at) < at && (!one.team || (!isStaff(person) && ms(person?.updated_at) < at)));

/** Whether it was sent under a permission from before the switch had gone off for them, also when it was on again by then (`limits.offs`: when somebody lost it, and who kept it). */
const wasOver = (limits, person, given, at) => (limits?.offs || []).some((off) => ms(off.at) > given && ms(off.at) < at && !(off.keep || []).includes(person?.id) && (!off.team || (!isStaff(person) && ms(person?.updated_at) < ms(off.at))));

/** Everything that is wrong with one, as keys of FAULTS. Pure: `all` are this person's payments by card, `automatic` their attempts. */
function faultsOf({ payment, attempt, watch, offer, limits, all, automatic, pausedAt = null, mandate = null, blocks = [], lates = [], sellerLates = [], payer = null, now = Date.now() }) {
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
  // (A late or no-show fee counts as what was charged.)
  const paid = (one) => (one.metadata?.gig_fee?.state === 'captured' ? one.metadata.gig_fee.fee_cents : one.amount_total);
  if (before.reduce((sum, one) => sum + paid(one) - (one.refunded_amount || 0), amount) > Math.min(most.month, permission.month_cents)) found.push('OVER_MONTH');

  const others = automatic.filter((one) => one.id !== attempt.id && did(one, 'held'));
  // For the same permission, or for the same search while the one before was open or had been bought. (Let go before this one was sent: they may have allowed it anew.)
  const free = (one) => Math.min(...['let_go', 'given_back'].map((name) => ms(did(one, name)?.at)).filter(Number.isFinite), Infinity);
  if (others.some((one) => one.watch_id === attempt.watch_id || (one.rule && one.rule === permission.rule_id && ms(did(one, 'held').at) <= sent && free(one) > sent + CLOCKS))
      || (attempt.payment_id && payment.id !== attempt.payment_id)) found.push('TWICE');
  // Open at the same moment as this one was sent: held before it, and not let go or charged yet.
  const over = (one) => Math.min(...['let_go', 'charged', 'given_back', 'fee', 'theirs'].map((name) => ms(did(one, name)?.at)).filter(Number.isFinite), Infinity);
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
  if (isCharged(payment) && !payment.metadata?.buyer_confirmed_at) found.push('NO_YES');

  const person = { ...payer, id: payment.payer_id };
  if (wasOff(limits, person, sent) || wasOver(limits, person, ms(watch.created_at), sent)) found.push('OFF');
  return found;
}

const PAYMENT = 'id, payer_id, payee_id, gig_id, booking_id, sold_type, sold_id, amount_total, currency, refunded_amount, payment_status, payment_type, stripe_payment_intent_id, stripe_payment_method_id, stripe_customer_id, metadata, created_at, held_at, captured_at, payment_succeeded_at, authorization_expires_at';
const SWITCHES = ['taken_care_of', 'deal_agent', 'deal_items', 'deal_negotiation', 'deal_reserve', 'deal_auto_hold'];
/** The numbers, a stop, and for whom each of the switches is on now, and since when. */
const readLimits = async () => {
  const flags = await rows(supabaseAdmin.from('FeatureFlag').select('flag_name, limits, enabled_globally, enabled_for_internal_team, beta_user_ids').in('flag_name', SWITCHES), 'Limits');
  return { ...flags.find((flag) => flag.flag_name === 'deal_auto_hold')?.limits, switches: flags.map((flag) => ({ name: flag.flag_name, everybody: flag.enabled_globally, team: flag.enabled_for_internal_team, people: flag.beta_user_ids || [], changed_at: flag.limits?.changed_at || null })) };
};
const HOLD = 'id, watch_id, user_id, provider_ref, payment_id, reservation_state, reserved_cents, reserved_at, events';
const holds = (fields) => supabaseAdmin.from('AgentAttempt').select(fields).eq('provider_kind', 'pantopus_native').eq('spend_category', 'shopping');
// What is counted together with a helper who was booked by itself: one open hold, and two late cancellations.
const either = (fields) => supabaseAdmin.from('AgentAttempt').select(fields).eq('provider_kind', 'pantopus_native').in('spend_category', ['shopping', 'home_service']);
/** Every row of a read, a page at a time. `make`: the read, new for each page. */
async function readAll(make, what) {
  const found = [];
  for (let page = null; !page || page.length === 200;) {
    const query = make().order('id').limit(200);
    page = await rows(found.length ? query.gt('id', found[found.length - 1].id) : query, what);
    found.push(...page);
  }
  return found;
}
// What can bear on a hold of the last weeks: another one of theirs for the same search, and two late cancellations within thirty days, the second at most thirty days before it.
const BEFORE = LOOK_BACK + 61 * 24 * HOUR;
/** Every hold of this buyer. */
const holdsOf = async (userId, now) => (await readAll(() => either(`${HOLD}, watch:watch_id(rule:permission->>rule_id)`).eq('user_id', userId).gte('created_at', new Date(now - BEFORE).toISOString()), 'Holds')).map(({ watch, ...one }) => ({ ...one, rule: watch?.rule || null }));
/** When this buyer, or this seller, canceled one late, from the record of each hold: it stays when a listing goes. */
const latesIn = (attempts, side) => attempts.map((one) => did(one, 'ended')).filter((ended) => ended?.late && (ended.by === side || (side === 'buyer' && ended.by === 'poster'))).map((ended) => ms(ended.at));
const lateOfSeller = async (userId, now) => latesIn(await readAll(() => holds('id, events').eq('terms_snapshot->>seller_id', userId).contains('events', JSON.stringify([{ did: 'ended', by: 'seller', late: true }])).gte('created_at', new Date(now - BEFORE).toISOString()), 'Holds'), 'seller');

/** Which hold a payment is: by the number it carries, or by the attempt that points to it when it has lost that (`lost`). */
const numberOf = (payment) => payment.metadata?.agent_attempt_id || payment.lost || null;
const readPayment = async (id) => (await rows(supabaseAdmin.from('Payment').select(PAYMENT).eq('id', id), 'Payment'))[0] || null;

// Several products share both the payment type and the attempt ledger. Only the
// original public listing checkout belongs to this monitor. Exposure is still
// calculated across products in faultsOf.
const itemTerms = (meta) => meta?.type === 'listing_offer_checkout' && !meta.gig_id && !meta.acceptance_attempt_id && !meta.booking_id
  && !meta.sold_type && !meta.order_id && !meta.invoice_id && Boolean(meta.listing_id && meta.offer_id);
const itemPayment = (payment) => payment?.payment_type === 'gig_payment' && payment.gig_id === null
  && payment.booking_id === null && payment.sold_type === null && payment.sold_id === null && itemTerms(payment.metadata);

// Product identity and permission are different checks. A card held against
// the wrong buyer or seller is precisely what the watchdog must investigate.
function sameItem(attempt, meta) {
  return attempt?.provider_kind === 'pantopus_native' && attempt.spend_category === 'shopping'
    && attempt.provider_ref === meta.offer_id && attempt.terms_snapshot?.offer_id === meta.offer_id
    && attempt.terms_snapshot?.listing_id === meta.listing_id;
}

// A missing reverse link may be an extra payment, not a missing permission.
// Never associate its stop event with the purchase the ledger actually chose.
async function itemLink(payment) {
  if (!itemPayment(payment)) return null;
  const links = await rows(supabaseAdmin.from('AgentAttempt').select('*').eq('payment_id', payment.id).limit(2), 'Holds');
  if (links.length > 1) return null;
  if (links.length) {
    const [attempt] = links;
    if (!numberOf(payment)) payment.lost = attempt.id;
    if (attempt.id !== numberOf(payment) || !sameItem(attempt, payment.metadata)) return null;
    return { attempt, fault: null };
  }
  if (!payment.metadata.agent_attempt_id) return null;
  const [attempt] = await rows(supabaseAdmin.from('AgentAttempt').select('*').eq('id', numberOf(payment)), 'Hold');
  if (!attempt) return { attempt: null, fault: 'NO_PERMISSION' };
  if (!sameItem(attempt, payment.metadata) || attempt.payment_id === payment.id) return null;
  if (!attempt.payment_id && attempt.dispatch_state === 'claiming') return null;
  return { attempt, fault: attempt.payment_id ? 'TWICE' : 'LOST' };
}

function sameLink(a, b) {
  return a && b && a.fault === b.fault && a.attempt?.id === b.attempt?.id
    && a.attempt?.payment_id === b.attempt?.payment_id;
}

/** `intent`: a hold at Stripe that no payment of ours stands for. The staff's list has it by that. */
async function unresolved(payment, intent = null) {
  const { sendAlert, SEVERITY } = require('../alertingService');
  await sendAlert({
    severity: SEVERITY.CRITICAL, title: 'Item hold needs reconciliation',
    message: 'The payment and automatic purchase records disagree. Check the original hold before taking any action.',
    metadata: { paymentId: payment.id }, dedup_key: `item-hold-binding-${payment.id}`,
  });
  if (intent) await require('../moneyCases').noteUnknown(intent, { checked: true });
  else await require('../moneyCases').report(`payment:${payment.id}`, { kind: 'hold_unclear', cents: payment.amount_total, payment_id: payment.id });
  return 'unresolved';
}

// For the late webhook and the hourly provider scan, recheck that a local
// payment hasn't appeared since the first read. Never cancel a different sale.
async function unrecordedItem(intent) {
  const meta = intent?.metadata;
  if (!itemTerms(meta) || !meta.agent_attempt_id || !intent.id || intent.status !== 'requires_capture'
      || intent.capture_method !== 'manual' || !meta.payer_id || !meta.payee_id || meta.closes === 'true') return null;
  if (!intent.customer || intent.currency !== 'usd') return null;
  const [attempt] = await rows(supabaseAdmin.from('AgentAttempt')
    .select('id, user_id, provider_kind, spend_category, provider_ref, payment_id, dispatch_state, reserved_cents, terms_snapshot')
    .eq('id', meta.agent_attempt_id), 'Hold');
  if (!attempt) {
    // A missing purchase cannot vouch for a provider account. Require both the
    // saved card and this exact sale locally, even for an off-session intent.
    if (meta.off_session !== 'true' || !intent.payment_method) return null;
    const [cards, offers] = await Promise.all([
      rows(supabaseAdmin.from('PaymentMethod').select('id').eq('user_id', meta.payer_id)
        .eq('stripe_customer_id', intent.customer).eq('stripe_payment_method_id', intent.payment_method).limit(1), 'Card'),
      rows(supabaseAdmin.from('ListingOffer').select('id').eq('id', meta.offer_id).eq('listing_id', meta.listing_id)
        .eq('buyer_id', meta.payer_id).eq('seller_id', meta.payee_id).limit(1), 'Offer'),
    ]);
    if (!cards.length || !offers.length) return null;
  } else if (!sameItem(attempt, meta) || attempt.user_id !== meta.payer_id || attempt.terms_snapshot.seller_id !== meta.payee_id
      || attempt.reserved_cents !== intent.amount || attempt.terms_snapshot.card?.customer_id !== intent.customer) return null;
  if (attempt?.payment_id) {
    // A second intent for an already recorded purchase. Never mark its
    // original payment or attempt stopped when reconciling the extra hold.
    const original = await readPayment(attempt.payment_id);
    if (!itemPayment(original) || original.metadata.agent_attempt_id !== attempt.id
        || original.stripe_payment_intent_id === intent.id || !sameItem(attempt, original.metadata)) return null;
  }
  const known = await rows(supabaseAdmin.from('Payment').select('id').eq('stripe_payment_intent_id', intent.id).limit(1), 'Payment');
  if (known.length) return null;
  return attempt || { missing: true };
}
/**
 * `again`: before anything is stopped for it. Then the payment is read once more, last of all: whoever canceled in the ordinary way while this was looking had its attempt closed in the same step, and
 * an older payment beside a newer attempt would read as a hold that our record doesn't know. Answers the payment too, as it was judged; null when it is gone.
 */
async function judge(given, { limits, now, buyers, sellers }, { again = false } = {}) {
  let payment = given;
  const kept = (known, id, read) => { if (!known.has(id)) known.set(id, read(id, now)); return known.get(id); };
  const link = await itemLink(payment);
  if (!link) return { payment: null, faults: [] };
  const { attempt, fault } = link;
  const [automatic, sellerLates, [payer], [watch], [offer], [prefs], [mandate], blocks, all] = await Promise.all([
    kept(buyers, payment.payer_id, holdsOf), kept(sellers, payment.payee_id, lateOfSeller), rows(supabaseAdmin.from('User').select('id, role, updated_at').eq('id', payment.payer_id), 'Buyer'),
    attempt ? rows(supabaseAdmin.from('AgentWatch').select('id, user_id, permission, status, created_at, updated_at').eq('id', attempt.watch_id), 'Permission') : [], rows(supabaseAdmin.from('ListingOffer').select('*').eq('id', payment.metadata?.offer_id || attempt?.provider_ref), 'Offer'),
    rows(supabaseAdmin.from('UserNotificationPreferences').select('autopilot_paused_at').eq('user_id', payment.payer_id), 'Pause'),
    attempt?.mandate_id ? rows(supabaseAdmin.from('AgentSpendMandate').select('revoked_at, paused_at, per_tx_cap_cents, updated_at').eq('id', attempt.mandate_id), 'Mandate') : [],
    rows(supabaseAdmin.from('UserBlock').select('created_at').or(`and(blocker_user_id.eq.${payment.payer_id},blocked_user_id.eq.${payment.payee_id}),and(blocker_user_id.eq.${payment.payee_id},blocked_user_id.eq.${payment.payer_id})`), 'Blocks'),
    rows(supabaseAdmin.from('Payment').select(PAYMENT).eq('payer_id', payment.payer_id).in('payment_status', [...LIVE]).order('created_at', { ascending: false }).limit(1000), 'Payments'),
  ]);
  if (again) {
    const fresh = await readPayment(payment.id);
    if (!fresh || !itemPayment(fresh) || fresh.stripe_payment_intent_id !== payment.stripe_payment_intent_id
        || fresh.metadata.agent_attempt_id !== given.metadata.agent_attempt_id
        || fresh.metadata.listing_id !== payment.metadata.listing_id || fresh.metadata.offer_id !== payment.metadata.offer_id
        || fresh.payer_id !== payment.payer_id || fresh.payee_id !== payment.payee_id
        || !sameLink(link, await itemLink(fresh))) return { payment: null, faults: [] };
    payment = fresh;
  }
  if (fault) return { payment, link, attempt: null, offer: null, faults: [fault] };
  const partiesMatch = offer?.buyer_id === payment.payer_id && offer?.seller_id === payment.payee_id;
  return { payment, link, attempt, watch, offer: partiesMatch ? offer : null, faults: faultsOf({ payment, payer, attempt, watch, offer, limits, all, automatic, pausedAt: prefs?.autopilot_paused_at, mandate, blocks, lates: latesIn(automatic, 'buyer'), sellerLates, now }) };
}

/** Lets one go that is only held, by asking Stripe itself. Our record follows from Stripe's answer; one that was lost is asked for once more, as it may have been done. */
function matchingParties(payment, attempt, offer) {
  return payment.payer_id && payment.payee_id && attempt?.user_id === payment.payer_id
    && attempt.terms_snapshot?.seller_id === payment.payee_id
    && (!offer || (offer.id === payment.metadata.offer_id && offer.listing_id === payment.metadata.listing_id
      && offer.buyer_id === payment.payer_id && offer.seller_id === payment.payee_id));
}

async function currentOffer(payment) {
  const [offer] = await rows(supabaseAdmin.from('ListingOffer').select('*').eq('id', payment.metadata.offer_id), 'Offer');
  return offer;
}

// Two looks at one hold can run at once, and Stripe's own word can come in between. Whoever finds it gone is done as well: that isn't an error.
async function release(payment, link, ordinary = false) {
  let intent = await stripe.paymentIntents.retrieve(payment.stripe_payment_intent_id);
  assertIntentBinding(payment, intent);
  const current = await readPayment(payment.id);
  // Let go by somebody else between the two reads.
  if (current?.payment_status === 'canceled' && intent.status === 'requires_capture') intent = await stripe.paymentIntents.retrieve(intent.id);
  if (!itemPayment(current) || current.stripe_payment_intent_id !== intent.id
      || !itemTerms(intent.metadata) || intent.metadata.agent_attempt_id !== numberOf(payment)
      || current.metadata.listing_id !== payment.metadata.listing_id || current.metadata.offer_id !== payment.metadata.offer_id
      || current.metadata.listing_id !== intent.metadata.listing_id || current.metadata.offer_id !== intent.metadata.offer_id
      || !['authorized', 'canceled'].includes(current.payment_status) || !sameLink(link, await itemLink(current))
      || numberOf(current) !== numberOf(payment)) {
    throw new Error('Item hold needs reconciliation');
  }
  assertIntentBinding(current, intent);
  if (ordinary) {
    const latest = await itemLink(current);
    if (!sameLink(link, latest) || !matchingParties(current, latest.attempt, await currentOffer(current))) {
      throw new Error('Item hold parties changed');
    }
  }
  if (intent.status === 'requires_capture') {
    if (current.payment_status !== 'authorized' || !(ms(current.metadata.leaving_until) > Date.now())
        || current.metadata.buyer_confirmed_at) throw new Error('No current release decision');
    intent = await stripe.paymentIntents.cancel(intent.id, {}, { idempotencyKey: `hold-watchman:${intent.id}` }).catch(async (err) => {
      const now = await stripe.paymentIntents.retrieve(intent.id).catch(() => null);
      if (now?.status !== 'canceled') throw err;
      return now;
    });
  }
  assertIntentBinding(current, intent);
  if (intent.status !== 'canceled') throw new Error(`Stripe says ${intent.status}`);
  if (current.payment_status === 'canceled') return;
  let update = supabaseAdmin.from('Payment').update({ payment_status: 'canceled', updated_at: new Date().toISOString() })
    .eq('id', current.id).eq('payment_status', 'authorized').eq('stripe_payment_intent_id', intent.id)
    .eq('payer_id', current.payer_id).eq('payee_id', current.payee_id)
    .eq('stripe_customer_id', current.stripe_customer_id).eq('amount_total', current.amount_total).eq('currency', current.currency)
    .eq('payment_type', 'gig_payment').is('gig_id', null).is('booking_id', null).is('sold_type', null).is('sold_id', null)
    .contains('metadata', { type: 'listing_offer_checkout', listing_id: current.metadata.listing_id, offer_id: current.metadata.offer_id });
  update = current.metadata.agent_attempt_id ? update.eq('metadata->>agent_attempt_id', numberOf(current))
    : update.is('metadata->>agent_attempt_id', null);
  const { data, error } = await update.select('id').maybeSingle();
  if (data?.id === current.id) return;
  const after = error ? null : await readPayment(current.id);
  if (after?.payment_status !== 'canceled' || after.stripe_payment_intent_id !== intent.id || after.payer_id !== current.payer_id
      || after.payee_id !== current.payee_id || after.amount_total !== current.amount_total) throw new Error('Hold release could not be recorded');
}

// The old RPC answers only "go". During the rolling update, accept it only
// when there is a single authorized row and the sale marked that very row.
async function releaseSelected(attempt, decision, offer) {
  if (!decision?.go || !attempt.payment_id || (decision.payment_id && decision.payment_id !== attempt.payment_id)) {
    throw new Error('Item release decision changed');
  }
  let query = supabaseAdmin.from('Payment').select(PAYMENT)
    .eq('metadata->>agent_attempt_id', attempt.id).eq('payment_status', 'authorized');
  if (decision.payment_id) query = query.eq('id', decision.payment_id);
  const payments = await rows(query.limit(2), 'Payments');
  const [payment] = payments;
  if (payments.length !== 1 || payment.id !== attempt.payment_id || !itemPayment(payment)
      || payment.metadata.offer_id !== attempt.provider_ref || !(ms(payment.metadata.leaving_until) > Date.now())) {
    throw new Error('Item release needs reconciliation');
  }
  const link = await itemLink(payment);
  if (!link || link.attempt?.id !== attempt.id || link.fault || !matchingParties(payment, attempt, offer)
      || !matchingParties(payment, link.attempt, offer)) throw new Error('Item hold changed');
  await release(payment, link, true);
  const fresh = await currentOffer(payment);
  if (!matchingParties(payment, link.attempt, fresh)) throw new Error('Item notice recipients changed');
  return fresh || offer;
}

/** Always said, also while the Marketplace is closed and its own notices are hidden: it is their money. */
const tell = (userId, offer, { key, title, body }) => notificationService.createNotification({ userId, orThrow: true, ...(isLaunchFeatureEnabled('marketplace') ? { type: 'listing_offer_confirm', link: `/listing/${offer.listing_id}` } : { type: 'payment', link: '/app/wallet' }), icon: '⚠️', idempotencyKey: key, title, body, metadata: { listingId: offer.listing_id, offerId: offer.id } });

const noteTold = async (paymentId) => { const { error } = await supabaseAdmin.rpc('note_hold_stop_told', { p_payment_id: paymentId }); if (error) throw new Error(error.message); };
/** The founder's email about a stop. Until it has gone out it is sent again, every hour. `payment`: null for the stop itself. Answers whether they have it. */
async function tellFounder(payment, offerId, why) {
  if (payment?.metadata?.hold_stop_told_at) return true;
  try {
    if (!(await require('../adminAlerts').notifyHoldsStopped({ offerId, why }))) return false;
    await noteTold(payment?.id || null);
    return true;
  } catch (err) { logger.error('Nobody was told that automatic holds stopped', { error: err.message }); return false; }
}

// Somebody else had the row for too long, or the two stood in each other's way: nothing is wrong with the stop itself.
const BUSY = new Set(['55P03', '40P01', '57014']);
async function insist(name, args, times) {
  for (let again = 1; ; again += 1) {
    const { data, error } = await supabaseAdmin.rpc(name, args);
    if (!error) return data;
    // (Without a code nobody has answered.)
    if ((error.code && !BUSY.has(error.code)) || again >= times) throw new Error(`${name}: ${error.message}`);
    logger.error('marketplace.holds_not_stopped_yet', { step: name, error: error.message, again });
    await new Promise((done) => { setTimeout(done, 200); });
  }
}
/** Off for everybody, in a step of its own: it waits for the holds that are being written in this moment, and for nothing of any sale. */
const turnOff = (paymentId, why) => insist('stop_item_holds_for', { p_payment_id: paymentId, p_why: why }, 30);

/** What becomes of the purchase, with the email beside it (`telling`): neither waits for the other. */
async function finishWith(telling, payment, seen) {
  try { return await finishStop(payment, seen); } finally {
    // It may be out before there was a place to note it for this one.
    if (await telling) await noteTold(payment.id).catch((err) => logger.warn('marketplace.stop_told_not_noted', { paymentId: payment.id, error: err.message }));
  }
}
/** It stops for everybody, and this one is let go or looked at. The switch comes first. */
async function stop(payment, { offer, faults, link }) {
  await turnOff(payment.id, faults.join(', '));
  logger.error('marketplace.automatic_hold_not_allowed', { paymentId: payment.id, faults });
  const telling = tellFounder(payment, payment.metadata?.offer_id || offer?.id || null, faults.map((key) => FAULTS[key]).join('. '));
  return finishWith(telling, payment, { offer, link, why: faults.join(', ') });
}
/** What becomes of the purchase that it stopped for. As long as somebody else has the sale's rows it is tried again, here for a while and then every two minutes (`settleStops`). */
async function finishStop(payment, { offer, link, why }) {
  if (!sameLink(link, await itemLink(payment))) return unresolved(payment);
  const done = await insist('mark_item_hold_stopped', { p_attempt_id: link.fault ? null : numberOf(payment), p_payment_id: payment.id, p_why: why }, 3);
  // Decided under the sale's own lock, at this moment: the buyer's yes in the same second is either before it, or waits (mark_item_hold_stopped).
  const goes = done.go;
  // Neither to let go nor for a person: it ended in that very moment, by its buyer or its seller.
  if (done.conflict || (done.payment_id && done.payment_id !== payment.id)) return unresolved(payment);
  if (goes) await release(payment, link);
  const final = await readPayment(payment.id);
  if (!itemPayment(final) || final.stripe_payment_intent_id !== payment.stripe_payment_intent_id
      || final.payer_id !== payment.payer_id || final.payee_id !== payment.payee_id || final.amount_total !== payment.amount_total
      || !sameLink(link, await itemLink(final))) return unresolved(payment);
  const gone = ['canceled', 'failed', 'refunded_full'].includes(final.payment_status);
  if ((goes && !gone) || (!gone && !done.person && !isCharged(final))) return unresolved(payment);
  // Whoever comes this far says it, and not only who came first, who may have been stopped on the way: nobody is told twice, by the key of each notice. It is settled only once both are saved.
  if (!link.fault && offer) {
    const fresh = await currentOffer(final);
    if (!fresh || !matchingParties(final, link.attempt, fresh)) return unresolved(payment);
    offer = fresh;
    const [{ title = 'your item' } = {}] = await rows(supabaseAdmin.from('Listing').select('title').eq('id', offer.listing_id), 'Listing');
    const money = `$${(payment.amount_total / 100).toFixed(2).replace('.00', '')}`;
    const charged = isCharged(final);
    await tell(offer.buyer_id, offer, { key: `hold-watchman:${payment.id}:buyer`, title: `Our mistake: ${title}`, body: gone ? `I held ${money} on your card in a way you hadn’t allowed. It’s let go, and ${final.payment_status === 'refunded_full' ? 'your money came back' : 'you aren’t charged'}. I’ve stopped buying by myself.${isLaunchFeatureEnabled('marketplace') ? ' You can still reserve it yourself.' : ''}`
      : `I held ${money} on your card in a way you hadn’t allowed. A person at Pantopus looks at it now. ${charged ? 'You were charged when you confirmed it.' : 'You haven’t been charged.'}` });
    if ((goes || final.metadata.hold_stop_release === true) && final.payment_status === 'canceled') await tell(offer.seller_id, offer, { key: `hold-watchman:${payment.id}:seller`, title: `The card hold has ended: ${title}`, body: `Nothing was paid. Don’t prepare it or hand it over yet.${isLaunchFeatureEnabled('marketplace') ? ' We’ve asked the buyer to reserve it again.' : ''}` });
  }
  await insist('hold_stop_settled', { p_payment_id: payment.id }, 3).catch((err) => logger.warn('marketplace.stop_not_settled', { paymentId: payment.id, error: err.message }));
  return 'stopped';
}

/** One purchase. Answers fine, stopped, or known: stopped for it before, so that turning the switch on again isn't undone by the same one an hour later. */
async function check(given, shared) {
  if (!itemPayment(given)) return 'other';
  let payment = given;
  let seen = await judge(payment, shared);
  if (!seen.payment) return unresolved(payment);
  // An hourly round takes a while. Since it began the founder may have changed the numbers or turned it on again, and another hold of theirs may have gone. A false alarm would end it for
  // everybody: so once more, by how all of it is now.
  if ((seen.faults.length || payment.lost) && !payment.metadata?.hold_stopped_at) {
    seen = await judge(payment, await sharedNow(shared.now), { again: true });
    if (!seen.payment) return unresolved(payment);
    payment = seen.payment;
  }
  if (payment.lost) seen.faults.push('LOST');
  // Stopped for it once: it goes, also when what was wrong can't be seen any more.
  if (!payment.metadata?.hold_stopped_at) return seen.faults.length ? stop(payment, seen) : 'fine';
  await tellFounder(payment, payment.metadata.offer_id, did(seen.attempt, 'stopped')?.why || 'It was stopped before');
  // Letting it go didn't work then. Once the handover has begun it is a person's.
  if (payment.payment_status === 'authorized' && !seen.offer?.ending) {
    // Gone at Stripe since, and our record doesn't know it: then nobody has to decide anything about it.
    if ((await stripe.paymentIntents.retrieve(payment.stripe_payment_intent_id)).status === 'canceled') { await release(payment, seen.link); return 'known'; }
    if (!sameLink(seen.link, await itemLink(payment))) return unresolved(payment);
    const done = await insist('mark_item_hold_stopped', { p_attempt_id: seen.link.fault ? null : seen.attempt?.id || null, p_payment_id: payment.id, p_why: null }, 3);
    if (done.conflict || (done.payment_id && done.payment_id !== payment.id)) return unresolved(payment);
    if (done.go) await release(payment, seen.link);
  }
  return 'known';
}
/** What one round reads once: the switch, and each buyer's and each seller's own holds when they are first asked for. */
const sharedNow = async (now = Date.now()) => ({ limits: await readLimits(), now, buyers: new Map(), sellers: new Map() });

/** Purchases that it stopped for, and whose own rows somebody else had for too long: every two minutes, until it is through (`limits.unsettled`, which only the stop writes). */
async function settleStops() {
  const { unsettled = [], told_at: told } = await readLimits();
  let done = 0;
  for (const { payment: id, why } of unsettled) {
    try {
      const payment = await readPayment(id);
      if (!payment) { await insist('hold_stop_settled', { p_payment_id: id }, 3); continue; }
      const link = await itemLink(payment);
      if (!link) { await unresolved(payment); continue; }
      const [offer] = payment.metadata?.offer_id ? await rows(supabaseAdmin.from('ListingOffer').select('*').eq('id', payment.metadata.offer_id), 'Offer') : [];
      // The email may have failed when it stopped: it isn't said to have gone out before it has.
      await finishWith(told ? true : tellFounder(payment, offer?.id || null, why.split(', ').map((key) => FAULTS[key] || key).join('. ')), payment, { offer, link, why });
      done += 1;
    } catch (err) { logger.error('marketplace.stop_not_finished', { paymentId: id, error: err.message }); }
  }
  return done;
}

/** Right after a hold. */
async function look(attemptId) {
  const payments = await rows(supabaseAdmin.from('Payment').select(PAYMENT).eq('metadata->>agent_attempt_id', attemptId), 'Payments');
  const [attempt] = await rows(holds('payment_id').eq('id', attemptId), 'Hold');
  const bound = payments.find((payment) => payment.id === attempt?.payment_id);
  if (bound && !itemPayment(bound)) {
    await unresolved(bound);
    throw new Error('Item hold needs reconciliation');
  }
  if (attempt?.payment_id && !bound) {
    const linked = await readPayment(attempt.payment_id);
    if (!linked || !itemPayment(linked) || linked.metadata.agent_attempt_id) {
      await unresolved({ id: attempt.payment_id });
      throw new Error('Item hold needs reconciliation');
    }
    payments.push({ ...linked, lost: attemptId });
  }
  const shared = await sharedNow();
  let answer = 'fine';
  for (const payment of payments) {
    const result = await check(payment, shared);
    if (result === 'unresolved') throw new Error('Item hold needs reconciliation');
    // (Known: another look stopped it a moment ago. It isn't held either.)
    if (result === 'stopped' || result === 'known') answer = 'stopped';
  }
  return answer;
}

/** Everybody whose card can have been asked for in the last days, as Stripe knows them: whoever had a hold, also on a card that they took away since, and whoever had allowed one. */
async function customersNow(since) {
  const [asked, allowed] = await Promise.all([
    readAll(() => holds('id, customer:terms_snapshot->card->>customer_id').gte('reserved_at', since), 'Holds'),
    readAll(() => supabaseAdmin.from('AgentWatch').select('id, user_id').not('permission->card', 'is', null).gte('updated_at', since), 'Permissions'),
  ]);
  const customers = new Set(asked.map((one) => one.customer));
  const people = [...new Set(allowed.map((one) => one.user_id))];
  for (let i = 0; i < people.length; i += 100) for (const card of await rows(supabaseAdmin.from('PaymentMethod').select('stripe_customer_id').in('user_id', people.slice(i, i + 100)), 'Cards')) customers.add(card.stripe_customer_id);
  return [...customers].filter(Boolean);
}
/** What Stripe holds for them that no payment of ours knows of, from its own list. One that is still being written is no news for a day: the server may have been away, and this
 * may run before what finishes it (hold.js). Then it is said in the log. */
async function unrecorded({ now }) {
  const out = [];
  // (A hold ends after seven days at most.)
  for (const customer of await customersNow(new Date(now - 9 * 24 * HOUR).toISOString())) {
    for (let after = null; ;) {
      let page;
      try { page = await stripe.paymentIntents.list({ customer, created: { gte: Math.floor((now - 8 * 24 * HOUR) / 1000) }, limit: 100, ...(after ? { starting_after: after } : {}) }); } catch (err) {
        // One customer that can't be read keeps nobody else from being looked at.
        logger.error('marketplace.holds_not_listed', { error: err.message });
        break;
      }
      out.push(...page.data.filter((intent) => itemTerms(intent.metadata) && intent.metadata.agent_attempt_id
        && intent.status === 'requires_capture' && intent.created * 1000 < now - GONE_WITHIN));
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
  const ready = [];
  for (let i = 0; i < strange.length; i += 100) {
    const some = strange.slice(i, i + 100);
    const writing = new Set((await rows(holds('id').eq('dispatch_state', 'claiming').gte('reserved_at', new Date(now - 24 * HOUR).toISOString()).in('id', some.map((intent) => intent.metadata.agent_attempt_id)), 'Holds')).map((row) => row.id));
    const slow = some.filter((intent) => writing.has(intent.metadata.agent_attempt_id) && intent.created * 1000 < now - 2 * HOUR);
    if (slow.length) logger.error('marketplace.holds_not_finished', { attempts: slow.map((intent) => intent.metadata.agent_attempt_id) });
    ready.push(...some.filter((intent) => !writing.has(intent.metadata.agent_attempt_id)));
  }
  return ready;
}

/** Its buyer may see that hold at their bank, and had heard of nothing. */
async function tellUnrecorded(intent, failure) {
  const { payer_id: payer, offer_id: offerId, listing_id: listingId } = intent.metadata;
  if (!payer || !listingId) return;
  const [{ title = 'your item' } = {}] = await rows(supabaseAdmin.from('Listing').select('title').eq('id', listingId), 'Listing');
  const amount = `$${(intent.amount / 100).toFixed(2).replace('.00', '')}`;
  const outcome = failure
    ? 'I couldn’t confirm whether the bank released it. Check the payment status before trying again.'
    : 'The bank confirmed the hold was released. You weren’t charged.';
  await tell(payer, { id: offerId, listing_id: listingId }, {
    key: `hold-watchman:${intent.id}:buyer${failure ? ':pending' : ''}`, title: `Our mistake: ${title}`,
    body: `I lost track of a ${amount} hold on your card. ${outcome} I’ve stopped buying by myself.`,
  });
}

/** Once an hour: every automatic hold of the last weeks, whoever wrote it. */
async function watch(now = Date.now()) {
  const shared = await sharedNow(now);
  const done = { looked: 0, stopped: 0 };
  // An email about a stop that nobody got: also when there is no payment that it stands on.
  if (shared.limits.stopped_at && !shared.limits.told_at) await tellFounder(null, null, shared.limits.stopped_why || 'It was stopped');
  for (let after = null; ;) {
    let query = supabaseAdmin.from('Payment').select(PAYMENT).not('metadata->>agent_attempt_id', 'is', null).is('gig_id', null).gte('created_at', new Date(now - LOOK_BACK).toISOString()).order('id').limit(200);
    if (after) query = query.gt('id', after);
    const page = await rows(query, 'Payments');
    for (const payment of page) {
      if (!itemPayment(payment)) continue;
      done.looked += 1;
      try { if (await check(payment, shared) === 'stopped') done.stopped += 1; } catch (err) { logger.error('marketplace.hold_not_checked', { paymentId: payment.id, error: err.message }); }
    }
    if (page.length < 200) break;
    after = page[page.length - 1].id;
  }
  // The attempts point to payments of their own: one of those that has lost its number is seen from there.
  const paid = await readAll(() => holds('id, payment_id').not('payment_id', 'is', null).gte('created_at', new Date(now - LOOK_BACK - 24 * HOUR).toISOString()), 'Holds');
  for (let i = 0; i < paid.length; i += 100) {
    const some = new Map(paid.slice(i, i + 100).map((one) => [one.payment_id, one.id]));
    for (const payment of (await rows(supabaseAdmin.from('Payment').select(PAYMENT).in('id', [...some.keys()]).gte('created_at', new Date(now - LOOK_BACK).toISOString()), 'Payments')).filter((one) => !itemPayment(one) || one.metadata.agent_attempt_id !== some.get(one.id))) {
      if (!itemPayment(payment) || payment.metadata.agent_attempt_id) { await unresolved(payment); continue; }
      done.looked += 1;
      try { if (await check({ ...payment, lost: some.get(payment.id) }, shared) === 'stopped') done.stopped += 1; } catch (err) { logger.error('marketplace.hold_not_checked', { paymentId: payment.id, error: err.message }); }
    }
  }
  for (const intent of await unrecorded(shared)) {
    try {
      const latest = await stripe.paymentIntents.retrieve(intent.id);
      if (latest.status !== 'requires_capture') continue;
      const attempt = await unrecordedItem(latest);
      if (!attempt || latest.id !== intent.id) {
        await unresolved({ id: intent.id }, latest);
        continue;
      }
      if (attempt.dispatch_state === 'claiming' && latest.created * 1000 > now - 24 * HOUR) continue;
      await turnOff(null, 'NOT_RECORDED');
      done.stopped += 1;
      if (!attempt.missing && !attempt.payment_id) await insist('mark_item_hold_stopped', { p_attempt_id: attempt.id, p_payment_id: null, p_why: 'NOT_RECORDED' }, 3).catch((err) => logger.error('marketplace.stop_not_finished', { error: err.message }));
      const still = await unrecordedItem(latest);
      if (!still || still.id !== attempt.id || still.payment_id !== attempt.payment_id || still.dispatch_state !== attempt.dispatch_state) {
        await unresolved({ id: intent.id }, latest);
        continue;
      }
      let result = await stripe.paymentIntents.cancel(intent.id, {}, { idempotencyKey: `hold-watchman:${intent.id}` }).catch(() => null);
      if (result?.id !== intent.id || result.status !== 'canceled') {
        result = await stripe.paymentIntents.retrieve(intent.id).catch(() => null);
      }
      const failure = result?.id === intent.id && result.status === 'canceled' ? null : new Error('Hold release unconfirmed');
      await tellFounder(null, latest.metadata.offer_id, FAULTS.NOT_RECORDED);
      await tellUnrecorded(latest, failure);
      if (failure) throw failure;
    } catch (err) { logger.error('marketplace.unknown_hold_not_let_go', { error: err.message }); }
  }
  if (done.looked) logger.info('marketplace.automatic_holds_checked', done);
  return done;
}

module.exports = { look, settleStops, watch, releaseSelected, unrecordedItem, faultsOf, limitsAt, inHours, FAULTS };
