'use strict';
// Illinois counties with an open parcel layer and little else in it (all read December 22, 2026):
//   McHenry (Crystal Lake, McHenry, Woodstock): the county GIS office's tax parcels, no terms stated on the layer; the county's own sites turn scripts away.
//     A second layer has assessed values without saying which year's, so they're left out
//   Madison (Granite City, Alton, Edwardsville): the county GIS department's parcels, CC BY 4.0, credited on the data sources page
//   McLean (Bloomington, Normal): the county's open data parcels and addresses, "for display and reference purposes only". The addresses don't say which parcel
//     they're on, so each is matched to the parcel it stands on
// Address, class (McHenry) and lot. No year built, size, bedrooms or sales. Owner and mailing columns are never asked for.

const path = require('node:path');
const { word } = require('../lib/values.cjs');
const { severalLayers, homeRecord } = require('../lib/one-layer.cjs');
const { parcelRecords } = require('../lib/parcel-addresses.cjs');
const { addressPoints, addressesByPlace } = require('../lib/address-lists.cjs');
const { illinois, illinoisWords } = require('../lib/state-classes.cjs');

const MCLEAN = 'https://www.mcgisweb.org/mcgc/rest/services/OpenData/';

let addresses = null;
module.exports = severalLayers('il-counties', [
  {
    fips: '17111', state: 'IL', name: 'McHenry County', publisher: 'McHenry County', dataset: 'tax parcels',
    layer: 'https://services1.arcgis.com/6iYC5AXXYapRVNzl/arcgis/rest/services/McHenry_County_TaxParcels/FeatureServer/0',
    columns: ['ParcelNumber', 'SiteAddress', 'SiteCity', 'SiteZip', 'PropertyClass', 'ParcelArea'],
    least: 120000,
    key: (row) => row.ParcelNumber,
    record: (row, { today }) => {
      const code = String(row.PropertyClass || '').trim();
      return homeRecord({
        fips: '17111', county: 'McHenry County', number: row.ParcelNumber, line: row.SiteAddress, city: row.SiteCity, zip: row.SiteZip, kind: () => illinois(code), words: illinoisWords(code), code,
        drawnSqft: row.ParcelArea,
      }, today);
    },
    facts: { lot_sqft: 'ParcelArea', county_use_code: 'PropertyClass' },
  },
  {
    fips: '17119', state: 'IL', name: 'Madison County', publisher: 'Madison County, Illinois GIS Department', dataset: 'parcels (CC BY 4.0)',
    layer: 'https://services.arcgis.com/Z0kKj2K728ngqqrp/arcgis/rest/services/County_Parcels/FeatureServer/12',
    columns: ['PIN', 'NUM', 'NUM_SUFF', 'ST_PRE', 'ST_NAME', 'ST_TYPE', 'ST_POST', 'CITY', 'ZIP', 'SQFT'],
    least: 105000,
    key: (row) => row.PIN,
    record: (row, { today }) => homeRecord({
      fips: '17119', county: 'Madison County', number: row.PIN, line: [`${word(row.NUM) || ''}${/^[A-Z]$/.test(row.NUM_SUFF || '') ? row.NUM_SUFF : ''}`, row.ST_PRE, row.ST_NAME, row.ST_TYPE, row.ST_POST].map(word).filter(Boolean).join(' '),
      city: row.CITY, zip: row.ZIP, kind: () => ['property', null], drawnSqft: row.SQFT,
    }, today),
    facts: { lot_sqft: 'SQFT' },
  },
  {
    fips: '17113', state: 'IL', name: 'McLean County', publisher: 'McLean County', dataset: 'parcels and addresses',
    layer: `${MCLEAN}Parcels/FeatureServer/2`,
    columns: ['PIN', 'COMPUTED_AC'],
    least: 48000,
    before: async (work) => {
      const dir = path.join(work, 'il-counties', '17113');
      const points = await addressPoints(path.join(dir, 'points.jsonl.gz'), `${MCLEAN}McLeanCo/MapServer/0`, {
        columns: ['ADDRESS', 'Unit', 'Post_Comm', 'Post_Code'], options: { oid: 'OBJECTID_1' }, line: (row) => row.ADDRESS, unit: (row) => row.Unit, city: (row) => row.Post_Comm,
        // "WTG" is a wind turbine.
        zip: (row) => (/^WTG/.test(row.Unit || '') ? null : row.Post_Code),
      });
      addresses = await addressesByPlace(path.join(dir, 'shapes.jsonl.gz'), `${MCLEAN}Parcels/FeatureServer/2`, { field: 'PIN', points });
    },
    key: (row) => row.PIN,
    record: (row, { today, pieces }) => parcelRecords({
      fips: '17113', county: 'McLean County', number: row.PIN, kind: () => ['property', null], drawnAcres: pieces === 1 ? row.COMPUTED_AC : null,
    }, addresses.get(String(row.PIN).trim()) || [], today),
    facts: { lot_acres: 'COMPUTED_AC' },
  },
]);
