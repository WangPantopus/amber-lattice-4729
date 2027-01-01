'use strict';
// South Carolina counties from parcel layers on their own, or their county seat's, map servers and ArcGIS Online accounts (all read December 22, 2026). Owner and mailing columns are never asked for, nor
// the assessed and taxable values, class counts and class words, which say whether the owner lives there (South Carolina assesses those homes at 4%, others at 6%).
//   Florence: the county's tax parcels, on the City of Florence's account, with lot
//   Newberry: the county's parcels, with lot, and market value and year built on part of them
//   Barnwell: the county's parcel data, with market values, and size and year built on part of it. Its columns for rooms are empty
//   Hampton: the county's parcels, with market value
//   Greenwood: the county's parcels as the state's Revenue and Fiscal Affairs Office posts them, with year built, size, bedrooms, baths and market value. The county fills data requests at no charge
//   Dillon: the county's parcels as the Pee Dee Regional Council of Governments posts them, with the last sale and year built on part of them
//   Berkeley: the parcels and address points on the county's own map server, updated every night, with living area, market value, lot and last sale. It also sells its data, and states no price and no limit on
//     use. The parcels are read from a service it made for its animal control office and left open, which the founder said on December 23, 2026 may be used; the addresses from the one its public map draws. By their names the
//     parcels' street, city and ZIP columns are the owner's mail, and the tax value and several counts depend on who lives there, so none is asked for
//   Oconee (Seneca, Walhalla, Westminster): the county's own map server, no terms stated, with its addresses, each matched to the parcel it stands on, and what each is for (read December 23, 2026)
//   Jasper (Hardeeville, Ridgeland): the county's own map server, no terms stated, with its addresses, market value, year built on part of them and the last sale. Its size and room columns are empty (read December 23, 2026)
//   Laurens (Laurens, Clinton): the parcels and addresses of the county's own public parcel search, only disclaimers, with the last sale (read December 23, 2026). A neighbor of that map is marked for the county's
//     staff and isn't read
//   Chester: the county's parcels of October 2024 and its addresses, no terms stated, with address and lot (read December 23, 2026)
//   Edgefield (Edgefield, North Augusta's east): the county's parcels and address points, no terms stated, with what each address is for (read December 23, 2026). Its acre columns disagree with its map, so
//     lots are measured on it
//   Lee (Bishopville): the county's parcels and address points, as its public map draws them, with market value and lot (read December 23, 2026). The address list names occupants, who are never asked for
// No limit on use is stated on any of them or on the county's own pages. Rooms only in Greenwood, and sales only in Dillon, Berkeley, Jasper and Laurens.
//   Aiken (Aiken, North Augusta): the county's parcels and addresses on the City of Aiken's own map server, which the city offers for the public's use as they are, with market value, lot and what each address is for.
//     The county Assessor's look-up page says its data isn't for "non-intended users"; nothing is read there, and the founder decided on December 23, 2026 that the city's copy may be used. Its class column says whether
//     the owner lives there and is never asked for
//   Cherokee (Gaffney): the parcels and 911 addresses the Appalachian Council of Governments posts, no limit stated; the addresses were put up for one check of them, which the founder said on December 23, 2026 may be used
//   Kershaw (Camden): the county's public parcel boundaries, CC BY, credited on the data sources page, and its public addresses (read December 23, 2026). The license for files it sells says the opposite; the founder said that day
//     that the entry on the data itself may be followed
//   Orangeburg: the county GIS's public tax parcel map, no terms stated, with address and lot; its addresses' applicants and their telephone numbers are never asked for. Darlington: the county's own parcels, with year built, market value
//     and lot; its website's terms, an unfinished template, speak of the website, which the founder said on December 23, 2026 may be read so. Columns on who lives there are never asked for, nor its assessed value, which they set

const path = require('node:path');
const { severalLayers } = require('../lib/one-layer.cjs');
const { mapped, withoutUnit } = require('../lib/mapped-layer.cjs');
const { parcelRecords, homesFirst } = require('../lib/parcel-addresses.cjs');
const { addressPoints, addressesByParcel, addressesByPlace } = require('../lib/address-lists.cjs');
const { censusZones } = require('../lib/zip-zones.cjs');
const { kindInWords } = require('../lib/state-classes.cjs');

const LAURENS = 'https://www.laurenscountygis.org/arcgis/rest/services/Pebble/LaurensCountyDataAug2025/MapServer/';
const CHESTER = 'https://services8.arcgis.com/7uCc8YS9s04rg0sr/arcgis/rest/services/';
const EDGEFIELD = 'https://services5.arcgis.com/GrsHGJ284Po4FBDs/arcgis/rest/services/';
const LEE = 'https://services5.arcgis.com/zg6ovB2KKN8L0zFv/arcgis/rest/services/';

/** "26,900" as a number. */
const plain = (column) => ({ columns: [column], of: (row) => Number(String(row[column] ?? '').replace(/,/g, '')) || null });
const sum = (...columns) => ({ columns, of: (row) => columns.reduce((total, name) => total + (Number(row[name]) || 0), 0) || null });

const BERKELEY = 'https://gis.berkeleycountysc.gov/arcgis/rest/services/';
/** What Berkeley counts on a parcel: its houses, homes in buildings of several, manufactured homes and business buildings. Bare land has none of them and no building value. */
function berkeley(row) {
  const [houses, several, mobile, business] = ['SingleFamilyResCount', 'MultiFamilyResCount', 'MHCount', 'CommBuildingCount'].map((name) => Number(row[name]) || 0);
  if (several > 1) return ['building', several > 4 ? 'apartment' : 'multi_unit'];
  if (houses === 1 && !several) return ['property', 'house'];
  if (houses || several) return ['property', null];
  if (mobile) return ['property', mobile === 1 ? 'mobile_home' : null];
  if (business) return ['other', null];
  return Number(row.BuildingMarket) > 0 || !(Number(row.LandMarket) > 0) ? ['property', null] : ['parcel', null];
}
const OCONEE = 'https://arcserver2.oconeesc.com/arcgis/rest/services/';
const JASPER = 'https://gis.jaspercountysc.gov/server/rest/services/JasperCountyWebMap_MIL1/MapServer/';

let addresses = null;
const APPALACHIAN = 'https://services.arcgis.com/EFxunwq1ilSJYCXa/arcgis/rest/services/';

const KERSHAW = 'https://services6.arcgis.com/kyYrMHheB5jkAnFA/arcgis/rest/services/';

const ORANGEBURG = 'https://services2.arcgis.com/bUKn95BqgpYYTnx3/arcgis/rest/services/Main_Public_Tax_Parcel_Map_WFL1/FeatureServer/';
/** Darlington's types: RESIDENTIAL and SUB (a subdivision's lots) homes, AG farms, MHP a park of manufactured homes. A year built says a building stands there; without one a subdivision's lot or a farm is land. */
function darlington(row) {
  const said = String(row.TYPE ?? '').trim(); const built = Number(row.YEAR_BUILT) > 1700;
  if (said === 'RESIDENTIAL' || (built && /^(?:SUB|AG)$/.test(said))) return ['property', null, said === 'AG' ? 'Agricultural' : 'Residential'];
  if (/^(?:SUB|AG)$/.test(said)) return ['parcel', null, said === 'AG' ? 'Agricultural' : 'Vacant land'];
  if (said === 'APARTMENTS') return ['building', 'apartment', 'Apartments'];
  return !said || /^(?:MHP|MIXED)$/.test(said) ? ['property', null, null] : ['other', null, null];
}

// Jasper's market values: its land by the acre and by the lot, and its buildings.
const JASPER_VALUES = ['CAMA_Table_Tot_Market_Acres', 'CAMA_Table_Tot_Market_Lots', 'CAMA_Table_Tot_Market_Bldgs'];
const jasper = (row, from, to) => JASPER_VALUES.slice(from, to).reduce((total, name) => total + (Number(row[name]) || 0), 0) || null;
const AIKEN = 'https://gis.cityofaikensc.gov/arcgis/rest/services/BaseMap/MapServer/';

module.exports = severalLayers('sc-counties', [
  {
    fips: '45015', state: 'SC', name: 'Berkeley County', publisher: 'Berkeley County', dataset: 'parcels and address points',
    layer: `${BERKELEY}API/CAD_API/MapServer/0`, read: { oid: 'OBJECTID_1', pageSize: 1000 },
    // Columns starting with QR, and one on 4%, say whether the owner lives there, and TotalTaxValue whether there's an exemption: none is ever asked for.
    columns: ['O_TMS', 'ParcelID', 'TotalAcres', 'SalePrice', 'SaleDate', 'DeedBook', 'DeedPage', 'ResBuildingSQFT', 'SingleFamilyResCount', 'MultiFamilyResCount', 'MHCount', 'CommBuildingCount', 'BuildingMarket', 'LandMarket', 'Shape.STArea()'],
    least: 95000,
    before: async (work) => {
      addresses = await addressesByParcel(path.join(work, 'sc-counties', '45015', 'addresses.jsonl.gz'), `${BERKELEY}desktop/internet_map/MapServer/0`, {
        columns: ['TMS_GIS', 'ADDRESS', 'CITY', 'ZIP'], parcel: (row) => row.TMS_GIS, least: 80000, read: { pageSize: 1000 }, address: (row) => ({ line: row.ADDRESS, city: row.CITY, zip: row.ZIP }),
      });
    },
    key: (row) => row.O_TMS,
    record: (row, { today, pieces }) => parcelRecords({
      fips: '45015', county: 'Berkeley County', number: row.ParcelID, kind: () => berkeley(row), words: { house: 'Single-family home', mobile_home: 'Manufactured home' }[berkeley(row)[1]] || (berkeley(row)[0] === 'parcel' ? 'Vacant land' : null),
      acres: row.TotalAcres, drawnSqft: pieces === 1 ? row['Shape.STArea()'] : null,
      market: (Number(row.LandMarket) || 0) + (Number(row.BuildingMarket) || 0) || null, land: row.LandMarket, building: row.BuildingMarket, sqft: berkeley(row)[1] === 'house' ? row.ResBuildingSQFT : null,
      // The deed's book and page tell one deed for several lots from a sale of each.
      sale: { price: row.SalePrice, date: row.SaleDate, deed: row.DeedBook && row.DeedPage ? `${row.DeedBook}-${row.DeedPage}` : null },
    }, addresses.get(String(row.O_TMS).trim()) || [], today),
    facts: {
      living_sqft: 'ResBuildingSQFT', market_value: ['LandMarket', 'BuildingMarket'], market_land_value: 'LandMarket', market_building_value: 'BuildingMarket', lot_acres: 'TotalAcres', lot_sqft: 'Shape.STArea()',
      sale_price: 'SalePrice', sale_date: 'SaleDate', sale_document: ['DeedBook', 'DeedPage'],
    },
  },
  mapped({
    fips: '45041', state: 'SC', name: 'Florence County', publisher: 'Florence County and the City of Florence', dataset: 'tax parcels',
    layer: 'https://services1.arcgis.com/40L6yX6OtdCifNez/arcgis/rest/services/County_Tax_Parcel/FeatureServer/0', zones: () => censusZones('295', '291'), least: 40000,
    number: 'TMS', line: { columns: ['ADDR_SITE'], of: (row) => String(row.ADDR_SITE ?? '').split(';')[0] }, drawnAcres: 'CALCULATED_ACREAGE', kind: { columns: ['TOTBDGVAL'], of: (row) => [Number(row.TOTBDGVAL) > 0 ? 'property' : 'parcel', null] },
  }),
  mapped({
    fips: '45071', state: 'SC', name: 'Newberry County', publisher: 'Newberry County', dataset: 'parcels',
    layer: 'https://services.arcgis.com/79iRfY7qdh2smreu/arcgis/rest/services/Newberry_Parcels/FeatureServer/1', read: { oid: 'OBJECTID_1' }, zones: () => censusZones('291', '290', '296'), least: 14000,
    number: 'TMS', line: ['Street_Num', 'Street_Nam'], market: 'Tot_Market', year: 'Year_Built', drawnAcres: 'GIS_ACRES',
  }),
  mapped({
    fips: '45011', state: 'SC', name: 'Barnwell County', publisher: 'Barnwell County', dataset: 'parcel data',
    layer: 'https://services8.arcgis.com/qqnlHdXochyJPfSY/arcgis/rest/services/Parcel_Data_Cama/FeatureServer/0', zones: () => censusZones('298', '290'), areas: '2273', least: 6000,
    number: 'Map_Number', line: ['Street_Number_E911', 'Street_Name_E911'], year: 'Year_Built', sqft: 'SqFt_Total', acres: 'Tot_Number_Acres', market: sum('Tot_Market_Acres', 'Tot_Market_Lots', 'Tot_Market_Bldgs'), land: sum('Tot_Market_Acres', 'Tot_Market_Lots'),
    building: 'Tot_Market_Bldgs',
  }),
  mapped({
    fips: '45049', state: 'SC', name: 'Hampton County', publisher: 'Hampton County', dataset: 'parcels',
    layer: 'https://services8.arcgis.com/6eabNhFouHU5vuYk/arcgis/rest/services/AGOL_gdb/FeatureServer/1', zones: () => censusZones('299'), areas: '2273', least: 7000,
    number: 'TMS', line: ['Street_Number_E911', 'Street_Name_E911'], market: plain('Tot_Market_Appr'), acres: plain('Tot_Number_Acres'),
  }),
  mapped({
    fips: '45047', state: 'SC', name: 'Greenwood County', publisher: 'Greenwood County and the South Carolina Revenue and Fiscal Affairs Office', dataset: 'parcels',
    layer: 'https://services9.arcgis.com/RvqSyw3diI7dTKo5/arcgis/rest/services/Greenwood_McCormick_Web_Map_Feature_Layers/FeatureServer/7', read: { oid: 'FID' }, zones: () => censusZones('296', '298'), least: 26000, slow: true,
    number: 'PIN', line: 'SiteAddres', year: 'YearBuilt', sqft: 'SqFt', beds: 'Bedrooms', full: 'Bathrooms', half: 'HalfBaths', acres: 'DeedAcres', drawnAcres: 'CALCACRES', market: 'MarketVa_2', land: 'MarketValu', building: 'MarketVa_1',
    // Residential, Farm/Timber, Multi-Family, Mobile Home, Commercial, Other. A home or a farm with no building of any worth is land, and most of the Multi-Family ones are a home in a row, on a lot of its own.
    kind: { columns: ['PropType', 'YearBuilt', 'MarketVa_1', 'SqFt'], of: (row, unit) => {
      const said = String(row.PropType ?? '').trim();
      const built = Number(row.YearBuilt) > 0 || Number(row.MarketVa_1) > 0;
      return !said ? [built ? 'property' : 'parcel', null] : /^(?:Residential|Farm)/.test(said) && !built ? ['parcel', null] : said === 'Farm/Timber' || (said === 'Multi-Family' && Number(row.SqFt) <= 3000 && Number(row.MarketVa_1) < 300000) ? ['property', null] : kindInWords(said, unit);
    } },
    words: { columns: ['PropType'], of: (row) => (/^Other$/i.test(String(row.PropType ?? '').trim()) ? null : row.PropType) },
  }),
  mapped({
    fips: '45033', state: 'SC', name: 'Dillon County', publisher: 'Dillon County and the Pee Dee Regional Council of Governments', dataset: 'parcels',
    layer: 'https://services3.arcgis.com/kIUSrhB16MDdazrs/arcgis/rest/services/Dillon_County_Parcels2026/FeatureServer/0', read: { oid: 'FID' }, zones: () => censusZones('295'), least: 7000,
    number: 'CAMA_PIN', line: { columns: ['taxDescrip'], of: (row) => String(row.taxDescrip ?? '').split(/[;:]/)[0] }, year: 'taxYearBui', acres: { columns: ['Acreage'], of: (row) => /^\s*(\d*\.?\d+)/.exec(row.Acreage || '')?.[1] || null }, sale: { price: plain('taxSalesPr'), date: { columns: ['taxSaleDat'], of: (row) => String(row.taxSaleDat ?? '').split(' ')[0] } },
  }),
  // An address is for a home, a shop, a church, a farm's building or a meter; meters aren't read.
  {
    fips: '45073', state: 'SC', name: 'Oconee County', publisher: 'Oconee County', dataset: 'parcels and addresses',
    layer: `${OCONEE}CitizenServe/MapServer/1`, read: { pageSize: 1000 },
    columns: ['TMS_NUMBER', 'TMS_ACRES', 'GIS_ACRES'],
    least: 43600,
    before: async (work) => {
      const dir = path.join(work, 'sc-counties', '45073');
      const points = await addressPoints(path.join(dir, 'points.jsonl.gz'), `${OCONEE}AddressExternal/MapServer/0`, {
        columns: ['MVADDR', 'UNIT', 'City', 'Zip', 'ADDRESS_TYPE'], line: (row) => row.MVADDR, unit: (row) => row.UNIT, city: (row) => row.City, zip: (row) => row.Zip, use: (row) => (/^RES_/.test(row.ADDRESS_TYPE || '') ? 'home' : 'other'),
        options: { where: "STATUS = 'V' AND ADDRESS_TYPE NOT LIKE '%UTIL'", pageSize: 1000 },
      });
      addresses = await addressesByPlace(path.join(dir, 'shapes.jsonl.gz'), `${OCONEE}CitizenServe/MapServer/1`, { field: 'TMS_NUMBER', points });
    },
    key: (row) => row.TMS_NUMBER,
    record: (row, { today, pieces }) => {
      const [here, kind] = homesFirst(addresses.get(String(row.TMS_NUMBER).trim()) || []);
      return parcelRecords({ fips: '45073', county: 'Oconee County', number: row.TMS_NUMBER, kind: () => kind, acres: row.TMS_ACRES, drawnAcres: pieces === 1 ? row.GIS_ACRES : null }, here, today);
    },
    facts: { lot_acres: ['TMS_ACRES', 'GIS_ACRES'] },
  },
  // Its parcels don't say their number, and their addresses do. A sale's code is 1 when it was at the market's price.
  {
    fips: '45053', state: 'SC', name: 'Jasper County', publisher: 'Jasper County', dataset: 'parcels and address points',
    layer: `${JASPER}6`,
    columns: ['DBO_Parcels_DeedAc', 'DBO_Parcels_GISAC', 'CAMA_Table_Year_Built', ...JASPER_VALUES, 'CAMA_Table_Consideration_', 'CAMA_Table_Instrmnt_Dt_YYYYMMDD', 'CAMA_Table_True_Sale_Code'],
    least: 28000,
    before: async (work) => {
      const dir = path.join(work, 'sc-counties', '45053');
      const points = await addressPoints(path.join(dir, 'points.jsonl.gz'), `${JASPER}7`, {
        columns: ['FULL_STREET', 'UNIT', 'COMMUNITY', 'ZIP_CODE', 'PARCEL_PIN'], line: (row) => row.FULL_STREET, unit: (row) => row.UNIT, city: (row) => row.COMMUNITY, zip: (row) => row.ZIP_CODE, use: (row) => String(row.PARCEL_PIN ?? '').replace(/\s+/g, ''),
      });
      addresses = await addressesByPlace(path.join(dir, 'shapes.jsonl.gz'), `${JASPER}6`, { field: 'OBJECTID', points });
    },
    key: (row) => row.OBJECTID,
    record: (row, { today }) => {
      const here = addresses.get(String(row.OBJECTID)) || [];
      const numbers = new Set(here.map(({ use }) => use));
      if (numbers.size !== 1 || !here[0].use) return null;
      return parcelRecords({
        fips: '45053', county: 'Jasper County', number: here[0].use, kind: () => ['property', null], year: row.CAMA_Table_Year_Built, acres: row.DBO_Parcels_DeedAc, drawnAcres: row.DBO_Parcels_GISAC,
        market: jasper(row, 0, 3), land: jasper(row, 0, 2), building: jasper(row, 2, 3),
        sale: { price: row.CAMA_Table_Consideration_, date: String(row.CAMA_Table_Instrmnt_Dt_YYYYMMDD ?? ''), market: row.CAMA_Table_True_Sale_Code === 1 },
      }, here, today);
    },
    facts: {
      year_built: 'CAMA_Table_Year_Built', market_value: JASPER_VALUES, market_land_value: JASPER_VALUES.slice(0, 2), market_building_value: JASPER_VALUES[2], lot_acres: ['DBO_Parcels_DeedAc', 'DBO_Parcels_GISAC'], sale_price: 'CAMA_Table_Consideration_', sale_date: 'CAMA_Table_Instrmnt_Dt_YYYYMMDD',
    },
  },
  mapped({
    fips: '45061', state: 'SC', name: 'Lee County', publisher: 'Lee County', dataset: 'parcels and addresses',
    layer: `${LEE}Web_Parcels/FeatureServer/0`, zones: () => censusZones('290', '291', '295', '291'), least: 10200,
    number: 'Parcel_Polygons_PID', acres: 'Parcel_Polygons_DEEDAC', drawnAcres: 'Parcel_Polygons_GISAC',
    market: sum('CAMA_TEMP_Tot_Market_Acres', 'CAMA_TEMP_Tot_Market_Bldgs', 'CAMA_TEMP_Tot_Market_Lots'), land: sum('CAMA_TEMP_Tot_Market_Acres', 'CAMA_TEMP_Tot_Market_Lots'), building: 'CAMA_TEMP_Tot_Market_Bldgs',
    list: { layer: `${LEE}Address_Pts/FeatureServer/0`, columns: ['Full_add', 'Apt'], options: { oid: 'OBJECTID_1' }, line: (row) => row.Full_add, unit: (row) => String(row.Apt ?? '').replace(/^(?:APT|UNIT|LOT)\.?\s*/i, '') },
  }),
  mapped({
    fips: '45059', state: 'SC', name: 'Laurens County', publisher: 'Laurens County', dataset: 'parcels and addresses',
    layer: `${LAURENS}4`, read: { outlines: true, pageSize: 1000 }, zones: () => censusZones('293', '296', '294'), areas: '2273', least: 39000,
    number: 'TMS', sale: { price: plain('Sale_Price'), date: 'Sale_Date' },
    list: { layer: `${LAURENS}1`, columns: ['Address', 'Municipality', 'ZIPCode'], line: (row) => row.Address, city: (row) => row.Municipality, zip: (row) => row.ZIPCode, options: { pageSize: 1000 } },
  }),
  // Its parcels are of October 2024 and its addresses of July 2022.
  mapped({
    fips: '45023', state: 'SC', name: 'Chester County', publisher: 'Chester County', dataset: 'parcels of October 2024 and addresses',
    layer: `${CHESTER}Parcels_10_7_24/FeatureServer/0`, read: { oid: 'FID' }, zones: () => censusZones('297', '290', '293'), slow: true, asOf: () => '2024-10-07', least: 14800,
    number: 'TAXMAP_NO', drawnAcres: 'GIS_ACRES', beds: 'Bedrooms', stories: 'Stories',
    list: { layer: `${CHESTER}Addresses/FeatureServer/0`, columns: ['FULLADDRES', 'APARTMENT', 'COMMUNITY', 'ZIP'], line: (row) => row.FULLADDRES, unit: (row) => row.APARTMENT, city: (row) => row.COMMUNITY, zip: (row) => row.ZIP, options: { oid: 'FID' } },
  }),
  mapped({
    fips: '45037', state: 'SC', name: 'Edgefield County', publisher: 'Edgefield County', dataset: 'parcels and address points',
    layer: `${EDGEFIELD}parcels/FeatureServer/0`, zones: () => censusZones('298', '291', '290', '296'), areas: '2273', least: 9000,
    number: 'PIN',
    list: {
      layer: `${EDGEFIELD}Address_Point/FeatureServer/0`, columns: ['HOUSE_NUM', 'FULL_STREET_NAME', 'UNIT', 'COMMUNITY', 'POSTAL_CODE', 'LOCATION_TYPE'], options: { where: "STATUS = 'ACTIVE'" },
      line: (row) => `${row.HOUSE_NUM ?? ''} ${row.FULL_STREET_NAME ?? ''}`, unit: (row) => row.UNIT, city: (row) => row.COMMUNITY, zip: (row) => row.POSTAL_CODE, use: (row) => row.LOCATION_TYPE,
      homes: { 'SINGLE FAMILY': ['property', 'house'], MH: ['property', 'mobile_home'], 'MULTI-FAMILY': ['building', 'multi_unit'], LOT: ['parcel', null] },
    },
  }),
  mapped({
    fips: '45021', state: 'SC', name: 'Cherokee County', publisher: 'Cherokee County and the Appalachian Council of Governments', dataset: 'parcels and 911 addresses',
    layer: `${APPALACHIAN}ParcelsForOnline/FeatureServer/0`, zones: () => censusZones('293', '297'), areas: '2273', least: 25400,
    number: 'PIN', list: { layer: `${APPALACHIAN}Cherokee_Address_Analysis_WFL1/FeatureServer/0`, columns: ['COMPLETE_A', 'UNIT', 'POSTAL_TOW', 'ZIPCODE'], line: (row) => row.COMPLETE_A, unit: (row) => row.UNIT, city: (row) => row.POSTAL_TOW, zip: (row) => row.ZIPCODE, options: { oid: 'FID' } },
  }),
  mapped({
    fips: '45055', state: 'SC', name: 'Kershaw County', publisher: 'Kershaw County GIS', dataset: 'public parcel boundaries and addresses',
    layer: `${KERSHAW}Kershaw_County_Parcel_Boundaries_Public/FeatureServer/0`, zones: () => censusZones('290', '291', '295', '297'), areas: '2273', least: 30900,
    number: 'Name', list: { layer: `${KERSHAW}Addresses_view/FeatureServer/0`, columns: ['Full_Add', 'Community', 'Zip_Code'], line: (row) => row.Full_Add, city: (row) => row.Community, zip: (row) => row.Zip_Code },
  }),
  mapped({
    fips: '45075', state: 'SC', name: 'Orangeburg County', publisher: 'Orangeburg County GIS', dataset: 'public tax parcel map',
    layer: `${ORANGEBURG}0`, zones: () => censusZones('290', '291', '294', '298'), least: 34000,
    number: 'MAPBLOLOT', drawnAcres: 'CalculatedAcres', list: { layer: `${ORANGEBURG}1`, columns: ['PHYS_ADDR', 'ADD_ZIP', 'MAPBLOLOT'], parcel: (row) => row.MAPBLOLOT, line: (row) => row.PHYS_ADDR, zip: (row) => row.ADD_ZIP, options: { oid: 'OBJECTID_1', where: "AddStatus = 'ACTIVE'" } },
  }),
  mapped({
    fips: '45003', state: 'SC', name: 'Aiken County', publisher: 'Aiken County and the City of Aiken', dataset: 'parcels and address points',
    layer: `${AIKEN}20`, read: { pageSize: 1000, outlines: true }, zones: () => censusZones('298', '291', '290'), least: 81300,
    number: 'PARCEL_ASR', acres: 'Acres', drawnAcres: 'Calc_Acres', market: 'TotalMarketValue', land: 'LandValue', building: 'ImprovementValue',
    list: {
      layer: `${AIKEN}44`, columns: ['WholeAddress', 'PAddApt', 'PAddCity', 'PAddZip', 'PAddDwelling', 'PAddUnitType', 'PARCEL_ASR'], parcel: (row) => row.PARCEL_ASR, options: { pageSize: 1000, where: "Status = 'ACTIVE' AND County = 'AIKEN COUNTY'" },
      line: (row) => withoutUnit(row.WholeAddress, row.PAddApt), unit: (row) => row.PAddApt, city: (row) => row.PAddCity, zip: (row) => row.PAddZip, use: (row) => (row.PAddUnitType === 'APARTMENT' ? 'APARTMENT' : row.PAddDwelling),
      homes: { 'RESIDENCE SINGLE FAM': ['property', 'house'], 'RESIDENCE MFD HOME': ['property', 'mobile_home'], APARTMENT: ['building', 'apartment'], 'BARN WITH APT': ['property', null], 'GARAGE WITH APT': ['property', null] },
    },
  }),
  mapped({
    fips: '45031', state: 'SC', name: 'Darlington County', publisher: 'Darlington County', dataset: 'parcels',
    layer: 'https://services5.arcgis.com/8FJikaProY6O3ncx/arcgis/rest/services/PARCELS/FeatureServer/1', zones: () => censusZones('290', '295'), least: 21000,
    number: 'MBP', line: ['E911_STNUM', 'E911_STREE'], drawnAcres: 'GIS_ACRES', year: 'YEAR_BUILT', beds: 'BED', market: 'TOT_MARKET',
    kind: { columns: ['TYPE', 'YEAR_BUILT'], of: (row) => darlington(row).slice(0, 2) }, words: { columns: ['TYPE', 'YEAR_BUILT'], of: (row) => darlington(row)[2] },
  }),
]);
