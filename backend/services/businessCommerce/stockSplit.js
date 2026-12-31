'use strict';

/**
 * A count for each size (or flavor, or color) of an item that a shop counts by hand (docs/product/stock-by-size/api.md).
 *
 *   BusinessCatalogItem.details.stock_split = { group_id, cells: [{ option_id, left }] }
 *
 * One group of the item's options is counted: one that has to be chosen, with one choice. `stock_quantity` stays the item's total, so whatever reads that
 * stays right. An order takes from its size, and gives back to it, in the database (place_business_order, transition_business_order), under the item's lock.
 * It isn't used while the item isn't counted, where a register sends the count, while the item has a batch, or once its group isn't on the item any more
 * (taken away by something that knows nothing of it), here as there. The database also knows
 * a cell's `place_id`, for when a shop's places are counted one by one; nothing writes one yet, but what is read here goes by it.
 *
 * A server from before this writes a total without the sizes. Then no size sells more than it has, nor all together more than the total, and the shop is
 * asked to count again (`doubtful`).
 */

const MOST = 100000;
const COUNTED_BY_A_REGISTER = new Set(['square', 'shopify']);
const fail = (status, code, error, extra = {}) => ({ status, code, error, ...extra });
const invalid = (error, field = 'option_counts') => fail(400, 'VALIDATION', error, { field });

const groupsOf = (modifiers) => (Array.isArray(modifiers) ? modifiers : []);
const optionsOf = (group) => (Array.isArray(group?.options) ? group.options : []);
const nameOf = (one) => String(one?.name || '').trim().toLowerCase();
const groupIn = (modifiers, groupId) => groupsOf(modifiers).find((group) => String(group.id) === String(groupId)) || null;
/** What is counted has to be chosen, and only once: else an order could be of no size, or of two. */
const oneIsChosen = (group) => group.required === true && Math.max(1, Number(group.max_select) || 1) === 1;
const tracked = (item) => item?.track_inventory === true && Number.isSafeInteger(item.stock_quantity);
const wordFor = (group) => String(group?.name || 'choice');

/** The item's split where it is used, or null. The item was read with its `details` and its count. */
function splitOf(item) {
  const split = item?.details?.stock_split;
  return split && Array.isArray(split.cells) && tracked(item) && !item.details.batch && !COUNTED_BY_A_REGISTER.has(item.external_provider)
    && groupIn(item.modifiers, split.group_id) ? split : null;
}

/** How many of one option are left, `placeId`: at that place. Never more than the item's total. */
function leftOf(item, split, optionId, placeId = null) {
  const cells = split.cells.filter((cell) => (cell.option_id == null || String(cell.option_id) === String(optionId))
    && (cell.place_id == null || !placeId || cell.place_id === placeId));
  return Math.min(Math.max(0, item.stock_quantity), cells.reduce((sum, cell) => sum + Math.max(0, Number(cell.left) || 0), 0));
}

/** Whether this group of the item is counted already. */
const countsBy = (item, groupId) => String(splitOf(item)?.group_id) === String(groupId);

/** The item's options as a customer can choose them: a size of which none is left is sold out. For reading only, never to be saved. */
function optionsNow(item, placeId = null) {
  const split = splitOf(item);
  if (!split) return item?.modifiers;
  return groupsOf(item.modifiers).map((group) => (String(group.id) !== String(split.group_id) ? group
    : { ...group, options: optionsOf(group).map((option) => (leftOf(item, split, option.id, placeId) > 0 ? option : { ...option, sold_out: true })) }));
}

/** Whether anything of it can still be chosen: a size that has some left and isn't marked sold out. */
const sellable = (group, cells) => cells.some((cell) => cell.left > 0 && !optionsOf(group).some((option) => String(option.id) === String(cell.option_id) && option.sold_out === true));
const totalOf = (cells) => cells.reduce((sum, cell) => sum + cell.left, 0);

/** What the shop's team sees of it (`option_counts`), or undefined. */
function teamView(item) {
  const split = splitOf(item);
  const group = split && groupIn(item.modifiers, split.group_id);
  if (!group) return undefined;
  return {
    group_id: String(group.id), group_name: String(group.name || ''), total: item.stock_quantity,
    options: optionsOf(group).map((option) => {
      const left = split.cells.filter((cell) => String(cell.option_id) === String(option.id)).reduce((sum, cell) => sum + Math.max(0, Number(cell.left) || 0), 0);
      return { option_id: String(option.id), name: String(option.name || ''), left, sold_out: option.sold_out === true || left === 0 };
    }),
    ...(totalOf(split.cells) !== item.stock_quantity ? { doubtful: true } : {}),
  };
}

const spoken = (group, cells) => optionsOf(group).map((option) => `${option.name} ${cells.find((cell) => String(cell.option_id) === String(option.id))?.left ?? 0}`).join(', ');

/** One whole count for an item that has one for each size: an older app's. */
function wholeCountRefusal(item) {
  const split = splitOf(item);
  const group = groupIn(item.modifiers, split.group_id);
  return fail(409, 'COUNTED_BY_OPTION', `This item has a count for each ${wordFor(group)}: ${spoken(group, split.cells)}. Change those counts. If you don't see them, update Pantopus or use the website.`,
    { details: { stock_quantity: item.stock_quantity } });
}
/** The one-tap switch, back in stock, for the whole item while nothing of it is left. */
const noneLeftRefusal = (item) => invalid(`None is left of any ${wordFor(groupIn(item.modifiers, splitOf(item).group_id))}. Enter how many you have of each.`, 'stock_quantity');
const batchRefusal = (item) => fail(409, 'COUNTED_BY_OPTION', `This item has a count for each ${wordFor(groupIn(item.modifiers, splitOf(item).group_id))}. Go back to one count for the item, then offer a batch.`, {});

const changedRefusal = (changed) => fail(409, 'COUNT_CHANGED', `${changed.map(({ name, left }) => `${name} changed while you were looking: ${left} now.`).join(' ')} Please look again.`,
  { details: { options: changed } });

/** The cells for the options as they will be: by their id, or by their name where the ids are new. One that nobody counted has none left. */
function followed(split, before, group) {
  const was = groupIn(before, split.group_id);
  const known = new Set(split.cells.map((cell) => String(cell.option_id)));
  return optionsOf(group).map((option) => {
    const old = known.has(String(option.id)) ? option.id
      : optionsOf(was).find((one) => nameOf(one) === nameOf(option) && !optionsOf(group).some((other) => String(other.id) === String(one.id)))?.id;
    const cells = old === undefined ? [] : split.cells.filter((cell) => String(cell.option_id) === String(old));
    return { option_id: String(option.id), left: totalOf(cells), counted: cells.length > 0 };
  });
}
const stored = (group, cells) => ({ group_id: String(group.id), cells: cells.map(({ option_id, left }) => ({ option_id, left })) });

/**
 * What saving an item does to its split. `row`: the item as it is stored ({} for a new one). `next`: the columns that are about to be written, as
 * storefront.itemWrites has them. `sent`: `option_counts` as the app sent it, undefined where it didn't. Answers null where there is nothing to do, else
 *   { refused }  what to answer, and nothing is saved; or
 *   { split, columns, counted }  `split` for `details.stock_split` (null: takes it away), `columns` to write over `next` (undefined: leaves one as it is stored),
 *                                and whether anybody counted.
 */
function forSave(row, next, sent) {
  const had = splitOf(row);
  const off = next.track_inventory === false || next.stock_quantity === null;
  if (sent === undefined || sent === null) {
    const whole = Number.isSafeInteger(next.stock_quantity);
    // One that isn't used is let go, or it would be back with old numbers once its group is. (Beside a batch it waits for the batch to end.)
    if (!had) return row?.details?.stock_split && (whole || off || (next.modifiers !== undefined && !row.details.batch)) ? { split: null, columns: {}, counted: whole } : null;
    if (sent === null || off) return { split: null, columns: {}, counted: whole };
    if (whole && next.stock_quantity !== row.stock_quantity) return { refused: wholeCountRefusal(row) };
    // The number it has, sent back: the sizes stay, and with them whether it is on sale.
    const same = whole ? { stock_quantity: undefined, in_stock: next.in_stock === false ? false : undefined } : {};
    if (next.modifiers === undefined) return whole ? { split: had, columns: same, counted: false } : null;
    // An import may give the group an id of its own: then it is the one with the same name.
    const group = groupIn(next.modifiers, had.group_id) || groupsOf(next.modifiers).find((one) => nameOf(one) === nameOf(groupIn(row.modifiers, had.group_id)));
    // The whole group is gone: its total is the count of the item.
    if (!group) return { split: null, columns: same, counted: false };
    if (!oneIsChosen(group)) {
      return { refused: invalid(`Each ${wordFor(group)} has its own count, so people have to choose exactly one. Keep it required, with one choice, or go back to one count for the item.`, 'modifiers') };
    }
    const cells = followed(had, row.modifiers, group);
    const total = totalOf(cells);
    const before = totalOf(had.cells);
    // What a removed size had goes with it. A total that never fitted the sizes stays in doubt until they are counted.
    return { split: stored(group, cells), counted: false,
      columns: total === before ? same : { ...same, stock_quantity: total, ...(sellable(group, cells) ? {} : { in_stock: false }) } };
  }

  const modifiers = next.modifiers === undefined ? row?.modifiers : next.modifiers;
  const group = groupIn(modifiers, sent.group_id);
  if (!group) return { refused: invalid("That group of choices isn't on this item any more.") };
  if (COUNTED_BY_A_REGISTER.has(row?.external_provider)) return { refused: invalid("Your register counts this item, so its sizes can't be counted here.") };
  if (row?.details?.batch) return { refused: invalid('This is offered as a batch, which has one count. End the batch first.') };
  if (!oneIsChosen(group)) return { refused: invalid(`To count each ${wordFor(group)}, people have to choose exactly one. Make it required, with one choice.`) };
  if (sent.counts.some(({ option_id: id }) => !optionsOf(group).some((option) => String(option.id) === id))) {
    return { refused: invalid("One of those choices isn't on this item any more. Please look again.") };
  }
  const goesOn = countsBy(row, group.id);
  const own = new Set(goesOn ? had.cells.map((cell) => String(cell.option_id)) : []);
  const now = goesOn ? followed(had, row.modifiers, group)
    : optionsOf(group).map((option) => ({ option_id: String(option.id), left: 0, counted: false }));
  const said = new Map(sent.counts.map((one) => [one.option_id, one]));
  const changed = [];
  let counted = !had;
  const cells = now.map((cell) => {
    const one = said.get(cell.option_id);
    // Not touched in the form: what was sold since it was opened stays sold.
    if (!one || (cell.counted && one.left === one.seen)) return cell;
    // Without `seen` the form knew of no count of it: somebody else has given it one since.
    if (cell.counted && one.left !== cell.left && (one.seen == null ? own.has(cell.option_id) : one.seen !== cell.left)) {
      changed.push({ option_id: cell.option_id, name: String(optionsOf(group).find((option) => String(option.id) === cell.option_id).name || ''), left: cell.left });
    }
    counted = true;
    return { option_id: cell.option_id, left: one.left, counted: true };
  });
  if (cells.some((cell) => !cell.counted)) return { refused: invalid(`Enter how many you have of each ${wordFor(group)}.`) };
  if (changed.length) return { refused: changedRefusal(changed) };
  const total = totalOf(cells);
  if (total > MOST) return { refused: invalid(`An item can have up to ${MOST.toLocaleString('en-US')}.`) };
  const inStock = !sellable(group, cells) ? false : counted ? next.in_stock !== false : next.in_stock;
  return { split: stored(group, cells), counted, columns: { track_inventory: true, stock_quantity: total, in_stock: inStock } };
}

/** Writes what forSave said into `next` (its columns and `details`, which already has the item's own keys). */
function applied(next, change) {
  const { stock_split: _was, ...details } = next.details || {};
  const out = { ...next, ...change.columns, details: change.split ? { ...details, stock_split: change.split } : details };
  for (const key of Object.keys(out)) if (out[key] === undefined) delete out[key];
  return out;
}

/** One size, counted by the one-tap switch: `count` of it, over `seen`. Answers { refused } or { split, total }. */
function withCount(item, groupId, option, count, seen) {
  const split = splitOf(item);
  const name = String(option.name || '');
  if (!split || String(split.group_id) !== String(groupId)) return { refused: invalid(`${name} has no count of its own. Give each ${wordFor(groupIn(item.modifiers, groupId))} its count in the item first.`, 'stock_quantity') };
  const group = groupIn(item.modifiers, groupId);
  const cells = followed(split, item.modifiers, group);
  const cell = cells.find((one) => one.option_id === String(option.id));
  if (seen !== undefined && seen !== cell.left && count !== cell.left) return { refused: changedRefusal([{ option_id: cell.option_id, name, left: cell.left }]) };
  cell.left = count;
  return { split: stored(group, cells), total: totalOf(cells) };
}

/** Whether this option has a count, and none is left of it. */
function ranOut(item, groupId, optionId) {
  const split = splitOf(item);
  return Boolean(split) && String(split.group_id) === String(groupId) && leftOf(item, split, optionId) === 0;
}

/**
 * The lines of a bag that want more of a size than there is. Marks them (`in_stock`) and answers one entry for each item, as pricing.price lists what is
 * out of stock, named with the first size that is short; `options` has each of them.
 */
function shortLines(lines, itemOf, placeId) {
  const wanted = new Map();
  for (const line of lines) {
    const item = itemOf.get(String(line.catalog_item_id).toLowerCase());
    const split = splitOf(item);
    const chosen = split && line.selected_modifiers.find((one) => one.group_id === String(split.group_id));
    if (split) {
      const key = `${item.id}:${chosen?.option_id}`;
      const one = wanted.get(key) || { item, chosen, quantity: 0, lines: [], left: leftOf(item, split, chosen?.option_id, placeId) };
      one.quantity += line.quantity;
      one.lines.push(line);
      wanted.set(key, one);
    }
  }
  const short = new Map();
  for (const { item, chosen, quantity, left, lines: mine } of wanted.values()) {
    if (left < quantity) {
      for (const line of mine) line.in_stock = false;
      const option = { option_id: chosen?.option_id || null, option_name: chosen?.option_name || null, available: left };
      const entry = short.get(item.id);
      if (entry) entry.options.push(option);
      else short.set(item.id, { catalog_item_id: item.id, name: [item.name, chosen?.option_name].filter(Boolean).join(', '), available: left, option_id: option.option_id, option_name: option.option_name, options: [option] });
    }
  }
  return [...short.values()];
}

module.exports = { splitOf, countsBy, optionsNow, teamView, forSave, applied, withCount, ranOut, shortLines, wholeCountRefusal, noneLeftRefusal, batchRefusal, followed, stored, groupIn, MOST };
