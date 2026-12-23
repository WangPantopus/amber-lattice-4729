'use strict';
// Alabama counties with an open parcel layer (all read December 22, 2026):
//   Madison (Huntsville), the whole county's parcels for tax year 2026 as the City of Madison's map server gives them: no terms stated by the city; the county's website turns
//     scripts away, and the Internet Archive's copy of it shows none either
//   Lee (Auburn, Opelika), the County Commission's GIS office: "does not represent legally recorded maps or surveys", with no limit on use
//   Elmore (Wetumpka, Millbrook) and Autauga (Prattville): the counties' parcels on the City of Prattville's account, with only disclaimers on the city's and counties' pages
//   Blount (Oneonta): the county's parcels on the City of Oneonta's account, with no limit on use stated on them or on the county's own pages
//   St. Clair (Pell City, Moody, Springville): the county's own map server, with year built, value and the last sale, no terms stated. The county also sells its layers, with no words on their use
//   Montgomery: the county's parcels for tax year 2026 as the City of Montgomery's map server gives them: no terms stated by either
//   Etowah (Gadsden): the county's parcels as the City of Gadsden's map server gives them, half with an address: no terms stated
//   Mobile: the Revenue Commission's own public parcels, "for information", with address and the lot its map measures (read December 23, 2026). The City of Mobile's copy asks for permission and isn't read
//   Calhoun (Anniston, Jacksonville, Oxford): the parcels on the county's own map server, as its public viewer draws them "for tax purposes only and ... not for conveyance" (read December 23, 2026), with
//     year built, value and the last sale. Its town and ZIP are the owner's and aren't asked for
//   Walker (Jasper): the county's parcels of 2026 on the City of Jasper's mapping account, half with an address, only disclaimers (read December 23, 2026), with address and lot
//   Tallapoosa (Alexander City, Dadeville): the county's parcels on the City of Alexander City's own map server, only disclaimers (read December 23, 2026), with appraised value
//   Limestone (Athens): the county's own map server, with appraised value, only disclaimers (read December 23, 2026)
// Address, appraised (market) value in the first two, Blount, Montgomery, Tallapoosa and Limestone, lot measured from the parcel map, the last sale in Lee and year built in Elmore. No size or rooms, and what a parcel is used for isn't said: a parcel with a
// building is a property whose kind isn't known. Owner, mailing, exemption and assessed value columns are never asked for: the last says who lives in their own home.
//   Baldwin (Bay Minette, Fairhope, Gulf Shores): the county's 911 addresses with its Revenue Commission's values, on its own server, posted "for use within OpenGov application software for the City of Orange Beach" (read December 23,
//     2026; the founder said that day that such a layer may be used). Market value, what's built, address, ZIP. Its property class, assessment rate, tax due and flags say who lives there and are never asked for

const path = require('node:path');
const { severalLayers, homeRecord } = require('../lib/one-layer.cjs');
const { mapped } = require('../lib/mapped-layer.cjs');
const { censusZones } = require('../lib/zip-zones.cjs');
const { layerRows, cached } = require('../lib/services.cjs');

const kindOf = (building) => (building > 0 ? ['property', null] : ['parcel', null]);

const BALDWIN = 'https://gisportal.baldwincountyal.gov/server/rest/services/OpenGov/OpenGov_OrangeBeach/MapServer/0';
// Baldwin gives a row to each address of each parcel: a park of manufactured homes is one parcel at many addresses, a condominium tower many parcels at one. Address -> its parcels, and the row that speaks for it;
// parcel -> how many addresses.
let counted = null;
const baldwinAt = (row) => [row.Full_Number, row.Full_Name, row.Post_Code].map((part) => String(part ?? '').trim().toUpperCase()).join(' ');
async function baldwinCounts(work) {
  counted = { places: new Map(), parcels: new Map() };
  for await (const row of cached(path.join(work, 'al-counties', '01003', 'counts.jsonl.gz'), () => layerRows(BALDWIN, ['OBJECTID', 'PPIN', 'Full_Number', 'Full_Name', 'Post_Code'], { where: null }))) {
    const at = baldwinAt(row);
    if (!counted.places.has(at)) counted.places.set(at, { first: row.OBJECTID, parcels: new Set() });
    counted.places.get(at).parcels.add(row.PPIN);
    if (!counted.parcels.has(row.PPIN)) counted.parcels.set(row.PPIN, new Set());
    counted.parcels.get(row.PPIN).add(at);
  }
}
/** An address is read once. Where it has several parcels (the units of a building, whose numbers the list leaves out) or its parcel has several addresses, no value or lot is that one home's. */
function baldwin(row) {
  const here = counted.places.get(baldwinAt(row));
  const line = here?.first === row.OBJECTID ? `${row.Full_Number ?? ''} ${row.Full_Name ?? ''}` : '';
  return { line, several: here?.parcels.size > 1, alone: here?.parcels.size === 1 && counted.parcels.get(row.PPIN)?.size === 1 };
}
/** "Res/Com, Garage", "Manuf Home, Barn", "Condominium,": the buildings the county lists on a parcel, a home and a business alike under "Res/Com". */
function baldwinKind(row) {
  const said = String(row.ImpDescrip ?? '');
  if (/Condominium/.test(said)) return [...(baldwin(row).several ? ['building', 'condo'] : ['property', null]), 'Condominium'];
  if (/^Manuf Home/.test(said) && !/Res\/Com/.test(said)) return ['property', 'mobile_home', 'Manufactured home'];
  if (/Res\/Com|Manuf Home|M H Park/.test(said)) return ['property', null, null];
  return [Number(row.CImpValue) > 20000 ? 'property' : 'parcel', null, null];
}

module.exports = severalLayers('al-counties', [
  {
    fips: '01089', state: 'AL', name: 'Madison County', publisher: 'Madison County and the City of Madison', dataset: 'parcels',
    layer: 'https://maps.madisonal.gov/server/rest/services/Development_Dashboard_Base_MIL1/MapServer/1',
    columns: ['ParcelNum', 'PropertyAddress', 'TotalLandValue', 'TotalBuildingValue', 'TotalAppraisedValue', 'TaxYear', 'Acres'],
    read: { outlines: true, pageSize: 1000 },
    zones: () => censusZones('356', '357', '358'),
    areas: '102629',
    least: 150000,
    key: (row) => row.ParcelNum,
    record: (row, { today }) => homeRecord({
      fips: '01089', county: 'Madison County', number: row.ParcelNum, line: row.PropertyAddress, kind: () => kindOf(row.TotalBuildingValue), words: row.TotalBuildingValue > 0 ? null : 'Vacant land',
      market: row.TotalAppraisedValue, land: row.TotalLandValue, building: row.TotalBuildingValue, valueYear: row.TaxYear, acres: row.Acres, drawnSqft: row.area,
    }, today),
    facts: { market_value: 'TotalAppraisedValue', market_land_value: 'TotalLandValue', market_building_value: 'TotalBuildingValue', value_year: 'TaxYear', lot_acres: 'Acres' },
  },
  {
    fips: '01081', state: 'AL', name: 'Lee County', publisher: 'Lee County', dataset: 'tax parcels',
    layer: 'https://services5.arcgis.com/swomwLs3iGyK80EW/arcgis/rest/services/LeeCountyTaxParcels/FeatureServer/9',
    columns: ['Parcel_key', 'P_ADDRESS1', 'TOTALLAND', 'TOTALBLDG', 'TOTALVALUE', 'Calc_Acres', 'SALESYEAR', 'SALEPRICE'],
    read: { oid: 'FID' },
    zones: () => censusZones('368', '318'),
    least: 55000,
    key: (row) => row.Parcel_key,
    record: (row, { today, pieces }) => homeRecord({
      fips: '01081', county: 'Lee County', number: row.Parcel_key, line: row.P_ADDRESS1, kind: () => kindOf(row.TOTALBLDG), words: row.TOTALBLDG > 0 ? null : 'Vacant land',
      market: row.TOTALVALUE, land: row.TOTALLAND, building: row.TOTALBLDG, drawnAcres: pieces === 1 ? row.Calc_Acres : null, sale: { price: row.SALEPRICE, date: row.SALESYEAR },
    }, today),
    facts: { market_value: 'TOTALVALUE', market_land_value: 'TOTALLAND', market_building_value: 'TOTALBLDG', lot_acres: 'Calc_Acres', sale_price: 'SALEPRICE', sale_date: 'SALESYEAR' },
  },
  // Both are the 2023 roll's, so their values are left out.
  mapped({
    fips: '01051', state: 'AL', name: 'Elmore County', publisher: 'Elmore County and the City of Prattville', dataset: 'parcels of October 2023',
    layer: 'https://services1.arcgis.com/fWUhmUATXl9W5CJW/arcgis/rest/services/Elmore_Parcel/FeatureServer/0', zones: () => censusZones('360', '350', '351', '368'), least: 25000, slow: true,
    number: 'ParcelNo', line: 'PropertyAddr1', year: 'YrBuilt', drawnAcres: 'CALC_ACRE',
  }),
  mapped({
    fips: '01001', state: 'AL', name: 'Autauga County', publisher: 'Autauga County and the City of Prattville', dataset: 'parcels of October 2023',
    layer: 'https://services1.arcgis.com/fWUhmUATXl9W5CJW/arcgis/rest/services/Autauga_Parcels/FeatureServer/0', read: { oid: 'OBJECTID_1' }, zones: () => censusZones('360', '367', '351', '350'), least: 14000, slow: true,
    number: 'PARCEL_NUMBER', line: 'PROPERTY_ADDRESS1', drawnAcres: 'CALC_ACRE',
  }),
  // Half its parcels have a street address, from the county's 911 list: "123 MAIN ST 35121".
  mapped({
    fips: '01009', state: 'AL', name: 'Blount County', publisher: 'Blount County and the City of Oneonta', dataset: 'parcels',
    layer: 'https://services5.arcgis.com/MXVrt4nfGKuC8vSj/arcgis/rest/services/OneontaZoning/FeatureServer/0', zones: () => censusZones('350', '351', '359', '352'), least: 18000,
    number: 'ParcelNum', line: { columns: ['Conc_Addy'], of: (row) => String(row.Conc_Addy ?? '').replace(/\s+35\d{3}\s*$/, '') }, zip: 'Post_Code',
    market: { columns: ['LandValue', 'Improvem_1'], of: (row) => (Number(row.LandValue) || 0) + (Number(row.Improvem_1) || 0) || null }, land: 'LandValue', building: 'Improvem_1', acres: 'DeededAcre', drawnAcres: 'Calculated',
  }),
  mapped({
    fips: '01101', state: 'AL', name: 'Montgomery County', publisher: 'Montgomery County and the City of Montgomery', dataset: 'parcels',
    layer: 'https://gis.montgomeryal.gov/server/rest/services/Parcels/MapServer/0', zones: () => censusZones('361', '360'), least: 80000,
    number: 'ParcelNo', line: 'PropertyAddr1', city: 'PropertyCity', zip: 'PropertyZip', market: 'TotalValue', land: 'TotalLandValue', building: 'TotalImpValue', valueYear: 'RecordYear', drawnAcres: 'Calc_Acre',
  }),
  mapped({
    fips: '01055', state: 'AL', name: 'Etowah County', publisher: 'Etowah County and the City of Gadsden', dataset: 'parcels',
    layer: 'https://coggis.cityofgadsden.com/arcgis/rest/services/Overlays/TaxParcel/MapServer/0', read: { pageSize: 1000 }, point: ['Longitude', 'Latitude'], zones: () => censusZones('359', '350', '351', '362'), least: 14000,
    number: 'PARCELID', line: 'SiteAddress', drawnAcres: 'Acres',
  }),
  // One row to a parcel, and what stands on it isn't said.
  mapped({
    fips: '01097', state: 'AL', name: 'Mobile County', publisher: 'Mobile County Revenue Commission', dataset: 'public parcels',
    layer: 'https://services8.arcgis.com/HND1NcQt6vgOGn1z/arcgis/rest/services/MCRC_Public_Parcels/FeatureServer/0', zones: () => censusZones('365', '366'), least: 152000,
    number: 'Parcel_Number', line: 'PropAddr1', city: { columns: ['PropCity'], of: (row) => String(row.PropCity ?? '').replace(/,.*$/, '').trim() }, zip: 'PropZip', drawnSqft: 'Sqft',
  }),
  // Its assessment class says who lives there, so it's never asked for.
  mapped({
    fips: '01083', state: 'AL', name: 'Limestone County', publisher: 'Limestone County', dataset: 'parcels',
    layer: 'https://gis.limestonecounty-al.gov/arcgis/rest/services/Limestone_Public_ISV_ReMap/MapServer/103', read: { outlines: true }, zones: () => censusZones('356', '357', '358'), least: 40700,
    number: 'ParcelNo', line: 'PropertyAddr1', city: { columns: ['PropertyCity'], of: (row) => /^\s*([A-Z][A-Z .'-]*[A-Z])/i.exec(row.PropertyCity || '')?.[1] || '' }, zip: 'PropertyZip',
    market: 'TotalValue', land: 'TotalLandValue', building: 'TotalImpValue', valueYear: 'RecordYear', drawnAcres: 'CALC_ACRE',
  }),
  // Its city, state and ZIP are the owner's.
  mapped({
    fips: '01115', state: 'AL', name: 'St. Clair County', publisher: 'St. Clair County', dataset: 'parcels',
    layer: 'https://map.stclairco.com/arcgis/rest/services/OwnerParcel_Ingen/MapServer/16', read: { pageSize: 1000, outlines: true }, zones: () => censusZones('350', '351', '359', '352'), least: 35000,
    number: 'PARCELID', line: 'STREET_ADDRESS', market: 'TOTAL_VALUE', land: 'TOTAL_LAND_VALUE', building: 'TOTAL_IMPROVEMENT_VALUE', year: 'IMP_YEAR_BUILT', acres: 'DEEDED_ACRES', drawnAcres: 'CALCULATED_ACRES',
    sale: { price: 'SALE_PRICE', date: 'SALE_DATE', good: { columns: ['GOOD_SALE'], of: (row) => row.GOOD_SALE === 'Y' } },
  }),
  mapped({
    fips: '01015', state: 'AL', name: 'Calhoun County', publisher: 'Calhoun County', dataset: 'parcels',
    layer: 'https://gis.calhouncounty.org/arcgis/rest/services/ParcelViewer/MapServer/68', read: { outlines: true }, zones: () => censusZones('362', '360', '359', '352'), least: 48000,
    number: 'PARCEL_NUMBER', id: 'PARCEL_NUMBER', line: 'STREET_ADDRESS', market: 'TOTAL_VALUE', land: 'TOTAL_LAND_VALUE', building: 'TOTAL_IMPROVEMENT_VALUE', year: 'IMP_YEAR_BUILT', acres: 'DEEDED_ACRES', drawnAcres: 'CALCULATED_ACRES',
    sale: { price: 'SALE_PRICE', date: 'SALE_DATE', good: { columns: ['GOOD_SALE'], of: (row) => row.GOOD_SALE === 'Y' } },
  }),
  // The whole address is in P_ADDRESS1. Its city, state and ZIP are the owner's.
  mapped({
    fips: '01127', state: 'AL', name: 'Walker County', publisher: 'Walker County and the City of Jasper', dataset: 'parcels of 2026',
    layer: 'https://services6.arcgis.com/AlyKLdp5jlmVkpxP/arcgis/rest/services/Parcels_2026/FeatureServer/1', read: { oid: 'FID' }, zones: () => censusZones('355', '350', '351'), least: 12000,
    number: 'PARCEL_NUM', line: 'P_ADDRESS1', drawnAcres: 'CALC_ACRE',
  }),
  // A sale has only its year, so none is read, nor its use value and class ratio.
  mapped({
    fips: '01123', state: 'AL', name: 'Tallapoosa County', publisher: 'Tallapoosa County and the City of Alexander City', dataset: 'parcels',
    layer: 'https://cityworks.alexandercityal.gov/arcgis/rest/services/AC_Parcels/FeatureServer/0', zones: () => censusZones('350', '368', '362', '360'), areas: '102629', least: 18000,
    number: 'PARCEL_ID', line: 'P_ADDRESS', market: 'TOTALVALUE', land: 'TOTALLAND', building: 'TOTALBUILD',
  }),
  mapped({
    fips: '01003', state: 'AL', name: 'Baldwin County', publisher: 'Baldwin County, its Revenue Commission and Baldwin County 911', dataset: 'addresses with parcel data',
    layer: BALDWIN, read: { where: null }, before: baldwinCounts, least: 109200,
    number: 'PPIN', id: { columns: ['OBJECTID'], of: (row) => row.OBJECTID }, line: { columns: ['Full_Number', 'Full_Name', 'OBJECTID'], of: (row) => baldwin(row).line }, city: 'Post_Comm', zip: 'Post_Code', point: ['Longitude', 'Latitude'],
    ...Object.fromEntries(Object.entries({ market: 'TTV', land: 'CLandValue', building: 'CImpValue', acres: 'CalcAcres' }).map(([fact, column]) => [fact, { columns: [column], of: (row) => (baldwin(row).alone ? row[column] : null) }])),
    shared: { columns: [], of: (row) => !baldwin(row).alone },
    kind: { columns: ['ImpDescrip', 'CImpValue'], of: (row) => baldwinKind(row).slice(0, 2) }, words: { columns: ['ImpDescrip', 'CImpValue'], of: (row) => baldwinKind(row)[2] },
  }),
]);
