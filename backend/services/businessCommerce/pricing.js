'use strict';

/**
 * What a storefront order costs (Wave D, invariant D-INV-1): the server's own figures, in whole cents, worked out from
 * the catalog rows as they are now. A bag lives on the buyer's device; nothing it says about a price, a discount, a tax
 * or a total is used.
 *
 *   line        (price + chosen options) × quantity
 *   subtotal    the lines
 *   discount    a mail coupon's (Wave E, services/coupons) or a punch-card reward's (Phase C1, loyalty.js): one or the
 *               other, never both, on a card order by a signed-in buyer only
 *   tax         round((subtotal − discount) × the business's rate), the business's own as seller: Pantopus takes nothing on it
 *   tip         card orders only; Pantopus takes nothing on it
 *   total       subtotal − discount + tax + tip. The buyer never pays a Pantopus fee on top.
 *   due         total − what a gift card pays (Phase C1, orderTender.js). Tender is no discount: the tax base and the
 *               total are what they are without it. The buyer's card is charged what is due; nothing, when it is 0.
 *
 * Pantopus's percent is taken from the business on subtotal − discount (stripeService.priceSale, sold type
 * 'catalog_order'), at the basis feeBasisFor answers: 'pantopus' when Pantopus brought this customer, else 'own'.
 * An order paid at pickup moves no money through Pantopus and has no fee.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const shared = require('../businessMoney/shared');
const batches = require('./batch');
const stockCheck = require('./stockCheck');
const stockSplit = require('./stockSplit');

const MAX_LINES = 40;
const MAX_QUANTITY = 99;
const MIN_CARD_CENTS = 50;
const TIP_FLOOR_MAX = 2000;
// Ways in where Pantopus showed the buyer this business (as Wave F counts them).
// 'mcp_agent': an outside AI assistant found the business through Pantopus's MCP server (backend/mcp) and handed the
// buyer a checkout link.
const DISCOVERED = new Set(['business_map', 'search', 'global_search', 'business_moment', 'pulse_reply', 'mail_coupon', 'mcp_agent']);
// 'assistant': Pantopus's own suggestion (services/ideas/orders.js). It counts as the business's own customer, the lower fee,
// until the founder decides (docs/product/autopilot-v2/14-ordering-contract.md, question 1); so it isn't in DISCOVERED.
const WAYS_IN = new Set([...DISCOVERED, 'business_page', 'reorder', 'assistant']);
const ITEM_COLUMNS = 'id, business_user_id, category_id, name, kind, status, price_cents, is_orderable, fulfillment_modes, big_item_cents, modifiers, '
  + 'track_inventory, stock_quantity, in_stock, prep_minutes, available_at_location_ids, external_provider, last_synced_at, updated_at, details';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const fail = (status, code, error, extra = {}) => Object.assign(new Error(error), { statusCode: status, code, ...extra });
const invalid = (field, error, extra = {}) => fail(400, 'VALIDATION', error, { field, ...extra });
const loyalty = () => require('./loyalty');
const tender = () => require('./orderTender');

/** The shop's own page when the app says nothing, or `direct`: the iPhone's word for the same. The two carry the same fee. */
function wayInOf(value) {
  return WAYS_IN.has(value) ? value : 'business_page';
}

/** The bag as sent, checked for shape only: [{ catalog_item_id, quantity, modifier_option_ids, item_note }]. */
function bagFrom(items) {
  if (!Array.isArray(items) || items.length === 0) throw invalid('items', 'Your bag is empty.');
  if (items.length > MAX_LINES) throw invalid('items', `A bag can hold up to ${MAX_LINES} different lines.`);
  return items.map((line) => {
    const id = String(line?.catalog_item_id || '');
    if (!UUID.test(id)) throw invalid('items', 'Something in your bag is no longer available.');
    const quantity = Number(line.quantity);
    if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > MAX_QUANTITY) {
      throw invalid('items', `Choose a quantity from 1 to ${MAX_QUANTITY}.`);
    }
    const options = line.modifier_option_ids === undefined || line.modifier_option_ids === null ? [] : line.modifier_option_ids;
    if (!Array.isArray(options) || options.length > 60 || options.some((o) => typeof o !== 'string' || !o || o.length > 90)) {
      throw invalid('items', 'Choose the options again.');
    }
    const note = line.item_note === undefined || line.item_note === null ? null : String(line.item_note).trim();
    if (note && note.length > 200) throw invalid('items', 'A note on an item can be up to 200 characters.');
    return { catalog_item_id: id.toLowerCase(), quantity, modifier_option_ids: options, item_note: note || null };
  });
}

const soldOutOption = (item, optionId, name, optionIds) => invalid('items', `${String(name || 'That option')} is sold out. Choose the options for ${item.name} again.`,
  { details: { choose_again: { catalog_item_id: item.id, modifier_option_ids: optionIds }, option_sold_out: String(name || ''), sold_out_option_id: optionId } });

/**
 * The options chosen for one item: each id is an option's id (or "group:option" where two groups share an id), every
 * required group has one, no group has more than its max, none is sold out (`soldOutToo`: it may be, for somebody who waits for it).
 * Answers { selected, cents } or throws 400.
 */
function chosenOptions(item, optionIds, { soldOutToo = false } = {}) {
  const groups = Array.isArray(item.modifiers) ? item.modifiers : [];
  const picked = new Map(groups.map((g) => [String(g.id), []]));
  // Which line of the bag it is, so an app can offer to choose again right there.
  const line = { details: { choose_again: { catalog_item_id: item.id, modifier_option_ids: optionIds } } };
  const bad = () => invalid('items', `Choose the options for ${item.name} again.`, line);
  for (const raw of optionIds) {
    const [maybeGroup, maybeOption] = raw.includes(':') ? [raw.slice(0, raw.indexOf(':')), raw.slice(raw.indexOf(':') + 1)] : [null, raw];
    const full = (g) => !(picked.get(String(g.id)).length < Math.max(1, Number(g.max_select) || 1));
    const has = (g, id) => (Array.isArray(g.options) ? g.options : []).find((o) => String(o.id) === id);
    let group = maybeGroup !== null ? groups.find((g) => String(g.id) === maybeGroup && has(g, maybeOption)) : null;
    let optionId = group ? maybeOption : raw;
    // A bare id that more than one group has goes to the first of them with room left.
    if (!group) group = groups.find((g) => has(g, raw) && !full(g) && !picked.get(String(g.id)).some((o) => String(o.id) === raw));
    if (!group) throw bad();
    const option = has(group, optionId);
    const list = picked.get(String(group.id));
    if (full(group) || list.some((o) => String(o.id) === optionId)) throw bad();
    if (option.sold_out === true && !soldOutToo) {
      throw soldOutOption(item, optionId, option.name, optionIds);
    }
    list.push(option);
  }
  const selected = [];
  let cents = 0;
  for (const group of groups) {
    const list = picked.get(String(group.id));
    if (group.required && list.length === 0) throw invalid('items', `Choose ${String(group.name || 'an option').toLowerCase()} for ${item.name}.`, line);
    for (const option of list) {
      const delta = Number.isSafeInteger(option.price_delta_cents) ? option.price_delta_cents : 0;
      cents += delta;
      selected.push({ group_id: String(group.id), group_name: String(group.name || ''), option_id: String(option.id),
        option_name: String(option.name || ''), price_delta_cents: delta });
    }
  }
  if (cents < 0) throw bad();
  return { selected, cents };
}

/**
 * The database refused these because somebody was faster (`items`, as place_business_order names them). Where all that is wrong is one size, and none of it
 * is left, this refuses as chosenOptions does for a size that was gone before. Anything else is the caller's to say.
 */
function refuseGoneSize(items, bag, lines) {
  const [gone] = items;
  if (items.length !== 1 || !gone.option_id || gone.options?.length !== 1 || gone.available > 0) return;
  const at = lines.findIndex((line) => line.catalog_item_id === gone.catalog_item_id && line.selected_modifiers.some((one) => one.option_id === gone.option_id));
  if (at < 0) return;
  throw soldOutOption({ id: gone.catalog_item_id, name: lines[at].name }, gone.option_id, gone.option_name, bag[at]?.modifier_option_ids || []);
}

/** A tip the buyer may add to a card order: 0 up to max($20, the sale). */
function checkedTip(value, saleCents) {
  if (value === undefined || value === null || value === '' || Number(value) === 0) return 0;
  const tip = Number(value);
  const max = Math.max(TIP_FLOOR_MAX, saleCents);
  if (!Number.isSafeInteger(tip) || tip < 0 || tip > max) throw invalid('tip_cents', `A tip can be up to ${shared.money(max)}.`);
  return tip;
}

const COUPON_REASONS = {
  COUPON_NOT_FOUND: 'not_found', COUPON_OTHER_BUSINESS: 'other_business', ALREADY_REDEEMED: 'already_redeemed', COUPON_IN_USE: 'in_use',
  COUPON_EXPIRED: 'expired', OFFER_EXPIRED: 'expired', COUPON_IN_STORE_ONLY: 'in_store_only', COUPON_MIN_PURCHASE: 'min_purchase',
  COUPON_NOT_APPLICABLE: 'not_applicable', COUPON_COVERS_SALE: 'covers_sale', COUPON_CODE_INVALID: 'not_found', NOT_FOUND: 'not_found',
  COUPON_NOT_CLIPPED: 'not_found', SIGNIN_FOR_COUPON: 'sign_in_required',
};

/**
 * The coupon sent with a bag (`offer_delivery_id`, `coupon_code` or `offer_redemption_id`), priced against the sale.
 * Nothing is written or held. Answers null when none was sent, else
 * { applied: true, redemption, discountCents, label, campaignId, deliveryId } or { applied: false, reason, error, deliveryId }.
 */
async function couponFor({ body, businessUserId, viewer, paymentMode, subtotalCents, lineItems, paymentIntentId = null, brought = false, forLater = Boolean(body.scheduled_for_at) }) {
  const deliveryId = body.offer_delivery_id || null;
  const code = body.coupon_code || null;
  const redemptionId = body.offer_redemption_id || null;
  if (!deliveryId && !code && !redemptionId) return null;
  const refused = (reason, error) => ({ applied: false, reason, error, deliveryId });
  if (!viewer?.id) return refused('sign_in_required', 'Sign in to use a coupon.');
  if (paymentMode !== 'prepaid') return refused('prepaid_only', 'Coupons come off card orders. To use it at pickup, show it at the counter.');
  // A coupon is kept for an order for an hour at most, and an order for a later time may wait for its answer overnight. Until it
  // can be kept that long, it isn't taken: never a total that the charge could not keep to. Nothing is held or used up.
  // An order that is brought always has such a time, so it is said at once, before one is chosen.
  if (brought) return refused('not_for_later', "Your coupon can't be used for a delivery or shipping yet, so it isn't in this total. It stays saved.");
  if (forLater) return refused('not_for_later', "Your coupon can't be used for a later pickup time yet, so it isn't in this total. It stays saved.");
  const coupons = require('../coupons/offerRedemptions');
  try {
    let id = redemptionId;
    if (!id && deliveryId) {
      const deliveries = require('../coupons/offerDeliveries');
      const loaded = await deliveries.readableDelivery(deliveryId, viewer.id);
      const row = await coupons.redemptionForDelivery(loaded, viewer.id);
      if (!row) return refused('not_found', 'Save this coupon first, then add it here.');
      id = row.id;
    }
    if (!id) id = await require('../coupons/savedCoupons').couponFrom({ offer_code: code }, { businessUserId, buyerId: viewer.id });
    const applied = await coupons.couponForSale({ redemptionId: id, buyerId: viewer.id, businessUserId, subtotalCents, lineItems, paymentIntentId });
    return { applied: true, redemption: applied.redemption, discountCents: applied.discountCents, label: applied.label,
      campaignId: applied.campaignId, deliveryId: applied.deliveryId || deliveryId };
  } catch (err) {
    if (err?.statusCode && err.statusCode < 500) return refused(COUPON_REASONS[err.code] || 'not_applicable', err.message);
    return refused('unavailable', "We couldn't check your coupon. Please try again.");
  }
}

/**
 * Prices a bag for a business. Reads the catalog rows as they are now; throws 400 VALIDATION for a bag that can never
 * be ordered (an unknown item, one not for ordering, options that don't exist). An item that is only out of stock is
 * priced and listed in `outOfStock`, so the buyer sees which. So is one whose batch is over (batch.js), with `closed`, a sentence that says so.
 * `window`: the pickup window that the batches in the bag share (batch.sharedWindow); null for a bag without one, as nearly all are.
 *
 * @param {{ businessUserId: string, settings: object, body: object, viewer: { id: string|null, guest?: object }|null,
 *   paymentMode: 'prepaid'|'pay_at_pickup', paymentIntentId?: string|null, network?: string|null, locationId?: string|null }} input
 *   `network`: where the request came from, for counting wrong gift-card codes of someone signed out.
 *   `locationId`: where the order is picked up, when the business has a location.
 *   `cardOrders`: false while the business takes no card orders, so no gift card either (settings.takesCardOrders).
 *   `bring`: for a bag the shop brings (orderDelivery.pricer), asked once the sale and the tip are known; null for pickup. Its fee and its
 *   sales tax take the place of the shop's rate, and what it answered is `bring` in the answer.
 */
async function price({ businessUserId, settings, body, viewer, paymentMode, paymentIntentId = null, network = null, locationId = null, cardOrders = true, bring = null }) {
  const bag = bagFrom(body.items);
  // One moment for all that is asked of a batch: over, it is never taken for an item without one.
  const nowMs = Date.now();
  // One discount an order: a reward asked for beside a coupon is refused before anything is read.
  loyalty().assertOneSource(body);
  const ids = [...new Set(bag.map((line) => line.catalog_item_id))];
  const { data: rows, error } = await supabaseAdmin.from('BusinessCatalogItem').select(ITEM_COLUMNS)
    .eq('business_user_id', businessUserId).in('id', ids);
  if (error) throw fail(503, 'UNAVAILABLE', "We couldn't check your bag. Please try again.");
  const itemOf = new Map((rows || []).map((row) => [String(row.id).toLowerCase(), row]));

  const wanted = new Map();
  for (const line of bag) wanted.set(line.catalog_item_id, (wanted.get(line.catalog_item_id) || 0) + line.quantity);

  const lines = [];
  const outOfStock = [];
  let prep = null;
  for (const line of bag) {
    const item = itemOf.get(line.catalog_item_id);
    if (!item || item.status !== 'active' || item.is_orderable !== true || !Number.isSafeInteger(item.price_cents) || item.price_cents < 0) {
      throw invalid('items', item ? `${item.name} can't be ordered here right now.` : 'Something in your bag is no longer available.');
    }
    if (!bring && Array.isArray(item.fulfillment_modes) && item.fulfillment_modes.length && !item.fulfillment_modes.includes('pickup')) {
      throw invalid('items', `${item.name} can't be ordered for pickup.`);
    }
    // An item the business sells at only some of its locations is picked up at one of those.
    const places = Array.isArray(item.available_at_location_ids) ? item.available_at_location_ids : [];
    if (locationId && places.length && !places.includes(locationId)) {
      throw invalid('items', `${item.name} isn't sold at this pickup location.`);
    }
    // A size of which none is left here is sold out, as one that the shop marked.
    const { selected, cents } = chosenOptions({ ...item, modifiers: stockSplit.optionsNow(item, locationId) }, line.modifier_option_ids);
    const tracked = item.track_inventory === true && Number.isSafeInteger(item.stock_quantity);
    const closed = batches.overWords(item, nowMs);
    if (batches.stateOf(item, nowMs) === 'open' && locationId && batches.batchOf(item).place_id !== locationId) throw invalid('items', `${item.name} isn't sold at this pickup location.`);
    const available = item.in_stock === false || closed || batches.isUncounted(item, nowMs) ? 0 : tracked ? item.stock_quantity : null;
    const inStock = available === null || available >= wanted.get(line.catalog_item_id);
    if (!inStock && !outOfStock.some((o) => o.catalog_item_id === item.id)) {
      outOfStock.push({ catalog_item_id: item.id, name: item.name, available: available || 0, ...(closed ? { closed } : {}) });
    }
    if (Number.isSafeInteger(item.prep_minutes) && item.prep_minutes > 0) prep = Math.max(prep || 0, item.prep_minutes);
    lines.push({
      catalog_item_id: item.id, name: item.name, kind: item.kind, unit_price_cents: item.price_cents, modifiers_cents: cents,
      selected_modifiers: selected, quantity: line.quantity, item_note: line.item_note,
      line_total_cents: (item.price_cents + cents) * line.quantity, in_stock: inStock,
      // Brought only where the shop said so for this very thing; a batch is picked up in its own window.
      delivers: (item.fulfillment_modes || []).includes('local_delivery') && !batches.batchOf(item),
      // Shipped only where the shop said so, never what is made to order, and a big item with its own charge.
      ships: (item.fulfillment_modes || []).includes('shipping') && !batches.batchOf(item), big_item_cents: item.big_item_cents ?? null,
      picks: !item.fulfillment_modes?.length || item.fulfillment_modes.includes('pickup'),
    });
  }
  // Counted by size: said of the size that is short, not of the whole item.
  for (const short of stockSplit.shortLines(lines, itemOf, locationId)) {
    const at = outOfStock.findIndex((one) => one.catalog_item_id === short.catalog_item_id);
    if (at < 0) outOfStock.push(short);
    else if (itemOf.get(short.catalog_item_id).in_stock !== false) outOfStock[at] = short;
  }
  const subtotal = lines.reduce((sum, line) => sum + line.line_total_cents, 0);
  if (subtotal <= 0) throw invalid('items', "This bag has nothing to pay for, so it can't be ordered here.");

  const window = batches.sharedWindow([...new Set(bag.map((line) => itemOf.get(line.catalog_item_id)))], nowMs, settings.slot_interval_minutes);
  const prepMinutes = prep || settings.default_prep_minutes;
  const coupon = await couponFor({
    body, businessUserId, viewer, paymentMode, subtotalCents: subtotal, paymentIntentId, brought: Boolean(bring),
    // A batch that can't be picked up now is for later before a time is chosen: no total that goes up with the time.
    forLater: Boolean(body.scheduled_for_at) || batches.nowRefusal(window, prepMinutes, { nowMs })?.code === 'PICKUP_TIME_NEEDED',
    lineItems: lines.map((line) => ({ amount_cents: line.unit_price_cents + line.modifiers_cents, quantity: line.quantity })),
  });
  // The business's punch card, and the reward the buyer asked to use (never beside a coupon: assertOneSource).
  const reward = await loyalty().forCheckout({ businessUserId, body, viewer, paymentMode, subtotalCents: subtotal });
  const discount = coupon?.applied ? coupon.discountCents : reward?.applied ? reward.discountCents : 0;
  const sale = subtotal - discount;
  // A tip is the card's; at pickup it is given at the counter.
  const tip = paymentMode === 'prepaid' ? checkedTip(body.tip_cents, sale) : 0;
  const brought = bring ? await bring({ lines, subtotalCents: subtotal, discountCents: discount, saleCents: sale, tipCents: tip }) : null;
  const tax = brought ? brought.taxCents : Math.round((sale * settings.tax_rate_bps) / 10000);
  const total = sale + tax + tip + (brought ? brought.feeCents + brought.chargesCents : 0);
  // A gift card pays after everything else is worked out, and changes none of it.
  const giftCard = await tender().tenderFor({ businessUserId, body, viewer, paymentMode, totalCents: total, cardTaxCents: tender().cardTaxOf(brought?.taxTerms, tax), network, keepCard: Boolean(coupon?.applied), cardOrders });
  const due = total - (giftCard?.applied ? giftCard.appliedCents : 0);
  // Nothing due (a gift card, or a reward, covers it all) asks nothing of a card; anything else must be chargeable.
  if (paymentMode === 'prepaid' && due !== 0 && due < MIN_CARD_CENTS) throw invalid('items', `A card order needs to be at least ${shared.money(MIN_CARD_CENTS)}.`);
  // `elsewhere` is only what a link says: the business's own page, unless the server's own mark shows it named this shop to this person.
  const wayIn = body.way_in === 'elsewhere' && require('./saleOrigin').shownElsewhere(body.origin_mark, { businessId: businessUserId, userId: viewer?.id || null, locationId })
    ? 'search' : wayInOf(body.way_in);
  return {
    lines, outOfStock, coupon, wayIn, window,
    loyalty: reward, giftCard, dueCents: due, ...(brought ? { bring: brought } : {}),
    discovered: DISCOVERED.has(wayIn),
    subtotalCents: subtotal, discountCents: discount, saleCents: sale, taxCents: tax, tipCents: tip, totalCents: total,
    prepMinutes,
    stockCheck: stockCheck.forBag(ids.map((id) => itemOf.get(id)), nowMs),
  };
}

/** Who brought this customer, for a card order: 'pantopus' or 'own' (businessMoney/shared.feeBasisFor). */
function feeBasis({ businessUserId, viewer, priced }) {
  // A mail coupon is Pantopus's own channel: the customer it brings is one Pantopus brought.
  const discovered = priced.discovered || Boolean(priced.coupon?.applied);
  return shared.feeBasisFor({ businessUserId, customerUserId: viewer?.id || null, discovered });
}

module.exports = { price, couponFor, feeBasis, refuseGoneSize, bagFrom, chosenOptions, checkedTip, wayInOf, DISCOVERED, MIN_CARD_CENTS, MAX_LINES };
