'use strict';

/**
 * Everything a page's JSON-LD sells (schema.org), for the importer: menus with their sections, offer catalogs, products,
 * services, courses and coming events, each with its category, price, length and picture. The website reader's own
 * reading (services/businessEnrichment/jsonLd.js) keeps six names for a profile; this keeps the whole catalog.
 */

const { parseBlock } = require('../businessEnrichment/jsonLd');
const { htmlText: plain, parseDuration, dollars } = require('./normalize');

const MAX_DEPTH = 12;
const MAX_NODES = 6000;
const asArray = (value) => (Array.isArray(value) ? value : value === undefined || value === null ? [] : [value]);
const bare = (type) => String(type || '').replace(/^https?:\/\/schema\.org\//i, '').replace(/^schema:/i, '').trim();
const typesOf = (node) => asArray(node?.['@type']).map(bare);
const KINDS = [
  [/^(Menu|MenuSection)$/, null], [/^MenuItem$/, 'menu_item'], [/^(Course|CourseInstance)$/, 'class'],
  [/Event$/, 'event'], [/^(Product|ProductGroup|IndividualProduct|ProductModel|SomeProducts|Vehicle|Book)$/, 'product'],
  [/Service$/, 'service'],
];
const kindOfTypes = (types) => KINDS.find(([re, kind]) => kind && types.some((t) => re.test(t)))?.[1] || null;
const number = (value) => {
  const n = typeof value === 'number' ? value : parseFloat(String(value ?? '').replace(/[$,\s]/g, ''));
  return Number.isFinite(n) && n >= 0 && n < 100000 ? Math.round(n * 100) : null;
};

/** The price in US dollars an offer (or several) states. A starting price ("minPrice" alone) is not one price. */
function priceOf(offers, resolve) {
  const none = { price_cents: null, price_max_cents: null, price_unit: null, from: null, foreign: false };
  const lows = [];
  const highs = [];
  let from = null;
  let unit = null;
  let foreign = false;
  for (const raw of asArray(offers).slice(0, 60)) {
    const offer = resolve(raw);
    if (!offer || typeof offer !== 'object') continue;
    const spec = resolve(asArray(offer.priceSpecification)[0]) || {};
    const currency = String(offer.priceCurrency || spec.priceCurrency || 'USD').toUpperCase();
    if (currency !== 'USD' && currency !== '$') { foreign = true; continue; }
    const one = number(offer.price ?? spec.price);
    const low = number(offer.lowPrice ?? spec.minPrice);
    const high = number(offer.highPrice ?? spec.maxPrice);
    if (one !== null) { lows.push(one); highs.push(one); } else if (low !== null && high !== null) { lows.push(low); highs.push(high); } else if (low !== null) from = `From ${dollars(low)}`;
    unit ||= plain(spec.unitText, 30);
  }
  if (!lows.length) return { ...none, from, foreign };
  const low = Math.min(...lows);
  const high = Math.max(...highs);
  return { price_cents: low, price_max_cents: high > low ? high : null, price_unit: unit, from: null, foreign };
}

function imageOf(value, base) {
  for (const image of asArray(value)) {
    const href = typeof image === 'string' ? image : image?.url || image?.contentUrl;
    if (typeof href !== 'string') continue;
    try { const url = new URL(href, base); if (/^https?:$/.test(url.protocol)) return url.href; } catch { /* next */ }
  }
  return null;
}

/**
 * @param {string[]} blocks  the page's ld+json texts
 * @param {{ base: string, today: string }} options
 * @returns {{ lines: object[], foreign: boolean }}  raw lines for normalize.buildJob
 */
function readCatalog(blocks, { base, today }) {
  const parsed = blocks.map(parseBlock).filter((block) => block !== null);
  const byId = new Map();
  let count = 0;
  const index = (value, depth) => {
    if (!value || typeof value !== 'object' || depth > MAX_DEPTH || (count += 1) > MAX_NODES) return;
    if (!Array.isArray(value) && value['@type'] && typeof value['@id'] === 'string' && !byId.has(value['@id'])) byId.set(value['@id'], value);
    for (const child of Object.values(value)) index(child, depth + 1);
  };
  parsed.forEach((block) => index(block, 0));
  const resolve = (value) => (value && typeof value === 'object' && !Array.isArray(value) && value['@id'] && !value['@type']
    && byId.get(value['@id'])) || value;

  const lines = [];
  const done = new Set();
  let foreign = false;
  let steps = 0;

  const push = (thing, kind, category, offers) => {
    const name = plain(thing.name, 200);
    if (!name) return;
    const price = priceOf(offers, resolve);
    foreign ||= price.foreign;
    const stock = asArray(offers).map((o) => String(resolve(o)?.availability || '')).filter(Boolean);
    lines.push({
      name, kind, category: plain(typeof thing.category === 'string' ? thing.category.split(/\s*[>/]\s*/).pop() : null, 100) || category,
      description: plain(thing.description, 2000),
      price_cents: price.price_cents, price_max_cents: price.price_max_cents, price_unit: price.price_unit, from: price.from,
      duration_minutes: kind === 'service' || kind === 'class' ? parseDuration(asArray(thing.duration || thing.timeRequired || thing.courseWorkload)[0]) : null,
      image_url: imageOf(thing.image, base),
      in_stock: !stock.length || stock.some((s) => !/OutOfStock|SoldOut|Discontinued/i.test(s)),
      modifiers: [],
    });
  };

  // Walks whatever can hold things for sale; `category` is the nearest section or catalog name above.
  const walk = (raw, category, depth, offer = null) => {
    const node = resolve(raw);
    if (Array.isArray(node)) { node.forEach((child) => walk(child, category, depth, offer)); return; }
    if (!node || typeof node !== 'object' || depth > MAX_DEPTH || (steps += 1) > MAX_NODES || done.has(node)) return;
    const types = typesOf(node);
    const name = plain(node.name, 100);
    if (types.includes('Offer') || types.includes('AggregateOffer')) {
      done.add(node);
      const thing = resolve(node.itemOffered);
      if (thing && typeof thing === 'object') asArray(thing).forEach((t) => walk(t, category, depth + 1, node));
      // An offer with a name and nothing else behind it is the thing itself.
      else if (name) push(node, null, category, [node]);
      return;
    }
    if (types.includes('ListItem') && node.item) { done.add(node); walk(node.item, category, depth + 1, offer); return; }
    if (types.some((t) => /^(Menu|MenuSection|OfferCatalog)$/.test(t))) {
      done.add(node);
      const own = types.includes('Menu') ? category : name || category;
      for (const key of ['hasMenuSection', 'hasMenuItem', 'itemListElement', 'itemOffered']) walk(node[key] ?? null, own, depth + 1);
      return;
    }
    const kind = kindOfTypes(types);
    if (kind && name) {
      done.add(node);
      const past = kind === 'event' && typeof node.startDate === 'string' && (node.endDate || node.startDate).slice(0, 10) < today;
      const inner = resolve(node.hasOfferCatalog);
      if (inner && typeof inner === 'object') walk(inner, name, depth + 1);
      else if (!past) push(node, kind, category, offer ? [offer, ...asArray(node.offers)] : node.offers);
      return;
    }
    for (const [key, child] of Object.entries(node)) {
      if (child && typeof child === 'object' && !/^(review|aggregateRating|address|geo|author|publisher|isPartOf|breadcrumb|isRelatedTo|isSimilarTo|location|organizer|performer)$/.test(key)) {
        walk(child, category, depth + 1);
      }
    }
  };
  parsed.forEach((block) => walk(block, null, 0));
  return { lines, foreign };
}

module.exports = { readCatalog };
