'use strict';

/**
 * The public product feeds two shop platforms serve on every storefront: Shopify's /products.json and WooCommerce's
 * Store API. Exact names, prices, choices and pictures, no AI. Both answer null when the site isn't that platform.
 */

const { fromVariants, cleanModifiers, htmlText: plain } = require('./normalize');
const { orNull } = require('./site');

const PAGE_SIZE = 250;
const MAX_SHOPIFY_PAGES = 2;
const MAX_COLLECTIONS = 12;
const WOO_PAGE_SIZE = 100;
const MAX_WOO_PAGES = 5;

const cents = (value) => {
  const n = Number(value);
  return value !== null && value !== '' && value !== undefined && Number.isFinite(n) && n >= 0 ? Math.round(n * 100) : null;
};
const at = (url, path) => new URL(path, url.origin);
const GENERIC_COLLECTION = /^(all|all-products|frontpage|home-?page|featured.*|best-?sellers?|new.*|sale|shop(-all)?|products)$/i;

/** Which collection each product is in, for a shop that leaves its product types empty. */
async function shopifyCollections(site, home, signal) {
  const list = await orNull(site.json(at(home, '/collections.json?limit=250'), home), signal);
  const collections = (Array.isArray(list?.collections) ? list.collections : [])
    .filter((c) => c?.handle && c.title && !GENERIC_COLLECTION.test(c.handle) && c.products_count !== 0).slice(0, MAX_COLLECTIONS);
  const names = new Map();
  for (let i = 0; i < collections.length; i += 3) {
    const pages = await Promise.all(collections.slice(i, i + 3).map((c) => orNull(
      site.json(at(home, `/collections/${encodeURIComponent(c.handle)}/products.json?limit=${PAGE_SIZE}`), home), signal,
    )));
    pages.forEach((page, n) => {
      for (const product of Array.isArray(page?.products) ? page.products : []) {
        if (!names.has(product.id)) names.set(product.id, collections[i + n].title);
      }
    });
  }
  return names;
}

/**
 * @returns {Promise<{ platform: 'shopify', lines: object[], foreign: boolean, truncated: boolean }|null>}
 */
async function readShopify(site, home, { signal, currency }) {
  // A collection the owner pasted is read as that collection; anything else, as the whole shop.
  const collection = /^\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?collections\/([^/]+)\/?$/i.exec(home.pathname)?.[1];
  const base = collection && !GENERIC_COLLECTION.test(collection) ? `/collections/${collection}/products.json` : '/products.json';
  const products = [];
  let truncated = false;
  for (let page = 1; page <= MAX_SHOPIFY_PAGES; page += 1) {
    const path = `${base}?limit=${PAGE_SIZE}${page > 1 ? `&page=${page}` : ''}`;
    const answer = await orNull(site.json(at(home, path), home), signal);
    const found = Array.isArray(answer?.products) ? answer.products.filter((p) => p && p.title && Array.isArray(p.variants)) : null;
    if (!found) break;
    products.push(...found);
    if (found.length < PAGE_SIZE) break;
    truncated = page === MAX_SHOPIFY_PAGES;
  }
  if (!products.length) return null;
  const foreign = Boolean(currency) && currency !== 'USD';
  const typed = products.filter((p) => plain(p.product_type)).length;
  const collections = typed * 2 >= products.length ? new Map() : await shopifyCollections(site, home, signal);
  const lines = products.map((product) => {
    const names = (Array.isArray(product.options) ? product.options : []).map((o) => plain(typeof o === 'string' ? o : o?.name, 60) || 'Option');
    const variants = product.variants.slice(0, 250).map((variant) => ({
      options: [variant.option1, variant.option2, variant.option3].slice(0, Math.max(names.length, 1))
        .map((value) => (value && !/^default title$/i.test(value) ? plain(String(value), 80) : null)),
      cents: foreign ? null : cents(variant.price),
      available: variant.available !== false,
    }));
    const image = (Array.isArray(product.images) ? product.images : [])[0];
    return {
      ref: `shopify:${product.id}`,
      name: product.title,
      category: plain(product.product_type) || collections.get(product.id) || null,
      description: product.body_html,
      ...fromVariants(variants, names),
      image_url: typeof image === 'string' ? image : image?.src || null,
      // A gift card is sold by the shop's own checkout.
      selected: !/gift card/i.test(`${product.product_type} ${product.title}`),
    };
  });
  return { platform: 'shopify', lines, foreign, truncated };
}

/**
 * @returns {Promise<{ platform: 'woocommerce', lines: object[], foreign: boolean, truncated: boolean }|null>}
 */
async function readWooCommerce(site, home, { signal }) {
  const products = [];
  let truncated = false;
  for (let page = 1; page <= MAX_WOO_PAGES; page += 1) {
    const answer = await orNull(site.json(at(home, `/wp-json/wc/store/v1/products?per_page=${WOO_PAGE_SIZE}${page > 1 ? `&page=${page}` : ''}`), home), signal);
    const found = Array.isArray(answer) ? answer.filter((p) => p && p.name && p.prices) : null;
    if (!found) break;
    products.push(...found);
    if (found.length < WOO_PAGE_SIZE) break;
    truncated = page === MAX_WOO_PAGES;
  }
  if (!products.length) return null;
  let foreign = false;
  const lines = products.map((product) => {
    const { prices } = product;
    const digits = Number.isInteger(prices.currency_minor_unit) ? prices.currency_minor_unit : 2;
    const usd = String(prices.currency_code || 'USD').toUpperCase() === 'USD';
    if (!usd) foreign = true;
    const amount = (value) => {
      const n = value === null || value === undefined || value === '' ? NaN : Number(value);
      return usd && Number.isFinite(n) && n >= 0 ? Math.round((n / 10 ** digits) * 100) : null;
    };
    const low = amount(prices.price_range?.min_amount ?? prices.price);
    const high = amount(prices.price_range?.max_amount);
    // The feed gives a product's choices but not each choice's price: with one price for all, they are free choices;
    // with a range, the range stands.
    const choices = low !== null && !(high > low) ? (Array.isArray(product.attributes) ? product.attributes : [])
      .filter((a) => a?.has_variations && Array.isArray(a.terms))
      .map((a) => ({ name: a.name, required: true, max_select: 1, options: a.terms.map((t) => ({ name: t?.name, price_delta_cents: 0 })) })) : [];
    const free = low === 0 && !/^(simple|variable)$/.test(product.type || 'simple');
    return {
      ref: `woocommerce:${product.id}`,
      name: product.name,
      category: plain((Array.isArray(product.categories) ? product.categories : []).map((c) => c?.name).find((n) => n && !/^uncategori[sz]ed$/i.test(n))),
      description: product.short_description || product.description,
      price_cents: free ? null : low,
      price_max_cents: high,
      modifiers: cleanModifiers(choices),
      image_url: product.images?.[0]?.src || null,
      in_stock: product.is_in_stock !== false,
      selected: !/gift card/i.test(product.name),
    };
  });
  return { platform: 'woocommerce', lines, foreign, truncated };
}

module.exports = { readShopify, readWooCommerce };
