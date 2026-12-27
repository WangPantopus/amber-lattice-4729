'use strict';
// Virginia counties and cities from their own public map layers, outside the state's parcel map of the others (va-parcels.cjs), with no limit on use stated on them or on the places' own pages (all read
// December 22, 2026). Each layer was posted once, so its values and sales are left out once they're two years old. Owner, buyer and mailing columns are never asked for, nor anything that says whether a home is
// rented or gets the owner's mail.
//   Augusta (Fishersville, Stuarts Draft, Verona): the county's parcels of January 2024, with year built
//   Botetourt (Daleville, Fincastle, Buchanan): the county's parcels of July 2024, with year built. Its size column doesn't say what it counts, so it isn't read
//   Williamsburg, an independent city: its parcels of June 2024 with the Assessor's facts: year built, living area, stories, bedrooms and baths
//   Charles City: the county's own parcels, as its public viewer draws them, "for informational purposes only" (read December 23, 2026), with the Assessor's facts: year built, size, bedrooms, baths, the
//     assessment of 2022 and the last sale
//   Highland (Monterey): the county's own parcels, only disclaimers (read December 23, 2026), with year built, stories, bedrooms, baths and market value
//   Greene (Stanardsville, Ruckersville): the county's own parcels and address points, as its public map draws them, only a disclaimer (read December 23, 2026), with lot measured on the map
//   Harrisonburg, an independent city: the parcels and addresses behind its own property map, with lot (read December 23, 2026). "These real estate assessment records are public information", its Real Estate office
//     says. Each address is matched to the parcel it stands on and says whether it's a home. The layer's state codes have no list, and the city's values are on a page for one home at a time
//   Bath (Warm Springs, Hot Springs, Millboro): the county's parcels of May 2026 as the Central Shenandoah Planning District Commission posts them, no terms on them and "for planning purposes only" on its map (read December 23, 2026), with
//     class, value, year built and lot. Its columns for size, rooms and baths are empty, and the owner's name and mail are never asked for
//   Campbell (Rustburg, Altavista): the county GIS Office's own parcels and 911 addresses, only a disclaimer (read December 23, 2026), with its open real estate records: class, market value, the last sale, and each dwelling's year, size, stories, bedrooms and baths

const path = require('node:path');
const { severalLayers } = require('../lib/one-layer.cjs');
const { mapped } = require('../lib/mapped-layer.cjs');
const { censusZones } = require('../lib/zip-zones.cjs');
const { buildingTable } = require('../lib/building-table.cjs');
const { positive } = require('../lib/values.cjs');
const { parcelRecords, homesFirst } = require('../lib/parcel-addresses.cjs');
const { addressPoints, addressesByPlace } = require('../lib/address-lists.cjs');

const GREENE = 'https://services5.arcgis.com/OWz71YRmWgyfluIY/arcgis/rest/services/';
const HARRISONBURG = 'https://gis.harrisonburgva.gov/arcgis/rest/services/CityServices/MyParcelTaxData/MapServer/';

/** "MONTEREY VA 24465" */
const townAndZip = (column) => ({ city: { columns: [column], of: (row) => /^\s*(.*?),?\s+VA\b/i.exec(row[column] || '')?.[1] || '' }, zip: { columns: [column], of: (row) => /\b(2\d{4})\b/.exec(row[column] || '')?.[1] || '' } });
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
const CAMPBELL = 'https://services1.arcgis.com/d6RVn1EQDwncFtWo/arcgis/rest/services/';
// Campbell's buildings. A bath with three fixtures is a full one, with two a half.
const campbellHomes = buildingTable({
  fips: '51031', layer: `${CAMPBELL}Real_Estate_Improvement_Records/FeatureServer/17`, columns: ['ImprType', 'YrBuilt', 'FinSize', 'Stories', 'NumBdRms', 'Num3Baths', 'Num2Baths'], parcel: 'TaxAcct', key: 'ALTPIN', least: 18000, home: (row) => /^DWELLING/.test(row.ImprType || ''),
});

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
  mapped({
    fips: '51079', state: 'VA', name: 'Greene County', publisher: 'Greene County', dataset: 'parcels and addresses',
    layer: `${GREENE}Parcels/FeatureServer/0`, zones: () => censusZones('229', '227'), areas: '2283', least: 8900,
    number: 'PIN', list: { layer: `${GREENE}Address/FeatureServer/0`, columns: ['FULLADDR', 'UNITID'], line: (row) => row.FULLADDR, unit: (row) => row.UNITID },
  }),
  mapped({
    fips: '51036', state: 'VA', name: 'Charles City County', publisher: 'Charles City County', dataset: 'parcels and assessments',
    layer: 'https://services5.arcgis.com/7ELQsoO4nWXrJNri/arcgis/rest/services/Parcels_with_Sales_Valuation_and_Reports/FeatureServer/0', zones: () => censusZones('230', '231', '232'), least: 3000,
    number: 'MAP_PIN', line: 'Prop_Address', city: 'Prop_City', zip: 'Prop_Zip', acres: 'Acreage', year: 'Year_Built', sqft: 'Total_Sqft', beds: 'Num_Bedrooms', full: 'Num_Baths', half: 'Num_Half_Baths', market: 'Total_Value', land: 'Total_Land', building: 'Total_Imp', valueYear: 'Year_Assd',
    sale: { price: 'Sale_Amount', date: 'Sale_Date' },
    kind: { columns: ['Use_Class', 'Dwl_Type', 'Total_Imp'], of: (row) => {
      const [use, dwelling] = [row.Use_Class, row.Dwl_Type].map((text) => String(text ?? '').toUpperCase());
      if (/^\/(?:COMMERCIAL|EXEMPT)/.test(use)) return ['other', null];
      if (/^\/MULTI-FAM/.test(use)) return ['building', null];
      return Number(row.Total_Imp) > 0 ? ['property', /DOUBLEWIDE|SINGLEWIDE|SW ?\/? ?MH|DWMH/.test(dwelling) ? 'mobile_home' : null] : ['parcel', null];
    } },
  }),
  mapped({
    fips: '51091', state: 'VA', name: 'Highland County', publisher: 'Highland County', dataset: 'parcels',
    layer: 'https://services7.arcgis.com/nMfXWhdCyTwElIOK/arcgis/rest/services/Parcels/FeatureServer/0', zones: () => censusZones('244', '229'), least: 2000,
    number: 'AMMAP_', id: 'AMMAP_', line: 'ParcelAddress1', ...townAndZip('ParcelAddress2'), acres: 'AMACRE', year: 'AMYBLT', stories: 'AM_STR', beds: 'AM_BDR', full: 'AM_BTH', half: 'AMHBTH', market: 'AMMKVL',
    kind: { columns: ['AMDWEL', 'AMYBLT'], of: (row) => { const words = String(row.AMDWEL ?? '').trim(); return /^DWELL/.test(words) || (!words && Number(row.AMYBLT) > 1600) ? ['property', null] : /^VACANT$|^$/.test(words) ? ['parcel', null] : ['other', null]; } },
  }),
  mapped({
    fips: '51031', state: 'VA', name: 'Campbell County', publisher: 'Campbell County GIS Office', dataset: 'parcels and 911 addresses',
    layer: `${CAMPBELL}Parcel_Ownership/FeatureServer/6`, zones: () => censusZones('245', '241'), areas: '2284', least: 23900, before: campbellHomes.before,
    // MAPNO is the map's sheet, not the parcel.
    number: 'ACCOUNT', market: sum('LANDMARKET', 'IMPROVEMEN'), land: 'LANDMARKET', building: 'IMPROVEMEN', sale: { price: 'SALE1AMT', date: 'SALE1D' },
    year: campbellHomes.says('YrBuilt'), sqft: campbellHomes.says('FinSize'), stories: campbellHomes.says('Stories'), beds: campbellHomes.says('NumBdRms'), full: campbellHomes.says('Num3Baths'), half: campbellHomes.says('Num2Baths'),
    list: { layer: `${CAMPBELL}911_Addresses/FeatureServer/11`, columns: ['FULLADDR', 'UNITID', 'ZIP_CODE'], line: (row) => row.FULLADDR, unit: (row) => row.UNITID, zip: (row) => row.ZIP_CODE },
  }),
  mapped({
    fips: '51017', state: 'VA', name: 'Bath County', publisher: 'Bath County and the Central Shenandoah Planning District Commission', dataset: 'parcels of May 2026',
    layer: 'https://services2.arcgis.com/VkOe3q7u7LGe1XcE/arcgis/rest/services/BathCoVA_Parcels_20260529/FeatureServer/0', read: { oid: 'FID' }, zones: () => censusZones('244'), areas: '2283', least: 2500, slow: true,
    number: 'PARCEL_IDF', line: { columns: ['MHSE_', 'MSTRT'], of: (row) => (Number(row.MHSE_) > 0 && !/^UNASSIGNED/i.test(row.MSTRT || '') ? `${Number(row.MHSE_)} ${row.MSTRT ?? ''}` : '') }, market: 'MTOTPR', land: 'MTOTLD', building: 'MIMPRV', year: 'MYRBLT', acres: 'MACRE_',
    // Virginia's classes: 1 and 2 homes, 3 several homes, 4 business, 5 and 6 farms, 7 what isn't taxed.
    kind: { columns: ['MLUSE', 'MIMPRV'], of: (row) => {
      const [letter] = String(row.MLUSE ?? '');
      if (letter === '3') return ['building', null];
      return /[1256]/.test(letter || '') ? [Number(row.MIMPRV) > 0 ? 'property' : 'parcel', null] : ['other', null];
    } },
    words: { columns: ['MLUSE'], of: (row) => ({ 1: 'Residential', 2: 'Residential', 5: 'Agricultural', 6: 'Agricultural' }[String(row.MLUSE ?? '')[0]] || null) },
  }),
]);
