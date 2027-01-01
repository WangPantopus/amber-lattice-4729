'use strict';
// Georgia counties with an open parcel layer (all read December 22, 2026). Their assessors post buildings and sales one home at a time, on a site that turns scripts away.
//   Muscogee (Columbus): the Columbus Consolidated Government's own map server, "made available ... as a public resource ... for reference purposes only". Its addresses don't
//     say which parcel they're on, so each is matched to the parcel it stands on. A table on that server named as internal isn't read
//   Carroll (Carrollton, Villa Rica): the county's parcels on the City of Carrollton's account, with market value
//   Walton (Monroe, Loganville): the county's parcels on the City of Monroe's account, with market value
//   Bulloch (Statesboro), Spalding (Griffin): each county's own parcels
//   Franklin (Carnesville, Lavonia), Greene (Greensboro, Lake Oconee), Morgan (Madison), Brantley (Nahunta) and Dade (Trenton): each county's own parcels, the last four with market value
//   Harris (Hamilton, Pine Mountain): the county's parcels as the River Valley Regional Commission posts them
//   Henry (McDonough, Stockbridge): the county's own map server, no terms stated, with its addresses
//   Douglas (Douglasville): the county's parcels of February 2024. The county also sells them, with no words on their use
//   Jackson (Jefferson, Commerce): the county's open data parcels
//   Lee (Leesburg): the county's parcels of October 2026 with its Tax Assessor's facts (year built, size, stories, value) and its address points, "for information purposes only"
//   Baldwin (Milledgeville): the county's parcels of February 2026, with class, "as is"
//   Rockdale (Conyers): the county's parcels of April 2023, with year built
//   Houston (Warner Robins, Perry) and Peach (Fort Valley): the counties' parcels on the City of Warner Robins' map, kept up to date by the city, with address and lot (read December 23, 2026). Its
//     values don't add up, so they aren't read
//   Fayette (Peachtree City, Fayetteville): the county's parcels on its own map server and its address points on ArcGIS Online, which say what each address is for (read December 23, 2026)
//   Whitfield (Dalton): the county's own map server, with value and living area, "free of charge" and to be used without limit (read December 23, 2026). The county also sells a subscription with more in it
//   Monroe (Forsyth): the county's parcels of August 2026 and its 911 addresses, as its regional commission posts them, no limit stated (read December 23, 2026)
//   Early (Blakely) and Decatur (Bainbridge), the parcels of January 2024 as the Southwest Georgia Regional Commission posts them, and Talbot (Talbotton) and Clay (Fort Gaines), as the River Valley Regional
//     Commission does: no limit stated on them or on the counties' own pages, with address and lot (read December 23, 2026). The City of Bainbridge's copy of Decatur's has columns for owners' personal numbers
//     and is never read
//   Evans (Claxton): the county's own "master parcel layer" of February 2024, no limit stated, with address and lot (read December 23, 2026)
//   Dooly (Vienna, Unadilla): the county's parcels, no limit stated on them, and its own terms of use say public records "are available for reuse" (read December 23, 2026), with address and lot
//   Camden (Kingsland, St. Marys): the county's tax parcels for 2026 and its 911 addresses, only disclaimers (read December 23, 2026)
//   Clarke (Athens): the consolidated government's own parcels, CC BY 4.0, credited on the data sources page, with address and lot (read December 23, 2026)
//   No limit on use is stated on any but Muscogee's and Clarke's or on their counties' own pages
// Not here: Ben Hill, Echols, Tift and their neighbors, which the Southern Georgia Regional Commission maps. Its map server's page for each service bars passing the data on without its consent.
// Address, ZIP and lot, measured from the map in Muscogee and Spalding. Columns that say whether a home has its owner's homestead exemption are never asked for.
// Read December 23, 2026, after the founder's yes of that day:
//   Fulton (Atlanta): the county's own tax parcels for 2026, whose entry has no license, with use, lot and address. Its other years and its running copy are marked share-alike (CC BY-SA) and are never read
//   Troup (LaGrange): the parcels and addresses of November 2026 on the City of LaGrange's account; the county website's terms speak of the website. Dawson (Dawsonville): the county's parcels and addresses, posted for its permit
//     program, which its open data offers for new applications too. Glynn (Brunswick): the county GIS's own parcels and addresses, which it gives for download, with what each address is. Its server lets anyone change them: only read
//   Dougherty (Albany): the city and county GIS's public parcels, with year built and lot. The county website's terms, for personal or non-commercial use, speak of the website, which the founder said on December 23, 2026 may be read so
//   Not here: Columbia (Evans), whose map server has every fact but says documents from it are for personal use: that's the county's to answer
//   Ware (Waycross): the county GIS's "primary public GIS data", only a disclaimer (read December 23, 2026), with class, address and lot

//   Cobb (Marietta, Smyrna, Kennesaw): the county's own map server, which its Tax Assessor's parcels reach every day, with class, market value and lot (read December 23, 2026). The layer says "Copyright Cobb County. All rights
//     reserved"; the county's own portal says of this service only that users should check it and the county isn't liable, and where to order the files it sells ($22,000 for the parcels, no words on their use). The founder said that
//     day it may be used. The county's websites ask scripts to stay out, so what they say hasn't been read

const path = require('node:path');
const { severalLayers } = require('../lib/one-layer.cjs');
const { mapped, withoutUnit } = require('../lib/mapped-layer.cjs');
const { censusZones } = require('../lib/zip-zones.cjs');
const { layerRows, cached } = require('../lib/services.cjs');
const { buildingTable } = require('../lib/building-table.cjs');
const { positive } = require('../lib/values.cjs');
const { parcelRecords, homesFirst } = require('../lib/parcel-addresses.cjs');
const { addressPoints, addressesByPlace, addressesByParcel } = require('../lib/address-lists.cjs');

const COLUMBUS = 'https://ccggisprod.columbusga.org/server/rest/services/';
const HENRY = 'https://arcgis.co.henry.ga.us/server/rest/services/';
const LEE = 'https://services7.arcgis.com/xWHrkwYCAX9v0Owj/arcgis/rest/services/';
const FAYETTE = 'https://gis.fayettecountyga.gov/arcgis/rest/services/Pictometry/';
const RIVER_VALLEY = 'https://services1.arcgis.com/Ug5xGQbHsD8zuZzM/arcgis/rest/services/';
const CAMDEN = 'https://services3.arcgis.com/feUM6sTOP0Mfde8s/ArcGIS/rest/services/';

/** A county's part of the City of Warner Robins' parcels. */
const warnerRobins = (fips, name, least) => mapped({
  fips, state: 'GA', name: `${name} County`, publisher: `${name} County and the City of Warner Robins`, dataset: 'parcels',
  layer: 'https://services6.arcgis.com/wtKwyZlCD3bY8Zh4/arcgis/rest/services/Base_Map_Polygon/FeatureServer/0', read: { where: `County = '${name}'` }, zones: () => censusZones('310', '312'), areas: '2240', least,
  number: 'Parcel_No', line: 'Address',
});

let addresses = null;
/** Fulton's land use codes, told by how many homes the county counts on each: 101 one on nearly all, 102 two, 103 three, 106 a condominium, 107 a townhouse, 110 a home in a planned development, 100 and 111 land. */
const FULTON = {
  101: ['property', 'house', 'Single-family home'], 102: ['building', 'multi_unit', 'Duplex'], 103: ['building', 'multi_unit', 'Triplex'], 107: ['property', 'townhouse', 'Townhouse'], 110: ['property', null, 'Residential'], 100: ['parcel', null, 'Vacant land'], 111: ['parcel', null, 'Vacant land'],
};
function fulton(row, unit) {
  const code = String(row.LUCode ?? '').trim();
  if (code === '106') return [...(unit ? ['unit', 'condo'] : ['property', null]), 'Condominium'];
  if (/^2[A-Z]\d$/.test(code)) return ['building', 'apartment', 'Apartments'];
  return FULTON[code] || (/^1/.test(code) ? [positive(row.LivUnits) ? 'property' : 'parcel', null, null] : ['other', null, null]);
}
const GLYNN = 'https://gis-web.glynncounty-ga.gov/gis-server/rest/services/';
const TROUP = 'https://services.arcgis.com/V4Y8xIvXuYJiVZwF/arcgis/rest/services/';
const DAWSON = 'https://services7.arcgis.com/Ptz860OPLeIY55cX/ArcGIS/rest/services/Energov_Layers_Update2021/FeatureServer/';

const WARE = 'https://services9.arcgis.com/XAyIBOsw3fLfDjTY/arcgis/rest/services/WareCounty_Base_gdb/FeatureServer/';

// Camden's parcels as it gives them to those who'd assess a storm's damage, with each home's year and heated area.
const camdenHomes = buildingTable({ fips: '13039', layer: `${CAMDEN}Juvare_Parcels/FeatureServer/0`, columns: ['YR_BUILT', 'HEATEDAREA'], parcel: 'GISParcel', key: 'GISParcel', least: 15000, read: { oid: 'FID' }, home: (row) => Number(row.YR_BUILT) > 0 || Number(row.HEATEDAREA) > 0 });

const COBB = 'https://gis.cobbcounty.org/gisserver/rest/services/tax/taxassessorsdaily/MapServer/0';
// Cobb draws a condominium's home twice under one PARID, once with a unit. Two in three have a house number of their own, and the unit says nothing: it's kept, by PARID, only where several share an address.
const cobbUnits = new Map();
async function cobbCondominiums(work) {
  cobbUnits.clear();
  const at = new Map();
  for await (const row of cached(path.join(work, 'ga-counties', '13067', 'units.jsonl.gz'), () => layerRows(COBB, ['PARID', 'SITUS_ADDR', 'UNIT_NUM'], { where: "UNIT_NUM <> ''", pageSize: 1000 }))) {
    const [parcel, address, unit] = [row.PARID, row.SITUS_ADDR, row.UNIT_NUM].map((text) => String(text ?? '').replace(/\s+/g, ' ').trim());
    if (parcel && address && unit) at.set(address, (at.get(address) || new Map()).set(parcel, unit));
  }
  for (const homes of at.values()) if (homes.size > 1) for (const [parcel, unit] of homes) cobbUnits.set(parcel, unit);
  if (cobbUnits.size < 2500) throw new Error('Cobb County no longer gives its condominiums\' units');
}
const cobbUnit = (row) => cobbUnits.get(String(row.PARID ?? '').trim()) || '';
/** Georgia's digest classes: R homes, C, I and U business and utilities, A and V farms and conserved land. E pays no tax: a church or a housing authority's homes, so what stands there isn't said. */
const cobb = (row, unit) => {
  const [letter] = String(row.CLASS ?? '').trim(); const built = positive(row.FMV_BLDG);
  if (letter === 'R') return !built ? ['parcel', null, 'Vacant land'] : unit ? ['unit', 'condo', 'Condominium'] : ['property', null, 'Residential'];
  if (/^[CIU]$/.test(letter || '')) return ['other', null, { C: 'Commercial', I: 'Industrial', U: null }[letter]];
  return [built ? 'property' : 'parcel', null, null];
};

module.exports = severalLayers('ga-counties', [
  {
    fips: '13215', state: 'GA', name: 'Muscogee County', publisher: 'Columbus Consolidated Government', dataset: 'parcels and addresses',
    layer: `${COLUMBUS}TaxAssessors/CurrentYear/MapServer/20`,
    columns: ['TaxPIN', 'GISAcreage'],
    least: 55000,
    before: async (work) => {
      const dir = path.join(work, 'ga-counties', '13215');
      const points = await addressPoints(path.join(dir, 'points.jsonl.gz'), `${COLUMBUS}Base/MapServer/0`, {
        // The line has the unit in it: "123 MAIN ST APT 4".
        columns: ['Address', 'ZipCode', 'ZipCodeCity'], line: (row) => row.Address, city: (row) => row.ZipCodeCity, zip: (row) => row.ZipCode,
      });
      addresses = await addressesByPlace(path.join(dir, 'shapes.jsonl.gz'), `${COLUMBUS}TaxAssessors/CurrentYear/MapServer/20`, { field: 'TaxPIN', points });
    },
    key: (row) => row.TaxPIN,
    record: (row, { today, pieces }) => parcelRecords({ fips: '13215', county: 'Muscogee County', number: row.TaxPIN, kind: () => ['property', null], drawnAcres: pieces === 1 ? row.GISAcreage : null }, addresses.get(String(row.TaxPIN).trim()) || [], today),
    facts: { lot_acres: 'GISAcreage' },
  },
  {
    fips: '13151', state: 'GA', name: 'Henry County', publisher: 'Henry County', dataset: 'parcels and addresses',
    layer: `${HENRY}Addresses__Parcels__Roads__Cities_MIL1/MapServer/5`, read: { listed: true, pageSize: 1000 },
    columns: ['PARCEL_NO', 'FULLADDRES', 'UNIT', 'POSTALCITY', 'ZIP', 'ACREAGE_1'],
    least: 85000,
    before: async (work) => {
      addresses = await addressesByParcel(path.join(work, 'ga-counties', '13151', 'addresses.jsonl.gz'), `${HENRY}Base_Layers/MapServer/0`, {
        columns: ['PARCEL_NO', 'FullAddres', 'UNIT', 'Zip', 'PostalCity'], parcel: (row) => row.PARCEL_NO, least: 70000, address: (row) => ({ line: row.FullAddres, unit: row.UNIT, city: row.PostalCity, zip: row.Zip }),
      });
    },
    key: (row) => row.PARCEL_NO,
    record: (row, { today, pieces }) => parcelRecords(
      { fips: '13151', county: 'Henry County', number: row.PARCEL_NO, kind: () => ['property', null], drawnAcres: pieces === 1 ? row.ACREAGE_1 : null },
      addresses.get(String(row.PARCEL_NO).trim()) || [{ line: row.FULLADDRES, unit: row.UNIT, city: row.POSTALCITY, zip: row.ZIP }], today,
    ),
    facts: { lot_acres: 'ACREAGE_1' },
  },
  mapped({
    fips: '13045', state: 'GA', name: 'Carroll County', publisher: 'Carroll County and the City of Carrollton', dataset: 'parcels',
    layer: 'https://services1.arcgis.com/T9kPZugHsZ2SNOXt/arcgis/rest/services/COUNTY_PARCEL/FeatureServer/0', read: { oid: 'FID' }, zones: () => censusZones('301', '302'), least: 35000,
    number: 'Parcel_no', line: ['HOUSE_NO', 'STDIRECT', 'STREET_NAM', 'STTYPE'], unit: 'UNIT', market: 'CURR_VAL', acres: 'TOTALACRES',
  }),
  mapped({
    fips: '13297', state: 'GA', name: 'Walton County', publisher: 'Walton County and the City of Monroe', dataset: 'parcels',
    layer: 'https://services9.arcgis.com/tX7O9qMhrJRPSGto/arcgis/rest/services/County_Parcels/FeatureServer/1', read: { oid: 'FID' }, zones: () => censusZones('300', '306'), least: 28000,
    number: 'Parcel_No', line: ['house_no', 'stdirect', 'street_nam', 'sttype'], market: 'curr_val', acres: 'totalacres',
  }),
  mapped({
    fips: '13031', state: 'GA', name: 'Bulloch County', publisher: 'Bulloch County', dataset: 'parcels',
    layer: 'https://services6.arcgis.com/XxfLDid4CNOqpdhy/arcgis/rest/services/Bullochparcels_CAMA/FeatureServer/1325', read: { oid: 'OBJECTID_12' }, zones: () => censusZones('304', '303'), least: 20000,
    number: 'PARCEL_NO', line: ['HOUSE_NO', 'STREET_NAM', 'STTYPE'], acres: 'ACRES',
  }),
  mapped({
    fips: '13255', state: 'GA', name: 'Spalding County', publisher: 'Spalding County', dataset: 'parcels',
    layer: 'https://services5.arcgis.com/IBG8fFojdkoiHAvQ/arcgis/rest/services/Parcels_Public_View/FeatureServer/1', zones: () => censusZones('302'), areas: '2240', least: 18000,
    number: 'PARCEL_ID', line: 'ADDRESS',
  }),
  mapped({
    fips: '13119', state: 'GA', name: 'Franklin County', publisher: 'Franklin County', dataset: 'parcels',
    layer: 'https://services8.arcgis.com/oGAV08hWyOdwvXPY/arcgis/rest/services/Franklin_County_Interactive_Map_Parcel_with_Addresses/FeatureServer/0', read: { oid: 'ObjectId_2' }, zones: () => censusZones('305', '306'), least: 12000,
    number: ['TaxMap', 'ParcelNo'], line: 'Address', acres: { columns: ['Acreage'], of: (row) => /^\s*(\d*\.?\d+)\s*AC/i.exec(row.Acreage || '')?.[1] || null },
  }),
  mapped({
    fips: '13133', state: 'GA', name: 'Greene County', publisher: 'Greene County', dataset: 'parcels',
    layer: 'https://services7.arcgis.com/QbbsWI5nIfBp4cMB/arcgis/rest/services/Parcel_Regions_w_WinGAP_view/FeatureServer/0', read: { oid: 'FID' }, zones: () => censusZones('306', '300', '308'), least: 12000, slow: true,
    number: 'Parcel_No', line: ['house_no', 'stdirect', 'street_nam', 'sttype'], market: 'curr_val', acres: 'totalacres',
  }),
  mapped({
    fips: '13211', state: 'GA', name: 'Morgan County', publisher: 'Morgan County', dataset: 'parcels',
    layer: 'https://services9.arcgis.com/mr2xH531NAL4tt7e/arcgis/rest/services/OpenGov_basemap/FeatureServer/1', zones: () => censusZones('306', '300', '310'), least: 8000,
    number: 'Parcel_No', line: 'Location_A', city: 'Location_C', zip: 'Location_Z', market: 'CURR_VAL', acres: 'TOTALACRES',
  }),
  mapped({
    fips: '13025', state: 'GA', name: 'Brantley County', publisher: 'Brantley County', dataset: 'parcels',
    layer: 'https://services3.arcgis.com/86pyA5PND5NdokIc/arcgis/rest/services/Brantley_Parcels_view/FeatureServer/0', read: { oid: 'FID' }, zones: () => censusZones('315'), least: 4000, slow: true,
    number: 'Parcel_No', line: ['house_no', 'stdirect', 'street_nam', 'sttype'], unit: 'unit', market: 'curr_val', acres: 'totalacres',
  }),
  mapped({
    fips: '13083', state: 'GA', name: 'Dade County', publisher: 'Dade County', dataset: 'parcels',
    layer: 'https://services2.arcgis.com/9rZSWj5rVGcJbHoU/arcgis/rest/services/EPL_Map/FeatureServer/4', read: { oid: 'OBJECTID_1' }, zones: () => censusZones('307'), least: 5500, slow: true,
    number: 'PARCEL_NO', line: 'SITUS', market: 'CURR_VAL', acres: 'TOTALACRES',
  }),
  mapped({
    fips: '13145', state: 'GA', name: 'Harris County', publisher: 'Harris County and the River Valley Regional Commission', dataset: 'parcels',
    layer: 'https://services1.arcgis.com/Ug5xGQbHsD8zuZzM/arcgis/rest/services/Parcels10_2026/FeatureServer/0', read: { oid: 'FID' }, zones: () => censusZones('318', '319'), least: 11000,
    number: 'PARCEL_NO', line: ['HOUSE_NO', 'STDIRECT', 'STREET_NAM', 'STTYPE'], unit: 'UNIT', acres: 'TOTALACRES',
  }),
  mapped({
    fips: '13097', state: 'GA', name: 'Douglas County', publisher: 'Douglas County', dataset: 'parcels of February 2024',
    layer: 'https://services.arcgis.com/S5A11uZvQ48OH97O/arcgis/rest/services/Parcels_County/FeatureServer/0', read: { oid: 'FID' }, zones: () => censusZones('301', '300', '303'), least: 42000, slow: true,
    number: 'PIN', line: 'ADDRESS', zip: 'ZIPCODE', market: 'CURR_VAL', acres: 'TOTAL_ACRE', drawnAcres: 'ACREAGE_GI',
  }),
  mapped({
    fips: '13157', state: 'GA', name: 'Jackson County', publisher: 'Jackson County', dataset: 'open data parcels',
    layer: 'https://services8.arcgis.com/bcbi4lYRFOsss0F5/arcgis/rest/services/jackson_baselayers/FeatureServer/9', zones: () => censusZones('305', '306'), least: 32000,
    number: 'PARCEL_NO', line: ['HOUSE_NO', 'STREET_NAM'], acres: 'TOTALACRES',
  }),
  {
    fips: '13177', state: 'GA', name: 'Lee County', publisher: 'Lee County', dataset: 'parcels and address points',
    layer: `${LEE}Parcels_10_23_26/FeatureServer/9`,
    columns: ['PARCEL_ID', 'YearBuild', 'SqFt', 'Stories', 'TotalAcres', 'PropertyClass', 'LandValue', 'ImprovementValue'],
    zones: () => censusZones('317', '398'),
    least: 9000,
    before: async (work) => {
      addresses = await addressesByParcel(path.join(work, 'ga-counties', '13177', 'addresses.jsonl.gz'), `${LEE}AddressPoints/FeatureServer/0`, {
        columns: ['PARCEL_ID', 'Address', 'Unit'], read: { oid: 'FID' }, parcel: (row) => row.PARCEL_ID, least: 9000, address: (row) => ({ line: row.Address, unit: row.Unit, city: '', zip: '' }),
      });
    },
    key: (row) => row.PARCEL_ID,
    record: (row, { today }) => {
      const said = String(row.PropertyClass ?? '').trim();
      const [land, building] = [Number(row.LandValue) || 0, Number(row.ImprovementValue) || 0];
      const kind = /^(?:Commercial|Industrial|Exempt|Public Utility)/.test(said) ? ['other', null] : [Number(row.YearBuild) > 0 || building >= 20000 ? 'property' : 'parcel', null];
      return parcelRecords({
        fips: '13177', county: 'Lee County', number: row.PARCEL_ID, kind: () => kind, words: kind[0] === 'parcel' ? 'Vacant land' : /^(?:Residential|Commercial|Industrial|Agricultural)$/.exec(said)?.[0] || null, year: row.YearBuild, sqft: row.SqFt,
        stories: /^(\d(?:\.5)?) Story/.exec(row.Stories || '')?.[1], market: land + building || null, land, building, acres: row.TotalAcres,
      }, addresses.get(String(row.PARCEL_ID ?? '').trim()) || [], today);
    },
    facts: { land_use: 'PropertyClass', year_built: 'YearBuild', living_sqft: 'SqFt', stories: 'Stories', market_value: ['LandValue', 'ImprovementValue'], market_land_value: 'LandValue', market_building_value: 'ImprovementValue', lot_acres: 'TotalAcres' },
  },
  mapped({
    fips: '13009', state: 'GA', name: 'Baldwin County', publisher: 'Baldwin County', dataset: 'parcels of February 2026',
    layer: 'https://services7.arcgis.com/Da8HZMsU25Hzzob3/arcgis/rest/services/Parcels_Feb2026/FeatureServer/0', read: { oid: 'FID' }, zones: () => censusZones('310', '312'), least: 15000,
    letters: true, number: 'Parcel_No', line: 'Address_Li', acres: 'Deeded_Acr', drawnAcres: 'Draw_Acres',
    // A card is a building.
    kind: { columns: ['Class', 'Total_Card'], of: (row) => (/^(?:Commercial|Industrial|Exempt|Utility)/.test(String(row.Class ?? '').trim()) ? ['other', null] : [Number(row.Total_Card) > 0 ? 'property' : 'parcel', null]) },
  }),
  mapped({
    fips: '13247', state: 'GA', name: 'Rockdale County', publisher: 'Rockdale County', dataset: 'parcels of April 2023',
    layer: 'https://services.arcgis.com/Tbke9ca9DhtF4VIx/arcgis/rest/services/Parcel_Polygons_working/FeatureServer/0', zones: () => censusZones('300', '302'), least: 26000, slow: true,
    number: 'PARCEL_NO', line: 'BOA_Addres', city: 'Parcel_Cit', zip: 'ZiipCode', acres: 'Acreage', year: 'Yr_Built',
  }),
  warnerRobins('13153', 'Houston', 57600),
  warnerRobins('13225', 'Peach', 8300),
  {
    fips: '13113', state: 'GA', name: 'Fayette County', publisher: 'Fayette County', dataset: 'parcels and address points',
    layer: 'https://gis.fayettecountyga.gov/arcgis/rest/services/Pictometry/parcelsRO/MapServer/0', read: { oid: 'OBJECTID_1' },
    columns: ['PARCEL_NO', 'acres'],
    areas: '2240',
    least: 41000,
    before: async (work) => {
      addresses = await addressesByParcel(path.join(work, 'ga-counties', '13113', 'addresses.jsonl.gz'), 'https://services5.arcgis.com/Hg5aLg4LtSINzVWa/arcgis/rest/services/Address_Points/FeatureServer/0', {
        // The line has the unit in it: "123 MAIN ST #4".
        columns: ['PARID', 'FullAddr', 'City', 'ZipCode', 'OccType'], read: { oid: 'FID', where: "STATUS IS NULL OR STATUS NOT IN ('Retired', 'NSN', 'Other')" }, parcel: (row) => row.PARID, least: 40000,
        address: (row) => ({ line: row.FullAddr, city: row.City, zip: row.ZipCode, use: /^\s*(?:COMM|INDUS|ASSEMB|RECR|RECER|CEMET|EDUC|CELL|UTIL|SIGN|REST)/.test(row.OccType || '') ? 'other' : 'home' }),
      });
    },
    key: (row) => row.PARCEL_NO,
    record: (row, { today }) => {
      const [here, kind] = homesFirst(addresses.get(String(row.PARCEL_NO).trim()) || []);
      return parcelRecords({ fips: '13113', county: 'Fayette County', number: String(row.PARCEL_NO).replace(/\s+/g, ' ').trim(), kind: () => kind, acres: row.acres, drawnSqft: row.area }, here, today);
    },
    facts: { lot_acres: 'acres', lot_sqft: 'its shape' },
  },
  // Its address1 to address3, city, state and ZIP are the owner's mail. A home's improvements and a business's are valued apart.
  mapped({
    fips: '13313', state: 'GA', name: 'Whitfield County', publisher: 'Whitfield County', dataset: 'tax parcels',
    layer: 'https://gis.whitfieldcountyga.com/server/rest/services/TaxAssessMapping/MapServer/4', read: { oid: 'OBJECTID_1', pageSize: 1000, outlines: true }, zones: () => censusZones('307'), least: 29000,
    number: 'PARCEL_FUL', line: ['house_no', 'stdirect', 'street_nam', 'sttype'], unit: 'unit', market: 'curr_val', land: 'land_value',
    building: { columns: ['Res_Imp', 'Comm_Imp', 'ACC_Imp'], of: (row) => (Number(row.Res_Imp) || 0) + (Number(row.Comm_Imp) || 0) + (Number(row.ACC_Imp) || 0) || null }, acres: 'totalacres', sqft: 'heatedarea',
    kind: { columns: ['Res_Imp', 'Comm_Imp'], of: (row) => (Number(row.Res_Imp) > 0 ? ['property', null] : Number(row.Comm_Imp) > 0 ? ['other', null] : ['parcel', null]) },
  }),
  mapped({
    fips: '13039', state: 'GA', name: 'Camden County', publisher: 'Camden County', dataset: 'tax parcels and 911 addresses',
    layer: `${CAMDEN}2025_Tax_Parcels/FeatureServer/0`, read: { oid: 'FID' }, zones: () => censusZones('315'), least: 26400, before: camdenHomes.before,
    number: 'GISParcel', drawnAcres: 'Calculated', year: camdenHomes.says('YR_BUILT'), sqft: camdenHomes.says('HEATEDAREA'),
    list: { layer: `${CAMDEN}Site_Addresses_1/FeatureServer/0`, columns: ['fulladdr', 'unitid', 'PSTLCITY', 'ZIP'], line: (row) => row.fulladdr, unit: (row) => row.unitid, city: (row) => row.PSTLCITY, zip: (row) => row.ZIP },
  }),
  mapped({
    fips: '13093', state: 'GA', name: 'Dooly County', publisher: 'Dooly County', dataset: 'parcels',
    layer: 'https://services9.arcgis.com/x9uoDq5JB3OouaRv/arcgis/rest/services/Parcel_Regions_w_WinGAP/FeatureServer/0', read: { oid: 'FID' }, zones: () => censusZones('310', '317'), least: 4300,
    number: 'Parcel_No', id: 'Parcel_No', line: ['house_no', 'stdirect', 'street_nam', 'sttype'], unit: 'unit', acres: 'Deed_Acres', drawnAcres: 'Draw_Acres',
  }),
  mapped({
    fips: '13109', state: 'GA', name: 'Evans County', publisher: 'Evans County', dataset: 'parcels of February 2024',
    layer: 'https://services6.arcgis.com/vgwS5Le2XfU2EPjI/arcgis/rest/services/Cloud_permitting_parcels/FeatureServer/0', read: { oid: 'FID', pageSize: 1000 }, zones: () => censusZones('304', '303'), least: 3700, slow: true,
    number: 'PARCEL_NO', id: 'PARCEL_NO', line: ['HOUSE_NO', 'STDIRECT', 'STREET_NAM', 'STTYPE'], unit: 'UNIT', acres: 'TOTALACRES', drawnAcres: 'ACRES',
  }),
  mapped({
    fips: '13207', state: 'GA', name: 'Monroe County', publisher: 'Monroe County and the Middle Georgia Regional Commission', dataset: 'parcels and 911 addresses',
    layer: `${RIVER_VALLEY}MonroeCountyParcels_Jan2026/FeatureServer/15`, zones: () => censusZones('310', '312', '302'), least: 9700,
    number: 'PARCELID', drawnAcres: 'Acres',
    list: {
      layer: `${RIVER_VALLEY}Monroe_County_Site_Address_Points_911/FeatureServer/0`, columns: ['HOUSE_NO', 'EXTENSION', 'STDIRECT', 'STREET_NAM', 'STTYPE', 'UNIT'], unit: (row) => row.UNIT,
      line: (row) => [`${row.HOUSE_NO > 0 ? row.HOUSE_NO : ''}${/^[A-Z]$/i.test(row.EXTENSION || '') ? row.EXTENSION : ''}`, row.STDIRECT, row.STREET_NAM, row.STTYPE].map((part) => String(part ?? '').trim()).filter(Boolean).join(' '),
    },
  }),
  ...[['13099', 'Early County', 'Parcels', ['HOUSE_NO', 'STDIRECT', 'STREET_NAM', 'STTYPE'], 'Parcel_No', 4500], ['13087', 'Decatur County', 'Parcels012924', ['ADDRESS_NU', 'STREET'], 'PARCEL_NUM', 10500]].map(([fips, name, layer, line, number, least]) => mapped({
    fips, state: 'GA', name, publisher: `${name} and the Southwest Georgia Regional Commission`, dataset: 'parcels of January 2024',
    layer: `https://services3.arcgis.com/aYlIod9kh71mtnDG/arcgis/rest/services/${layer}/FeatureServer/0`, read: { oid: 'FID' }, zones: () => censusZones('398', '317'), least, slow: true, number, id: number, line, acres: 'TOTAL_ACRE', drawnAcres: 'CALC_ACRES',
  })),
  ...[['13263', 'Talbot County', 'Parcels2025/FeatureServer/2', 'July 2025', 2900], ['13061', 'Clay County', 'Clay_County_Parcels_10_23/FeatureServer/0', 'October 2023', 1200]].map(([fips, name, layer, month, least]) => mapped({
    fips, state: 'GA', name, publisher: `${name} and the River Valley Regional Commission`, dataset: `parcels of ${month}`,
    layer: `${RIVER_VALLEY}${layer}`, read: { oid: 'FID' }, zones: () => censusZones('318', '310', '398', '319'), least, slow: true, number: 'Parcel_No', id: 'Parcel_No', line: ['house_no', 'stdirect', 'street_nam', 'sttype'], unit: 'unit', acres: 'Deed_Acres', drawnAcres: 'Draw_Acres',
  })),
  // A condominium's home is a row of its own, and its acres are the complex's.
  mapped({
    fips: '13059', state: 'GA', name: 'Clarke County', publisher: 'Athens-Clarke County Unified Government', dataset: 'parcels (CC BY 4.0)',
    layer: 'https://enigma.accgov.com/server/rest/services/ACC_Parcels/FeatureServer/0', zones: () => censusZones('306'), areas: '2240', least: 37600,
    number: 'PARCEL_NO', line: 'PAR_ADD', unit: 'unit', city: 'CITY', zip: 'ZIP', acres: 'ACRES', shared: { columns: ['FTR_CODE'], of: (row) => row.FTR_CODE === 'CONDO' },
    kind: { columns: ['FTR_CODE'], of: (row, unit) => (row.FTR_CODE === 'CONDO' ? [unit ? 'unit' : 'property', unit ? 'condo' : null] : /^(?:PARCEL|DEED_PARCEL|BLDG_ONLY)?$/.test(String(row.FTR_CODE ?? '').trim()) ? ['property', null] : ['other', null]) },
  }),
  mapped({
    fips: '13121', state: 'GA', name: 'Fulton County', publisher: 'Fulton County', dataset: 'tax parcels for 2026',
    layer: 'https://services1.arcgis.com/AQDHTHDrZzfsFsB5/arcgis/rest/services/Tax_Parcels_2026/FeatureServer/0', zones: () => censusZones('300', '301', '302', '303'), least: 317000,
    number: 'ParcelID', line: { columns: ['Address', 'AddrUntTyp', 'AddrUnit'], of: (row) => withoutUnit(row.Address, row.AddrUnit) }, unit: { columns: ['AddrUnit'], of: (row) => String(row.AddrUnit ?? '').replace(/\s+/g, '') }, acres: 'LandAcres',
    code: 'LUCode', kind: { columns: ['LUCode', 'LivUnits'], of: (row, unit) => fulton(row, unit).slice(0, 2) }, words: { columns: ['LUCode', 'LivUnits'], of: (row) => fulton(row, '')[2] },
  }),
  mapped({
    fips: '13127', state: 'GA', name: 'Glynn County', publisher: 'Glynn County GIS', dataset: 'parcels and address points',
    layer: `${GLYNN}Parcels/Parcels/FeatureServer/0`, zones: () => censusZones('315'), areas: '2239', least: 45300,
    number: 'PARCELID',
    list: {
      layer: `${GLYNN}Addresses/Addresses/FeatureServer/0`, columns: ['FULL_ADDRESS', 'UNIT_NUM', 'CITY', 'ZIP_POSTAL', 'PROPERTY_T', 'PARCELID'], parcel: (row) => row.PARCELID, line: (row) => row.FULL_ADDRESS, unit: (row) => row.UNIT_NUM, city: (row) => row.CITY, zip: (row) => row.ZIP_POSTAL,
      use: (row) => String(row.PROPERTY_T ?? '').trim(), options: { oid: 'OBJECTID_12' },
      homes: { SFR: ['property', 'house'], MULTI: ['property', null], DUPLEX: ['building', 'multi_unit'], 'TRI-PLEX': ['building', 'multi_unit'], APARTMENT: ['building', 'apartment'], MH: ['property', 'mobile_home'], MHP: ['property', 'mobile_home'], CNDO: ['property', null], MIXED: ['property', null], VL: ['parcel', null] },
    },
  }),
  mapped({
    fips: '13285', state: 'GA', name: 'Troup County', publisher: 'Troup County and the City of LaGrange', dataset: 'parcels and address points',
    layer: `${TROUP}Address_Parcels/FeatureServer/1`, read: { oid: 'FID' }, zones: () => censusZones('302', '318', '317'), least: 29600,
    number: 'Tax_Number', drawnAcres: 'Calculated',
    list: { layer: `${TROUP}Address_Parcels/FeatureServer/0`, columns: ['COMPLETE_HOU_NUM', 'Unit_Number', 'CITY', 'ZIP'], line: (row) => row.COMPLETE_HOU_NUM, unit: (row) => row.Unit_Number, city: (row) => row.CITY, options: { oid: 'OBJECTID_1' } },
  }),
  mapped({
    fips: '13085', state: 'GA', name: 'Dawson County', publisher: 'Dawson County', dataset: 'parcels and address points',
    layer: `${DAWSON}3`, read: { oid: 'OBJECTID_1', pageSize: 1000 }, zones: () => censusZones('305', '301', '300'), areas: '2240', least: 15300,
    number: 'PARCELID',
    list: { layer: `${DAWSON}0`, columns: ['HOUSENUMBE', 'STREETNAME', 'APARTMENT'], line: (row) => `${row.HOUSENUMBE ?? ''} ${row.STREETNAME ?? ''}`, unit: (row) => row.APARTMENT, options: { oid: 'OBJECTID_12', where: "POINTTYPE = 'Building'", pageSize: 1000 } },
  }),
  mapped({
    fips: '13095', state: 'GA', name: 'Dougherty County', publisher: 'Albany-Dougherty GIS', dataset: 'public parcels',
    layer: 'https://services6.arcgis.com/VKHi8CC6pMIyYUIs/arcgis/rest/services/Parcels_Public_View/FeatureServer/0', zones: () => censusZones('317', '398'), least: 30000,
    number: 'ParcelNum', line: 'Address', city: 'SiteCity', zip: 'SiteZip', acres: 'TotalAcerage', drawnAcres: 'CalcAcre', year: 'YearBuiltInt',
  }),
  mapped({
    fips: '13299', state: 'GA', name: 'Ware County', publisher: 'Ware County GIS', dataset: 'parcels and address points',
    layer: `${WARE}38`, read: { oid: 'OBJECTID_1' }, zones: () => censusZones('315', '316', '310'), least: 14000,
    number: 'PARCEL_NO', acres: 'TotalAcre', drawnAcres: 'calc_ac', list: { layer: `${WARE}0`, columns: ['ADDR_LABEL', 'UNIT'], line: (row) => row.ADDR_LABEL, unit: (row) => row.UNIT },
  }),
  mapped({
    fips: '13067', state: 'GA', name: 'Cobb County', publisher: 'Cobb County', dataset: 'tax parcels',
    layer: COBB, read: { outlines: true, pageSize: 1000 }, before: cobbCondominiums, zones: () => censusZones('300', '301', '303'), areas: '2240', least: 230000,
    // PARID is the tax parcel's number. The units of a condominium share a PIN, the number of the land they're on.
    number: 'PARID', line: 'SITUS_ADDR', unit: { columns: ['PARID'], of: cobbUnit }, drawnAcres: 'ACRES', market: 'FMV_TOTAL', land: 'FMV_LAND', building: 'FMV_BLDG',
    kind: { columns: ['CLASS', 'FMV_BLDG'], of: (row, unit) => cobb(row, unit).slice(0, 2) }, words: { columns: ['CLASS', 'FMV_BLDG'], of: (row) => cobb(row, cobbUnit(row))[2] },
    shared: { columns: ['PARID'], of: (row) => Boolean(cobbUnit(row)) },
  }),
]);
