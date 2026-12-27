'use strict';
// The homes on a county's parcels, where the county keeps its buildings in a table of their own beside the parcels, for mapped-layer.cjs.

const path = require('node:path');
const { layerRows, cached } = require('./services.cjs');

const plain = (text) => String(text ?? '').replace(/\s+/g, ' ').trim();

/**
 * @param {object} table
 * @param {string} table.fips
 * @param {string} table.layer      The table's address
 * @param {string[]} table.columns  Its columns to ask for
 * @param {string} table.parcel     The one with the parcel's number; `key` the parcel layer's own column for the same number
 * @param {function} [table.same]   (text) => the number as both write it, where they differ
 * @param {function} [table.home]   (row) => boolean: a building people live in
 * @param {number} table.least      Fewer parcels with a home than this and the table has changed
 * @param {object} [table.read]     layerRows' options
 * @returns {{ before: function, says: function }} `before` for the county, and says('YEAR_BUILT') or says('BATHS', (home) => …) for each fact: what the one home on a parcel has.
 *   Where a parcel has several, which of them an address means isn't said
 */
function buildingTable({ fips, layer, columns, parcel, key, same = plain, home = () => true, least, read = {} }) {
  const homes = new Map();
  const before = async (work) => {
    homes.clear();
    for await (const row of cached(path.join(work, 'buildings', fips, 'rows.jsonl.gz'), () => layerRows(layer, [...new Set([parcel, ...columns])], { pageSize: 1000, ...read }))) {
      const at = same(row[parcel]);
      if (at && home(row)) homes.set(at, homes.has(at) ? null : row);
    }
    if (homes.size < least) throw new Error(`The buildings of ${fips} are on only ${homes.size} parcels: their table has changed`);
  };
  const says = (column, of = (row) => row[column]) => ({ columns: [key], from: [column], of: (row) => { const one = homes.get(same(row[key])); return one ? of(one) : null; } });
  return { before, says };
}

module.exports = { buildingTable };
