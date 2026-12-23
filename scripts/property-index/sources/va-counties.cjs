'use strict';
// Virginia counties and cities from their own public map layers, outside the state's parcel map of the others (va-parcels.cjs), with no limit on use stated on them or on the places' own pages (all read
// December 22, 2026). Each layer was posted once, so its values and sales are left out once they're two years old. Owner, buyer and mailing columns are never asked for, nor anything that says whether a home is
// rented or gets the owner's mail.
//   Augusta (Fishersville, Stuarts Draft, Verona): the county's parcels of January 2024, with year built
//   Botetourt (Daleville, Fincastle, Buchanan): the county's parcels of July 2024, with year built. Its size column doesn't say what it counts, so it isn't read
//   Williamsburg, an independent city: its parcels of June 2024 with the Assessor's facts: year built, living area, stories, bedrooms and baths
//   Harrisonburg, an independent city: the parcels and addresses behind its own property map, with lot (read December 23, 2026). "These real estate assessment records are public information", its Real Estate office
//     says. Each address is matched to the parcel it stands on and says whether it's a home. The layer's state codes have no list, and the city's values are on a page for one home at a time

const path = require('node:path');
const { severalLayers } = require('../lib/one-layer.cjs');
const { mapped } = require('../lib/mapped-layer.cjs');
const { censusZones } = require('../lib/zip-zones.cjs');
const { positive } = require('../lib/values.cjs');
const { parcelRecords, homesFirst } = require('../lib/parcel-addresses.cjs');
const { addressPoints, addressesByPlace } = require('../lib/address-lists.cjs');

const HARRISONBURG = 'https://gis.harrisonburgva.gov/arcgis/rest/services/CityServices/MyParcelTaxData/MapServer/';

const sum = (...columns) => ({ columns, of: (row) => columns.reduce((total, name) => total + (Number(row[name]) || 0), 0) || null });
/** A house's column, or a condominium's. */
const either = (name) => ({ columns: [`RES_${name}`, `CDU_${name}`], of: (row) => positive(row[`RES_${name}`]) || positive(row[`CDU_${name}`]) });

/** The city's name for the use, or for the building there: "Single Family Residences", "Town Houses", "Smokehouse". */
function williamsburg(row, unit) {
  const use = String(row.Address_Planning_Use_Group ?? '').trim();
  if (/^Single Family Res/.test(use)) return ['property', 'house'];
  if (use === 'Town Houses') return ['property', 'townhouse'];
  if (use === 'Condominium') return unit ? ['unit', 'condo'] : ['property', 'townhouse'];
  if (/^(?:Duplex|Triplex)$/.test(use)) return ['building', 'multi_unit'];
  if (use === 'Multi Family Building') return ['building', 'apartment'];
  if (use === 'Residential Vacant') return ['parcel', null];
  // Anything with bedrooms is lived in, whatever else it's called.
  return positive(row.RES_Bedrooms) || positive(row.CDU_Bedrooms) || /^(?:Single Family Conversion|Apartment Unit|Colonial House|Parcel Address|)$/.test(use) ? ['property', null] : ['other', null];
}
const HOMES = { house: 'Single-family home', townhouse: 'Townhouse', condo: 'Condominium', multi_unit: 'Two to four homes', apartment: 'Apartments' };

const AUGUSTA = { Apartments: ['building', 'apartment'], Duplex: ['building', 'multi_unit'], 'Mobile Home Park': ['building', null] };
const NOT_HOMES = /^(?:Commercial|Church|Local Govt|Industrial|State Govt|HOA|Other Non-Profit Org|Federal Govt|Public Utility|School|(?:Active|Inactive) Mineral|Railroad)$/;

let addresses = null;
module.exports = severalLayers('va-counties', [
  {
    fips: '51660', state: 'VA', name: 'City of Harrisonburg', publisher: 'City of Harrisonburg', dataset: 'parcels and addresses',
    layer: `${HARRISONBURG}0`,
    columns: ['TaxMapNum', 'SQFeet'],
    least: 13300,
    before: async (work) => {
      const dir = path.join(work, 'va-counties', '51660');
      const points = await addressPoints(path.join(dir, 'points.jsonl.gz'), `${HARRISONBURG}1`, {
        columns: ['FULL_ADDRE', 'SUITE_APT', 'ZIP_Code', 'HUAddr', 'ResAddr'], line: (row) => row.FULL_ADDRE, unit: (row) => row.SUITE_APT, city: () => 'HARRISONBURG', zip: (row) => row.ZIP_Code,
        use: (row) => (row.HUAddr === 'Y' || row.ResAddr === 'Y' ? 'home' : 'other'), options: { where: "Status = 'ACTIVE'" },
      });
      addresses = await addressesByPlace(path.join(dir, 'shapes.jsonl.gz'), `${HARRISONBURG}0`, { field: 'TaxMapNum', points });
    },
    key: (row) => row.TaxMapNum,
    record: (row, { today, pieces }) => {
      const [here, kind] = homesFirst(addresses.get(String(row.TaxMapNum).trim()) || []);
      return parcelRecords({ fips: '51660', county: 'City of Harrisonburg', number: String(row.TaxMapNum).replace(/\s+/g, ' ').trim(), kind: () => kind, drawnSqft: pieces === 1 ? row.SQFeet : null }, here, today);
    },
    facts: { lot_sqft: 'SQFeet' },
  },
  mapped({
    fips: '51015', state: 'VA', name: 'Augusta County', publisher: 'Augusta County', dataset: 'parcels of January 2024',
    layer: 'https://services6.arcgis.com/7gW4JD8nsTXXXxZE/arcgis/rest/services/Augusta_County_Parcels_Jan2024/FeatureServer/0', read: { oid: 'FID' }, asOf: () => '2024-01-31', zones: () => censusZones('244', '229', '228'), least: 27000, slow: true,
    number: 'MAPNO', id: 'RECNO', line: 'PROPADDRES', city: 'PROPCITY', zip: 'PROPZIP5', market: 'TOTAL_VALU', land: 'LAND_VALUE', building: 'IMPRVED_VA', acres: 'ACREAGE', drawnAcres: 'GISACRE', year: 'YEARBUILT',
    kind: { columns: ['LANDUSE', 'YEARBUILT', 'IMPRVED_VA'], of: (row) => {
      const use = String(row.LANDUSE ?? '').trim();
      if (AUGUSTA[use]) return AUGUSTA[use];
      if (NOT_HOMES.test(use)) return ['other', null];
      return [positive(row.YEARBUILT) || positive(row.IMPRVED_VA) >= 20000 ? 'property' : 'parcel', null];
    } },
  }),
  mapped({
    fips: '51023', state: 'VA', name: 'Botetourt County', publisher: 'Botetourt County', dataset: 'parcels of July 2024',
    layer: 'https://services6.arcgis.com/6h5xc2eGkGuRiFia/arcgis/rest/services/2010_Future_Land_Use_Map_with_Revisions_8_23_24_WFL1/FeatureServer/0', read: { oid: 'FID' }, asOf: () => '2024-07-17', zones: () => censusZones('240', '241', '244'), least: 13000, slow: true,
    number: 'TaxAcct', id: 'RPC', line: 'LocAddr', city: 'LocCity', zip: 'LocZip', market: 'TotVal1', land: 'LandVal1', building: sum('DwlgVal1', 'OthVal1'), acres: 'LegalAc', year: 'yrbuilt', sale: { price: 'Sale1Amt', date: 'Sale1D' },
    kind: { columns: ['NumDwlg', 'DwlgVal1', 'OthVal1'], of: (row) => [positive(row.NumDwlg) || (Number(row.DwlgVal1) || 0) + (Number(row.OthVal1) || 0) >= 20000 ? 'property' : 'parcel', null] },
  }),
  mapped({
    fips: '51830', state: 'VA', name: 'City of Williamsburg', publisher: 'City of Williamsburg', dataset: 'tax parcels of June 2024',
    layer: 'https://services1.arcgis.com/96Dq0JXOtjNW10pz/arcgis/rest/services/TaxParcels/FeatureServer/0', zones: () => censusZones('231'), least: 3500, slow: true,
    number: 'GPin', line: 'Address_Location', zip: 'Address_Zip_Code', market: 'Total_Value2024', land: 'Land_Value2024', building: 'Improvement_Value2024', valueYear: { columns: ['Total_Value2024'], of: () => 2024 }, acres: 'Total_Acres', year: 'Year_Built', sqft: either('Living_Area'),
    stories: either('Stories'), beds: either('Bedrooms'), full: either('Full_Baths'), half: either('Half_Baths'), sale: { price: 'Sale_Price', date: 'Sale_Date' },
    kind: { columns: ['Address_Planning_Use_Group', 'RES_Bedrooms', 'CDU_Bedrooms'], of: williamsburg }, words: { columns: ['Address_Planning_Use_Group'], of: (row) => HOMES[williamsburg(row, '')[1]] || (williamsburg(row, '')[0] === 'parcel' ? 'Vacant land' : null) },
    shared: { columns: ['Address_Planning_Use_Group'], of: (row) => /^Cond/.test(row.Address_Planning_Use_Group || '') },
  }),
]);
