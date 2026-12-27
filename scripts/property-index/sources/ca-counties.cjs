'use strict';
// California counties from parcel layers on their own ArcGIS Online accounts or map servers, with only disclaimers stated or none (all read December 22, 2026). Assessed values are Proposition 13's: a home's price
// when it was last bought, raised by at most 2% a year. Owner and mailing columns and the homeowner's exemption, which says who lives there, are never asked for.
//   Imperial (El Centro, Brawley): the county's parcels with the Assessor's roll
//   Del Norte (Crescent City): the county's parcels with the Assessor's roll, "for public and private use"
//   Trinity (Weaverville): the county's parcels, "available for use by anyone"
//   Butte (Chico, Oroville, Paradise): the parcels on the county's own map server with the Assessor's facts: year built, size, bedrooms, baths and value. The county's other parcel layer is given "as is"
//   Calaveras (Angels Camp, Arnold): the county's open data parcels with the Assessor's facts: year built, size, bedrooms and value. Its bath column doesn't say what it counts, so it isn't read
//   Mariposa: the county's assessment tables, for reference: year built, size, bedrooms, baths, value and the last confirmed sale
//   Marin (San Rafael, Novato): the county's open data parcels and addresses, "as is". Address and lot only: the Assessor's facts are in a viewer's layer of a site that bars reaching for what it doesn't offer
//   Kings (Hanford, Lemoore): the parcels and addresses behind the county's own public parcel viewer, "AS IS": year built, stories and bedrooms, and the living area its parcels had in December 2023. The Assessor
//     offers the map "to the public at no cost", and sells a shape file. The bath column doesn't say what it counts, so it isn't read
//   Kern (Bakersfield): the City of Bakersfield's own parcels and address points, which go past the city line, "for display purposes only" and no replacement for recorded documents. The county's own roll is sold
//     under terms the founder hasn't agreed to, and none of it is read
//   Mendocino (Ukiah, Fort Bragg; read December 23): the county's parcels with the Assessor's roll, whose user promises not to hold the county liable. Its class codes have no list
//   Lake (Clearlake, Lakeport; read December 23): the county's own map server, "for general information purposes only", with the Assessor's roll and year built
// Address and lot in all of them, and value in all but Trinity, Marin, Kings and Kern.
// Read December 23, 2026. Their terms ask whoever uses the data to answer for claims that come of it, which the founder accepted that day:
//   Stanislaus (Modesto): the county GIS's parcels and addresses, with what each address's land is used as, credited with the county's own disclaimer on the data sources page. Santa Cruz: the Assessor's parcels and the county's address
//     points, with use and lot. Colusa: the county's tax parcels for 2026, with use, year built and lot
//   San Benito (Hollister): the county's parcels, with use, year built on part of them, assessed value and lot. Its data portal's share-alike mark is what the portal's software writes by itself; the parcels' own entry has none
//   Tehama (Red Bluff, Corning): the parcels its Transportation Commission's GIS page offers the public, asking to be acknowledged (credited on the data sources page), with assessed value and lot (read December 23, 2026). The site's own terms
//     allow only personal viewing: they speak of the website, and the founder said that day that the page about the data may be followed. Exemption columns are never asked for

const path = require('node:path');
const { severalLayers, homeRecord } = require('../lib/one-layer.cjs');
const { mapped, withLetter } = require('../lib/mapped-layer.cjs');
const { censusZones } = require('../lib/zip-zones.cjs');
const { layerRows, cached } = require('../lib/services.cjs');
const { isoDate } = require('../lib/addresses.cjs');
const { positive, word } = require('../lib/values.cjs');
const { parcelRecords } = require('../lib/parcel-addresses.cjs');
const { addressesByParcel } = require('../lib/address-lists.cjs');

const MARIPOSA = 'https://services2.arcgis.com/wEula7SYiezXcdRv/arcgis/rest/services/Parcels_Public_View/FeatureServer/';
const KINGS = 'https://services3.arcgis.com/24gLq1DBBzDfd0cZ/arcgis/rest/services/';
const BAKERSFIELD = 'https://gis.bakersfieldcity.us/webmaps/rest/services/General/';
const MARIN = 'https://services6.arcgis.com/T8eS7sop5hLmgRRH/arcgis/rest/services/';
const BUILT = 20000;

/** Butte's use codes have no list. Nearly all of RS, RC and R2 to R4 have bedrooms, and none of RV: those are read by their letters. Elsewhere bedrooms, or a building of some worth, say people may live there. */
function butteKind(row) {
  const code = String(row.Use_Code ?? '').trim();
  const lived = positive(row.NumBedrooms) || positive(row.Impr_Vl) >= BUILT;
  if (code === 'RV') return ['parcel', null];
  if (code === 'RS') return ['property', lived ? 'house' : null];
  if (code === 'RM') return ['property', 'mobile_home'];
  if (/^R[234]$/.test(code)) return ['building', 'multi_unit'];
  if (code === 'RA' && lived) return ['building', 'apartment'];
  if (/^[RA]/.test(code)) return [lived ? 'property' : 'parcel', null];
  return /^[CI]/.test(code) && !(positive(row.NumBedrooms) && !positive(row.Impr_Vl)) ? ['other', null] : [lived ? 'property' : 'parcel', null];
}
/** Calaveras's codes have no list either: 1100 has a home on nearly every parcel, 1000 on none, and 3000 to 6999 are businesses. */
function calaverasKind(row) {
  const code = String(row.LandUse1 ?? '').trim();
  const lived = positive(row.BedRooms) || positive(row.STRCTVALUE) >= BUILT;
  if (code === '1100') return ['property', lived ? 'house' : null];
  if (/^[3-6]\d{3}$/.test(code) && !positive(row.BedRooms)) return ['other', null];
  return [lived ? 'property' : 'parcel', null];
}

let addresses = null;
let mariposa = null;
/** Mariposa's tables, each a row to an assessment number or several. */
async function mariposaTables(work) {
  const dir = path.join(work, 'ca-counties', '06043');
  const table = async (number, columns, each) => { for await (const row of cached(path.join(dir, `${number}.jsonl.gz`), () => layerRows(`${MARIPOSA}${number}`, columns))) if (word(row.Asmt)) each(String(row.Asmt).trim(), row); };
  mariposa = { homes: new Map(), lines: new Map(), sales: new Map() };
  await table(1, ['Asmt', 'YearBuilt', 'BuildingSize', 'BedRooms', 'BathRooms', 'HalfBaths', 'StoriesCnt'], (key, row) => mariposa.homes.set(key, [...(mariposa.homes.get(key) || []), row]));
  await table(2, ['Asmt', 'StreetNum', 'StreetDirection', 'Street', 'StreetType', 'SpaceApt', 'Community', 'Zip'], (key, row) => { if (word(row.StreetNum) && !mariposa.lines.has(key)) mariposa.lines.set(key, row); });
  await table(5, ['Asmt', 'IsGroupSale', 'SaleDate', 'ConfirmedSalesPrice'], (key, row) => {
    const date = isoDate(row.SaleDate);
    if (!date || !positive(row.ConfirmedSalesPrice) || /^(?:Y|1|T)/i.test(String(row.IsGroupSale ?? ''))) return;
    if (!mariposa.sales.has(key) || date > mariposa.sales.get(key).date) mariposa.sales.set(key, { date, price: row.ConfirmedSalesPrice });
  });
  if (mariposa.homes.size < 9000 || mariposa.lines.size < 9000) throw new Error('Mariposa\'s tables are no longer all there');
}

/** Land and building, added up. */
const both = (land, building) => ({ columns: [land, building], of: (row) => (Number(row[land]) || 0) + (Number(row[building]) || 0) || null });

/** Kings's living areas, by parcel, as of December 2023: [the size, the year of the building it's of]. */
const living = new Map();
async function kingsTables(work) {
  const dir = path.join(work, 'ca-counties', '06031');
  living.clear();
  for await (const row of cached(path.join(dir, 'living.jsonl.gz'), () => layerRows(`${KINGS}Parcels/FeatureServer/0`, ['APN', 'TOT_LIV_SP', 'YR_BUILT']))) if (positive(row.TOT_LIV_SP)) living.set(row.APN, [row.TOT_LIV_SP, Number(row.YR_BUILT)]);
  addresses = await addressesByParcel(path.join(dir, 'addresses.jsonl.gz'), `${KINGS}Address_Public_view/FeatureServer/4`, {
    columns: ['APN', 'ADDRESS'], read: { oid: 'OBJECTID_1' }, parcel: (row) => row.APN, least: 33000,
    // "123 MAIN ST; UNIT B"
    address: (row) => { const [line, unit = ''] = String(row.ADDRESS ?? '').split(/\s*;\s*/); return { line, unit: unit.replace(/^(?:UNIT|APT|STE|SUITE|SPACE|SPC|#)\s*#?\s*/i, ''), city: '', zip: '' }; },
  });
}

/** A street address in several columns, the empty ones left out. */
const pieces = (row, ...columns) => columns.map((name) => String(row[name] ?? '').trim()).filter(Boolean).join(' ');
const STANISLAUS = 'https://services.arcgis.com/EeYBJFxLdUojipYa/arcgis/rest/services/';
/** What Stanislaus says of an address's land: "Single Family W/Pool/Spa", "Has 10 To 29 Income Units", "Almond Orchard W/Clca & Res" (with a residence), "Vacant R-1". */
function stanislaus(said) {
  const words = String(said ?? '').trim();
  if (/^(?:Single Family|Zero Lot Line)/i.test(words)) return 'house';
  if (/^(?:Duplex|Has 4 To 9)/i.test(words)) return 'few';
  if (/^Has \d+ (?:To|Or)/i.test(words)) return 'many';
  if (/^(?:Mobilehome Site|Trailer Parks)/i.test(words)) return 'mobile';
  if (/^Vacant|^Potential Subd(?! W\/Res)/i.test(words)) return 'land';
  return !words || /\bRes\b|^Condo|^Residential|^Non-Uniform|^All Housing|^Under\/Over|^Family|^Rural/i.test(words) ? 'home' : 'other';
}
const SANTA_CRUZ = {
  '020': ['property', 'house', 'Single-family home'], '021': ['property', null, 'Condominium'], '023': ['property', 'house', 'Single-family home'], '024': ['property', 'house', 'Single-family home'], '027': ['property', 'townhouse', 'Townhouse'], '028': ['property', 'house', 'Home with a second unit'],
  '030': ['building', 'multi_unit', 'Duplex'], '031': ['property', null, 'Two homes'], '032': ['building', 'multi_unit', 'Three or four homes'], '033': ['building', 'multi_unit', 'Triplex'], '034': ['building', 'multi_unit', 'Fourplex'], '103': ['property', 'mobile_home', 'Manufactured home'],
};
/** Santa Cruz's use codes: 01x and 05x lots, 02x homes, 03x two to four homes, 04x apartments, 06x homesites, 09x shared land. */
function santaCruz(row, unit) {
  const [code] = /^\d{3}/.exec(row.USECDDESC || '') || [''];
  if (code === '021' && unit) return ['unit', 'condo', 'Condominium'];
  if (SANTA_CRUZ[code]) return SANTA_CRUZ[code];
  if (/^04/.test(code)) return ['building', 'apartment', 'Apartments'];
  if (/^06/.test(code) || code === '501') return ['property', null, 'Rural home'];
  if (/^0[269]/.test(code)) return [code[1] === '9' ? 'parcel' : 'property', null, code[1] === '9' ? null : 'Residential'];
  if (/^(?:01|05)/.test(code) || /VACANT|NO RESIDENCE/.test(row.USECDDESC || '')) return ['parcel', null, 'Vacant land'];
  return [code ? 'other' : 'property', null, null];
}
/** Colusa's uses in words; a farm is a home's where a year built says a building stands there. */
function colusa(row) {
  const [said, built] = [String(row.LAND_USE_D ?? '').trim(), Number(row.YEAR_BUILT) > 1700];
  if (/SINGLE FAM/.test(said)) return ['property', 'house', 'Single-family home'];
  if (/^RESIDENTIAL - (?:DUPLEX|TRIPLEX)/.test(said)) return ['building', 'multi_unit', 'Two or three homes'];
  if (/^RESIDENTIAL - MULTIPLE \(4/.test(said)) return ['building', 'apartment', 'Apartments'];
  if (/^RESIDENTIAL - MOBILE/.test(said)) return ['property', 'mobile_home', 'Manufactured home'];
  if (/VACANT|WASTE/.test(said)) return ['parcel', null, 'Vacant land'];
  if (/^RESIDENTIAL/.test(said) || !said) return ['property', null, said ? 'Residential' : null];
  return /^(?:AG|WILLIAMSON|SUPER)/.test(said) ? [built ? 'property' : 'parcel', null, 'Agricultural'] : ['other', null, null];
}

/** San Benito's codes have no list. SS and RS are homes with their number after them (all have a building, half a year), three zeros end the ones with nothing built, A and W are farms, C and I business. */
function sanBenito(row) {
  const code = String(row.UseCode ?? '').trim(); const built = positive(row.StructureV);
  if (/^[SR]S01$/.test(code)) return ['property', 'house', 'Single-family home'];
  if (/^[SR]S0\d$|^ST/.test(code)) return ['property', null, 'Residential'];
  if (/^MA/.test(code)) return ['building', null, null];
  if (/^[A-Z](?:000|XXX)$/.test(code) || (/^[AWSR]/.test(code) && !built)) return ['parcel', null, 'Vacant land'];
  return /^[AWSR]/.test(code) || !code ? ['property', null, null] : ['other', null, null];
}

module.exports = severalLayers('ca-counties', [
  // Its net value is after the homeowner's exemption, and its tax, penalty and payment columns say what an owner owes, so none is asked for.
  mapped({
    fips: '06033', state: 'CA', name: 'Lake County', publisher: 'Lake County', dataset: 'parcels',
    layer: 'https://gis.lakecountyca.gov/server/rest/services/Parcels/MapServer/0', read: { outlines: true }, zones: () => censusZones('954'), least: 54000,
    number: 'PARCEL_NO', line: 'SITUS1', city: 'SITUSFULL', zip: 'SITUSZIP', assessed: both('LAND', 'STRUC'), land: 'LAND', building: 'STRUC', valueYear: 'TAXYEAR', year: 'BUILT', acres: 'ACRES',
    kind: { columns: ['STRUC', 'BUILT'], of: (row) => [Number(row.STRUC) > 0 || Number(row.BUILT) > 0 ? 'property' : 'parcel', null] },
  }),
  mapped({
    fips: '06045', state: 'CA', name: 'Mendocino County', publisher: 'Mendocino County', dataset: 'assessor parcels',
    layer: 'https://services8.arcgis.com/vVsGmpWOxUEQGPFl/arcgis/rest/services/Assessors_Parcels/FeatureServer/0', read: { oid: 'FID' }, zones: () => censusZones('954', '955'), areas: '2226', least: 36600,
    number: 'APNFULL', line: ['SITUS_NO', 'SITUS_DIR', 'SITUS_ST', 'ST_TYPE'], unit: 'APT', city: 'SITUS_CTY', assessed: both('LANDV', 'IMPV'), land: 'LANDV', building: 'IMPV', acres: 'ACRES',
  }),
  mapped({
    fips: '06025', state: 'CA', name: 'Imperial County', publisher: 'County of Imperial', dataset: 'parcels',
    layer: 'https://services7.arcgis.com/RomaVqqozKczDNgd/arcgis/rest/services/Parcels_07272022/FeatureServer/0', read: { oid: 'FID' }, zones: () => censusZones('922'), areas: '2230', least: 40000,
    number: 'APN', line: ['SitusNum', 'Situs_Dirx', 'Situs_St'], unit: 'SitusApt', zip: 'Sit_Zip', assessed: both('Land', 'Imp_'), land: 'Land', building: 'Imp_', acres: 'Acres', code: 'LandUse1',
  }),
  mapped({
    fips: '06105', state: 'CA', name: 'Trinity County', publisher: 'County of Trinity', dataset: 'parcels',
    layer: 'https://services2.arcgis.com/32siQkg0O6da8zFF/arcgis/rest/services/Parcel_Service/FeatureServer/0', zones: () => censusZones('960', '955'), least: 6000,
    number: 'APN', line: ['STREET_NUMBER', 'STREET_NAME', 'STREET_TYPE'], city: 'POST_OFFICE', zip: 'ZIP_CODE', acres: 'LOT_ACRES', drawnAcres: 'GIS_ACRES', zoning: 'ZONING',
  }),
  mapped({
    fips: '06015', state: 'CA', name: 'Del Norte County', publisher: 'County of Del Norte', dataset: 'parcels',
    layer: 'https://services3.arcgis.com/IkUDY1vRIUWiVvcz/arcgis/rest/services/Parcels_20241125/FeatureServer/0', read: { oid: 'FID' }, zones: () => censusZones('955'), areas: '2225', least: 7000,
    // AddressStr, AddressCit and AddressZip are where the tax bill goes.
    number: 'Asmt', line: ['StreetNum', 'StreetDire', 'Street', 'StreetType'], city: 'Community', zip: 'Zip', assessed: 'TotalAsses', land: 'Land', building: 'Structure',
  }),
  mapped({
    fips: '06007', state: 'CA', name: 'Butte County', publisher: 'County of Butte', dataset: 'parcels',
    layer: 'https://gisportal.buttecounty.net/arcgis/rest/services/Parcels/MapServer/0', least: 70000,
    number: 'APN', line: ['S_House', 'S_Str_Dir', 'S_Str', 'S_Str_Suf'], unit: 'S_Unit', city: 'S_Cty', zip: 'S_ZIP', assessed: both('Land_Vl', 'Impr_Vl'), land: 'Land_Vl', building: 'Impr_Vl', valueYear: 'Ass_Yr', sqftLot: 'Lt_SqFt', code: 'Use_Code',
    year: 'Yr_Blt', effective: 'Eff_Yr', sqft: 'BldgSize', beds: 'NumBedrooms', full: 'NumFullBath', half: 'NumHalfBath', kind: { columns: ['Use_Code', 'NumBedrooms', 'Impr_Vl'], of: butteKind },
  }),
  mapped({
    fips: '06009', state: 'CA', name: 'Calaveras County', publisher: 'County of Calaveras', dataset: 'open data parcels',
    layer: 'https://services6.arcgis.com/rNuo8nvF17v2dPFX/arcgis/rest/services/GISPARCELS_PUBLIC/FeatureServer/0', zones: () => censusZones('952'), least: 24000,
    number: 'ASMT', line: 'SITUS1', city: { columns: ['SITUS2'], of: (row) => String(row.SITUS2 ?? '').replace(/\s+CA\b.*$/i, '') }, assessed: both('LANDVALUE', 'STRCTVALUE'), land: 'LANDVALUE', building: 'STRCTVALUE', valueYear: 'TAXYEAR', acres: 'Acres', drawnAcres: 'GIS_ACRES', zoning: 'ZONING', code: 'LandUse1',
    year: 'YearBuilt', sqft: 'BuildingSize', beds: 'BedRooms', stories: 'StoriesCnt', kind: { columns: ['LandUse1', 'BedRooms', 'STRCTVALUE'], of: calaverasKind },
  }),
  {
    fips: '06043', state: 'CA', name: 'Mariposa County', publisher: 'County of Mariposa', dataset: 'assessment tables',
    layer: `${MARIPOSA}6`,
    columns: ['Asmt', 'Acres', 'Land', 'Structure'],
    least: 9000,
    before: mariposaTables,
    key: (row) => row.Asmt,
    record: (row, { today }) => {
      const key = String(row.Asmt).trim();
      const line = mariposa.lines.get(key);
      if (!line) return null;
      const homes = mariposa.homes.get(key) || [];
      // Several buildings on a parcel: which one the address means isn't said.
      const home = homes.length === 1 ? homes[0] : {};
      const built = homes.some((each) => positive(each.BedRooms) || positive(each.BuildingSize)) || positive(row.Structure) >= BUILT;
      return homeRecord({
        fips: '06043', county: 'Mariposa County', number: key, line: withLetter([line.StreetNum, line.StreetDirection, line.Street, line.StreetType].map((part) => word(part)).filter(Boolean).join(' ')), unit: line.SpaceApt, city: line.Community, zip: line.Zip,
        kind: () => [built ? 'property' : 'parcel', null], words: built ? null : 'Vacant land', year: home.YearBuilt, sqft: home.BuildingSize, stories: home.StoriesCnt, beds: home.BedRooms, full: home.BathRooms, half: home.HalfBaths,
        assessed: (Number(row.Land) || 0) + (Number(row.Structure) || 0) || null, land: row.Land, building: row.Structure, acres: row.Acres, sale: mariposa.sales.get(key),
      }, today);
    },
    facts: {
      year_built: 'YearBuilt', living_sqft: 'BuildingSize', stories: 'StoriesCnt', bedrooms: 'BedRooms', full_baths: 'BathRooms', half_baths: 'HalfBaths', assessed_value: ['Land', 'Structure'], assessed_land_value: 'Land', assessed_building_value: 'Structure', lot_acres: 'Acres',
      sale_price: 'ConfirmedSalesPrice', sale_date: 'SaleDate',
    },
  },
  {
    fips: '06041', state: 'CA', name: 'Marin County', publisher: 'County of Marin', dataset: 'open data parcels and addresses',
    layer: `${MARIN}PARCEL1/FeatureServer/0`,
    columns: ['Parcel', 'Acres'],
    least: 70000,
    before: async (work) => {
      addresses = await addressesByParcel(path.join(work, 'ca-counties', '06041', 'addresses.jsonl.gz'), `${MARIN}SITUS_ADDRESS_POINT/FeatureServer/0`, {
        columns: ['Parcel', 'Number', 'Fraction', 'PreDir', 'Street', 'Suffix', 'PostDir', 'UnitCode', 'Unit', 'ZipCode'], parcel: (row) => row.Parcel, least: 60000,
        // A boat's slip and a building's common parts aren't homes.
        address: (row) => (/^(?:SLIP|COMN)$/.test(row.UnitCode || '') ? null : { line: withLetter([row.Number, row.Fraction, row.PreDir, row.Street, row.Suffix, row.PostDir].map((part) => word(part)).filter(Boolean).join(' ')), unit: row.Unit, city: '', zip: row.ZipCode }),
      });
    },
    key: (row) => row.Parcel,
    record: (row, { today, pieces }) => parcelRecords({ fips: '06041', county: 'Marin County', number: row.Parcel, kind: () => ['property', null], drawnAcres: pieces === 1 ? row.Acres : null }, addresses.get(String(row.Parcel).trim()) || [], today),
    facts: { lot_acres: 'Acres' },
  },
  {
    fips: '06029', state: 'CA', name: 'Kern County', publisher: 'City of Bakersfield', dataset: 'parcels and address points',
    layer: `${BAKERSFIELD}Cadastre/MapServer/1`,
    columns: ['APN_ID'],
    read: { pageSize: 1000 },
    areas: '2229',
    least: 130000,
    before: async (work) => {
      addresses = await addressesByParcel(path.join(work, 'ca-counties', '06029', 'addresses.jsonl.gz'), `${BAKERSFIELD}Addresses/MapServer/0`, {
        columns: ['APN', 'ADDRESS', 'UNIT', 'CITY', 'ZIP', 'Class'], parcel: (row) => row.APN, least: 130000, read: { pageSize: 300 },
        // A meter, a sump and a street's planting have points too.
        address: (row) => (/^(?:Utility|Sump|LandScape)$/.test(row.Class || '') ? null : { line: row.ADDRESS, unit: row.UNIT, city: /^BAK/i.test(row.CITY || '') ? 'BAKERSFIELD' : row.CITY, zip: row.ZIP, use: row.Class }),
      });
    },
    key: (row) => row.APN_ID,
    record: (row, { today, pieces }) => {
      const here = addresses.get(String(row.APN_ID).trim()) || [];
      const homes = here.filter(({ use }) => use === 'Residential');
      const kind = homes.length || !here.length ? ['property', null] : [here.every(({ use }) => use === 'Undeveloped') ? 'parcel' : 'other', null];
      return parcelRecords({ fips: '06029', county: 'Kern County', number: row.APN_ID, kind: () => kind, words: { property: 'Residential', parcel: 'Vacant land' }[kind[0]] || null, drawnSqft: pieces === 1 ? row.area : null }, homes.length ? homes : here, today);
    },
    facts: { land_use: 'Class', lot_sqft: 'its shape' },
  },
  {
    fips: '06031', state: 'CA', name: 'Kings County', publisher: 'County of Kings', dataset: 'parcels and addresses',
    layer: `${KINGS}Parcel_view/FeatureServer/143`,
    columns: ['APN', 'Acres', 'LandSqFt', 'YearBuilt', 'StoriesCnt', 'BedRooms'],
    zones: () => censusZones('932', '936'),
    least: 33000,
    before: kingsTables,
    key: (row) => row.APN,
    record: (row, { today }) => {
      const [sqft, year] = living.get(row.APN) || [];
      return parcelRecords({
        fips: '06031', county: 'Kings County', number: row.APN, kind: () => ['property', null], year: row.YearBuilt, stories: Number(row.StoriesCnt) <= 4 ? row.StoriesCnt : null, beds: row.BedRooms,
        // Of the building that stood there in 2023, so only where it's still the one that does.
        sqft: year && year === Number(row.YearBuilt) ? sqft : null, acres: row.Acres, sqftLot: row.LandSqFt,
      }, addresses.get(String(row.APN ?? '').trim()) || [], today);
    },
    facts: { year_built: 'YearBuilt', stories: 'StoriesCnt', bedrooms: 'BedRooms', living_sqft: 'TOT_LIV_SP', lot_acres: 'Acres', lot_sqft: 'LandSqFt' },
  },
  mapped({
    fips: '06099', state: 'CA', name: 'Stanislaus County', publisher: 'Stanislaus County GIS', dataset: 'parcels and addresses', notice: 'GIS data supplied by Stanislaus County, as is: the disclaimer it comes with is on the data sources page',
    layer: `${STANISLAUS}Public_Parcels/FeatureServer/0`, zones: () => censusZones('953', '956', '950', '952'), areas: '2227', least: 148200,
    // Its stated area is in square feet, on under half its parcels.
    number: 'APN', line: 'Situs_Address', zip: 'Situs_Zip', sqftLot: { columns: ['StatedArea'], of: (row) => (Number(row.StatedArea) >= 500 ? row.StatedArea : null) },
    list: {
      layer: `${STANISLAUS}Addresses_AGOL/FeatureServer/0`, columns: ['HOUSE_NUM', 'PRE_DIR', 'STREET', 'ST_SFX', 'POST_DIR', 'UNIT', 'ZIP', 'APN', 'LAND_USE_DESC'], parcel: (row) => row.APN,
      line: (row) => pieces(row, 'HOUSE_NUM', 'PRE_DIR', 'STREET', 'ST_SFX', 'POST_DIR'), unit: (row) => row.UNIT, zip: (row) => row.ZIP, use: (row) => stanislaus(row.LAND_USE_DESC),
      homes: { house: ['property', 'house'], few: ['building', 'multi_unit'], many: ['building', 'apartment'], mobile: ['property', 'mobile_home'], home: ['property', null], land: ['parcel', null] },
    },
  }),
  mapped({
    fips: '06087', state: 'CA', name: 'Santa Cruz County', publisher: 'County of Santa Cruz GIS and Assessor', dataset: 'assessor parcels and address points',
    layer: 'https://services1.arcgis.com/jJfZghspGKh8J9Jm/arcgis/rest/services/Assessor_Parcels/FeatureServer/10', zones: () => censusZones('950', '940', '951'), least: 75800,
    number: 'APNNODASH', line: 'SITEADD', zip: { columns: ['SITEADD2'], of: (row) => /\b(9\d{4})\b/.exec(row.SITEADD2 || '')?.[1] || '' }, acres: 'ACRES',
    code: { columns: ['USECDDESC'], of: (row) => /^\d{3}/.exec(row.USECDDESC || '')?.[0] }, kind: { columns: ['USECDDESC'], of: (row, unit) => santaCruz(row, unit).slice(0, 2) }, words: { columns: ['USECDDESC'], of: (row) => santaCruz(row, '')[2] },
    list: {
      layer: 'https://gis.santacruzcountyca.gov/server/rest/services/data/MapServer/0', columns: ['SITNUMBER', 'SITSTREET', 'SITSTREETTYPE', 'SITUNIT', 'SITZIP', 'APNNODASH'], parcel: (row) => row.APNNODASH, line: (row) => pieces(row, 'SITNUMBER', 'SITSTREET', 'SITSTREETTYPE'), unit: (row) => row.SITUNIT, zip: (row) => row.SITZIP,
    },
  }),
  mapped({
    fips: '06011', state: 'CA', name: 'Colusa County', publisher: 'Colusa County', dataset: 'tax parcels for 2026',
    layer: 'https://services5.arcgis.com/RHVBVx0fVmUtvfJV/arcgis/rest/services/Colusa_County_Tax_Parcels/FeatureServer/0', read: { oid: 'FID' }, zones: () => censusZones('959', '956', '957'), least: 6200,
    number: 'APN', line: 'SITUS_1', zip: { columns: ['SITUS_2'], of: (row) => /\b(9\d{4})\b/.exec(row.SITUS_2 || '')?.[1] || '' }, acres: 'ACRES', year: 'YEAR_BUILT',
    kind: { columns: ['LAND_USE_D', 'YEAR_BUILT'], of: (row) => colusa(row).slice(0, 2) }, words: { columns: ['LAND_USE_D', 'YEAR_BUILT'], of: (row) => colusa(row)[2] },
  }),
  mapped({
    fips: '06103', state: 'CA', name: 'Tehama County', publisher: 'Tehama County Transportation Commission GIS', dataset: 'public parcels of November 4, 2025',
    layer: 'https://services2.arcgis.com/3iNbxbY9zhyxPvde/arcgis/rest/services/Tehama_County_Parcels_Public_2025_11_04/FeatureServer/0', read: { oid: 'FID', where: "Status = 'A'" }, zones: () => censusZones('960', '961'), least: 22500,
    number: 'LOWPARCELI', line: 'Situs1', assessed: both('LandValue', 'StructureV'), land: 'LandValue', building: 'StructureV', valueYear: 'TaxYear',
    // "10.5 ACRES", "7500 SQFT"
    acres: { columns: ['STATEDAREA'], of: (row) => /^\s*([\d.]+)\s*AC/i.exec(row.STATEDAREA || '')?.[1] || null }, sqftLot: { columns: ['STATEDAREA'], of: (row) => /^\s*([\d.]+)\s*S/i.exec(row.STATEDAREA || '')?.[1] || null },
  }),
  mapped({
    fips: '06069', state: 'CA', name: 'San Benito County', publisher: 'County of San Benito', dataset: 'parcels',
    layer: 'https://services2.arcgis.com/NjMFCzThTMQy3AJa/arcgis/rest/services/COSBAccela/FeatureServer/1', read: { oid: 'OBJECTID_1' }, zones: () => censusZones('950', '939', '932', '936'), least: 17000,
    // SqFt is the lot's, as the map measures it.
    number: 'APN', line: 'Situs1', city: 'City', zip: 'ZipCode', drawnSqft: 'SqFt', year: 'YearBuilt', assessed: both('LandValue', 'StructureV'), land: 'LandValue', building: 'StructureV', valueYear: 'TaxYear',
    kind: { columns: ['UseCode', 'StructureV'], of: (row) => sanBenito(row).slice(0, 2) }, words: { columns: ['UseCode', 'StructureV'], of: (row) => sanBenito(row)[2] },
  }),
]);
