'use strict';
// Placer County, California (Roseville): "County Parcels - Public View", the county GIS division's own layer, refreshed daily, whose terms of use are one word:
// "PUBLIC" (read December 22, 2026). Each parcel's address, use, acres and the roll's assessed land and structure (Proposition 13's values). No year
// built, size, bedrooms or baths. Tax codes and the taxable flag, which can say who is excused a tax, aren't asked for.

const { parse } = require('../../../backend/services/propertyRecords/addressKey');
const { zipCode, onRecord } = require('../lib/addresses.cjs');
const { positive, put, word } = require('../lib/values.cjs');
const { mapLot } = require('../lib/held.cjs');
const { oneLayer } = require('../lib/one-layer.cjs');

const FIPS = '06061';
const COUNTY = 'Placer County';

// The county's use codes, by its own words for each: 01 "SINGLE FAM RES, HALF PLEX", 04 "SINGLE FAM RES, CONDO", 02 and 03 two and three homes, 05
// apartments, 08 and 09 mobile homes, 07 auxiliary buildings, 16 a residence on commercial land, 51 a dry farm with a residence, 00 and 10 vacant.
function useOf(code, unit) {
  if (code === '01' || code === '16' || code === '51') return ['property', 'house'];
  if (code === '04') return unit ? ['unit', 'condo'] : ['property', 'townhouse'];
  if (code === '08' || code === '09') return ['property', 'mobile_home'];
  if (code === '02' || code === '03') return ['building', 'multi_unit'];
  if (code === '05') return ['building', 'apartment'];
  return code === '00' || code === '10' ? ['parcel', null] : ['other', null];
}

module.exports = oneLayer({
  fips: FIPS, state: 'CA', name: COUNTY, publisher: COUNTY, dataset: 'parcels', source: 'ca-placer',
  layer: 'https://services9.arcgis.com/NENkjkswKTzMfG3A/arcgis/rest/services/County_Parcels_-_Public_View/FeatureServer/0',
  columns: ['Apn', 'UseCode', 'UseCodeName', 'Acres', 'GisAcres', 'FormattedSitus1', 'FormattedSitus2', 'SitusZip', 'LandValue', 'Structure'],
  read: { oid: 'ObjectID' },
  least: 150000,
  key: (row) => row.Apn,
  record: (row) => {
    const line = word(row.FormattedSitus1);
    const address = /^[1-9]/.test(line || '') ? parse(line) : null;
    if (!address?.name) return null;
    const code = String(row.UseCode ?? '').trim();
    const [kind, homeType] = useOf(code, address.unit);
    const facts = { parcel_number: String(row.Apn).trim(), county: COUNTY, fips: FIPS };
    put(facts, 'address_on_record', onRecord(line));
    put(facts, 'land_use', word(row.UseCodeName)?.replace(/-NOT ASGND$/, ''));
    put(facts, 'county_use_code', code || null);
    const [land, building] = [positive(row.LandValue), positive(row.Structure)];
    put(facts, 'assessed_value', (land || 0) + (building || 0) || null);
    put(facts, 'assessed_land_value', land);
    put(facts, 'assessed_building_value', building);
    let mapped = {};
    if (code !== '04' && kind !== 'unit') {
      const [stated, drawn] = [positive(row.Acres), positive(row.GisAcres)];
      if (stated) facts.lot_acres = stated;
      else if (drawn > 0.005) {
        facts.lot_acres = Math.round(drawn * 10000) / 10000;
        mapped = mapLot(facts, 'lot_acres');
      }
    }
    // "ROSEVILLE CA 95747"
    const city = /^(.+?),? CA\b/.exec(String(row.FormattedSitus2 ?? '').toUpperCase().trim())?.[1] || '';
    return { id: `pp:${kind}:${FIPS}:${facts.parcel_number}`, kind, home_type: homeType, address: { ...address, city, zip: zipCode(row.SitusZip) || '' }, facts, ...mapped };
  },
  facts: { assessed_value: ['LandValue', 'Structure'], assessed_land_value: 'LandValue', assessed_building_value: 'Structure', land_use: 'UseCodeName', county_use_code: 'UseCode', lot_acres: ['Acres', 'GisAcres'] },
});
