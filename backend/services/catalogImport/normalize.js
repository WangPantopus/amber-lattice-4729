'use strict';

/**
 * The importer's item rules, the same for every lane: one shape for what was read (docs: Wave D wire contract §4.1),
 * prices only as they are printed, choices as modifiers whose option ids are unique across the item, and how an item
 * can be sold (its mode). The publish step uses the same rules on what the owner sends back.
 */

const { Parser } = require('htmlparser2');
const { CATALOG_ITEM_KINDS } = require('../businessEnrichment/aiDraft');
const { ASKABLE_KINDS } = require('../quotes/askForQuote');
const { groupOfCode } = require('../businessCatalog/groups');

const MAX_ITEMS = 500;
const MAX_CATEGORIES = 60;
const MAX_NAME = 200;
const MAX_CATEGORY_NAME = 100;
// Longer ones are cut on import; the whole review travels back in one 1 MB request (middleware/bodyLimits.js).
const MAX_DESCRIPTION = 600;
const MAX_PRICE_UNIT = 30;
const MAX_PRICE_CENTS = 10_000_000;
const MAX_GROUPS = 8;
const MAX_OPTIONS = 20;
// Objects and arrays one publish request may hold is 10,000; the choices of one import stay well inside it.
const MAX_OPTIONS_PER_JOB = 5000;
const MIN_ORDER_CENTS = 100;
const BUSINESS_KINDS = ['food', 'retail', 'salon', 'home_service', 'fitness', 'other'];
const BOOKED_KINDS = new Set(['service', 'class', 'rental']);
const ORDERED_KINDS = new Set(['product', 'menu_item']);

/** Plain text of a name or description that may hold HTML or entities ("Caf&eacute; &#8211; <b>large</b>"), or null. */
function htmlText(value, max = 20_000) {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  let text = String(value).slice(0, 200_000);
  if (/[<&]/.test(text)) {
    let out = '';
    const parser = new Parser({
      ontext(chunk) { out += chunk; },
      onopentagname(name) { if (!/^(b|i|em|strong|span|sup|sub|a|u|small|mark)$/.test(name)) out += ' '; },
    }, { decodeEntities: true });
    parser.end(text);
    text = out;
  }
  // Control, zero-width and direction characters never reach a page or a model.
  // eslint-disable-next-line no-control-regex
  text = text.replace(/[\u0000-\u0008\u000b-\u001f\u007f\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/g, ' ').replace(/\s+/g, ' ').trim();
  return text ? text.slice(0, max) : null;
}

const cut = (text, max) => {
  if (!text || text.length <= max) return text || null;
  const short = text.slice(0, max - 1);
  const space = short.lastIndexOf(' ');
  return `${short.slice(0, space > max * 0.6 ? space : undefined).trimEnd()}…`;
};
/** Plain text of at most `max` characters, cut at a word, or null. */
const cleanText = (value, max) => cut(htmlText(value), max);

/** "Iced Latté  (16 oz)" → "iced latte 16 oz": how two names are compared. */
function nameKey(value) {
  return String(value || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').trim();
}

// ── Prices ───────────────────────────────────────────────────

const NUMBER = '(\\d{1,3}(?:,\\d{3})+(?:\\.\\d{1,2})?|\\d+(?:[.,]\\d{1,2})?|\\.\\d{2})';
// "12-18", "$12 to $18", and two prices side by side ("5 / 7", a small and a large).
const RANGE = new RegExp(`^\\$?\\s*${NUMBER}\\s*(?:-|–|—|to|\\/)\\s*\\$?\\s*${NUMBER}(?![\\d.,]*[\\d%])`, 'i');
const ONE = new RegExp(`^\\$?\\s*${NUMBER}(?![\\d.,]*[\\d%]|\\s*%)`);
const FROM = /^(?:from|starting(?:\s+(?:at|from))?|starts\s+at|as\s+low\s+as|min(?:imum)?)\b[\s:]*/i;
const AND_UP = /^\s*(?:\+|and\s+up|&\s*up|or\s+more)/i;
const UNIT = /^\s*(?:\/|per\s+|an?\s+|each\b)?\s*(hours?|hrs?|days?|weeks?|months?|years?|lbs?|pounds?|oz|ounces?|doz(?:en)?|sq\.?\s?ft|square\s+(?:foot|feet)|persons?|people|guests?|visits?|sessions?|nights?|each|ea|pp|pair|yards?|rooms?|windows?|miles?)\b\.?/i;
const UNIT_WORD = {
  hr: 'hour', hrs: 'hour', hours: 'hour', days: 'day', weeks: 'week', months: 'month', years: 'year', lbs: 'lb', pound: 'lb',
  pounds: 'lb', ounce: 'oz', ounces: 'oz', doz: 'dozen', 'sq ft': 'sq ft', 'sq. ft': 'sq ft', sqft: 'sq ft', 'square foot': 'sq ft',
  'square feet': 'sq ft', persons: 'person', people: 'person', pp: 'person', guests: 'guest', visits: 'visit', sessions: 'session',
  nights: 'night', yards: 'yard', rooms: 'room', windows: 'window', miles: 'mile',
};

function toCents(text) {
  const raw = String(text).replace(/,(\d{3})(?!\d)/g, '$1').replace(/,(\d{1,2})$/, '.$1');
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 0) return null;
  const cents = Math.round(value * 100);
  return cents <= MAX_PRICE_CENTS ? cents : null;
}

/**
 * What a printed price says: "$12.50", "12", "12–18", "$45/hr", "From $45".
 * @returns {{ price_cents: number|null, price_max_cents: number|null, price_unit: string|null, from: string|null }}
 *   `from`: the words "From $45" for a starting price, which is not one price, so price_cents stays null.
 */
function parsePrice(value) {
  const none = { price_cents: null, price_max_cents: null, price_unit: null, from: null };
  if (typeof value === 'number') {
    const cents = toCents(value.toFixed(2));
    return cents === null ? none : { ...none, price_cents: cents };
  }
  let text = htmlText(value, 80);
  if (!text) return none;
  // Another currency's amount is never read as dollars.
  if (/[€£¥₹₩₽]|\b(?:CA|AU|NZ|HK|MX)\$|\b(?:CAD|EUR|GBP|AUD|NZD|MXN|JPY|INR|CNY|CHF)\b/i.test(text)) return none;
  text = text.replace(/\bUSD\b|\bUS\$/gi, '$').replace(/^\$\s*\$/, '$').trim();
  if (/^(?:free|no charge|complimentary)$/i.test(text)) return { ...none, price_cents: 0 };
  const starting = FROM.test(text);
  if (starting) text = text.replace(FROM, '');
  const range = RANGE.exec(text);
  const one = range ? null : ONE.exec(text);
  if (!range && !one) return none;
  const low = toCents((range || one)[1]);
  const high = range ? toCents(range[2]) : null;
  if (low === null) return none;
  const rest = text.slice((range || one)[0].length);
  const unitWord = UNIT.exec(rest)?.[1]?.toLowerCase().replace(/\s+/g, ' ') || null;
  const unit = unitWord && !/^(each|ea)$/.test(unitWord) ? UNIT_WORD[unitWord] || unitWord : null;
  if (!range && (starting || AND_UP.test(rest))) {
    return { ...none, from: `From ${dollars(low)}${unit ? ` per ${unit}` : ''}` };
  }
  if (range && high !== null && high > low) return { price_cents: low, price_max_cents: high, price_unit: unit, from: null };
  return { price_cents: low, price_max_cents: null, price_unit: unit, from: null };
}

function dollars(cents) {
  return `$${(cents / 100).toLocaleString('en-US', { minimumFractionDigits: cents % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;
}

/** Minutes a person reads in "45 min", "1.5 hours", "1h 30m", "90", "PT1H30M"; null when there are none (or over a day). */
function parseDuration(value) {
  if (value === null || value === undefined) return null;
  const text = String(value).trim().toLowerCase();
  let minutes = null;
  const iso = /^p(?:(\d+)d)?(?:t(?:(\d+)h)?(?:(\d+)m)?(?:\d+s)?)?$/.exec(text);
  if (iso) minutes = (Number(iso[1]) || 0) * 1440 + (Number(iso[2]) || 0) * 60 + (Number(iso[3]) || 0);
  else if (/^\d+$/.test(text)) minutes = Number(text);
  else {
    const hours = /(\d+(?:\.\d+)?)\s*-?\s*(?:h|hr|hrs|hour|hours)\b/.exec(text) || /(\d+(?:\.\d+)?)h(?=\s*\d)/.exec(text);
    const mins = /(\d+)\s*-?\s*(?:m|min|mins|minute|minutes)\b/.exec(text);
    const clock = /^(\d{1,2}):(\d{2})$/.exec(text);
    if (clock) minutes = Number(clock[1]) * 60 + Number(clock[2]);
    else if (hours || mins) minutes = Math.round(Number(hours?.[1] || 0) * 60) + Number(mins?.[1] || 0);
  }
  return Number.isInteger(minutes) && minutes >= 5 && minutes <= 1440 ? minutes : null;
}

// ── Kind and mode ────────────────────────────────────────────

const KIND_WORDS = [
  ['menu_item', /^(menu[\s_-]?item|food|drink|beverage|dish|prepared food.*|food_and_bev)$/i],
  ['service', /^(service|services|appointment|appointments_service|labor|labour|treatment)$/i],
  ['class', /^(class|classes|course|workshop|lesson)$/i],
  ['rental', /^(rental|rentals|rent)$/i],
  ['membership', /^(membership|subscription)$/i],
  ['donation', /^(donation)$/i],
  ['event', /^(event|ticket)$/i],
  ['product', /^(product|regular|physical|simple|variable|goods|retail|merchandise|item)$/i],
];
/** A catalog kind for a file's or a site's own word, or null. */
function kindOf(word) {
  const text = String(word || '').trim();
  if (CATALOG_ITEM_KINDS.includes(text.toLowerCase())) return text.toLowerCase();
  return KIND_WORDS.find(([, re]) => re.test(text))?.[0] || null;
}

const GROUP_KIND = {
  food_drink: 'food', coffee: 'food', shops: 'retail', groceries: 'retail', home_services: 'home_service', beauty: 'salon',
  fitness: 'fitness',
};
/** What sort of business this is (the importer's own short list), from its type and categories. */
function businessKindOf(profile) {
  if (profile?.business_type === 'home_service') return 'home_service';
  const groups = (Array.isArray(profile?.categories) ? profile.categories : []).map((c) => groupOfCode(c));
  return groups.map((g) => GROUP_KIND[g]).find(Boolean) || 'other';
}
/** The kind an item has when nothing says: a menu item at a café, a service at a salon, a product in a shop. */
function defaultKind(businessKind, { duration = null, name = '', category = '' } = {}) {
  if (/\b(class|workshop|lesson)\b/i.test(name) || (businessKind !== 'food' && /\bcourse\b/i.test(name))) return 'class';
  if (duration) return businessKind === 'fitness' ? 'class' : 'service';
  if (/\b(goods|merch(andise)?|apparel|clothing|gifts?|candles?|bags?|mugs?|books?|retail|products?|soap|skin ?care|hair ?care)\b/i.test(category || '')) return 'product';
  return { food: 'menu_item', salon: 'service', home_service: 'service', fitness: 'class' }[businessKind] || 'product';
}

/** True when a customer can be charged this price for one of it: one amount, not a range. */
const onePrice = (item) => Number.isInteger(item.price_cents) && !(item.price_max_cents > item.price_cents);
/** True when the item has sizes or colors we couldn't bring over, and nobody has added any: a customer couldn't say which. */
const missesChoices = (item) => item.choices_left_out === true && !item.modifiers?.length;
/** True when the item can be put in a bag. */
const canOrder = (item) => ORDERED_KINDS.has(item.kind) && onePrice(item) && item.price_cents >= MIN_ORDER_CENTS && !missesChoices(item);
/** True when the item can be booked online with its own length. */
const canBook = (item) => BOOKED_KINDS.has(item.kind) && Number.isInteger(item.duration_minutes)
  && item.duration_minutes >= 5 && item.duration_minutes <= 1440;

/** How customers buy it, by the rule publishing uses. */
function modeOf(item) {
  if (canOrder(item)) return 'order_pickup';
  if (canBook(item)) return 'book_online';
  return ASKABLE_KINDS.includes(item.kind) ? 'ask_quote' : 'display_only';
}

// ── Choices ──────────────────────────────────────────────────

const idFrom = (text, fallback) => nameKey(text).replace(/ /g, '_').slice(0, 40).replace(/_+$/, '') || fallback;
function freeId(wanted, taken) {
  let id = wanted;
  for (let n = 2; taken.has(id); n += 1) id = `${wanted.slice(0, 36)}_${n}`;
  taken.add(id);
  return id;
}

/**
 * Modifier groups in the catalog's shape. Ids sent are kept when they are free; option ids are unique across the whole
 * item, because an order names its choices in one flat list.
 */
function cleanModifiers(groups) {
  const groupIds = new Set();
  const optionIds = new Set();
  const out = [];
  for (const group of (Array.isArray(groups) ? groups : []).slice(0, MAX_GROUPS)) {
    const name = cleanText(group?.name, 60);
    const options = [];
    const seen = new Set();
    for (const option of (Array.isArray(group?.options) ? group.options : []).slice(0, MAX_OPTIONS)) {
      const label = cleanText(option?.name, 80);
      if (!label || seen.has(nameKey(label) || label)) continue;
      seen.add(nameKey(label) || label);
      const delta = Number.isInteger(option.price_delta_cents) ? option.price_delta_cents : 0;
      if (delta < 0 || delta > MAX_PRICE_CENTS) continue;
      options.push({ id: freeId(idFrom(option.id || label, 'option'), optionIds), name: label, price_delta_cents: delta });
    }
    if (!name || !options.length) continue;
    const required = group.required === true;
    const most = Number.isInteger(group.max_select) ? group.max_select : 1;
    out.push({
      id: freeId(idFrom(group.id || name, 'choice'), groupIds), name, required,
      max_select: Math.min(Math.max(most, 1), options.length), options,
    });
  }
  return out;
}

/**
 * A shop's variants as choices: price of each variant = the item's price + its options' extras. When the prices don't
 * add up that way, or some combinations aren't sold, every variant becomes one option of a single choice, so a customer
 * can only pick what exists at the price it has.
 * @param {{ options: string[], cents: number|null, available: boolean }[]} variants  option values, in `names` order
 * @param {string[]} names  the options' names ("Size", "Color")
 * @returns {{ price_cents: number|null, price_max_cents: number|null, modifiers: object[], in_stock: boolean, choices_left_out?: true }}
 *   `choices_left_out`: there is something to choose that doesn't fit, so the item can't be ordered as it is
 */
function fromVariants(variants, names) {
  const inStock = variants.some((v) => v.available);
  const sold = inStock ? variants.filter((v) => v.available) : variants;
  const prices = sold.map((v) => v.cents).filter((c) => c !== null);
  if (!prices.length) return { price_cents: null, price_max_cents: null, modifiers: [], in_stock: inStock };
  const low = Math.min(...prices);
  const high = Math.max(...prices);
  if (sold.length === 1) return { price_cents: low, price_max_cents: null, modifiers: [], in_stock: inStock };
  const range = { price_cents: low, price_max_cents: high > low ? high : null, modifiers: [], in_stock: inStock, choices_left_out: true };
  if (prices.length !== sold.length) return range;

  const dims = names.map((name, i) => ({ name, values: [...new Set(sold.map((v) => v.options[i]).filter(Boolean))] }))
    .map((dim, i) => ({ ...dim, i })).filter((dim) => dim.values.length > 1);
  const combos = dims.reduce((n, dim) => n * dim.values.length, 1);
  if (dims.length && combos === sold.length && dims.every((dim) => dim.values.length <= MAX_OPTIONS)) {
    const extra = (dim, value) => Math.min(...sold.filter((v) => v.options[dim.i] === value).map((v) => v.cents)) - low;
    const extras = dims.map((dim) => new Map(dim.values.map((value) => [value, extra(dim, value)])));
    if (sold.every((v) => low + dims.reduce((sum, dim, n) => sum + extras[n].get(v.options[dim.i]), 0) === v.cents)) {
      return {
        price_cents: low, price_max_cents: null, in_stock: inStock,
        modifiers: cleanModifiers(dims.map((dim, n) => ({
          name: dim.name || 'Option', required: true, max_select: 1,
          options: dim.values.map((value) => ({ name: value, price_delta_cents: extras[n].get(value) })),
        }))),
      };
    }
  }
  if (sold.length > MAX_OPTIONS) return range;
  const modifiers = cleanModifiers([{
    name: dims.length === 1 ? dims[0].name || 'Option' : 'Options', required: true, max_select: 1,
    options: sold.map((v) => ({ name: v.options.filter(Boolean).join(' / '), price_delta_cents: v.cents - low })),
  }]);
  // Two variants with the same label can't be told apart: the price stays a range and nothing is guessed.
  if ((modifiers[0]?.options.length || 0) !== sold.length) return range;
  return { price_cents: low, price_max_cents: null, modifiers, in_stock: inStock };
}

/**
 * Lines read from several pages or photos: a thing that two of them show is kept once, where it was first seen, with
 * its price, category and picture when either has them. The same name at another price stays another thing.
 */
function mergeLines(lines) {
  const kept = new Map();
  for (const line of lines) {
    const key = nameKey(line.name);
    const before = kept.get(key) || [];
    const at = before.findIndex((other) => other.price_cents === line.price_cents || other.price_cents === null || line.price_cents === null);
    if (at === -1) before.push(line);
    else {
      const other = before[at];
      const [full, rest] = other.price_cents === null && line.price_cents !== null ? [line, other] : [other, line];
      before[at] = { ...full, category: other.category || line.category, description: full.description || rest.description, image_url: full.image_url || rest.image_url };
    }
    kept.set(key, before);
  }
  return [...kept.values()].flat();
}

// ── The job's items ──────────────────────────────────────────

const httpUrl = (value) => {
  try {
    const url = new URL(String(value || ''));
    return /^https?:$/.test(url.protocol) && url.href.length <= 2048 ? url.href : null;
  } catch { return null; }
};
const inCents = (value) => (Number.isInteger(value) && value >= 0 && value <= MAX_PRICE_CENTS ? value : null);

/**
 * What a lane read, as a job's categories and items. Lines without a name go, a line said twice is kept once, and the
 * rest get their ids, mode and starting checkbox.
 * @param {object[]} raw   { name, category, description, kind, price_cents, price_max_cents, price_unit, from,
 *   duration_minutes, modifiers, image_url, in_stock, ref, selected, confidence }
 * @param {{ businessKind: string, confidence: 'exact'|'ai_extracted' }} options
 * @returns {{ categories: object[], items: object[], truncated: boolean }}  An item's `ref` ("shopify:123") stays in the
 *   stored job and never goes to a client.
 */
function buildJob(raw, { businessKind, confidence }) {
  const categories = new Map();
  const seen = new Set();
  const items = [];
  let optionsLeft = MAX_OPTIONS_PER_JOB;
  let truncated = false;
  for (const line of raw) {
    const name = cleanText(line.name, MAX_NAME);
    if (!name || !nameKey(name)) continue;
    const categoryName = cleanText(line.category, MAX_CATEGORY_NAME);
    const duration = Number.isInteger(line.duration_minutes) && line.duration_minutes >= 5 && line.duration_minutes <= 1440
      ? line.duration_minutes : null;
    const kind = kindOf(line.kind) || defaultKind(businessKind, { duration, name, category: categoryName });
    const price = kind === 'donation' ? null : inCents(line.price_cents);
    const most = price === null ? null : inCents(line.price_max_cents);
    const key = `${nameKey(categoryName)}|${nameKey(name)}`;
    if (seen.has(key)) continue;
    if (items.length >= MAX_ITEMS) { truncated = true; break; }
    seen.add(key);

    let categoryId = null;
    const categoryKey = nameKey(categoryName);
    if (categoryKey) {
      if (!categories.has(categoryKey) && categories.size < MAX_CATEGORIES) {
        categories.set(categoryKey, { temp_id: `cat_${categories.size + 1}`, name: categoryName, sort_order: categories.size });
      }
      categoryId = categories.get(categoryKey)?.temp_id || null;
    }
    let modifiers = cleanModifiers(line.modifiers);
    const options = modifiers.reduce((n, group) => n + group.options.length, 0);
    const noRoom = options > optionsLeft;
    if (noRoom) modifiers = [];
    else optionsLeft -= options;
    const description = [line.from, htmlText(line.description)].filter(Boolean).join('. ');
    const item = {
      temp_id: `item_${items.length + 1}`,
      selected: line.selected !== false && !(price === 0 && ORDERED_KINDS.has(kind)),
      category_temp_id: categoryId,
      name,
      description: cleanText(description, MAX_DESCRIPTION),
      kind,
      price_cents: price,
      price_max_cents: most !== null && most > price ? most : null,
      price_unit: cleanText(line.price_unit, MAX_PRICE_UNIT),
      duration_minutes: duration,
      modifiers,
      source_image_url: httpUrl(line.image_url),
      suggested_mode: 'display_only',
      duplicate_of_item_id: null,
      confidence: line.confidence || confidence,
      in_stock: line.in_stock !== false,
      ref: typeof line.ref === 'string' ? line.ref.slice(0, 120) : null,
      ...((noRoom && !line.modifiers.every((group) => !group.required)) || (line.choices_left_out && !modifiers.length) ? { choices_left_out: true } : {}),
    };
    item.suggested_mode = modeOf(item);
    items.push(item);
  }
  return { categories: [...categories.values()], items, truncated };
}

module.exports = {
  MAX_ITEMS, MAX_CATEGORIES, MAX_NAME, MAX_CATEGORY_NAME, MAX_PRICE_CENTS, MAX_GROUPS, MAX_OPTIONS, BUSINESS_KINDS, CATALOG_ITEM_KINDS,
  htmlText, cleanText, nameKey, parsePrice, parseDuration, kindOf, businessKindOf, defaultKind, missesChoices, canOrder, canBook, modeOf,
  cleanModifiers, fromVariants, mergeLines, buildJob, httpUrl, dollars,
};
