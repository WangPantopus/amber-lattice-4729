'use strict';

/**
 * Storefront orders (Wave D): a buyer's bag becomes an order the business accepts, prepares and hands over.
 *
 *   pending_payment ─► placed ─► accepted ─► (preparing) ─► ready ─► completed
 *        │                │           └────────────┴──────────┴──► cancelled (the business; a card order is refunded in full)
 *        └─► expired      ├─► declined   (the business)                    └─► no_show (pay at pickup only)
 *        └─► cancelled    ├─► expired    (nobody accepted in time)
 *                         └─► cancelled  (the buyer, before it is accepted)
 *
 * The rules that hold everywhere here:
 *  - The server prices every order from the catalog as it is now (pricing.js); a total the buyer saw that no longer
 *    holds is refused (PRICE_CHANGED), never charged.
 *  - Every move of an order is one database function under the order's row lock (transition_business_order), which
 *    also puts stock back when an order ends unfulfilled. What follows a move (the card, the coupon, the notices) runs
 *    only for the call whose move it was, so two taps, a webhook and the sweeper never do it twice.
 *  - A card order's card is authorized when it is sent and charged only when the business accepts (orderPayments.js).
 *    An order that ends any other way has its hold let go, or its money returned in full.
 *  - An order paid at pickup moves no money through Pantopus and makes no Payment row. It is for signed-in people
 *    Pantopus can vouch for, up to the business's limit, two open at a time, and not after two no-shows in 60 days.
 *  - The business sees a first name and nothing else of the buyer.
 *  - An order may name a later pickup time (Phase C1, pickupSlots.js), where the business takes those. It is then
 *    judged by that time, not by whether the shop is open now; the business gets until its next opening (and never
 *    past the time preparing must start, nor 5 days) to accept; and a card order's money is not paid out until 48
 *    hours after the pickup window, so it can be cancelled and refunded in full until then (orderPayments.js).
 *  - A card order may carry a punch-card reward (a discount) and a gift card (tender): orderTender.js. Whatever it
 *    took is given back, once, when it ends unfulfilled. An order with nothing left for a card to pay makes no
 *    Payment row either: it goes to the business as soon as its reward and its gift card's hold are in place.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const { DateTime } = require('luxon');
const logger = require('../../utils/logger');
const orderPayment = require('../businessMoney/orderPayment');
const shared = require('../businessMoney/shared');
const guestCheckout = require('../guestCheckout');
const accountPhone = require('../accountPhone');
const settingsOf = require('./settings');
const orderableItems = require('./orderableItems');
const soldAt = require('./soldAt');
const { nothingToChoose } = require('./storefront');
const pricing = require('./pricing');
const payments = require('./orderPayments');
const pickupCode = require('./pickupCode');
const carSide = require('./carSide');
const placeWords = require('./placeWords');
const views = require('./orderViews');
const events = require('./orderEvents');
const endNotice = require('./endNotice');
const slots = require('./pickupSlots');
const batches = require('./batch');
const storefront = require('./storefront');
const stockSplit = require('./stockSplit');
const stockCheck = require('./stockCheck');
const { locationZone } = require('../scheduling/businessHours');
const tender = require('./orderTender');
const steps = require('./deliverySteps');
const { payWords } = require('./payWords');
const delivery = require('./orderDelivery');
const shipping = require('./orderShipping');
const orderAddress = require('./orderAddress');
const { patientRpc: orderRpc } = require('./patientRpc');

const UNPAID_CHECKOUT_MS = slots.CHECKOUT_MS;
const STALE_OPEN_MS = 24 * 60 * 60 * 1000;
const NO_SHOW_WINDOW_MS = 60 * 24 * 60 * 60 * 1000;
const MAX_OPEN_PICKUP = 2;
const MAX_NO_SHOWS = 2;
const DECLINE_WORDS = { sold_out: 'Sold out', too_busy: 'Too busy right now', closing_soon: 'Closing soon', other: 'Not available right now' };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const fail = (status, code, error, extra = {}) => Object.assign(new Error(error), { statusCode: status, code, ...extra });
const invalid = (field, error) => fail(400, 'VALIDATION', error, { field });
const notFound = () => fail(404, 'NOT_FOUND', 'Not found');
const unavailable = (error = "We couldn't do that right now. Please try again.") => fail(503, 'UNAVAILABLE', error);
const closedError = (status) => fail(409, 'ORDER_ALREADY_CLOSED', 'This order has already moved on.', { details: { current_status: status } });

// ── Reading ──────────────────────────────────────────────────

async function readOrder(orderId) {
  if (!UUID.test(String(orderId || ''))) return null;
  const { data, error } = await supabaseAdmin.from('BusinessOrder').select('*').eq('id', orderId).maybeSingle();
  if (error) throw unavailable();
  return data || null;
}

/** The business an order is placed with, and what its ordering rests on. Throws 404 for an account that is no business. */
async function context(businessUserId) {
  if (!UUID.test(String(businessUserId || ''))) throw notFound();
  const [{ data: user, error }, read] = await Promise.all([
    supabaseAdmin.from('User').select('id, name, username, account_type').eq('id', businessUserId).maybeSingle(),
    settingsOf.read(businessUserId),
  ]);
  if (error) throw unavailable();
  if (!user || user.account_type !== 'business' || !read.profile) throw notFound();
  return { business: { id: user.id, name: (user.name || user.username || 'A business').trim(), username: user.username || null }, ...read };
}

/**
 * The location an order is picked up at: the one asked for (it must be this business's), else its primary, or the one place customers
 * can come to where the primary is somebody's home (soldAt.pickupAt). What the shop brings (`brought`) starts at its primary either way.
 * { id, timezone, is_primary }, `timezone` being where its clock is: the one it keeps, else its map point's (the rule
 * its hours are read by, scheduling/businessHours.locationZone), so a location that never saved a time zone is not
 * "always open", told the time in another zone, or numbered by another place's day.
 */
async function pickupLocation(ctx, locationId, { brought = false } = {}) {
  const { data, error } = await supabaseAdmin.from('BusinessLocation').select('id, timezone, is_primary, location, address, location_type, show_exact_location')
    .eq('business_user_id', ctx.business.id).eq('is_active', true).limit(50);
  if (error) throw unavailable();
  const all = data || [];
  const found = locationId ? all.find((l) => l.id === locationId)
    : brought ? all.find((l) => l.id === ctx.profile.primary_location_id) || all.find((l) => l.is_primary) || all[0]
      : soldAt.pickupAt(all, ctx.profile.primary_location_id);
  if (locationId && !found) throw invalid('location_id', "That pickup location isn't available.");
  return found ? { id: found.id, timezone: locationZone(found), is_primary: found.is_primary } : null;
}

/** Whether the pickup location's hours say it is open now: true, false, or null when it keeps no hours. */
async function openNow(location) {
  if (!location) return null;
  const { publicHours } = require('../scheduling/businessHours');
  const read = await publicHours([{ id: location.id, timezone: location.timezone }]);
  return read.locations[0]?.is_open_now ?? null;
}

// ── What stands in the way of an order ───────────────────────

/**
 * The refusals of the business's own state, most telling first: [{ status, code, message, details? }]. `scheduled`: the
 * order names a later pickup time, so whether the shop is open right now is not asked (its slot is checked instead).
 */
async function storeRefusals(ctx, location, { scheduled = false } = {}) {
  const out = [];
  if (!ctx.profile.is_published) out.push({ status: 403, code: 'UNPUBLISHED_BUSINESS', message: "This business isn't taking orders on Pantopus yet." });
  else if (!ctx.settings.ordering_enabled) out.push({ status: 409, code: 'STORE_CLOSED', message: "This business isn't taking orders here right now." });
  const paused = settingsOf.pausedUntil(ctx.settings);
  if (paused) {
    out.push({ status: 409, code: 'STORE_PAUSED', message: `Not taking orders right now. Back at ${clock(paused, location?.timezone)}.`, details: { resume_at: paused } });
  }
  if (!scheduled && !out.length && (await openNow(location)) === false) {
    out.push({ status: 409, code: 'STORE_CLOSED', message: 'This business is closed right now.' });
  }
  return out;
}

function clock(at, timeZone) {
  try {
    return new Intl.DateTimeFormat('en-US', { timeZone: timeZone || 'America/Los_Angeles', hour: 'numeric', minute: '2-digit' }).format(new Date(at));
  } catch (_) {
    return new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', hour: 'numeric', minute: '2-digit' }).format(new Date(at));
  }
}

/** Today's date where the pickup location is (YYYY-MM-DD): the day an order's number belongs to. Null when it has no time zone. */
function dayIn(timeZone) {
  if (!timeZone) return null;
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  } catch (_) {
    return null;
  }
}

/** The refusals of who is ordering: the business's own team, or a block either way. */
async function buyerRefusals(ctx, viewer) {
  if (!viewer?.id) return [];
  if (await shared.isBusinessInsider(ctx.business.id, viewer.id)) {
    return [{ status: 400, code: 'OWN_BUSINESS', message: "You can't place an order with your own business." }];
  }
  const { isBlocked } = require('../blockService');
  if (await isBlocked(viewer.id, ctx.business.id)) {
    return [{ status: 403, code: 'BLOCKED', message: "You can't order from this business right now." }];
  }
  return [];
}

/** Whether Pantopus can vouch for this person at a counter (D-INV-4): a verified home, or a phone number they proved. */
async function vouchedFor(userId) {
  // Either read may fail. One yes is enough; a no is only said when both were read.
  const [homes, phone] = await Promise.all([
    views.verifiedHomes([userId], { throwOnError: true }).catch(() => null),
    accountPhone.hasVerifiedPhone(userId).catch((err) => {
      logger.warn('businessOrders.phone_proof_unread', { error: err.message });
      return null;
    }),
  ]);
  if (homes?.has(userId) || phone === true) return true;
  if (homes === null || phone === null) throw unavailable();
  return false;
}

const PICKUP_REFUSALS = {
  guest_sign_in_required: [403, 'PAY_AT_PICKUP_GUEST_REFUSED', 'Sign in to pay at pickup, or pay by card.'],
  disabled_by_store: [400, 'VALIDATION', "This business doesn't take payment at pickup. Pay by card.", { field: 'payment_mode' }],
  prepaid_required: [403, 'PAY_AT_PICKUP_RESTRICTED', 'Online card payment is required for this order.'],
  open_order_limit: [422, 'PAY_AT_PICKUP_LIMIT_REACHED', 'You already have two orders to pay for at pickup. Pay this one by card, or pick those up first.'],
};

/**
 * Why this buyer can't pay this total at pickup, or null (invariant D-INV-4). The first reason that applies, in the
 * order a buyer can act on them.
 */
async function pickupReason(ctx, viewer, totalCents) {
  if (!viewer?.id) return 'guest_sign_in_required';
  if (!ctx.settings.pay_at_pickup_enabled) return 'disabled_by_store';
  if (!(await vouchedFor(viewer.id))) return 'verification_required';
  const [noShows, open] = await Promise.all([
    supabaseAdmin.from('BusinessOrder').select('id', { count: 'exact', head: true }).eq('customer_user_id', viewer.id).eq('status', 'no_show')
      // Closed by the clock because nobody typed a code: that is no word on whether they came.
      .or('pickup_proof.is.null,pickup_proof.neq.unconfirmed')
      .gte('closed_at', new Date(Date.now() - NO_SHOW_WINDOW_MS).toISOString()),
    supabaseAdmin.from('BusinessOrder').select('id', { count: 'exact', head: true }).eq('customer_user_id', viewer.id)
      .eq('payment_mode', 'pay_at_pickup').in('status', views.OPEN),
  ]);
  if (noShows.error || open.error) throw unavailable();
  if ((noShows.count || 0) >= MAX_NO_SHOWS) return 'prepaid_required';
  if (totalCents !== null && totalCents > ctx.settings.pay_at_pickup_cap_cents) return 'over_cap';
  if ((open.count || 0) >= MAX_OPEN_PICKUP) return 'open_order_limit';
  return null;
}

/** How a buyer can become someone Pantopus vouches for, best first: a phone number only where codes can be sent. */
const verifyWith = () => (accountPhone.ready() ? ['phone', 'home'] : ['home']);

function pickupRefusal(ctx, reason) {
  if (reason === 'over_cap') {
    const cap = ctx.settings.pay_at_pickup_cap_cents;
    return { status: 422, code: 'PAY_AT_PICKUP_CAP_EXCEEDED', message: `Pay at pickup is up to ${shared.money(cap)}. Pay by card or trim your bag.`,
      details: { cap_cents: cap, cap_text: shared.money(cap) } };
  }
  if (reason === 'verification_required') {
    const ways = verifyWith();
    return { status: 403, code: 'PAY_AT_PICKUP_VERIFICATION_REQUIRED', details: { verify_with: ways },
      message: `To pay at pickup, verify ${ways.includes('phone') ? 'your phone number or your home' : 'your home in Pantopus'} first.${ctx.settings.prepaid_enabled && ctx.payoutReady ? ' You can also pay by card.' : ''}` };
  }
  const [status, code, message, extra] = PICKUP_REFUSALS[reason];
  return { status, code, message, ...(extra || {}) };
}

const CANNOT_RECEIVE = { status: 409, code: 'BUSINESS_CANNOT_RECEIVE', message: "This business can't take card payments here yet." };

/** Whether this bag is brought or sent to the customer. At the counter and at the car it is picked up. */
const isBrought = (body) => delivery.asked(body) !== 'pickup';
/** Whether it is shipped: that has no time to choose, and leaves within the shop's own days. */
const isShipped = (body) => delivery.asked(body) === shipping.MODE;

const refusalError = (r) => fail(r.status, r.code, r.message, { ...(r.details ? { details: r.details } : {}), ...(r.field ? { field: r.field } : {}) });

const refusalOf = ({ status, code, error, ...more }) => fail(status, code, error, more);

function modeOf(body) {
  if (!['prepaid', 'pay_at_pickup'].includes(body?.payment_mode)) throw invalid('payment_mode', 'Choose how to pay.');
  if (isBrought(body) && body.payment_mode !== 'prepaid') throw invalid('payment_mode', `Pay at pickup isn't offered for ${isShipped(body) ? 'shipping' : 'delivery'}. Pay by card.`);
  if (body.location_id !== undefined && body.location_id !== null && !UUID.test(String(body.location_id))) {
    throw invalid('location_id', "That pickup location isn't available.");
  }
  return body.payment_mode;
}

// ── Preview ──────────────────────────────────────────────────

/**
 * The server's price of a bag and whether it can be ordered now (wire contract 5.1). Nothing is written or held.
 * `viewer`: { id } when signed in, else null.
 */
async function preview(businessUserId, body, viewer, { network = null } = {}) {
  const mode = modeOf(body);
  const ctx = await context(businessUserId);
  const location = await pickupLocation(ctx, body.location_id || null, { brought: isBrought(body) });
  const want = slots.asked(body);
  const bring = bringing(ctx, body, location, viewer);
  const priced = await pricing.price({ businessUserId, settings: ctx.settings, body, viewer, paymentMode: mode, network, locationId: location?.id || null,
    cardOrders: settingsOf.takesCardOrders(ctx), ...(bring ? { bring: bring.pricer } : {}) });
  // What paying at pickup would come to: the bag with no tip (and no coupon, which is the card's).
  const pickupTotal = mode === 'pay_at_pickup' ? priced.totalCents
    : priced.subtotalCents + Math.round((priced.subtotalCents * ctx.settings.tax_rate_bps) / 10000);
  const [store, buyer, reason] = await Promise.all([
    storeRefusals(ctx, location, { scheduled: Boolean(want || bring) }),
    buyerRefusals(ctx, viewer),
    // A card order never rests on this: when it can't be read, the bag is still priced and paying at pickup is not offered.
    pickupReason(ctx, viewer, pickupTotal).catch((err) => {
      if (mode === 'pay_at_pickup') throw err;
      return 'unavailable';
    }),
  ]);
  const warnings = [...store, ...buyer];
  if (carSide.asked(body) && !carSide.whereToPark(ctx.settings)) warnings.push(carSide.NOT_OFFERED);
  if (priced.outOfStock.length) {
    warnings.push({ status: 409, code: 'OUT_OF_STOCK', message: soldOutWords(priced.outOfStock), details: { items: priced.outOfStock } });
  }
  // A later pickup time: whether it can still be had (and is not full). The shop being closed now is no refusal then.
  let slot = null;
  let closedNow = false;
  const timed = bring && !isShipped(body);
  const open = timed ? await delivery.openFor({ ctx, location, asksFirst: priced.stockCheck === stockCheck.ASK }) : null;
  const goes = timed ? delivery.times({ way: bring.way, settings: ctx.settings, location, open, prepMinutes: priced.prepMinutes }) : [];
  if (bring && !timed) {
    if (priced.bring.refusal) warnings.push(priced.bring.refusal);
    else if (!bring.address) warnings.push({ status: 422, code: 'ADDRESS_NEEDED', message: 'Enter where it goes.' });
    closedNow = (await openNow(location)) === false;
  } else if (bring) {
    // No time it could be answered for now: said with when there is one again.
    const again = goes.length || priced.bring.refusal ? null : delivery.nextOrder({ way: bring.way, settings: ctx.settings, location, open, prepMinutes: priced.prepMinutes });
    if (again) priced.bring.refusal = delivery.refusal('later', again);
    if (priced.bring.refusal) warnings.push(priced.bring.refusal);
    else if (!bring.address) warnings.push({ status: 422, code: 'ADDRESS_NEEDED', message: 'Enter where it goes.' });
    const found = await broughtAt(ctx, bring, location, want, priced.prepMinutes, open);
    slot = found.slot || null;
    if (!want) warnings.push({ status: 422, code: 'TIME_NEEDED', message: 'Choose a delivery time.' });
    else if (found.refusal) warnings.push(found.refusal);
    else if (await slots.isFull({ businessUserId, settings: ctx.settings, location, slot })) warnings.push(slots.SLOT_FULL);
    closedNow = (await openNow(location)) === false;
  } else if (want) {
    const found = await slots.check({ businessUserId, settings: ctx.settings, location, want, prepMinutes: priced.prepMinutes, window: priced.window });
    slot = found.slot || null;
    if (found.refusal) warnings.push(found.refusal);
    else if (await slots.isFull({ businessUserId, settings: ctx.settings, location, slot })) warnings.push(slots.SLOT_FULL);
    closedNow = (await openNow(location)) === false;
  } else {
    // A batch is picked up in its own window: "as soon as possible" only while that lasts.
    const refusal = batches.nowRefusal(priced.window, priced.prepMinutes, { later: settingsOf.scheduleView(ctx.settings).scheduled_pickup_enabled });
    if (refusal) warnings.push(refusal);
  }
  const ways = location ? delivery.options({ ctx, priced }) : null;
  const prepaidOpen = ctx.settings.prepaid_enabled && ctx.payoutReady;
  if (mode === 'prepaid' && !prepaidOpen) warnings.push(CANNOT_RECEIVE);
  if (mode === 'pay_at_pickup' && reason) warnings.push(pickupRefusal(ctx, reason));
  const coupon = priced.coupon;
  const returns = await require('./returnRules').bagWords(businessUserId, ctx.profile.commerce_settings, priced.lines.map((line) => line.catalog_item_id), { sent: Boolean(bring) }).catch(() => null);
  const loyaltyKey = require('./loyalty').previewKey(priced.loyalty, { viewer, paymentMode: mode, saleCents: priced.saleCents });
  return {
    valid: warnings.length === 0,
    store_open_now: !closedNow && !warnings.some((w) => ['STORE_CLOSED', 'STORE_PAUSED', 'UNPUBLISHED_BUSINESS'].includes(w.code)),
    scheduled_for_at: slot ? slot.scheduled_for_at : null,
    pickup_window_end_at: slot ? slot.pickup_window_end_at : null,
    scheduled_pickup_text: slot ? slot.text : null,
    // Only for a bag with a batch in it: when all of it can be picked up, and until when it can be ordered.
    ...(priced.window ? { pickup_window: windowView(priced.window) } : {}),
    estimated_prep_minutes: priced.prepMinutes,
    pickup_instructions: placeWords.at(ctx.settings, location?.id).pickup_instructions,
    payment_mode: mode,
    payment_modes_available: {
      prepaid: prepaidOpen,
      pay_at_pickup: ctx.settings.pay_at_pickup_enabled,
      pay_at_pickup_cap_cents: ctx.settings.pay_at_pickup_cap_cents,
      pay_at_pickup_cap_text: shared.money(ctx.settings.pay_at_pickup_cap_cents),
      pay_at_pickup_eligible: reason === null,
      pay_at_pickup_ineligible_reason: reason,
      ...(reason === 'verification_required' ? { pay_at_pickup_verify_with: verifyWith() } : {}),
    },
    items: priced.lines.map((line) => ({
      catalog_item_id: line.catalog_item_id, name: line.name, unit_price_cents: line.unit_price_cents, modifiers_cents: line.modifiers_cents,
      selected_modifiers: line.selected_modifiers, quantity: line.quantity, line_total_cents: line.line_total_cents,
      line_total_text: shared.money(line.line_total_cents), in_stock: line.in_stock,
    })),
    coupon: coupon ? {
      applied: coupon.applied, offer_delivery_id: coupon.deliveryId || null, label: coupon.applied ? coupon.label : null,
      discount_cents: priced.discountCents, discount_text: priced.discountCents > 0 ? `-${shared.money(priced.discountCents)}` : shared.money(0),
      error: coupon.applied ? null : coupon.error, ...(coupon.applied ? {} : { reason: coupon.reason }),
    } : null,
    subtotal_cents: priced.subtotalCents, subtotal_text: shared.money(priced.subtotalCents),
    discount_cents: priced.discountCents, discount_text: priced.discountCents > 0 ? `-${shared.money(priced.discountCents)}` : shared.money(0),
    // Not known until there is an address: then it is left out of the total and said to be, never shown as zero.
    ...(bring && !priced.bring.taxKnown ? { tax_cents: null, tax_text: null } : { tax_cents: priced.taxCents, tax_text: shared.money(priced.taxCents) }),
    ...(bring ? { fulfillment: bring.by.view(priced.bring, bring.way, goes) } : {}),
    ...(ways ? { fulfillment_options: ways } : {}),
    tip_cents: priced.tipCents, tip_text: shared.money(priced.tipCents),
    platform_buyer_fee_cents: 0,
    total_cents: priced.totalCents, total_text: shared.money(priced.totalCents),
    // The business's punch card, when it has one that is on; a gift card, only where gift cards are on for this
    // buyer (the key is absent otherwise); and what is left for a card to pay.
    ...(loyaltyKey ? { loyalty: loyaltyKey } : {}),
    ...(priced.giftCard !== undefined ? { gift_card: tender.tenderPreview(priced.giftCard) } : {}),
    ...(await suggestedKeys(ctx, body, { viewer, mode, priced, pickupTotal })),
    amount_due_cents: priced.dueCents, amount_due_text: shared.money(priced.dueCents),
    payment_required: mode === 'prepaid' && priced.dueCents > 0,
    fee_note: 'No fee is added.',
    // Whether it can be sent back, said above the total (returnRules.js).
    ...(returns ? { returns } : {}),
    before_you_pay: payWords({ name: ctx.business.name, mode, settings: ctx.settings, dueCents: priced.dueCents,
      giftCard: priced.giftCard ? tender.tenderPreview(priced.giftCard) : null, wantsSlot: Boolean(want || timed), slot, ships: isShipped(body), taxKnown: !bring || priced.bring.taxKnown, asksFirst: priced.stockCheck === stockCheck.ASK }),
    warnings: warnings.map((w) => ({ code: w.code, message: w.message, ...(w.details ? { details: w.details } : {}) })),
  };
}

/** The parts of a request for a bag that is brought or sent: { by (orderDelivery or orderShipping), way, address, pricer }, or null for pickup. Refused where the shop brings nothing now. */
function bringing(ctx, body, location, viewer, { addressNeeded = false } = {}) {
  if (!isBrought(body)) return null;
  const by = isShipped(body) ? shipping : delivery;
  if (!location || !by.isOpen(ctx)) throw refusalError(by.refusal('closed'));
  if (by === shipping && body.scheduled_for_at) throw invalid('scheduled_for_at', 'An order that is shipped has no time to choose.');
  const address = addressNeeded || body.address ? orderAddress.checked(body.address) : null;
  const way = by.wayOf(ctx);
  return { by, way, address, pricer: by.pricer({ ctx, way, location, address, day: dayIn(location.timezone), userId: viewer?.id || null }) };
}

/** Keeps the address of an order that has none yet. A copy of the request that names another one is another order. */
async function keepAddress(order, body) {
  if (await orderAddress.keepFirst(order, body.address)) return;
  throw fail(409, 'ORDER_REQUEST_REUSED', 'This order was already started with a different address. Start again.', { details: { order_id: order.id } });
}

/** The delivery time asked for, with until when the shop answers: { slot } or { refusal }. */
async function broughtAt(ctx, bring, location, want, prepMinutes, open) {
  const found = delivery.check({ want, way: bring.way, settings: ctx.settings, location, open, prepMinutes });
  if (!found.slot) return found;
  const order = { business_user_id: ctx.business.id, location_id: location.id, fulfillment_mode: delivery.MODE, scheduled_for_at: found.slot.scheduled_for_at, prep_minutes: prepMinutes };
  const now = Date.now();
  const [by, later] = await Promise.all([now, now + 5 * 60 * 1000].map((ms) => slots.acceptDeadline(order, ctx.settings, ms)));
  // Within 24 hours of sending the order, however long its card takes; or by a time that stands still, before it leaves.
  return { slot: { ...found.slot, accept_deadline_at: by, accept_within_minutes: by === later ? null : Math.round((Date.parse(by) - now) / 60000) } };
}

/** "Some of your bag just sold out.", or, where all of that is a batch that is over, what became of it. */
const soldOutWords = (items) => (items.every((item) => item.closed) ? items.map((item) => item.closed).join(' ') : 'Some of your bag just sold out.');

const windowView = (window) => ({ from: window.clash ? null : window.from, until: window.clash ? null : window.until, order_until: window.order_until, timezone: window.tz,
  text: window.clash ? null : batches.windowText(window), items: window.items.map(({ id, name, text }) => ({ catalog_item_id: id, name, pickup_text: text })) });

/**
 * For a bag that came from Pantopus's own suggestion (`way_in: "assistant"`, 14-ordering-contract.md, section 5): until when it
 * can be canceled, and whether its price changed since it was shown (`seen_total_cents`: the things and their tax, without tip,
 * coupon or reward). A bag an outside assistant put together (`mcp_agent`) only hears that the price changed. None of it for anyone else.
 */
async function suggestedKeys(ctx, body, { viewer, mode, priced, pickupTotal }) {
  const outside = body.way_in === 'mcp_agent';
  if (!outside && (body.way_in !== 'assistant' || !(await require('../ideas/orders').ordersOn(viewer)))) return {};
  const seen = Number.isSafeInteger(body.seen_total_cents) && body.seen_total_cents > 0 ? body.seen_total_cents : null;
  // The price is the whole bag's, so a thing is named only where the bag is one of it.
  const what = priced.lines.length === 1 && priced.lines[0].quantity === 1 ? priced.lines[0].name : 'order';
  const changed = seen !== null && seen !== pickupTotal
    ? { title: `Your ${what} is ${shared.money(pickupTotal)} now`, line: `It was ${shared.money(seen)} when ${outside ? 'your assistant' : 'we'} found it.` } : null;
  if (outside) return changed ? { changed } : {};
  return {
    changed,
    cancel_line: mode === 'prepaid' && ctx.settings.auto_accept_prepaid && priced.stockCheck !== stockCheck.ASK
      ? `${ctx.business.name} accepts card orders right away, so you can't cancel after you pay.` : 'You can cancel until they accept.',
  };
}

// ── Moving an order ──────────────────────────────────────────

/** One move of an order under its row lock. Answers the function's own answer; throws only when it can't be asked. */
async function transition(orderId, from, to, patch = {}, again = false) {
  const { data, error } = await orderRpc('transition_business_order', {
    p_order_id: orderId, p_from_statuses: from, p_to_status: to, p_patch: patch,
  });
  // Its customer's card is being charged, or let go (orderPayment.js): that is brought to its end, and the move asked once more.
  if (orderPayment.UNDER_WAY.includes(data?.error) && data.order?.payment_mode === 'pay_at_pickup' && !again) {
    await orderPayment.finish(orderId);
    return transition(orderId, from, to, patch, true);
  }
  if (data?.closed_invoices?.length) void orderPayment.letGo(data.closed_invoices);
  if (error || !data) {
    logger.error('businessOrders.transition_failed', { orderId, to, error: error?.message });
    throw unavailable();
  }
  if (data.ok && data.changed && ['completed', 'cancelled'].includes(to)) countVisitAgain(data.order);
  return data;
}

/**
 * Recount visits after a handover or cancellation. A card can be captured before pickup, so its payment
 * alone cannot refresh the visit. A timer closing an order is no handover.
 * Keep the existing non-card recount and leave other card purchases to their payment flow.
 */
function countVisitAgain(order) {
  if (!order?.customer_user_id) return;
  if (order.payment_id) {
    if (!['pickup', 'curbside'].includes(order.fulfillment_mode)) return;
    if (order.status !== 'cancelled' && !tender.wasPickedUp(order)) return;
  }
  void require('../businessCustomers').recountBusinessCustomer(order.business_user_id, order.customer_user_id);
}

/** The counter's money is on the order: it is given back, and taken off, before the order ends without being picked up. */
const counterPaid = (order) => fail(409, 'COUNTER_PAID', `You recorded ${shared.money(order.total_cents)} paid at the counter. Give it back and remove that payment first.`);

/**
 * Ends an order unfulfilled (`to`: declined, expired or cancelled). The call whose move it was lets the card hold go
 * (or returns the money), and tells people. Throws ORDER_ALREADY_CLOSED when the order was somewhere else.
 */
async function close(order, to, { from, patch = {}, by }) {
  const moved = await transition(order.id, from, to, patch);
  if (!moved.ok) throw moved.error === 'ORDER_NOT_FOUND' ? notFound() : moved.error === 'COUNTER_PAID' ? counterPaid(moved.order) : await orderPayment.endingRefusal(moved) || closedError(moved.current_status);
  if (moved.changed) {
    const settled = await payments.settleEnded(moved.order);
    await events.calledOffOnTheWay(moved.order);
    await events.closed(moved.order, { by, settled }).catch((err) => logger.warn('businessOrders.close_events_skipped', { orderId: order.id, error: err.message }));
  }
  return moved.order;
}

/** A checkout that can't go on with its coupon ends unsent. */
const endForCoupon = (order, why) => endUnsent(order, why, 'coupon');

/** A checkout that can't go on ends unsent: the shop never hears of it. Answers the order as it stands. */
async function endUnsent(order, why, over) {
  logger.info(`businessOrders.checkout_ended_for_${over}`, { orderId: order.id });
  try {
    return await close(order, 'cancelled', { from: ['pending_payment'], by: 'checkout', patch: { decline_reason: why } });
  } catch (err) {
    if (err.code !== 'ORDER_ALREADY_CLOSED') throw err;
    return (await readOrder(order.id)) || order;
  }
}

// ── Create ───────────────────────────────────────────────────

function viewerFrom(user, guest, receipt) {
  if (user?.id) return { id: user.id };
  return guestCheckout.guestPayer(guest, receipt);
}

/** Whether a request names the very coupon an order was placed with, or none where it has none: two can take the same off. */
async function sameCoupon(order, body, { businessUserId, buyerId }) {
  const { offer_redemption_id: id = null, offer_delivery_id: deliveryId = null, coupon_code: code = null } = body;
  if (!order.coupon_redemption_id) return !id && !deliveryId && !code;
  if (id) return id === order.coupon_redemption_id;
  if (deliveryId) return (await require('../coupons/offerRedemptions').readRedemption(order.coupon_redemption_id))?.delivery_id === deliveryId;
  if (!code) return false;
  try {
    return await require('../coupons/savedCoupons').couponFrom({ offer_code: code }, { businessUserId, buyerId }) === order.coupon_redemption_id;
  } catch (err) {
    if (err.statusCode && err.statusCode < 500) return false;
    throw err;
  }
}

/**
 * The order this buyer's same request already made at this business, or null. A request id used before by someone
 * else, or by this buyer for another bag, is refused (ORDER_REQUEST_REUSED), as the database would. Its own buyer is told which
 * one and how far it is, and a guest what opens it: whoever has the request id is the browser that made it.
 */
async function earlierRequest(ctx, body, viewer, mode, want = null, token = null) {
  const businessUserId = ctx.business.id;
  const { data: order, error } = await supabaseAdmin.from('BusinessOrder').select('*')
    .eq('business_user_id', businessUserId).eq('client_request_id', String(body.client_request_id).toLowerCase()).maybeSingle();
  if (error) throw unavailable();
  if (!order) return null;
  const reused = (orderId, more = {}) => fail(409, 'ORDER_REQUEST_REUSED', 'This order was already started with a different bag. Start again.', { details: { order_id: orderId, ...more } });
  const theirs = viewer.id ? order.customer_user_id === viewer.id : !order.customer_user_id && order.guest_token_hash === viewer.guest.hash;
  if (!theirs) throw reused(null);
  const another = () => reused(order.id, {
    current_status: order.status,
    payment_mode: order.payment_mode,
    ...(token ? { guest_receipt_token: token } : {}),
  });
  // Typed again for another address, it would send that order's receipt to the first one.
  if (viewer.guest && String(order.guest_email || '').toLowerCase() !== String(viewer.guest.email || '').toLowerCase()) throw another();
  const bag = pricing.bagFrom(body.items);
  const lines = (await views.itemsOf([order.id])).get(order.id) || [];
  const key = (id, quantity, options, note) => JSON.stringify([String(id).toLowerCase(), quantity, [...options].map((o) => String(o).split(':').pop()).sort(), note || null]);
  const sent = bag.map((l) => key(l.catalog_item_id, l.quantity, l.modifier_option_ids, l.item_note)).sort();
  const kept = lines.map((l) => key(l.catalog_item_id, l.quantity, (l.selected_modifiers || []).map((m) => m.option_id), l.item_note)).sort();
  const sameTotal = body.expected_total_cents === undefined || body.expected_total_cents === null || Number(body.expected_total_cents) === order.total_cents;
  const sameTip = mode !== 'prepaid' || Number(body.tip_cents || 0) === (order.tip_cents || 0);
  // Where it is picked up, as the request names it or as it is without a word, and the note the business reads.
  const place = body.location_id ? String(body.location_id).toLowerCase() : (await pickupLocation(ctx, null, { brought: isBrought(body) }))?.id || null;
  const sameWords = String(order.customer_note || '').trim() === String(body.customer_note || '').trim();
  // The pickup window whole, as place_scheduled_business_order compares it: its end too, where the request sent one.
  const sameTime = (order.scheduled_for_at ? Date.parse(order.scheduled_for_at) : null) === (want ? want.startMs : null)
    && (!want || want.endMs === null || (order.pickup_window_end_at ? Date.parse(order.pickup_window_end_at) : null) === want.endMs);
  // Brought or picked up, at the counter or at the car, and to the same door. A cleared or unopened address never passes for another one's.
  const brought = isBrought(body);
  if ((steps.WAYS.includes(order.fulfillment_mode) ? order.fulfillment_mode : 'pickup') !== delivery.asked(body) || carSide.isCarSide(order) !== carSide.asked(body) || (brought && !orderAddress.same(order, body.address))) throw another();
  if (order.payment_mode !== mode || !sameTotal || !sameTip || !sameTime || !sameWords || place !== (order.location_id || null) || JSON.stringify(sent) !== JSON.stringify(kept)) throw another();
  // The same coupon, reward and gift card, too: any of them would make it another order.
  if (!(await sameCoupon(order, body, { businessUserId, buyerId: viewer.id }))) throw another();
  if (!tender.sameAsk(order, body) || !(await tender.sameCard(order, body))) throw another();
  return order;
}

/**
 * Places an order (wire contract 5.2). `user`: the signed-in buyer or null (then `body` carries the guest).
 * Answers { status: 201|200, body: { order, payment, guest_receipt_token } }.
 */
async function create(businessUserId, body, user, { network = null, attempt = 0 } = {}) {
  const mode = modeOf(body);
  if (!UUID.test(String(body.client_request_id || ''))) throw invalid('client_request_id', 'This order could not be started. Reload and try again.');
  const note = body.customer_note === undefined || body.customer_note === null ? null : String(body.customer_note).trim();
  if (note && note.length > 300) throw invalid('customer_note', 'A note can be up to 300 characters.');
  const want = slots.asked(body);
  const ctx = await context(businessUserId);

  let guest = null;
  let receipt = null;
  if (!user?.id) {
    if (mode === 'pay_at_pickup') throw refusalError(pickupRefusal(ctx, 'guest_sign_in_required'));
    try {
      guest = guestCheckout.guestFrom(body, { nameRequired: true });
    } catch (err) {
      throw err.code === 'VALIDATION' ? invalid(err.field, err.message) : err;
    }
    receipt = await guestCheckout.receiptTokenFor('order', businessUserId, guest.requestId);
  } else if (body.guest_email) {
    throw invalid('guest_email', "You're signed in, so this order goes on your account.");
  }
  const viewer = viewerFrom(user, guest, receipt);
  const token = receipt ? receipt.token : null;
  const giftCardsOn = await require('./giftCards').enabledFor(viewer.id ? viewer : null);
  const answer = async (order, status, sheet = null) => {
    const fresh = (await readOrder(order.id)) || order;
    // A guest's checkout shows the bag they just typed. Once it was sent, or ended, a repeat of the request shows what their link
    // alone does: whoever has this request may not read the email it was ordered with.
    const [view] = token && fresh.status !== 'pending_payment' ? [await outlineForGuest(fresh)]
      : await views.buyerViews([fresh], { giftCards: giftCardsOn, viewerId: viewer.id });
    return { status, body: { order: token && fresh.status === 'pending_payment' ? views.withoutPickup(view) : view, payment: sheet ? await payments.sheet(sheet.payment, sheet.clientSecret) : null, guest_receipt_token: token } };
  };

  // The same request again (a lost answer, a second tap) answers the order it already made, before anything is
  // checked anew: its own stock, coupon and open-order count would otherwise be read as someone else's.
  const earlier = await earlierRequest(ctx, body, viewer, mode, want, token);
  if (earlier) {
    // The first try stopped before its address was kept: it is kept now, before any card is asked.
    if (isBrought(body) && earlier.status === 'pending_payment' && !earlier.address_sealed) await keepAddress(earlier, body);
    if (mode === 'prepaid' && earlier.status === 'pending_payment' && earlier.payment_id) return pickUp(earlier, answer);
    if (!(mode === 'prepaid' && earlier.status === 'pending_payment')) return answer(earlier, 200);
    // Its payment was never started (the first try stopped in between): it is started now, for the order as it was
    // priced and with the stock it already holds.
    let coupon = null;
    if (earlier.coupon_redemption_id) {
      const redemption = await require('../coupons/offerRedemptions').readRedemption(earlier.coupon_redemption_id);
      if (!redemption) throw unavailable();
      coupon = { applied: true, redemption, discountCents: earlier.discount_cents, campaignId: redemption.campaign_id };
    }
    // Its reward and its gift card are put in place as well: what it already has is asked for again and changes
    // nothing; a gift card it never got is read anew, against the total it was placed with.
    // (A reward is asked for here only for an order priced with one: tender.sameAsk.)
    const stub = { loyalty: { applied: body.apply_loyalty_reward === true }, giftCard: null };
    if (!earlier.gift_card_id && tender.sentGiftCard(body)) {
      stub.giftCard = await tender.tenderFor({ businessUserId, body, viewer, paymentMode: mode, totalCents: earlier.total_cents,
        cardTaxCents: tender.cardTaxOf(earlier.tax_terms, earlier.tax_cents), network,
        keepCard: Boolean(coupon) });
      try {
        if (!stub.giftCard) throw giftCardsOff(body);
        tender.assertUsable(stub);
        tender.assertDueSeen(body, { giftCard: stub.giftCard, totalCents: earlier.total_cents });
      } catch (err) {
        // Unless another try of this same request is setting the order up at this moment, and it is that one's own hold
        // that took the balance: the order is read again, and carries the gift card by then (its columns are written
        // before the hold). This try then goes on as any repeat of it does.
        // An order that has ended meanwhile (that other try failed for real, and closed it) is not such a one: this try
        // is refused as that one was, never answered 200 with a cancelled order.
        const now = await readOrder(earlier.id);
        if (attempt < 2 && now && !views.RELEASED.includes(now.status) && (now.gift_card_id || now.status !== 'pending_payment')) {
          return create(businessUserId, body, user, { network, attempt: attempt + 1 });
        }
        if (!now || !views.RELEASED.includes(now.status)) {
          await close(earlier, 'cancelled', { from: ['pending_payment'], by: 'checkout' }).catch(() => null);
        }
        throw err;
      }
    }
    const again = await withTender(earlier, stub, viewer);
    if (again.payment_id) return pickUp(again, answer);
    if (tender.nothingDue(again)) return answer(await sendUnpaid(again, 'replay'), 200);
    return startCard(again, { ctx, viewer, priced: { wayIn: again.way_in || 'business_page', coupon }, basis: again.fee_basis || 'own', answer, status: 200 });
  }

  // Gift cards are off for this buyer: one sent all the same is refused, never left out of a total in silence.
  if (!giftCardsOn && tender.sentGiftCard(body)) throw giftCardsOff(body);

  const location = await pickupLocation(ctx, body.location_id || null, { brought: isBrought(body) });
  const refusals = [...await storeRefusals(ctx, location, { scheduled: Boolean(want || isShipped(body)) }), ...await buyerRefusals(ctx, viewer)];
  if (refusals.length) throw refusalError(refusals[0]);
  const bring = bringing(ctx, body, location, viewer, { addressNeeded: true });
  if (carSide.asked(body) && !carSide.whereToPark(ctx.settings)) throw refusalError(carSide.NOT_OFFERED);

  const priced = await pricing.price({ businessUserId, settings: ctx.settings, body, viewer, paymentMode: mode, network, locationId: location?.id || null,
    cardOrders: settingsOf.takesCardOrders(ctx), ...(bring ? { bring: bring.pricer } : {}) });
  if (priced.outOfStock.length) throw fail(409, 'OUT_OF_STOCK', soldOutWords(priced.outOfStock), { details: { items: priced.outOfStock } });
  if (priced.coupon && !priced.coupon.applied) {
    throw fail(409, 'COUPON_INVALID', priced.coupon.error, { details: { reason: priced.coupon.reason } });
  }
  // A later pickup time must be one of the business's slots as they stand now (SLOT_UNAVAILABLE). Whether it is full
  // is the database's to say, as the order is placed (SLOT_FULL below).
  let slot = null;
  if (priced.bring?.refusal) throw refusalError(priced.bring.refusal);
  if (bring && !isShipped(body)) {
    const found = await broughtAt(ctx, bring, location, want, priced.prepMinutes,
      await delivery.openFor({ ctx, location, asksFirst: priced.stockCheck === stockCheck.ASK }));
    if (found.refusal) throw refusalError(found.refusal);
    slot = found.slot;
  } else if (want) {
    const found = await slots.check({ businessUserId, settings: ctx.settings, location, want, prepMinutes: priced.prepMinutes, window: priced.window });
    if (found.refusal) throw refusalError(found.refusal);
    slot = found.slot;
  } else if (!bring) {
    const refusal = batches.nowRefusal(priced.window, priced.prepMinutes, { later: settingsOf.scheduleView(ctx.settings).scheduled_pickup_enabled });
    if (refusal) throw refusalError(refusal);
  }
  try {
    // A reward or a gift card the buyer asked for that can't be used: nothing is placed.
    tender.assertUsable(priced);
    // Nor is a card charged more than the buyer was shown, when the gift card's balance went down meanwhile.
    tender.assertDueSeen(body, { giftCard: priced.giftCard, totalCents: priced.totalCents });
  } catch (err) {
    // Unless it went to this very request: another copy of it was placed since it was looked for above.
    const made = attempt < 2 ? await earlierRequest(ctx, body, viewer, mode, want, token) : null;
    if (made && !views.RELEASED.includes(made.status)) return create(businessUserId, body, user, { network, attempt: attempt + 1 });
    throw err;
  }
  if (mode === 'prepaid' && !(ctx.settings.prepaid_enabled && ctx.payoutReady)) throw refusalError(CANNOT_RECEIVE);
  if (mode === 'pay_at_pickup') {
    const reason = await pickupReason(ctx, viewer, priced.totalCents);
    if (reason) throw refusalError(pickupRefusal(ctx, reason));
  }
  if (body.expected_total_cents !== undefined && body.expected_total_cents !== null && Number(body.expected_total_cents) !== priced.totalCents) {
    throw fail(409, 'PRICE_CHANGED', 'The total changed. Check your bag and order again.',
      { details: { total_cents: priced.totalCents, total_text: shared.money(priced.totalCents) } });
  }
  // A fee basis is for a card charge: an order with nothing due has none.
  const basis = mode === 'prepaid' && priced.dueCents > 0 ? await pricing.feeBasis({ businessUserId, viewer, priced }) : null;

  // An order for a later pickup time goes through the function that also holds its slot's limit; it places the
  // order with place_business_order itself, in the same transaction. An order for now is placed as it always was.
  const { data: placed, error } = await orderRpc(slot ? 'place_scheduled_business_order' : 'place_business_order', {
    p_order: {
      business_user_id: businessUserId,
      client_request_id: String(body.client_request_id).toLowerCase(),
      payment_mode: mode,
      ...(bring ? bring.by.orderKeys(priced.bring) : { fulfillment_mode: carSide.asked(body) ? carSide.MODE : 'pickup' }),
      ...(viewer.id ? { customer_user_id: viewer.id } : { guest_email: guest.email, guest_name: guest.name, guest_token_hash: receipt.hash }),
      ...(location ? { location_id: location.id } : {}),
      // Order numbers start again with the business's own day, not the UTC day (which turns over mid-afternoon here).
      ...(dayIn(location?.timezone) ? { order_day: dayIn(location.timezone) } : {}),
      subtotal_cents: priced.subtotalCents, discount_cents: priced.discountCents, tax_cents: priced.taxCents, tip_cents: priced.tipCents,
      total_cents: priced.totalCents,
      ...(basis ? { fee_basis: basis } : {}),
      way_in: priced.wayIn,
      ...(priced.coupon?.applied ? { coupon_redemption_id: priced.coupon.redemption.id } : {}),
      prep_minutes: priced.prepMinutes,
      ...(note ? { customer_note: note } : {}),
      // Handed over with the customer's four digits (pickupCode.js): the server's decision, never the app's, and fixed from here on.
      ...(!bring && pickupCode.forNewOrders() ? { pickup_code_required: true } : {}),
      accept_timeout_minutes: ctx.settings.accept_timeout_minutes,
      // A card order's deadline is set when its card is authorized (markAuthorized); one paid at pickup is sent now.
      ...(slot ? { scheduled_for_at: slot.scheduled_for_at, pickup_window_end_at: slot.pickup_window_end_at,
        ...(mode === 'pay_at_pickup' ? { accept_deadline_at: slot.accept_deadline_at } : {}) } : {}),
    },
    p_items: priced.lines.map((line) => ({
      catalog_item_id: line.catalog_item_id, quantity: line.quantity, unit_price_cents: line.unit_price_cents, modifiers_cents: line.modifiers_cents,
      selected_modifiers: line.selected_modifiers, ...(line.item_note ? { item_note: line.item_note } : {}),
      ...(isShipped(body) && shipping.lineCharge(line) ? { fulfillment_charge_cents: shipping.lineCharge(line) } : {}),
    })),
  });
  if (error || !placed) {
    logger.error('businessOrders.place_failed', { businessUserId, error: error?.message });
    throw unavailable("We couldn't place this order. Please try again.");
  }
  if (!placed.ok) {
    if (placed.error === 'OUT_OF_STOCK') {
      // Somebody else had the last one of this size a moment ago: said as it is once it is known, so that an app offers to choose again.
      pricing.refuseGoneSize(placed.items || [], body.items, priced.lines);
      throw fail(409, 'OUT_OF_STOCK', 'Some of your bag just sold out.',
        { details: { items: (placed.items || []).map((i) => ({ catalog_item_id: i.catalog_item_id, name: i.name, available: i.available,
          ...(i.option_id ? { option_id: i.option_id, option_name: i.option_name, options: i.options.map(({ requested: _r, ...one }) => one) } : {}) })) } });
    }
    if (placed.error === 'PRICE_CHANGED') throw fail(409, 'PRICE_CHANGED', 'A price just changed. Check your bag and order again.', { details: {} });
    if (placed.error === 'SLOT_FULL') throw refusalError(slots.SLOT_FULL);
    if (placed.error === 'ORDER_REQUEST_REUSED') {
      throw fail(409, 'ORDER_REQUEST_REUSED', 'This order was already started with a different bag. Start again.', { details: { order_id: placed.order_id || null } });
    }
    throw unavailable("We couldn't place this order. Please try again.");
  }
  let order = placed.order;
  // The database answered an order this request id made before (two sends that crossed). It compares less than is compared above, so
  // that is done for this one too, before anything is set aside or asked of a card.
  if (placed.replayed) order = await earlierRequest(ctx, body, viewer, mode, want, token) || order;
  // What shows that Pantopus brought them, noted beside the order and used for nothing yet. Nobody waits for it.
  if (!placed.replayed) {
    void require('./saleOrigin').observe({ kind: 'order', saleId: order.id, at: order.created_at, businessId: businessUserId, userId: viewer.id || null,
      locationId: order.location_id, wayIn: priced.wayIn, discovered: pricing.DISCOVERED.has(priced.wayIn), mark: body.origin_mark, coupon: priced.coupon });
  }
  if (slot && !order.scheduled_for_at) {
    // The pickup time was not kept: never an order for now by mistake.
    await transition(order.id, ['pending_payment', 'placed'], 'cancelled', {}).catch(() => null);
    throw unavailable("We couldn't place this order. Please try again.");
  }

  if (bring && order.status === 'pending_payment' && !order.address_sealed) {
    // Kept before a card is asked for anything. Without it there is no order: nothing was charged, and its stock goes back.
    try {
      await keepAddress(order, body);
    } catch (err) {
      // Another copy of this request made the order and may be asking a card for it: that one goes on.
      if (!placed.replayed) await endUnstarted(order, err);
      throw err;
    }
  }

  if (mode === 'pay_at_pickup') {
    if (placed.replayed) return answer(order, 200);
    // Two orders sent at the same moment could both have passed the two-open limit: the later one is taken back.
    const { data: open } = await supabaseAdmin.from('BusinessOrder').select('id, created_at').eq('customer_user_id', viewer.id)
      .eq('payment_mode', 'pay_at_pickup').in('status', views.OPEN).order('created_at').order('id').limit(10);
    if ((open || []).length > MAX_OPEN_PICKUP && (open || []).slice(MAX_OPEN_PICKUP).some((o) => o.id === order.id)) {
      await close(order, 'cancelled', { from: ['placed'], by: 'checkout' }).catch(() => null);
      throw refusalError(pickupRefusal(ctx, 'open_order_limit'));
    }
    await events.placed(order).catch((err) => logger.warn('businessOrders.placed_events_skipped', { orderId: order.id, error: err.message }));
    return answer(order, 201);
  }

  // A card order. A replay of one already on its way answers it as it stands; one still waiting for its card gets
  // the same payment sheet again.
  if (placed.replayed && order.status !== 'pending_payment') return answer(order, 200);
  if (placed.replayed && order.payment_id) return pickUp(order, answer);
  // Its reward is taken and its gift card's money set aside before any card is asked for anything.
  order = await withTender(order, priced, viewer);
  // Another try of this same request has started its card meanwhile: the same sheet, never a second payment.
  if (order.payment_id) return pickUp(order, answer);
  // As its things were counted before this order took them; a replay priced them after that, and can't say (stockCheck.js).
  const counted = placed.replayed ? null : priced.stockCheck;
  // Nothing left for a card to pay: no PaymentIntent, and the order goes to the business now.
  if (tender.nothingDue(order)) return answer(await sendUnpaid(order, 'create', counted), placed.replayed ? 200 : 201);
  return startCard(order, { ctx, viewer, priced, basis, answer, counted, status: placed.replayed ? 200 : 201 });
}

const giftCardsOff = (body) => invalid(body.gift_card_id ? 'gift_card_id' : 'gift_card_code', "That can't be used on this order.");

/** An order whose card payment was already started: its payment sheet again, or the order as Stripe says it now stands. */
async function pickUp(order, answer) {
  const again = await payments.resume(order);
  if (again) {
    // The payment sheet opens again only with the coupon still kept for it: its total counts on it.
    await keepCoupon(order, again.payment);
    return answer(order, 200, again);
  }
  return answer(await markAuthorized(order, { source: 'replay' }), 200);
}

/**
 * Sends the business a card order that has nothing left for a card to pay (markAuthorized does it, as for an order
 * whose card was authorized). One that could not be sent just now is said so: the same request again sends it.
 */
async function sendUnpaid(order, source, counted = null) {
  const sent = await markAuthorized(order, { source, counted });
  if (sent.status === 'pending_payment') throw unavailable("We couldn't place this order. Please try again.");
  return sent;
}

/**
 * Puts a just-placed card order's reward and gift card in place (orderTender.attach). When either is no longer there
 * the order ends at once (what was taken goes back, and its stock), and the buyer is told why. An order another try of
 * the same request is already finishing is left to it, and answered where it has its card.
 */
async function withTender(order, priced, viewer) {
  try {
    return await tender.attach(order, priced, { viewer });
  } catch (err) {
    const other = err.keepOrder ? null : await endUnstarted(order, err);
    if (other) return other;
    throw err;
  }
}

/**
 * Two presses at once are two tries of one order, and the other one may have its card, and its form on a screen, by now. Ends a checkout that went
 * wrong before this try had a card, unless the other has one. Answers the order where it goes on with that card, else null. One that can't be read is left alone:
 * the sweeper ends what nobody pays for. What couldn't be checked ends nothing either: the same request again goes on.
 */
async function endUnstarted(order, err) {
  if (err?.statusCode === 503) return null;
  const now = await readOrder(order.id).catch(() => undefined);
  if (now?.payment_id) return now.status === 'cancelled' ? null : now;
  if (now) await close(now, 'cancelled', { from: ['pending_payment'], by: 'checkout' }).catch(() => null);
  return null;
}

/**
 * Notes an order's card, which it has one of: only where none is noted yet, in one step, so that two tries with a payment each never both show a form. Answers
 * the order. Throws when it has another card or is no longer waiting for one.
 */
async function linkCard(order, payment) {
  const { data, error } = await supabaseAdmin.from('BusinessOrder').update({ payment_id: payment.id, updated_at: new Date().toISOString() })
    .eq('id', order.id).eq('status', 'pending_payment').or(`payment_id.is.null,payment_id.eq.${payment.id}`).select('*').maybeSingle();
  if (error) throw unavailable();
  if (!data) throw closedError((await readOrder(order.id))?.status);
  return data;
}

/**
 * The order as it stands once this try's card didn't start. Where another try may be at it, that one gets a few seconds to note its card: Stripe says so, this
 * one is a repeat, or what stopped it says nothing about the other (too many payments from this guest, Stripe out of reach). Throws when the order
 * can't be read: then nothing is ended.
 */
async function afterFailedStart(orderId, err, isRepeat) {
  const waits = isRepeat || err?.statusCode === 429 || shared.isStripeFault(err);
  for (let more = waits ? 12 : 0; ; more -= 1) {
    const order = await readOrder(orderId);
    if (!order || order.payment_id || order.status !== 'pending_payment' || more <= 0) return order;
    await new Promise((resolve) => { setTimeout(resolve, 350); });
  }
}

/** Starts a card order's payment and holds its coupon; an order no card will ever be asked for ends, and its stock goes back. */
async function startCard(placedOrder, { ctx, viewer, priced, basis, answer, counted, status }) {
  let order = placedOrder;
  let started;
  try {
    started = await payments.start({ order, businessName: ctx.business.name, viewer, priced, basis, stockCheck: counted });
    order = await linkCard(order, started.payment);
  } catch (err) {
    const now = await afterFailedStart(order.id, err, status === 200);
    // A payment of this try that isn't the order's: nobody has seen its form, and nobody will.
    const letGo = async (stands) => {
      if (started?.payment && stands && started.payment.id !== stands.payment_id) await require('../../stripe/stripeService').cancelAuthorization(started.payment.id).catch(() => null);
    };
    // Another try of this same request has its card, and somebody may hold its form: never ended from here.
    if (now?.payment_id && now.status !== 'cancelled') {
      await letGo(now);
      return now.status === 'pending_payment' ? pickUp(now, answer) : answer(now, 200);
    }
    if (now?.status === 'pending_payment' && err?.code === 'idempotency_key_in_use') throw unavailable("We couldn't start the payment. Please try again.");
    // No card will ever be asked for this order: it ends now, and its stock, its reward and its gift card's money go back. One that notes its card after this is
    // refused, and shows no form; one that noted it just before has it let go here.
    const ended = await transition(order.id, ['pending_payment'], 'cancelled', {}).catch(() => null);
    // Not known to have ended: nothing is let go, and the same press again, or the sweeper, goes on from how it stands.
    if (ended?.ok) await payments.settleEnded(ended.order);
    await letGo(ended?.order);
    if (err?.statusCode && err.statusCode < 500 && !shared.isStripeFault(err)) throw err;
    logger.error('businessOrders.payment_not_started', { orderId: order.id, error: err.message });
    throw unavailable("We couldn't start the payment. Please try again.");
  }
  await keepCoupon(order, started.payment);
  return answer(order, status, started);
}

/** Keeps the coupon for this checkout, or ends the checkout and throws why. One that can't be checked ends nothing: the same request again goes on with it. */
async function keepCoupon(order, payment) {
  const kept = await payments.holdCoupon(payment);
  if (kept.ok) return;
  if (kept.reason !== 'unavailable') await close(order, 'cancelled', { from: ['pending_payment'], by: 'checkout' }).catch(() => null);
  if (kept.reason === 'unavailable') throw unavailable("We couldn't check your coupon. Please try again.");
  throw fail(409, 'COUPON_INVALID', kept.reason === 'expired' ? 'This coupon has expired.' : 'This coupon is being used somewhere else right now.', { details: { reason: kept.reason } });
}

/** One the shop brings, with a window it has to answer before (pickupSlots, "A delivery"). */
const forDelivery = (order) => order.fulfillment_mode === delivery.MODE && Boolean(order.scheduled_for_at);

/**
 * Whether a checkout for a delivery is too late to be sent. Once the last moment to answer it is over it always is, whatever became of its
 * card: ended, it gets back what was taken (settleClosed). Before that, one the shop has no open time left to answer is too, unless its
 * money is in already. Throws when the bank can't say: then nothing is decided, and whoever asks next checks again. `byItself`: whether the
 * shop accepts this one without a tap.
 */
async function tooLateToSend(order, settings, byItself = false) {
  if (!forDelivery(order)) return false;
  if (Date.parse(await slots.acceptDeadline(order, settings)) <= Date.now()) return true;
  return !(await slots.stillAnswerable(order, settings, { byItself })) && !payments.isKept(order.payment_id ? await payments.authorization(order) : null);
}

// The webhook can reach a pending order before the buyer's confirmation. Both must allow
// time for a person to answer when an older stock count needs the shop's confirmation.
const asksAboutStock = async (order, settings, counted) => settings.auto_accept_prepaid
  && await stockCheck.waits(order, counted || await payments.stockCheckOf(order));

const endTooLate = (order) => endUnsent(order, `It was too late for that ${order.fulfillment_mode === delivery.MODE ? 'delivery' : 'pickup'} time`, 'time');

/**
 * Until when the shop answers an order for a later time (ISO). The database keeps a coupon for five days by its own clock, which is as long as
 * any order waits: one with a coupon stays a minute inside that, so that two clocks that differ a little never end it.
 */
async function laterDeadline(order, settings) {
  const deadline = await slots.acceptDeadline(order, settings);
  if (!order.coupon_redemption_id) return deadline;
  return new Date(Math.min(Date.parse(deadline), Date.now() + slots.ACCEPT_WITHIN_MS - 60 * 1000)).toISOString();
}

/** Whether preparing this order would have to start before the shop could answer it. */
const pastItsTime = (order) => Boolean(order.scheduled_for_at) && Date.parse(order.scheduled_for_at) - (order.prep_minutes || 0) * 60 * 1000 <= Date.now() + 60 * 1000;

// ── The card is authorized ───────────────────────────────────

/**
 * Sends a card order to the business once Stripe says its card is authorized. Called by the buyer's confirm, the
 * webhook, a replayed create and the sweeper: any of them, any number of times, one order sent and one set of notices.
 * Answers the order as it now stands (still pending_payment when the card isn't authorized yet).
 */
async function markAuthorized(order, { source = 'confirm', counted = null } = {}) {
  if (order.payment_mode !== 'prepaid') return order;
  if (order.status !== 'pending_payment') {
    // A hold placed after the checkout ran out of time is let go.
    if (views.RELEASED.includes(order.status)) await payments.settleClosed(order);
    return order;
  }
  if (tender.nothingDue(order)) {
    // No card to wait for. It is sent only with its reward taken and its gift card's money set aside: both are
    // asked for again here (a repeat changes nothing), so an order that stopped half-way is never sent short.
    try {
      await tender.attach(order, {}, {});
    } catch (err) {
      logger.warn('businessOrders.unpaid_order_not_sent', { orderId: order.id, error: err.message });
      return order;
    }
  } else {
    const status = await payments.authorization(order);
    // Money that went back, or is in dispute, makes no new order: it runs out as any unpaid checkout, and is settled as one.
    if (!(status === 'authorized' || status === 'capture_pending' || payments.isKept(status))) return order;
    if (status === 'authorized' && order.coupon_redemption_id) {
      // Kept until the shop answers, before the shop hears of it. Gone to another purchase: the discounted total can't be charged,
      // so nothing is sent. Can't be checked now: an error, never an answer, so that nobody takes
      // the order for unpaid; whoever asks next (the page, Stripe, the sweeper) checks again.
      const { settings } = await settingsOf.read(order.business_user_id);
      const payment = await payments.readPayment(order.payment_id).catch(() => null);
      const kept = payment ? await payments.holdCoupon(payment, Math.min(60, settings.accept_timeout_minutes + 10)) : { ok: false, reason: 'unavailable' };
      if (!kept.ok && kept.reason === 'unavailable') throw unavailable("We couldn't check your coupon. Please try again in a moment.");
      if (!kept.ok) return endForCoupon(order, kept.reason === 'expired' ? 'Your coupon ended before your card went through' : 'Your coupon went to another purchase');
    }
  }
  const ctx = await settingsOf.read(order.business_user_id);
  // A delivery whose card came too late for the shop to answer in time ends unsent: it would only run out, with the card held till then.
  // One that has to be asked first over an old count needs somebody there too, though this shop accepts the others by itself.
  const asks = (sent) => asksAboutStock(sent, ctx.settings, counted);
  if (forDelivery(order) && await tooLateToSend(order, ctx.settings, ctx.settings.auto_accept_prepaid && !(await asks(order)))) return endTooLate(order);
  const moved = await transition(order.id, ['pending_payment'], 'placed', {
    // An order for a later time is answered by the business's next opening, not within minutes of a closed shop.
    // One that is shipped has two days, whatever the shop's hours.
    accept_deadline_at: order.scheduled_for_at ? await laterDeadline(order, ctx.settings) : order.fulfillment_mode === shipping.MODE ? shipping.acceptDeadline()
      : new Date(Date.now() + ctx.settings.accept_timeout_minutes * 60 * 1000).toISOString(),
  });
  if (!moved.ok && moved.error === 'COUPON_INVALID') {
    // Its coupon could not be kept until the answer: nothing is sent at that total. Unless another try had sent it by then.
    const now = await readOrder(order.id);
    if (now?.status !== 'pending_payment') return now || order;
    return pastItsTime(now) ? endTooLate(now) : endForCoupon(now, 'Your coupon went to another purchase');
  }
  if (!moved.ok) {
    if (views.RELEASED.includes(moved.current_status) && moved.order) await payments.settleClosed(moved.order);
    return moved.order || order;
  }
  if (!moved.changed) return moved.order;
  logger.info('businessOrders.placed', { orderId: order.id, source });
  const asksFirst = await asks(moved.order);
  const tellPlaced = (placedOrder) => events.placed(placedOrder, { asksFirst })
    .catch((err) => logger.warn('businessOrders.placed_events_skipped', { orderId: order.id, error: err.message }));
  if (ctx.settings.auto_accept_prepaid && !asksFirst) {
    // Accepted for the business at once: its team hears of a new order that is already accepted (afterAccepted),
    // never "tap to accept". Only when that fails is it an order waiting for someone.
    try {
      return await accept(moved.order, { actorId: null, source: 'auto' });
    } catch (err) {
      logger.warn('businessOrders.auto_accept_failed', { orderId: order.id, error: err.message });
      const now = (await readOrder(order.id)) || moved.order;
      if (now.status === 'placed') await tellPlaced(now);
      return now;
    }
  }
  await tellPlaced(moved.order);
  return moved.order;
}

/** The buyer's confirm (addendum O6): the order once its card is authorized. */
async function confirmAuth(order) {
  const now = await markAuthorized(order, { source: 'confirm' });
  if (now.payment_mode === 'prepaid' && now.status === 'pending_payment') {
    throw fail(409, 'PAYMENT_NOT_AUTHORIZED', "Your card hasn't been authorized yet.", { details: { order_status: 'pending_payment' } });
  }
  if (views.RELEASED.includes(now.status)) throw closedError(now.status);
  return now;
}

// ── The business's queue ─────────────────────────────────────

/**
 * Whether the time to answer this order is over, by the database's clock: the buyer was told until when, and the sweeper may be late. A tap that
 * came in time and is charging the card, or has, answered it. For a delivery, money that was in before the order was sent is no such tap.
 */
async function answeredTooLate(order) {
  const { data, error } = await supabaseAdmin.from('BusinessOrder').select('id')
    .eq('id', order.id).eq('status', 'placed').lte('accept_deadline_at', 'now').maybeSingle();
  if (error) throw unavailable("We couldn't answer this order. Please try again.");
  return Boolean(data) && !(await payments.isCharging(order, { sinceSent: forDelivery(order) }));
}

/**
 * Accepts an order. A card order is charged first (Stripe key order-capture:<order id>); only then is it marked
 * accepted. A charge that fails leaves the order as it was, for the business to retry or decline. Once its time is over
 * it ends instead, and nothing is charged.
 */
async function accept(order, { actorId = null, prepMinutes = null, source = 'business' } = {}) {
  if (['accepted', 'preparing', 'ready', 'completed'].includes(order.status)) return order;
  if (order.status !== 'placed') throw closedError(order.status);
  if (prepMinutes !== null && prepMinutes !== undefined && !(Number.isSafeInteger(prepMinutes) && prepMinutes >= 1 && prepMinutes <= 240)) {
    throw invalid('prep_minutes', 'Prep time can be 1 to 240 minutes.');
  }
  // A shop that accepts by itself does so at once; a delivery's last moment holds for it too.
  if ((source !== 'auto' || forDelivery(order)) && await answeredTooLate(order)) {
    const now = await expire(order, { source: 'accept' });
    if (['accepted', 'preparing', 'ready', 'completed'].includes(now?.status)) return now;
    throw closedError(now?.status || 'expired');
  }
  // The gift card's purchase went back to its buyer, or is disputed, since this order was placed. Asked before a card is
  // charged, and once more by the database in the step that accepts it.
  if (await tender.cardEnded(order)) throw await endForGiftCard(order);
  // An order with nothing due has no card to charge: its gift card's money was set aside when it was placed.
  if (order.payment_mode === 'prepaid' && !tender.nothingDue(order)) {
    let status;
    try {
      status = await payments.capture(order, { stillPlaced: async () => (await readOrder(order.id))?.status === 'placed' });
    } catch (err) {
      if (err.captureRefused) {
        // Its coupon went to another purchase: the discounted total is never charged, and the order ends.
        await close(order, 'declined', { from: ['placed'], patch: { decline_reason: 'The coupon on this order was no longer available.' }, by: 'business' })
          .catch((e) => logger.warn('businessOrders.not_ended_for_coupon', { orderId: order.id, error: e.message }));
        // Answered from how it stands, never from what was tried: someone else may have accepted it, or ended it another way.
        const now = await readOrder(order.id);
        if (['accepted', 'preparing', 'ready', 'completed'].includes(now?.status)) return now;
        if (views.RELEASED.includes(now?.status)) throw closedError(now.status);
        throw unavailable("We couldn't answer this order. Please try again.");
      }
      if (err.statusCode === 503) throw err;
      logger.warn('businessOrders.capture_failed', { orderId: order.id, error: err.message });
      throw fail(409, 'PAYMENT_CAPTURE_FAILED', "The card couldn't be charged. Try again, or decline the order.");
    }
    if (!payments.wasTaken(status)) {
      if (status === 'canceled') {
        // The hold is gone (it lapsed, or was let go): there is nothing to charge, so the order ends.
        const ended = await expire(order, { source: 'accept' });
        throw closedError(ended?.status || 'expired');
      }
      const now = await readOrder(order.id);
      if (now && now.status !== 'placed') throw closedError(now.status);
      throw fail(409, 'PAYMENT_CAPTURE_FAILED', "The card couldn't be charged. Try again, or decline the order.");
    }
  }
  return finishAccept(order, { actorId, prepMinutes, source });
}

/**
 * Nobody would pay the business for this order: it ends as a declined one, what it took goes back, and whoever wanted to
 * accept it reads why. Answers the error to throw.
 */
async function endForGiftCard(order) {
  try {
    await close(order, 'declined', { from: ['placed'], patch: { decline_reason: 'The gift card on this order can’t be used.' }, by: 'business' });
  } catch (err) {
    if (err.code === 'ORDER_ALREADY_CLOSED') return err;
    throw err;
  }
  logger.info('businessOrders.gift_card_ended', { orderId: order.id });
  return fail(409, 'GIFT_CARD_ENDED', 'Please don’t make this order. The gift card it was paid with was refunded or is disputed, so you wouldn’t be paid. We ended the order and told the customer.');
}

/**
 * Marks a charged (or pay-at-pickup) order accepted and does what follows, once. An order that ended while its card
 * was being charged stays ended, and the money goes back.
 */
async function finishAccept(order, { actorId = null, prepMinutes = null, source = 'business' } = {}) {
  if (order.status === 'pending_payment') {
    // Charged before the order was ever marked sent (the webhook got here first): it is sent, then accepted. Nobody has answered it
    // yet, so a delivery it is too late for ends here, and the money goes back.
    const { settings } = forDelivery(order) ? await settingsOf.read(order.business_user_id) : {};
    if (settings) {
      const byItself = settings.auto_accept_prepaid && !(await asksAboutStock(order, settings));
      if (await tooLateToSend(order, settings, byItself)) return endTooLate(order);
    }
    await transition(order.id, ['pending_payment'], 'placed', settings ? { accept_deadline_at: await slots.acceptDeadline(order, settings) } : {});
  }
  const patch = { ...(prepMinutes ? { prep_minutes: prepMinutes } : {}), ...(actorId ? { accepted_by_user_id: actorId } : {}) };
  if (order.scheduled_for_at) {
    // Ready at the time the buyer chose (or as soon as it can be made, when that is later), not a prep time from now.
    const soonest = Date.now() + (prepMinutes || order.prep_minutes || 0) * 60 * 1000;
    patch.ready_by_at = new Date(Math.max(Date.parse(order.scheduled_for_at), soonest)).toISOString();
  }
  const moved = await transition(order.id, ['placed'], 'accepted', patch);
  if (!moved.ok) {
    // Its gift card's purchase went back in this very moment. What the buyer's own card was charged goes back with the order.
    if (moved.error === 'GIFT_CARD_ENDED') throw await endForGiftCard(order);
    if (moved.order && views.RELEASED.includes(moved.current_status)) await payments.settleClosed(moved.order);
    if (['accepted', 'preparing', 'ready', 'completed'].includes(moved.current_status)) return moved.order;
    throw moved.error === 'ORDER_NOT_FOUND' ? notFound() : closedError(moved.current_status);
  }
  if (moved.changed) {
    logger.info('businessOrders.accepted', { orderId: order.id, source, paymentMode: order.payment_mode });
    await afterAccepted(moved.order, actorId, { auto: source === 'auto' });
  }
  return moved.order;
}

/** What follows an accept; none of it fails the order. */
async function afterAccepted(order, actorId, { auto = false } = {}) {
  try {
    if (order.payment_mode === 'prepaid') {
      await payments.afterCaptured(order);
    } else if (order.customer_user_id) {
      await require('../businessCustomers').recordBusinessContact({
        businessUserId: order.business_user_id, userId: order.customer_user_id, feature: 'catalog_order', wayIn: order.way_in || 'business_page',
        basis: 'own', at: order.accepted_at,
      });
    }
    // Paid in full without a card: the customer is on the business's record all the same, by who brought them (the
    // order's own basis, as a card order's payment records it).
    if (tender.nothingDue(order) && order.customer_user_id) {
      await require('../businessCustomers').recordBusinessContact({
        businessUserId: order.business_user_id, userId: order.customer_user_id, feature: 'catalog_order', wayIn: order.way_in || 'business_page',
        basis: order.fee_basis || 'own', at: order.accepted_at,
      });
    }
  } catch (err) {
    logger.warn('businessOrders.after_accept_later', { orderId: order.id, error: err.message });
  }
  // The gift card's money is spent now, and the sale is credited to the buyer's punch card. Started here and not waited
  // for: an accept is never late or refused for either. Neither throws, and one that fails is tried again by the capture
  // webhook (orderPayments.onCaptured) or the sweeper (orderTender.sweepAccepted, sweepStamps).
  void tender.afterAccepted(order);
  if (actorId) {
    await require('../businessActing').audit({ businessUserId: order.business_user_id, actorUserId: actorId, action: 'orders.accept',
      targetType: 'BusinessOrder', targetId: order.id, metadata: { order_number: order.order_number } }).catch(() => null);
  }
  // An order accepted for the business without a tap is news to its team all the same: a new order, already accepted.
  if (auto) await events.placed(order, { autoAccepted: true }).catch((err) => logger.warn('businessOrders.placed_events_skipped', { orderId: order.id, error: err.message }));
  await events.accepted(order).catch((err) => logger.warn('businessOrders.accept_events_skipped', { orderId: order.id, error: err.message }));
  // The business's own POS hears of it when it turned that on (services/posSync/orderPush). Started here and not
  // waited for: an order is accepted whether or not a POS hears of it, and a failure is only noted on the order.
  try { require('../posSync/orderPush').afterAccepted(order); } catch (err) {
    logger.warn('businessOrders.pos_push_not_started', { orderId: order.id, error: err.message });
  }
}

/** preparing, ready, completed or no_show (wire contract 5.4). */
async function updateStatus(order, to, { actorId = null } = {}) {
  if (!['preparing', 'ready', 'completed', 'no_show'].includes(to)) throw invalid('status', 'Choose the next step.');
  if (order.status === to) return order;
  // "Picked up" isn't "delivered": one that is brought or sent ends by its own step alone (deliverySteps.js), and the database holds to that.
  if (['completed', 'no_show'].includes(to) && steps.isSent(order)) throw fail(409, 'DELIVERY_STEPS', 'Open this order in the newest version of Pantopus to say how the delivery went.');
  if (to === 'completed' && order.pickup_code_required) throw pickupCode.codeNeeded(order);
  if (to === 'no_show') {
    if (order.payment_mode !== 'pay_at_pickup' || order.status !== 'ready') throw closedError(order.status);
    const from = views.noShowFromMs(order);
    if (!from || Date.now() < from) {
      throw fail(409, 'NO_SHOW_TOO_EARLY', order.scheduled_for_at ? 'Give them 30 minutes past their pickup time first.' : 'Give them 30 minutes past the ready time first.', { details: { available_at: from ? new Date(from).toISOString() : null } });
    }
  }
  let current = order;
  // "Picked up" in one tap from an order still being made passes through ready, quietly.
  if (to === 'completed' && ['accepted', 'preparing'].includes(order.status)) {
    const through = await transition(order.id, ['accepted', 'preparing'], 'ready', {});
    if (!through.ok) throw closedError(through.current_status);
    current = through.order;
  }
  const from = { preparing: ['accepted'], ready: ['accepted', 'preparing'], completed: ['ready'], no_show: ['ready'] }[to];
  const moved = await transition(current.id, from, to, to === 'completed' && actorId ? { handed_over_by_user_id: actorId } : {});
  if (!moved.ok) {
    throw moved.error === 'ORDER_NOT_FOUND' ? notFound() : moved.error === 'PICKUP_CODE_REQUIRED' ? pickupCode.codeNeeded(moved.order)
      : moved.error === 'COUNTER_PAID' ? counterPaid(moved.order) : await orderPayment.endingRefusal(moved) || closedError(moved.current_status);
  }
  if (moved.changed) {
    if (actorId && ['completed', 'no_show'].includes(to)) {
      await require('../businessActing').audit({ businessUserId: order.business_user_id, actorUserId: actorId, action: `orders.${to}`,
        targetType: 'BusinessOrder', targetId: order.id, metadata: { order_number: order.order_number, ...(to === 'completed' ? { proof: 'none' } : {}) } }).catch(() => null);
    }
    await events.moved(moved.order, { quiet: to === 'no_show' || to === 'preparing' })
      .catch((err) => logger.warn('businessOrders.status_events_skipped', { orderId: order.id, error: err.message }));
  }
  return moved.order;
}

/** The customer said their code and staff typed it (pickupCode.js): picked up, once. */
async function handOver(order, typed, { actorId }) {
  const done = await pickupCode.handOver(order, typed, actorId);
  if (done.changed) {
    countVisitAgain(done.order);
    await events.moved(done.order).catch((err) => logger.warn('businessOrders.status_events_skipped', { orderId: order.id, error: err.message }));
  }
  return done.order;
}

/** Money taken at the counter, recorded or taken off again. Both sides' open screens read the order anew. */
async function counterPayment(order, paid, { actorId }) {
  const done = await pickupCode.counterPayment(order, paid, actorId);
  if (done.changed) await events.helpChanged(done.order).catch(() => null);
  return done.order;
}

const businessCardOf = async (order) => (await views.businessCards([order])).get(order.id) || null;

/** "I'm here", at the car (carSide.js): the shop's screens show it at once, and its team is told the first time. */
async function sayHere(order, word) {
  const { order: now, first } = await carSide.arrive(order, word, await businessCardOf(order));
  await events.atTheCar(now, { first }).catch((err) => logger.warn('businessOrders.at_the_car_skipped', { orderId: order.id, error: err.message }));
  return now;
}

async function takeBackHere(order) {
  const now = await carSide.leave(order);
  await events.atTheCar(now, { first: false, left: true }).catch(() => null);
  return now;
}

/** A new pickup code for the buyer; the one before stops working. */
async function newPickupCode(order) {
  const now = await pickupCode.replace(order);
  await events.helpChanged(now).catch(() => null);
  return now;
}

/**
 * The business turns an order down (placed → declined), or calls off one it had accepted (→ cancelled; a card order is
 * refunded in full, which is why that needs `canRefund`). `soldOutItemIds`: items to mark sold out with it.
 */
async function decline(order, { reason, note = null, soldOutItemIds = null, actorId = null, canRefund = false } = {}) {
  if (!DECLINE_WORDS[reason]) throw invalid('reason', 'Choose a reason.');
  const words = reason === 'other' && note ? String(note).trim().slice(0, 200) : DECLINE_WORDS[reason];
  if (note && String(note).length > 200) throw invalid('note', 'A note can be up to 200 characters.');
  let ended;
  if (order.status === 'placed') {
    ended = await close(order, 'declined', { from: ['placed'], patch: { decline_reason: words }, by: 'business' });
  } else if (['accepted', 'preparing', 'ready'].includes(order.status)) {
    if (order.payment_mode === 'prepaid' && !canRefund) {
      throw fail(403, 'not_allowed', "Cancelling a paid order refunds it, which your role on this business's team doesn't allow.");
    }
    ended = order.payment_mode === 'prepaid' ? await cancelPaid(order, words, actorId)
      : await close(order, 'cancelled', { from: ['accepted', 'preparing', 'ready'], patch: { decline_reason: words }, by: 'business' });
  } else if (['declined', 'cancelled'].includes(order.status)) {
    return order;
  } else {
    throw closedError(order.status);
  }
  const ids = Array.isArray(soldOutItemIds) ? soldOutItemIds.filter((id) => UUID.test(String(id))) : [];
  let soldOut = ids;
  if (!ids.length && reason === 'sold_out') {
    const lines = (await views.itemsOf([order.id])).get(order.id) || [];
    const distinct = [...new Set(lines.map((l) => l.catalog_item_id).filter(Boolean))];
    soldOut = distinct.length === 1 ? distinct : [];
  }
  if (soldOut.length) {
    // After the order's stock went back: these are out, whatever the count says.
    const { error } = await supabaseAdmin.from('BusinessCatalogItem').update({ in_stock: false })
      .eq('business_user_id', order.business_user_id).in('id', soldOut);
    if (error) logger.warn('businessOrders.sold_out_not_marked', { orderId: order.id, error: error.message });
  }
  // The reason as a word, and what had run out, for the business's Insights ("Turned down as sold out"). Every item it was for
  // when nobody said which and there was only one. Nothing the customer reads, and never a reason to fail.
  const { error: whyError } = await supabaseAdmin.from('BusinessOrder')
    .update({ decline_code: reason, sold_out_item_ids: reason === 'sold_out' && soldOut.length ? soldOut : null }).eq('id', order.id);
  if (whyError) logger.warn('businessOrders.reason_not_kept', { orderId: order.id, error: whyError.message });
  if (actorId) {
    await require('../businessActing').audit({ businessUserId: order.business_user_id, actorUserId: actorId, action: `orders.${ended.status === 'declined' ? 'decline' : 'cancel'}`,
      targetType: 'BusinessOrder', targetId: order.id, metadata: { order_number: order.order_number, reason } }).catch(() => null);
  }
  return ended;
}

/**
 * The business calls off a card order it had accepted. The money goes back first, through the business's own refund
 * (businessMoney/refunds): that reserves the refund under the payment's row lock and only while the payment has not
 * been paid out (W3), so a payout, a dispute or another refund that got there first refuses it, in the money engine's
 * own words, and the order stays as it is. Only once the refund is made is the order cancelled, its stock returned and
 * the buyer told. Trying again repeats the same refund, never a second one.
 */
async function cancelPaid(order, words, actorId) {
  // Nothing was charged to a card: closing it puts its gift card's money back (orderTender.settleClosed).
  if (tender.nothingDue(order)) {
    return close(order, 'cancelled', { from: ['accepted', 'preparing', 'ready'], patch: { decline_reason: words }, by: 'business' });
  }
  const payment = await payments.readPayment(order.payment_id);
  if (!payment) throw unavailable();
  if (!payments.wasTaken(payment.payment_status)) {
    // Never charged (a capture that did not finish): there is a hold to let go, not a refund to make.
    return close(order, 'cancelled', { from: ['accepted', 'preparing', 'ready'], patch: { decline_reason: words }, by: 'business' });
  }
  if (payment.payment_status !== 'refunded_full') {
    // One request per try that could still succeed: a refund Stripe refused for good is followed by a new one.
    const { count: failed, error } = await supabaseAdmin.from('PaymentRefundRequest').select('id', { count: 'exact', head: true })
      .eq('payment_id', payment.id).in('status', ['failed', 'canceled']);
    if (error) throw unavailable();
    // A payment that can't be refunded at all calls nobody back: the refund says why.
    const goes = require('../businessMoney/refunds').refundableOf(payment).can_refund || payment.payment_status === 'refund_pending';
    const ended = (refund) => (goes ? steps.whileCalledOff(order, actorId, refund) : refund());
    await ended(() => require('../businessMoney/refunds').refundBusinessPayment({
      businessId: order.business_user_id, paymentId: payment.id, amountCents: null, reason: 'other',
      note: `Order ${order.order_number} cancelled`, clientRequestId: `order-cancel:${order.id}:${failed || 0}`, actorId,
    }));
  }
  // The refund's own follow-up may have cancelled the order already (orderPayments.onRefundRecorded); either way it
  // is cancelled now, with the reason the business gave.
  const moved = await transition(order.id, ['accepted', 'preparing', 'ready'], 'cancelled', { decline_reason: words });
  if (!moved.ok && moved.current_status !== 'cancelled') {
    if (moved.error === 'ORDER_NOT_FOUND') throw notFound();
    // A colleague said "picked up" (or "didn't come") while the refund was on its way. Its own code: under ORDER_ALREADY_CLOSED the apps say only that
    // the order moved on, and whoever called it off has to know that its money is with the customer again.
    const said = { completed: steps.isSent(order) ? 'delivered' : 'picked up', no_show: 'not picked up' }[moved.current_status];
    throw fail(409, 'ORDER_CLOSED_AND_REFUNDED', `${said ? `Somebody marked this order as ${said} at the same moment.` : 'This order moved on at the same moment.'} The card payment has already gone back to your customer.`,
      { details: { current_status: moved.current_status } });
  }
  let ended = moved.order;
  if (!moved.ok || !moved.changed) {
    // Already cancelled by the refund's follow-up: a repeat move writes nothing, so the reason is noted on its own.
    const noted = await transition(order.id, ['cancelled'], null, { decline_reason: words });
    ended = (noted.ok && noted.order) || moved.order;
  }
  // What a gift card paid of it goes back on the gift card, and its reward to the buyer's punch card.
  const { giftBack, reward } = await tender.settleClosedParts(ended);
  await events.calledOffOnTheWay(ended);
  await events.closed(ended, { by: 'business', settled: { card: 'refunded', giftBack, reward } }).catch((err) => logger.warn('businessOrders.close_events_skipped', { orderId: order.id, error: err.message }));
  return ended;
}

/** Somebody with an account is to hear of this end. Not of one they called off (that tells nobody but the shop), nor of one a refund ended (it has its own notice). */
const isToHear = (order) => Boolean(endNotice.TYPES[order.status] && order.placed_at && order.customer_user_id)
  && (order.status !== 'cancelled' || (Boolean(order.accepted_at) && order.decline_reason !== 'Refunded'));
const TO_HEAR = 'status.in.(declined,expired),and(status.eq.cancelled,accepted_at.not.is.null,or(decline_reason.is.null,decline_reason.neq.Refunded))';

/**
 * Orders of the last hour that ended by the shop or by the clock without the buyer having heard: the server stopped between the two. Told now, by
 * the same steps, with what is known by now of their money. The notice has a key of its own, so nobody hears twice, also when two servers look at
 * once, nor whoever deleted it (endNotice.js). Not a guest: their email has none. Answers how many notices this look stored.
 *
 * All of that hour is looked through, page by page (`size`), so that a busy one leaves nobody out, and only what somebody is to hear of takes a place.
 */
async function sweepUntoldEnds({ now = Date.now(), size = 200 } = {}) {
  const [from, until] = [60, 2].map((minutes) => new Date(now - minutes * 60 * 1000).toISOString());
  await endNotice.forgetOld(now).catch((err) => logger.warn('businessOrders.deleted_notices_kept', { error: err.message }));
  let told = 0;
  for (let last = null; ;) {
    let asked = supabaseAdmin.from('BusinessOrder').select('id, status, closed_at').not('placed_at', 'is', null).not('customer_user_id', 'is', null).or(TO_HEAR)
      .gte('closed_at', last ? last.closed_at : from).lte('closed_at', until);
    // Many can end at the very same moment: the id goes on from there.
    if (last) asked = asked.or(`closed_at.gt."${last.closed_at}",id.gt.${last.id}`);
    // eslint-disable-next-line no-await-in-loop -- page by page
    const { data, error } = await asked.order('closed_at').order('id').limit(size);
    if (error) throw new Error(error.message);
    const ended = data || [];
    // eslint-disable-next-line no-await-in-loop
    const heard = new Set((await shared.readByIds(ended.map(endNotice.keyOf), (some) => supabaseAdmin.from('Notification').select('idempotency_key').in('idempotency_key', some))).map((row) => row.idempotency_key));
    for (const { id } of ended.filter((order) => !heard.has(endNotice.keyOf(order)))) {
      // One that can't be told now doesn't keep the others from it.
      // eslint-disable-next-line no-await-in-loop -- few, and each settles its money first
      told += await tellEnd(id).catch((err) => { logger.warn('businessOrders.close_events_skipped', { orderId: id, error: err.message }); return 0; });
    }
    if (ended.length < size) return told;
    last = ended[ended.length - 1];
  }
}

/** Read again: a refund can have ended it, or the account be gone, since the page was read. 1 when this call stored the notice. */
async function tellEnd(id) {
  const order = await readOrder(id);
  if (!order || !isToHear(order)) return 0;
  return await events.closed(order, { by: order.status === 'expired' ? 'timeout' : 'business', settled: await payments.settleEnded(order) }) ? 1 : 0;
}

/** The buyer calls off their own order, only before the business accepts it. */
async function buyerCancel(order) {
  if (order.status === 'cancelled') return order;
  if (!['pending_payment', 'placed'].includes(order.status)) throw closedError(order.status);
  return close(order, 'cancelled', { from: ['pending_payment', 'placed'], by: order.placed_at ? 'buyer' : 'checkout' });
}

/** Nobody paid, or nobody accepted, in time. Answers the order as it stands; never throws for an order that moved on. */
async function expire(order, { source = 'sweeper' } = {}) {
  try {
    const ended = await close(order, 'expired', { from: ['pending_payment', 'placed'], by: order.status === 'placed' ? 'timeout' : 'checkout' });
    logger.info('businessOrders.expired', { orderId: order.id, source, from: order.status });
    return ended;
  } catch (err) {
    if (err.code !== 'ORDER_ALREADY_CLOSED') throw err;
    return readOrder(order.id);
  }
}

/** All of an accepted order's money went back before it was picked up: the order is cancelled and its stock returns. */
async function cancelRefunded(order) {
  const moved = await transition(order.id, ['accepted', 'preparing', 'ready'], 'cancelled', { decline_reason: 'Refunded' });
  if (moved.ok && moved.order?.status === 'cancelled') await tender.settleClosed(moved.order);
  if (moved.ok && moved.changed) await events.calledOffOnTheWay(moved.order);
  if (moved.ok && moved.changed) await events.moved(moved.order, { quiet: true }).catch(() => null);
  return moved.order || order;
}

/**
 * The business refunds a card order (wire contract 5.4): all of it, or a part. Delegates to the money engine
 * (businessMoney/refunds), whose rules and refusals are its own. `askId`: the customer's request it answers, when it starts
 * from one. `expectedRefundedCents`: what the order's page showed as refunded (`refunded_cents`, a gift card's part included),
 * so that a new refund never comes on top of one that person hasn't seen. Answers { order, refund }.
 */
async function refund(order, { askId = null, ...asked }) {
  if (!UUID.test(String(asked.clientRequestId || ''))) throw invalid('client_request_id', 'This refund could not be started. Reload and try again.');
  const seen = asked.expectedRefundedCents ?? null;
  if (seen !== null && !(Number.isSafeInteger(seen) && seen >= 0)) throw invalid('expected_refunded_cents', 'This refund could not be started. Reload and try again.');
  // One of them at a time: while something comes back, its refund is made there (orderReturns.js). What they asked for under "Something was wrong" is
  // answered first, and a refund that was begun before is only finished.
  const back = await require('./orderReturns').openStateOf(order);
  if (back === 'refunding') throw fail(409, 'RETURN_BEING_REFUNDED', 'A return of this order is being refunded right now. Look again in a moment.');
  if (back && !askId && !(await steps.isKnownRefund(order, order.payment_id ? await payments.readPayment(order.payment_id) : null, String(asked.clientRequestId).toLowerCase()))) {
    throw fail(409, 'RETURN_OPEN', 'The customer is sending something back. Refund it there, once you have it.');
  }
  if (!askId) return refundOnce(order, asked);
  // Started from what the customer asked for (orderHelp.js): only while they still ask for it.
  const key = String(asked.clientRequestId).toLowerCase();
  const help = require('./orderHelp');
  await help.startRefund(order, { askId: String(askId), key, actorId: asked.actorId, cents: Number.isSafeInteger(asked.amountCents) ? asked.amountCents : null });
  try {
    const done = await refundOnce(order, asked);
    await require('./orderEvents').helpChanged(done.order).catch(() => null);
    return done;
  } catch (err) {
    // The money is back, only the reward isn't: the request was answered.
    if (err?.moneyWentBack) await require('./orderEvents').helpChanged((await readOrder(order.id).catch(() => null)) || order).catch(() => null);
    // A refusal: nothing went back. After anything else it may have, and the money itself says so.
    else if (err?.statusCode && err.statusCode < 500) await help.stopRefund(order, key);
    throw err;
  }
}

const JUST_NOW_MS = 10 * 60 * 1000;

/**
 * What was refunded on this order since somebody's page showed `expected` cents: { cents, text, by, line }, or null when nothing more
 * was, or it can't be read. `by`: "You" or a first name, only where all of it is one person's on the shop's team and the reader may see
 * who is on it. Never somebody at Pantopus.
 */
async function refundedSince(order, { expected, readerId }) {
  try {
    const [payment, back] = await Promise.all([order.payment_id ? payments.readPayment(order.payment_id) : null, tender.refundedOf([order])]);
    const cents = (payment?.refunded_amount || 0) + (back.get(order.id) || 0) - expected;
    if (!(cents > 0)) return null;
    const none = { data: [] };
    const [card, gift] = await Promise.all([
      payment ? supabaseAdmin.from('PaymentRefundRequest').select('actor_id, actor_mode, amount_cents, created_at').eq('payment_id', payment.id).eq('operation', 'refund').eq('status', 'succeeded') : none,
      order.gift_card_id ? supabaseAdmin.from('BusinessGiftCardLedger').select('actor_id:actor_user_id, amount_cents, created_at').eq('order_id', order.id).eq('entry_kind', 'refund_credit') : none,
    ]);
    if (card.error || gift.error) throw new Error((card.error || gift.error).message);
    // The newest ones that together make that much. Anything else, like a refund made at Stripe, is nobody's.
    const newest = [...card.data.map((row) => (row.actor_mode === 'policy' ? row : { ...row, actor_id: null })), ...gift.data].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
    let sum = 0;
    const since = newest.filter((row) => { const more = sum < cents; if (more) sum += row.amount_cents; return more; });
    const actor = sum === cents && since.every((row) => row.actor_id && row.actor_id === since[0].actor_id) ? String(since[0].actor_id) : null;
    let by = null;
    if (actor === String(readerId)) by = 'You';
    else if (actor) {
      const may = await require('../../utils/businessPermissions').checkBusinessPermission(order.business_user_id, readerId, 'team.view').catch(() => null);
      const first = may?.hasAccess === true ? (await shared.personNames([actor])).get(actor)?.first : null;
      // Its word for a name it doesn't have.
      by = first && first !== 'Customer' ? first : null;
    }
    const text = shared.money(cents);
    const when = since.length && Date.now() - Date.parse(since[0].created_at) < JUST_NOW_MS ? 'a moment ago' : 'since you opened this order';
    return { cents, text, by, line: `${by ? `${by} refunded ${text}` : `${text} was refunded`} ${when}.` };
  } catch (err) {
    logger.warn('businessCommerce.refunded_since_unread', { orderId: order.id, error: err.message });
    return null;
  }
}

/**
 * The money went back, and the reward the shop wanted to give back with it can't be: the customer's punch card doesn't show this order's
 * any more. Said as it is, never that it is back. `again`: the same refund sent once more, when nobody knows what the first try did.
 */
const rewardNotKnown = (wentBack, again) => fail(409, 'NOT_REFUNDABLE', again ? `${wentBack} We can't see any more whether their reward is back too.`
  : `${wentBack} Their reward stays used: their punch card doesn't show this order any more, so it can't be given back.`, { partly: true, moneyWentBack: true });

/** Throws what the shop has to hear of the reward (`given`: orderTender.giveRewardBack's answer); nothing when it is back, or stays used as it has run out. */
function hearOfReward(given, wentBack, again) {
  if (given === 'unknown' || given === 'unsure') throw rewardNotKnown(wentBack, again || given === 'unsure');
  if (given === 'later') throw fail(503, 'refund_pending', "The money went back, but we couldn't give the reward back yet. Try again in a moment; it won't be refunded twice.");
}

/** One refund. All that is left of a delivery on its way to the customer ends it: then it is called off first (deliverySteps.whileCalledOff). */
async function refundOnce(order, asked) {
  return await steps.endsIt(order, asked) ? steps.whileCalledOff(order, asked.actorId, () => refundIt(order, asked)) : refundIt(order, asked);
}

/**
 * What became of the reward after a refund that took the buyer's card along and is through: by the choice that refund was made with, never by
 * the tick of a later try. When that can't be read, only who ticked it hears so (`ticked`). Its own follow-up has asked already (orderPayments.onRefundRecorded); asking again changes nothing.
 */
async function rewardAfterCard(order, payment, ticked) {
  if (payment?.payment_status !== 'refunded_full' || !tender.rewardMayComeBack(order)) return 'stays';
  const chosen = await require('../businessMoney/refunds').rewardChosen(payment, order).catch(() => null);
  if (chosen === null) return ticked ? 'later' : 'stays';
  return chosen ? tender.giveRewardBack(order) : 'stays';
}

async function refundIt(order, { amountCents = null, reason = null, note = null, clientRequestId, actorId, giftCards = false, expectedRefundedCents = null, giveRewardBack = false, afterPayout = false }) {
  // A tick that doesn't fit this order is no error: the reward stays used.
  const rewardBack = giveRewardBack === true && tender.rewardMayComeBack(order);
  // Paid in part or in full with a gift card, and accepted (until then the gift card's money is only held).
  if (order.payment_mode === 'prepaid' && order.accepted_at && order.gift_card_id && order.gift_card_applied_cents > 0) {
    return refundWithGiftCard(order, { amountCents, reason, note, clientRequestId, actorId, giftCards, expectedRefundedCents, rewardBack, afterPayout });
  }
  const payment = order.payment_mode === 'prepaid' ? await payments.readPayment(order.payment_id) : null;
  if (!payment || !payments.wasTaken(payment.payment_status)) {
    throw fail(409, 'NOT_REFUNDABLE', order.payment_mode === 'prepaid' ? "This order's card was never charged, so there is nothing to refund."
      : 'This order was paid at pickup, so there is nothing to refund here.');
  }
  if (amountCents !== null && amountCents !== undefined && !Number.isSafeInteger(amountCents)) throw invalid('amount_cents', 'Enter the amount to refund.');
  const result = await require('../businessMoney/refunds').refundBusinessPayment({
    businessId: order.business_user_id, paymentId: payment.id, amountCents: amountCents ?? null,
    reason: ['requested_by_customer', 'duplicate', 'other'].includes(reason) ? reason : 'requested_by_customer',
    note, clientRequestId, actorId, expectedRefundedCents, rewardBack, afterPayout,
  });
  const after = result.payment;
  const amount = result.refund?.amountCents ?? amountCents ?? payment.amount_total - (payment.refunded_amount || 0);
  const now = (await readOrder(order.id)) || order;
  // Through at once: what became of the reward is known now. A slower one is followed when the bank says so (orderPayments.onRefundRecorded).
  hearOfReward(await rewardAfterCard(now, after, giveRewardBack === true), `${shared.money(amount)} went back to their card.`, true);
  return {
    order: now,
    refund: {
      id: result.refund?.requestId || null,
      status: result.refund?.status || 'succeeded',
      amount_cents: amount, amount_text: shared.money(amount),
      refunded_total_cents: after.refunded_amount || 0, refunded_total_text: shared.money(after.refunded_amount || 0),
      full: after.payment_status === 'refunded_full',
    },
  };
}

/** The refusal of an amount the card's part of a refund can't be, in this order's own figures: the business typed one amount. */
function refundSplitRefusal({ giftLeft, cardLeft, cardPart, refundable, small = false }) {
  const least = small ? 1 : require('../businessMoney/refunds').MIN_REFUND_CENTS;
  const most = giftLeft + (small ? refundable.left_cents - refundable.tip_cents : refundable.max_partial_cents);
  const all = shared.money(giftLeft + cardLeft);
  const tip = refundable.tip_cents > 0 ? '; the tip stays with you unless you refund all of it' : '';
  const words = cardPart < least && refundable.can_partial
    ? `Refund ${giftLeft > 0 ? `up to ${shared.money(giftLeft)} (to the gift card), or ` : ''}${shared.money(giftLeft + least)} to ${shared.money(most)}${shared.money(most) === all ? '' : `, or all ${all}`}: a card can't be refunded less than ${shared.money(least)}.`
    : `You can refund ${most > 0 ? `up to ${shared.money(most)}, or ` : ''}all ${all}${tip}.`;
  return fail(422, 'VALIDATION', words, { field: 'amount_cents' });
}

/**
 * A refund of an order a gift card paid part or all of: it goes back to the gift card first, up to what the gift card
 * paid and has not got back, then to the buyer's own card through the money engine
 * (the card first where Pantopus holds its tax: orderTender.cardPartOf). Whether the card's part can be
 * refunded is asked before anything goes back on the gift card, and each part is keyed by the request, so trying again
 * finishes the same refund and never makes a second one. `giftCards`: whether the caller may read gift-card keys.
 */
async function refundWithGiftCard(order, { amountCents, reason, note, clientRequestId, actorId, giftCards, expectedRefundedCents = null, rewardBack = false, afterPayout = false }) {
  const refunds = require('../businessMoney/refunds');
  const all = amountCents === null || amountCents === undefined;
  if (!all && !(Number.isSafeInteger(amountCents) && amountCents > 0)) throw invalid('amount_cents', 'Enter the amount to refund.');
  const payment = order.payment_id ? await payments.readPayment(order.payment_id) : null;
  const cardTaken = Boolean(payment) && payments.wasTaken(payment.payment_status);
  const cardLeft = cardTaken ? payment.amount_total - (payment.refunded_amount || 0) : 0;
  // Names the order too: the same id sent for another order on the same gift card is another refund.
  const giftKey = `refund:${order.id}:${String(clientRequestId).toLowerCase()}`;
  const refundedNow = () => tender.refundedOf([order]).catch(() => { throw unavailable(); });
  // Read before this request's own line below: what it counts in is then always found there too.
  let back = await refundedNow();
  const [voided, earlier, prior] = await Promise.all([
    // A gift card voided since takes nothing back and is owed nothing: what is left is the buyer's own card's part.
    tender.cardVoided(order),
    // The same request again gives the gift card the same part as the first time, whatever has gone back since. Its
    // line is keyed by the request alone when all of the refund went to the gift card, and by the request and the
    // whole amount asked (`:split:<cents|all>`) when the buyer's card was asked for the rest.
    supabaseAdmin.from('BusinessGiftCardLedger').select('amount_cents, idempotency_key').eq('gift_card_id', order.gift_card_id)
      .like('idempotency_key', `${giftKey}%`).eq('entry_kind', 'refund_credit').limit(2),
    payment ? supabaseAdmin.from('PaymentRefundRequest').select('id').eq('id', refunds.requestIdFor(payment.id, clientRequestId)).maybeSingle() : { data: null },
  ]);
  if (earlier.error || prior.error) throw unavailable();
  // All of what was left went to the gift card, and the shop chose to give the reward they used back too: kept in the line itself,
  // so whoever finishes this refund knows it. Never two lines for one request: the second would be more than the order paid.
  const rewardKey = `${giftKey}${tender.WITH_REWARD}`;
  const toGiftAlone = (row) => row?.idempotency_key === giftKey || row?.idempotency_key === rewardKey;
  const sameRequest = (earlier.data || []).filter((row) => toGiftAlone(row) || row.idempotency_key.startsWith(`${giftKey}:split:`));
  earlier.data = sameRequest[0] || null;
  if (earlier.data) back = await refundedNow();
  const giftBack = back.get(order.id) || 0;
  const giftLeft = voided ? 0 : order.gift_card_applied_cents - giftBack;
  // Where Pantopus holds the order's tax, the buyer's card comes first and every tax goes back to it. Asked again after only the card was asked, nothing is the gift card's.
  const taxHeld = cardTaken && tender.holdsTaxBesideGift(order, payment);
  const giftPart = earlier.data ? earlier.data.amount_cents : all ? giftLeft : !taxHeld ? Math.min(amountCents, giftLeft)
    : prior.data ? 0 : amountCents - tender.cardPartOf(order, payment, giftBack, giftLeft, amountCents);
  const cardPart = all ? cardLeft : amountCents - giftPart;
  // What this request asks for, as its gift card line is keyed: sent again it must ask for the same. A request that
  // went back to the gift card alone and now asks the buyer's card too, or one that asked for another amount, is
  // another refund, and starts no card refund under the first one's id. Asked before the amount itself is judged, so
  // a reused id is told it is one whatever amount it carries.
  const splitKey = `${giftKey}:split:${all ? 'all' : amountCents}`;
  const reusedRefund = () => fail(409, 'REFUND_REQUEST_REUSED', `This refund was already made: ${shared.money(earlier.data.amount_cents)} went back to the gift card. To refund another amount, start a new refund.`);
  if (sameRequest.length > 1) throw reusedRefund();
  // The card alone was asked the first time, so "all" under the same id is another refund.
  if (all && prior.data && !earlier.data && giftLeft > 0) {
    throw fail(409, 'REFUND_REQUEST_REUSED', 'This refund was already made, to the card. To refund another amount, start a new refund.');
  }
  if (earlier.data && !prior.data && (toGiftAlone(earlier.data)
    // All of it went to the gift card: again it asks for that same amount (nothing more or less of the card), and
    // "all" only when the gift card had all it could take back.
    ? cardPart !== 0 || (all && giftLeft > 0)
    : earlier.data.idempotency_key !== splitKey)) throw reusedRefund();
  // What was refunded when they looked, for a refund that isn't known yet, or whose card part never started: that much, and
  // its own gift card part, is all that may have gone back.
  const started = earlier.data ? earlier.data.amount_cents : 0;
  if (expectedRefundedCents !== null && !prior.data && !toGiftAlone(earlier.data)
    && (payment?.refunded_amount || 0) + giftBack !== expectedRefundedCents + started) {
    throw fail(409, 'REFUND_STATE_CHANGED', started > 0 ? `${shared.money(started)} went back to the gift card. More was refunded on this order since, so nothing went to the card. Look at the order again.`
      : 'More was refunded on this order since you opened it. Check what was refunded and try again.', { partly: started > 0 });
  }
  if (!all && cardPart > cardLeft && !prior.data) {
    throw fail(422, 'VALIDATION', giftLeft + cardLeft > 0 ? `You can refund up to ${shared.money(giftLeft + cardLeft)} on this order.`
      : 'There is nothing left to refund on this order.', { field: 'amount_cents' });
  }
  const refundCard = Boolean(prior.data) || cardPart > 0;
  if (!refundCard && giftPart <= 0) {
    throw fail(409, 'NOT_REFUNDABLE', voided ? "The gift card this order was paid with is no longer active, so nothing can go back to it."
      : 'There is nothing left to refund on this order.');
  }
  // All of what the card paid is asked for as all of it: that takes the tip back too, and any amount left.
  const cardAmount = cardPart >= cardLeft ? null : cardPart;
  if (refundCard && !prior.data) {
    // Everything the engine would refuse the card's part for is asked before the gift card's part goes back, never
    // after: whether the payment can be refunded at all, and this amount of it.
    await refunds.assertRefundable(payment.id, clientRequestId, { afterPayout });
    const refundable = refunds.refundableOf(payment, null, { afterPayout });
    // Nothing goes back on the gift card while the rest would have to wait.
    if (afterPayout && require('../businessMoney/afterPayout').isPaidOut(payment)) await require('../businessMoney/afterPayout').assertCovered(payment, cardPart, { returnId: afterPayout });
    if (refunds.amountRefusal(refundable, cardAmount, { small: taxHeld })) throw refundSplitRefusal({ giftLeft, cardLeft, cardPart, refundable, small: taxHeld });
  }
  const tellGift = (more = '') => events.giftRefunded(order, { cents: giftPart, key: giftKey, more })
    .catch((err) => logger.warn('businessOrders.refund_notice_skipped', { orderId: order.id, error: err.message }));
  // All of the refund goes to the gift card, and nothing is left then: the reward comes back here, by the choice this refund was
  // first made with. With a part for their card, that refund carries the choice and ends when the bank says so.
  const rewardHere = earlier.data ? earlier.data.idempotency_key === rewardKey : rewardBack && !refundCard && giftPart === giftLeft && cardLeft === 0;
  if (giftPart > 0 && !earlier.data) {
    const credited = await tender.creditBack(order, giftPart, cardPart > 0 ? splitKey : rewardHere ? rewardKey : giftKey, { actorId });
    if (!credited.ok) {
      // Two people at once: the other one's refund is there already.
      const since = credited.reason === 'card_voided' ? 0 : ((await tender.refundedOf([order]).catch(() => new Map())).get(order.id) || 0) - giftBack;
      if (since > 0) {
        throw fail(409, 'REFUND_STATE_CHANGED', giftBack + since >= order.gift_card_applied_cents && all
          ? 'This order was refunded a moment ago, by somebody else on your team. Nothing more went back.'
          : `${shared.money(since)} of this order went back a moment ago, by somebody else on your team. Look at the order again before you refund more.`, { partly: false });
      }
      throw fail(409, 'NOT_REFUNDABLE', credited.reason === 'card_voided' ? "The gift card this order was paid with is no longer active, so its part can't go back to it."
        : "We couldn't put the refund back on the gift card. Please try again.", { again: credited.reason !== 'card_voided' });
    }
    // The same request at the same moment wrote it first, with another split: the card's part worked out here doesn't go with it.
    if (credited.creditedCents !== giftPart) {
      throw fail(409, 'REFUND_STATE_CHANGED', 'This refund is already being made. Look at the order again in a moment.', { partly: false });
    }
    // What a mail coupon brought in is less now, and the card's payment doesn't show it.
    if (payment) {
      await require('../coupons/offerRedemptions').saleChanged(payment)
        .catch((err) => logger.warn('businessOrders.campaign_not_counted_again', { orderId: order.id, error: err.message }));
    }
    // The card's part has its own notice (businessMoney/refunds.tellPayer).
    if (!rewardHere) await tellGift();
  }
  let result = null;
  if (refundCard) {
    try {
      result = await refunds.refundBusinessPayment({
        businessId: order.business_user_id, paymentId: payment.id, amountCents: cardAmount, small: taxHeld,
        reason: ['requested_by_customer', 'duplicate', 'other'].includes(reason) ? reason : 'requested_by_customer',
        note, clientRequestId, actorId, expectedRefundedCents: expectedRefundedCents === null ? null : payment.refunded_amount || 0,
        afterPayout, rewardBack: rewardBack && (voided || giftBack + (earlier.data ? 0 : giftPart) >= order.gift_card_applied_cents),
      });
    } catch (err) {
      // It was refundable a moment ago (a payout, a dispute or another refund came in between): the business is told
      // what did go back, never only that the refund was refused.
      if (giftPart > 0 && err?.statusCode && err.statusCode < 500) {
        throw fail(err.statusCode, err.code || 'NOT_REFUNDABLE', `${shared.money(giftPart)} went back to the gift card. The rest, on the card: ${err.message}`, { partly: true, ...(err.field ? { field: err.field } : {}) });
      }
      throw err;
    }
  }
  const after = result?.payment || payment;
  const cardRefunded = after?.refunded_amount || 0;
  const giftRefunded = giftBack + (earlier.data ? 0 : giftPart);
  const full = (voided || giftRefunded >= order.gift_card_applied_cents) && (!cardTaken || after.payment_status === 'refunded_full');
  let now = (await readOrder(order.id)) || order;
  if (full) {
    // All of it went back: an order not yet picked up is cancelled, and the stamp it earned is taken back (a card
    // refund's own follow-up, orderPayments.onRefundRecorded, may have done both already; each is once).
    if (['accepted', 'preparing', 'ready'].includes(now.status)) now = await cancelRefunded(now);
    // Where a reward may come back too, its stamp goes in an order of its own (orderTender.giveRewardBack): here only one that is still there.
    if (!rewardHere) await (refundCard && tender.rewardMayComeBack(now) ? tender.takeKnownStamp(now, { orCome: false, payment: after }) : tender.afterFullRefund(now, after));
  } else if (giftPart > 0) await tender.afterSomeRefund(now);
  if (rewardHere) {
    const given = await tender.afterRefundWithReward(now);
    // What this doesn't get to, the same refund sent again finishes, and so does the sweeper (orderTender.sweepRewardsBack).
    if (given !== 'later') await tender.tellGiftRefund(now, given);
    hearOfReward(given, `${shared.money(giftPart)} went back to the gift card.`, Boolean(earlier.data));
  } else if (full && refundCard) hearOfReward(await rewardAfterCard(now, after, rewardBack), `${shared.money(cardRefunded + giftRefunded)} went back.`, true);
  const amount = giftPart + (refundCard ? result.refund?.amountCents ?? cardPart : 0);
  const total = cardRefunded + giftRefunded;
  return {
    order: now,
    refund: {
      id: result?.refund?.requestId || null,
      status: result?.refund?.status || 'succeeded',
      amount_cents: amount, amount_text: shared.money(amount),
      refunded_total_cents: total, refunded_total_text: shared.money(total),
      full,
      ...(giftCards ? { gift_card: { credited_cents: giftPart, credited_text: shared.money(giftPart) } } : {}),
    },
  };
}

// ── Stock ────────────────────────────────────────────────────

const STOCK_COLUMNS = 'id, name, is_orderable, in_stock, track_inventory, stock_quantity, modifiers, updated_at, details, external_provider';
/** What the stock switch answers: the item as the team sees it, with a count for each size where there is one. */
function stockAnswer({ details, external_provider: provider, ...item }) {
  const counts = stockSplit.teamView({ ...item, details, external_provider: provider });
  return { ...item, updated_at: views.iso(item.updated_at), low_stock: lowStock(item), ...(counts ? { option_counts: counts } : {}) };
}
const lowStock = (item) => item.track_inventory === true && Number.isSafeInteger(item.stock_quantity) && item.stock_quantity > 0 && item.stock_quantity <= 3;

/**
 * One option of an item, sold out or back ("Large"): the rest of it stays on sale. With the last size the item itself is sold out, and with the first one
 * back it is too, so that lists and searches, which don't read the options, say the same. Two sizes changed at the same moment are both kept.
 */
async function quickOptionToggle(businessUserId, itemId, { option, in_stock: here, stock_quantity: count, seen_quantity: seen }, actorId) {
  const { group_id: groupId, option_id: optionId } = option || {};
  if (typeof groupId !== 'string' || typeof optionId !== 'string') throw invalid('option', 'Choose which one is sold out.');
  // How many of this one there are, where each size has its own count (stockSplit.js).
  const counts = here && count !== undefined && count !== null;
  if (counts && !(Number.isSafeInteger(count) && count >= 0 && count <= 100000)) throw invalid('stock_quantity', 'Enter how many you have, 0 to 100,000.');
  if (counts && seen !== undefined && !Number.isSafeInteger(seen)) throw invalid('seen_quantity', 'Say which number you saw.');
  for (let tries = 0; tries < 8; tries += 1) {
    // eslint-disable-next-line no-await-in-loop -- again only when somebody changed the item in between
    const { data: item, error } = await supabaseAdmin.from('BusinessCatalogItem').select(STOCK_COLUMNS)
      .eq('id', itemId).eq('business_user_id', businessUserId).neq('status', 'archived').maybeSingle();
    if (error) throw unavailable();
    if (!item) throw notFound();
    const groups = Array.isArray(item.modifiers) ? item.modifiers : [];
    const found = groups.find((group) => String(group.id) === groupId)?.options?.find((one) => String(one.id) === optionId);
    if (!found) throw invalid('option', "That isn't one of its options any more.");
    const modifiers = groups.map((group) => (String(group.id) !== groupId ? group : { ...group, options: group.options.map((one) => {
      if (String(one.id) !== optionId) return one;
      const { sold_out: _was, ...rest } = one;
      return here ? rest : { ...rest, sold_out: true };
    }) }));
    const counted = counts ? stockSplit.withCount(item, groupId, found, count, seen) : null;
    if (counted?.refused) throw refusalOf(counted.refused);
    if (here && !counts && stockSplit.ranOut(item, groupId, optionId)) throw invalid('stock_quantity', `None of ${found.name} is left. Enter how many you have.`);
    if (!counted && (found.sold_out !== true) === here) return stockAnswer(item);
    const next = { modifiers };
    if (counted) {
      next.stock_quantity = counted.total;
      const time = storefront.countTime(item, next, { counted: true });
      next.details = { ...item.details, ...time, stock_split: counted.split };
    }
    // A size of which none is left can't be chosen either.
    const none = nothingToChoose(stockSplit.optionsNow({ ...item, ...next }));
    const ranOut = item.track_inventory === true && !((next.stock_quantity ?? item.stock_quantity) > 0);
    const whole = none ? { in_stock: false } : (nothingToChoose(stockSplit.optionsNow(item)) || (counted && item.stock_quantity === 0)) && !ranOut ? { in_stock: true } : {};
    // eslint-disable-next-line no-await-in-loop
    const { data: saved, error: saveError } = await supabaseAdmin.from('BusinessCatalogItem').update({ ...next, ...whole, updated_at: new Date().toISOString() })
      .eq('id', itemId).eq('business_user_id', businessUserId).eq('updated_at', item.updated_at).select(STOCK_COLUMNS).maybeSingle();
    if (saveError) throw unavailable("We couldn't save that. Please try again.");
    if (saved) {
      // eslint-disable-next-line no-await-in-loop
      await require('../businessActing').audit({ businessUserId, actorUserId: actorId, action: here ? 'catalog.back_in_stock' : 'catalog.sold_out',
        targetType: 'BusinessCatalogItem', targetId: itemId, metadata: { option: String(found.name || '').slice(0, 60) } }).catch(() => null);
      return stockAnswer(saved);
    }
  }
  throw unavailable("We couldn't save that. Please try again.");
}

/**
 * The one-tap sold out / back in stock switch of the order screen (addendum O8). Answers the item as the team sees it. With `option`
 * ({ group_id, option_id }), one of its options instead of the whole item.
 */
async function quickStockToggle(businessUserId, itemId, body, actorId, tries = 0) {
  if (!UUID.test(String(itemId || ''))) throw notFound();
  if (typeof body?.in_stock !== 'boolean') throw invalid('in_stock', 'Choose in stock or sold out.');
  if (body.option) return quickOptionToggle(businessUserId, itemId, body, actorId);
  const hasCount = Object.prototype.hasOwnProperty.call(body, 'stock_quantity');
  const count = hasCount ? body.stock_quantity : undefined;
  if (hasCount && count !== null && !(Number.isSafeInteger(count) && count >= 0 && count <= 100000)) {
    throw invalid('stock_quantity', 'Enter how many you have, 0 to 100,000.');
  }
  // "Still right": the number they had before their eyes. Sold or changed since, theirs isn't written over it.
  const seen = body.seen_quantity;
  if (seen !== undefined && !Number.isSafeInteger(seen)) throw invalid('seen_quantity', 'Say which number you saw.');
  const { data: item, error } = await supabaseAdmin.from('BusinessCatalogItem')
    .select('id, track_inventory, stock_quantity, in_stock, modifiers, details, external_provider, updated_at').eq('id', itemId).eq('business_user_id', businessUserId).neq('status', 'archived').maybeSingle();
  if (error) throw unavailable();
  if (!item) throw notFound();
  if (seen !== undefined && (item.track_inventory !== true || item.stock_quantity !== seen)) {
    throw fail(409, 'COUNT_CHANGED', item.track_inventory === true && Number.isSafeInteger(item.stock_quantity)
      ? `It changed while you were looking: ${item.stock_quantity} now. Please look again.` : 'It changed while you were looking. Please look again.',
    { details: { stock_quantity: item.track_inventory === true ? item.stock_quantity : null } });
  }
  // Counted by size, one number for all of them says nothing: only "still right", the number it has.
  const split = stockSplit.splitOf(item);
  if (split && Number.isSafeInteger(count) && count !== item.stock_quantity) throw refusalOf(stockSplit.wholeCountRefusal(item));
  // A batch is so many: back in stock, somebody has to say how many.
  if (batches.stateOf(item) === 'open' && body.in_stock && (count === null || (!hasCount && !(item.stock_quantity > 0)))) {
    throw invalid('stock_quantity', 'This is offered as a batch. Enter how many are left.');
  }
  // Back in stock at 0 without a number stops counting an item with one count. Its sizes are never let go like that: each would sell without a limit.
  if (body.in_stock && !hasCount && item.track_inventory && !(item.stock_quantity > 0)) {
    if (split) throw refusalOf(stockSplit.noneLeftRefusal(item));
    // An older server can have made a batch of an item with sizes. The batch over, its count is still the one that says how many.
    if (item.details?.batch && item.details.stock_split) throw invalid('stock_quantity', 'This was offered as a batch. Enter how many are left.');
  }
  const next = { in_stock: body.in_stock, updated_at: new Date().toISOString() };
  if (hasCount && count === null) Object.assign(next, { track_inventory: false, stock_quantity: null });
  else if (hasCount) Object.assign(next, { track_inventory: true, stock_quantity: count, in_stock: count > 0 && body.in_stock });
  else if (body.in_stock && item.track_inventory && !(item.stock_quantity > 0)) Object.assign(next, { track_inventory: false, stock_quantity: null });
  // Back on sale with every size marked sold out, nobody could order it: then the sizes are back too.
  // Counted by size, one of which none is left can't be chosen either, whether or not it is marked.
  const asOrdered = split && next.track_inventory !== false ? stockSplit.optionsNow(item) : item.modifiers;
  if (body.in_stock && nothingToChoose(asOrdered)) {
    next.modifiers = item.modifiers.map((group, at) => (nothingToChoose([asOrdered[at]]) ? { ...group, options: group.options.map(({ sold_out: _was, ...one }) => one) } : group));
  }
  const time = storefront.countTime(item, next, { counted: hasCount, at: next.updated_at });
  if (time) next.details = { ...item.details, ...time };
  // Not counted any more, its sizes aren't either.
  if (item.details?.stock_split && next.track_inventory === false) {
    const { stock_split: _split, ...details } = next.details || item.details;
    next.details = details;
  }
  let write = supabaseAdmin.from('BusinessCatalogItem').update(next).eq('id', itemId).eq('business_user_id', businessUserId);
  // Its options and its details are written with it only as they were read: a size somebody marked in between is looked at again. So is an item that
  // isn't counted any more by this: somebody can have given its sizes their counts.
  const asRead = Boolean(next.modifiers || next.details || seen !== undefined || next.track_inventory === false);
  if (asRead) write = write.eq('updated_at', item.updated_at);
  const { data: saved, error: saveError } = await write.select(STOCK_COLUMNS).maybeSingle();
  if (!saveError && !saved && asRead && tries < 5) return quickStockToggle(businessUserId, itemId, body, actorId, tries + 1);
  if (saveError || !saved) throw unavailable("We couldn't save that. Please try again.");
  await require('../businessActing').audit({ businessUserId, actorUserId: actorId, action: saved.in_stock ? 'catalog.back_in_stock' : 'catalog.sold_out',
    targetType: 'BusinessCatalogItem', targetId: itemId, metadata: {} }).catch(() => null);
  return stockAnswer(saved);
}

// ── Lists ────────────────────────────────────────────────────

const QUEUE_FILTERS = {
  active: views.OPEN, placed: ['placed'], in_progress: ['accepted', 'preparing'], ready: ['ready'], completed: views.CLOSED,
  // Orders for a pickup time still to come, soonest first (they are also under placed and in_progress, as before).
  scheduled: ['placed', 'accepted'],
};
// `refund_asks`, beside these: the orders somebody asked their money back for, all at once and no more than this.
const MOST_ASKING = 100;

// A cursor's time goes into a filter as text, so it is taken only in the one form the database writes: digits, and
// nothing a filter could read as its own (no quotes, commas or brackets, which Date.parse alone lets through).
const CURSOR_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/;

function cursorFrom(value) {
  if (!value) return null;
  try {
    const [at, id] = JSON.parse(Buffer.from(String(value).slice(0, 300), 'base64url').toString('utf8'));
    return typeof at === 'string' && CURSOR_TIME.test(at) && !Number.isNaN(Date.parse(at)) && typeof id === 'string' && UUID.test(id)
      ? { at, id } : null;
  } catch (_) {
    return null;
  }
}
const cursorOf = (at, id) => Buffer.from(JSON.stringify([at, id])).toString('base64url');

/** A page of orders by `column`, then id. Answers { rows, next_cursor }. */
async function page(query, { column, ascending, cursor, limit }) {
  const after = cursorFrom(cursor);
  let q = query;
  if (after) {
    const op = ascending ? 'gt' : 'lt';
    q = q.or(`${column}.${op}."${after.at}",and(${column}.eq."${after.at}",id.${op}.${after.id})`);
  }
  const { data, error } = await q.order(column, { ascending }).order('id', { ascending }).limit(limit + 1);
  if (error) throw unavailable();
  const rows = (data || []).slice(0, limit);
  const last = rows[rows.length - 1];
  return { rows, next_cursor: (data || []).length > limit && last ? cursorOf(last[column], last.id) : null };
}

const limitOf = (value, fallback, max) => {
  const n = Number(value);
  return Number.isSafeInteger(n) && n >= 1 ? Math.min(n, max) : fallback;
};

async function queueCounts(businessUserId) {
  const count = (statuses) => supabaseAdmin.from('BusinessOrder').select('id', { count: 'exact', head: true })
    .eq('business_user_id', businessUserId).in('status', statuses).not('placed_at', 'is', null);
  const [placed, progress, ready, scheduled] = await Promise.all([count(['placed']), count(['accepted', 'preparing']), count(['ready']),
    count(QUEUE_FILTERS.scheduled).gt('scheduled_for_at', new Date().toISOString())]);
  if (placed.error || progress.error || ready.error) throw unavailable();
  // The scheduled count never fails the queue: unread is none.
  return { placed: placed.count || 0, in_progress: progress.count || 0, ready: ready.count || 0, scheduled: scheduled.error ? 0 : scheduled.count || 0 };
}

/** The refund requests that wait at this business: [{ request, order }], the first to end first. Says so in the log when it can't be read. */
/** The returns that wait for this business: to be answered, or looked for as they were sent. */
async function returnsAt(businessUserId) {
  const back = require('./orderReturns');
  return (await back.waitingAt(businessUserId)).filter(({ state }) => back.NEEDS_SHOP.includes(state));
}
async function askingAt(businessUserId) {
  try {
    return (await require('./orderHelp').waitingAt([businessUserId])).get(businessUserId) || [];
  } catch (err) {
    logger.warn('order_help.count_unread', { businessUserId, error: err.message });
    throw err;
  }
}

/** The business's queue (addendum O7). `perms`: { manage, refund, finance, settings: { manage, money, pause } }. */
async function listForBusiness(businessUserId, { status = 'active', cursor = null, limit = null } = {}, perms = {}, { giftCards = false } = {}) {
  const returning = status === 'return_asks';
  const asking = status === 'refund_asks' || returning;
  if (asking && !perms.refund) throw fail(403, 'FORBIDDEN', "You don't have permission to refund orders.");
  const statuses = asking ? [] : QUEUE_FILTERS[status];
  if (!statuses) throw invalid('status', 'Choose which orders to show.');
  const history = status === 'completed';
  const scheduled = status === 'scheduled';
  // Only orders that reached the business: an unpaid checkout that ran out of time was never one.
  let query = supabaseAdmin.from('BusinessOrder').select('*').eq('business_user_id', businessUserId).in('status', statuses).not('placed_at', 'is', null);
  if (scheduled) query = query.gt('scheduled_for_at', new Date().toISOString());
  const [listed, counts, asks, returns, read] = await Promise.all([
    asking ? null : page(query, { column: scheduled ? 'scheduled_for_at' : history ? 'closed_at' : 'placed_at', ascending: !history, cursor, limit: limitOf(limit, 50, 100) }),
    queueCounts(businessUserId),
    // Whose refund request waits, the first to end first (orderHelp.js), for staff who may refund. Unread, only its count is missing.
    perms.refund ? askingAt(businessUserId).catch(() => null) : null,
    // The same of things that are sent back (orderReturns.js).
    perms.refund ? returnsAt(businessUserId).catch(() => null) : null,
    settingsOf.read(businessUserId),
  ]);
  const asked = returning ? returns : asks;
  if (asking && !asked) throw unavailable();
  if (asks) counts.refund_asks = asks.length;
  if (returns) counts.return_asks = returns.length;
  const found = listed || { rows: asked.map(({ order }) => order).slice(0, MOST_ASKING), next_cursor: null };
  const { rows } = found;
  return {
    orders: await views.businessViews(businessUserId, rows, { perms, payoutReady: read.payoutReady, giftCards }),
    counts,
    pending_orders_count: counts.placed,
    next_cursor: found.next_cursor,
    commerce_settings: await orderableItems.withCounts(businessUserId, settingsOf.teamView(read.settings, { payoutReady: read.payoutReady, perms: perms.settings || {} })),
    server_time: new Date().toISOString(),
  };
}

/** One order as the business sees it. */
async function viewForBusiness(order, perms = {}, { giftCards = false } = {}) {
  const read = await settingsOf.read(order.business_user_id);
  const [view] = await views.businessViews(order.business_user_id, [order], { perms, payoutReady: read.payoutReady, giftCards });
  return view;
}

/** One of this business's orders that reached it, or null. */
async function orderOfBusiness(businessUserId, orderId) {
  const order = await readOrder(orderId);
  return order && order.business_user_id === businessUserId && order.placed_at ? order : null;
}

/** The signed-in buyer's orders (addendum O5). */
async function listMine(userId, { status = 'all', cursor = null, limit = null } = {}, { giftCards = false } = {}) {
  const statuses = { active: views.OPEN, past: views.CLOSED, all: [...views.OPEN, ...views.CLOSED] }[status];
  if (!statuses) throw invalid('status', 'Choose which orders to show.');
  const [found, active] = await Promise.all([
    page(supabaseAdmin.from('BusinessOrder').select('*').eq('customer_user_id', userId).in('status', statuses).not('placed_at', 'is', null),
      { column: 'created_at', ascending: false, cursor, limit: limitOf(limit, 20, 50) }),
    supabaseAdmin.from('BusinessOrder').select('id', { count: 'exact', head: true }).eq('customer_user_id', userId).in('status', views.OPEN),
  ]);
  if (active.error) throw unavailable();
  return { orders: await views.buyerViews(found.rows, { withReview: true, giftCards, viewerId: userId }), next_cursor: found.next_cursor, active_count: active.count || 0 };
}

/** The order a buyer may open: their account's, or the one their guest receipt token opens. Null otherwise. */
async function orderOfBuyer(orderId, { userId = null, guestToken = null } = {}) {
  const order = await readOrder(orderId);
  if (!order) return null;
  if (userId && order.customer_user_id === userId) return order;
  if (!userId && guestToken && guestCheckout.opens('order', order, guestToken)) return order;
  return null;
}

/** The order a guest receipt token opens, by the token alone. */
async function orderOfReceipt(guestToken) {
  const found = await guestCheckout.rowForReceipt(guestToken, ['order']);
  return found?.row || null;
}

/** What a guest's link shows before the email is proven. */
async function outlineForGuest(order) {
  return views.guestOutline(order, (await views.businessCards([order])).get(order.id));
}

async function viewForBuyer(order, { giftCards = false, viewerId = null } = {}) {
  // What can be sent back stands on the order's own page alone, never in a list or in what Ask reads.
  const [[view], returns] = await Promise.all([views.buyerViews([order], { withReview: true, giftCards, viewerId, withCode: true }), require('./orderReturns').forBuyer(order, { viewerId })]);
  return returns ? { ...view, returns } : view;
}

// ── Pickup times ─────────────────────────────────────────────

/** Whether an item can be ordered for pickup at this location now, by the rules pricing.price refuses it by. */
function hadHere(item, locationId) {
  const places = Array.isArray(item.available_at_location_ids) ? item.available_at_location_ids : [];
  const batch = batches.batchOf(item);
  return item.status === 'active' && item.is_orderable === true && storefront.inStock(item)
    && (!locationId || ((!places.length || places.includes(locationId)) && (!batch || batch.place_id === locationId)));
}

/**
 * The later pickup times a published business offers (wire contract 4.2), for anyone. A business that offers none
 * (its choice, ordering off, paused, or no opening hours) answers the same object with no days. `itemIds`: what is in the bag, for a batch
 * among it: then only times that all of it can be picked up at, and none while something in it can't be ordered here, as pricing.price would say.
 */
async function pickupSlots(businessUserId, { locationId = null, days = null, prepMinutes = null, itemIds = [] } = {}) {
  if (locationId !== null && !UUID.test(String(locationId))) throw invalid('location_id', "That pickup location isn't available.");
  const ctx = await context(businessUserId);
  if (!ctx.profile.is_published) throw notFound();
  const location = await pickupLocation(ctx, locationId);
  let [window, none, prep] = [null, false, prepMinutes];
  if (itemIds.length) {
    const { data, error } = await supabaseAdmin.from('BusinessCatalogItem').select('id, name, status, is_orderable, in_stock, track_inventory, stock_quantity, modifiers, prep_minutes, available_at_location_ids, details, external_provider')
      .eq('business_user_id', businessUserId).in('id', itemIds);
    if (error) throw unavailable();
    const nowMs = Date.now();
    const rows = data || [];
    // A batch that is over has no window any more: without this, its bag would get the shop's ordinary times, or another batch's.
    none = rows.length < new Set(itemIds.map((id) => String(id).toLowerCase())).size || rows.some((item) => !hadHere(item, location?.id));
    window = batches.sharedWindow(rows, nowMs, ctx.settings.slot_interval_minutes);
    prep = Math.max(prep || 0, ...rows.map((item) => item.prep_minutes || 0)) || null;
  }
  return slots.list({ businessUserId, settings: ctx.settings, location, days, prepMinutes: prep, window, none });
}

// ── The dashboard and Insights ───────────────────────────────

// Fewer than the 1,000 rows one answer of the database holds, so a page that isn't full is the last.
const WAITING_PAGE = 500;

/**
 * The accepted orders to hand over today or earlier: { count, line, late, until }, or null for none. `until`: when the first pickup time ends. An order for a chosen time is due on
 * that time's day where it is picked up; one for now is due today. Late is what a no-show counts from (views.noShowFromMs):
 * 30 minutes past the end of its pickup time, or past when it was ready. Throws when it can't be told.
 */
async function pickupsWaiting(businessUserId, now = Date.now()) {
  const open = [];
  for (let last = null; ;) {
    let asked = supabaseAdmin.from('BusinessOrder').select('id, location_id, scheduled_for_at, pickup_window_end_at, ready_at, ready_by_at')
      .eq('business_user_id', businessUserId).in('fulfillment_mode', carSide.PICKUP_MODES).in('status', ['accepted', 'preparing', 'ready'])
      // No day anywhere ends later than 25 hours from now.
      .or(`scheduled_for_at.is.null,scheduled_for_at.lte."${new Date(now + 25 * 60 * 60 * 1000).toISOString()}"`);
    if (last) asked = asked.gt('id', last);
    const { data, error } = await asked.order('id').limit(WAITING_PAGE);
    if (error) throw new Error(error.message);
    open.push(...data);
    if (data.length < WAITING_PAGE) break;
    last = data[data.length - 1].id;
  }
  const zones = await views.pickupZones(open);
  const due = open.filter((order) => {
    if (!order.scheduled_for_at) return true;
    if (order.location_id && !zones.has(order.location_id)) throw new Error('pickup zones unread');
    const zone = zones.get(order.location_id) || 'America/Los_Angeles'; // as its pickup time is written (views.scheduleKeys)
    return Date.parse(order.scheduled_for_at) <= DateTime.fromMillis(now, { zone }).endOf('day').toMillis();
  });
  if (!due.length) return null;
  const late = due.filter((order) => (views.noShowFromMs(order) ?? Infinity) <= now).length;
  const pickups = `${due.length} ${due.length === 1 ? 'pickup' : 'pickups'}`;
  const ends = due.map((order) => Date.parse(order.pickup_window_end_at)).filter(Number.isFinite);
  return { count: due.length, line: !late ? `${pickups} today` : late === due.length ? `${pickups} late` : `${pickups} to hand over, ${late} late`, late, until: ends.length ? new Date(Math.min(...ends)).toISOString() : null };
}

/** The dashboard's Wave D keys (wire contract 3.2). `perms`: { orders, settings: { manage, money, pause } }. */
async function dashboardKeys(businessUserId, perms = {}) {
  const read = await settingsOf.read(businessUserId);
  const out = { commerce_settings: await orderableItems.withCounts(businessUserId, settingsOf.teamView(read.settings, { payoutReady: read.payoutReady, perms: perms.settings || {} })) };
  if (perms.orders) out.pending_orders_count = await events.pendingCount(businessUserId);
  // "3 pickups today", for staff who run orders; nothing while none is due, or when it can't be told.
  if (perms.orders) {
    const pickups = await pickupsWaiting(businessUserId)
      .catch((err) => { logger.warn('businessOrders.pickups_unread', { businessUserId, error: err.message }); return null; });
    if (pickups) out.pickup_waiting = pickups;
  }
  // "1 refund asked for", for staff who may refund (orderHelp.js); nothing while none is.
  if (perms.orders && perms.settings?.money) {
    const help = require('./orderHelp');
    const asked = await askingAt(businessUserId).catch(() => []);
    const back = require('./orderReturns');
    const returned = await returnsAt(businessUserId).catch(() => []);
    if (returned.length) out.return_asks = { count: returned.length, line: back.countWords(returned.length), order_id: returned.length === 1 ? returned[0].order.id : null };
    if (asked.length) out.refund_asks = { count: asked.length, line: help.countWords(asked.length), order_id: asked.length === 1 ? asked[0].order.id : null };
  }
  // "A table for 7 on Saturday?", for staff who run orders or bookings (services/tables); nothing while none waits.
  if (perms.orders || perms.bookings) {
    const tables = require('../tables');
    const waiting = await tables.waitingAt([businessUserId]).then((found) => found.get(businessUserId) || [])
      .catch((err) => { logger.warn('tables.count_unread', { businessUserId, error: err.message }); return []; });
    if (waiting.length) out.table_requests = { count: waiting.length, line: tables.countWords(waiting), request_id: waiting.length === 1 ? waiting[0].id : null };
  }
  // "3 streets want a Crew Day", for whoever may set one up (crewDay/requests.js); nothing while none waits.
  if (perms.crewDays) {
    const streets = await require('../crewDay/requests').waitingLine(businessUserId)
      .catch((err) => { logger.warn('crewDay.count_unread', { businessUserId, error: err.message }); return null; });
    if (streets) out.crew_day_requests = streets;
  }
  return out;
}

/** Orders in a business's Insights window: { orders_completed, order_acceptance_rate } (wire contract 3.3). */
async function insightsFor(businessUserId, { from, to }) {
  const count = (build) => build(supabaseAdmin.from('BusinessOrder').select('id', { count: 'exact', head: true }).eq('business_user_id', businessUserId));
  const [completed, accepted, turnedDown] = await Promise.all([
    count((q) => q.eq('status', 'completed').gte('completed_at', from).lt('completed_at', to)),
    count((q) => q.not('accepted_at', 'is', null).gte('accepted_at', from).lt('accepted_at', to)),
    count((q) => q.in('status', ['declined', 'expired']).not('placed_at', 'is', null).is('accepted_at', null).gte('closed_at', from).lt('closed_at', to)),
  ]);
  const failed = completed.error || accepted.error || turnedDown.error;
  if (failed) throw new Error(failed.message);
  const answered = (accepted.count || 0) + (turnedDown.count || 0);
  return {
    orders_completed: completed.count || 0,
    order_acceptance_rate: answered > 0 ? Math.round(((accepted.count || 0) / answered) * 100) : null,
  };
}

// ── The sweeper's work (jobs/businessOrderSweeper.js) ────────

/** Checkouts nobody paid for in 15 minutes: Stripe is asked once more whether the card was authorized; if not, they end. */
async function sweepUnpaid({ limit = 50 } = {}) {
  const { data, error } = await supabaseAdmin.from('BusinessOrder').select('*').eq('status', 'pending_payment')
    .lte('created_at', new Date(Date.now() - UNPAID_CHECKOUT_MS).toISOString()).order('created_at').limit(limit);
  if (error) throw new Error(error.message);
  let ended = 0;
  for (const order of data || []) {
    try {
      const now = order.payment_id ? await markAuthorized(order, { source: 'sweeper' }) : order;
      if (now?.status === 'pending_payment' && (await expire(now))?.status === 'expired') ended += 1;
    } catch (err) {
      logger.warn('businessOrders.unpaid_sweep_item_failed', { orderId: order.id, error: err.message });
    }
  }
  return ended;
}

const REMIND_AFTER_MS = 2 * 60 * 1000;

/**
 * The deliveries nobody has answered whose team is to be reminded now (slots.deliveryReminderAt). The one that is due first isn't the one whose
 * deadline is first: a shop may close hours before it. So all that wait are looked through, page by page (`size`), whatever their number; one
 * whose hours can't be read just now is asked again on the next run.
 */
async function dueDeliveries(now, size) {
  const [due, known] = [[], new Map()];
  for (let after = null; ;) {
    let asked = supabaseAdmin.from('BusinessOrder').select('*').eq('status', 'placed').is('sms_reminder_sent_at', null)
      .eq('fulfillment_mode', delivery.MODE).not('scheduled_for_at', 'is', null)
      .lte('placed_at', new Date(now - REMIND_AFTER_MS).toISOString()).gt('accept_deadline_at', new Date(now).toISOString());
    if (after) asked = asked.gt('id', after);
    // eslint-disable-next-line no-await-in-loop -- page by page
    const { data, error } = await asked.order('id').limit(size);
    if (error) throw new Error(error.message);
    for (const order of data || []) {
      // eslint-disable-next-line no-await-in-loop -- each place's hours are read once
      const at = await slots.deliveryReminderAt(order, known).catch((err) => { logger.warn('businessOrders.reminder_item_failed', { orderId: order.id, error: err.message }); return Infinity; });
      if (now >= at) due.push(order);
    }
    if ((data || []).length < size) return due.sort((a, b) => Date.parse(a.accept_deadline_at) - Date.parse(b.accept_deadline_at));
    after = data[data.length - 1].id;
  }
}

/**
 * Orders two minutes old that nobody answered: the team is told once more (and texted, where the business asked).
 * An order for a later pickup time may have been placed while the shop was closed, with until its next opening to be
 * answered: its reminder waits until the shop has been able to answer for two minutes, never the middle of the night.
 * One that has to be answered before the shop opens (a batch of a shop closed until its pickup) is reminded of in its last hour.
 * A delivery has up to a day: its reminder comes while somebody is there, an hour before that ends (dueDeliveries).
 */
async function sweepReminders({ limit = 50, brought = 500 } = {}) {
  const now = Date.now();
  // A scheduled order is read only once its deadline is within the longest time it was given to answer (so those
  // waiting for a shop to open never crowd out the orders for now); the loop then asks its hours for the exact time.
  const scheduledDue = new Date(now + slots.LATER_DAY_ACCEPT_MINUTES * 60 * 1000 - REMIND_AFTER_MS).toISOString();
  const { data, error } = await supabaseAdmin.from('BusinessOrder').select('*').eq('status', 'placed').is('sms_reminder_sent_at', null)
    .lte('placed_at', new Date(now - REMIND_AFTER_MS).toISOString()).gt('accept_deadline_at', new Date(now).toISOString())
    .or(`scheduled_for_at.is.null,accept_deadline_at.lte."${scheduledDue}"`)
    // Deliveries have a list of their own (dueDeliveries), so that they take no place in this one.
    .or(`scheduled_for_at.is.null,fulfillment_mode.neq.${delivery.MODE}`).neq('fulfillment_mode', shipping.MODE)
    .order('placed_at').limit(limit);
  if (error) throw new Error(error.message);
  let sent = 0;
  // One that is shipped has two days: its team hears again a day before they end, never after two minutes.
  const { data: toShip, error: shipError } = await supabaseAdmin.from('BusinessOrder').select('*').eq('status', 'placed').is('sms_reminder_sent_at', null)
    .eq('fulfillment_mode', shipping.MODE).gt('accept_deadline_at', new Date(now).toISOString())
    .lte('accept_deadline_at', new Date(now + shipping.ACCEPT_MS / 2).toISOString()).order('accept_deadline_at').limit(limit);
  if (shipError) throw new Error(shipError.message);
  const due = [...(data || []), ...(toShip || []), ...(await dueDeliveries(now, brought).catch((err) => { logger.warn('businessOrders.delivery_reminders_unread', { error: err.message }); return []; }))];
  for (const order of due) {
    try {
      if (order.scheduled_for_at && !forDelivery(order)) {
        // Hours that couldn't be read just now are asked again on the next run: nobody is woken on a guess.
        const from = await slots.answerableFrom(order);
        if (from !== null && now < from + REMIND_AFTER_MS && from + REMIND_AFTER_MS < Date.parse(order.accept_deadline_at)) continue;
      }
      // Marked first, by one conditional write, so two runs never remind twice.
      const { data: mine, error: markError } = await supabaseAdmin.from('BusinessOrder').update({ sms_reminder_sent_at: new Date().toISOString() })
        .eq('id', order.id).eq('status', 'placed').is('sms_reminder_sent_at', null).select('id');
      if (markError || !mine?.length) continue;
      const { settings } = await settingsOf.read(order.business_user_id);
      await events.reminder(order, { smsPhone: settings.sms_alert_enabled ? settings.sms_alert_phone_e164 : null });
      sent += 1;
    } catch (err) {
      logger.warn('businessOrders.reminder_item_failed', { orderId: order.id, error: err.message });
    }
  }
  return sent;
}

/**
 * Accepted orders for a later pickup time whose preparing starts within 30 minutes: the team is reminded, once
 * (schedule_prep_alerted_at). Answers how many reminders went out.
 */
async function sweepScheduledPrep({ limit = 500 } = {}) {
  const now = Date.now();
  // Prep is 240 minutes at most, so nothing further out than that plus the reminder's lead can be due.
  const { data, error } = await supabaseAdmin.from('BusinessOrder').select('*').eq('status', 'accepted')
    .not('scheduled_for_at', 'is', null).is('schedule_prep_alerted_at', null)
    .lte('scheduled_for_at', new Date(now + (240 + slots.PREP_ALERT_MINUTES) * 60 * 1000).toISOString())
    .order('scheduled_for_at').limit(limit);
  if (error) throw new Error(error.message);
  let sent = 0;
  for (const order of data || []) {
    if (now < slots.prepStartMs(order) - slots.PREP_ALERT_MINUTES * 60 * 1000) continue;
    try {
      // Marked first, by one conditional write, so two runs never remind twice.
      const { data: mine, error: markError } = await supabaseAdmin.from('BusinessOrder').update({ schedule_prep_alerted_at: new Date().toISOString() })
        .eq('id', order.id).eq('status', 'accepted').is('schedule_prep_alerted_at', null).select('id');
      if (markError || !mine?.length) continue;
      // Its pickup window is already over (this server was away): there is nothing left to remind of.
      if (now >= Date.parse(order.pickup_window_end_at)) continue;
      await events.scheduledPrep(order);
      sent += 1;
    } catch (err) {
      logger.warn('businessOrders.scheduled_prep_item_failed', { orderId: order.id, error: err.message });
    }
  }
  return sent;
}

/** Orders nobody accepted by their deadline: ended, the card hold let go, the stock and coupon returned, both sides told. */
async function sweepExpired({ limit = 50 } = {}) {
  const { data, error } = await supabaseAdmin.from('BusinessOrder').select('*').eq('status', 'placed')
    .lte('accept_deadline_at', new Date().toISOString()).order('accept_deadline_at').limit(limit);
  if (error) throw new Error(error.message);
  let ended = 0;
  for (const order of data || []) {
    try {
      if ((await expire(order))?.status === 'expired') ended += 1;
    } catch (err) {
      logger.warn('businessOrders.expire_item_failed', { orderId: order.id, error: err.message });
    }
  }
  return ended;
}

/** Where the n-th of so many equal parts of all ids begins. Ids are random, so each part holds about as many. */
const partEdge = (n, parts) => `${Math.floor((n / parts) * 2 ** 32).toString(16).padStart(8, '0')}-0000-0000-0000-000000000000`;

const DAY_MS = 24 * 60 * 60 * 1000;
/** Payments with nothing left to do for an ended order: let go, all returned, or never begun. */
const SETTLED = ['canceled', 'refunded_full', 'none', 'setup_pending', 'ready_to_authorize'];
/** What a person was told of within the day, and has in hand: part of it returned, in dispute, or paid out to the business already. */
const IN_HAND = ['refunded_partial', 'disputed', 'transfer_pending', 'transferred'];

/**
 * Ended card orders whose payment is still neither let go nor returned, `older` than a day or not: settled now. Some can't be yet, so
 * no run may stop at those: the ids are cut into parts of about `limit`, and each minute takes the next part whole. An older one has
 * its turn once an hour, one that failed too. Answers how many were looked at.
 */
async function settleTurn({ older, limit, now }) {
  const dayAgo = new Date(now - DAY_MS).toISOString();
  const ended = (columns, options) => {
    const asked = supabaseAdmin.from('BusinessOrder').select(columns, options).eq('payment_mode', 'prepaid').in('status', views.RELEASED)
      .not('payment.payment_status', 'in', `(${[...SETTLED, ...(older ? IN_HAND : [])].join(',')})`);
    return older ? asked.lt('closed_at', dayAgo).is('payment.dispute_id', null) : asked.gte('closed_at', dayAgo);
  };
  const { count, error: countError } = await ended('id, payment:payment_id!inner(payment_status, dispute_id)', { count: 'exact', head: true });
  if (countError) throw new Error(countError.message);
  if (!count) return 0;
  const rounds = older ? 60 : 1;
  const parts = rounds * 2 ** Math.max(0, Math.ceil(Math.log2(count / (limit * rounds))));
  const part = Math.floor(now / 60000) % parts;
  const page = limit * 10;
  let looked = 0;
  for (let last = null; ;) {
    let asked = ended('*, payment:payment_id!inner(payment_status, dispute_id)');
    asked = last ? asked.gt('id', last) : asked.gte('id', partEdge(part, parts));
    if (part + 1 < parts) asked = asked.lt('id', partEdge(part + 1, parts));
    const { data, error } = await asked.order('id').limit(page);
    if (error) throw new Error(error.message);
    for (const { payment: _payment, ...order } of data || []) {
      // One that fails is left for its next turn, and the ones after it have theirs now.
      await payments.settleClosed(order)
        .catch((err) => logger.warn('businessOrders.unsettled_order_failed', { orderId: order.id, error: err.message }));
    }
    looked += (data || []).length;
    if ((data || []).length < page) return looked;
    last = data[data.length - 1].id;
  }
}

/**
 * Card orders that ended with their payment still neither let go nor returned (a Stripe call that failed, a capture that crossed the
 * end, a server that was away), however long ago. Answers how many were looked at.
 */
async function sweepUnsettled({ limit = 50, now = Date.now() } = {}) {
  let looked = 0;
  for (const older of [false, true]) {
    looked += await settleTurn({ older, limit, now })
      .catch((err) => { logger.warn('businessOrders.unsettled_sweep_failed', { older, error: err.message }); return 0; });
  }
  // Ended orders that carried a reward or a gift card are settled again too (a step that failed is finished now).
  await sweepUntoldEnds().catch((err) => logger.warn('businessOrders.untold_ends_failed', { error: err.message }));
  await tender.sweepClosed().catch((err) => logger.warn('businessOrders.tender_sweep_failed', { error: err.message }));
  await tender.sweepAccepted().catch((err) => logger.warn('businessOrders.tender_sweep_failed', { error: err.message }));
  // And a sale that never reached the buyer's punch card (no gift card on the order, so nothing above finds it).
  await tender.sweepStamps().catch((err) => logger.warn('businessOrders.stamp_sweep_failed', { error: err.message }));
  await tender.sweepRefundedSales().catch((err) => logger.warn('businessOrders.refunded_sale_sweep_failed', { error: err.message }));
  await tender.sweepRewardsBack().catch((err) => logger.warn('businessOrders.reward_sweep_failed', { error: err.message }));
  return looked;
}

/** Whether an ended order's own payment still holds its coupon, or used it, though that payment came to nothing. */
function couponStillOut({ payment, coupon, payment_id: paymentId }) {
  if (coupon.status === 'reserved') return Boolean(payment.stripe_payment_intent_id) && coupon.reserved_payment_intent_id === payment.stripe_payment_intent_id;
  return payment.payment_status === 'refunded_full' && coupon.status === 'redeemed' && coupon.payment_id === paymentId;
}

/**
 * The coupon of an ended card order whose hold was let go, or whose money all went back, however long ago: when only the coupon's own
 * step failed, it is seen to again (offerRedemptions.recoverOrderCoupon asks no card company). Some can never come back, as when the
 * offer has run out, so no run may stop at those: the ids are cut into as many equal parts as it takes to read about `size` at a time,
 * and each minute takes the next part whole. Every order gets its turn, whatever was restarted in between. Answers how many came back.
 */
async function sweepCoupons({ size = 200, page = 500, now = Date.now() } = {}) {
  const ended = (columns, options) => supabaseAdmin.from('BusinessOrder').select(columns, options)
    .eq('payment_mode', 'prepaid').in('status', views.RELEASED).not('coupon_redemption_id', 'is', null)
    .in('payment.payment_status', ['canceled', 'refunded_full']).is('payment.dispute_id', null).in('coupon.status', ['reserved', 'redeemed']);
  const columns = 'id, payment_id, coupon_redemption_id, payment:payment_id!inner(payment_status, stripe_payment_intent_id, dispute_id), '
    + 'coupon:coupon_redemption_id!inner(status, reserved_payment_intent_id, payment_id)';
  const { count, error: countError } = await ended(columns, { count: 'exact', head: true });
  if (countError) throw new Error(countError.message);
  if (!count) return 0;
  // Ids are random, so equal parts hold about as many each. One coupon can have many old orders, though, so a part is read to its end,
  // page by page.
  // The number of parts only doubles or halves, so it seldom changes; an order whose turn that moves has it in the next round.
  const parts = 2 ** Math.max(0, Math.ceil(Math.log2(count / size)));
  const part = Math.floor(now / 60000) % parts;
  let back = 0;
  for (let last = null; ;) {
    let asked = ended(columns);
    if (part + 1 < parts) asked = asked.lt('coupon_redemption_id', partEdge(part + 1, parts));
    asked = last ? asked.or(`coupon_redemption_id.gt.${last.coupon_redemption_id},and(coupon_redemption_id.eq.${last.coupon_redemption_id},id.gt.${last.id})`)
      : asked.gte('coupon_redemption_id', partEdge(part, parts));
    const { data, error } = await asked.order('coupon_redemption_id').order('id').limit(page);
    if (error) throw new Error(error.message);
    for (const order of (data || []).filter(couponStillOut)) {
      try {
        if (await require('../coupons/offerRedemptions').recoverOrderCoupon({
          orderId: order.id, paymentId: order.payment_id, redemptionId: order.coupon_redemption_id,
        })) back += 1;
      } catch (err) {
        logger.warn('businessOrders.coupon_sweep_failed', { orderId: order.id, error: err.message });
      }
    }
    if (!data || data.length < page) return back;
    last = data[data.length - 1];
  }
}

/**
 * Orders accepted a day ago that nobody closed (the bag was handed over and "Picked up" never tapped): marked picked
 * up, quietly. Left open they would count against the buyer for good: towards the two they may have to pay for at
 * pickup, and against closing their account. An order placed for a later pickup time is often accepted days before it:
 * its day starts when its pickup window ends. Never one that is brought or sent: a clock doesn't know that it arrived (deliverySteps.sweep). Answers
 * how many were closed.
 */
async function sweepStale({ limit = 50 } = {}) {
  const dayAgo = new Date(Date.now() - STALE_OPEN_MS).toISOString();
  const { data, error } = await supabaseAdmin.from('BusinessOrder').select('*').in('status', ['accepted', 'preparing', 'ready']).is('fulfillment_terms', null)
    .lte('accepted_at', dayAgo).or(`pickup_window_end_at.is.null,pickup_window_end_at.lte."${dayAgo}"`).order('accepted_at').limit(limit);
  if (error) throw new Error(error.message);
  const own = await orderPayment.paymentsOf(data || []);
  const paidByCard = new Set([...own].filter(([, rows]) => rows.some((one) => one.state === 'paid')).map(([id]) => id));
  let ended = 0;
  for (const order of data || []) {
    try {
      const through = order.status === 'ready' ? { ok: true } : await transition(order.id, ['accepted', 'preparing'], 'ready', {});
      const moved = through.ok ? await transition(order.id, ['ready'], order.pickup_code_required && order.payment_mode === 'pay_at_pickup' && !order.counter_paid_at && !paidByCard.has(order.id) ? 'no_show' : 'completed',
        order.pickup_code_required ? { nobody_closed_it: true } : {}) : through;
      if (!moved.ok || !moved.changed) continue;
      ended += 1;
      logger.info('businessOrders.closed_stale', { orderId: order.id, from: order.status });
      await events.moved(moved.order, { quiet: true }).catch(() => null);
    } catch (err) {
      logger.warn('businessOrders.stale_item_failed', { orderId: order.id, error: err.message });
    }
  }
  return ended;
}

module.exports = {
  sweepUntoldEnds,
  preview, create, markAuthorized, confirmAuth, accept, finishAccept, updateStatus, handOver, counterPayment, newPickupCode, sayHere, takeBackHere, decline, buyerCancel, expire, cancelRefunded, refund,
  quickStockToggle, listForBusiness, viewForBusiness, orderOfBusiness, listMine, orderOfBuyer, orderOfReceipt, viewForBuyer, outlineForGuest, readOrder,
  dashboardKeys, insightsFor, sweepUnpaid, sweepReminders, sweepExpired, sweepUnsettled, sweepCoupons, sweepScheduledPrep, sweepStale, pickupSlots, pickupsWaiting, context, lowStock,
  pickupReason, DECLINE_WORDS, refundedSince, countVisitAgain, refundIt,
};
