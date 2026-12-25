'use strict';

/**
 * Stripe Products (Wave D, pillar 3): a business that already takes payouts through Stripe can bring in the products
 * it keeps there with one tap. No sign-in and no token: the business's own payout account is read through Pantopus's
 * existing Stripe connection. Only active products with an active one-time price in US dollars come in.
 *
 * Available to a business once its payout account is ready (charges and payouts enabled).
 */

const { getStripeClient } = require('../../stripe/getStripeClient');
const { payoutAccountReady, isStripeFault } = require('../businessMoney/shared');
const { upstream, usdCents } = require('./shared');

const KEY = 'stripe_products';
const MAX_PAGES = 20;

/** The business's ready payout account ({ stripe_account_id, … }), or null. */
const accountOf = (businessUserId) => payoutAccountReady(businessUserId);

const oneTimeUsd = (price) => Boolean(price) && typeof price === 'object' && price.active !== false && price.type === 'one_time'
  && String(price.currency).toLowerCase() === 'usd' && Number.isInteger(price.unit_amount);

/** Every row of a list, up to MAX_PAGES pages: { rows, truncated } (truncated: there was more than was read). */
async function everyPage(read) {
  const rows = [];
  let after;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const answer = await read(after);
    rows.push(...(answer.data || []));
    if (!answer.has_more || !answer.data?.length) return { rows, truncated: false };
    after = answer.data[answer.data.length - 1].id;
  }
  return { rows, truncated: true };
}

/** The account's sellable products as a full snapshot for the sync engine. */
async function snapshot(stripeAccountId) {
  const stripe = getStripeClient();
  const on = { stripeAccount: stripeAccountId };
  try {
    const [{ rows: products, truncated: moreProducts }, { rows: prices, truncated: morePrices }] = await Promise.all([
      everyPage((after) => stripe.products.list({ active: true, limit: 100, expand: ['data.default_price'], ...(after ? { starting_after: after } : {}) }, on)),
      everyPage((after) => stripe.prices.list({ active: true, type: 'one_time', currency: 'usd', limit: 100, ...(after ? { starting_after: after } : {}) }, on)),
    ]);
    // A product's own default price when it is a one-time US dollar price; else its cheapest such price.
    const cheapest = new Map();
    for (const price of prices) {
      const productId = typeof price.product === 'string' ? price.product : price.product?.id;
      if (!productId || !oneTimeUsd(price)) continue;
      if (!cheapest.has(productId) || price.unit_amount < cheapest.get(productId).unit_amount) cheapest.set(productId, price);
    }
    const items = [];
    for (const product of products) {
      const price = oneTimeUsd(product.default_price) ? product.default_price : cheapest.get(product.id);
      if (!price) continue;
      items.push({
        external_id: String(product.id), external_variation_id: null,
        name: product.name, description: product.description || null,
        // Stripe calls every product a "service" unless told otherwise, so its type says nothing: the owner sets the kind.
        kind: 'product',
        price_cents: usdCents(price.unit_amount, 'USD'),
        category_external_id: null,
        image_url: Array.isArray(product.images) ? product.images[0] || null : null,
        modifiers: [], track_inventory: false, stock_quantity: null, in_stock: true,
        external_version: String(price.id),
      });
    }
    // An account with more products or prices than one sync reads is never taken to be "everything": nothing that
    // wasn't read is archived.
    // Stripe has no options and no stock count: what the business set for those is left alone.
    return { snapshot: { full: !moreProducts && !morePrices, knows: { modifiers: false, stock: false }, categories: [], items, removed: [] }, cursor: null };
  } catch (err) {
    if (isStripeFault(err)) throw upstream(KEY, err.type || 'stripe');
    throw err;
  }
}

module.exports = { key: KEY, usesOAuth: false, accountOf, snapshot };
