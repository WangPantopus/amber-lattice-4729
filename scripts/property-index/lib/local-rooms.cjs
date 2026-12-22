'use strict';
// Bedrooms, baths and what else a state's parcel file lacks, from a layer the county, or a city in it, keeps of its own homes, added by parcel number (fill.cjs: only homes, only
// facts a record lacks, only a parcel with one dwelling). The state's file stays the county's source: its records, their ids and all they said are as they were.
//   Anoka County, Minnesota: the county's own map server, no terms stated (its website's policy is a disclaimer). Its bath counts are rooms, a half bath counted as one,
//     so they're left out
//   Appleton, in Outagamie County, Wisconsin: the city's own property data, from its Assessor, on its ArcGIS Online, no terms stated. Appleton's homes in Calumet and Winnebago
//     counties have other numbers in those counties' files and aren't matched
//   Bangor, in Penobscot County, Maine: the city's own parcels, from its Assessor, on its map server, no terms stated
// All read December 22, 2026. Owner and mailing columns are never asked for.

const path = require('node:path');
const { layerRows, cached } = require('./services.cjs');
const { year } = require('./addresses.cjs');
const { positive } = require('./values.cjs');
const { inRange } = require('./one-layer.cjs');
const { fillHomes, describe } = require('./fill.cjs');
const { log } = require('./log.cjs');

const key = (value) => String(value ?? '').toUpperCase().replace(/[^0-9A-Z]/g, '');
const baths = (full, half) => (inRange(full, 12) ? { bathrooms: inRange(full, 12) + (inRange(half, 6) || 0) * 0.5, full_baths: inRange(full, 12), half_baths: inRange(half, 6) } : {});

// Each county's layer: `facts` gives a row's dwelling, or null for a parcel with more than one; `town` when parcel numbers repeat from town to town; `repeated` when the
// layer lists a parcel once for each of its addresses, so rows that say the same are one dwelling.
const LAYERS = {
  27003: {
    from: 'the county\u2019s own building records',
    layer: 'https://gisservices.co.anoka.mn.us/anoka_gis/rest/services/Parcels/MapServer/0', number: 'PIN', columns: ['PIN', 'BEDROOMS'],
    facts: (row) => ({ bedrooms: inRange(row.BEDROOMS, 15) }),
  },
  55087: {
    from: 'the City of Appleton\u2019s building records', repeated: true,
    layer: 'https://services1.arcgis.com/KowZ0VFM04w7hjgW/arcgis/rest/services/My_Property_Data_Publish_V2/FeatureServer/0', number: 'ParcelNumber',
    columns: ['ParcelNumber', 'Total_Living_Units', 'Total_Living_Area', 'Construction_Date', 'Number_of_Stories', 'Number_of_Bedrooms', 'Number_of_FullBaths', 'Number_of_HalfBaths'],
    facts: (row) => (Number(row.Total_Living_Units) === 1 ? {
      year_built: year(positive(row.Construction_Date)), living_sqft: positive(row.Total_Living_Area) >= 100 ? Math.round(positive(row.Total_Living_Area)) : null, stories: (Number(row.Number_of_Stories) * 2) % 1 ? null : inRange(row.Number_of_Stories, 4),
      bedrooms: inRange(row.Number_of_Bedrooms, 15), ...baths(row.Number_of_FullBaths, row.Number_of_HalfBaths),
    } : null),
  },
  23019: {
    from: 'the City of Bangor\u2019s building records', town: 'Bangor',
    layer: 'https://mapping.bangormaine.gov/server/rest/services/ParcelViewer/Parcels/FeatureServer/2', number: 'MAP_LOT',
    columns: ['MAP_LOT', 'ACRES', 'RES_YR_BLT', 'RES_UNITS', 'RES_BEDS', 'RES_F_BATH', 'RES_H_BATH'],
    facts: (row) => (Number(row.RES_UNITS) === 1 ? {
      year_built: year(positive(row.RES_YR_BLT)), bedrooms: inRange(row.RES_BEDS, 15), ...baths(row.RES_F_BATH, row.RES_H_BATH), lot_acres: positive(row.ACRES) > 0.005 ? positive(row.ACRES) : null,
    } : null),
  },
};

/**
 * A county's entry with its own or its city's facts on its homes; as it was, for a county with no such layer. When the layer can't be read the entry goes on without them, and
 * publishing keeps the county's last release, which has them (publish.cjs refuses a county whose facts fall away).
 */
async function addLocalRooms(entry, work) {
  const local = LAYERS[entry.fips];
  if (!local) return entry;
  const dwellings = new Map();
  try {
    for await (const row of cached(path.join(work, 'local-rooms', `${entry.fips}.jsonl.gz`), () => layerRows(local.layer, local.columns, local.read))) {
      const number = key(row[local.number]);
      if (!number) continue;
      const here = dwellings.get(number) || [];
      const facts = local.facts(row);
      if (!facts) here.push({}, {});
      else if (!local.repeated || !here.some((other) => JSON.stringify(other) === JSON.stringify(facts))) here.push(facts);
      dwellings.set(number, here);
    }
  } catch (err) {
    if (err.constructor !== Error) throw err;
    log(`${entry.name}: ${local.from} couldn't be read (${err.message})`);
    return entry;
  }
  const counts = fillHomes(entry.records, dwellings, { keyOf: ({ facts }) => (!local.town || facts.municipality === local.town ? key(facts.parcel_number) : null) });
  log(describe(entry.name, counts));
  return { ...entry, dataset: `${entry.dataset}, with ${local.from}` };
}

module.exports = { addLocalRooms };
