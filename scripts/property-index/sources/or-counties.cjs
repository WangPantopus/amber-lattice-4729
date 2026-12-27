'use strict';
// Oregon counties from their own tax lot layers (read December 22, 2026). Real market values; owner and mailing columns are never asked for.
//   Josephine (Grants Pass): the county GIS office's tax lots of April 2025, with only disclaimers stated, with the building's year, living area and bedrooms and the last sale
//   Benton (Corvallis, Philomath): the county's tax lots with the Assessor's facts as the City of Corvallis's map server gives them, no terms stated; the county lets the public retrieve its information and
//     sets no limit on it. Living area, bedrooms, baths and the last sale, and year built on part of them
//   Umatilla (Pendleton, Hermiston): the county's open data tax lots with address, class and lot, credited on the data sources page as it asks
//   Curry (Brookings, Gold Beach): the county's tax lots with the Assessor's facts on the region's map server, "as is": year built, living area, value and the last sale. The county also sells them, with no words
//     on their use
//   Morrow (Boardman, Heppner): the county's tax lots with the Assessor's facts, no terms stated. Year built, bedrooms, baths and the last sale
//   Crook (Prineville): the county's open data tax lots and assessment tables, "free of charge", on its own map server (read December 23, 2026). Year built, living area, stories, bedrooms, baths, real market
//     value and the last sale. The CC-BY-SA tag on its data site's own entry is what the site software writes there, and none of its data says it
//   Lake (Lakeview): the county's tax lots on Harney County's account, as its own maps draw them, with class and lot (read December 23, 2026). The county also sells them, with no words on their use
//   Grant (John Day): the county's tax lots of March 2023 and its addresses, on the same account, with lot (read December 23, 2026). The county also sells its data, with no words on its use
//   Gilliam (Condon, Arlington): the county's tax lots on Harney County's account, as its own public map draws them, only disclaimers (read December 23, 2026), with year built
//   Coos (Coos Bay, North Bend): the county's tax lots of February 2025 as the City of Coos Bay posts them, no terms stated on them or on the county's pages. Year built, bedrooms, baths and the last sale
// Read December 23, 2026. All ask whoever uses the data to answer for claims that come of it, which the founder accepted that day:
//   Columbia (St. Helens, Scappoose): the county's current public tax map, with class and lot. Baker (Baker City): the county's parcels outside public land, with year built, building area and lot
//   Wasco (The Dalles): the county's tax lots and its public addresses, for address and lot

const path = require('node:path');
const { layerRows, layerAreas, cached } = require('../lib/services.cjs');
const { severalLayers } = require('../lib/one-layer.cjs');
const { mapped, wholeAddress } = require('../lib/mapped-layer.cjs');
const { censusZones } = require('../lib/zip-zones.cjs');
const { oregonKind, oregonWords } = require('../lib/oregon.cjs');
const { parcelRecords } = require('../lib/parcel-addresses.cjs');
const { addressesByParcel } = require('../lib/address-lists.cjs');

const CURRY = 'CurryAssessmentRollExport_';
const EASTERN = 'https://services3.arcgis.com/e3KSI9Py4B7m3xu6/arcgis/rest/services/';

const classed = (code, year) => ({ columns: year ? [code, year] : [code], of: (row, unit) => oregonKind(row[code], unit, year ? row[year] > 0 : /[19]$/.test(String(row[code] || '').trim())) });
/** The same where a building's year is often missing: bedrooms say it's lived in, and what it's worth that something stands there. */
const lived = (code, beds, worth) => ({ columns: [code, beds, worth], of: (row, unit) => oregonKind(row[code], unit, row[beds] > 0, Number(row[worth]) || 0) });
const saying = (code, beds, worth) => ({ columns: [code], of: (row) => oregonWords(lived(code, beds, worth).of(row, '')) });
const said = (code, year) => ({ columns: [code], of: (row) => oregonWords(classed(code, year).of(row, '')) });

// Crook's tables, by account. Its buildings are a row to a floor, and only an account with one dwelling says what its home is.
const CROOK = 'https://gis.crookcountyor.gov/server/rest/services/OpenData/TaxlotandTables/MapServer/';
const [dwellings, values, sales, lots] = [new Map(), new Map(), new Map(), new Map()];
let addresses = null;
async function crookTables(work) {
  for (const table of [dwellings, values, sales, lots]) table.clear();
  const rows = (name, table, columns) => cached(path.join(work, 'or-counties', '41013', `${name}.jsonl.gz`), () => layerRows(`${CROOK}${table}`, columns));
  const buildings = new Map();
  for await (const row of rows('buildings', 3, ['ACCOUNT', 'IMPR_ID', 'STAT_CLASS_TYPE', 'STAT_CLASS_DESC', 'FLOOR_TYPE', 'FLOOR_SIZE_SQFT', 'FINISHED_SIZE', 'BEDROOM', 'FULL_BATH', 'HALF_BATH', 'YEAR_BUILT'])) {
    if (!/^(?:RESIDENCE|MANF STRCT|MULTI-FMLY)$/.test(row.STAT_CLASS_TYPE || '')) continue;
    const id = `${row.ACCOUNT} ${row.IMPR_ID}`;
    if (!buildings.has(id)) buildings.set(id, { account: row.ACCOUNT, words: row.STAT_CLASS_DESC, year: row.YEAR_BUILT, sqft: 0, beds: 0, full: 0, half: 0 });
    const building = buildings.get(id);
    // A basement or an attic counts for what of it is finished.
    building.sqft += Number(/^(?:First|Second|Third) Floor$|^Loft$/.test(row.FLOOR_TYPE || '') ? row.FLOOR_SIZE_SQFT : /^(?:Basement|Attic)$/.test(row.FLOOR_TYPE || '') ? row.FINISHED_SIZE : 0) || 0;
    building.beds += Number(row.BEDROOM) || 0;
    building.full += Number(row.FULL_BATH) || 0;
    building.half += Number(row.HALF_BATH) || 0;
  }
  // One with no floor listed is a deck or a shed kept under a home's class.
  for (const building of buildings.values()) if (building.sqft) dwellings.set(building.account, dwellings.has(building.account) ? { several: true } : building);
  for await (const row of rows('values', 10, ['ACCOUNT', 'RMV_LAND', 'RMV_IMPR', 'RMV_TOTAL', 'TAX_YEAR'])) values.set(row.ACCOUNT, row);
  for await (const row of rows('sales', 6, ['ACCOUNT', 'SALES_DATE', 'SALES_PRICE', 'NUMBER'])) if (row.SALES_DATE > (sales.get(row.ACCOUNT)?.SALES_DATE || 0)) sales.set(row.ACCOUNT, row);
  // Most lots in town give no acres, so theirs are the map's.
  for await (const { MapTaxlot: lot, area } of cached(path.join(work, 'or-counties', '41013', 'lots.jsonl.gz'), () => layerAreas(`${CROOK}0`, '2270', { fields: ['MapTaxlot'] }))) lots.set(lot, lots.has(lot) ? null : area);
  addresses = await addressesByParcel(path.join(work, 'or-counties', '41013', 'addresses.jsonl.gz'), `${CROOK}7`, {
    columns: ['ACCOUNT', 'NUMBER', 'DIR', 'STREET', 'TYPE', 'UNIT', 'CITY', 'ZIP'], parcel: (row) => row.ACCOUNT, least: 9000,
    address: (row) => ({ line: [row.NUMBER, row.DIR, row.STREET, row.TYPE].map((part) => String(part ?? '').trim()).filter(Boolean).join(' '), unit: row.UNIT, city: row.CITY, zip: row.ZIP }),
  });
  if (dwellings.size < 9000 || values.size < 15000) throw new Error('Crook County\'s building and value tables are no longer all there');
}
const STORIES = { 'One story': 1, 'One and 1/2 story': 1.5, 'Two story': 2 };
/** Crook's words for its one dwelling, "RES One story", "MS Double wide", "Duplex", else the state's class. */
function crookKind(row, home, worth, unit) {
  if (!home || home.several || /^1\d2/.test(row.PROPERTY_CLASS || '')) return oregonKind(row.PROPERTY_CLASS, unit, false, home ? 20000 : worth);
  if (/^MS /.test(home.words || '')) return ['property', 'mobile_home'];
  if (/^(?:Duplex|Triplex|Fourplex)/.test(home.words || '')) return ['building', 'multi_unit'];
  if (/^Apartment/.test(home.words || '')) return ['building', 'apartment'];
  return ['property', /^RES /.test(home.words || '') ? 'house' : null];
}

const WASCO = 'https://public.co.wasco.or.us/gisserver/rest/services/';

module.exports = severalLayers('or-counties', [
  {
    fips: '41013', state: 'OR', name: 'Crook County', publisher: 'Crook County', dataset: 'open data tax lots and assessment tables',
    layer: `${CROOK}2`, read: { where: "ROLL_TYPE IN ('R', 'MS')" },
    columns: ['ACCOUNT', 'MAPTAXLOT', 'ROLL_TYPE', 'PROPERTY_CLASS', 'LAND_SIZE_ACRES'],
    least: 10800,
    before: crookTables,
    zones: () => censusZones('977'),
    key: (row) => row.ACCOUNT,
    record: (row, { today }) => {
      const [found, value, sale] = [dwellings.get(row.ACCOUNT), values.get(row.ACCOUNT), sales.get(row.ACCOUNT)];
      const home = found?.several ? null : found;
      const kind = (unit) => crookKind(row, found, Number(value?.RMV_IMPR) || 0, unit);
      return parcelRecords({
        fips: '41013', county: 'Crook County', number: row.ACCOUNT, code: row.PROPERTY_CLASS, kind, words: oregonWords(kind('')) || (/^Duplex|^Triplex|^Fourplex/.exec(home?.words || '')?.[0] ?? null),
        year: home?.year, sqft: home?.sqft, stories: STORIES[/^RES (O.*?story|T.*?story)/.exec(home?.words || '')?.[1]], beds: home?.beds, full: home?.full, half: home?.half,
        market: value?.RMV_TOTAL, land: value?.RMV_LAND, building: value?.RMV_IMPR, valueYear: value?.TAX_YEAR, acres: row.ROLL_TYPE === 'R' ? row.LAND_SIZE_ACRES : null, drawnSqft: row.ROLL_TYPE === 'R' ? lots.get(row.MAPTAXLOT) : null,
        sale: { price: sale?.SALES_PRICE, date: sale?.SALES_DATE, deed: sale?.NUMBER ? String(sale.NUMBER) : null },
      }, addresses.get(row.ACCOUNT) || [], today);
    },
    facts: {
      county_use_code: 'PROPERTY_CLASS', land_use: 'STAT_CLASS_DESC', year_built: 'YEAR_BUILT', living_sqft: ['FLOOR_SIZE_SQFT', 'FINISHED_SIZE'], stories: 'STAT_CLASS_DESC', bedrooms: 'BEDROOM', full_baths: 'FULL_BATH', half_baths: 'HALF_BATH', market_value: 'RMV_TOTAL', market_land_value: 'RMV_LAND',
      market_building_value: 'RMV_IMPR', value_year: 'TAX_YEAR', lot_acres: 'LAND_SIZE_ACRES', lot_sqft: 'its shape', sale_price: 'SALES_PRICE', sale_date: 'SALES_DATE', sale_document: 'NUMBER',
    },
  },
  mapped({
    fips: '41033', state: 'OR', name: 'Josephine County', publisher: 'Josephine County', dataset: 'tax lots',
    layer: 'https://services3.arcgis.com/qwqIu50nUr6wRrbz/arcgis/rest/services/JoCo_Taxlot/FeatureServer/0', read: { oid: 'FID' }, zones: () => censusZones('975', '974'), least: 28000, slow: true,
    number: 'ACCOUNT', line: ['ST_NO', 'SITUS_PREF', 'ST_NAME', 'SITUS_SUFF'], city: 'SITUS_CITY', zip: 'SITUS_ZIP', market: 'RMV', land: 'LAND_MKT', building: 'IMP_VALUE', acres: 'LEGAL_ACRE', code: 'PROP_CLASS', year: 'YR_BLT', sqft: 'LIVING_ARE', beds: 'BEDRMS',
    sale: { price: 'SALE_PRICE', date: 'SALE_DATE', words: ['DEED_TYPE', 'SALE_TYPE'] }, kind: classed('PROP_CLASS', 'YR_BLT'), words: said('PROP_CLASS', 'YR_BLT'),
  }),
  mapped({
    fips: '41003', state: 'OR', name: 'Benton County', publisher: 'Benton County and the City of Corvallis', dataset: 'tax lots',
    layer: 'https://gis.corvallisoregon.gov/pub2/rest/services/Base/TXLTSBC/MapServer/0', read: { where: "ACCOUNT_STATUS = 'A'" }, zones: () => censusZones('973', '974'), least: 28000,
    number: 'ACCOUNT_NUM', line: 'SITUS_ADDR', zip: 'SITUS_ZIP', market: 'MARKET_VAL_TOTAL', land: 'MARKET_LAND_TOTAL', building: 'STRUCT_VAL_TOTAL', acres: 'ACRES', code: 'PROP_CLASS', year: 'YEAR_BUILT', sqft: 'TOTAL_FIN_AREA', beds: 'NUM_BEDROOMS', baths: 'TOTAL_BATHROOMS',
    sale: { price: 'CONSIDERATION', date: 'INSTRUMENT_DATE', words: 'INSTRUMENT_TYPE' }, kind: lived('PROP_CLASS', 'NUM_BEDROOMS', 'STRUCT_VAL_TOTAL'), words: saying('PROP_CLASS', 'NUM_BEDROOMS', 'STRUCT_VAL_TOTAL'),
  }),
  mapped({
    fips: '41011', state: 'OR', name: 'Coos County', publisher: 'Coos County and the City of Coos Bay', dataset: 'tax lots of February 2025',
    layer: 'https://services1.arcgis.com/1ImxIkTGl8I2AWzX/arcgis/rest/services/CoosCo_Parcels_FEB2025/FeatureServer/0', read: { oid: 'FID' }, zones: () => censusZones('974'), areas: '2270', least: 24000, slow: true,
    number: 'TXID', line: { columns: ['SITUSSTR'], of: (row) => String(row.SITUSSTR ?? '').replace(/"/g, '') }, city: 'SITUSCITY', zip: 'SITUSZIP', market: { columns: ['RMVLAND', 'RMVIMPR'], of: (row) => (Number(row.RMVLAND) || 0) + (Number(row.RMVIMPR) || 0) || null }, land: 'RMVLAND', building: 'RMVIMPR', acres: 'ACRES', code: 'PCLS', year: 'YRBLT', beds: 'BEDRMS',
    baths: 'BATH', sale: { price: 'SALEPR', month: { columns: ['YRSOLD', 'MOSOLD'], of: (row) => (Number(row.MOSOLD) >= 1 && Number(row.MOSOLD) <= 12 ? `${row.YRSOLD}-${String(row.MOSOLD).padStart(2, '0')}` : null) }, words: 'INSTRTYP' },
    kind: lived('PCLS', 'BEDRMS', 'RMVIMPR'), words: saying('PCLS', 'BEDRMS', 'RMVIMPR'),
  }),
  mapped({
    fips: '41049', state: 'OR', name: 'Morrow County', publisher: 'Morrow County', dataset: 'tax lots of October 2026',
    layer: 'https://services6.arcgis.com/MQGnkVpUbcAxMorv/arcgis/rest/services/2026_10_16_Assessment_Taxlot_Merge_shp/FeatureServer/0', read: { oid: 'FID' }, zones: () => censusZones('978'), least: 3500,
    number: 'TXID', line: 'SITUSSTR', city: 'SITUSCITY', zip: 'SITUSZIP', market: { columns: ['RMVLAND', 'RMVIMPR'], of: (row) => (Number(row.RMVLAND) || 0) + (Number(row.RMVIMPR) || 0) || null }, land: 'RMVLAND', building: 'RMVIMPR', acres: 'ACRES', code: 'PCLS', year: { columns: ['YRBLT'], of: (row) => Math.trunc(Number(row.YRBLT)) || null },
    beds: 'BEDRMS', baths: 'BATH', sale: { price: 'SALEPR', month: { columns: ['YRSOLD', 'MOSOLD'], of: (row) => (Number(row.MOSOLD) >= 1 && Number(row.MOSOLD) <= 12 ? `${Math.trunc(Number(row.YRSOLD))}-${String(Math.trunc(Number(row.MOSOLD))).padStart(2, '0')}` : null) }, words: 'INSTRTYP' },
    kind: lived('PCLS', 'BEDRMS', 'RMVIMPR'), words: saying('PCLS', 'BEDRMS', 'RMVIMPR'),
  }),
  mapped({
    fips: '41059', state: 'OR', name: 'Umatilla County', publisher: 'Umatilla County', dataset: 'tax lots',
    layer: 'https://services3.arcgis.com/tNPgIZWOB0Efvm0g/arcgis/rest/services/Tax_Lots/FeatureServer/0', read: { oid: 'FID', where: "ACCOUNT_ST = 'A'" }, zones: () => censusZones('978'), least: 26000,
    number: 'TLID', line: ['SITUS_HOUS', 'SITUS_PRE_', 'SITUS_STRE', 'SITUS_ST_1', 'SITUS_DIRE'], unit: 'SITUS_UNIT', city: 'SITUS_CITY', zip: 'SITUS_ZIP', acres: 'SUM_OF_ACR', sqftLot: 'SUM_OF_SQF', code: 'PROPERTY_C',
    // No year or building value of its own, so the class says whether it's improved.
    kind: classed('PROPERTY_C'), words: said('PROPERTY_C'),
  }),
  mapped({
    fips: '41015', state: 'OR', name: 'Curry County', publisher: 'Curry County and the Lane Council of Governments', dataset: 'tax lots',
    layer: 'https://gateway.maps.rlid.org/maps1/rest/services/Curry/GeneralMap/MapServer/20', read: { pageSize: 1000, outlines: true }, zones: () => censusZones('974', '975'), least: 8000,
    number: `${CURRY}Property`, line: `${CURRY}Situs_addr`, city: `${CURRY}Situs_City`, zip: `${CURRY}Situs_Zip`, market: `${CURRY}Roll_Rmv_Value`, land: `${CURRY}Roll_Land_Mkt`, building: `${CURRY}Roll_Total_Imp`, acres: `${CURRY}Tot_Acres`, code: `${CURRY}P_class`, year: `${CURRY}Yrblt`,
    sqft: `${CURRY}Living_Area`, sale: { price: `${CURRY}Sale_Price`, date: `${CURRY}Deed_Date`, words: `${CURRY}Deed_Type_` }, kind: lived(`${CURRY}P_class`, `${CURRY}Yrblt`, `${CURRY}Roll_Total_Imp`), words: saying(`${CURRY}P_class`, `${CURRY}Yrblt`, `${CURRY}Roll_Total_Imp`),
  }),
  // A row is a building on the lot. Barns, sheds and grain bins aren't read, so a lot's first row is its home, or the lot alone.
  mapped({
    fips: '41021', state: 'OR', name: 'Gilliam County', publisher: 'Gilliam County', dataset: 'tax lots',
    layer: `${EASTERN}Gilliam01_TL/FeatureServer/6`, read: { where: "STAT_CLASS_DESC IS NULL OR STAT_CLASS_DESC LIKE 'RES %' OR STAT_CLASS_DESC LIKE 'MS %' OR STAT_CLASS_DESC LIKE 'Commercial%'" },
    zones: () => censusZones('978', '970'), least: 600, number: 'MapTaxlot', ...wholeAddress('SITUS', 'OR', ['CONDON', 'ARLINGTON', 'LONEROCK', 'LONE ROCK', 'OLEX', 'MIKKALO', 'BLALOCK']), acres: 'TaxlotAcre', drawnAcres: 'MapAcres', year: 'YEAR_BUILT',
    stories: { columns: ['STAT_CLASS_DESC'], of: (row) => ({ One: 1, Two: 2, 'One and': 1.5 }[/^RES (One and|One|Two)/i.exec(row.STAT_CLASS_DESC || '')?.[1]] || null) },
    kind: { columns: ['STAT_CLASS_DESC'], of: (row) => { const said = String(row.STAT_CLASS_DESC ?? ''); return /^RES /.test(said) ? ['property', 'house'] : /^MS /.test(said) ? ['property', 'mobile_home'] : /^Commercial/.test(said) ? ['other', null] : ['parcel', null]; } },
  }),
  mapped({
    fips: '41037', state: 'OR', name: 'Lake County', publisher: 'Lake County', dataset: 'tax lots',
    layer: `${EASTERN}Lake01_TL_Addresspoints/FeatureServer/1`, read: { pageSize: 1000 }, zones: () => censusZones('976', '977', '974', '978'), least: 3600,
    number: 'MapTaxlot', line: 'siteAddNam', city: 'SiteAddCty', zip: 'SiteAddZip', acres: 'TaxlotAcre', drawnAcres: 'MapAcres', code: 'PrpClass', kind: classed('PrpClass'), words: said('PrpClass'),
  }),
  mapped({
    fips: '41023', state: 'OR', name: 'Grant County', publisher: 'Grant County', dataset: 'tax lots and addresses',
    layer: `${EASTERN}Grant01/FeatureServer/0`, read: { pageSize: 1000 }, zones: () => censusZones('978', '979', '977'), slow: true, least: 3400,
    number: 'MapTaxlot', acres: 'TaxlotAcre', drawnAcres: 'MapAcres',
    list: { layer: `${EASTERN}Grant03_address/FeatureServer/0`, columns: ['srcFullAdr', 'unit', 'postComm', 'zipCode'], line: (row) => row.srcFullAdr, unit: (row) => String(row.unit ?? '').replace(/^#\s*/, ''), city: (row) => row.postComm, zip: (row) => row.zipCode },
  }),
  // Its city, state and ZIP are the property's: the owner's have an M_ before them, and are never asked for.
  mapped({
    fips: '41031', state: 'OR', name: 'Jefferson County', publisher: 'Jefferson County GIS Department', dataset: 'tax lots',
    layer: 'https://services9.arcgis.com/dIA9AjOhvJOMDUJZ/arcgis/rest/services/Jefferson_County_Taxlots/FeatureServer/0', read: { oid: 'FID' }, zones: () => censusZones('977'), least: 8100,
    number: 'MapTaxlot', id: ['MapTaxlot', 'ACCOUNT_ID'], line: ['HOUSE_NUMB', 'PRE_DIRECT', 'STREET_NAM', 'STREET_TYP', 'DIRECTION'], unit: 'UNIT_NUMBE', city: 'CITY', zip: 'ZIP', acres: 'ACRES', code: 'PROPERTY_C', kind: classed('PROPERTY_C'), words: said('PROPERTY_C'),
  }),
  mapped({
    fips: '41009', state: 'OR', name: 'Columbia County', publisher: 'Columbia County', dataset: 'tax lots',
    layer: 'https://gis.columbiacountymaps.com/server/rest/services/BaseData/Tax_Map/MapServer/0', read: { oid: 'OBJECTID_1', outlines: true, pageSize: 2000 }, zones: () => censusZones('970', '971', '972'), least: 17000,
    number: 'MAP_TAX', id: ['MAP_TAX', 'ACCOUNT_ID'], ...wholeAddress('PRIMARY_SI', 'OR', ['ST\\.? HELENS', 'SAINT HELENS', 'SCAPPOOSE', 'RAINIER', 'CLATSKANIE', 'VERNONIA', 'WARREN', 'DEER ISLAND', 'COLUMBIA CITY', 'PORTLAND', 'WESTPORT', 'BIRKENFELD', 'MIST', 'PRESCOTT', 'BUXTON', 'GALES CREEK', 'HILLSBORO', 'NORTH PLAINS', 'BANKS', 'TIMBER']),
    acres: 'ACRES', code: 'PROPERTY_C', kind: classed('PROPERTY_C'), words: said('PROPERTY_C'),
  }),
  mapped({
    fips: '41001', state: 'OR', name: 'Baker County', publisher: 'Baker County', dataset: 'parcels outside public land',
    layer: 'https://services3.arcgis.com/QNL6ESLaMOiSE2DQ/arcgis/rest/services/M56_OwnershipLayer/FeatureServer/0', read: { oid: 'FID' }, zones: () => censusZones('978', '979'), least: 7000,
    number: 'REFNO', line: ['HSENO', 'HSEEXT', 'DIRECTN', 'STRDNAME', 'STTYPE'], acres: 'ACRES', year: 'YRBLT', sqft: 'BLDSQFT',
  }),
  mapped({
    fips: '41065', state: 'OR', name: 'Wasco County', publisher: 'Wasco County GIS', dataset: 'tax lots and public addresses',
    layer: `${WASCO}Taxlots/MapServer/0`, read: { outlines: true, pageSize: 100 }, zones: () => censusZones('970', '977'), least: 10400,
    number: 'MapTaxlot', id: ['MapTaxlot', 'AccountNum'], drawnAcres: 'CalculatedAcres',
    list: { layer: `${WASCO}PublicAddresses/MapServer/0`, columns: ['SITUS_ADDRESS', 'ZIP'], line: (row) => row.SITUS_ADDRESS, options: { pageSize: 1000 } },
  }),
]);
