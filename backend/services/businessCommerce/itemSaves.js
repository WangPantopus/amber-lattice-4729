'use strict';

/**
 * Writing an item's options without losing what the shop said meanwhile. "Sold out" on one size is a mark on the option itself, in the same JSON that the
 * item's form, a register's sync and an import write whole. Read, changed and written back, a mark set in between would be gone. So each of these writes
 * only if the item is still as it was read (`updated_at`), and else reads it again and keeps what it finds then.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const storefront = require('./storefront');
const stockSplit = require('./stockSplit');

const TABLE = 'BusinessCatalogItem';
const TRIES = 8;
const AT_ONCE = 8;

/**
 * Reads the item, asks `write` what to change, and writes that if nobody changed the item in between; else once more.
 * `write(row)`: the columns to write, or null for nothing; it may be a promise. `seen`: the row where it was read already (with `updated_at`).
 * Answers { data, error } as an update does: `data` null when the item isn't there; `error.code` 'ITEM_BUSY' when somebody else was faster each time.
 */
async function saveUnchanged({ businessUserId, itemId, columns, write, seen = null, select = '*' }) {
  for (let tries = 0; tries < TRIES; tries += 1) {
    let row = tries === 0 ? seen : null;
    if (!row) {
      // eslint-disable-next-line no-await-in-loop -- again only when somebody changed the item in between
      const read = await supabaseAdmin.from(TABLE).select(`${columns}, updated_at`).eq('id', itemId).eq('business_user_id', businessUserId).maybeSingle();
      if (read.error || !read.data) return { data: null, error: read.error || null };
      row = read.data;
    }
    // eslint-disable-next-line no-await-in-loop
    const change = await write(row);
    if (!change) return { data: row, error: null, unchanged: true };
    // eslint-disable-next-line no-await-in-loop
    const saved = await supabaseAdmin.from(TABLE).update({ ...change, updated_at: new Date().toISOString() })
      .eq('id', itemId).eq('business_user_id', businessUserId).eq('updated_at', row.updated_at).select(select).maybeSingle();
    if (saved.error || saved.data) return saved;
  }
  return { data: null, error: { code: 'ITEM_BUSY', message: 'The item was changed each time in between' } };
}

/** `next` with what stockSplit.forSave found, and the time of its count: now where somebody counted, else as it was (a size that was removed took its number along). */
function countedBySize(row, next, split, details) {
  const batches = require('./batch');
  const written = { ...next, ...split.columns };
  const { stock_quantity: _sum, ...uncounted } = written;
  const time = split.counted ? storefront.countTime(row, { ...written, stock_quantity: written.stock_quantity ?? row.stock_quantity }, { counted: true })
    : storefront.countTime(row, Object.fromEntries(Object.entries(uncounted).filter(([, value]) => value !== undefined)));
  return stockSplit.applied({ ...next, details: { ...batches.ownDetails(details || row.details, row.details), ...time } }, split);
}

/** The form's count is older than the item's: what to answer, with the number it is now (null: nobody counts it). */
const countChanged = (now) => ({ code: 'COUNT_CHANGED', stock_quantity: now,
  message: `The count changed while this was open${now === null ? '' : `: ${now} now`}. Nothing was saved. Please look again.` });

/**
 * The item's form: `sent` as it was checked. Written on the item as it is by then, for its options, for the time of its count
 * (storefront.countTime) and for where it can be sold: one whose stock comes from a register at one place is sold there alone
 * (posSync/registerPlace.js). `error.code` 'SOLD_AT_REGISTER' says so in its message, and nothing is written.
 * `option_counts`, not a column: a count for each size (stockSplit.js). `error.refusal` is what to answer where a count can't be saved as it was sent.
 * `seen_quantity`, not a column: the count the form opened with. A count is written only over that one, so that what was sold
 * meanwhile isn't counted back in: else `error.code` 'COUNT_CHANGED', and nothing is written. An older app sends none. The same where its sizes are counted
 * for the first time: what was sold since the form opened is in no number that was typed.
 */
async function saveForm(businessUserId, itemId, sent) {
  const batches = require('./batch');
  const { option_counts: optionCounts, seen_quantity: seen, ...body } = sent;
  let refused = null;
  const write = async (row) => {
    refused = null;
    const writes = storefront.itemWrites(body, row);
    const next = { ...body, ...writes };
    const split = stockSplit.forSave(row, next, optionCounts);
    if (split?.refused) { refused = { code: split.refused.code, message: split.refused.error, refusal: split.refused }; return null; }
    const count = optionCounts && !stockSplit.countsBy(row, optionCounts.group_id) ? split.columns.stock_quantity : writes.stock_quantity;
    if (seen !== undefined && count !== undefined) {
      const now = row.track_inventory === true && Number.isSafeInteger(row.stock_quantity) ? row.stock_quantity : null;
      // The same number as it is by now is written: a save sent again after its answer was lost.
      if (now !== seen && now !== count) { refused = countChanged(now); return null; }
    }
    // Asked after the item was read: a register's place that is chosen in between changes the item, and it is asked again.
    if (body.available_at_location_ids !== undefined && row.external_provider === 'square') {
      const where = await require('../posSync/registerPlace').forItem(businessUserId, body.available_at_location_ids);
      refused = where.refused ? { code: 'SOLD_AT_REGISTER', message: where.refused } : null;
      if (refused) return null;
      next.available_at_location_ids = where.places;
    }
    if (split) return countedBySize(row, next, split, body.details);
    const time = storefront.countTime(row, next);
    if (body.details || time) next.details = { ...batches.ownDetails(body.details || row.details, row.details), ...time };
    return next;
  };
  const saved = await saveUnchanged({ businessUserId, itemId, columns: 'modifiers, details, track_inventory, stock_quantity, in_stock, external_provider', write });
  return refused && !saved.error ? { data: null, error: refused } : saved;
}

/** The options a register sends for an item, with the shop's own marks. Answers whether anything was written; throws when it couldn't be. */
async function saveRegisterOptions(businessUserId, itemId, options, same) {
  const { error, unchanged } = await saveUnchanged({ businessUserId, itemId, columns: 'modifiers', select: 'id',
    write: (row) => { const next = storefront.keepSoldOut(options, row.modifiers); return same(row.modifiers, next) ? null : { modifiers: next }; } });
  if (error) throw new Error(error.message);
  return !unchanged;
}

/** Options without their marks: what an import read a while ago says nothing about what is sold out by now. */
const unmarked = (modifiers) => (Array.isArray(modifiers) ? modifiers : [])
  .map((group) => ({ ...group, options: (group.options || []).map(({ sold_out: _was, ...option }) => option) }));

/** An import's rows: new items together, each only if it still isn't there, and those that are here already one by one, with the batch and the marks they have by then. Throws when one couldn't be written. */
async function saveImported(businessUserId, rows) {
  const { readByIds } = require('../businessMoney/shared');
  const batches = require('./batch');
  const there = new Set((await readByIds(rows.map(({ id }) => id), (some) => supabaseAdmin.from(TABLE).select('id').in('id', some))).map(({ id }) => id));
  const fresh = rows.filter(({ id }) => !there.has(id));
  if (fresh.length) {
    // Only where nobody was faster: an import's rows have the same ids each time, so the same one running twice may have written them since, and the shop
    // may have marked a size. Such a row is left as it is here, and goes the way of the items that were there already.
    const { data, error } = await supabaseAdmin.from(TABLE).upsert(fresh, { onConflict: 'id', ignoreDuplicates: true }).select('id');
    if (error) throw error;
    const made = new Set((data || []).map(({ id }) => id));
    for (const { id } of fresh) if (!made.has(id)) there.add(id);
  }
  const known = rows.filter(({ id }) => there.has(id));
  for (let i = 0; i < known.length; i += AT_ONCE) {
    // eslint-disable-next-line no-await-in-loop -- a few at a time
    await Promise.all(known.slice(i, i + AT_ONCE).map(async ({ id, business_user_id: _own, updated_at: _at, ...row }) => {
      const { data, error } = await saveUnchanged({ businessUserId, itemId: id, columns: 'details, modifiers, track_inventory, stock_quantity, in_stock, external_provider', select: 'id',
        write: (now) => {
          const next = { ...row, modifiers: storefront.keepSoldOut(unmarked(row.modifiers), now.modifiers), details: batches.ownDetails(row.details, now.details) };
          // Its sizes keep their counts, whichever ids the import gave them. Where they can't have one each any more, the item has one count again.
          const split = stockSplit.forSave(now, next);
          return split ? stockSplit.applied(next, split.refused ? { split: null, columns: {} } : split) : next;
        } });
      if (error) throw error;
      if (!data) throw new Error('An item of this import is gone');
    }));
  }
}

module.exports = { countedBySize, saveUnchanged, saveForm, saveRegisterOptions, saveImported };
