'use strict';
// New Mexico counties from their Assessors' or GIS offices' parcels on their own ArcGIS Online accounts, with no limit on use stated on them or on the counties' own pages (all read
// December 22, 2026). New Mexico keeps sale prices private. Owner and mailing columns, exemptions and tax bills are never asked for. No bedrooms or baths.
//   San Juan (Farmington): lot
//   Otero (Alamogordo): the Assessor's actual values
//   Lea (Hobbs): full values, year built and size
//   Chaves (Roswell): lot
//   Curry (Clovis): the county's parcels as the New Mexico Environment Department posts them, with class; the lot is measured on the map
//   Los Alamos (Los Alamos, White Rock): what stands there, and lot
//   Grant (Silver City, Bayard): the county's parcels; the lot is measured on the map
//   Torrance (Moriarty, Estancia): what kind of account it is, and lot
//   Taos: the Assessor's parcels and the county's address points on its public map, "for informational purposes only", with lot (read December 23, 2026)
//   Quay (Tucumcari): the county's parcels, "for reference", with lot measured on the map (read December 23, 2026)
//   San Miguel (Las Vegas): the Assessor's parcels of 2025 and the county's 911 addresses, with what stands at each, credited on the data sources page (read December 23, 2026). The address list has
//     people's names and telephone numbers in it, which are never asked for
//   Cibola (Grants, Milan) and Colfax (Raton, Angel Fire): the parcels each county's official public map draws, "as is", with full value (read December 23, 2026). Cibola calls its GIS data public domain
//   Rio Arriba (Española, Chama): the Assessor's parcels of 2026, as its public map draws them, with lot (read December 23, 2026)
//   Doña Ana (Las Cruces): the Assessor's own parcels, with year built, value and lot; its note asks users to answer for claims, which the founder accepted on December 23, 2026. The town and ZIP there are the owner's and never asked for

const { severalLayers } = require('../lib/one-layer.cjs');
const { mapped } = require('../lib/mapped-layer.cjs');
const { censusZones } = require('../lib/zip-zones.cjs');
const { word } = require('../lib/values.cjs');

const sum = (...columns) => ({ columns, of: (row) => columns.reduce((total, name) => total + (Number(row[name]) || 0), 0) || null });
/** Otero's address ends with its town and ZIP, which are in columns of their own too: "123 CANAL AVE ALAMOGORDO 88310". */
function streetOnly(row) {
  const [whole, town] = [row.GIS_Site_Address, `${row.SiteCity ?? ''} ${row.SiteZip ?? ''}`].map((text) => String(text ?? '').replace(/\s+/g, ' ').trim());
  return town && whole.toUpperCase().endsWith(` ${town.toUpperCase()}`) ? whole.slice(0, -town.length).trim() : whole;
}

// Two counties' official public maps, hosted for them by a company.
const HOSTED = 'https://services.arcgis.com/4YineAQdtmx0tv46/arcgis/rest/services/';
const CIBOLA = ['CLASSCD1_DESC', 'CLASSCD2_DESC', 'CLASSCD3_DESC', 'CLASSCD4_DESC', 'CLASSCD5_DESC'];
/** "Residential Improvement" among a parcel's classes is a home, "Non-Residential Improvement" or a commercial building isn't, and land alone is land. */
function cibola(row) {
  const said = CIBOLA.map((name) => String(row[name] ?? '').trim()).filter(Boolean);
  if (said.some((words) => /^(?:Residential|Mobile Home|Manufactured).*Improvement|^Single Family/i.test(words))) return ['property', null];
  if (said.some((words) => /Improvement|Building|Improved/i.test(words))) return ['other', null];
  return [said.length ? 'parcel' : 'property', null];
}

const LOS_ALAMOS = {
  'SGL FAMILY': [['property', 'house'], 'Single-family home'], TOWNHOUSE: [['property', 'townhouse'], 'Townhouse'], DUPLEX: [['building', 'multi_unit'], 'Duplex'], XPLEX: [['building', 'multi_unit'], 'Three or four homes'],
  APARTMENT: [['building', 'apartment'], 'Apartments'], 'VACANT RES': [['parcel', null], 'Vacant land'], 'LAND RES MH': [['property', 'mobile_home'], 'Manufactured home'], CONDO: [null, 'Condominium'],
};
function losAlamos(row, unit) {
  const said = String(row.ACCT_TYPE ?? '').trim();
  if (said === 'CONDO') return unit ? ['unit', 'condo'] : ['property', 'townhouse'];
  return LOS_ALAMOS[said]?.[0] || (said ? ['other', null] : ['property', null]);
}

const SAN_MIGUEL = 'https://services5.arcgis.com/kpHNTxyC2khk5uUM/arcgis/rest/services/';
const TAOS = 'https://services1.arcgis.com/XSUObhM9CdLiddkA/arcgis/rest/services/Taos_County_Interactive_Web_Map_WFL1/FeatureServer/';

module.exports = severalLayers('nm-counties', [
  mapped({
    fips: '35045', state: 'NM', name: 'San Juan County', publisher: 'San Juan County', dataset: 'parcels',
    layer: 'https://services.arcgis.com/Iq7du96UAXAOM1at/arcgis/rest/services/Parcels/FeatureServer/0', zones: () => censusZones('874', '873', '870'), least: 26000,
    number: 'ACCOUNTNO', line: 'LocationAddress', city: 'LocationCity', zip: 'LocationZip', areas: '2259',
  }),
  mapped({
    fips: '35035', state: 'NM', name: 'Otero County', publisher: 'Otero County', dataset: 'parcels',
    layer: 'https://services6.arcgis.com/Qzsv71UymdXsOPnR/arcgis/rest/services/Parcel_OteroNM/FeatureServer/0', read: { oid: 'ObjectId2' }, zones: () => censusZones('883', '880', '882'), least: 20000,
    number: 'GIS_Account_Number', line: { columns: ['GIS_Site_Address', 'SiteCity', 'SiteZip'], of: streetOnly }, city: 'SiteCity', zip: 'SiteZip', market: 'GIS_Final_Actual_Value', land: 'GIS_Land_Actual_Value', building: 'GIS_Improvements_Actual_Value', valueYear: 'GIS_Tax_Year', areas: '2258',
  }),
  mapped({
    fips: '35025', state: 'NM', name: 'Lea County', publisher: 'Lea County', dataset: 'parcels',
    layer: 'https://services3.arcgis.com/haQkIWW9RWRd8Arf/arcgis/rest/services/Owner_Parcels/FeatureServer/22', read: { oid: 'OBJECTID_12_13_14_15_16' }, zones: () => censusZones('882'), least: 16000,
    number: 'PARCELCODE', line: 'Location', year: 'GRYRB', sqft: sum('GRSQ1', 'GRSQ2'), stories: 'GRSTY', market: 'GTFULL', land: 'GTVALL', building: sum('GTVALI', 'GTVALH'), valueYear: 'GTYRC', drawnAcres: 'CALC_ACRE',
  }),
  mapped({
    fips: '35005', state: 'NM', name: 'Chaves County', publisher: 'Chaves County', dataset: 'parcels',
    layer: 'https://services3.arcgis.com/2P9mvTRBkjNHMsaa/arcgis/rest/services/Parcels/FeatureServer/90', zones: () => censusZones('882', '881'), least: 18000,
    number: 'AccountNo', line: { columns: ['PROP_ADD'], of: (row) => String(row.PROP_ADD ?? '').split(';')[0] }, drawnAcres: 'Area_Acres',
  }),
  mapped({
    fips: '35009', state: 'NM', name: 'Curry County', publisher: 'Curry County and the New Mexico Environment Department', dataset: 'parcels',
    layer: 'https://services8.arcgis.com/sqciGhV7WvGQn4ky/arcgis/rest/services/Parcels/FeatureServer/0', zones: () => censusZones('881'), areas: '2257', least: 13000, slow: true,
    number: 'AccountNumber', line: 'SitusAddressAll', zip: { columns: ['SitusZipCode'], of: (row) => /^88\d{3}/.exec(row.SitusZipCode || '')?.[0] || '' },
    // The state's class: RR a home, NR anything else, vacant land included.
    kind: { columns: ['StateUseCode'], of: (row) => (/^RR/.test(row.StateUseCode || '') || !row.StateUseCode ? ['property', null] : ['other', null]) },
    words: { columns: ['StateUseCode'], of: (row) => ({ RR: 'Residential', NR: 'Nonresidential' }[String(row.StateUseCode ?? '').slice(0, 2)] || null) },
  }),
  mapped({
    fips: '35028', state: 'NM', name: 'Los Alamos County', publisher: 'Los Alamos County', dataset: 'parcels',
    layer: 'https://gis.losalamosnm.us/securegis/rest/services/parcelviewer/ParcelViewer_parcels_only_features/FeatureServer/0', zones: () => censusZones('875'), least: 7500,
    number: 'PIN', line: 'ADDRESS', drawnAcres: 'ACRES', kind: { columns: ['ACCT_TYPE'], of: losAlamos }, words: { columns: ['ACCT_TYPE'], of: (row) => LOS_ALAMOS[String(row.ACCT_TYPE ?? '').trim()]?.[1] || null },
    shared: { columns: ['ACCT_TYPE'], of: (row) => /^CONDO/.test(row.ACCT_TYPE || '') },
  }),
  mapped({
    fips: '35057', state: 'NM', name: 'Torrance County', publisher: 'Torrance County', dataset: 'parcels',
    layer: 'https://services3.arcgis.com/NXyIyzYCe9CL2ex9/arcgis/rest/services/Torrance_County/FeatureServer/5', zones: () => censusZones('870', '871', '883', '880'), least: 5000,
    letters: true, number: 'AccountNo', line: ['STREETNO', 'STREETNAME'], acres: 'ACRES', sqftLot: 'LANDSQFT',
    kind: { columns: ['ACCTTYPE'], of: (row) => ({ Vacant_Land: ['parcel', null], Residential: ['property', null], Agricultural: ['property', null], 'Improvement Only': ['property', null], Multi_Use: ['building', null] }[String(row.ACCTTYPE ?? '').trim()] || (word(row.ACCTTYPE) ? ['other', null] : ['property', null])) },
    words: { columns: ['ACCTTYPE'], of: (row) => ({ Vacant_Land: 'Vacant land', Residential: 'Residential', Agricultural: 'Agricultural', Commercial: 'Commercial' }[String(row.ACCTTYPE ?? '').trim()] || null) },
  }),
  mapped({
    fips: '35017', state: 'NM', name: 'Grant County', publisher: 'Grant County', dataset: 'parcels',
    layer: 'https://services.arcgis.com/33TOOklri9xpic7U/arcgis/rest/services/Grant_County_Interactive_Parcel_Map/FeatureServer/0', read: { oid: 'FID' }, zones: () => censusZones('880', '878', '879'), areas: '2904', least: 11000,
    number: 'GISAccount', line: 'Situs',
  }),
  mapped({
    fips: '35055', state: 'NM', name: 'Taos County', publisher: 'Taos County Assessor', dataset: 'parcels and addresses',
    layer: `${TAOS}1`, read: { oid: 'FID' }, zones: () => censusZones('875', '877', '871'), least: 14400,
    number: 'UPC', drawnAcres: 'acres',
    list: {
      layer: `${TAOS}2`, columns: ['ADD_NUMBER', 'ADD_SUFFIX', 'STR_DIR', 'STR_NAME', 'STR_TYPE', 'STR_POST_D', 'COMM_USPS', 'ZIP'], options: { oid: 'FID' }, city: (row) => row.COMM_USPS, zip: (row) => row.ZIP,
      line: (row) => [`${row.ADD_NUMBER > 0 ? row.ADD_NUMBER : ''}${/^[A-Z]$/i.test(word(row.ADD_SUFFIX) || '') ? word(row.ADD_SUFFIX) : ''}`, row.STR_DIR, row.STR_NAME, row.STR_TYPE, row.STR_POST_D].map(word).filter(Boolean).join(' '),
    },
  }),
  mapped({
    fips: '35039', state: 'NM', name: 'Rio Arriba County', publisher: 'Rio Arriba County Assessor', dataset: 'parcels of 2026',
    layer: 'https://services6.arcgis.com/6gDz3aQl2Pya7uIo/arcgis/rest/services/RAC_Parcels_2026/FeatureServer/0', zones: () => censusZones('875', '870', '871', '874'), least: 12100,
    number: 'UPC', id: 'UPC', line: ['STREETNO', 'STREETNAME', 'DESIGNATION', 'DIRECTIONSUFFIX'], unit: 'UNITNUMBER', city: 'LOCCITY', zip: 'ZIPCODE1', drawnAcres: 'CALC_ACRES',
  }),
  mapped({
    fips: '35047', state: 'NM', name: 'San Miguel County', publisher: 'San Miguel County', dataset: 'parcels and rural addresses',
    layer: `${SAN_MIGUEL}Assessor_Parcels_07102025/FeatureServer/0`, read: { oid: 'FID' }, zones: () => censusZones('877', '875', '884', '883'), areas: '2257', least: 8300,
    number: 'UPC',
    list: {
      layer: `${SAN_MIGUEL}E911_SMC_DATA_Address_Points/FeatureServer/0`, columns: ['FULL_ADDRE', 'SUB_UNIT', 'MSAG_COM', 'ZIPCODE', 'STRUCTURE_'], options: { oid: 'FID' }, line: (row) => row.FULL_ADDRE, unit: (row) => row.SUB_UNIT, city: (row) => row.MSAG_COM, zip: (row) => row.ZIPCODE,
      use: (row) => (/^(?:Home|Mobile Home|Trailer|Residential|Apartment|Complex)|^$/.test(String(row.STRUCTURE_ ?? '').trim()) ? 'home' : 'other'),
    },
  }),
  mapped({
    fips: '35037', state: 'NM', name: 'Quay County', publisher: 'Quay County', dataset: 'parcels',
    layer: 'https://services6.arcgis.com/wGmVYwBpZBpXLfsK/arcgis/rest/services/PARCEL_MAINT_ExportFeatures10_view/FeatureServer/0', zones: () => censusZones('884', '881', '883'), areas: '2257', least: 3500,
    number: 'UPC', line: 'Situs_Address',
  }),
  // A parcel's classes say what stands there, land and building each in one of five columns. Its address is sometimes only a number.
  mapped({
    fips: '35006', state: 'NM', name: 'Cibola County', publisher: 'Cibola County Assessor', dataset: 'parcels',
    layer: `${HOSTED}ParcelPoly_CibolaNM/FeatureServer/0`, read: { oid: 'ObjectID' }, zones: () => censusZones('870', '873'), areas: '2259', least: 7700,
    number: 'PARCELID', line: 'SiteAddress', city: 'LOCCITY', market: 'TotalCurrentValue', valueYear: 'TAXYEAR',
    kind: { columns: CIBOLA, of: (row) => cibola(row) }, words: { columns: CIBOLA, of: (row) => ({ parcel: 'Vacant land' }[cibola(row)[0]] || (CIBOLA.some((name) => /^(?:Residential Improvement|Single Family)/i.test(row[name] || '')) ? 'Residential' : null)) },
  }),
  mapped({
    fips: '35007', state: 'NM', name: 'Colfax County', publisher: 'Colfax County Assessor', dataset: 'parcels of May 2026',
    layer: `${HOSTED}Parcel_Colfax/FeatureServer/0`, read: { oid: 'FID', where: "ACCOUNTNO <> ''" }, zones: () => censusZones('877', '875'), least: 5500,
    number: 'ACCOUNTNO', line: { columns: ['STREETNO', 'DIRECTION', 'STREETNAME', 'DESIGNATIO', 'SUFFIX'], of: (row) => (Number(row.STREETNO) > 0 && row.STREETNAME ? [row.STREETNO, row.DIRECTION, row.STREETNAME, row.DESIGNATIO, row.SUFFIX].filter(Boolean).join(' ') : '') },
    unit: 'UNITNUMBER', city: { columns: ['LOCCITY'], of: (row) => (/^RURAL$/i.test(row.LOCCITY || '') ? '' : row.LOCCITY) }, market: sum('LANDACT', 'IMPACT'), land: 'LANDACT', building: 'IMPACT', valueYear: 'TAXYEAR', acres: 'ACRES', drawnAcres: 'ACRE',
  }),
  mapped({
    fips: '35013', state: 'NM', name: 'Doña Ana County', publisher: 'Doña Ana County Assessor', dataset: 'parcels',
    layer: 'https://services7.arcgis.com/JMIoqakAkedEx0oU/arcgis/rest/services/DAC_Parcels/FeatureServer/0', zones: () => censusZones('880', '879'), least: 67000,
    number: 'ACCOUNTNUMBER', line: 'SITUSADDRS', year: 'RESIDENTIAL_YEAR_BUILT', acres: 'TOTALACRES', market: sum('LANDVALUE', 'BLDGVALUE'), land: 'LANDVALUE', building: 'BLDGVALUE',
    kind: { columns: ['RESIDENTIAL_YEAR_BUILT', 'BLDGVALUE'], of: (row) => [Number(row.RESIDENTIAL_YEAR_BUILT) > 1700 || Number(row.BLDGVALUE) > 0 ? 'property' : 'parcel', null] },
  }),
]);
