'use strict';
// A county whose records are one public map layer, a row to a parcel: read page by page, the columns named and no others, and handed to the connector's
// own `record`, which says what each column means there. The connector states its source's terms.

const path = require('node:path');
const { getJson, layerRows, cached } = require('./services.cjs');
const { isoDate } = require('./addresses.cjs');
const { positive } = require('./values.cjs');
const { condoBuildings } = require('./condos.cjs');
const { log } = require('./log.cjs');

/** A count, or null when it's none or more than a home has. */
const inRange = (value, most) => {
  const count = positive(value);
  return count && count <= most ? count : null;
};

/**
 * @param {object} county
 *   fips, state, name, publisher, dataset, source      As every connector gives them
 *   layer, columns                                      The map layer, and every column it's asked for
 *   key: (row) => string                                The parcel's number: a parcel's first row is read, and later ones are pieces of its shape
 *   record: (row, { today, rows }) => object|null       Its record, or null when it has no address; `today` as YYYY-MM-DD, `rows` every row by number
 *   least                                               Fewer records than this, and the layer has changed
 *   read                                                layerRows' options (oid, pageSize, where)
 *   finish: async (records, { work }) => void           What else the county needs, once every record is made
 *   stale_after_days, title, method, parcelShapes, facts: the fact each column gives, for the dictionary
 */
function oneLayer(county) {
  const { fips, state, name, publisher, dataset, source, layer, columns, key, record, least, read = {}, finish, stale_after_days: stale = 450, title, method = 'county', parcelShapes, facts } = county;
  async function* build({ work, today }) {
    const day = today.toISOString().slice(0, 10);
    // A layer that doesn't say when it changed is as of the day it's read.
    const { editingInfo } = await getJson(`${layer}?f=json`, 'The parcel layer\'s description');
    const asOf = isoDate(editingInfo?.dataLastEditDate || editingInfo?.lastEditDate) || day;
    const rows = new Map();
    for await (const row of cached(path.join(work, source, 'parcels.jsonl.gz'), () => layerRows(layer, columns, read))) {
      const number = String(key(row) ?? '').trim();
      if (number && !rows.has(number)) rows.set(number, row);
    }
    const records = [];
    for (const row of rows.values()) {
      const made = record(row, { today: day, rows });
      if (made) records.push(made);
    }
    log(`${name}: ${records.length} of ${rows.size} parcels have an address`);
    if (records.length < least) throw new Error(`Only ${records.length} of ${name}'s parcels have an address: the layer has changed`);
    for (const building of condoBuildings(records, { fips, county: name })) records.push(building);
    if (finish) await finish(records, { work });
    yield {
      fips, state, name, publisher, dataset, method, source, as_of: asOf > day ? day : asOf, stale_after_days: stale, ...(title ? { title } : {}), records,
    };
  }
  return { build, ...(parcelShapes ? { parcelShapes } : {}), dictionary: { layer, facts } };
}

module.exports = { oneLayer, inRange };
