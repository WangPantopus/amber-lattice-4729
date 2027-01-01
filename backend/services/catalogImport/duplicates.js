'use strict';

/**
 * Which item already in a business's catalog a read line is: the same product of the same shop, else the same name in
 * the same category, else the only item with that name. Used when the review is made and again when it is published.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const { readAllRows } = require('../businessMoney/shared');
const { nameKey } = require('./normalize');

/** The business's live and draft items, with their categories' names. */
async function existingItems(businessId) {
  const rows = await readAllRows((from, to) => supabaseAdmin.from('BusinessCatalogItem')
    .select('*, category:category_id(name)', { count: 'exact' })
    .eq('business_user_id', businessId).in('status', ['active', 'draft']).order('id').range(from, to));
  // Not for a write back: the generated search column and the joined category.
  return rows.map(({ search_tsv: _search, category, ...row }) => ({ ...row, category_name: category?.name || null }));
}

/** @returns {(line: { ref, name, category_name, duplicate_of_item_id }) => object|null}  each item is given once */
function matcher(existing) {
  const byId = new Map(existing.map((row) => [row.id, row]));
  const index = (keyOf) => {
    const map = new Map();
    for (const row of existing) { const key = keyOf(row); if (key) map.set(key, [...(map.get(key) || []), row]); }
    return map;
  };
  const byRef = index((row) => row.details?.import_ref);
  const byBoth = index((row) => `${nameKey(row.category_name)}|${nameKey(row.name)}`);
  const byName = index((row) => nameKey(row.name));
  const taken = new Set();
  const free = (rows) => (rows || []).filter((row) => !taken.has(row.id));
  return (line) => {
    const named = free(byName.get(nameKey(line.name)));
    const found = free([byId.get(line.duplicate_of_item_id)].filter(Boolean))[0]
      || (line.ref && free(byRef.get(line.ref))[0])
      || free(byBoth.get(`${nameKey(line.category_name)}|${nameKey(line.name)}`))[0]
      || (named.length === 1 ? named[0] : null);
    if (found) taken.add(found.id);
    return found || null;
  };
}

module.exports = { existingItems, matcher };
