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
const { toolResult, toolError } = require('../results');
const { name, text } = require('../sanitize');
const business = require('../business');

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
    scheduled_for_at: { type: 'string', description: 'Optional ISO timestamp for future-day pickup once Track B scheduled pickup is enabled.' },
  },
  additionalProperties: false,
};

async function run(args) {
  const { user, profile } = await business.publishedBusiness(args.username);
  const username = user.username;
  const pageUrl = businessUrl(username);

  const [read, place] = await Promise.all([settingsOf.read(user.id), business.mainLocation(user.id, profile.primary_location_id)]);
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
    });
  } catch (err) {
    if (err?.statusCode === 400) {
      // The storefront's own sentence ("Choose bread for Country Loaf."): it may name an item, so it is cleaned like one.
      throw toolError('BAG_INVALID', text(err.message, 200) || "This bag can't be ordered as it is.", { page_url: pageUrl });
    }
    throw err;
  }

  const soldOut = priced.outOfStock.length > 0;
  const warnings = [];
  // Which items, never how many are left (M-INV-3).
  for (const item of priced.outOfStock) {
    warnings.push({ code: 'OUT_OF_STOCK', item_id: item.catalog_item_id, message: `${name(item.name)} is sold out, or there are fewer left than asked for. Lower the quantity or leave it out.` });
  }
  if (store.paused_until) {
    warnings.push({ code: 'ORDERS_PAUSED', message: 'This business has paused new orders for now. The link opens the bag; ordering works again when the pause ends.', paused_until: store.paused_until });
  } else if (!store.open_for_orders_now) {
    warnings.push({ code: 'STORE_CLOSED', message: 'This business is closed right now. The link opens the bag; it can be ordered when the business opens.' });
  }
  if (args.scheduled_for_at !== undefined) {
    // Wave 1 ruling 8: the argument is accepted from day one; until scheduled pickup is on this server it changes nothing.
    warnings.push({ code: 'SCHEDULED_PICKUP_UNAVAILABLE', message: "A pickup time can't be chosen through this tool yet. The link is for pickup as soon as the order is ready; the person can pick a time on Pantopus where the business offers it." });
  }
  if (!store.prepaid_available) {
    warnings.push({ code: 'PAY_AT_PICKUP_ONLY', message: `This business takes payment at pickup only, for orders up to ${store.pay_at_pickup_cap_text}. Paying at pickup needs a signed-in Pantopus account.` });
  }

  const prefill = soldOut ? null : encodePrefill(priced.lines.map((line) => ({
    itemId: line.catalog_item_id, quantity: line.quantity, optionIds: line.selected_modifiers.map((option) => option.option_id),
  })));
  if (!soldOut && !prefill) {
    throw toolError('BAG_TOO_LARGE', 'This bag has too many lines or options to fit in one link. Send fewer lines, or send the person to page_url to add the rest.', { page_url: pageUrl });
  }
  const checkoutUrl = prefill ? businessUrl(username, { order: 1, bag: 1, prefill }) : null;

  return toolResult({
    valid: !soldOut,
    business_name: name(user.name),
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
    total_before_tip_text: money(priced.subtotalCents + priced.taxCents),
    platform_buyer_fee_text: money(0),
    fee_note: 'No platform fee is added for the buyer.',
    warnings,
    checkout_url: checkoutUrl,
    next_step: checkoutUrl
      ? 'Share checkout_url with the user so they can review their bag and complete payment directly on Pantopus.'
      : 'Fix the lines in warnings and call build_order_handoff again; no checkout link was made for this bag.',
  }, checkoutUrl
    ? `Bag priced at ${money(priced.subtotalCents + priced.taxCents)} before any tip (${priced.lines.length} line${priced.lines.length === 1 ? '' : 's'}). Share checkout_url: the person reviews the bag and pays on Pantopus themselves. Nothing has been ordered or charged.${warnings.length ? ` ${warnings.length} warning${warnings.length === 1 ? '' : 's'} in structuredContent.` : ''}`
    : 'Some of this bag is sold out, so no checkout link was made. See warnings in structuredContent.');
}

module.exports = {
  name: 'build_order_handoff',
  title: 'Build an order handoff link',
  description: "Validate and server-price a pickup bag for a business, returning exact subtotal, tax and total and a checkout URL that opens the bag on Pantopus so the person reviews it and pays there themselves. Item ids and modifier option ids come from get_business_storefront. This tool places no order and charges nobody.",
  inputSchema,
  cache: 'no-store',
  run,
};
