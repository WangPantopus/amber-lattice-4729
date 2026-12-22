'use strict';
// Jefferson County, Alabama (Birmingham, Hoover, Bessemer): the county GIS division's parcels joined to its address points, remade every night, with "no use limitations"
// (its open data item, read December 22, 2026). Address, appraised (market) values and a lot measured from the parcel map. No year built, size, bedrooms or sales. The
// layer's class and assessed value say whether the owner lives there, so they're never asked for, nor are owner and mailing columns; what a parcel is used for isn't
// said without them, so a parcel with a building is a property whose kind isn't known.

const path = require('node:path');
const { getJson, layerRows, cached } = require('../lib/services.cjs');
const { parcelRecords } = require('../lib/parcel-addresses.cjs');
const { condoBuildings } = require('../lib/condos.cjs');
const { word } = require('../lib/values.cjs');
const { log } = require('../lib/log.cjs');

const [FIPS, COUNTY] = ['01073', 'Jefferson County'];
const LAYER = 'https://jccgis.jccal.org/server/rest/services/Basemap/Parcels/MapServer/0';
const COLUMNS = ['PID', 'Bldg_Number', 'Street_Dir', 'Street_Name', 'Street_Type', 'APARTMENT', 'Property_City', 'ZIP', 'TotalMHValue', 'PrevParcelLand', 'PrevParcelImp', 'PrevParcelTotal', 'GIS_ACRES', 'RecordYear'];

const lineOf = (row) => [row.Bldg_Number, row.Street_Dir, row.Street_Name, row.Street_Type].map(word).filter(Boolean).join(' ');

async function* build({ work, today }) {
  const day = today.toISOString().slice(0, 10);
  const { count } = await getJson(`${LAYER}/query?${new URLSearchParams({ where: '1=1', returnCountOnly: 'true', f: 'json' })}`, 'The parcel layer\'s count');
  // The layer has a row for each address on a parcel.
  const parcels = new Map();
  let total = 0;
  for await (const row of cached(path.join(work, 'al-jefferson', 'parcels.jsonl.gz'), () => layerRows(LAYER, COLUMNS, { pageSize: 1000 }))) {
    total += 1;
    const number = word(row.PID);
    if (!number) continue;
    if (!parcels.has(number)) parcels.set(number, []);
    parcels.get(number).push(row);
  }
  if (total < 0.99 * count) throw new Error(`Only ${total} of ${COUNTY}'s ${count} rows were there to read`);
  const records = [];
  for (const [number, rows] of parcels) {
    const [row] = rows;
    const [land, building] = [row.PrevParcelLand || 0, row.PrevParcelImp || 0];
    const kind = (unit) => {
      if (!building) return row.TotalMHValue > 0 ? ['property', 'mobile_home'] : ['parcel', null];
      return unit ? ['unit', 'condo'] : ['property', null];
    };
    records.push(...parcelRecords({
      fips: FIPS, county: COUNTY, number, kind, words: building ? null : row.TotalMHValue > 0 ? 'Manufactured home' : 'Vacant land',
      // The county calls these the values of the year before its record year.
      market: row.PrevParcelTotal, land, building, valueYear: row.RecordYear > 2000 ? row.RecordYear - 1 : null, drawnAcres: row.GIS_ACRES,
    }, rows.map((own) => ({ line: lineOf(own), unit: own.APARTMENT, city: own.Property_City, zip: own.ZIP })), day));
  }
  log(`${COUNTY}: ${records.length} addresses on ${parcels.size} parcels`);
  if (records.length < 300000) throw new Error(`Only ${records.length} of ${COUNTY}'s addresses were read: the layer has changed`);
  for (const building of condoBuildings(records, { fips: FIPS, county: COUNTY })) records.push(building);
  yield { fips: FIPS, state: 'AL', name: COUNTY, publisher: COUNTY, dataset: 'parcels', method: 'county', source: 'al-jefferson', as_of: day, stale_after_days: 450, records };
}

module.exports = {
  build,
  dictionary: { layer: LAYER, facts: { market_value: 'PrevParcelTotal', market_land_value: 'PrevParcelLand', market_building_value: 'PrevParcelImp', value_year: 'RecordYear', lot_acres: 'GIS_ACRES' } },
};
