'use strict';
// Louisiana parishes from their own public map layers (read December 22, 2026). Addresses, lots and, in three, what stands there: values, buildings and sales are looked up one home at
// a time on each assessor's site, or sold.
//   Orleans (New Orleans): the city's parcels, which the Assessor keeps, "for general informational purposes only"
//   Jefferson (Metairie, Kenner, Marrero): the parish's address points and the platted lot each is tied to. Many homes stand on two lots or more, and the parish doesn't say
//     which, so no lot size is given. No terms but that the lots are "for planning purposes"; the lots' own numbers are the map's, not the Assessor's, so none is given
//   St. Tammany (Slidell, Covington, Mandeville): the Assessor's parcels and the parish's 911 addresses, no terms stated
//   Calcasieu (Lake Charles, Sulphur): the Police Jury's open data parcels and addresses, no terms stated
//   Bossier (Bossier City): the parish's parcels on the City of Bossier City's account; the parish calls its information public domain
//   Washington (Bogalusa, Franklinton): the parish's parcels from its 911 district, no terms stated
//   Lafayette: the Assessor's parcels on the Lafayette Consolidated Government's own map server, "as is", for any use: what stands there and its assessed value (a tenth of a home's market value by law)
//   St. Bernard (Chalmette, Meraux): the parish government's own parcels of December 2025, "for public information only", with assessed value and the last sale (read December 23, 2026)
//   St. Mary (Morgan City, Franklin): the parcels of November 2026 that the parish's own zoning map draws, no terms stated, with assessed value and lot (read December 23, 2026)
//   Caddo (Shreveport): the parish's lots with their assessed values, on the City of Shreveport's account, no terms stated
// St. Tammany's and Calcasieu's addresses don't say which parcel they're on, so each is matched to the parcel it stands on. Owner and occupant columns are never asked for, nor Lafayette's homestead and taxable values and what kind of owner or tax status a property has.
// Read December 23, 2026, after the founder's yes of that day. All with address and lot; assessed value and last sale in the first two:
//   Ascension (Gonzales): the parish government's own map server, no terms stated. Its parcel type may mark a tax seizure and isn't asked for
//   De Soto (Mansfield): the Assessor's own public map, whose notice asks the user to answer for claims. Ouachita (Monroe): the 911 parcels on the City of Monroe's account, posted for its permit program; its homestead and property type
//     columns are never asked for
//   Acadia's public layer has no address, and its fuller one, with lenders and tax sales, isn't the one made for the public: neither is read
//   St. James (Lutcher, Gramercy, Vacherie): the Assessor's own tax parcels, whose file it gives away, with assessed value, last sale and lot (read December 23, 2026); its map has the user hold the office harmless, which the founder
//     accepted that day
//   St. Charles (Destrehan, Luling): the parish government's base map parcels, no terms stated, with assessed value, last sale and lot measured on the map (read December 23, 2026)

const path = require('node:path');
const { severalLayers, homeRecord } = require('../lib/one-layer.cjs');
const { parcelRecords } = require('../lib/parcel-addresses.cjs');
const { addressPoints, addressesByParcel, addressesByPlace } = require('../lib/address-lists.cjs');
const { censusZones } = require('../lib/zip-zones.cjs');
const { mapped } = require('../lib/mapped-layer.cjs');
const { put, word } = require('../lib/values.cjs');

const ASSESSOR = 'https://services5.arcgis.com/Ph2T7y7nG3DrfrQ1/arcgis/rest/services/';
const CALCASIEU = 'https://lak-dc-arcgis2.cppj.net/arcgis/rest/services/HubLayers/';
const JEFFERSON = 'https://eweb.jeffparish.net/arcgis/rest/services/';
const SQFT_PER_SQUARE_METER = 10.7639;

const [HOUSE, TOWNHOUSE, MOBILE, DUPLEX, APARTMENT, CONDO] = [
  [['property', 'house'], 'House'], [['property', 'townhouse'], 'Townhouse'], [['property', 'mobile_home'], 'Manufactured home'], [['building', 'multi_unit'], 'Duplex'], [['building', 'apartment'], 'Apartments'],
  [['building', 'condo'], 'Condominium'],
];
const TAMMANY = { homes: { HOUSE, TOWNHOUSE, DUPLEX, APARTMENT, CONDO }, unsure: /^(|SLIDELL|VERIFY|MHP|GUESTHOUSE)$/, lots: /^(LOT|OXLOT|PROPOSED)$/ };
const LAKE = {
  homes: { RES: [['property', null], 'Residential'], MH: MOBILE, 'TEMP MH': MOBILE, TOWNHOME: TOWNHOUSE, DUPLEX, APT: APARTMENT, APTS: APARTMENT, COMPLEX: APARTMENT, 'MULTI-FAM': APARTMENT },
  unsure: /^(|MHP|RV|RV PARK|CAMP|CABIN|2ND DWELLING|ACC BLDG\/APT)$/, lots: /^$a/,
};

/** What stands on a parcel, by what its addresses are listed as: its homes, then what the list doesn't say, then an empty lot, then anything else (a shed, a shop, a pump). */
function standing(all, { homes, unsure, lots }) {
  const rank = ({ use }) => (homes[use] ? 0 : unsure.test(use) ? 1 : lots.test(use) ? 2 : 3);
  const best = Math.min(...all.map(rank));
  const here = all.filter((address) => rank(address) === best);
  const said = here.every(({ use }) => use === here[0].use) ? homes[here[0].use] : [['property', null], null];
  const [[kind, home], words] = [said, [['property', null], null], [['parcel', null], 'Vacant land'], [['other', null], null]][best];
  return { here, words, kind: (unit) => (home === 'condo' && unit ? ['unit', 'condo'] : [kind, home]) };
}

/** Each parcel's addresses, by the parcel each stands on, in `read` */
const placed = (fips, points, columns, parcels, field, read) => async (work) => {
  const dir = path.join(work, 'la-parishes', fips);
  const listed = await addressPoints(path.join(dir, 'points.jsonl.gz'), points, columns);
  addresses = await addressesByPlace(path.join(dir, 'shapes.jsonl.gz'), parcels, { field, points: listed, read });
};

/** Lafayette lists every building on a parcel: "Single Family Residence (Res) IM, Storage Shed (Res) (No Value)". */
function lafayette(row, unit) {
  const said = String(row.BLD_TYPE_DESCR ?? '');
  const homes = (said.match(/Single Family|Story Residence|Modular|Old House|Duplex|Triplex|Fourplex|Townhouse|Condo|Apartment|wide\b|Mobile Home/gi) || []).length;
  if (/Apartment/i.test(said)) return ['building', 'apartment'];
  if (/Duplex|Triplex|Fourplex/i.test(said)) return ['building', 'multi_unit'];
  if (/Condo/i.test(said)) return unit ? ['unit', 'condo'] : ['property', 'townhouse'];
  if (/Townhouse/i.test(said)) return ['property', 'townhouse'];
  if (homes > 1) return ['property', null];
  if (/Single Family|Story Residence|Modular|Old House/i.test(said)) return ['property', 'house'];
  if (/wide\b|Mobile Home/i.test(said)) return ['property', 'mobile_home'];
  // Nothing listed on it: a lot. Anything else is a business building, or a shed on its own.
  return !/[a-z]/i.test(said) ? [/^(?:Residential|Agri|Vacant)/.test(row.LAND_USE_DESC || '') || !row.LAND_USE_DESC ? 'parcel' : 'other', null] : ['other', null];
}

let addresses = null;
const pieces = new Map();
/** "123 MAIN STREET GRAMERCY": the towns of St. James, after the street. */
const ST_JAMES = /[\s,]+(?:LUTCHER|GRAMERCY|VACHERIE|CONVENT|PAULINA|HESTER|GARYVILLE|DARROW|UNCLE SAM|DONALDSONVILLE|(?:ST\.?|SAINT) JAMES)$/;

module.exports = severalLayers('la-parishes', [
  {
    fips: '22071', state: 'LA', name: 'Orleans Parish', publisher: 'City of New Orleans', dataset: 'parcels',
    layer: 'https://maps.nola.gov/server/rest/services/Assessor/Landbase_Layers/MapServer/0',
    columns: ['GEOPIN', 'ACRES', 'SITUS_NUMBER', 'SITUS_DIR', 'SITUS_STREET', 'SITUS_TYPE'],
    read: { outlines: true },
    zones: () => censusZones('701'),
    least: 135000,
    key: (row) => row.GEOPIN,
    record: (row, { today }) => homeRecord({
      fips: '22071', county: 'Orleans Parish', number: row.GEOPIN, line: [row.SITUS_NUMBER, row.SITUS_DIR, row.SITUS_STREET, row.SITUS_TYPE].map(word).filter(Boolean).join(' '), kind: () => ['property', null], drawnAcres: row.ACRES,
    }, today),
    facts: { lot_acres: 'ACRES' },
  },
  {
    fips: '22051', state: 'LA', name: 'Jefferson Parish', publisher: 'Jefferson Parish', dataset: 'address points and platted lots',
    layer: `${JEFFERSON}Cadastre/Cadastre/MapServer/1`,
    columns: ['GDO_GID', 'SUBDIVISION', 'SQUARE', 'LOT'],
    // Its firewall turns away a filter in brackets.
    read: { where: null },
    least: 100000,
    before: async (work) => {
      addresses = await addressesByParcel(path.join(work, 'la-parishes', '22051', 'addresses.jsonl.gz'), `${JEFFERSON}CODE/geoPortal/MapServer/5`, {
        columns: ['ADDRESS', 'PREDIR', 'STREET_NAME', 'ST_TYPE', 'SUFDIR', 'SUITE', 'ZIP', 'ACTIVITY_DIMEN', 'PARCEL_GID'], parcel: (row) => row.PARCEL_GID, least: 100000, read: { where: null, pageSize: 1000 },
        address: (row) => ({ line: [row.ADDRESS, row.PREDIR, row.STREET_NAME, row.ST_TYPE, row.SUFDIR].map(word).filter(Boolean).join(' '), unit: row.SUITE, zip: row.ZIP, use: String(row.ACTIVITY_DIMEN || '').trim()[0] || '' }),
      });
    },
    key: (row) => row.GDO_GID,
    record: (row, { today }) => {
      const all = addresses.get(String(row.GDO_GID).trim());
      if (!all) return null;
      // The first figure of the parish's activity code: 1 is homes, 9 and none don't say.
      const { here, kind, words } = standing(all, { homes: { 1: [['property', null], 'Residential'] }, unsure: /^9?$/, lots: /^$a/ });
      const records = parcelRecords({ fips: '22051', county: 'Jefferson Parish', number: row.GDO_GID, kind, words, shared: true }, here, today);
      for (const { facts } of records) {
        delete facts.parcel_number;
        put(facts, 'subdivision', word(row.SUBDIVISION));
        put(facts, 'legal_description', [['LOT', row.LOT], ['SQUARE', row.SQUARE]].filter(([, value]) => word(value)).map(([name, value]) => `${name} ${word(value)}`).join(' ') || null);
      }
      return records;
    },
    facts: { subdivision: 'SUBDIVISION', legal_description: ['LOT', 'SQUARE'] },
  },
  {
    fips: '22103', state: 'LA', name: 'St. Tammany Parish', publisher: 'St. Tammany Parish Assessor', dataset: 'parcels and 911 addresses',
    layer: `${ASSESSOR}parcel_polygons_v2025/FeatureServer/0`,
    columns: ['assmnt_num', 'ASSESSED_ACREAGE', 'CALCULATED_ACREAGE'],
    least: 70000,
    before: placed('22103', `${ASSESSOR}address_points_911_v2025/FeatureServer/0`, {
      columns: ['ADDRESS', 'UNIT_NUM', 'CITY_L', 'ZIP_CODE', 'MAP_CLASS'], line: (row) => row.ADDRESS, unit: (row) => row.UNIT_NUM, city: (row) => row.CITY_L, zip: (row) => row.ZIP_CODE, use: (row) => String(row.MAP_CLASS || '').trim(),
    }, `${ASSESSOR}parcel_polygons_v2025/FeatureServer/0`, 'assmnt_num'),
    key: (row) => row.assmnt_num,
    record: (row, { today, pieces: drawn }) => {
      const all = addresses.get(String(row.assmnt_num).trim());
      if (!all) return null;
      const { here, kind, words } = standing(all, TAMMANY);
      return parcelRecords({
        fips: '22103', county: 'St. Tammany Parish', number: row.assmnt_num, kind, words, acres: drawn === 1 ? row.ASSESSED_ACREAGE : null, drawnAcres: drawn === 1 ? row.CALCULATED_ACREAGE : null,
      }, here, today);
    },
    facts: { lot_acres: ['ASSESSED_ACREAGE', 'CALCULATED_ACREAGE'] },
  },
  {
    fips: '22019', state: 'LA', name: 'Calcasieu Parish', publisher: 'Calcasieu Parish Police Jury', dataset: 'parcels and addresses',
    layer: `${CALCASIEU}Parcels/FeatureServer/0`,
    // Its area is in square meters.
    columns: ['PIN', 'ASSESSMENT', 'Shape__Area'],
    read: { oid: 'OBJECTID_12' },
    least: 55000,
    before: placed('22019', `${CALCASIEU}Addresses/FeatureServer/0`, {
      columns: ['FULL_ADDRE', 'UNIT', 'CITY', 'ZIPCODE', 'TYPE'], line: (row) => row.FULL_ADDRE, unit: (row) => row.UNIT, city: (row) => row.CITY, zip: (row) => row.ZIPCODE, use: (row) => String(row.TYPE || '').trim(),
    }, `${CALCASIEU}Parcels/FeatureServer/0`, 'PIN', { oid: 'OBJECTID_12' }),
    key: (row) => {
      // How many pieces each assessment is drawn in: a lot's size is given only where it's one.
      if (word(row.ASSESSMENT)) pieces.set(row.ASSESSMENT, (pieces.get(row.ASSESSMENT) || 0) + 1);
      return row.PIN;
    },
    record: (row, { today }) => {
      const all = addresses.get(String(row.PIN).trim());
      if (!all) return null;
      const { here, kind, words } = standing(all, LAKE);
      return parcelRecords({
        fips: '22019', county: 'Calcasieu Parish', number: word(row.ASSESSMENT) || row.PIN, id: String(row.PIN).replace(/\s+/g, ''), kind, words, drawnSqft: pieces.get(row.ASSESSMENT) === 1 ? row.Shape__Area * SQFT_PER_SQUARE_METER : null,
      }, here, today);
    },
    facts: { lot_sqft: 'Shape__Area' },
  },
  mapped({
    fips: '22015', state: 'LA', name: 'Bossier Parish', publisher: 'Bossier Parish and the City of Bossier City', dataset: 'parcels',
    layer: 'https://services1.arcgis.com/jh7pbmmfSzUSNziy/arcgis/rest/services/parcels/FeatureServer/0', read: { oid: 'FID' }, zones: () => censusZones('710', '711'), least: 38000,
    // StreetNumb, StreetName and Suffix are often where the owner's mail goes: PhysicalAd is the property's own address.
    number: 'Assessment', line: 'PhysicalAd', acres: 'Acreage',
  }),
  mapped({
    fips: '22117', state: 'LA', name: 'Washington Parish', publisher: 'Washington Parish Communications District', dataset: 'parcels of March 2024',
    layer: 'https://services7.arcgis.com/yE0LOKocwREqepjx/arcgis/rest/services/Parcels_Public_view_March_2024/FeatureServer/0', zones: () => censusZones('704'), least: 16000, slow: true,
    number: 'PARCEL_ID', line: ['PHYSICAL_A', 'PHYSICAL_S'], drawnAcres: 'ACREAGE',
  }),
  mapped({
    fips: '22055', state: 'LA', name: 'Lafayette Parish', publisher: 'Lafayette Parish Assessor and Lafayette Consolidated Government', dataset: 'parcels',
    layer: 'https://maps.lafayettela.gov/arcgis/rest/services/BaseLayers/LCG_Parcels_withCAMA_Data/FeatureServer/0', read: { oid: 'OBJECTID_1', pageSize: 1000 }, zones: () => censusZones('705'), areas: '3452', least: 85000,
    letters: true, number: 'ASMNTNUM', line: { columns: ['PROPERTY_LOCATION'], of: (row) => String(row.PROPERTY_LOCATION ?? '').split(',')[0] }, assessed: 'TOT_ASSESSED_VALUE',
    kind: { columns: ['BLD_TYPE_DESCR', 'LAND_USE_DESC'], of: lafayette }, words: { columns: ['LAND_USE_DESC'], of: (row) => String(row.LAND_USE_DESC ?? '').replace(/,\s*$/, '').replace(/^Row$|^Civic.*|^Educational$/, '') || null },
  }),
  mapped({
    fips: '22017', state: 'LA', name: 'Caddo Parish', publisher: 'Caddo Parish Assessor and the City of Shreveport', dataset: 'parish lots',
    layer: 'https://services3.arcgis.com/cEsSI6IR59h5UGE4/arcgis/rest/services/Parish_Lots/FeatureServer/0', zones: () => censusZones('711', '710'), areas: '3451', least: 85000,
    // A house on a street with no name has "NONE" for one, and some lines end with the place's name.
    number: 'GEOGNO', line: { columns: ['PROP_ADDRESS'], of: (row) => (/^\S+ NONE$/i.test(row.PROP_ADDRESS || '') ? null : String(row.PROP_ADDRESS ?? '').replace(/,\s*[A-Z .]+$/i, '')) }, assessed: { columns: ['LAND_VALUE', 'IMPROVED_VALUE'], of: (row) => (Number(row.LAND_VALUE) || 0) + (Number(row.IMPROVED_VALUE) || 0) || null }, land: 'LAND_VALUE', building: 'IMPROVED_VALUE',
    // The values are a tenth of a home's, so a building's is a small number.
    kind: { columns: ['LAND_VALUE', 'IMPROVED_VALUE'], of: (row) => [Number(row.LAND_VALUE) > 0 && !(Number(row.IMPROVED_VALUE) > 0) ? 'parcel' : 'property', null] },
  }),
  mapped({
    fips: '22087', state: 'LA', name: 'St. Bernard Parish', publisher: 'St. Bernard Parish Government', dataset: 'parcels of December 2025',
    layer: 'https://lucity.sbpg.net/arcgis/rest/services/ComDev/Parcels3/FeatureServer/0', read: { pageSize: 500 }, zones: () => censusZones('700'), areas: '3452', asOf: () => '2025-12-09', slow: true, least: 16900,
    number: 'ParcelNumber', id: 'ParcelNumber', line: ['Address_Number', 'Street_Name'], assessed: 'Assessed_Value', sale: { price: 'SalesPrice', date: 'SaleDate' },
    kind: { columns: [], of: () => ['property', null] },
  }),
  // Its column SAL says who has a tax relief for age, disability or service, and PARCELTYPE whose taxes went unpaid: neither is ever asked for.
  mapped({
    fips: '22101', state: 'LA', name: 'St. Mary Parish', publisher: 'St. Mary Parish Government', dataset: 'parcels of November 2026',
    layer: 'https://services9.arcgis.com/jGlVpYnGiHmSg9fR/arcgis/rest/services/SMP_Parcel_06032025/FeatureServer/100', zones: () => censusZones('703', '705'), homeLots: 1500, least: 31600,
    number: 'PIN', line: { columns: ['ADDRESS_NUMBER', 'STREET_DIRECTION', 'STREET_NAME'], of: (row) => (/^N\/?A$/i.test(String(row.STREET_NAME ?? 'N/A').trim()) ? '' : [row.ADDRESS_NUMBER, /^[NSEW]$/.test(row.STREET_DIRECTION || '') ? row.STREET_DIRECTION : '', row.STREET_NAME].filter(Boolean).join(' ')) },
    city: 'PHYS_CITY', assessed: 'ASSESSED_VALUE', drawnAcres: 'CALC_AC', kind: { columns: [], of: () => ['property', null] },
  }),
  mapped({
    fips: '22005', state: 'LA', name: 'Ascension Parish', publisher: 'Ascension Parish Government and the Ascension Parish Assessor', dataset: 'assessor parcels',
    layer: 'https://gis.ascensionparishla.gov/server/rest/services/AssessorData/Assessor_Parcels/MapServer/317', read: { oid: 'OBJECTID_12', outlines: true }, zones: () => censusZones('707', '703', '700'), areas: '3452', least: 35000,
    number: 'PN_Join', line: ['Address_Number', 'Street_Direction', 'Street_Name'], assessed: 'Assessed_Value',
    sale: { price: 'SalesPrice', date: 'SaleDate', good: { columns: ['Qualified'], of: (row) => Number(row.Qualified) === 1 } },
  }),
  mapped({
    fips: '22031', state: 'LA', name: 'De Soto Parish', publisher: 'DeSoto Parish Assessor', dataset: 'parcels',
    layer: 'https://services6.arcgis.com/pbafaqRkYgys7ElS/arcgis/rest/services/Parcels_AGOL_view/FeatureServer/0', zones: () => censusZones('710', '711', '714'), areas: '3451', least: 9900,
    number: 'ParcelNumber', line: ['Address_Number', 'Street_Direction', 'Street_Name'], assessed: 'Assessed_Value',
    sale: { price: 'SalesPrice', date: 'SaleDate', good: { columns: ['Qualified'], of: (row) => Number(row.Qualified) === 1 } },
  }),
  mapped({
    fips: '22073', state: 'LA', name: 'Ouachita Parish', publisher: 'City of Monroe GIS and Ouachita Parish 911', dataset: 'parcels with addresses',
    layer: 'https://services7.arcgis.com/MwglueBMxIOHOjKe/arcgis/rest/services/MGO_Parcels/FeatureServer/0', read: { oid: 'FID' }, zones: () => censusZones('712', '710'), least: 59100,
    number: 'PIN', line: { columns: ['Situs_Numb', 'Situs_Stre'], of: (row) => (Number(row.Situs_Numb) > 0 ? `${row.Situs_Numb} ${String(row.Situs_Stre ?? '').replace(/\s*\(.*$/, '')}` : '') }, city: 'Situs_City', zip: 'Situs_Zip', drawnAcres: 'Calc_Acre',
  }),
  mapped({
    fips: '22093', state: 'LA', name: 'St. James Parish', publisher: 'St. James Parish Assessor', dataset: 'tax parcels',
    layer: 'https://services7.arcgis.com/UgFir2NPOBP6GiJV/arcgis/rest/services/Tax_Parcels_View_2/FeatureServer/0', read: { oid: 'FID' }, zones: () => censusZones('700', '707'), least: 6000,
    number: 'PIN', line: { columns: ['Physical_A'], of: (row) => String(row.Physical_A ?? '').toUpperCase().replace(/[\s,]+(?:LA[\s,]*)?(?:7\d{4}(?:-\d{4})?)?\s*$/, '').replace(ST_JAMES, '') }, zip: { columns: ['Physical_A'], of: (row) => /\b(7\d{4})\b(?:-\d{4})?\s*$/.exec(row.Physical_A || '')?.[1] || '' },
    drawnAcres: 'CALC_ACRE', assessed: 'Assessed_V', land: 'LandValue', building: 'ImpValue', sale: { price: 'Purchase_P', date: 'TransferDa' },
  }),
  mapped({
    fips: '22089', state: 'LA', name: 'St. Charles Parish', publisher: 'St. Charles Parish GIS', dataset: 'base map parcels of November 2026',
    layer: 'https://services7.arcgis.com/Nj65ZtNghtksKPeG/arcgis/rest/services/BaseMap_WMS/FeatureServer/2', read: { oid: 'objectid' }, zones: () => censusZones('700', '703'), areas: '3452', least: 18000,
    number: 'uid', line: ['housenum', 'street'], city: { columns: ['city_zip'], of: (row) => String(row.city_zip ?? '').replace(/,?\s+LA\b.*$/i, '') }, zip: { columns: ['city_zip'], of: (row) => /\b(7\d{4})\b/.exec(row.city_zip || '')?.[1] || '' },
    assessed: 'assessed_v', sale: { price: 'salesprice', date: 'date_' },
  }),
]);
