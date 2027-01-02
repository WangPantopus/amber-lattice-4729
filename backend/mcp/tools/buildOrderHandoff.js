'use strict';

/**
 * Tool 5 (spec §5): prices a pickup bag as the storefront would and answers a link that opens it on Pantopus, where
 * the person looks it over and pays. Nothing is ordered, held or written here, and nobody is charged.
 */

const settingsOf = require('../../services/businessCommerce/settings');
const pricing = require('../../services/businessCommerce/pricing');
const { money } = require('../../services/businessMoney/shared');
const { businessUrl, SOURCE } = require('../config');
const { encodePrefill } = require('../handoff');
const { checkTime, daysAhead } = require('../scheduledPickup');
const { toolResult, toolError } = require('../results');
const { name, text } = require('../sanitize');
const business = require('../business');
const { placeName } = require('../../services/businessCommerce/soldAt');

// How long the price told here is worth repeating. The link itself doesn't end: the page prices the bag again when it opens.
const VALID_MS = 15 * 60 * 1000;

const inputSchema = {
  type: 'object',
  required: ['username', 'items'],
  properties: {
    username: { type: 'string', pattern: '^[a-zA-Z0-9._-]{2,60}$' },
    items: {
      type: 'array',
      minItems: 1,
      maxItems: 20,
      items: {
        type: 'object',
        required: ['item_id', 'quantity'],
        properties: {
          item_id: { type: 'string', format: 'uuid' },
          quantity: { type: 'integer', minimum: 1, maximum: 20 },
          modifier_option_ids: { type: 'array', items: { type: 'string', maxLength: 40 }, maxItems: 16 },
        },
        additionalProperties: false,
      },
    },
    scheduled_for_at: { type: 'string', description: "Optional ISO timestamp, with its time zone, for a later pickup (e.g. '2026-12-20T17:00:00Z'). Use a time offered by the shop or a batch. If unavailable, ask the person to choose an alternative before retrying." },
  },
  additionalProperties: false,
};

async function run(args) {
  const { user, profile } = await business.publishedBusiness(args.username);
  const username = user.username;
  const pageUrl = businessUrl(username);

  const [read, place] = await Promise.all([settingsOf.read(user.id), business.mainLocation(user.id, profile.primary_location_id, args.items.map((line) => line.item_id))]);
  if (place.needsChoice) {
    throw toolError('BAG_INVALID', 'Choose a pickup location on the shop page and check which items are available there.', { page_url: pageUrl });
  }
  const store = settingsOf.publicView(read.settings, { payoutReady: read.payoutReady, openNow: place.shown ? place.shown.is_open_now : null });
  if (!store.ordering_enabled) {
    throw toolError('ORDERING_UNAVAILABLE', "This business doesn't take online orders on Pantopus. Send the person to page_url.", { page_url: pageUrl });
  }
  if (!store.prepaid_available && !store.pay_at_pickup_available) {
    throw toolError('ORDERING_UNAVAILABLE', "This business can't take orders on Pantopus right now. Send the person to page_url.", { page_url: pageUrl });
  }

  // Priced by the storefront's own rules, as somebody who is not signed in: no coupon, no tip, nothing held.
  let priced;
  try {
    priced = await pricing.price({
      businessUserId: user.id,
      settings: read.settings,
      body: {
        items: args.items.map((line) => ({ catalog_item_id: line.item_id, quantity: line.quantity, modifier_option_ids: line.modifier_option_ids || [] })),
        way_in: SOURCE,
      },
      viewer: { id: null },
      paymentMode: store.prepaid_available ? 'prepaid' : 'pay_at_pickup',
      locationId: place.row?.id || null,
    });
  } catch (err) {
    if (err?.statusCode === 400) {
      // The storefront's own sentence ("Choose bread for Country Loaf."): it may name an item, so it is cleaned like one.
      throw toolError('BAG_INVALID', text(err.message, 200) || "This bag can't be ordered as it is.", { page_url: pageUrl });
    }
    throw err;
  }

  const soldOut = priced.outOfStock.length > 0;
  // With no prepaid option, a bag above the shop's limit cannot be placed by any buyer.
  const total = priced.subtotalCents + priced.taxCents;
  const overLimit = !store.prepaid_available && total > store.pay_at_pickup_cap_cents;
  const asked = await checkTime({
    value: args.scheduled_for_at, businessUserId: user.id, settings: read.settings,
    location: place.shown ? { id: place.shown.id, timezone: place.shown.timezone } : null, prepMinutes: priced.prepMinutes, window: priced.window,
  });
  const pickup = asked?.slot || null;
  const warnings = [];
  // Which items, never how many are left (M-INV-3).
  for (const item of priced.outOfStock) {
    warnings.push({ code: 'OUT_OF_STOCK', item_id: item.catalog_item_id, message: `${name(item.name)} is sold out, or there are fewer left than asked for. Lower the quantity or leave it out.` });
  }
  if (store.paused_until) {
    warnings.push({ code: 'ORDERS_PAUSED', message: 'This business has paused new orders for now. Check again when the pause ends.', paused_until: store.paused_until });
  } else if (!store.open_for_orders_now && !pickup) {
    // Closed now matters only to an order for now: one for a later time can be placed while the business is closed.
    const later = priced.window ? null : daysAhead(store, place);
    warnings.push({ code: 'STORE_CLOSED', message: `This business is closed right now. Check again when it opens${
      later ? `, or now for a later pickup time, up to ${later} day${later === 1 ? '' : 's'} ahead (scheduled_for_at)` : ''}.` });
  }
  if (asked?.warning) warnings.push(asked.warning);
  if (!store.prepaid_available) {
    warnings.push({ code: 'PAY_AT_PICKUP_ONLY', message: `This business takes payment at pickup only, for orders up to ${store.pay_at_pickup_cap_text}. Paying at pickup needs a signed-in Pantopus account.` });
    if (overLimit) {
      warnings.push({ code: 'OVER_PAY_AT_PICKUP_CAP', message: `This bag comes to ${money(total)}. Reduce the total to ${store.pay_at_pickup_cap_text} or less to pay at pickup.` });
    }
  }

  // Never turn a refused time into an immediate pickup, even when the shop is open.
  const pickupAvailable = !asked?.warning && !store.paused_until && (store.open_for_orders_now || Boolean(pickup));
  const valid = !soldOut && !overLimit && pickupAvailable;
  const prefill = !valid ? null : encodePrefill(priced.lines.map((line) => ({
    itemId: line.catalog_item_id, quantity: line.quantity, optionIds: line.selected_modifiers.map((option) => option.option_id),
  })));
  if (valid && !prefill) {
    throw toolError('BAG_TOO_LARGE', 'This bag has too many lines or options to fit in one link. Send fewer lines, or send the person to page_url to add the rest.', { page_url: pageUrl });
  }
  // With the total that is told here, so that the bag says when it is another one by then, and the place it was priced for.
  const checkoutUrl = prefill ? businessUrl(username, {
    order: 1, bag: 1, prefill, ...(pickup ? { pickup_at: pickup.startAt } : {}), ...(place.several ? { location: place.row.id } : {}), seen: priced.subtotalCents + priced.taxCents,
  }) : null;

  const unavailable = soldOut ? 'Some items are unavailable.'
    : overLimit ? 'This bag exceeds the pay-at-pickup limit.'
      : asked?.warning?.message || warnings[0]?.message;
  const checkedAt = new Date();
  return toolResult({
    valid,
    checked_at: checkedAt.toISOString(),
    // Null without a link: there is no price to rely on.
    valid_until: checkoutUrl ? new Date(checkedAt.getTime() + VALID_MS).toISOString() : null,
    valid_until_note: checkoutUrl ? 'Until then, this price is recent enough to tell the person. checkout_url keeps working after that: Pantopus checks the price and what is available again when it opens.' : null,
    page_url: pageUrl,
    business_name: name(user.name),
    // For a question about the order or a problem with it: the shop's own contact, as its public page shows it.
    shop_contact: { ...business.publicContact(profile), page_url: pageUrl },
    // Which of its places the bag is for, where it has several: its name, and its street only where an assistant may say it at all.
    pickup_place: place.several && place.shown ? text(placeName({ ...place.shown, address: business.publicAddress(place.row) ? place.shown.address : null }), 120) : null,
    open_for_orders_now: store.open_for_orders_now === true,
    estimated_prep_minutes: priced.prepMinutes,
    lines: priced.lines.map((line) => ({
      item_id: line.catalog_item_id,
      name: name(line.name),
      quantity: line.quantity,
      modifiers: line.selected_modifiers.map((option) => text(option.option_name, 80)).filter(Boolean),
      line_total_text: money(line.line_total_cents),
      in_stock: line.in_stock === true,
    })),
    subtotal_text: money(priced.subtotalCents),
    tax_text: money(priced.taxCents),
    total_before_tip_text: money(total),
    platform_buyer_fee_text: money(0),
    fee_note: 'No platform fee is added for the buyer.',
    warnings,
    checkout_url: checkoutUrl,
    next_step: checkoutUrl
      ? `Share checkout_url for the person to review the bag, current price and availability on Pantopus.${
        pickup ? ` It requests pickup ${pickup.text}. The time is not reserved.` : ''}`
      : 'Review the warnings and call build_order_handoff again with an updated bag, or open page_url to choose items.',
  }, checkoutUrl
    ? `Bag priced at ${money(total)} before any tip (${priced.lines.length} line${priced.lines.length === 1 ? '' : 's'})${pickup ? `, for pickup ${pickup.text}` : ''}. Share checkout_url for review on Pantopus. Nothing has been reserved, ordered or charged.${warnings.length ? ` ${warnings.length} warning${warnings.length === 1 ? '' : 's'} in structuredContent.` : ''}`
    : `${unavailable} No checkout link was made. See warnings in structuredContent.`);
}

module.exports = {
  name: 'build_order_handoff',
  title: 'Build an order handoff link',
  description: "Check a pickup bag against current stock and pickup limits. Returns the subtotal, tax, total and, when valid, a link to review the bag on Pantopus, with how long that price is recent (valid_until) and how to reach the shop (shop_contact). Item ids and modifier option ids come from get_business_storefront. This tool places no order and charges nobody.",
  inputSchema,
  cache: 'no-store',
  run,
};
