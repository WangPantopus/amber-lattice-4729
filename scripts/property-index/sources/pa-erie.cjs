'use strict';
// Erie County, Pennsylvania: the county's own tax parcels and 911 address points on its ArcGIS Online. The county says it makes its GIS data available to the
// public, disclaims accuracy, and states no limit on use (read December 22, 2026). Address, use, floor area, acres and assessed value (of the last
// reassessment, not today's market). No year built, bedrooms or baths. Owner, homestead, tax abatement and veterans' exemption columns are in
// the layer: none is asked for, and a use code that says a home is exempt for a veteran is left off its record.

const path = require('node:path');
const { cachedLayer } = require('../lib/tables.cjs');
const { streetParts, zipCode } = require('../lib/addresses.cjs');
const { oneLayer, homeRecord } = require('../lib/one-layer.cjs');
const { word } = require('../lib/values.cjs');

const [FIPS, COUNTY] = ['42049', 'Erie County'];
const HOST = 'https://services8.arcgis.com/4poIUqCYi9mOOXhk/arcgis/rest/services/';

/** The county's 911 address points, for the ZIPs its parcels leave out. */
async function addressPoints(work) {
  const listed = [];
  for await (const row of cachedLayer(path.join(work, 'pa-erie', 'addresses.jsonl'), `${HOST}ECDOPS2017_DBO_SiteStructureAddressPoints2026_07_21/FeatureServer/0`, ['Add_Number', 'St_PreDir', 'St_PreTyp', 'St_Name', 'St_PosTyp', 'St_PosDir', 'Post_Comm', 'Post_Code'], { points: true })) {
    const name = [row.St_PreTyp, row.St_Name].map(word).filter(Boolean).join(' ');
    const address = name && streetParts({ number: row.Add_Number, pre: row.St_PreDir, name, suffix: row.St_PosTyp, post: row.St_PosDir });
    if (address && zipCode(row.Post_Code) && Number.isFinite(row._lng) && Number.isFinite(row._lat)) listed.push({ ...address, zip: zipCode(row.Post_Code), city: word(row.Post_Comm)?.toUpperCase(), x: row._lng, y: row._lat });
  }
  return listed;
}

function kindOf(code, unit) {
  if (/^R-(?:10|11|60)$|^E-12$/.test(code)) return ['property', 'house'];
  if (code === 'R-50') return unit ? ['unit', 'condo'] : ['property', 'townhouse'];
  if (/^R-7\d$/.test(code)) return ['property', 'mobile_home'];
  if (/^R-(?:20|30|90)$/.test(code)) return ['building', 'multi_unit'];
  if (/^A-/.test(code)) return ['building', 'apartment'];
  // A farm, and R-40 and R-61, a few homes the county's list doesn't explain.
  if (/^F-|^R-(?:40|61)$/.test(code)) return ['property', null];
  return /^(?:R-00|V-[124]0)$/.test(code) ? ['parcel', null] : ['other', null];
}
const WORDS = { house: 'Single-family home', townhouse: 'Condominium', mobile_home: 'Manufactured home', multi_unit: 'Several homes', apartment: 'Apartments' };

module.exports = oneLayer({
  fips: FIPS, state: 'PA', name: COUNTY, publisher: COUNTY, dataset: 'tax parcels', source: 'pa-erie',
  layer: `${HOST}Parcels/FeatureServer/0`,
  columns: ['TaxPin', 'StreetNumb', 'StreetNu_1', 'StreetDire', 'StreetName', 'StreetSuff', 'LUC', 'Acres', 'SqFt', 'LandValue', 'BuildingVa', 'TotalValue', 'ZoningDesc'],
  place: addressPoints,
  least: 85000,
  key: (row) => row.TaxPin,
  record: (row, { today, pieces }) => {
    const code = String(row.LUC || '').trim();
    const [kind, home] = kindOf(code);
    // A half number is part of the number; the rest of that column is units and lots.
    const half = /^1\/2$/.test(String(row.StreetNu_1 || '').trim()) ? '1/2' : '';
    return homeRecord({
      fips: FIPS, county: COUNTY, number: row.TaxPin, line: [Number(row.StreetNumb) || '', half, word(row.StreetDire), word(row.StreetName), word(row.StreetSuff)].filter(Boolean).join(' '), kind: (unit) => kindOf(code, unit), words: WORDS[home] || (kind === 'parcel' ? 'Vacant land' : null), code: /^E-/.test(code) ? null : code,
      sqft: row.SqFt, zoning: row.ZoningDesc, assessed: row.TotalValue, land: row.LandValue, building: row.BuildingVa, acres: pieces === 1 ? row.Acres : null, shared: code === 'R-50',
    }, today);
  },
  facts: { living_sqft: 'SqFt', gross_sqft: 'SqFt', assessed_value: 'TotalValue', assessed_land_value: 'LandValue', assessed_building_value: 'BuildingVa', lot_acres: 'Acres', zoning: 'ZoningDesc', county_use_code: 'LUC' },
});
