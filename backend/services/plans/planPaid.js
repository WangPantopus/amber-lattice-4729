/**
 * Paying to join a business's plan (Plans for the holidays B2: contract 10.2; Plans with businesses 4.2 and 5.6;
 * 02-payments.md sections 3, 4 and 8). Behind the switch `plans_paid`, read for the plan's host (the business).
 *
 *   - Only a verified business whose own payout account takes charges and payouts may set a price (P8); an online
 *     plan never has one (P12). Prices include tax; the business is the seller.
 *   - Joining a paid plan holds the spot for 10 minutes (`paying`) while the guest pays with the shipped payment
 *     sheet. The payment is a 'plan_payment' with sold_type 'plan_spot', priced by priceSale at the basis of the way
 *     in (who brought the guest, saved when they join), and paid out no earlier than 48 hours after the plan ends.
 *   - The guest is in when the payment company says the charge succeeded (the app's confirm, or the webhook), never on
 *     the app's say-so. The card is charged only while the spot is theirs; one who left, or whose hold ran out and the
 *     plan filled, has the card's hold let go instead (finalize).
 *   - Refunds (P10): full until 24 hours before the start; full when the business cancels, removes the guest, or moves
 *     the time or the place and the guest can't come; none for a no-show. Through paymentRefundService.
 */
const crypto = require('crypto');
const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const { isFeatureEnabled } = require('../featureFlagService');
const { recordFunnelEvent } = require('../funnelEvents');
const rules = require('./planRules');

const FLAG = 'plans_paid';
const PRICE_MIN = 100;
const PRICE_MAX = 50000;
const HOLD_MS = 10 * 60 * 1000;
const WAITLIST_HOLD_MS = 30 * 60 * 1000;
const REFUND_BEFORE_MS = 24 * 60 * 60 * 1000;
const PAYOUT_AFTER_MS = 48 * 60 * 60 * 1000;
const VERIFIED = ['document_verified', 'government_verified'];
const CAPTURED = ['captured_hold', 'transfer_scheduled', 'transfer_pending', 'transferred'];
// A payment that was let go, or is on its way back: nobody is let in on it.
const GIVEN_BACK = ['canceled', 'refund_pending', 'refunded_partial', 'refunded_full'];

const fail = (status, code, message, extra = {}) => {
  const { PlanError } = require('./planActions');
  throw new PlanError(status, code, message, extra);
};
const stripeService = () => require('../../stripe/stripeService');

async function enabledFor(hostUserId) {
  return Boolean(hostUserId) && isFeatureEnabled(FLAG, String(hostUserId));
}

async function switchByHost(hostIds) {
  const ids = [...new Set((hostIds || []).filter(Boolean).map(String))];
  const out = new Map();
  if (ids.length === 0) return out;
  const flag = await require('../featureFlagService').getFlag(FLAG);
  if (!flag || (!flag.enabled_globally && !flag.enabled_for_internal_team && !(flag.beta_user_ids || []).length)) {
    for (const id of ids) out.set(id, false);
    return out;
  }
  await Promise.all(ids.map(async (id) => out.set(id, await isFeatureEnabled(FLAG, id))));
  return out;
}

// ── Words ────────────────────────────────────────────────────

/** "$18", "$18.50". */
function priceText(cents) {
  return cents % 100 === 0 ? `$${cents / 100}` : `$${(cents / 100).toFixed(2)}`;
}
/** "$18.00": an amount paid or coming back. */
function moneyText(cents) {
  return `$${(cents / 100).toFixed(2)}`;
}

function refundUntilOf(plan) {
  return new Date(new Date(plan.post.event_date).getTime() - REFUND_BEFORE_MS).toISOString();
}

function refundText(plan, now = Date.now()) {
  const until = refundUntilOf(plan);
  if (new Date(until).getTime() <= now) return 'No refund now; the plan starts in less than a day.';
  const when = require('./planNotifications').whenText(until, rules.timezoneForPlan(plan), { long: true, at: true });
  return `Full refund until ${when}.`;
}

// ── Who may charge, and the price ────────────────────────────

/** P8: a verified business whose own payout account takes charges and pays out. */
async function mayCharge(businessUserId) {
  const [{ data: profile }, account] = await Promise.all([
    supabaseAdmin.from('BusinessProfile').select('verification_status').eq('business_user_id', businessUserId).maybeSingle(),
    require('../../utils/businessPermissions').getBusinessPayoutAccount(businessUserId).catch(() => null),
  ]);
  return Boolean(profile && VERIFIED.includes(profile.verification_status) && account?.charges_enabled && account?.payouts_enabled);
}

async function assertMayCharge(businessUserId) {
  if (!(await mayCharge(businessUserId))) {
    fail(409, 'payout_account_needed', 'Set up payouts to charge for spots.', { field: 'price_cents' });
  }
}

function checkedPrice(value, { placeKind }) {
  const cents = Number(value);
  if (!Number.isInteger(cents) || cents < PRICE_MIN || cents > PRICE_MAX) {
    fail(422, 'validation', 'A spot can be $1 to $500.', { field: 'price_cents' });
  }
  if (placeKind === 'online') fail(422, 'validation', "An online plan can't have a price.", { field: 'price_cents' });
  return cents;
}

/** A price posted with a business's plan (createPlan). Null when none was sent or the switch is off. */
async function priceForNewPlan(hostAs, input, place) {
  if (!hostAs || input.price_cents == null) return null;
  if (!(await enabledFor(hostAs.business.id))) return null;
  const cents = checkedPrice(input.price_cents, { placeKind: place.kind });
  await assertMayCharge(hostAs.business.id);
  return cents;
}

/** Someone is in or paying: the price is fixed from then on (contract 10.2). */
async function anyoneInOrPaying(postId) {
  const { count, error } = await supabaseAdmin.from('PlanRequest').select('id', { count: 'exact', head: true })
    .eq('post_id', postId).in('status', ['accepted', 'paying']);
  if (error) throw new Error(`Failed to read who is in: ${error.message}`);
  return (count || 0) > 0;
}

/** A change to a business's plan's price (editPlan): { price_cents } or null when nothing changes. */
async function priceChange(plan, patch, { placeKind }) {
  if (!plan.business_user_id || !(await enabledFor(plan.host_user_id))) return null;
  if (patch.price_cents === undefined) {
    if (plan.price_cents && placeKind === 'online') fail(422, 'validation', "An online plan can't have a price.", { field: 'place' });
    return null;
  }
  const next = patch.price_cents === null ? null : checkedPrice(patch.price_cents, { placeKind });
  if (next === (plan.price_cents ?? null)) return null;
  if (await anyoneInOrPaying(plan.post_id)) fail(409, 'price_locked', "The price can't change once someone is in.", { field: 'price_cents' });
  if (next !== null) await assertMayCharge(plan.business_user_id);
  return { price_cents: next };
}

// ── The card ─────────────────────────────────────────────────

function perOf(plan) {
  return plan.kind === 'playdate' ? 'family' : 'person';
}

/**
 * The card's price: "$18", "$18 a person", and the line under the join button with the refund rule. `unitCents` is
 * what one spot costs now (B4: a deal for everyone, or a group price that unlocked); below the price it adds
 * `was_cents`, the price struck through.
 */
function priceView(plan, unitCents = plan.price_cents) {
  if (!plan.price_cents) return null;
  const unit = unitCents || plan.price_cents;
  const line = `${priceText(unit)} a ${perOf(plan)}`;
  const refund = refundText(plan);
  return {
    cents: unit, currency: plan.currency || 'USD', per: perOf(plan),
    ...(unit < plan.price_cents ? { was_cents: plan.price_cents, was_text: priceText(plan.price_cents) } : {}),
    text: priceText(unit), line, join_text: `${line}. ${refund}`,
    refund_until: refundUntilOf(plan), refund_text: refund,
  };
}

/** What one spot costs now: the deal's price while the business has deals on (B4), otherwise the price. */
async function unitPriceNow(plan) {
  if (!plan.price_cents) return null;
  if (!plan.deal || !(await require('./planDeals').enabledFor(plan.host_user_id))) return plan.price_cents;
  return require('./planDeals').spotPriceNow(plan);
}

/** A group price that fell short (B4): anyone may leave with all of it back until the plan starts. */
function shortGroupPrice(plan, now = Date.now()) {
  const deal = plan?.deal;
  return Boolean(deal && deal.scope === 'group' && deal.state === 'short' && require('./planDeals').isSpotDeal(deal)
    && plan.post?.event_date && new Date(plan.post.event_date).getTime() > now);
}

/**
 * What leaving now gives back (P10): all that is left of the payment before refund_until, or while the business has
 * moved the plan and asked whether the guest still comes; otherwise nothing. The card's leave line and onLeave agree.
 */
function leaveBackCents(request, { reason = null, plan = null, now = Date.now(), keep = 0 } = {}) {
  // `keep`: what claimers' spots hold of a group buyer's payment (one person pays for the group); they stay in.
  const left = Math.max(0, (request.paid_cents || 0) - (request.refunded_cents || 0) - (keep || 0));
  if (left === 0) return 0;
  const inWindow = request.refund_until && new Date(request.refund_until).getTime() > now;
  const moved = Boolean(request.reconfirm_requested_at) && (request.reconfirmed == null || reason === 'not_coming');
  return inWindow || moved || shortGroupPrice(plan, now) ? left : 0;
}

/** The receipt in Mail, under Receipts: a link the apps already open (a Mail piece), or null when there is none. */
function receiptView(mailId) {
  return mailId ? { link: `/app/mailbox/${mailId}` } : null;
}

/**
 * What was paid, as the guest's paid row and the business's Going row both say it after "Paid": "$18.00", or once a
 * part came back and the guest is still in, "$18.00 · $4.00 back" (contract 10.2).
 */
function paidAmountText(request) {
  const returned = request.status === 'accepted' && request.refunded_cents > 0 ? request.refunded_cents : 0;
  return returned ? `${moneyText(request.paid_cents)} · ${moneyText(returned)} back` : moneyText(request.paid_cents);
}

/**
 * What a guest who paid reads on the plan: "Paid $18.00" (once a part came back and they are still in, "Paid $18.00 ·
 * $4.00 back", contract 10.2), the receipt, and what leaving gives back.
 */
function paidView(plan, request, receiptMailId = null, { keep = 0, returned = null } = {}) {
  if (!request || !request.payment_id || !request.paid_cents) return null;
  const back = leaveBackCents(request, { plan, keep });
  // What reached them, when their bank sent a refund back. `refunded_cents` stays what was given back: a tip later goes by it.
  const reads = require('../returnedRefunds').payerReads(request.refunded_cents, returned);
  return {
    cents: request.paid_cents,
    text: `Paid ${paidAmountText({ ...request, refunded_cents: reads.cents })}`,
    refunded_cents: request.refunded_cents || 0,
    refund_note: reads.note && `${reads.note}.`,
    refund_until: request.refund_until,
    leave_back_cents: back,
    leave_text: back > 0 ? `You'll get ${moneyText(back)} back.` : 'There is no refund now.',
    receipt: receiptView(receiptMailId),
  };
}

/**
 * What joining costs for this party (POST /api/plans/:id/requests/quote): the sheet's amounts, worked out here so an
 * app never multiplies a price. No side effect. `group` is a group price's sentence (B4); null without one.
 */
function quoteFor(plan, { party_size: partySize, kids_count: kidsCount }, { unitCents = plan.price_cents, dealsOn = false, going = 0 } = {}) {
  const spots = rules.seatsFor(plan, partySize, kidsCount);
  const each = unitCents || plan.price_cents;
  const total = each * spots;
  return {
    spots,
    each_cents: each,
    ...spotLines(spots, each),
    total_cents: total,
    total_text: moneyText(total),
    group: dealsOn ? groupQuote(plan, spots, going) : null,
    refund_text: refundText(plan),
  };
}

function spotLines(spots, each) {
  return {
    spots_text: `${spots} ${spots === 1 ? 'spot' : 'spots'}`,
    each_text: spots === 1 ? priceText(each) : `${priceText(each)} each`,
  };
}

/**
 * P1's group price card (B4): open, "If 10 are in by Thursday at 6:00 PM, everyone pays $14 and $4.00 comes back to
 * your card." (the amount for this party); unlocked, "Group price: $14". Null with no group price, or once it fell
 * short.
 */
function groupQuote(plan, spots, going) {
  const deals = require('./planDeals');
  const deal = plan.deal;
  if (!deal || deal.scope !== 'group' || !deals.isSpotDeal(deal) || !['open', 'unlocked'].includes(deal.state)) return null;
  const groupPrice = deals.groupPriceOf(deal, plan.price_cents);
  const base = { state: deal.state, in: going, size: deal.group_size, price_cents: groupPrice };
  if (deal.state === 'unlocked') return { ...base, text: `Group price: ${priceText(groupPrice)}` };
  const when = require('./planNotifications').whenText(deal.group_by, rules.timezoneForPlan(plan), { long: true, at: true });
  const back = (plan.price_cents - groupPrice) * spots;
  return { ...base, text: `If ${deal.group_size} are in by ${when}, everyone pays ${priceText(groupPrice)} and ${moneyText(back)} comes back to your card.` };
}

// ── Joining ──────────────────────────────────────────────────

/** How the guest's fee is priced, from their way in (contract 6.2 there; ties go to the business). */
function basisOf(wayIn) {
  return rules.WAYS_IN.own.includes(wayIn) ? 'own' : 'pantopus';
}

/** The money fields a paying request is saved with (the fee is fixed when the guest pays: contract rule 7). */
async function payingFields(plan, viewerId, wayIn, { holdMs = HOLD_MS } = {}) {
  const businessCustomers = require('../businessCustomers');
  const basis = basisOf(wayIn);
  return {
    // What one spot costs now (B4: the deal's price for everyone, or the group price once it unlocked).
    unit_price_cents: await unitPriceNow(plan),
    fee_basis: basis,
    fee_pct: (await stripeService().priceSale({ businessUserId: plan.business_user_id, soldType: 'plan_spot',
      amountCents: (await unitPriceNow(plan)) || plan.price_cents, basis })).feePct,
    refund_until: refundUntilOf(plan),
    hold_expires_at: new Date(Date.now() + holdMs).toISOString(),
    // Nothing is paid yet with this hold's payment: what an earlier one paid and gave back stays on that payment.
    paid_cents: null,
    refunded_cents: 0,
    new_to_business: await businessCustomers.isNewToBusiness(plan.business_user_id, viewerId),
  };
}

function uuidFrom(key) {
  const h = crypto.createHash('sha256').update(key).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/**
 * The payment for a paying request, made once (a second call answers the same one while it can still be paid).
 * Answers what the shipped payment sheet needs. `payer`: the payer's account id, or a guest (guestCheckout.guestPayer).
 */
async function paymentFor(plan, request, payer) {
  const svc = stripeService();
  // One person pays for the group: every spot bought, in one payment.
  const seats = request.spots_bought || rules.seatsFor(plan, request.party_size, request.kids_count);
  const amount = request.unit_price_cents * seats;
  let paymentId = request.payment_id;
  let clientSecret = null;
  if (paymentId) {
    const { data: existing } = await supabaseAdmin.from('Payment').select('id, stripe_payment_intent_id, amount_total, payment_status')
      .eq('id', paymentId).maybeSingle();
    if (existing && existing.amount_total === amount && ['authorize_pending', 'authorization_failed'].includes(existing.payment_status)) {
      clientSecret = await svc.getPaymentIntentClientSecret(existing.stripe_payment_intent_id).catch(() => null);
    }
    if (!clientSecret) {
      await letGoFirst(request);
      paymentId = null;
    }
  }
  if (!paymentId) {
    const attempt = request.payment_id ? 'again' : 'first';
    const end = new Date(plan.post.event_end_date || plan.post.event_date).getTime();
    const made = await svc.createPaymentIntentForGig({
      payerId: payer?.guest ? null : payer, guest: require('../guestCheckout').paymentGuest(payer), payeeId: plan.business_user_id, gigId: null, amount, feeRateSubjectId: plan.business_user_id,
      paymentType: 'plan_payment',
      metadata: { type: 'plan_payment', plan_id: plan.post_id, request_id: request.id, business_user_id: plan.business_user_id },
      description: `Pantopus plan spot - ${plan.post.title}`.slice(0, 200),
      // One key a hold: a fresh hold after one ran out must not get back the first, cancelled payment.
      idempotencyKey: `plan-spot:${request.id}:${request.hold_expires_at ? new Date(request.hold_expires_at).getTime() : 'no-hold'}:${request.payment_id || attempt}`,
      sale: { soldType: 'plan_spot', soldId: request.id, basis: request.fee_basis, payoutAfter: new Date(end + PAYOUT_AFTER_MS).toISOString() },
    });
    if (!made?.success) throw new Error('The payment could not be started');
    paymentId = made.paymentId;
    clientSecret = made.clientSecret;
    const { error } = await supabaseAdmin.from('PlanRequest').update({ payment_id: paymentId, updated_at: new Date().toISOString() })
      .eq('id', request.id);
    if (error) throw new Error(`Failed to save the payment: ${error.message}`);
  }
  return { ...await paymentSheet(paymentId, amount, clientSecret), ...spotLines(seats, request.unit_price_cents) };
}

async function paymentSheet(paymentId, amount, clientSecret) {
  const { data: payment, error } = await supabaseAdmin.from('Payment').select('stripe_customer_id, is_guest').eq('id', paymentId).single();
  if (error) throw error;
  // A guest's sheet shows no saved cards, and saves none.
  if (payment.is_guest) payment.stripe_customer_id = null;
  // Saved cards are optional on a one-off payment. Both apps can collect a card for the same intent.
  let ephemeral;
  if (payment.stripe_customer_id) {
    try {
      ephemeral = await stripeService().createEphemeralKey(payment.stripe_customer_id);
    } catch (err) {
      // (Nor for a customer that Stripe has deleted since: createEphemeralKey gives the person a new one for the next payment.)
      if (err.type !== 'StripePermissionError' && err.param !== 'customer') throw err;
    }
  }
  return {
    payment_id: paymentId, amount_cents: amount, amount_text: moneyText(amount), client_secret: clientSecret,
    customer_id: payment.stripe_customer_id, ephemeral_key: ephemeral?.secret || null,
    publishable_key: process.env.STRIPE_PUBLISHABLE_KEY || null,
  };
}

/** Whether everyone holding a seat now, this moment's joiners included, fits in the plan. */
async function everyoneFits(plan) {
  const actions = require('./planActions');
  return (await actions._seatsNow(plan, await actions._activeRequests(plan.post_id))) <= plan.spots;
}

/**
 * The payment for a spot just written as held (`paying`), once it is sure the spot is theirs. People joining at the same
 * moment each find room before any of them is written, so it is counted again now that this one is. Too many: each of
 * them steps back, and the spot is held again one at a time (holdAgain), so exactly as many stay as the plan has room
 * for. Nobody's card has been asked for yet.
 * Answers { payment, hold_expires_at }, or { full: true } with the request left `expired` and its payment let go.
 */
async function payForHeldSpot(plan, request, payer) {
  if (await everyoneFits(plan)) return { payment: await paymentFor(plan, request, payer), hold_expires_at: request.hold_expires_at };
  const inProgress = () => fail(409, 'payment_in_progress', PAYMENT_IN_PROGRESS);
  const { data: back, error } = await supabaseAdmin.from('PlanRequest').update({ status: 'expired', updated_at: new Date().toISOString() })
    .eq('id', request.id).eq('status', 'paying').is('payment_id', null).select('id');
  if (error) throw new Error(`Failed to give the spot back: ${error.message}`);
  // Another tap of the same person's is paying for it.
  if (!back?.length) inProgress();
  const payment = await paymentFor(plan, request, payer);
  const held = { ...request, payment_id: payment.payment_id };
  const answer = await holdAgain(held);
  if (answer === 'held') return { payment, hold_expires_at: (await spotRow(request.post_id, request.id))?.hold_expires_at };
  await refund(plan, held, { reason: 'hold_ran_out' });
  if (answer === 'ended') fail(409, 'ended', "This plan isn't taking anyone now.");
  if (answer !== 'full') inProgress();
  return { full: true };
}

const PAYMENT_IN_PROGRESS = 'Your payment is still being processed. Try again in a moment.';

/**
 * Before a request starts another payment, its earlier one is let go at Stripe, or is already on its way back. Throws
 * payment_in_progress when it may still be taken: never a second payment beside one.
 */
async function letGoFirst(request) {
  if (!request.payment_id) return;
  const { data: payment } = await supabaseAdmin.from('Payment').select('payment_status').eq('id', request.payment_id).maybeSingle();
  // One that went through too late was sent back: there is nothing to let go.
  if (['refund_pending', 'refunded_full'].includes(payment?.payment_status)) return;
  await stripeService().cancelAuthorization(request.payment_id).catch((err) => {
    logger.warn('plans.paid.payment_not_released', { requestId: request.id, error: err.message });
    fail(409, 'payment_in_progress', PAYMENT_IN_PROGRESS);
  });
}

/**
 * Only the payment company can say a payment went through: sync it, capture a hold, answer its status, as every business
 * payment does (invoicePayments.captureAndSettle). The app's confirm and the webhook are often here at the same moment:
 * both answer where the payment stands. `beforeCapture` runs once the hold is there and before the money moves; when it
 * answers false the hold is left as it is.
 */
const captureNow = (paymentId, options = {}) => require('../businessMoney/invoicePayments').captureAndSettle(paymentId, options);

const SPOT_COLUMNS = () => `${require('./planService').REQUEST_COLUMNS}, payment_id, unit_price_cents, fee_basis, fee_pct, refund_until, paid_cents, refunded_cents, hold_expires_at, way_in`;

async function spotRow(postId, requestId) {
  const { data, error } = await supabaseAdmin.from('PlanRequest').select(SPOT_COLUMNS()).eq('id', requestId).eq('post_id', postId).maybeSingle();
  if (error) throw new Error(`Failed to read the spot: ${error.message}`);
  return data || null;
}

/** Whether the plan is over or cancelled: nobody's card is charged for it any more. */
function isOver(plan) {
  return !plan || ['cancelled', 'ended'].includes(rules.planState(plan, plan.post.event_date, plan.post.event_end_date));
}

/** The plan's room for this request, with everyone who holds a seat now: { room, others }. */
async function roomFor(plan, request) {
  const actions = require('./planActions');
  const others = (await actions._activeRequests(plan.post_id)).filter((r) => r.id !== request.id);
  // The spots bought for a group are held with the buyer's own (planService.seatsTaken).
  const need = request.spots_bought || rules.seatsFor(plan, request.party_size, request.kids_count);
  return { room: plan.spots - (await actions._seatsNow(plan, others)) >= need, others };
}

/**
 * The payment arrived after the spot's hold ran out: the spot is held again while there is room, one late payer at a
 * time (hold_plan_spot_again locks the plan and refuses when anyone took a seat since the count), so of two paying for
 * the last spot exactly one holds it. Answers 'held', 'full', 'ended', or 'moved' when the request changed meanwhile.
 */
async function holdAgain(request) {
  for (let tries = 0; tries < 10; tries += 1) {
    const plan = await require('./planService').loadPlanRow(request.post_id);
    if (isOver(plan)) return 'ended';
    const { room, others } = await roomFor(plan, request);
    if (!room) return 'full';
    const { data: answer, error } = await supabaseAdmin.rpc('hold_plan_spot_again', {
      p_post_id: request.post_id, p_request_id: request.id, p_payment_id: request.payment_id,
      p_seen: others.filter((r) => ['accepted', 'paying'].includes(r.status)).map((r) => ({ id: r.id, updated_at: r.updated_at })),
      p_hold_until: new Date(Date.now() + HOLD_MS).toISOString(),
    });
    if (error) throw new Error(`Failed to hold the spot again: ${error.message}`);
    if (answer !== 'changed') return answer;
  }
  throw new Error('The plan is changing too fast to hold the spot again');
}

/**
 * Where this payment's spot stands, its hold taken again when it had run out: 'held' (the payer's: the card may be
 * charged, and they are let in), 'in', 'full', 'ended', or 'gone' (they left, or the request is paid for another way).
 * A PlanRequest's statuses, each on purpose:
 *   - paying: the spot is held; theirs unless the plan is over;
 *   - expired: the hold ran out, or the host cancelled the plan;
 *   - accepted: in;
 *   - withdrawn (left while paying), left and removed (were in), and pending, waitlisted and declined (a new ask, after
 *     an earlier payment): not waiting for this payment.
 */
async function claimSpot(postId, requestId, paymentId) {
  for (let tries = 0; tries < 3; tries += 1) {
    const request = await spotRow(postId, requestId);
    if (!request || request.payment_id !== paymentId) return { answer: 'gone', request };
    if (request.status === 'accepted') return { answer: 'in', request };
    if (request.status === 'paying') {
      const over = isOver(await require('./planService').loadPlanRow(postId));
      return { answer: over ? 'ended' : 'held', request };
    }
    if (request.status !== 'expired') return { answer: 'gone', request };
    const answer = await holdAgain(request);
    if (answer !== 'moved') return { answer, request };
  }
  throw new Error('The spot keeps changing');
}

// stripeService.capturePayment tries a card this many times, then never again.
const CAPTURE_TRIES = 5;

async function captureGivenUp(paymentId) {
  const { data, error } = await supabaseAdmin.from('Payment').select('capture_attempts').eq('id', paymentId).maybeSingle();
  if (error) throw new Error(`Failed to read the payment: ${error.message}`);
  return (data?.capture_attempts || 0) >= CAPTURE_TRIES;
}

/**
 * Nobody is let in on this payment: its hold on the card is let go, or what was taken goes back (kept as owed until it
 * has: refund). The same reason, and so the same refund request, as the step that closed the spot (onLeave,
 * onBusinessEnds): both can run at once and the money moves once. A payment that had let its payer in (`paid_cents`) was
 * settled by their leaving, by the plan's rule, and isn't touched. Answers `answer`.
 */
async function turnAway(plan, { answer, request }, { id: requestId, payment_id: paymentId }) {
  const own = request && request.payment_id === paymentId;
  if (answer === 'gone' && own && request.paid_cents != null) return answer;
  const reason = answer === 'full' ? 'hold_ran_out' : answer === 'ended' ? 'cancelled' : 'abandoned';
  await refund(plan, { ...(request || {}), id: requestId, payment_id: paymentId }, { reason, actorMode: reason === 'abandoned' ? 'payer' : 'policy' });
  return answer;
}

/**
 * The guest paid: in, once. Called by the app's confirm, by the payment's webhook and by the Plans tick, often at the
 * same moment. The card is charged only while the spot is theirs (claimSpot, asked again right before the money moves),
 * and they are let in only on that. A payment that arrives after its hold ran out still lets the guest in while there
 * is room. Anyone not let in is never left charged, or with a hold on their card (turnAway).
 * Answers 'in', 'not_paid', 'full' (too late, and the plan filled meanwhile), 'ended' (the plan takes nobody now) or
 * 'gone' (they left, or the spot isn't waiting for this payment).
 */
async function finalize(postId, requestId, { io = null, waits = true } = {}) {
  const planService = require('./planService');
  const actions = require('./planActions');
  const request = await spotRow(postId, requestId);
  if (!request || !request.payment_id) return 'gone';
  if (request.status === 'accepted') return 'in';
  const plan = await planService.loadPlanRow(postId);
  if (!plan) return 'gone';
  if (!['paying', 'expired'].includes(request.status)) return turnAway(plan, { answer: 'gone', request }, request);
  const { data: before, error: paymentError } = await supabaseAdmin.from('Payment').select('metadata').eq('id', request.payment_id).maybeSingle();
  if (paymentError) throw new Error(`Failed to read the payment: ${paymentError.message}`);
  // Turned away already, and the money is still on its way: asked again here, and never let in on it.
  const [owed] = owedEntries(before?.metadata);
  if (owed) {
    await refund(plan, request, { reason: owed.reason, actorMode: owed.actor_mode, actorId: owed.actor_id || null });
    return answerAfterGivenBack(plan, request);
  }

  const beforeCapture = async () => {
    const claim = await claimSpot(postId, requestId, request.payment_id);
    if (!['held', 'in'].includes(claim.answer)) throw Object.assign(new Error('The spot is no longer theirs'), { captureRefused: true, claim });
  };
  let status;
  try {
    status = await captureNow(request.payment_id, { beforeCapture });
    // Stripe can take a moment to place the hold once the sheet has closed.
    for (let check = 0; waits && check < 4 && status === 'authorize_pending'; check++) {
      await new Promise((resolve) => setTimeout(resolve, 1000));
      status = await captureNow(request.payment_id, { beforeCapture });
    }
  } catch (err) {
    if (!err.captureRefused) throw err;
    return turnAway(plan, err.claim, request);
  }
  if (GIVEN_BACK.includes(status)) return answerAfterGivenBack(plan, await spotRow(postId, requestId));
  if (status === 'capture_pending' && (await captureGivenUp(request.payment_id))) {
    // The card can't be charged: the spot goes to someone who can pay for it, and the card is let go.
    await supabaseAdmin.from('PlanRequest').update({ status: 'expired', updated_at: new Date().toISOString() })
      .eq('id', request.id).eq('payment_id', request.payment_id).eq('status', 'paying');
    await refund(plan, request, { reason: 'hold_ran_out' });
    return 'gone';
  }
  if (!CAPTURED.includes(status)) return 'not_paid';

  const { data: payment, error: readError } = await supabaseAdmin.from('Payment').select('id, amount_total').eq('id', request.payment_id).maybeSingle();
  if (readError || !payment) throw new Error(`Failed to read the payment: ${readError?.message || 'it is gone'}`);
  // Captured. The spot can still have changed while the money moved, or by a capture that was already under way.
  const stamp = new Date().toISOString();
  let moved = null;
  for (let tries = 0; !moved && tries < 3; tries += 1) {
    const claim = await claimSpot(postId, requestId, request.payment_id);
    if (claim.answer === 'in') return 'in';
    if (claim.answer !== 'held') return turnAway(plan, claim, request);
    const { data: rows, error } = await supabaseAdmin.from('PlanRequest')
      .update({ status: 'accepted', decided_by: 'rule', decided_at: stamp, paid_cents: payment.amount_total, hold_expires_at: null, updated_at: stamp })
      .eq('id', request.id).eq('status', 'paying').eq('payment_id', request.payment_id).select(planService.REQUEST_COLUMNS);
    if (error) throw new Error(`Failed to let the guest in: ${error.message}`);
    moved = rows?.length ? rows : null;
  }
  if (!moved) throw new Error('The spot keeps changing');
  // The host cancelled at that very moment: they get it all back, as everyone in the plan does, and no "You're in".
  const { data: now } = await supabaseAdmin.from('Plan').select('status').eq('post_id', postId).maybeSingle();
  if (now?.status === 'cancelled') {
    await supabaseAdmin.from('PlanRequest').update({ status: 'expired', updated_at: new Date().toISOString() }).eq('id', request.id).eq('status', 'accepted');
    return turnAway(plan, { answer: 'ended', request }, request);
  }
  await stripeService().settleCardFeeShare(request.payment_id).catch((err) => logger.warn('plans.paid.card_fee_later', { paymentId: request.payment_id, error: err.message }));
  // Money off the spot (B4): a deal price paid is the deal used; a group price that unlocked while they paid comes back.
  const seats = rules.seatsFor(plan, request.party_size, request.kids_count);
  if (request.unit_price_cents && request.unit_price_cents < plan.price_cents) {
    await supabaseAdmin.from('PlanRequest').update({ deal_cents: (plan.price_cents - request.unit_price_cents) * seats, deal_used_at: stamp })
      .eq('id', request.id).is('deal_used_at', null);
  }
  else if (request.unit_price_cents && (await unitPriceNow(plan)) < request.unit_price_cents) {
    await groupRefund(plan, { ...moved[0], payment_id: request.payment_id, unit_price_cents: request.unit_price_cents,
      paid_cents: payment.amount_total, refunded_cents: request.refunded_cents || 0 });
  }
  if (request.user_id) await fileReceipt(plan, request, payment);
  void require('../receipts/receiptEmails').sendFor('plan', request.id);
  await require('../businessCustomers').recordBusinessContact({ businessUserId: plan.business_user_id, userId: request.user_id,
    feature: 'plan', wayIn: request.way_in, basis: request.fee_basis, at: stamp });
  recordFunnelEvent('plan_paid', { userId: request.user_id, meta: { plan_id: postId, kind: plan.kind, cents: payment.amount_total, basis: request.fee_basis, way_in: request.way_in } });
  await actions._admit(plan, moved[0], { byRule: true, hostFirst: await actions._hostFirstOf(plan), io, rule: 'paid', paidCents: payment.amount_total });
  return 'in';
}

/**
 * The guest's receipt, filed in their Receipts in Mail (as a paid invoice's and a Support Train gift's are), made once
 * for the payment; its Mail id is kept on the payment so the plan links to it. Nothing while the mailbox is off.
 * Never fails.
 */
async function fileReceipt(plan, request, payment) {
  try {
    const { isLaunchFeatureEnabled } = require('../../utils/featureFlags');
    if (!isLaunchFeatureEnabled('mailbox')) return null;
    const pantopusLetters = require('../pantopusLetters');
    const mailDelivery = require('../mailDelivery');
    const { ensureSystemFolders } = require('../mailVault');
    const { getAccessibleHomeIds } = require('../../utils/homeMailAccess');
    const userId = request.user_id;
    await ensureSystemFolders(userId, await getAccessibleHomeIds(userId));
    const { data: receipts } = await supabaseAdmin.from('VaultFolder').select('id').eq('user_id', userId)
      .eq('drawer', 'personal').eq('label', 'Receipts').eq('system', true).order('created_at').limit(1);
    const { data: business } = await supabaseAdmin.from('User').select('name, username').eq('id', plan.business_user_id).maybeSingle();
    const seller = (business?.name || business?.username || 'the business').trim().slice(0, 120);
    const zone = (await mailDelivery.personTimeZone(userId)) || mailDelivery.FALLBACK_TIME_ZONE;
    const day = new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: zone });
    const spots = request.spots_bought || rules.seatsFor(plan, request.party_size, request.kids_count);
    const amount = moneyText(payment.amount_total);
    const spotsText = `${spots} ${spots === 1 ? 'spot' : 'spots'}`;
    const title = String(plan.post?.title || 'the plan').slice(0, 120);
    const made = await pantopusLetters.sendSafe(`plan-spot:${request.id}:${payment.id}`, {
      recipient_user_id: userId,
      subject: `Your receipt from ${seller}`,
      content: [
        `You paid ${amount} for ${spotsText} at ${title}, hosted by ${seller}, on ${day}.`,
        '',
        `${seller} is the seller, and the price includes tax. Pantopus took the payment for ${seller}.`,
        '',
        'This is your receipt. Pantopus keeps it in your Vault, under Receipts.',
        '',
        'Your Pantopus carrier',
      ].join('\n'),
      summary: `You paid ${amount} for ${spotsText} at ${title} on ${day}.`,
      key_facts: [{ label: 'Amount', value: amount }, { label: 'Date', value: day }, { label: 'For', value: `${title} · ${spotsText}` },
        { label: 'Seller', value: seller }],
      category: 'receipt',
      filed_folder_id: receipts?.[0]?.id || null,
      immediate: true,
    });
    if (!made?.id) return null;
    const { data: fresh } = await supabaseAdmin.from('Payment').select('metadata').eq('id', payment.id).maybeSingle();
    if (fresh?.metadata?.receipt_mail_id !== made.id) {
      await supabaseAdmin.from('Payment').update({ metadata: { ...(fresh?.metadata || {}), receipt_mail_id: made.id } }).eq('id', payment.id);
    }
    return made.id;
  } catch (err) {
    logger.warn('plans.paid.receipt_skipped', { paymentId: payment?.id, error: err.message });
    return null;
  }
}

/** POST /api/plans/:id/requests/mine/confirm: the app's payment sheet closed. */
async function confirmMine(user, postId, { io = null } = {}) {
  const { loadViewer } = require('./planViewer');
  const planService = require('./planService');
  const viewer = await loadViewer(user);
  if (!planService.isUuid(postId)) fail(404, 'not_found', "This plan isn't available.");
  const plan = await planService.loadPlanRow(postId);
  if (!plan || !plan.price_cents || !(await enabledFor(plan.host_user_id))) fail(404, 'not_found', "This plan isn't available.");
  const { data: mine } = await supabaseAdmin.from('PlanRequest').select('id, status, payment_id')
    .eq('post_id', postId).eq('user_id', viewer.id).maybeSingle();
  if (!mine || !mine.payment_id) fail(409, 'no_payment', 'No payment was started for this plan.');
  await settleOrFail(postId, mine, { io });
  const { body } = await planService.getForViewer(postId, viewer);
  return body;
}

/** The answer for a payment that was let go or is on its way back: what its payer is told is the same however often asked. */
async function answerAfterGivenBack(plan, request) {
  if (!request) return 'gone';
  if (request.status === 'accepted') return 'in';
  // A hold with its payment let go (a lapsed card hold, say): paying again makes a new payment.
  if (request.status === 'paying') return 'not_paid';
  if (request.status !== 'expired') return 'gone';
  if (isOver(plan)) return 'ended';
  return (await roomFor(plan, request)).room ? 'gone' : 'full';
}

/**
 * Asks whether the spot's payment went through and lets its payer in. Throws what they are told when they aren't, the
 * charge included: never taken, or on its way back. `showLeft`: someone who was in and has left is not an error (the
 * guest's page shows how their spot stands).
 */
async function settleOrFail(postId, mine, { io = null, showLeft = false } = {}) {
  let outcome;
  let request;
  let payment;
  try {
    outcome = await finalize(postId, mine.id, { io });
    if (outcome === 'in') return;
    request = await spotRow(postId, mine.id);
    const read = await supabaseAdmin.from('Payment').select('payment_status, amount_total, refunded_amount, captured_at, metadata').eq('id', mine.payment_id).maybeSingle();
    if (read.error) throw new Error(read.error.message);
    payment = read.data;
  } catch (err) {
    logger.warn('plans.paid.confirm_failed', { planId: postId, error: err.message });
    fail(503, 'payment_check_failed', "We couldn't confirm this payment yet. Please try again in a moment.");
  }
  if (outcome === 'not_paid') fail(409, 'payment_not_complete', "This payment hasn't gone through yet.");
  const wasIn = ['left', 'removed'].includes(request?.status);
  if (wasIn && showLeft) return;
  const money = moneyWords(payment, { wasIn });
  if (outcome === 'full') fail(409, 'full', `This filled while you were paying. ${money}`);
  if (outcome === 'ended') fail(409, 'ended', `This plan isn't taking anyone now. ${money}`);
  if (request?.status === 'expired') fail(409, 'gone', `Your held spot ran out. ${money} Start again to join.`);
  fail(409, 'gone', `You're not in this plan${wasIn ? ' any more' : ''}. ${money}`.trim());
}

/** What happened to the money of someone who isn't in: never charged, on its way back, or (they left) by the plan's rule. */
function moneyWords(payment, { wasIn }) {
  if (!payment) return '';
  const [owed] = owedEntries(payment.metadata);
  if (wasIn) {
    const back = payment.refunded_amount || (owed ? owed.amount ?? payment.amount_total : 0);
    return back ? `Your ${moneyText(back)} is on its way back.` : '';
  }
  if (payment.captured_at) return `Your ${moneyText(payment.amount_total)} is on its way back.`;
  return payment.payment_status === 'capture_pending' ? 'Anything taken from your card is on its way back.' : "Your card wasn't charged.";
}

/**
 * The webhook saw the card accepted: let the guest in (the same steps as confirm). One that can't finish now is taken up
 * again by the Plans tick (settleHeldCards).
 */
async function onPaymentAuthorized(payment) {
  // A check at the place (B5) is its own payment: its steps are the check's.
  if (['plan_check', 'plan_tip'].includes(payment?.metadata?.type)) return require('./planChecks').onPaymentAuthorized(payment);
  if (payment?.payment_type !== 'plan_payment' || !payment.metadata?.request_id || !payment.metadata?.plan_id) return;
  await settlePayment(payment).catch((err) => logger.warn('plans.paid.webhook_finalize_failed', { paymentId: payment.id, error: err.message }));
}

/** Finishes one spot payment, whoever noticed it: its guest in, or its card let go when the spot moved on to another payment. */
async function settlePayment(payment) {
  const { request_id: requestId, plan_id: postId } = payment.metadata;
  const request = await spotRow(postId, requestId);
  if (request?.payment_id === payment.id) return finalize(postId, requestId);
  const { data: now, error } = await supabaseAdmin.from('Payment').select('payment_status').eq('id', payment.id).maybeSingle();
  if (error) throw new Error(`Failed to read the payment: ${error.message}`);
  // Only a card that is still held: one that was charged paid for an earlier spot, and that spot's leaving settled it.
  if (!['authorized', 'authorize_pending', 'capture_pending'].includes(now?.payment_status)) return 'gone';
  const plan = await require('./planService').loadPlanRow(postId);
  return plan ? turnAway(plan, { answer: 'gone', request }, { id: requestId, payment_id: payment.id }) : 'gone';
}

// ── Refunds ──────────────────────────────────────────────────

/**
 * Returns a paid request's money (all that is left of it), or releases the hold of one not captured yet. Never fails
 * the step that called it. A refund that is owed and can't complete now (contract 10.4, "an owed refund is never
 * dropped") is kept on the payment as owed (`metadata.plan_refunds_owed`, one entry a request key) and tried again by
 * the Plans tick (retryOwedRefunds) until the payment company confirms it; one still pending there is also asked about
 * by the refund job (reconcilePaymentRefunds). Answers the cents returned now.
 */
async function refund(plan, request, { reason, actorMode = 'policy', actorId = null, amount: part = null }) {
  if (!request?.payment_id) return 0;
  const { data: payment } = await supabaseAdmin.from('Payment').select(REFUND_COLUMNS).eq('id', request.payment_id).maybeSingle();
  if (!payment) return 0;
  const key = uuidFrom(`plan-refund:${request.id}:${payment.id}:${reason}`);
  const owedEntry = owedFor(payment.metadata, key);
  const owed = Boolean(owedEntry);
  if (payment.payment_status === 'refunded_full' && !owed) return 0;
  const left = payment.amount_total - (payment.refunded_amount || 0);
  // A part (one person pays for the group: the spots nobody took, or the buyer's leave while claimers stay) is asked
  // for as such; all that is left otherwise. The owed mark keeps the part for the retry.
  const owedPart = owed ? owedEntry.amount ?? null : null;
  const wanted = part ?? owedPart;
  const amount = wanted !== null && wanted !== undefined && wanted < left ? wanted : null;
  if (wanted !== null && wanted !== undefined && wanted <= 0) return 0;
  // A guest has no account to refund themself as: theirs is the plan's own rule, as any refund here.
  if (actorMode === 'payer' && !payment.payer_id) actorMode = 'policy';
  const actor = actorMode === 'payer' ? payment.payer_id : actorId;
  const keepOwed = () => markOwed(payment.id, { key, request_id: request.id, post_id: plan.post_id, reason, actor_mode: actorMode, actor_id: actorId, amount });
  try {
    if ((await letGoUncharged(payment)) === 'canceled') {
      if (owed) await clearOwed(payment.id, key);
      return 0;
    }
    const requestId = await openAttempt(key);
    if (!requestId) {
      if (owed) await clearOwed(payment.id, key);
      return 0;
    }
    const result = await require('../paymentRefundService').create({
      paymentId: payment.id, amount, reason: 'requested_by_customer', description: `Plans: ${reason}`,
      actorId: actor, actorMode, requestId,
    });
    if (!result?.success) {
      await keepOwed();
      return 0;
    }
    const operation = result.refundRequest?.operation;
    const back = operation === 'refund' ? (Number(result.refundRequest.amountCents) || left) : 0;
    if (back > 0) {
      // One payment a request: what came back of it is the payment's refunded amount (so a retry never counts twice).
      const refundedNow = Number(result.payment?.refunded_amount) || ((request.refunded_cents || 0) + back);
      const { data: noted } = await supabaseAdmin.from('PlanRequest').update({ refunded_cents: refundedNow, updated_at: new Date().toISOString() })
        .eq('id', request.id).eq('payment_id', payment.id).neq('refunded_cents', refundedNow).select('id');
      // Part of the payment came back: the business's share is re-priced on what was paid in the end (contract 10.4).
      if (result.payment?.payment_status === 'refunded_partial') {
        await repriceAfterPartialRefund(payment.id).catch((err) => logger.warn('plans.paid.reprice_failed', { paymentId: payment.id, error: err.message }));
      }
      await require('../businessCustomers').recountBusinessCustomer(plan.business_user_id, request.user_id);
      // Two calls can finish one refund together: the one that noted it tells the payer. A request that has moved on to
      // another payment notes nothing, and its payer is told by the one call that still has this payment to settle.
      if (noted?.length || !(await isRequestOf(request.id, payment.id))) {
        await require('./planNotifications').notify({
          userId: request.user_id, type: 'plan_refunded', plan, title: `${moneyText(back)} is on its way back to your card`,
          body: `${plan.post.title}. A bank can take a few days.`, link: `/plans/${plan.post_id}`,
          metadata: { request_id: request.id, amount_cents: back }, idempotencyKey: `plan-refunded:${request.id}:${payment.id}:${reason}`,
        });
      }
    }
    if (owed) await clearOwed(payment.id, key);
    return back;
  } catch (err) {
    // Another step may have sent all of it back meanwhile (the host cancelled as the guest left): nothing is owed then.
    const { data: now } = await supabaseAdmin.from('Payment').select('payment_status').eq('id', payment.id).maybeSingle();
    if (['refunded_full', 'canceled'].includes(now?.payment_status)) {
      if (owed) await clearOwed(payment.id, key);
      return 0;
    }
    logger.warn('plans.paid.refund_failed', { planId: plan.post_id, requestId: request.id, reason, error: err.message, errorCode: err.code });
    await keepOwed()
      .catch((markErr) => logger.error('plans.paid.refund_owed_unsaved', { paymentId: payment.id, requestId: request.id, error: markErr.message }));
    return 0;
  }
}

const REFUND_COLUMNS = 'id, payment_status, amount_total, refunded_amount, payer_id, metadata';

/**
 * A payment nothing was taken for is let go at Stripe: a held card, one not approved yet, a declined one (its payer could
 * still try another card). Letting go can be asked again for as long as it takes. One whose capture began and never
 * finished is asked about first: a hold is let go, a charge is recorded so that it can be refunded. Answers the payment's
 * status now; throws when it couldn't be let go.
 */
async function letGoUncharged(payment) {
  if (['authorized', 'authorize_pending', 'authorization_failed'].includes(payment.payment_status)) {
    await stripeService().cancelAuthorization(payment.id);
    return 'canceled';
  }
  if (payment.payment_status === 'capture_pending') return stripeService().resumeStalledCapture(payment.id, { release: true });
  return payment.payment_status;
}

const REFUND_ATTEMPTS = 3;

/**
 * The refund request to send: the first, or after one the payment company refused for good, the next, up to three. Every
 * retry of one attempt finishes that refund, never a second. After the third the owed mark stays, loud (stuck), for a person.
 * Null once a lost dispute ended one: the payer's bank gave them as much, and if we win later a person gives it back.
 */
async function openAttempt(key) {
  const ids = Array.from({ length: REFUND_ATTEMPTS }, (_, n) => (n ? uuidFrom(`${key}:${n}`) : key));
  const { data, error } = await supabaseAdmin.from('PaymentRefundRequest').select('id, status, provider_status').in('id', ids);
  if (error) throw new Error(`Failed to read the refund: ${error.message}`);
  if ((data || []).some(require('../paymentRefundService').endedByBank)) return null;
  const statusOf = new Map((data || []).map((r) => [r.id, r.status]));
  return ids.find((id) => !['failed', 'canceled'].includes(statusOf.get(id))) || ids[ids.length - 1];
}

/** Whether the request is still the one this payment is for. */
async function isRequestOf(requestId, paymentId) {
  const { data } = await supabaseAdmin.from('PlanRequest').select('id').eq('id', requestId).eq('payment_id', paymentId).maybeSingle();
  return Boolean(data);
}

/**
 * The refunds owed on a payment, one entry a request key: `metadata.plan_refunds_owed` ({ key: entry }), and the
 * single mark the first build kept (`metadata.plan_refund_owed`), read so nothing it held is lost.
 */
function owedEntries(metadata) {
  const out = Object.values(metadata?.plan_refunds_owed || {}).filter((e) => e && e.key);
  const legacy = metadata?.plan_refund_owed;
  if (legacy?.key && !out.some((e) => e.key === legacy.key)) out.push(legacy);
  return out;
}
const owedFor = (metadata, key) => owedEntries(metadata).find((e) => e.key === key) || null;

/** Keeps a refund that is owed on its payment until the payment company confirms it (one entry a request key). */
async function markOwed(paymentId, owed) {
  const { data: now } = await supabaseAdmin.from('Payment').select('metadata').eq('id', paymentId).maybeSingle();
  if (owedFor(now?.metadata, owed.key)) return;
  const metadata = now?.metadata || {};
  const { error } = await supabaseAdmin.from('Payment').update({ metadata: { ...metadata,
    plan_refunds_owed: { ...(metadata.plan_refunds_owed || {}), [owed.key]: { ...owed, since: new Date().toISOString() } } } }).eq('id', paymentId);
  if (error) throw new Error(`Failed to keep the owed refund: ${error.message}`);
  logger.error('plans.paid.refund_owed', { paymentId, requestId: owed.request_id, reason: owed.reason, amount: owed.amount ?? null });
}

/** One owed refund confirmed: its entry goes (the others stay), and the last one confirmed is kept for the record. */
async function clearOwed(paymentId, key) {
  const { data: now } = await supabaseAdmin.from('Payment').select('metadata').eq('id', paymentId).maybeSingle();
  const entry = owedFor(now?.metadata, key);
  if (!entry) return;
  const { plan_refunds_owed: map = {}, plan_refund_owed: legacy, ...rest } = now.metadata;
  const { [key]: _done, ...others } = map;
  const metadata = { ...rest, plan_refund_last_owed: { ...entry, confirmed_at: new Date().toISOString() } };
  if (Object.keys(others).length) metadata.plan_refunds_owed = others;
  if (legacy?.key && legacy.key !== key) metadata.plan_refund_owed = legacy;
  await supabaseAdmin.from('Payment').update({ metadata }).eq('id', paymentId);
}

/**
 * The Plans tick: every plan refund that is owed and couldn't complete is asked again, each with its own request key,
 * until the payment company confirms it. Runs whatever the switches say: money owed is always sent. Answers how many
 * were confirmed now.
 */
async function retryOwedRefunds() {
  const [byMap, byLegacy] = await Promise.all([
    supabaseAdmin.from('Payment').select('id, metadata').eq('payment_type', 'plan_payment').not('metadata->plan_refunds_owed', 'is', null).limit(100),
    supabaseAdmin.from('Payment').select('id, metadata').eq('payment_type', 'plan_payment').not('metadata->plan_refund_owed', 'is', null).limit(100),
  ]);
  if (byMap.error || byLegacy.error) throw new Error(`Failed to read owed refunds: ${(byMap.error || byLegacy.error).message}`);
  const payments = new Map([...(byMap.data || []), ...(byLegacy.data || [])].map((p) => [p.id, p]));
  const planService = require('./planService');
  let done = 0;
  for (const payment of payments.values()) {
    for (const owed of owedEntries(payment.metadata)) {
      try {
        const plan = await planService.loadPlanRow(owed.post_id);
        const [request] = await supabaseAdmin.from('PlanRequest').select(MONEY_COLUMNS).eq('id', owed.request_id).then(({ data: rows }) => rows || []);
        if (!plan || !request) continue;
        // This payment's, though the request may have started another since.
        await refund(plan, { ...request, payment_id: payment.id }, { reason: owed.reason, actorMode: owed.actor_mode, actorId: owed.actor_id || null });
        const { data: after } = await supabaseAdmin.from('Payment').select('metadata').eq('id', payment.id).maybeSingle();
        if (!owedFor(after?.metadata, owed.key)) done += 1;
        else stuck(payment.id, owed);
      } catch (err) {
        logger.warn('plans.paid.owed_retry_failed', { paymentId: payment.id, requestId: owed.request_id, error: err.message });
        stuck(payment.id, owed);
      }
    }
  }
  return done;
}

/** Money owed that hasn't moved for an hour is loud: an error line on every tick it stays so (the alarms watch them). */
function stuck(paymentId, owed) {
  const since = owed?.since ? new Date(owed.since).getTime() : NaN;
  const minutes = Math.round((Date.now() - since) / 60000);
  if (Number.isFinite(minutes) && minutes >= 60) {
    logger.error('plans.paid.refund_owed_stuck', { paymentId, requestId: owed.request_id, reason: owed.reason, minutes });
  }
}

/**
 * A group price that unlocked (B4, contract 10.4): the difference between what this guest paid a spot and the price
 * now goes back to their card, once (the request key `plan-group:<request id>`), through paymentRefundService. The
 * business's share is re-priced on what the guest paid in the end. Answers the cents returned (0 when nothing was
 * owed or it couldn't complete now; it is tried again on the next tick).
 */
async function groupRefund(plan, request, { notify = true } = {}) {
  if (!request?.payment_id || !request.unit_price_cents || request.deal_used_at) return 0;
  const now = require('./planDeals').spotPriceNow(plan);
  const left = Math.max(0, (request.paid_cents || 0) - (request.refunded_cents || 0));
  // A group buyer's spots still paid for (some may have come back already): what is left at the price paid a spot.
  const seats = request.spots_bought ? Math.round(left / request.unit_price_cents) : rules.seatsFor(plan, request.party_size, request.kids_count);
  const back = Math.min(left, Math.max(0, (request.unit_price_cents - now) * seats));
  if (back <= 0) return 0;
  try {
    const result = await require('../paymentRefundService').create({
      paymentId: request.payment_id, amount: back, reason: 'requested_by_customer', description: 'Plans: group_price',
      actorId: null, actorMode: 'policy', requestId: uuidFrom(`plan-group:${request.id}`),
    });
    if (!result?.success) return 0;
    const stamp = new Date().toISOString();
    const { data: marked } = await supabaseAdmin.from('PlanRequest')
      .update({ refunded_cents: (request.refunded_cents || 0) + back, deal_cents: back, deal_used_at: stamp, updated_at: stamp })
      .eq('id', request.id).is('deal_used_at', null).select('id');
    if (!marked || marked.length === 0) return 0;
    await repriceAfterPartialRefund(request.payment_id);
    if (notify) {
      await require('./planNotifications').notify({
        userId: request.user_id, type: 'plan_refunded', plan, recipientIsIn: true,
        title: `${moneyText(back)} is on its way back to your card`,
        body: `${plan.post.title} reached its group price. A bank can take a few days.`,
        link: `/plans/${plan.post_id}`, metadata: { request_id: request.id, amount_cents: back, reason: 'group_price' },
        idempotencyKey: `plan-group-price:${request.id}`,
      });
    }
    return back;
  } catch (err) {
    logger.warn('plans.paid.group_refund_failed', { planId: plan.post_id, requestId: request.id, error: err.message, errorCode: err.code });
    return 0;
  }
}

/**
 * Every paid guest of a plan whose group price unlocked (or whose smaller deal off the spot is given after it fell
 * short) and who is still owed the difference: each gets it back once. Run by the Plans tick at the settle and again
 * on later ticks for any that couldn't complete. Answers [{ request, back }] for those returned now.
 */
async function groupRefunds(plan, { notify = true } = {}) {
  if (!plan.price_cents || !(await enabledFor(plan.host_user_id))) return [];
  const { data, error } = await supabaseAdmin.from('PlanRequest').select(MONEY_COLUMNS)
    .eq('post_id', plan.post_id).eq('status', 'accepted').not('payment_id', 'is', null).is('deal_used_at', null)
    .gt('unit_price_cents', require('./planDeals').spotPriceNow(plan) || 0);
  if (error) throw new Error(`Failed to read who paid: ${error.message}`);
  const out = [];
  for (const request of data || []) {
    const back = await groupRefund(plan, request, { notify });
    if (back > 0) out.push({ request, back });
  }
  return out;
}

/**
 * After part of a plan payment came back (a group price, B4; a staff refund of part of a bill, B5), the business's
 * share is re-priced on what the guest paid in the end (contract 10.4): Pantopus's percent on the sale paid, and where
 * the business bears the card fee, its share in proportion to what was paid (round(fee × paid ÷ charged)); Pantopus
 * absorbs the rest. A tip stays whole (a partial refund leaves it alone). Only plan_spot and plan_bill payments are
 * touched; the payout of such a payment goes through plan_payment_release_after_partial_refund. Answers the payment.
 */
async function repriceAfterPartialRefund(paymentId) {
  const svc = stripeService();
  let { data: payment } = await supabaseAdmin.from('Payment').select('*').eq('id', paymentId).maybeSingle();
  if (!payment || payment.payment_type !== 'plan_payment' || !['plan_spot', 'plan_bill'].includes(payment.sold_type)) return payment;
  if (payment.payment_status !== 'refunded_partial' || !(payment.refunded_amount > 0)) return payment;
  if (payment.metadata?.card_fee_by === 'business' && !payment.metadata?.card_fee_reported_at) {
    payment = (await svc.settleCardFeeShare(paymentId)) || payment;
    if (!payment.metadata?.card_fee_reported_at) throw new Error('The card fee is not reported yet');
  }
  const priced = repricedShare(payment);
  const { data, error } = await supabaseAdmin.from('Payment').update({
    amount_platform_fee: priced.platformFeeCents,
    amount_to_payee: priced.toPayeeCents,
    metadata: { ...(payment.metadata || {}), repriced_refunded_amount: payment.refunded_amount,
      business_card_fee_cents: priced.businessCardFeeCents, original_platform_fee_cents: payment.metadata?.original_platform_fee_cents ?? payment.amount_platform_fee,
      original_to_payee_cents: payment.metadata?.original_to_payee_cents ?? payment.amount_to_payee },
  }).eq('id', paymentId).eq('refunded_amount', payment.refunded_amount).select().maybeSingle();
  if (error) throw new Error(`Failed to re-price the payment: ${error.message}`);
  return data || payment;
}

/** The re-priced share of a plan payment refunded in part (see repriceAfterPartialRefund). Pure. */
function repricedShare(payment) {
  const charged = payment.amount_total;
  const paidEnd = charged - (payment.refunded_amount || 0);
  const tip = Math.min(payment.tip_cents || 0, paidEnd);
  const saleEnd = paidEnd - tip;
  const platformFeeCents = Math.floor((saleEnd * Number(payment.fee_pct || 0)) / 100);
  const cardFee = Number(payment.metadata?.card_fee_cents ?? payment.amount_processing_fee ?? 0);
  const businessCardFeeCents = payment.metadata?.card_fee_by === 'business' ? Math.round((cardFee * paidEnd) / charged) : 0;
  const toPayeeCents = paidEnd - platformFeeCents - businessCardFeeCents;
  if (toPayeeCents < 0) throw new Error('The re-priced share is below zero');
  return { paidEndCents: paidEnd, platformFeeCents, businessCardFeeCents, toPayeeCents };
}

const MONEY_COLUMNS = 'id, post_id, user_id, status, payment_id, paid_cents, refunded_cents, refund_until, reconfirm_requested_at, reconfirmed, party_size, kids_count, unit_price_cents, deal_used_at, spots_bought, spots_token, paid_by_request_id';
async function moneyRows(requestIds) {
  const ids = (requestIds || []).filter(Boolean);
  if (ids.length === 0) return [];
  const { data, error } = await supabaseAdmin.from('PlanRequest').select(MONEY_COLUMNS).in('id', ids).not('payment_id', 'is', null);
  if (error) throw new Error(`Failed to read payments: ${error.message}`);
  return data || [];
}

/**
 * Leaving a paid plan (P10): everything back before refund_until, or when the business moved it and they can't come;
 * an unpaid hold is released. `wasStatus` is the request's status before it left.
 */
async function onLeave(plan, requestId, { reason, wasStatus }) {
  if (!plan.price_cents || !(await enabledFor(plan.host_user_id))) return 0;
  const [request] = await moneyRows([requestId]);
  // A spot someone else paid for (one person pays for the group): it may go back to the buyer.
  if (!request) return require('./planGroupPay').onClaimerGone(plan, requestId);
  request.status = wasStatus || request.status;
  if (request.status === 'paying') return refund(plan, request, { reason: 'abandoned', actorMode: 'payer' });
  // A group buyer (one person pays for the group): the link stops; the spots claimers hold stay paid and they stay in.
  let keep = 0;
  if (request.spots_bought) {
    const groupPay = require('./planGroupPay');
    keep = groupPay.keptCents(plan, request, await require('./planActions')._activeRequests(plan.post_id));
    await supabaseAdmin.from('PlanRequest').update({ spots_token: null }).eq('id', request.id).not('spots_token', 'is', null);
  }
  const back = leaveBackCents(request, { reason, plan, keep });
  if (back === 0) return 0;
  const inWindow = request.refund_until && new Date(request.refund_until).getTime() > Date.now();
  const reasonNow = inWindow ? 'left_in_time' : shortGroupPrice(plan) ? 'group_short' : 'moved';
  return refund(plan, request, { reason: reasonNow, actorMode: 'payer', amount: keep > 0 ? back : null });
}

/**
 * The business cancelled the plan or removed the guest: everything back, at any time. One person pays for the group
 * (08-extras section 7): a removed buyer gets back their own spot and the ones nobody took, the link stops, and the
 * claimers stay in, paid for; a removed claimer's spot goes back to the link while it is live, and once it has
 * stopped its price goes back to the buyer. A cancelled plan returns everything to whoever paid.
 */
async function onBusinessEnds(plan, requestIds, reason) {
  if (!plan.price_cents) return 0;
  let total = 0;
  const rows = await moneyRows(requestIds);
  const groupPay = require('./planGroupPay');
  for (const request of rows) {
    if (reason === 'removed' && request.spots_bought) {
      const keep = groupPay.keptCents(plan, request, await require('./planActions')._activeRequests(plan.post_id));
      await supabaseAdmin.from('PlanRequest').update({ spots_token: null }).eq('id', request.id).not('spots_token', 'is', null);
      const left = Math.max(0, (request.paid_cents || 0) - (request.refunded_cents || 0));
      if (left - keep > 0) total += await refund(plan, request, { reason, actorMode: 'policy', amount: keep > 0 ? left - keep : null });
      continue;
    }
    total += await refund(plan, request, { reason, actorMode: 'policy' });
  }
  if (reason === 'removed') {
    const paidIds = new Set(rows.map((r) => r.id));
    for (const id of (requestIds || []).filter((x) => x && !paidIds.has(x))) total += await groupPay.onClaimerGone(plan, id, { removed: true });
  }
  return total;
}

// ── The Plans tick: holds that ran out ───────────────────────

async function releaseExpiredHolds({ now = new Date(), io = null } = {}) {
  const { data, error } = await supabaseAdmin.from('PlanRequest').select('id, post_id, user_id, payment_id, status')
    .eq('status', 'paying').lt('hold_expires_at', now.toISOString()).limit(200);
  if (error) throw new Error(`Failed to read held spots: ${error.message}`);
  let released = 0;
  const actions = require('./planActions');
  const planService = require('./planService');
  for (const request of data || []) {
    try {
      // Paid inside the hold but the app never confirmed: let them in.
      if (request.payment_id && (await finalize(request.post_id, request.id, { io })) === 'in') continue;
      const { data: moved } = await supabaseAdmin.from('PlanRequest').update({ status: 'expired', updated_at: now.toISOString() })
        .eq('id', request.id).eq('status', 'paying').lt('hold_expires_at', now.toISOString()).select('id');
      if (!moved || moved.length === 0) continue;
      released += 1;
      if (request.payment_id) {
        // A card approved at this moment can't be let go here: settleHeldCards finishes it, in or let go.
        await stripeService().cancelAuthorization(request.payment_id).catch((err) => logger.warn('plans.paid.release_failed', { requestId: request.id, error: err.message }));
      }
      const plan = await planService.loadPlanRow(request.post_id);
      if (plan) await actions._offerOpenSpots(plan, { io });
    } catch (err) {
      logger.warn('plans.tick.hold_failed', { requestId: request.id, error: err.message });
    }
  }
  await settleHeldCards({ now }).catch((err) => logger.warn('plans.tick.held_cards_failed', { error: err.message }));
  return released;
}

const CARD_HELD_MS = 5 * 60 * 1000;

/**
 * Cards held for a spot with nobody finishing them: the webhook's step failed, or the hold's end came as the card was
 * approved. Each is finished as its confirm would be, so its guest is in or their card is let go; none waits for the hold
 * to lapse at the bank. Answers how many were looked at.
 */
async function settleHeldCards({ now = new Date() } = {}) {
  const { data, error } = await supabaseAdmin.from('Payment').select('id, metadata').eq('payment_type', 'plan_payment').eq('sold_type', 'plan_spot')
    .in('payment_status', ['authorized', 'capture_pending']).lt('updated_at', new Date(now.getTime() - CARD_HELD_MS).toISOString()).order('updated_at').limit(100);
  if (error) throw new Error(`Failed to read held cards: ${error.message}`);
  for (const payment of data || []) {
    if (!payment.metadata?.request_id || !payment.metadata?.plan_id) continue;
    await settlePayment(payment).catch((err) => logger.warn('plans.tick.held_card_failed', { paymentId: payment.id, error: err.message }));
  }
  return (data || []).length;
}

module.exports = {
  FLAG, HOLD_MS, WAITLIST_HOLD_MS, enabledFor, switchByHost, priceText, moneyText, paidAmountText, refundText, refundUntilOf, mayCharge, assertMayCharge,
  checkedPrice, priceForNewPlan, priceChange, priceView, paidView, leaveBackCents, quoteFor, groupQuote, unitPriceNow, shortGroupPrice,
  payForHeldSpot, letGoFirst, everyoneFits,
  groupRefund, groupRefunds, retryOwedRefunds, repriceAfterPartialRefund, repricedShare, basisOf, payingFields, paymentFor, paymentSheet,
  finalize, settleOrFail, confirmMine, onPaymentAuthorized, refund, onLeave, onBusinessEnds, releaseExpiredHolds, uuidFrom, CAPTURED, captureNow,
};
