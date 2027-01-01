'use strict';

/**
 * Lane 2's spreadsheet: a CSV exported from Square, Shopify, Toast or Clover, or any sheet with a name column. The
 * dialect is read from the header row, so nobody picks one. Exact values only: a price that isn't one is left blank.
 */

const { parsePrice, parseDuration, fromVariants, kindOf, nameKey, htmlText } = require('./normalize');
const { failure, invalid } = require('./errors');

const MAX_BYTES = 5 * 1024 * 1024;
const MAX_ROWS = 500;
const MAX_COLUMNS = 400;
const MAX_CELL = 20_000;

function decode(bytes) {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return bytes.subarray(2).toString('utf16le');
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return Buffer.from(bytes.subarray(2, bytes.length - (bytes.length % 2))).swap16().toString('utf16le');
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch {
    // Excel on Windows still saves "CSV" in its own code page.
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

/** RFC 4180 rows: quoted cells may hold the delimiter, quotes ("") and line breaks. */
function rowsOf(text, delimiter) {
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  const endCell = () => { if (row.length < MAX_COLUMNS) row.push(cell.length > MAX_CELL ? cell.slice(0, MAX_CELL) : cell); cell = ''; };
  const endRow = () => { endCell(); if (row.some((c) => c.trim())) rows.push(row); row = []; };
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if (quoted) {
      if (c !== '"') cell += c;
      else if (text[i + 1] === '"') { cell += '"'; i += 1; } else quoted = false;
    } else if (c === '"' && !cell.trim()) { cell = ''; quoted = true; } else if (c === delimiter) endCell();
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i += 1; endRow(); } else cell += c;
    // One row past the most we take is enough to say it is too long.
    if (rows.length > MAX_ROWS + 20) break;
  }
  if (cell || row.length) endRow();
  return rows;
}

function delimiterOf(text) {
  const line = text.slice(0, 5000).split(/\r\n|\r|\n/).find((l) => l.trim()) || '';
  const outside = line.replace(/"[^"]*"/g, '');
  return [',', ';', '\t', '|'].map((d) => [d, outside.split(d).length]).sort((a, b) => b[1] - a[1])[0][0];
}

const COLUMNS = {
  name: ['item name', 'customer facing name', 'product name', 'service name', 'menu item', 'menu item name', 'title', 'name', 'item', 'product', 'service', 'display name'],
  category: ['category', 'categories', 'reporting category', 'category name', 'menu group', 'menu group name', 'group', 'group name', 'type', 'product type', 'product category', 'section', 'department', 'menu', 'labels'],
  description: ['description', 'body html', 'item description', 'product description', 'details', 'short description', 'online description'],
  price: ['price', 'base price', 'variant price', 'item price', 'unit price', 'regular price', 'retail price', 'amount', 'cost to customer', 'rate', 'fee', 'default price'],
  maxPrice: ['max price', 'price max', 'maximum price', 'price high', 'high price'],
  unit: ['price unit', 'unit', 'per', 'unit label', 'priced per', 'unit of measure'],
  kind: ['kind', 'item type', 'product kind', 'type of item', 'square online item type', 'sell as', 'type'],
  duration: ['duration', 'duration minutes', 'minutes', 'length', 'service duration', 'time', 'duration min', 'duration mins'],
  image: ['image url', 'image src', 'image', 'product image url', 'photo', 'photo url', 'picture', 'images'],
  variation: ['variation name', 'variant name', 'size', 'option', 'variation'],
  archived: ['archived', 'is archived', 'deleted', 'is deleted'],
  hidden: ['hidden'],
  status: ['status', 'visibility', 'published', 'published on online store'],
  quantity: ['variant inventory qty', 'inventory quantity', 'total inventory'],
  priceType: ['price type', 'pricing type'],
  handle: ['handle', 'url handle'],
  token: ['token', 'item id', 'guid', 'clover id', 'id', 'sku'],
};

/** Each field's column by its header, the first spelling that the sheet has. */
function columnsOf(header) {
  const keys = header.map((cell) => nameKey(cell));
  const out = {};
  for (const [field, names] of Object.entries(COLUMNS)) {
    const i = names.map((name) => keys.indexOf(name)).find((n) => n >= 0);
    if (i !== undefined) out[field] = i;
  }
  // One "Type" column can't be both: without a category column it is read as either (categoryOf, kindFrom).
  if (out.kind === out.category) delete out.kind;
  return { ...out, keys };
}

function dialectOf(keys) {
  const has = (...names) => names.every((name) => keys.includes(name));
  if (has('item name') && (keys.includes('variation name') || keys.some((k) => k.startsWith('modifier set ') || k.startsWith('enabled ')))) return 'square';
  if ((has('handle') || has('url handle')) && has('title')) return 'shopify';
  if (has('clover id') || has('price type', 'tax rates') || has('non revenue item')) return 'clover';
  if (has('menu group') || has('menu group name') || (has('guid') && has('name')) || has('menu item name')) return 'toast';
  return 'generic';
}
const DIALECT_WORDS = { square: 'your Square export', shopify: 'your Shopify export', clover: 'your Clover export', toast: 'your Toast export', generic: 'your file' };

const yes = (value) => /^(y|yes|true|1|archived|hidden)$/i.test(String(value || '').trim());

const cellByKey = (row, keys, key) => (keys.includes(key) ? String(row[keys.indexOf(key)] ?? '').trim() : '');
/** "Food > Breads" → "Breads"; "Breads, Seasonal" → "Breads"; Square's "Breads (#4KX…)" → "Breads". */
const lastOf = (value) => String(value || '').replace(/\s*\(#[^)]*\)/g, '').split(/\s*>\s*/).pop().split(/\s*[,;|]\s*/)[0].trim();

/** One item's rows (its variations, each with its price) as one line with choices. */
function itemLine({ line, names, variants }) {
  if (variants.length < 2) return line;
  return { ...line, ...fromVariants(variants, names.map((name) => name || 'Option')) };
}

/**
 * @param {Buffer} bytes
 * @returns {{ lines: object[], dialect: string, words: string }}  raw lines for normalize.buildJob
 * @throws {ImportError} VALIDATION (too many rows, no name column), FILE_UNREADABLE or IMPORT_EMPTY
 */
function readCsv(bytes) {
  // A spreadsheet or a PDF with a .csv name: its bytes say so.
  if (bytes.subarray(0, 4).toString('latin1') === 'PK\u0003\u0004' || bytes.subarray(0, 5).toString('latin1') === '%PDF-' || (bytes[0] === 0xd0 && bytes[1] === 0xcf)) {
    throw failure('FILE_UNREADABLE', { lane: 'csv', message: 'That looks like a spreadsheet, not a CSV. Save it as CSV and upload that.' });
  }
  const text = decode(bytes).replace(/^\ufeff/, '');
  if (text.includes('\u0000')) throw failure('FILE_UNREADABLE', { lane: 'csv' });
  const rows = rowsOf(text, delimiterOf(text));
  // A title or a note can stand above the header: the header is the first row with a name column and another we know.
  let start = -1;
  let columns = null;
  for (let i = 0; i < Math.min(rows.length, 15); i += 1) {
    const found = columnsOf(rows[i]);
    if (found.name !== undefined && Object.keys(found).length >= 3) { start = i; columns = found; break; }
  }
  if (start === -1) {
    if (!rows.length) throw failure('IMPORT_EMPTY', { lane: 'csv', message: 'That file is empty.' });
    throw invalid('file', 'The first row needs column names, with at least "Name" and "Price".');
  }
  const data = rows.slice(start + 1);
  if (data.length > MAX_ROWS) throw invalid('file', `That file has more than ${MAX_ROWS} rows. Split it and upload the parts one at a time.`, { details: { max_rows: MAX_ROWS } });
  const dialect = dialectOf(columns.keys);

  const cell = (row, field) => (columns[field] === undefined ? '' : String(row[columns[field]] ?? '').trim());
  const optionColumns = [1, 2, 3].map((n) => ({
    name: columns.keys.findIndex((k) => k === `option${n} name` || k === `option name ${n}`),
    value: columns.keys.findIndex((k) => k === `option${n} value` || k === `option value ${n}`),
  })).filter((pair) => pair.value >= 0);

  // A sheet's "Type" column holds kinds ("Service") or sections ("Breads"): a word for a kind is read as the kind.
  const typeColumn = columns.category !== undefined && /^(type|product type)$/.test(columns.keys[columns.category]);
  const categoryOf = (row) => {
    if (dialect === 'shopify') return cellByKey(row, columns.keys, 'type') || lastOf(cellByKey(row, columns.keys, 'product category'));
    const value = lastOf(cell(row, 'category'));
    return typeColumn && kindOf(value) ? '' : value;
  };
  // Shopify's "Type" is the shop's own grouping, never a kind.
  const kindFrom = (row) => (dialect === 'shopify' ? null : kindOf(cell(row, 'kind')) || (typeColumn ? kindOf(cell(row, 'category')) : null));

  const items = new Map();
  data.forEach((row, index) => {
    // A cell that starts like a formula is text here; the quote Excel puts in front of it goes.
    const name = cell(row, 'name').replace(/^'(?=[=+\-@])/, '');
    const handle = cell(row, 'handle').toLowerCase();
    // Shopify repeats the product's handle on its variants' rows, Square its item's name; elsewhere a row is an item.
    const key = dialect === 'shopify' && handle ? handle
      : dialect === 'square' ? `${nameKey(name)}|${nameKey(cell(row, 'category'))}` : `row ${index}`;
    const known = items.get(key);
    if (!name && !known) return;
    if (yes(cell(row, 'archived')) || (dialect === 'clover' && yes(cell(row, 'hidden')))) return;
    if (dialect === 'shopify' && !known && /^(draft|archived|false)$/i.test(cell(row, 'status'))) return;

    const variable = /variable/i.test(`${cell(row, 'priceType')} ${cell(row, 'price')}`);
    const price = parsePrice(variable ? null : cell(row, 'price'));
    const options = optionColumns.map((pair) => String(row[pair.value] ?? '').trim()).map((v) => (v && !/^default title$/i.test(v) ? v : null));
    if (!options.some(Boolean) && dialect === 'square' && cell(row, 'variation')) options[0] = cell(row, 'variation');
    const tracked = /^shopify$/i.test(cellByKey(row, columns.keys, 'variant inventory tracker'))
      && /^deny$/i.test(cellByKey(row, columns.keys, 'variant inventory policy'));
    const variant = { options, cents: price.price_cents, available: !(tracked && Number(cell(row, 'quantity') || 0) <= 0) };
    if (known) {
      // A row that holds only another picture (Shopify) adds nothing to sell.
      if (variant.cents !== null || options.some(Boolean)) known.variants.push(variant);
      return;
    }
    const top = parsePrice(cell(row, 'maxPrice')).price_cents;
    const unit = cell(row, 'unit') || price.price_unit;
    const category = categoryOf(row);
    items.set(key, {
      names: optionColumns.length ? optionColumns.map((pair) => (pair.name >= 0 ? String(row[pair.name] ?? '').trim() : '')) : ['Option'],
      variants: [variant],
      line: {
        name,
        category: category || null,
        description: cell(row, 'description'),
        kind: kindFrom(row),
        ...price,
        ...(top !== null && price.price_cents !== null && top > price.price_cents ? { price_max_cents: top } : {}),
        price_unit: price.price_cents !== null && unit && !/^(each|ea|item|unit|units|per item|1)$/i.test(unit) ? unit : null,
        duration_minutes: parseDuration(cell(row, 'duration')),
        image_url: cell(row, 'image').split(/[\s,;]+(?=https?:)/)[0] || null,
        in_stock: variant.available,
        modifiers: [],
        selected: !/gift card/i.test(`${name} ${htmlText(category) || ''}`),
      },
    });
  });

  const lines = [...items.values()].map(itemLine);
  if (!lines.length) throw failure('IMPORT_EMPTY', { lane: 'csv' });
  return { lines, dialect, words: DIALECT_WORDS[dialect] };
}

module.exports = { readCsv, MAX_BYTES, MAX_ROWS };
