'use strict';
// Kansas counties from parcel layers on their own ArcGIS Online accounts (all read December 22, 2026). The Appraisers' values are market values. K.S.A. 45-230 bars using any of them to
// sell to the people listed; owner and mailing columns are never asked for.
//   Montgomery (Independence, Coffeyville): the county's parcels, with year built, value and the last sale
//   Geary (Junction City), Ford (Dodge City), Harvey (Newton): the county's parcels, the first and last with values
//   Franklin (Ottawa): the county's parcels, whose lots are measured on the map
// None of them limits use, on the layer or on the county's own pages. No bedrooms or baths.

const { severalLayers } = require('../lib/one-layer.cjs');
const { mapped, wholeAddress } = require('../lib/mapped-layer.cjs');
const { censusZones } = require('../lib/zip-zones.cjs');
const { kindInWords } = require('../lib/state-classes.cjs');

/** Kansas's property classes, by their letter: R residential, V a vacant lot, F a farmstead home, M a manufactured home on someone else's land, A farmland. */
const byLetter = (column) => ({ columns: [column], of: (row, unit) => {
  const said = String(row[column] || '').trim().toUpperCase();
  const letter = /^[A-Z]\b/.exec(said)?.[0];
  return letter ? { R: ['property', null], F: ['property', null], M: ['property', 'mobile_home'], V: ['parcel', null], A: ['parcel', null] }[letter] || ['other', null] : kindInWords(said, unit);
} });

/** What stands on it, by the American Planning Association's function codes (LBCS), as in Shawnee County: 1101 a house, 1102 to 1109 and 1180 a few homes together, 117x apartments, 9010 and 99xx land. */
function byFunction(row, unit) {
  const code = String(row.flbcsfunc ?? '');
  if (code === '1101') return ['property', 'house'];
  if (code === '1150') return unit ? ['unit', 'condo'] : ['property', 'townhouse'];
  if (code === '1160') return ['property', 'mobile_home'];
  if (/^110[2-9]$|^1180$/.test(code)) return ['building', 'multi_unit'];
  if (/^117\d$/.test(code)) return ['building', 'apartment'];
  if (/^9020$|^1199$/.test(code)) return ['property', null];
  return /^(?:99\d\d|9010|9050)$/.test(code) ? ['parcel', null] : ['other', null];
}

module.exports = severalLayers('ks-counties', [
  mapped({
    fips: '20125', state: 'KS', name: 'Montgomery County', publisher: 'Montgomery County', dataset: 'parcels',
    layer: 'https://services8.arcgis.com/NlV1tPHJ1eShmjwO/arcgis/rest/services/MontgomeryCountyKS_BeaconUpdated/FeatureServer/2', zones: () => censusZones('673'), least: 12000,
    number: 'ParcelID', line: 'Situs', city: 'SitusCity', market: 'Value', year: 'YearBuilt', acres: 'Acreage', areas: '3420', kind: byLetter('Class'), sale: { price: 'SalePrice', date: 'SaleDate', good: { columns: ['ValidSale'], of: (row) => /^(?:Y|V|1|TRUE)/i.test(row.ValidSale || '') } },
  }),
  mapped({
    fips: '20061', state: 'KS', name: 'Geary County', publisher: 'Geary County', dataset: 'parcels',
    layer: 'https://services6.arcgis.com/FV7KF2rCsQjt0P3e/arcgis/rest/services/GeCo_Parcel_Ownership/FeatureServer/0', zones: () => censusZones('664', '674', '668'), least: 8000,
    number: 'PIN', ...wholeAddress('PROPADDR', 'KS'), unit: 'UNITNUMBER', market: 'FINALVALUE', acres: 'TOTACRES', kind: byLetter('PROPTYPE'),
  }),
  mapped({
    fips: '20057', state: 'KS', name: 'Ford County', publisher: 'Ford County', dataset: 'parcels',
    layer: 'https://services7.arcgis.com/QfD34vvHtHcH5kGh/arcgis/rest/services/Parcels_/FeatureServer/2', zones: () => censusZones('678'), least: 9000,
    number: 'ParcelID', line: 'siteaddres', city: 'PROP_CITY', zip: 'PROP_ZIP', acres: 'Acres', kind: byLetter('PROPCLASS'),
  }),
  mapped({
    fips: '20079', state: 'KS', name: 'Harvey County', publisher: 'Harvey County', dataset: 'parcels',
    layer: 'https://services2.arcgis.com/NYSVwQ7Ci1T1U8La/arcgis/rest/services/HV_Parcels_CRS/FeatureServer/243', read: { oid: 'FID' }, zones: () => censusZones('670', '671', '674', '668'), least: 12000,
    number: 'PIDNO', ...wholeAddress('SitusAddre', 'KS'), acres: 'TotalAcres', market: 'FTV', land: 'FLV', building: 'FBV', kind: { columns: ['flbcsfunc'], of: byFunction },
    words: { columns: ['PropertyTy'], of: (row) => (/^(?:Residential|Agricultural|Farm|Commercial|Vacant)/.test(row.PropertyTy || '') ? row.PropertyTy : null) },
  }),
  mapped({
    fips: '20059', state: 'KS', name: 'Franklin County', publisher: 'Franklin County', dataset: 'parcels',
    layer: 'https://services5.arcgis.com/pGKexH20POOTuMnI/arcgis/rest/services/Franklin_Parcels_NoPII/FeatureServer/0', read: { oid: 'FID' }, zones: () => censusZones('660', '665'), areas: '3420', least: 9000,
    number: 'PropertyNu', ...wholeAddress('SitusAddre', 'KS'),
  }),
]);
