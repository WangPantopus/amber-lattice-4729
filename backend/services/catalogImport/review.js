'use strict';

/**
 * What the owner sends back from the review, checked and put together with what the import read (addendum I4): a key
 * left out keeps the import's value, null means none. Prices, choices and kinds go through the importer's own rules.
 *
 * A value the import read and the owner took out is remembered as `cleared`, so publishing over an item already in the
 * catalog takes it out there too. A value the import never had is not: that item keeps its own.
 */

const Joi = require('joi');
const { publicFileKey } = require('../s3Service');
const {
  MAX_ITEMS, MAX_NAME, MAX_CATEGORY_NAME, MAX_PRICE_CENTS, MAX_GROUPS, MAX_OPTIONS, CATALOG_ITEM_KINDS, htmlText, cleanModifiers, nameKey,
} = require('./normalize');
const { invalid } = require('./errors');

const cents = Joi.number().integer().min(0).max(MAX_PRICE_CENTS).allow(null);
const tempId = Joi.string().min(1).max(64);
const modifiers = Joi.array().max(MAX_GROUPS).items(Joi.object({
  id: Joi.string().max(64).allow('', null),
  name: Joi.string().trim().min(1).max(60).required(),
  required: Joi.boolean(),
  max_select: Joi.number().integer().min(1).max(MAX_OPTIONS),
  options: Joi.array().min(1).max(MAX_OPTIONS).required().items(Joi.object({
    id: Joi.string().max(64).allow('', null),
    name: Joi.string().trim().min(1).max(80).required(),
    price_delta_cents: Joi.number().integer().min(0).max(MAX_PRICE_CENTS),
  })),
}));
const schema = Joi.object({
  categories: Joi.array().max(200).required().items(Joi.object({
    temp_id: tempId.required(), name: Joi.string().trim().min(1).max(MAX_CATEGORY_NAME).required(), sort_order: Joi.number().integer().min(0),
  })),
  items: Joi.array().min(1).max(MAX_ITEMS).required().items(Joi.object({
    temp_id: tempId.required(),
    category_temp_id: tempId.allow(null),
    name: Joi.string().trim().min(1).max(MAX_NAME),
    description: Joi.string().max(5000).allow('', null),
    kind: Joi.string().valid(...CATALOG_ITEM_KINDS),
    price_cents: cents,
    price_max_cents: cents,
    price_unit: Joi.string().max(30).allow('', null),
    duration_minutes: Joi.number().integer().min(0).max(1440).allow(null),
    modifiers: modifiers.allow(null),
    source_image_url: Joi.string().max(2048).allow('', null),
    in_stock: Joi.boolean(),
    is_orderable: Joi.boolean(),
    enable_booking: Joi.boolean(),
  })),
  auto_enable_booking: Joi.boolean().default(false),
  enable_ordering_now: Joi.boolean().default(false),
  replace_duplicates: Joi.boolean().default(true),
});

const SENTENCES = {
  'any.required': 'is needed', 'string.empty': "can't be blank", 'string.max': 'is too long', 'array.max': 'has too many entries',
  'array.min': 'is empty', 'any.only': "isn't one of the choices",
};
const WORDS = {
  categories: 'The list of categories', items: 'The list of items', price_cents: 'That price', price_max_cents: 'That price', price_unit: 'The price unit',
  duration_minutes: 'That length', kind: 'That kind of item', name: 'A name', description: 'A description', modifiers: 'The choices', options: 'The choices',
  price_delta_cents: 'A choice’s price', max_select: 'A choice', source_image_url: 'That photo',
};
/** ['items', 3, 'name'] → "items[3].name" */
const fieldOf = (path) => path.reduce((text, part) => (typeof part === 'number' ? `${text}[${part}]` : text ? `${text}.${part}` : part), '');

const CLEARABLE = ['description', 'price_cents', 'duration_minutes', 'modifiers', 'category_temp_id', 'source_image_url'];
const isEmpty = (value) => value === null || value === undefined || value === '' || value === 0 || (Array.isArray(value) && !value.length);
/** The keys the owner emptied: sent as none, where the import had read something. A price of 0 is a price (free). */
const clearedIn = (sent, before) => new Set(CLEARABLE.filter((key) => sent[key] !== undefined
  && (key === 'price_cents' ? sent[key] === null && Number.isInteger(before?.[key]) : isEmpty(sent[key]) && !isEmpty(before?.[key]))));

/**
 * @param {object} job   the stored job
 * @param {object} body  the request
 * @returns {{ categories: object[], items: object[], options: object }}  each item complete, with `image` { url, hosted }
 *   or null, `imageRefused`, `cleared` (see above), and the import's `ref`, `image_read` and `duplicate_of_item_id`
 */
function readReview(job, body) {
  const { error, value } = schema.validate(body ?? {}, { abortEarly: true, stripUnknown: true });
  if (error) {
    const detail = error.details[0];
    const field = fieldOf(detail.path);
    const words = WORDS[detail.path.filter((part) => typeof part === 'string').pop()] || 'Something in there';
    throw invalid(field, `${words} ${SENTENCES[detail.type] || "isn't right"}. Check it and publish again.`);
  }
  const staged = new Map((job.extracted_items || []).map((item) => [item.temp_id, item]));
  const categories = new Map(value.categories.map((category, i) => [category.temp_id, { ...category, name: htmlText(category.name, MAX_CATEGORY_NAME), sort_order: category.sort_order ?? i }]));
  const ids = new Set();
  const items = value.items.map((sent, i) => {
    const before = staged.get(sent.temp_id);
    const at = (key) => `items[${i}].${key}`;
    if (ids.has(sent.temp_id)) throw invalid(at('temp_id'), 'The same line is in there twice.');
    ids.add(sent.temp_id);
    const pick = (key) => (sent[key] !== undefined ? sent[key] : before?.[key] ?? null);
    const name = htmlText(pick('name'), MAX_NAME);
    if (!name) throw invalid(at('name'), 'Every item needs a name.');
    const kind = pick('kind');
    if (!kind) throw invalid(at('kind'), `Say what ${name} is: a service, a product, a menu item or something else.`);
    const categoryId = sent.category_temp_id !== undefined ? sent.category_temp_id
      : categories.has(before?.category_temp_id) ? before.category_temp_id : null;
    if (categoryId !== null && !categories.has(categoryId)) throw invalid(at('category_temp_id'), `${name} is in a category that isn't in the list.`);
    // A donation never has a fixed price (the catalog's own rule).
    const price = kind === 'donation' ? null : pick('price_cents');
    // A price typed over a range, sent alone, is one price.
    const retyped = sent.price_cents !== undefined && sent.price_max_cents === undefined && sent.price_cents !== (before?.price_cents ?? null);
    const most = price === null || retyped ? null : pick('price_max_cents');
    const stagedImage = before?.source_image_url || null;
    const asked = sent.source_image_url === undefined ? stagedImage : sent.source_image_url || null;
    const hosted = asked && asked !== stagedImage && publicFileKey(asked) !== null;
    return {
      temp_id: sent.temp_id,
      category: categoryId === null ? null : categories.get(categoryId),
      name,
      description: htmlText(pick('description'), 5000),
      kind,
      price_cents: price,
      price_max_cents: most > price ? most : null,
      price_unit: price === null ? null : htmlText(pick('price_unit'), 30),
      duration_minutes: pick('duration_minutes') || null,
      modifiers: cleanModifiers(pick('modifiers')),
      in_stock: sent.in_stock ?? before?.in_stock ?? true,
      is_orderable: sent.is_orderable ?? true,
      enable_booking: sent.enable_booking ?? true,
      image: asked && (hosted || asked === stagedImage) ? { url: asked, hosted } : null,
      imageRefused: Boolean(asked) && !hosted && asked !== stagedImage,
      image_read: stagedImage,
      cleared: clearedIn(sent, before),
      ref: before?.ref || null,
      choices_left_out: before?.choices_left_out === true,
      duplicate_of_item_id: before?.duplicate_of_item_id || null,
    };
  });
  const used = new Set(items.map((item) => item.category && nameKey(item.category.name)));
  return {
    categories: [...categories.values()].filter((category) => used.has(nameKey(category.name))),
    items,
    options: { autoBook: value.auto_enable_booking, order: value.enable_ordering_now, replace: value.replace_duplicates },
  };
}

module.exports = { readReview };
