'use strict';
// Alameda County, California (Oakland): "Parcels" on the county's own ArcGIS Online, kept by its Information Technology Department: each parcel's address, use
// and the roll's assessed land and improvements. No terms stated; the Assessor's use codes are "for assessment purposes only" and the county isn't
// liable for errors in them (Revenue and Taxation Code 408.3(d); read December 22, 2026). The Assessor sells the year built, size, bedrooms and
// baths. Values are Proposition 13's. The homeowner's exemption, the net value (which gives it away) and mailing columns are never asked for.

const { parse } = require('../../../backend/services/propertyRecords/addressKey');
const { zipCode, onRecord } = require('../lib/addresses.cjs');
const { positive, put, word } = require('../lib/values.cjs');
const { mapLot } = require('../lib/held.cjs');
const { oneLayer } = require('../lib/one-layer.cjs');

const FIPS = '06001';
const COUNTY = 'Alameda County';

// The Assessor's use codes (propinfo.acgov.org/UseCodeList), a leading zero dropped.
function useOf(code, unit) {
  if (/^1[0-9](?:9[0-9]|66)$/.test(code) || /^739\d$|^7090$|^7790$/.test(code)) return ['other', null, 'Common area'];
  if (/^10\d\d$|^0?(?:800|840)$/.test(code)) return ['parcel', null, 'Vacant residential land'];
  if (/^11[0-6]\d$|^1[23]\d\d$|^1[678]\d\d$|^0?9[04]0$|^51\d\d$/.test(code)) return ['property', code === '1850' || code === '1860' ? 'townhouse' : 'house', 'Single-family home'];
  if (/^14\d\d$/.test(code)) return ['property', 'townhouse', 'Duet home'];
  if (/^15\d\d$/.test(code)) return ['property', 'townhouse', 'Townhouse'];
  if (/^19\d\d$/.test(code)) return ['property', code === '1900' ? 'mobile_home' : null, code === '1900' ? 'Manufactured home' : null];
  if (/^73\d\d$/.test(code)) return unit ? ['unit', 'condo', 'Condominium'] : ['property', 'townhouse', 'Condominium'];
  if (/^0?[67]00$|^52\d\d$/.test(code)) return ['property', 'mobile_home', 'Manufactured home'];
  if (/^2\d\d\d$/.test(code)) return ['building', 'multi_unit', 'Two to four homes'];
  if (/^7[1-8]\d\d$/.test(code)) return ['building', 'apartment', 'Five or more homes'];
  return ['other', null, null];
}

module.exports = oneLayer({
  fips: FIPS, state: 'CA', name: COUNTY, publisher: COUNTY, dataset: 'parcels', source: 'ca-alameda',
  layer: 'https://services5.arcgis.com/ROBnTHSNjoZ2Wm1P/arcgis/rest/services/Parcels/FeatureServer/0',
  columns: ['APN', 'SitusStreetNumber', 'SitusStreetName', 'SitusUnit', 'SitusCity', 'SitusZip', 'Land', 'Imps', 'UseCode', 'CENTROID_Y', 'Shape__Area'],
  least: 400000,
  key: (row) => row.APN,
  record: (row) => {
    const number = word(row.SitusStreetNumber);
    const street = word(row.SitusStreetName);
    const address = street && /^[1-9]/.test(number || '') ? parse(`${number} ${street}`, word(row.SitusUnit) || '') : null;
    if (!address) return null;
    const code = String(row.UseCode ?? '').trim();
    const [kind, homeType, use] = useOf(code, address.unit);
    const facts = { parcel_number: String(row.APN).trim(), county: COUNTY, fips: FIPS };
    put(facts, 'address_on_record', onRecord(`${number} ${street}`, word(row.SitusUnit) || ''));
    put(facts, 'land_use', use);
    put(facts, 'county_use_code', code || null);
    const [land, building] = [positive(row.Land), positive(row.Imps)];
    put(facts, 'assessed_value', (land || 0) + (building || 0) || null);
    put(facts, 'assessed_land_value', land);
    put(facts, 'assessed_building_value', building);
    // The map's square meters are a web map's, which grow toward the poles. A condominium's shape is its complex's.
    let mapped = {};
    const latitude = (2 * Math.atan(Math.exp(row.CENTROID_Y / 6378137)) - Math.PI / 2);
    const sqft = positive(row.Shape__Area) * Math.cos(latitude) ** 2 * 10.7639;
    if (!/^73/.test(code) && kind !== 'unit' && sqft > 200) {
      facts.lot_sqft = Math.round(sqft);
      mapped = mapLot(facts, 'lot_sqft');
    }
    return { id: `pp:${kind}:${FIPS}:${facts.parcel_number}`, kind, home_type: homeType, address: { ...address, city: (word(row.SitusCity) || '').toUpperCase(), zip: zipCode(row.SitusZip) || '' }, facts, ...mapped };
  },
  facts: { assessed_value: ['Land', 'Imps'], assessed_land_value: 'Land', assessed_building_value: 'Imps', county_use_code: 'UseCode', lot_sqft: 'Shape__Area' },
});
