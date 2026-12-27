'use strict';
// Missouri counties from their parcels' own map layer (all read December 22, 2026):
//   Platte (Kansas City north of the river, Platte City, Parkville): the county GIS office's parcels
//   Newton (Neosho, Joplin's south): the county's parcels on the City of Joplin's account. Its assessments are from before the 2025 reassessment, so they're left out
//   Saline (Marshall): the county's parcels from its 911 office, with appraised values
//   Cole (Jefferson City): the county's parcels with the Assessor's facts: year built, living area, stories, bedrooms, baths and last year's appraised value
//   Jasper (Joplin, Carthage, Webb City): the county's parcels of April 2025 on the City of Joplin's account
//   Callaway (Fulton) on the City of Fulton's account, and Osage (Linn) from its 911 office: the counties' parcels, with year built and living area. Osage's assessor also sells the data, with no words on its use
//   St. Francois (Farmington, Park Hills), Scott (Sikeston, Scott City), and (read December 23, 2026) Cape Girardeau (Cape Girardeau, Jackson), Perry (Perryville), Madison (Fredericktown) and Iron (Ironton): the
//     counties' parcels on the Southeast Missouri Regional Planning Commission's map server. Its address lists for Iron carry people's names and telephone numbers and are never read
//   Warren (Warrenton, Wright City): the county's parcels of November 2023 from its 911 center, with year built and living area (read December 23, 2026)
//   Bollinger (Marble Hill): the county assessor's own parcels of November 2026, with year built and living area (read December 23, 2026). Its sale prices are left out: Missouri keeps them private
// None limits use, on the layer or on the county's own pages. Address and acres, and nothing about the house but in Cole, Callaway and Osage. The owner's columns are never asked for.
//   Taney (Branson, Forsyth): the county's tax parcels and addresses as the state's open data service posts them "for public mapping, data access, and download", only a disclaimer (read December 23, 2026), with assessed value and lot

const { severalLayers } = require('../lib/one-layer.cjs');
const { mapped, wholeAddress } = require('../lib/mapped-layer.cjs');
const { censusZones } = require('../lib/zip-zones.cjs');

const SOUTHEAST = 'https://maps.semogis.com/server/rest/services/';
const sum = (...columns) => ({ columns, of: (row) => columns.reduce((total, name) => total + (Number(row[name]) || 0), 0) || null });

/** "1 Story Ranch", "One and a Half Story": how many. */
const storiesOf = (column) => ({ columns: [column], of: (row) => {
  const said = /^(1 1\/2|1\.5|2 1\/2|2\.5|1|2|3|One|Two|Three)[- ]?Stor/i.exec(String(row[column] ?? '').trim())?.[1]?.toLowerCase();
  return said ? { '1 1/2': 1.5, '2 1/2': 2.5, one: 1, two: 2, three: 3 }[said] || Number(said) : null;
} });
/** Residential, Ag Dwelling, Ag Land, Commercial, Exempt and Other. A home has a year; land has none. */
const classWords = (column, year) => ({
  kind: { columns: [column, year], of: (row) => {
    const said = String(row[column] ?? '').trim();
    if (Number(row[year]) > 0 || said === 'Ag Dwelling') return ['property', null];
    return /^(?:Residential|Ag Land)$/.test(said) ? ['parcel', null] : said ? ['other', null] : ['property', null];
  } },
  words: { columns: [column, year], of: (row) => ({ Residential: 'Residential', 'Ag Dwelling': 'Farm home', 'Ag Land': Number(row[year]) > 0 ? 'Home on farmland' : 'Farmland', Commercial: 'Commercial' }[String(row[column] ?? '').trim()] || null) },
});
/** Cole's classes: R homes, F farms, A farmland, RA apartments, C and CR business, X exempt and the rest vacant; how many homes stand there and how many bedrooms they have are columns of their own. */
function coleKind(row) {
  const [code, units] = [String(row.ClassCode ?? '').trim(), Number(row.LivingUnits) || 0];
  const lived = Number(row.BedRooms) > 0 || Number(row.TotLivArea) > 0;
  if (/^(?:C|X|U|K)$|^CA$/.test(code) && !(Number(row.BedRooms) > 0)) return ['other', null];
  if (units >= 5 || code === 'RA') return ['building', 'apartment'];
  if (units >= 2) return ['building', 'multi_unit'];
  // 111 is a house on a lot of its own.
  if (lived) return ['property', String(row.LandUse ?? '').trim() === '111' ? 'house' : null];
  return ['parcel', null];
}

const TANEY = 'https://services2.arcgis.com/kNS2ppBA4rwAQQZy/arcgis/rest/services/Taney_County_NG911_';

module.exports = severalLayers('mo-counties', [
  mapped({
    fips: '29165', state: 'MO', name: 'Platte County', publisher: 'Platte County', dataset: 'parcels',
    layer: 'https://services1.arcgis.com/KmJDXpGrpwi7VXID/arcgis/rest/services/GovBuilt_Parcels/FeatureServer/30', zones: () => censusZones('640', '641', '644'), least: 34000,
    number: 'PARCELNUM', line: 'SITUS_Address', acres: 'LANDACRES', drawnAcres: 'CALCACRES',
  }),
  mapped({
    fips: '29145', state: 'MO', name: 'Newton County', publisher: 'Newton County and the City of Joplin', dataset: 'parcels',
    layer: 'https://services1.arcgis.com/5olyYd7fCfTTiVp8/arcgis/rest/services/Newton_Parcels/FeatureServer/0', read: { oid: 'FID' }, zones: () => censusZones('648', '657', '658'), least: 14000, slow: true,
    number: 'parcel_no', line: 'sit_stnm', acres: 'acres',
  }),
  mapped({
    fips: '29195', state: 'MO', name: 'Saline County', publisher: 'Saline County', dataset: 'parcels',
    layer: 'https://services5.arcgis.com/UBmWJoPi1Hv4I6Qk/arcgis/rest/services/Saline_Parcel_Poly/FeatureServer/27', zones: () => censusZones('653'), areas: '102697', least: 9500,
    number: 'PARCEL_ID', line: 'SITUSADDRE', city: 'SITUS_CITY', zip: 'SITE_ZIP', market: 'TOTAL_APP_', land: sum('APP_RES_LA', 'APP_AG_LAN', 'APP_COM_LA'), building: sum('APP_RES_BL', 'APP_AG_BLD', 'APP_COM_BL'), acres: 'GROSS_ACRE',
    // Its values come in three parts: homes, farms and business.
    kind: { columns: ['APP_RES_BL', 'APP_AG_BLD', 'APP_COM_LA', 'APP_COM_BL', 'TOTAL_APP_'], of: (row) => (row.APP_RES_BL > 0 || row.APP_AG_BLD > 0 || !(row.TOTAL_APP_ > 0) ? ['property', null] : row.APP_COM_BL > 0 ? ['other', null] : ['parcel', null]) },
  }),
  mapped({
    fips: '29051', state: 'MO', name: 'Cole County', publisher: 'Cole County', dataset: 'parcels',
    layer: 'https://services1.arcgis.com/arvIfgKo58Na22mN/arcgis/rest/services/Cole_Permit_Data/FeatureServer/2', zones: () => censusZones('650', '651'), least: 28000,
    number: 'ParcelNumber', ...wholeAddress('Location', 'MO', ['JEFFERSON CITY', 'ST\\.? MARTINS', 'SAINT MARTINS', 'TAOS', 'WARDSVILLE', 'RUSSELLVILLE', 'LOHMAN', 'EUGENE', 'CENTERTOWN', 'ST\\.? THOMAS', 'SAINT THOMAS', 'HENLEY', 'OSAGE CITY', 'HARTSBURG', 'BONNOTS MILL', 'WESTPHALIA', 'META',
      'MERIDEN', 'ELDON', 'CALIFORNIA', 'TEBBETTS', 'HOLTS SUMMIT', 'JAMESTOWN', 'BRAZITO']), market: 'PriorTotalAppraised', valueYear: { columns: ['ParcelYear'], of: (row) => (Number(row.ParcelYear) || 0) - 1 }, acres: 'ACRES',
    year: 'Built', sqft: 'TotLivArea', stories: { columns: ['StoryHeight'], of: (row) => ({ '1+': 1.5, '2+': 2.5 }[String(row.StoryHeight ?? '').trim()] || Number(row.StoryHeight) || null) }, beds: 'BedRooms', full: 'FullBaths', half: 'HalfBaths', code: 'LandUse',
    kind: { columns: ['ClassCode', 'LivingUnits', 'BedRooms', 'TotLivArea', 'LandUse'], of: coleKind },
  }),
  mapped({
    fips: '29187', state: 'MO', name: 'St. Francois County', publisher: 'St. Francois County and the Southeast Missouri Regional Planning Commission', dataset: 'parcels',
    layer: 'https://maps.semogis.com/server/rest/services/StFrancois_CO/StFranCo_PublicBase/MapServer/39', read: { outlines: true }, zones: () => censusZones('636', '630', '637', '636'), least: 20000,
    number: 'PARCEL_NUMBER', line: 'SITUS_ADDRESS', acres: 'ACRES_1',
  }),
  mapped({
    fips: '29201', state: 'MO', name: 'Scott County', publisher: 'Scott County and the Southeast Missouri Regional Planning Commission', dataset: 'parcels',
    layer: 'https://maps.semogis.com/server/rest/services/Scott_CO/ScottCo_Assessment/MapServer/0', read: { outlines: true }, zones: () => censusZones('637', '638'), least: 11000,
    number: 'PID', line: 'SITE_ADDRESS', city: 'SITE_CITY', zip: 'SITE_ZIP', drawnAcres: 'GIS_ACRES',
  }),
  mapped({
    fips: '29097', state: 'MO', name: 'Jasper County', publisher: 'Jasper County and the City of Joplin', dataset: 'parcels of April 2025',
    layer: 'https://services1.arcgis.com/5olyYd7fCfTTiVp8/arcgis/rest/services/Jasper_Parcels/FeatureServer/3', zones: () => censusZones('648', '647', '648'), areas: '102698', least: 42000, slow: true,
    number: 'PIN', line: 'Address', acres: { columns: ['MapAcres'], of: (row) => /^\s*(\d*\.?\d+)\s*A/i.exec(row.MapAcres || '')?.[1] || null },
  }),
  // Its values are of 2022, so they're left out.
  mapped({
    fips: '29027', state: 'MO', name: 'Callaway County', publisher: 'Callaway County and the City of Fulton', dataset: 'parcels',
    layer: 'https://services6.arcgis.com/PkSd5H4bF0wttE05/arcgis/rest/services/Parcels/FeatureServer/2', zones: () => censusZones('652', '650', '651'), least: 14000,
    number: 'parcelid', line: 'ADDRESS', acres: 'ACRES', year: 'RESYEARBLT', sqft: 'RESTLA', stories: storiesOf('RESSTYLE'), ...classWords('PCLCLASS', 'RESYEARBLT'),
  }),
  mapped({
    fips: '29151', state: 'MO', name: 'Osage County', publisher: 'Osage County', dataset: 'parcels',
    layer: 'https://services2.arcgis.com/bHCR7EW2rtRWmtnn/arcgis/rest/services/OsageCo_Parcels/FeatureServer/0', read: { oid: 'FID' }, zones: () => censusZones('650', '651', '650'), least: 5000,
    number: 'PIN', line: 'SITUS_ADDR', acres: 'DEEDED_ACR', year: 'RESYEARBLT', sqft: 'RESTLA', stories: storiesOf('RESSTYLE'), ...classWords('CLASS', 'RESYEARBLT'),
  }),
  mapped({
    fips: '29017', state: 'MO', name: 'Bollinger County', publisher: 'Bollinger County Assessor', dataset: 'parcels of November 2026',
    layer: 'https://services6.arcgis.com/TyNXxLVlxt6cnCY2/arcgis/rest/services/bollingerparcels_BOCO/FeatureServer/0', read: { oid: 'FID' }, zones: () => censusZones('637', '636', '639'), least: 5000,
    // "HWY 34 / HWY 34 E 7": the road, then more about it.
    number: 'PID', line: { columns: ['HOUSENUM', 'ADDRESS'], of: (row) => { const number = /^\s*(\d+)/.exec(row.HOUSENUM || '')?.[1]; return number ? `${number} ${String(row.ADDRESS ?? '').split(' / ')[0].trim()}` : ''; } },
    acres: 'LANDACRES', year: 'RESYEARBLT', sqft: 'RESTLA', stories: storiesOf('RESSTYLE'), ...classWords('PCLCLASS', 'RESYEARBLT'),
  }),
  mapped({
    fips: '29219', state: 'MO', name: 'Warren County', publisher: 'Warren County 911', dataset: 'parcels of November 2023',
    layer: 'https://services9.arcgis.com/cBq8sJQnlaTIjTBI/arcgis/rest/services/WarrenCoMO_parcels_051321/FeatureServer/7', read: { oid: 'FID' }, zones: () => censusZones('633', '630'), asOf: () => '2023-11-17', slow: true, least: 15700,
    number: 'PID', line: 'SITUS_ADDR', acres: 'DEEDED_ACR', drawnAcres: 'GIS_ACRE', year: 'RESYEARBLT', sqft: 'RESTLA', stories: storiesOf('RESSTYLE'), ...classWords('CLASS', 'RESYEARBLT'),
  }),
  // "123 CO.RD.456"
  mapped({
    fips: '29031', state: 'MO', name: 'Cape Girardeau County', publisher: 'Cape Girardeau County and the Southeast Missouri Regional Planning Commission', dataset: 'parcels',
    layer: `${SOUTHEAST}CapeGirardeau_CO/CapeCo_PublicBase/MapServer/1`, read: { outlines: true }, zones: () => censusZones('637', '630', '636'), least: 24000,
    number: 'PIN', id: 'PIN', line: { columns: ['Main_Locat'], of: (row) => String(row.Main_Locat ?? '').replace(/\./g, ' ') }, acres: 'LEGAL_ACRE', drawnAcres: 'CALC_ACRE',
  }),
  mapped({
    fips: '29157', state: 'MO', name: 'Perry County', publisher: 'Perry County and the Southeast Missouri Regional Planning Commission', dataset: 'parcels',
    layer: `${SOUTHEAST}Perry_CO/PerryCo_PublicBase/MapServer/39`, read: { outlines: true }, zones: () => censusZones('637', '636'), least: 7300,
    number: 'Parcel_Number', line: 'Site_Address', acres: 'Assessed_Acres', drawnAcres: 'GIS_AC',
  }),
  mapped({
    fips: '29123', state: 'MO', name: 'Madison County', publisher: 'Madison County and the Southeast Missouri Regional Planning Commission', dataset: 'parcels',
    layer: `${SOUTHEAST}Madison_CO/MadisonCo_Assessment/MapServer/5`, read: { oid: 'OBJECTID_1', outlines: true }, zones: () => censusZones('636', '637', '639'), least: 4000,
    number: 'FormattedP', line: 'LocationSt', drawnAcres: 'MappedAcre',
  }),
  mapped({
    fips: '29093', state: 'MO', name: 'Iron County', publisher: 'Iron County and the Southeast Missouri Regional Planning Commission', dataset: 'parcels',
    layer: `${SOUTHEAST}Iron_CO/IronCo_Assessment/MapServer/0`, read: { outlines: true }, zones: () => censusZones('636', '654', '639'), least: 3800,
    number: 'Parcel_Number', line: { columns: ['Site_No', 'Site_Street'], of: (row) => (/^\s*\d+[A-Z]?\s*$/i.test(row.Site_No || '') ? `${String(row.Site_No).trim()} ${row.Site_Street ?? ''}` : '') }, acres: 'Assess_Acres', drawnAcres: 'GIS_AC',
  }),
  mapped({
    fips: '29213', state: 'MO', name: 'Taney County', publisher: 'Taney County GIS Office and the Missouri Spatial Data Information Service', dataset: 'tax parcels and site address points',
    layer: `${TANEY}Tax_Parcels/FeatureServer/0`, zones: () => censusZones('656', '657'), areas: '102697', least: 30300,
    number: 'PropertyNumber', line: 'SitusAddress', assessed: 'AssessedTotal',
    list: { layer: `${TANEY}Site_Address_Point/FeatureServer/0`, columns: ['Add_Number', 'LgFullStNm', 'Unit', 'Post_Code', 'Post_Comm'], line: (row) => `${row.Add_Number ?? ''} ${row.LgFullStNm ?? ''}`, unit: (row) => String(row.Unit ?? '').replace(/^\s*(?:UNIT|APT|LOT|STE)\.?\s*/i, ''), city: (row) => row.Post_Comm, zip: (row) => row.Post_Code },
    // Assessed as homes, as farms or as business: one with nothing but business isn't a home's.
    kind: { columns: ['AssmtRes', 'AssmtAG', 'AssmtComm'], of: (row) => (Number(row.AssmtComm) > 0 && !(Number(row.AssmtRes) > 0) && !(Number(row.AssmtAG) > 0) ? ['other', null] : ['property', null]) },
  }),
]);
