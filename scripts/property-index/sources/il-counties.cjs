'use strict';
// Illinois counties with an open parcel layer and little else in it (all read December 22, 2026):
//   McHenry (Crystal Lake, McHenry, Woodstock): the county GIS office's tax parcels, no terms stated on the layer; the county's own sites turn scripts away.
//     A second layer has assessed values without saying which year's, so they're left out
//   Madison (Granite City, Alton, Edwardsville): the county GIS department's parcels, CC BY 4.0, credited on the data sources page
//   McLean (Bloomington, Normal): the county's open data parcels and addresses, "for display and reference purposes only". The addresses don't say which parcel
//     they're on, so each is matched to the parcel it stands on
//   Kankakee, Adams (Quincy), Coles (Charleston, Mattoon), Marion (Centralia, Salem), Woodford (Eureka), Effingham, Morgan (Jacksonville), Iroquois (Watseka), Shelby (Shelbyville), Jersey (Jerseyville),
//     Douglas (Tuscola), Fulton (Canton), Wayne (Fairfield), Bond (Greenville), Lawrence (Lawrenceville), Ford (Paxton), Randolph (Sparta, Chester) and Putnam (Granville): each county's parcels on ArcGIS
//     Online, no limit on use stated on them or on the county's own pages
//   Warren (Monmouth): the county's parcels with its tax roll's classes and values. The county charges for reports made to order
//   Edgar (Paris) and Mercer (Aledo): the counties' parcels, Mercer's of September 2023. Edgar also sells its data, with no words on its use
//   LaSalle (Ottawa, Streator, Peru): the parcels on the county's own map server, for reference
//   Tazewell (Pekin, Morton, East Peoria): the county's own map server, no terms stated, with class and assessed values (read December 23, 2026)
//   Wabash (Mount Carmel), Cumberland (Toledo, Neoga), Jasper (Newton), Hamilton (McLeansboro), Schuyler (Rushville), Edwards (Albion) and Brown (Mount Sterling): each county's own parcels, as its public map draws
//     them, only disclaimers (read December 23, 2026), with class, assessed values (not Edwards) and, in Jasper and Schuyler, some last sales
//   Christian (Taylorville, Pana): the county's own parcels, licensed "Public", with class and assessed values (read December 23, 2026)
//   Henry (Kewanee, Geneseo), Jefferson (Mount Vernon), Clinton (Carlyle, Breese), Fayette (Vandalia), White (Carmi), Washington (Nashville), Clay (Flora) and De Witt (Clinton): the parcels each county's official public map
//     draws, "as is" (read December 23, 2026), with class and assessed values. Washington's sales have no dates. Some carry columns for exemptions and senior freezes, which are never asked for, nor Henry's
//     Address, which is where owners get mail
//   McDonough (Macomb) and Hancock (Carthage): the counties' parcels as Western Illinois University's GIS Center keeps them for the counties' public maps, "for reference purposes only" (read December 23, 2026)
// Address, class (not Madison, McLean or Morgan) and lot; assessed values, a third of market value by law, in most; the last sale in seven; year built and size in Coles, Marion and part of Effingham.
// No bedrooms or baths. Owner, mailing, exemption and owner-occupancy columns are never asked for.
// Read December 23, 2026:
//   Lee (Dixon): the county GIS's own map server, whose data "is available to everyone at no cost", with class, assessed value, last sale and lot. Columns ending in flg say who has an exemption and are never asked for
//   Marshall (Lacon): the parcels of the county's official map, with class and lot; its website's terms speak of the website, which the founder said that day may be read so
//   Monroe (Waterloo, Columbia): the county's own parcels of February 2026, no terms stated on them, with class and lot (read December 23, 2026). It also sells data, with a disclaimer to sign
//   Greene (Carrollton, White Hall, Roodhouse): the county's parcels as Western Illinois University's GIS Center posts them for the counties' 911 board, no terms stated, with class and lot (read December 23, 2026)
//   Vermilion (Danville): the "Tax Parcels (Public)" the City of Danville posts, over half the county, no terms stated, with class and lot (read December 23, 2026)

//   Sangamon (Springfield, Chatham, Rochester): the county GIS's own map server: its parcels, and the address points it keeps for permits, with class and lot (read December 23, 2026). Its entry for the parcels is a disclaimer ("no
//     liability whatsoever associated with the use or misuse of this data") that ends "All Rights Reserved"; the founder said that day to use it. Its download page wants a sign-in and isn't used. The class comes from a table of tax year
//     2022, older than the parcels and addresses. The same table has owners, billing, mortgage, exemption and tax sale columns, and none is ever asked for

const path = require('node:path');
const { word } = require('../lib/values.cjs');
const { severalLayers, homeRecord } = require('../lib/one-layer.cjs');
const { parcelRecords } = require('../lib/parcel-addresses.cjs');
const { mapped, wholeAddress } = require('../lib/mapped-layer.cjs');
const { censusZones } = require('../lib/zip-zones.cjs');
const { filledCopy } = require('../lib/services.cjs');
const { addressPoints, addressesByPlace } = require('../lib/address-lists.cjs');
const { illinois, illinoisWords } = require('../lib/state-classes.cjs');

/** "$5,310" as a number too. */
const amount = (value) => Number(String(value ?? '').replace(/[$,\s]/g, '')) || 0;
const added = (...columns) => ({ columns, of: (row) => columns.reduce((sum, name) => sum + amount(row[name]), 0) || null });
/** A county whose layer has the state's class, and assessed values (a third of market value by law) in four parts: homes and farms, land and building. */
const county = (fips, name, layer, { code, land = [], building = [], ...rest }) => mapped({
  fips, state: 'IL', name: `${name} County`, publisher: `${name} County`, dataset: 'parcels', layer: `https://${layer}`,
  ...(typeof code === 'string' ? { code, kind: { columns: [code], of: (row) => illinois(String(row[code] ?? '').trim().padStart(4, '0')) }, words: { columns: [code], of: (row) => illinoisWords(row[code]) } } : {}),
  ...(code?.of ? { code, kind: { columns: code.columns, of: (row) => illinois(code.of(row) || '') }, words: { columns: code.columns, of: (row) => illinoisWords(code.of(row)) } } : {}),
  ...(land.length ? { assessed: added(...land, ...building), land: added(...land), building: added(...building) } : {}), ...rest,
});
/** "Mar 12 2024 12:00AM" */
const writtenDay = (text) => {
  const [, month, day, year] = /^([A-Z][a-z]{2}) +(\d{1,2}) +(\d{4})\b/.exec(text || '') || [];
  const at = 'JanFebMarAprMayJunJulAugSepOctNovDec'.indexOf(month || '-') / 3;
  return at >= 0 ? `${year}-${String(at + 1).padStart(2, '0')}-${day.padStart(2, '0')}` : null;
};
/** "1 1/2 Story Frame", "Two Story": how many. */
const storiesIn = (words) => {
  const said = /^(1 1\/2|2 1\/2|1|2|3|One|Two|Three) Story/i.exec(words || '')?.[1]?.toLowerCase();
  return said ? { '1 1/2': 1.5, '2 1/2': 2.5, one: 1, two: 2, three: 3 }[said] || Number(said) : null;
};
/** "BLOOMINGTON, IL 61701": the town and ZIP of a site's address. */
const townIn = (column) => ({ city: { columns: [column], of: (row) => /^\s*(.*?),?\s+IL\b/i.exec(row[column] || '')?.[1] || '' }, zip: { columns: [column], of: (row) => /\b(6[012]\d{3})\b/.exec(row[column] || '')?.[1] || '' } });

const HOSTED = 'services.arcgis.com/4YineAQdtmx0tv46/arcgis/rest/services';
const MCLEAN = 'https://www.mcgisweb.org/mcgc/rest/services/OpenData/';

let addresses = null;
/** Lee's columns, each under its table's name. */
const LEE = (name) => `dbo_gis_data_${name}`;

const SANGAMON = 'https://sangis.co.sangamon.il.us/server/rest/services/';
const [SANG_LOT, SANG_2022] = [(name) => `SOA.SANGIS.Parcel_Poly.${name}`, (name) => `SOA.SANGIS.Reg_ptinfo.${name}`];
const sangClass = (row) => String(row[SANG_2022('ClassCode')] ?? '').trim();
/** Sangamon's class of 2022: the 40s homes, 11 a farm's homestead, 60 and the 80s business. A lot that was vacant then has an address now, or it isn't here, and 95 isn't explained: what stands there isn't said. */
const sangamon = (row) => {
  const said = sangClass(row);
  if (/^4\d$/.test(said)) return ['property', null, 'Residential'];
  if (said === '11') return ['property', null, 'Farm'];
  return /^(?:6|8)\d$/.test(said) ? ['other', null, said[0] === '6' ? 'Commercial' : 'Industrial'] : ['property', null, null];
};
const joined = (...parts) => parts.map((part) => String(part ?? '').trim()).filter(Boolean).join(' ');
const FRACTION = /^\d\/\d$/;

module.exports = severalLayers('il-counties', [
  {
    fips: '17111', state: 'IL', name: 'McHenry County', publisher: 'McHenry County', dataset: 'tax parcels',
    layer: 'https://services1.arcgis.com/6iYC5AXXYapRVNzl/arcgis/rest/services/McHenry_County_TaxParcels/FeatureServer/0',
    columns: ['ParcelNumber', 'SiteAddress', 'SiteCity', 'SiteZip', 'PropertyClass', 'ParcelArea'],
    least: 120000,
    key: (row) => row.ParcelNumber,
    record: (row, { today }) => {
      const code = String(row.PropertyClass || '').trim();
      return homeRecord({
        fips: '17111', county: 'McHenry County', number: row.ParcelNumber, line: row.SiteAddress, city: row.SiteCity, zip: row.SiteZip, kind: () => illinois(code), words: illinoisWords(code), code,
        drawnSqft: row.ParcelArea,
      }, today);
    },
    facts: { lot_sqft: 'ParcelArea', county_use_code: 'PropertyClass' },
  },
  {
    fips: '17119', state: 'IL', name: 'Madison County', publisher: 'Madison County, Illinois GIS Department', dataset: 'parcels (CC BY 4.0)',
    layer: 'https://services.arcgis.com/Z0kKj2K728ngqqrp/arcgis/rest/services/County_Parcels/FeatureServer/12',
    columns: ['PIN', 'NUM', 'NUM_SUFF', 'ST_PRE', 'ST_NAME', 'ST_TYPE', 'ST_POST', 'CITY', 'ZIP', 'SQFT'],
    least: 105000,
    key: (row) => row.PIN,
    record: (row, { today }) => homeRecord({
      fips: '17119', county: 'Madison County', number: row.PIN, line: [`${word(row.NUM) || ''}${/^[A-Z]$/.test(row.NUM_SUFF || '') ? row.NUM_SUFF : ''}`, row.ST_PRE, row.ST_NAME, row.ST_TYPE, row.ST_POST].map(word).filter(Boolean).join(' '),
      city: row.CITY, zip: row.ZIP, kind: () => ['property', null], drawnSqft: row.SQFT,
    }, today),
    facts: { lot_sqft: 'SQFT' },
  },
  {
    fips: '17113', state: 'IL', name: 'McLean County', publisher: 'McLean County', dataset: 'parcels and addresses',
    layer: `${MCLEAN}Parcels/FeatureServer/2`,
    columns: ['PIN', 'COMPUTED_AC'],
    least: 48000,
    before: async (work) => {
      const dir = path.join(work, 'il-counties', '17113');
      const points = await addressPoints(path.join(dir, 'points.jsonl.gz'), `${MCLEAN}McLeanCo/MapServer/0`, {
        columns: ['ADDRESS', 'Unit', 'Post_Comm', 'Post_Code'], options: { oid: 'OBJECTID_1' }, line: (row) => row.ADDRESS, unit: (row) => row.Unit, city: (row) => row.Post_Comm,
        // "WTG" is a wind turbine.
        zip: (row) => (/^WTG/.test(row.Unit || '') ? null : row.Post_Code),
      });
      addresses = await addressesByPlace(path.join(dir, 'shapes.jsonl.gz'), `${MCLEAN}Parcels/FeatureServer/2`, { field: 'PIN', points });
    },
    key: (row) => row.PIN,
    record: (row, { today, pieces }) => parcelRecords({
      fips: '17113', county: 'McLean County', number: row.PIN, kind: () => ['property', null], drawnAcres: pieces === 1 ? row.COMPUTED_AC : null,
    }, addresses.get(String(row.PIN).trim()) || [], today),
    facts: { lot_acres: 'COMPUTED_AC' },
  },
  county('17091', 'Kankakee', 'services2.arcgis.com/wtCeg7DiC1GyX2L9/arcgis/rest/services/Parcels_and_Subdivisions_AGOL/FeatureServer/0', {
    code: 'use_code', land: ['nonfarm_land', 'farm_land'], building: ['nonfarm_building', 'farm_building'], least: 32000, number: 'pin', line: 'site_address', city: 'site_city', zip: 'site_zip', acres: 'gross_acres', areas: '3435', zones: () => censusZones('609'),
  }),
  county('17001', 'Adams', 'services3.arcgis.com/BXTAaNPMn1VANOeH/arcgis/rest/services/ParcelsOnlineMap/FeatureServer/0', { code: 'UseCode', least: 23000, number: 'PIN', line: 'SiteAddress', acres: 'Acres', areas: '3436', assessed: 'TotalValue', zones: () => censusZones('623') }),
  county('17029', 'Coles', 'services2.arcgis.com/MgTN1xrZnaahv1AF/arcgis/rest/services/City_of_Mattoon_2026_Zoning_Map_WFL1/FeatureServer/46', {
    read: { oid: 'FID' }, code: 'class', land: ['non_farm_l', 'farm_land'], building: ['non_farm_b', 'farm_build'], least: 17000, number: 'PIN', line: 'site_addre', ...townIn('site_csz'), acres: 'gross_acre', year: 'RESYEARBLT', sqft: 'RESTLA',
    stories: { columns: ['RESSTYLE'], of: (row) => storiesIn(row.RESSTYLE) }, sale: { price: 'SALEAMT', date: 'SALEDATE' }, areas: '3435', zones: () => censusZones('619', '624'),
    kind: { columns: ['class', 'RESSTYLE'], of: (row) => (/^Mfd Home/.test(row.RESSTYLE || '') ? ['property', 'mobile_home'] : illinois(String(row.class ?? '').trim().padStart(4, '0'))) },
  }),
  county('17121', 'Marion', 'services8.arcgis.com/bcQYzj0jmLWRU0zq/arcgis/rest/services/REACH_Parcels/FeatureServer/0', {
    code: 'class', land: ['non_farm_land', 'farm_land'], building: ['non_farm_building', 'farm_building'], least: 14000, number: 'PIN', line: 'site_address', ...townIn('site_csz'), acres: 'gross_acres', drawnAcres: 'CalcAcres', valueYear: 'current_assessment_year',
    year: 'yr_built', sqft: 'sq_ft', stories: { columns: ['structure_type'], of: (row) => storiesIn(row.structure_type) }, zones: () => censusZones('628', '622'),
    kind: { columns: ['class', 'structure_type'], of: (row) => (/^(?:Single|Double)wide/.test(row.structure_type || '') ? ['property', 'mobile_home'] : illinois(String(row.class ?? '').trim().padStart(4, '0'))) },
  }),
  county('17203', 'Woodford', 'services1.arcgis.com/iOG1OLysrxLAswZi/arcgis/rest/services/Parcels_with_Devnet_Public_View/FeatureServer/36', {
    code: 'Property_Class', land: ['Non_Farm_Land', 'Farm_Homesite', 'Farm_Land'], building: ['Non_Farm_Building', 'Farm_Dwelling', 'Farm_Building'], least: 14000, number: 'PIN', line: 'Site_Address_1', city: { columns: ['Site_Address_2'], of: (row) => String(row.Site_Address_2 ?? '').replace(/,?\s+IL\b.*$/i, '') },
    zip: { columns: ['Site_Address_2'], of: (row) => /\b(6[012]\d{3})\b/.exec(row.Site_Address_2 || '')?.[1] || '' }, acres: 'Gross_Acreage', sale: { price: 'Net_Sale_Price', date: 'Sale_Date' }, areas: '3436', zones: () => censusZones('615', '616', '617'),
    kind: { columns: ['Property_Class', 'Land_Use_Code'], of: (row) => ({ MH: ['property', 'mobile_home'], DUPLEX: ['building', 'multi_unit'], APTBLDG: ['building', 'apartment'] }[String(row.Land_Use_Code ?? '').trim()] || illinois(String(row.Property_Class ?? '').trim().padStart(4, '0'))) },
  }),
  county('17049', 'Effingham', 'services5.arcgis.com/4aeqJB5xSs86LgEv/arcgis/rest/services/parcels/FeatureServer/0', {
    publisher: 'Effingham County and the City of Effingham', read: { oid: 'FID', pageSize: 1000 }, code: { columns: ['PropertyCl'], of: (row) => /^\s*(\d+)/.exec(row.PropertyCl || '')?.[1]?.padStart(4, '0') },
    land: ['NonFarmLan', 'FarmLand'], building: ['NonFarmBui', 'FarmBuildi'], least: 14000, number: 'PARCELID', ...townIn('SiteCSZ'), acres: 'GrossAcres', year: 'YearBuilt', sqft: 'SquareFoot',
    // The street's column ends with the town, state and ZIP, and the house number is sometimes only in a column of its own.
    line: { columns: ['SiteHouse', 'SiteAddres', 'SiteCSZ'], of: (row) => {
      const [house, whole, town] = [row.SiteHouse, row.SiteAddres, row.SiteCSZ].map((text) => String(text ?? '').replace(/\s+/g, ' ').trim());
      const street = town && whole.toUpperCase().endsWith(town.toUpperCase()) ? whole.slice(0, -town.length).trim() : whole;
      return /^\d+ /.test(street) || !/^\d+$/.test(house) ? street : `${house} ${street}`;
    } },
    sale: { price: { columns: ['GrossSelli'], of: (row) => amount(row.GrossSelli) }, date: { columns: ['DateOfSale'], of: (row) => writtenDay(row.DateOfSale) }, deed: 'SaleType', good: { columns: ['ValidSale'], of: (row) => /^Y/i.test(row.ValidSale || '') } }, zones: () => censusZones('624', '628'),
  }),
  county('17137', 'Morgan', 'services3.arcgis.com/95PFahBF8eyGEfuc/arcgis/rest/services/TaxParcels/FeatureServer/0', {
    read: { oid: 'OBJECTID_1', pageSize: 1000 }, land: ['non_farm_l', 'farm_land'], building: ['non_farm_b', 'farm_build'], least: 12000, number: 'pin', line: 'site_addre', ...townIn('site_csz'), acres: 'gross_acre', sale: { price: 'gross_sale', date: 'date_last_' }, zones: () => censusZones('626', '620', '627'),
  }),
  county('17075', 'Iroquois', 'services6.arcgis.com/6FZQl5a5SiSFMv8P/arcgis/rest/services/Parcels/FeatureServer/0', {
    code: 'ClassCode', land: ['NonFarmLandAssessment', 'FarmLandAssessment'], building: ['NonFarmBuildingAssessment', 'FarmBuildingAssessment'], least: 11000, number: 'ParcelNumber', acres: 'Acres', sale: { price: 'LastSalePrice', date: 'LastSaleDate' }, areas: '3435', zones: () => censusZones('609'),
    ...wholeAddress('SiteAddress', 'IL', ['Watseka', 'Milford', 'Loda', 'Gilman', 'Clifton', 'Onarga', 'Cissna Park', 'Sheldon', 'Beaverville', 'Ashkum', 'Buckley', 'Crescent City', 'Martinton', 'Chebanse', 'Danforth', 'Donovan', 'Wellington', 'Thawville', 'Woodland', 'Iroquois', 'St\\.? Anne',
      'Hoopeston', 'Papineau', 'Claytonville', 'Herscher', 'Stockland', 'Goodwine', 'Rankin', 'Paxton']),
  }),
  county('17173', 'Shelby', 'services6.arcgis.com/nVxsrc8f8eCUeWXM/arcgis/rest/services/REACH_Parcels/FeatureServer/0', { code: 'UseCode', least: 8000, number: 'PIN_with_Dash', acres: 'Acreage', areas: '3435', ...wholeAddress('SiteAddress', 'IL'), zones: () => censusZones('624', '625', '619', '620') }),
  county('17083', 'Jersey', 'services5.arcgis.com/4E4kKjeF2wUJQ8Fi/arcgis/rest/services/Parcel_JerseyIL/FeatureServer/0', {
    code: 'class', land: ['non_farm_land', 'farm_land'], building: ['non_farm_building', 'farm_building'], least: 9000, number: 'parcel_number', line: 'site_address', ...townIn('site_csz'), acres: 'gross_acres', drawnAcres: 'Acreage', areas: '3436', zones: () => censusZones('620'),
  }),
  county('17041', 'Douglas', 'services3.arcgis.com/HXjsHxkFFcZquC8P/arcgis/rest/services/Parcels/FeatureServer/0', {
    read: { oid: 'FID', pageSize: 1000 }, code: 'class', land: ['non_farm_l', 'farm_land'], building: ['non_farm_b', 'farm_build'], least: 7000, number: 'parcel_num', ...townIn('site_csz'), acres: 'gross_acre', areas: '3435',
    // "1036E CO RD 1650N"
    line: { columns: ['site_addre'], of: (row) => String(row.site_addre ?? '').replace(/^(\d+)([NSEW]) (?=CO )/i, '$1 $2 ') }, zones: () => censusZones('619'),
  }),
  // Its assessments and sales are from 2021 and before, so they're left out.
  county('17057', 'Fulton', 'services7.arcgis.com/O9Z7JkIFFJ6nOIIq/arcgis/rest/services/Parcels/FeatureServer/0', { read: { oid: 'OBJECTID_12' }, code: 'class', least: 11000, slow: true, number: 'PIN', line: 'site_addre', ...townIn('site_csz'), acres: 'gross_acre', drawnAcres: 'GIS_Acreag', zones: () => censusZones('614', '615', '616') }),
  county('17191', 'Wayne', 'services3.arcgis.com/uPUVi2srVxNIkSU7/arcgis/rest/services/Parcel_WayneIL/FeatureServer/0', {
    code: { columns: ['StateCodeClass'], of: (row) => (row.StateCodeClass ? String(row.StateCodeClass).padStart(4, '0') : null) }, land: ['NonFarmLandAssessedValue', 'FarmLandAssessedValue'], building: ['NonFarmImprovAssessedValue', 'FarmImprovAssessedValue'],
    least: 6000, number: 'TWELVE_DIGIT_PIN', line: 'SitusAddress1', city: 'SitusCity', zip: 'SitusPostalCode', acres: 'TotalAcres', areas: '3435', zones: () => censusZones('628', '624', '629'),
  }),
  // Bond's and Ford's farmland (0021) carries the address of the farm's house, miles away, so a field with nothing on it isn't read.
  county('17005', 'Bond', 'services.arcgis.com/VbP0KHITyLTMBTy3/arcgis/rest/services/Parcels/FeatureServer/0', {
    read: { oid: 'OBJECTID_1', where: "class <> '0021'" }, code: 'class', land: ['non_farm_land', 'farm_land'], building: ['non_farm_building', 'farm_building'], least: 6000, number: 'parcel_number', line: 'site_address', city: 'SiteCity', zip: 'SiteZip', acres: 'gross_acres', areas: '3436',
    zones: () => censusZones('622', '620', '628'),
  }),
  county('17101', 'Lawrence', 'services2.arcgis.com/AtoBX9sHdZu4i3gx/arcgis/rest/services/Parcels/FeatureServer/0', {
    code: { columns: ['PropertyUseCode'], of: (row) => (row.PropertyUseCode ? String(row.PropertyUseCode).padStart(4, '0') : null) }, land: ['LandValue', 'FarmlandValue'], building: ['BuildingValue', 'FarmBuildingValue'], least: 5000, number: 'IndexNumber',
    ...wholeAddress('SiteAddress', 'IL', ['Lawrenceville', 'Bridgeport', 'Sumner', 'S(?:ain|)t\\.? Francisville', 'Russellville', 'Birds', 'Claremont', 'Flat Rock', 'Mount Carmel', 'Mt\\.? Carmel', 'Allendale', 'Olney', 'Chauncey', 'Pinkstaff', 'Vincennes']),
    acres: 'TotalAcres', drawnAcres: 'CalcAcres', sale: { price: 'LastSalePrice', date: 'LastSaleDate', deed: 'DocumentType' }, zones: () => censusZones('624', '628'),
  }),
  county('17053', 'Ford', 'services6.arcgis.com/rdrF6CgpwvNG5KF2/arcgis/rest/services/Parcels/FeatureServer/2', {
    read: { where: "PropertyUseCode <> '0021'" }, code: 'PropertyUseCode', land: ['LandValue', 'FarmLandValue'], building: ['ImprovementValue', 'FarmImprovementValue'], least: 5500, number: 'ParcelNumber', line: 'SiteAddress', ...townIn('SiteCityStateZip'), acres: 'StatedGrossAcres', drawnAcres: 'CalcAcres',
    sale: { price: 'LastSaleGrossPrice', date: 'LastSaleDate' }, zones: () => censusZones('609', '618', '617', '619'),
  }),
  county('17099', 'LaSalle', 'gis.lasallecounty.org/arcgis/rest/services/Lasalle_IL_PAT_TaxMap/MapServer/142', {
    code: { columns: ['PROPCLASS'], of: (row) => /^\d{4}/.exec(row.PROPCLASS || '')?.[0] || null }, land: ['CurrentYearNonFLandVal', 'CurrentYearFLandVal'], building: ['CurrentYearNonFBldgVal', 'CurrentYearFBldgVal'], valueYear: 'ASSESSYEAR', least: 45000, number: 'PIN',
    line: 'PhysicalADDRESS1', city: 'PhysicalCITY', zip: 'PhysicalZIP', acres: 'LOTACRES', areas: '3435', zones: () => censusZones('613', '605', '604'),
    sale: { price: { columns: ['SALEPRICE', 'SALETYPE'], of: (row) => (/^BAD/i.test(row.SALETYPE || '') ? null : row.SALEPRICE) }, date: 'SALEDATE', words: 'DEEDTYPE', good: { columns: ['SALETYPE'], of: (row) => /^GOOD/i.test(row.SALETYPE || '') } },
  }),
  county('17157', 'Randolph', 'services5.arcgis.com/pweYHqdOby1TE9DD/arcgis/rest/services/PublishedFabric/FeatureServer/0', {
    read: { oid: 'FID' }, code: 'class', land: ['non_farm_l', 'farm_land'], building: ['non_farm_b', 'farm_build'], least: 8000, number: 'parcel_num', line: 'site_addre', ...townIn('site_csz'), acres: 'gross_acre', zones: () => censusZones('622', '629'),
  }),
  county('17155', 'Putnam', 'services6.arcgis.com/Z2F3lckKXNBvWQZU/arcgis/rest/services/Parcel/FeatureServer/1', {
    code: 'class', least: 2000, number: 'ParcelNumber', line: 'SiteAddress', ...townIn('SiteCityStateZip'), acres: 'TotalAcres', areas: '3436', sale: { price: 'LastSalePrice', date: 'LastSaleDate' }, zones: () => censusZones('613', '615'),
  }),
  county('17045', 'Edgar', 'services5.arcgis.com/6VdFeKk2GI4rFk2D/arcgis/rest/services/Reach_Parcels/FeatureServer/0', {
    code: { columns: ['StateCodeClass'], of: (row) => (row.StateCodeClass ? String(row.StateCodeClass).trim().padStart(4, '0') : null) }, land: ['NonFarmLandAssessedValue', 'FarmLandAssessedValue'], building: ['NonFarmImprovAssessedValue', 'FarmImprovAssessedValue'], valueYear: 'TaxYear', least: 5000,
    number: 'TWELVE_DIGIT_PIN', line: 'SitusAddress1', city: 'SitusCity', zip: { columns: ['SitusAddress2'], of: (row) => /\b(6[012]\d{3})\b/.exec(row.SitusAddress2 || '')?.[1] || '' }, acres: 'TotalAcres', areas: '3435', zones: () => censusZones('619', '618', '624'),
  }),
  county('17131', 'Mercer', 'services1.arcgis.com/p5CKEkDVdYePfy0g/arcgis/rest/services/Parcel/FeatureServer/39', {
    code: 'class', least: 6000, slow: true, number: 'parcel_number', line: 'site_address', ...townIn('site_csz'), acres: 'gross_acres', drawnAcres: 'Acreage', zones: () => censusZones('612', '614'),
  }),
  county('17187', 'Warren', 'services9.arcgis.com/RIfeUk3WiZQO2Wv1/arcgis/rest/services/Parcels_TaxRoll/FeatureServer/30', {
    code: { columns: ['Property_Class'], of: (row) => (Number(row.Property_Class) > 0 ? String(row.Property_Class).trim().padStart(4, '0') : null) }, land: ['Non_Farm_Land', 'Farm_Land', 'Farm_Homesite'], building: ['Non_Farm_Building', 'Farm_Building', 'Farm_Dwelling'], least: 5000,
    number: 'Parcel_Number', line: 'Site_Address_1', acres: 'Gross_Acreage', areas: '3436', zones: () => censusZones('614', '612'),
  }),
  county('17179', 'Tazewell', 'gis.tazewell-il.gov/arcgis/rest/services/AGS_tazewell_co_il_taxmap_view_noowner2/MapServer/1', {
    code: 'class', land: ['non_farm_land', 'farm_land'], building: ['non_farm_building', 'farm_building'], least: 48000, number: 'parcel_number', line: 'site_address', ...townIn('site_csz'), acres: 'gross_acres', areas: '3436',
    read: { outlines: true }, zones: () => censusZones('615', '616', '617'),
  }),
  // As in Bond and Ford, their farmland (0021) carries the address of the farm's house.
  county('17109', 'McDonough', 'gis.wiu.edu/arcgis/rest/services/mcdonough_highway/MapServer/21', {
    read: { where: "class <> '0021'", outlines: true }, code: 'class', land: ['non_farm_land', 'farm_land'], building: ['non_farm_building', 'farm_building'], least: 10200, number: 'parcel_number', line: 'site_address', ...townIn('site_csz'), acres: 'gross_acres', areas: '3436',
    zones: () => censusZones('614', '623'),
  }),
  county('17067', 'Hancock', 'services6.arcgis.com/BN5dINZZvv0oeIev/arcgis/rest/services/Hancock_Parcel/FeatureServer/54', {
    read: { where: "class <> '0021'" }, code: 'class', land: ['non_farm_land', 'farm_land'], building: ['non_farm_building', 'farm_building'], least: 7900, number: 'parcel_number', line: 'site_address', ...townIn('site_csz'), acres: 'gross_acres', areas: '3436', zones: () => censusZones('623', '614'),
  }),
  county('17021', 'Christian', 'services.arcgis.com/Xn3XOQd1zDlYr9z7/arcgis/rest/services/Parcels/FeatureServer/0', {
    read: { where: 'PropertyUseCode <> 21' }, code: { columns: ['PropertyUseCode'], of: (row) => (row.PropertyUseCode ? String(row.PropertyUseCode).padStart(4, '0') : null) }, land: ['LandValue', 'FarmlandValue'], building: ['BuildingValue', 'FarmBuildingValue'],
    least: 13000, number: 'ParcelNumber', ...wholeAddress('SiteAddress', 'IL'), acres: 'RecordedAcres', drawnAcres: 'CalcAcres', zones: () => censusZones('625', '620', '626'),
  }),
  county('17185', 'Wabash', 'services7.arcgis.com/d0oAi0xAdGJbaKk8/arcgis/rest/services/Parcels/FeatureServer/0', {
    read: { oid: 'OBJECTID_1', where: 'class <> 21' }, code: 'class', land: ['non_farm_land', 'farm_land'], building: ['non_farm_building', 'farm_building'], least: 4800, number: 'parcel_number', line: 'site_address', ...townIn('site_csz'), acres: 'gross_acres', areas: '3436', zones: () => censusZones('628', '624'),
  }),
  county('17035', 'Cumberland', 'services3.arcgis.com/wLNQBWR5Fy6KPoGg/arcgis/rest/services/Parcel_CumberlandIL/FeatureServer/0', {
    read: { where: "class <> '0021'" }, code: 'class', land: ['non_farm_land', 'farm_land'], building: ['non_farm_building', 'farm_building'], least: 4400, number: 'parcel_number', line: 'site_address', ...townIn('site_csz'), acres: 'gross_acres', drawnAcres: 'Acreage', zones: () => censusZones('624', '619'),
  }),
  county('17079', 'Jasper', 'services3.arcgis.com/11E0zsJ2JyIebDzH/arcgis/rest/services/REACH_Parcels/FeatureServer/0', {
    read: { where: "class NOT IN ('0021', '7200')" }, code: 'class', land: ['non_farm_land', 'farm_land'], building: ['non_farm_building', 'farm_building'], least: 4200, number: 'CountyPin', line: 'site_address', ...townIn('site_csz'), acres: 'gross_acres', areas: '3436', sale: { price: 'gross_sale_price', date: 'date_last_sale' }, zones: () => censusZones('624'),
  }),
  county('17065', 'Hamilton', 'services3.arcgis.com/49YxBsMNEjT1wN6z/arcgis/rest/services/Parcels_Hamilton2/FeatureServer/0', {
    read: { where: 'StateCodeClass <> 21' }, code: 'StateCodeClass', land: ['NonFarmLandAssessedValue', 'FarmLandAssessedValue'], building: ['NonFarmImprovAssessedValue', 'FarmImprovAssessedValue'], valueYear: 'TaxYear', least: 3800, number: 'ParcelNumber', line: 'SitusAddress1', city: 'SitusCity',
    zip: { columns: ['SitusComnbinedPostalCode'], of: (row) => /^\s*(6[012]\d{3})/.exec(row.SitusComnbinedPostalCode || '')?.[1] || '' }, acres: 'TotalAcres', areas: '3435', zones: () => censusZones('628', '629'),
  }),
  county('17169', 'Schuyler', 'services9.arcgis.com/6WBCrIMyoycGocqb/arcgis/rest/services/Parcel_Schuyler3/FeatureServer/0', {
    read: { where: 'class <> 21' }, code: 'class', land: ['non_farm_land', 'farm_land'], building: ['non_farm_building', 'farm_building'], least: 3300, number: 'parcel_number', line: 'site_address', ...townIn('site_csz'), acres: 'gross_acres', areas: '3436', sale: { price: 'gross_sale_price', date: 'date_last_sale' }, zones: () => censusZones('626', '614', '623'),
  }),
  county('17047', 'Edwards', 'services5.arcgis.com/anr3PwUmzQdlCbyr/arcgis/rest/services/REACHParcels/FeatureServer/0', {
    read: { where: "Class <> '0021'" }, code: 'Class', least: 2700, number: 'PIN', line: 'SiteAddress', ...townIn('SiteCitySTZip'), acres: 'GrossAcres', drawnAcres: 'CalcAcres', zones: () => censusZones('628', '624'),
  }),
  county('17009', 'Brown', 'services1.arcgis.com/aHxsJXn8GAlRIIIg/arcgis/rest/services/Parcels/FeatureServer/2', {
    read: { where: "class <> '0021'" }, code: 'class', land: ['non_farm_land', 'farm_land'], building: ['non_farm_building', 'farm_building'], least: 2300, number: 'parcel_number', line: 'site_address', ...townIn('site_csz'), acres: 'gross_acres', areas: '3436', zones: () => censusZones('623', '626'),
  }),
  // Eight counties whose official public map a company, Sidwell, hosts "on behalf of" each: the layer that map draws. Farmland with nothing on it carries its farm's address, so it isn't read.
  county('17073', 'Henry', `${HOSTED}/Parcel_Henry/FeatureServer/0`, {
    read: { where: 'use_code <> 21' }, code: 'use_code', land: ['non_ag_land', 'ag_land'], building: ['non_ag_impr', 'ag_impr'], valueYear: 'parcel_year', least: 20100, number: 'parcel_number', line: 'location_addr', acres: 'gross_acres', areas: '3436', zones: () => censusZones('614', '612', '613'),
  }),
  county('17081', 'Jefferson', '', {
    layer: () => filledCopy(`https://${HOSTED}`, ['Parcel_JeffersonIL2', 'Parcel_JeffersonIL']), read: { where: 'class <> 21' }, code: 'class', land: ['non_farm_land', 'farm_land'], building: ['non_farm_building', 'farm_building'], least: 14800, number: 'parcel_number', line: 'site_address', ...townIn('site_csz'), acres: 'gross_acres', areas: '3435', zones: () => censusZones('628', '629'),
  }),
  county('17027', 'Clinton', 'services3.arcgis.com/gnvxvf9aoRBjW15Q/arcgis/rest/services/Parcel_Poly_ClintonIL/FeatureServer/0', {
    read: { where: 'StateCodeClass <> 21' }, code: 'StateCodeClass', land: ['NonFarmLandAssessedValue', 'FarmLandAssessedValue'], building: ['NonFarmImprovAssessedValue', 'FarmImprovAssessedValue'], least: 13000, number: 'GIS_Parcel_Number', ...wholeAddress('TSC_Site_Address', 'IL'),
    acres: 'TotalAcres', areas: '3436', zones: () => censusZones('622', '628'),
  }),
  county('17051', 'Fayette', '', {
    layer: () => filledCopy('https://services6.arcgis.com/Z4Q9ZsVmYEJy5ct5/arcgis/rest/services', ['Parcels_Fayette2', 'Parcels_Fayette']), read: { where: 'StateCodeClass <> 21' }, code: 'StateCodeClass', land: ['NonFarmLandAssessedValue', 'FarmLandAssessedValue'], building: ['NonFarmImprovAssessedValue', 'FarmImprovAssessedValue'], valueYear: 'TaxYear', least: 7600, number: 'ParcelNumber', line: 'SitusAddress1', city: 'SitusCity',
    zip: 'SitusPostalCode', acres: 'TotalAcres', areas: '3436', zones: () => censusZones('624', '620', '628', '622'),
  }),
  county('17193', 'White', '', {
    layer: () => filledCopy(`https://${HOSTED}`, ['Parcels_WhiteIL2', 'Parcels_WhiteIL']), read: { where: 'Property_Class <> 21' }, code: 'Property_Class', land: ['non_farm_land', 'farm_land'], building: ['non_farm_building', 'farm_building'], least: 6200, number: 'PIN', line: 'site_address', ...townIn('Site_City_State_Zip'), acres: 'gross_acres', areas: '3435', zones: () => censusZones('628', '629'),
  }),
  county('17189', 'Washington', `${HOSTED}/Parcel_WashingtonIL/FeatureServer/0`, {
    read: { where: 'Property_Class <> 21' }, code: 'Property_Class', land: ['Non_Farm_Land', 'Farm_Homesite', 'Farm_Land'], building: ['Non_Farm_Building', 'Farm_Dwelling', 'Farm_Building'], least: 6900, number: 'PIN', line: 'Site_Address_1', ...townIn('Site_Address_2'), acres: 'Gross_Acreage', areas: '3436', zones: () => censusZones('622', '628'),
  }),
  county('17025', 'Clay', `${HOSTED}/Alldata_Clay/FeatureServer/0`, {
    read: { where: 'TSC_Property_Class <> 21' }, code: 'TSC_Property_Class', land: ['TSC_BOR_Non_Farm_Land', 'TSC_BOR_Farm_Land'], building: ['TSC_BOR_Non_Farm_Improvement', 'TSC_BOR_Farm_Improvement'], least: 6100, number: 'GIS_Parcel_Number', line: 'TSC_Site_Address', ...townIn('site_csz'), acres: 'TSC_Acreage',
    areas: '3436', zones: () => censusZones('628', '624'),
  }),
  // Its four values have only numbers for names: by class, the first two are land (homes', then farms'), the last two what's built on each.
  county('17039', 'De Witt', `${HOSTED}/Parcel_DeWittIL/FeatureServer/0`, {
    read: { oid: 'ObjectId', where: 'UseCode <> 21' }, code: 'UseCode', land: ['ValuationSlot1', 'ValuationSlot2'], building: ['ValuationSlot3', 'ValuationSlot4'], least: 6200, number: 'ParcelNumber', ...wholeAddress('SiteAddress', 'IL'), acres: 'Acreage2', areas: '3436', zones: () => censusZones('617', '625', '618'),
  }),
  county('17103', 'Lee', 'gis.leecountyil.gov/leecogis/rest/services/Parcel_Polygons/MapServer/0', {
    code: LEE('class'), land: [LEE('non_farm_land'), LEE('farm_land')], building: [LEE('non_farm_building'), LEE('farm_building')], read: { outlines: true }, areas: '3436', least: 12500,
    number: LEE('parcel_number'), // Three in ten of its addresses are a number and no street.
    line: { columns: [LEE('site_address')], of: (row) => (/[A-Z]/i.test(row[LEE('site_address')] || '') ? row[LEE('site_address')] : '') }, ...townIn(LEE('site_csz')), acres: LEE('gross_acres'), sale: { price: LEE('sale_amount'), date: LEE('date_of_sale') }, zones: () => censusZones('610', '613', '612'),
  }),
  county('17123', 'Marshall', `${HOSTED}/Parcel_MarshallIL/FeatureServer/0`, { code: 'UseCode', least: 6500, number: 'ParcelNumber', ...wholeAddress('SiteAddress', 'IL'), acres: 'Acreage_1', zones: () => censusZones('613', '614', '615', '616') }),
  county('17133', 'Monroe', 'services.arcgis.com/AZVIEb4WFZST2UYx/arcgis/rest/services/Parcels2019/FeatureServer/0', { code: 'UseCode', least: 12600, number: 'PARCEL_NUM', ...wholeAddress('SiteAdd', 'IL'), acres: 'Acreage', zones: () => censusZones('622') }),
  county('17183', 'Vermilion', 'gis.cityofdanville.org/arcgis/rest/services/Hosted/Tax_Parcels_Public/FeatureServer/0', {
    publisher: 'City of Danville and Vermilion County', dataset: 'public tax parcels, in and around Danville', read: { oid: 'objectid' }, code: 'class_code', least: 15000, number: 'parcel_id', line: 'site_address', city: 'site_city', zip: 'site_zip', acres: 'gross_acres', zones: () => censusZones('618', '609', '619'),
  }),
  county('17061', 'Greene', 'services6.arcgis.com/BN5dINZZvv0oeIev/arcgis/rest/services/West_Central_basemap/FeatureServer/13', {
    publisher: 'Greene County and Western Illinois University', code: 'UseCode', least: 5000, number: 'ParcelNumb', ...wholeAddress('SiteAddres', 'IL'), acres: 'Acreage', zones: () => censusZones('620', '626'), areas: '3436',
  }),
  mapped({
    fips: '17167', state: 'IL', name: 'Sangamon County', publisher: 'Sangamon County GIS', dataset: 'parcels and address points',
    layer: `${SANGAMON}SangCadastral/MapServer/3`, read: { oid: SANG_LOT('OID'), outlines: true, pageSize: 1000 }, zones: () => censusZones('626', '627', '625'), areas: '3436', least: 75000,
    // A home's address in the table of 2022 stands where no address point does.
    number: SANG_LOT('PIN'), line: { columns: ['PropHouseNo', 'PropDir', 'PropStreet', 'ClassCode'].map(SANG_2022), of: (row) => (/^(?:4\d|11)$/.test(sangClass(row)) && Number(row[SANG_2022('PropHouseNo')]) > 0 ? joined(Number(row[SANG_2022('PropHouseNo')]), row[SANG_2022('PropDir')], row[SANG_2022('PropStreet')]) : '') },
    drawnAcres: SANG_LOT('TOTACRES'), kind: { columns: [SANG_2022('ClassCode')], of: (row) => sangamon(row).slice(0, 2) }, words: { columns: [SANG_2022('ClassCode')], of: (row) => sangamon(row)[2] },
    list: {
      layer: `${SANGAMON}SangamonCountyEPL/MapServer/0`, columns: ['HN', 'HNSFFX', 'PREDIR', 'STNAME', 'STTYPE', 'SUFDIR', 'ZIP', 'PO_CITY'],
      // What follows a house number is an apartment's, unless it's a half.
      line: (row) => joined(row.HN, FRACTION.test(joined(row.HNSFFX)) ? row.HNSFFX : '', row.PREDIR, row.STNAME, row.STTYPE, row.SUFDIR), unit: (row) => (FRACTION.test(joined(row.HNSFFX)) ? '' : joined(row.HNSFFX)), city: (row) => row.PO_CITY, zip: (row) => row.ZIP,
    },
  }),
]);
