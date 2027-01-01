'use strict';
// Idaho counties from parcel layers on their own ArcGIS Online accounts, with only disclaimers stated or none (all read December 22, 2026). Idaho keeps sale prices private, and Idaho Code 74-120
// bars using public records as a mailing or telephone list. Owner, mailing, homeowner's exemption and tax bill columns are never asked for.
//   Minidoka (Rupert): the county's parcels, with address, assessed value (full market value by law), living area and lot
//   Bonner (Sandpoint): the county's parcels and the addresses of its buildings, each matched to the parcel it stands on, with the lot measured from the map
//   Idaho County (Grangeville, Kooskia): the county's parcels, with assessed value and lot. A parcel marked not for the public isn't read
//   Franklin (Preston): the county's parcels and improvements, with year built, size, bedrooms and baths, assessed value and lot. An address the county marks confidential isn't read
//   Fremont (St. Anthony, Ashton, Island Park): the county's parcels and addresses, with the lot measured from the map (read December 23, 2026)
//   Elmore (Mountain Home): the county's parcels of May 2023 as the Idaho Transportation Department posts them, with year built, size, stories, bedrooms and baths (read December 23, 2026)
//   Benewah (St. Maries): the county's parcels as the Panhandle Health District posts them, with class and lot
// No year built, size, bedrooms or baths but in Franklin and Elmore, and in Clearwater and Minidoka as said beside them.
//   Clearwater (Orofino): the parcels of the county's public map, no terms stated on them, with class, year built, size, bedrooms and lot (read December 23, 2026). The county bars passing its address points on, so those are never read, nor the values it is
//     still working on

const path = require('node:path');
const { severalLayers, homeRecord } = require('../lib/one-layer.cjs');
const { layerRows, cached } = require('../lib/services.cjs');
const { positive, word } = require('../lib/values.cjs');
const { mapped } = require('../lib/mapped-layer.cjs');
const { censusZones } = require('../lib/zip-zones.cjs');
const { buildingTable } = require('../lib/building-table.cjs');
const { parcelRecords } = require('../lib/parcel-addresses.cjs');
const { addressPoints, addressesByPlace } = require('../lib/address-lists.cjs');

const BONNER = 'https://services3.arcgis.com/nr9kxNhUQUSKQoEO/arcgis/rest/services/Bonner_County_Base_Data/FeatureServer/';

const FRANKLIN = 'https://services9.arcgis.com/pf67TISFO3iTjgFX/arcgis/rest/services/fr_parcels_090226/FeatureServer/';
const HOUSES = /^\d+\s+(?:DWELL|Newer|Older|Contemporary|Split|Log|A frame|Cabin|Modular)/i;
let franklin = null;
/** Franklin's buildings, by parcel: the ones people live in, each a line of its own among its sheds and garages. */
async function franklinHomes(work) {
  franklin = new Map();
  for await (const row of cached(path.join(work, 'id-counties', '16041', 'improvements.jsonl.gz'), () => layerRows(`${FRANKLIN}3`, ['PIN', 'ImpType', 'HouseType', 'YrBlt', 'EffYrBlt', 'FinArea', 'Flrs', 'BedRmCnt', 'BathRmCnt'], { pageSize: 1000 }))) {
    const type = String(row.ImpType ?? '').trim();
    if (type !== 'DWELL' && type !== 'MHOME') continue;
    const pin = String(row.PIN ?? '').trim();
    franklin.set(pin, [...(franklin.get(pin) || []), row]);
  }
  if (franklin.size < 3000) throw new Error('Franklin\'s improvements are no longer all there');
}

/** Idaho's categories (IDAPA 35.01.03.130): 31, 34, 37, 41 and 46 to 49 a home or a manufactured home by the land it's on; 13, 21, 35, 38, 42 business; 81 exempt. */
const HOMES = /\|(?:31|34|37|41|46|47|48|49)\|/;
const NOT_HOMES = /\|(?:13|14|16|17|21|22|27|35|36|38|39|42|43|81)\|/;

const FREMONT = 'https://services6.arcgis.com/tNgqqEFlzKrVeDPz/arcgis/rest/services/';
let addresses = null;
/** Clearwater's classes in words: "541 -Residential Imp on Cat 20", "547 - Mh Improvement on Land", "520 -Vacant Res City Lot/Ac 20", "442 - Commercial Imp on Cat 21". */
function clearwater(row) {
  const said = String(row.PropClassDescr ?? '').replace(/^\s*\d+\s*-?\s*/, '');
  if (/^(?:Attached MH|Mh? ?H? |MH )/i.test(said)) return ['property', 'mobile_home', 'Manufactured home'];
  if (/^Residential/i.test(said)) return ['property', null, 'Residential'];
  if (/Vacant|Land|Crop|Forest|Grazing/i.test(said) && !/Exempt|Waste/i.test(said)) return ['parcel', null, 'Vacant land'];
  return said ? ['other', null, null] : ['property', null, null];
}

// Clearwater's homes, from a table beside the parcels it posts for its building permits.
const clearwaterHomes = buildingTable({
  fips: '16035', layer: 'https://services2.arcgis.com/bkAz0G7Qq4dmkYCg/arcgis/rest/services/Parcels_for_Cloud_Permit/FeatureServer/2', columns: ['Fin_Liv_Area', 'Bed_Rm_Cnt'], parcel: 'PIN', key: 'PARCEL_ID_', least: 2000, read: { oid: 'LRSN' }, home: (row) => Number(row.Fin_Liv_Area) > 0,
});

module.exports = severalLayers('id-counties', [
  mapped({
    fips: '16067', state: 'ID', name: 'Minidoka County', publisher: 'Minidoka County', dataset: 'parcels',
    layer: 'https://services3.arcgis.com/0PbkQ9BQ4T40skX2/arcgis/rest/services/EDITPARCELS_TSB_DE_PIN_ExportFeatures83/FeatureServer/0', zones: () => censusZones('833'), areas: '2242', least: 5000,
    number: 'PARCEL_ID', line: 'PropStr', city: 'PropCity', zip: 'PropZip', market: 'LastAsmValue', acres: 'LglAcres',
    // The total counts a finished basement.
    sqft: { columns: ['TotFinArea', 'BsmtFinArea'], of: (row) => (Number(row.TotFinArea) || 0) - (Number(row.BsmtFinArea) || 0) || null },
  }),
  {
    fips: '16017', state: 'ID', name: 'Bonner County', publisher: 'Bonner County', dataset: 'parcels and addresses of June 2025',
    layer: `${BONNER}3`,
    columns: ['pin'],
    read: { oid: 'objectid' },
    zones: () => censusZones('838'),
    areas: '2243',
    slow: true,
    least: 22000,
    before: async (work) => {
      const dir = path.join(work, 'id-counties', '16017');
      const points = await addressPoints(path.join(dir, 'points.jsonl.gz'), `${BONNER}0`, { columns: ['fulladdr'], options: { oid: 'objectid' }, line: (row) => row.fulladdr });
      addresses = await addressesByPlace(path.join(dir, 'shapes.jsonl.gz'), `${BONNER}3`, { field: 'pin', points, read: { oid: 'objectid' } });
    },
    key: (row) => row.pin,
    record: (row, { today }) => parcelRecords({ fips: '16017', county: 'Bonner County', number: row.pin, kind: () => ['property', null], drawnSqft: row.area }, addresses.get(String(row.pin).trim()) || [], today),
    facts: { lot_sqft: 'its shape' },
  },
  mapped({
    fips: '16049', state: 'ID', name: 'Idaho County', publisher: 'Idaho County', dataset: 'parcels',
    layer: 'https://services7.arcgis.com/gqcDdwE7LMrYrEMJ/arcgis/rest/services/Parcels/FeatureServer/0', read: { where: "NotforPublic IS NULL OR NotforPublic NOT IN ('Y', 'Yes', 'YES', 'X', '1')" }, zones: () => censusZones('835', '836'), least: 6000,
    number: 'PS_PAR_15', line: 'PS_PROP_AD', zip: 'PS_PROP_ZP', market: 'PS_TOT_VAL', land: 'PS_LND_VAL', building: 'PS_IMP_VAL', acres: 'PS_PV_ACRE', drawnAcres: 'Acres',
    kind: { columns: ['PS_CATS', 'PS_IMP_VAL'], of: (row) => {
      const said = String(row.PS_CATS ?? '').replace(/\|/g, '||');
      if (HOMES.test(said)) return ['property', null];
      if (NOT_HOMES.test(said)) return ['other', null];
      return [positive(row.PS_IMP_VAL) ? 'property' : 'parcel', null];
    } },
  }),
  {
    fips: '16041', state: 'ID', name: 'Franklin County', publisher: 'Franklin County', dataset: 'parcels and improvements',
    layer: `${FRANKLIN}0`,
    columns: ['PIN', 'PropStr', 'PropCity', 'PropZip', 'LglAcres', 'LastAsmValue'],
    read: { pageSize: 1000 },
    zones: () => censusZones('832'),
    areas: '2241',
    least: 4000,
    before: franklinHomes,
    key: (row) => row.PIN,
    record: (row, { today }) => {
      if (/confidential/i.test(`${row.PropCity} ${row.PropStr}`)) return null;
      const homes = franklin.get(String(row.PIN).trim()) || [];
      const home = homes.length === 1 ? homes[0] : {};
      const mobile = homes.length && homes.every(({ ImpType: type, HouseType: house }) => String(type).trim() === 'MHOME' || /Mobile/i.test(house || ''));
      const kind = !homes.length ? [positive(row.LastAsmValue) ? 'parcel' : 'property', null] : ['property', mobile ? 'mobile_home' : homes.length === 1 && HOUSES.test(String(home.HouseType ?? '').trim()) ? 'house' : null];
      return homeRecord({
        fips: '16041', county: 'Franklin County', number: row.PIN, line: String(row.PropStr ?? '').replace(/\s*\(.*$/, ''), city: /^[A-Z][A-Z ]{2,}$/i.test(word(row.PropCity) || '') && !/AREA|RENTAL/i.test(row.PropCity) ? row.PropCity : '', zip: row.PropZip, kind: () => kind, words: { house: 'Single-family home', mobile_home: 'Manufactured home' }[kind[1]] || null,
        market: row.LastAsmValue, year: home.YrBlt, effective: home.EffYrBlt, sqft: home.FinArea, beds: home.BedRmCnt, baths: home.BathRmCnt, acres: row.LglAcres, drawnSqft: row.area,
      }, today);
    },
    facts: { year_built: 'YrBlt', effective_year_built: 'EffYrBlt', living_sqft: 'FinArea', bedrooms: 'BedRmCnt', bathrooms: 'BathRmCnt', market_value: 'LastAsmValue', lot_acres: 'LglAcres', lot_sqft: 'its shape' },
  },
  // Its classes name kinds of land ("512- Rural residential tracts"), so what stands there is known only by the value of a building.
  mapped({
    fips: '16009', state: 'ID', name: 'Benewah County', publisher: 'Benewah County and the Panhandle Health District', dataset: 'parcels',
    layer: 'https://services1.arcgis.com/CNPdEkvnGl65jCX8/arcgis/rest/services/Benewah_County_Parcels/FeatureServer/0', read: { oid: 'FID' }, zones: () => censusZones('838'), least: 5000, slow: true,
    number: 'Parcel', line: 'SitusAddre', city: 'SitusCity', zip: 'SitusZip', acres: 'LegalAcres', drawnAcres: 'GIS_Acres',
    kind: { columns: ['PropClassD', 'WorkValue1'], of: (row) => {
      const said = String(row.PropClassD ?? '').trim();
      if (/^548/.test(said)) return ['property', 'mobile_home'];
      if (/^(?:3|4|6)/.test(said)) return ['other', null];
      return [positive(row.WorkValue1) ? 'property' : 'parcel', null];
    } },
  }),
  // One row a parcel, with its dwelling's facts. Its whole size counts the basement, so the floors above it are added up. "15" is a story and a half.
  mapped({
    fips: '16039', state: 'ID', name: 'Elmore County', publisher: 'Elmore County and the Idaho Transportation Department', dataset: 'parcels of May 2023',
    layer: 'https://services1.arcgis.com/Qqv4dYPC8Vv8e3c3/arcgis/rest/services/D3_Parcels/FeatureServer/3', read: { oid: 'FID', pageSize: 1000 }, zones: () => censusZones('833', '836', '837'), asOf: () => '2023-05-31', slow: true, least: 8300,
    number: 'PARCEL_ID', line: 'PM_PROP_AD', zip: 'PM_PROP_ZP', acres: 'PM_PV_ACRE', drawnAcres: 'Acres', year: 'IM_YR_BLT', beds: 'IM_BEDROOM', baths: 'IM_BATHRM',
    stories: { columns: ['IM_STORIES'], of: (row) => { const said = Number(row.IM_STORIES) || 0; return said > 9 ? said / 10 : said || null; } },
    sqft: { columns: ['IM_1ST_SQF', 'IM_2ND_SQF', 'IM_ATT_SQF'], of: (row) => ['IM_1ST_SQF', 'IM_2ND_SQF', 'IM_ATT_SQF'].reduce((sum, name) => sum + (Number(row[name]) || 0), 0) },
    kind: { columns: ['PM_CATS', 'IM_YR_BLT', 'IM_UNITS', 'IM_DWELL_N'], of: (row) => {
      const said = String(row.PM_CATS ?? '').replace(/\|/g, '||');
      if (Number(row.IM_YR_BLT) > 1700) return Number(row.IM_UNITS) > 1 ? ['building', Number(row.IM_UNITS) > 4 ? 'apartment' : 'multi_unit'] : ['property', String(row.IM_DWELL_N).trim() === 'M' ? 'mobile_home' : null];
      return HOMES.test(said) ? ['property', null] : [NOT_HOMES.test(said) ? 'other' : 'parcel', null];
    } },
  }),
  mapped({
    fips: '16043', state: 'ID', name: 'Fremont County', publisher: 'Fremont County', dataset: 'parcels and addresses',
    layer: `${FREMONT}Parcels/FeatureServer/6`, read: { oid: 'FID' }, zones: () => censusZones('834'), areas: '2241', least: 8300,
    number: 'PIDN',
    list: { layer: `${FREMONT}Address/FeatureServer/55`, columns: ['LABEL_NAME', 'SUB_UNIT', 'COMMUNITY', 'ZIP'], options: { oid: 'FID' }, line: (row) => row.LABEL_NAME, unit: (row) => row.SUB_UNIT, city: (row) => row.COMMUNITY, zip: (row) => row.ZIP },
  }),
  mapped({
    fips: '16035', state: 'ID', name: 'Clearwater County', publisher: 'Clearwater County', dataset: 'parcels',
    layer: 'https://services2.arcgis.com/bkAz0G7Qq4dmkYCg/arcgis/rest/services/Parcels_view/FeatureServer/0', zones: () => censusZones('835', '838'), least: 4300, before: clearwaterHomes.before,
    number: 'PARCEL_ID', line: 'SitusAddress', city: 'SitusCity', zip: 'SitusZip', acres: 'LegalAcres', year: 'YrBlt', sqft: clearwaterHomes.says('Fin_Liv_Area'), beds: clearwaterHomes.says('Bed_Rm_Cnt'), kind: { columns: ['PropClassDescr'], of: (row) => clearwater(row).slice(0, 2) }, words: { columns: ['PropClassDescr'], of: (row) => clearwater(row)[2] },
  }),
]);
