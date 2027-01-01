'use strict';
// Hawaii County, Hawaii (Hilo, Kailua-Kona): the State's copy of the county's tax parcels, dated by the State and public domain, with the county's land and building values (which are
// market values) and tax acres, and the Planning Department's address points, "for informational, planning, addressing, and general reference purposes" (read December
// 22, 2026). No year built, size, bedrooms or sales: the county's own extracts sit behind pages that ask scripts to stay out. The columns that name an owner or say whether the
// owner lives there (the tax class among them) and the exemptions are never asked for.

const path = require('node:path');
const { oneLayer } = require('../lib/one-layer.cjs');
const { parcelRecords } = require('../lib/parcel-addresses.cjs');
const { addressesByParcel } = require('../lib/address-lists.cjs');
const { censusZones } = require('../lib/zip-zones.cjs');
const { word } = require('../lib/values.cjs');

const [FIPS, COUNTY] = ['15001', 'Hawaii County'];
const POINTS = 'https://services1.arcgis.com/C2LPusZs5OXNGFDn/arcgis/rest/services/Address_Points/FeatureServer/2';

let addresses = null;
module.exports = oneLayer({
  fips: FIPS, state: 'HI', name: COUNTY, publisher: 'County of Hawaii', dataset: 'tax parcels and address points', source: 'hi-hawaii',
  layer: 'https://geodata.hawaii.gov/arcgis/rest/services/ParcelsZoning/MapServer/5',
  columns: ['tmk', 'landvalue', 'bldgvalue', 'taxacres', 'gisacres'],
  read: { oid: 'objectid', pageSize: 1000, outlines: true },
  // The State writes the day it took the county's file: "Source: County of Hawaii, April 27, 2026".
  asOf: ({ description, copyrightText }) => {
    const [day] = /(?:January|February|March|April|May|June|July|August|September|October|November|December) \d{1,2}, 20\d\d/.exec(`${description} ${copyrightText}`) || [];
    return day && new Date(`${day} UTC`).toISOString().slice(0, 10);
  },
  stale_after_days: 600,
  least: 75000,
  before: async (work) => {
    addresses = await addressesByParcel(path.join(work, 'hi-hawaii', 'addresses.jsonl.gz'), POINTS, {
      columns: ['TMK', 'ADDRESSNUM', 'ADDRESSSUF', 'SDIRPRE', 'SFEANME', 'SFEATYP', 'SDIRSUF', 'ZIPCODE'], parcel: (row) => row.TMK, least: 80000,
      address: (row) => ({ line: [`${word(row.ADDRESSNUM) || ''}${/^[A-Z]$/i.test(row.ADDRESSSUF || '') ? row.ADDRESSSUF : ''}`, row.SDIRPRE, row.SFEANME, row.SFEATYP, row.SDIRSUF].map(word).filter(Boolean).join(' '), zip: row.ZIPCODE }),
    });
  },
  zones: () => censusZones('967'),
  key: (row) => row.tmk,
  record: (row, { today, pieces }) => {
    const [land, building] = [row.landvalue || 0, row.bldgvalue || 0];
    return parcelRecords({
      fips: FIPS, county: COUNTY, number: row.tmk, kind: () => (building ? ['property', null] : ['parcel', null]), words: building ? null : 'Vacant land', market: land + building, land, building, acres: row.taxacres, drawnAcres: pieces === 1 ? row.gisacres : null,
    }, addresses.get(String(row.tmk)) || [], today);
  },
  facts: { market_value: ['landvalue', 'bldgvalue'], market_land_value: 'landvalue', market_building_value: 'bldgvalue', lot_acres: ['taxacres', 'gisacres'] },
});
