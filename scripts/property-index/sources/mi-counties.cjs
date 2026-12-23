'use strict';
// Michigan counties with a parcel layer of their own on ArcGIS Online or their map server, as each one's Equalization or GIS office posts it (all read December 22, 2026):
//   Kalamazoo, "2025 Tax roll parcels": no terms stated on it. The county's website asks scripts to stay out and isn't read
//   Jackson, the Equalization office's tax parcels, posted again under a new name every few months: no terms stated
//   Eaton, tagged open data, credit "ECGIS": no terms stated
//   Grand Traverse, "intended to be used for public facing web maps and web applications", with the last sale
//   Saginaw, the Saginaw Area GIS Authority's county parcels, "for information purposes only". The authority also sells the file, with no words on its use
//   Mason, Oceana, Osceola, Cheboygan, Huron and Presque Isle, each its Equalization office's: no limit on use stated on them or on the county's own pages
//   Emmet (Petoskey): the county's own public map server, address and lot. The county also sells its parcels, with no words on their use
//   Gratiot (Alma, Ithaca): the county's parcels of 2024, address and lot, no terms stated
//   Cass (Dowagiac), Newaygo (Fremont), Branch (Coldwater) and Benzie (Frankfort): the counties' parcels, Branch's on the City of Coldwater's account. Cass and Benzie also sell them, with no words on their use
//   Lenawee (Adrian, Tecumseh): the county's public parcels, "made available as a public service", address and lot (read December 23, 2026)
//   Lapeer: the parcels as the county's GIS office gave them to its road commission, no limit stated. The county also sells them, with no words on their use (read December 23, 2026)
// Address, class, assessed value (half of market value by law) and lot. No year built, size, bedrooms or baths. Owner, mailing, taxable value and principal
// residence columns are never asked for.
// Read December 23, 2026:
//   Kent (Grand Rapids): the county's own parcels, "meant for public usage", with class, assessed value and lot. Muskegon: the county GIS's own, "for the use of public applications", with the same. An older note here held both for a
//     "limited and revocable" data agreement: those are Allegan County's words, and neither Kent's nor Muskegon's open data sets a limit
//   Bay (Bay City): the county's parcels, with class, assessed value, last sale and lot; its website's terms speak of the website. Ionia: the county's tax parcels, with lot; its terms ask whoever uses them to answer for claims. The
//     founder accepted both that day. Bay's homestead, capped and taxable columns are never asked for
//   Arenac (Standish): the county's own parcels for 2026, no terms stated on them or on its Equalization Department's pages, with class, assessed value and lot (read December 23, 2026)
//   Clinton (St. Johns, DeWitt): the county's own parcels for 2026, with class, assessed value and lot. Barry (Hastings): the county's open data for 2025, with class, last sale and lot, its license on the data sources page. Both
//     counties have whoever uses their data answer for claims, which the founder accepted on December 23, 2026

const path = require('node:path');
const { layerRows, newestService, cached } = require('../lib/services.cjs');
const { zipCode, streetParts } = require('../lib/addresses.cjs');
const { word } = require('../lib/values.cjs');
const { severalLayers, homeRecord } = require('../lib/one-layer.cjs');
const { kindInWords, michigan, michiganWords } = require('../lib/state-classes.cjs');
const { censusZones } = require('../lib/zip-zones.cjs');

const ONLINE = (account, name) => `https://${account}/arcgis/rest/services/${name}`;
const JACKSON = 'https://services2.arcgis.com/aL7oFTnnlZAfBpP1/arcgis/rest/services';
const KALAMAZOO = 'https://services3.arcgis.com/RGltUbqpl4h9E3Qh/arcgis/rest/services';
const EATON_POINTS = ONLINE('services2.arcgis.com/c9l1e4fKpsCnqD7H', 'Eaton_County_Site_Address_Points/FeatureServer/0');

const county = (fips, name, { said, ...rest }) => ({
  fips, state: 'MI', name, publisher: name, dataset: 'tax parcels', ...rest,
  record: (row, { today, pieces }) => {
    const { code, use, drawnAcres, drawnSqft, ...own } = said(row);
    // Osceola writes its class in words. A county that states none doesn't say what stands there.
    const kind = (unit) => (use ? kindInWords(use, unit) : code === undefined ? ['property', null] : michigan(code, unit));
    return homeRecord({ fips, county: name, kind, code, words: use || michiganWords(code), shared: Number(code) === 407, drawnAcres: pieces === 1 ? drawnAcres : null, drawnSqft: pieces === 1 ? drawnSqft : null, ...own }, today);
  },
});

/** Eaton's address points: its parcels name no town or ZIP. */
async function eatonPoints(work) {
  const listed = [];
  for await (const row of cached(path.join(work, 'mi-counties', '26045', 'points.jsonl.gz'), () => layerRows(EATON_POINTS, ['Add_Number', 'St_PreDir', 'St_Name', 'St_PosTyp', 'St_PosDir', 'Post_Comm', 'Post_Code', 'Longitude', 'Latitude'], { pageSize: 2000 }))) {
    const address = row.St_Name && streetParts({ number: row.Add_Number, pre: row.St_PreDir, name: row.St_Name, suffix: row.St_PosTyp, post: row.St_PosDir });
    if (address && zipCode(row.Post_Code) && row.Longitude < 0) listed.push({ ...address, zip: zipCode(row.Post_Code), city: word(row.Post_Comm)?.toUpperCase(), x: Number(row.Longitude), y: Number(row.Latitude) });
  }
  return listed;
}

/** "123 MAIN ST IONIA MI 48846", whose town is in a column of its own: the street. */
function beforeTown(whole, town) {
  const [text, name] = [String(whole ?? '').replace(/\s+/g, ' ').trim().toUpperCase().replace(/,?\s*MI\b[\s\d-]*$/, ''), String(town ?? '').replace(/\s+/g, ' ').trim().toUpperCase()];
  return name && text.endsWith(` ${name}`) ? text.slice(0, -name.length).replace(/[,\s]+$/, '') : text;
}

module.exports = severalLayers('mi-counties', [
  county('26077', 'Kalamazoo County', {
    layer: async () => { const { url, date } = await newestService(KALAMAZOO, (name) => /^Parcels_(\d{4})$/.exec(name)?.[1]); return { url: `${url}/11`, date }; },
    columns: ['PELNUMBER', 'PCOMBINED', 'PRESSCITY', 'PDRESSZIP', 'PRTYCLASS', 'Acres', 'gis_acres', 'SAR1_MBOR'],
    least: 90000,
    key: (row) => row.PELNUMBER,
    said: (row) => ({ number: row.PELNUMBER, line: row.PCOMBINED, city: row.PRESSCITY, zip: row.PDRESSZIP, code: row.PRTYCLASS, assessed: row.SAR1_MBOR, acres: row.Acres, drawnAcres: row.gis_acres }),
    facts: { assessed_value: 'SAR1_MBOR', lot_acres: ['Acres', 'gis_acres'], county_use_code: 'PRTYCLASS' },
  }),
  county('26075', 'Jackson County', {
    layer: async () => { const { url, date } = await newestService(JACKSON, (name) => /^TaxParcel_(\d\d)(\d\d)(\d{4})$/.exec(name)?.slice(1).reverse().join('-').replace(/^(\d{4})-(\d\d)-(\d\d)$/, '$1-$3-$2')); return { url: `${url}/0`, date }; },
    asOf: (about, posted) => posted,
    columns: ['Parcels_pnum', 'ParcelMaster_propstreetcombined', 'ParcelMaster_propcity', 'ParcelMaster_propzip', 'ParcelMaster_totalacres', 'Parcels_propclass', 'Parcels_mborass'],
    least: 58000,
    key: (row) => row.Parcels_pnum,
    said: (row) => ({ number: row.Parcels_pnum, line: row.ParcelMaster_propstreetcombined, city: row.ParcelMaster_propcity, zip: row.ParcelMaster_propzip, code: row.Parcels_propclass, assessed: row.Parcels_mborass, acres: row.ParcelMaster_totalacres }),
    facts: { assessed_value: 'Parcels_mborass', lot_acres: 'ParcelMaster_totalacres', county_use_code: 'Parcels_propclass' },
  }),
  county('26045', 'Eaton County', {
    layer: ONLINE('services2.arcgis.com/c9l1e4fKpsCnqD7H', 'Parcels_AGO/FeatureServer/0'),
    columns: ['PARCELID', 'SITEADDRESS', 'CLASSCD', 'CNTASSDVAL', 'Acreage'],
    least: 38000,
    place: eatonPoints,
    key: (row) => row.PARCELID,
    said: (row) => ({ number: row.PARCELID, line: row.SITEADDRESS, code: row.CLASSCD, assessed: row.CNTASSDVAL, drawnAcres: row.Acreage }),
    facts: { assessed_value: 'CNTASSDVAL', lot_acres: 'Acreage', county_use_code: 'CLASSCD' },
  }),
  county('26055', 'Grand Traverse County', {
    layer: 'https://gis.gtcountymi.gov/arcgis/rest/services/Public_Services/Tax_Parcel_Public/FeatureServer/0',
    columns: ['PARCELID', 'SITEADDRESS', 'SITECTSTZP', 'CLASSCD', 'ASSACRES', 'Current_SEV', 'Last_Sale_Price', 'Last_Sale_Date'],
    least: 45000,
    key: (row) => row.PARCELID,
    said: (row) => {
      const [, city, zip] = /^(.*?),? MI,? *(\d{5})?/.exec(row.SITECTSTZP || '') || [];
      return { number: row.PARCELID, line: row.SITEADDRESS, city, zip, code: row.CLASSCD, assessed: row.Current_SEV, acres: row.ASSACRES, sale: { price: row.Last_Sale_Price, date: row.Last_Sale_Date } };
    },
    facts: { assessed_value: 'Current_SEV', lot_acres: 'ASSACRES', county_use_code: 'CLASSCD', sale_price: 'Last_Sale_Price', sale_date: 'Last_Sale_Date' },
  }),
  county('26105', 'Mason County', {
    layer: ONLINE('services6.arcgis.com/eojfSqF7rM94Z7MZ', 'Parcels_2026/FeatureServer/3'),
    columns: ['pnum', 'Propaddr', 'Propertycl', 'Sev', 'Acreage', 'GISAC', 'LatestSale', 'SalePrice', 'Termsofsal'],
    zones: () => censusZones('494', '496'),
    least: 13000,
    key: (row) => row.pnum,
    said: (row) => ({ number: row.pnum, line: row.Propaddr, code: row.Propertycl, assessed: row.Sev, acres: row.Acreage, drawnAcres: row.GISAC, sale: { price: row.SalePrice, date: row.LatestSale, words: [row.Termsofsal] } }),
    facts: { assessed_value: 'Sev', lot_acres: ['Acreage', 'GISAC'], county_use_code: 'Propertycl', sale_price: 'SalePrice', sale_date: 'LatestSale' },
  }),
  county('26127', 'Oceana County', {
    layer: ONLINE('services8.arcgis.com/qB4jROUe2zYBi3yY', 'Parcel_Join_View_Layer/FeatureServer/0'),
    read: { oid: 'ObjectId' },
    columns: ['PIN', 'Prop_Street_Num', 'Property_Pre_Directional', 'Property_Street_Name', 'Property_Street_Suffix', 'Property_City', 'Property_ZIP', 'Acres', 'Current_Mbor_Sev', 'SaleDate', 'SalePrice'],
    least: 13000,
    key: (row) => row.PIN,
    said: (row) => ({ number: row.PIN, line: [row.Prop_Street_Num, row.Property_Pre_Directional, row.Property_Street_Name, row.Property_Street_Suffix].map(word).filter(Boolean).join(' '), city: row.Property_City, zip: row.Property_ZIP, assessed: row.Current_Mbor_Sev, drawnAcres: row.Acres, sale: { price: row.SalePrice, date: row.SaleDate } }),
    facts: { assessed_value: 'Current_Mbor_Sev', lot_acres: 'Acres', sale_price: 'SalePrice', sale_date: 'SaleDate' },
  }),
  county('26133', 'Osceola County', {
    layer: ONLINE('services8.arcgis.com/FmKMwUEmDSC75SQm', 'OsceolaCountyParcels_view20240111/FeatureServer/0'),
    columns: ['PIN', 'PROPADD', 'PROPCITY', 'PROPZIP', 'PROPCLASS', 'SEV', 'BSA_ACRES'],
    least: 10000,
    key: (row) => row.PIN,
    said: (row) => ({ number: row.PIN, line: row.PROPADD, city: row.PROPCITY, zip: row.PROPZIP, use: row.PROPCLASS, assessed: row.SEV, acres: row.BSA_ACRES }),
    facts: { assessed_value: 'SEV', lot_acres: 'BSA_ACRES', land_use: 'PROPCLASS' },
  }),
  county('26031', 'Cheboygan County', {
    layer: ONLINE('services6.arcgis.com/j6ueqNZduqQcCpQQ', 'Relationship_class/FeatureServer/0'),
    columns: ['PARCEL_NO', 'propstreetcombined', 'propcity', 'propzip', 'SEV_2026'],
    areas: '2252',
    least: 13000,
    key: (row) => row.PARCEL_NO,
    said: (row) => ({ number: row.PARCEL_NO, line: row.propstreetcombined, city: row.propcity, zip: row.propzip, assessed: row.SEV_2026, drawnSqft: row.area }),
    facts: { assessed_value: 'SEV_2026', lot_sqft: 'its shape' },
  }),
  county('26063', 'Huron County', {
    layer: ONLINE('services5.arcgis.com/bxGiocAXHsIv3mRb', 'HuronParcels2025/FeatureServer/434'),
    columns: ['PIN', 'STNUM', 'STDIR', 'STNAME', 'STSUFFIX', 'CITY', 'ZIP'],
    areas: '2253',
    slow: true,
    least: 14000,
    key: (row) => row.PIN,
    said: (row) => ({ number: row.PIN, line: [row.STNUM, row.STDIR, row.STNAME, /\b(?:ROAD|STREET|DRIVE|AVENUE|LANE)$/i.test(row.STNAME || '') ? null : row.STSUFFIX].map(word).filter(Boolean).join(' '), city: row.CITY, zip: row.ZIP, drawnSqft: row.area }),
    facts: { lot_sqft: 'its shape' },
  }),
  county('26141', 'Presque Isle County', {
    layer: ONLINE('services8.arcgis.com/RUvpXNNUNSmVfBiQ', 'parcels/FeatureServer/0'),
    columns: ['Parcel_ID', 'PROP_ADDRE', 'ParClass'],
    read: { oid: 'FID' },
    zones: () => censusZones('497'),
    areas: '2251',
    least: 11000,
    key: (row) => row.Parcel_ID,
    said: (row) => ({ number: row.Parcel_ID, line: row.PROP_ADDRE, code: row.ParClass, drawnSqft: row.area }),
    facts: { lot_sqft: 'its shape', county_use_code: 'ParClass' },
  }),
  county('26145', 'Saginaw County', {
    layer: ONLINE('services3.arcgis.com/CmHnqlf5e6ltOCrY', 'County_Parcels/FeatureServer/1'),
    columns: ['PIN', 'propstreetcombined', 'propcity', 'propzip', 'propclass', 'mborsev', 'totalacres'],
    zones: () => censusZones('486', '484', '487', '488'),
    least: 65000,
    key: (row) => row.PIN,
    said: (row) => ({ number: row.PIN, line: row.propstreetcombined, city: row.propcity, zip: row.propzip, code: row.propclass, assessed: row.mborsev, acres: row.totalacres }),
    facts: { assessed_value: 'mborsev', lot_acres: 'totalacres', county_use_code: 'propclass' },
  }),
  county('26027', 'Cass County', {
    layer: ONLINE('services3.arcgis.com/2Pxs2zBdOuEfbewK', 'county_parcels/FeatureServer/0'),
    columns: ['Parcel_Num', 'Number', 'Direction', 'Street', 'AptUnit', 'CurrClass', 'SEV', 'AC', 'SalePrice', 'SaleDate'],
    read: { oid: 'FID' },
    zones: () => censusZones('490', '491', '493'),
    areas: '2253',
    least: 22000,
    key: (row) => row.Parcel_Num,
    // Its Physical, City and Zip hold the owner's mail as often as the property's.
    said: (row) => ({ number: row.Parcel_Num, line: [Number(row.Number) || '', row.Direction, row.Street].map(word).filter(Boolean).join(' '), unit: row.AptUnit, code: row.CurrClass, assessed: Number(String(row.SEV ?? '').replace(/,/g, '')) || null, acres: row.AC, drawnSqft: row.area, sale: { price: row.SalePrice, date: row.SaleDate } }),
    facts: { assessed_value: 'SEV', lot_acres: 'AC', lot_sqft: 'its shape', county_use_code: 'CurrClass', sale_price: 'SalePrice', sale_date: 'SaleDate' },
  }),
  county('26123', 'Newaygo County', {
    layer: ONLINE('services6.arcgis.com/pcT1Mx8rlQHDmzpy', 'PivotPointParcelsNewaygo/FeatureServer/0'),
    columns: ['PIN', 'P_ADDRESS', 'P_CITY', 'P_ZIP', 'CLASS', 'ASSESSED', 'CALC_ACRE'],
    read: { pageSize: 1000 },
    zones: () => censusZones('493', '494', '496'),
    least: 25000,
    key: (row) => row.PIN,
    said: (row) => ({ number: row.PIN, line: row.P_ADDRESS, city: row.P_CITY, zip: row.P_ZIP, code: row.CLASS, assessed: row.ASSESSED, drawnAcres: row.CALC_ACRE }),
    facts: { assessed_value: 'ASSESSED', lot_acres: 'CALC_ACRE', county_use_code: 'CLASS' },
  }),
  county('26023', 'Branch County', {
    layer: ONLINE('services2.arcgis.com/OHynDFZ1SVDsGFwm', 'BranchCountyParcels/FeatureServer/191'),
    columns: ['PARCELID', 'PARCEL_ADD', 'ACREAGE'],
    read: { pageSize: 1000 },
    // Its ZIP is the owner's.
    zones: () => censusZones('490', '492'),
    areas: '2253',
    slow: true,
    least: 11000,
    key: (row) => (/\d/.test(row.PARCELID || '') ? row.PARCELID : null),
    said: (row) => ({ number: row.PARCELID, line: row.PARCEL_ADD, acres: row.ACREAGE, drawnSqft: row.area }),
    facts: { lot_acres: 'ACREAGE', lot_sqft: 'its shape' },
  }),
  county('26019', 'Benzie County', {
    layer: ONLINE('services5.arcgis.com/lcdRo4JSOTVu3FMR', 'Benzie_County_Parcels/FeatureServer/1'),
    columns: ['PNUM', 'PROPSTREET', 'PROPCSZ', 'PROPCLASS'],
    read: { oid: 'FID' },
    zones: () => censusZones('496'),
    areas: '2252',
    least: 11000,
    key: (row) => row.PNUM,
    said: (row) => ({
      number: row.PNUM, line: String(row.PROPSTREET ?? '').replace(/\s*(?:\(.*\)|\*.*|\bTEMP\b.*)\s*$/i, '').replace(/^(\d+ [NSEW])\. /, '$1 '), city: /^\s*([^,]*),/.exec(row.PROPCSZ || '')?.[1], zip: /\b(49\d{3})\b/.exec(row.PROPCSZ || '')?.[1], code: /^\d{3}/.exec(row.PROPCLASS || '')?.[0], drawnSqft: row.area,
    }),
    facts: { lot_sqft: 'its shape', county_use_code: 'PROPCLASS' },
  }),
  county('26057', 'Gratiot County', {
    layer: ONLINE('services.arcgis.com/RukRjumVrIALMGTk', 'Gratiot_Parcels_2024_view_read_only/FeatureServer/1'),
    columns: ['PID', 'PropAddressCombined'],
    zones: () => censusZones('488', '489', '486'),
    areas: '2253',
    slow: true,
    least: 11000,
    key: (row) => (/\d/.test(row.PID || '') ? row.PID : null),
    said: (row) => ({ number: row.PID, line: row.PropAddressCombined, drawnSqft: row.area }),
    facts: { lot_sqft: 'its shape' },
  }),
  county('26047', 'Emmet County', {
    layer: 'https://gis.emmetcounty.org/arcgis/rest/services/ParcelPublicAccess/MapServer/13',
    columns: ['PARCELID', 'SITEADDRESS'],
    read: { pageSize: 1000, outlines: true },
    zones: () => censusZones('497', '496'),
    areas: '2252',
    least: 17000,
    key: (row) => (/\d/.test(row.PARCELID || '') ? row.PARCELID : null),
    // "123 MAIN ST, PETOSKEY, MI, 49770"
    said: (row) => {
      const [line = '', ...rest] = String(row.SITEADDRESS ?? '').split(/,\s*/);
      return { number: row.PARCELID, line, city: rest.length > 1 && !/^MI$/i.test(rest[0]) ? rest[0] : '', zip: /\b(49\d{3})\b/.exec(rest.join(' '))?.[1] || '', drawnSqft: row.area };
    },
    facts: { lot_sqft: 'its shape' },
  }),
  // "BLK" marks a block's number, given where a parcel has none of its own.
  county('26091', 'Lenawee County', {
    layer: ONLINE('services6.arcgis.com/mjEvhc9AE3ceAXtG', 'Lenawee_Parcels_Public/FeatureServer/2'),
    columns: ['TAXID', 'PRADDCOMB', 'PRADDRAPT', 'PRADDRCITY', 'PRADDRZIP', 'ACREREC', 'ACRECALC'],
    read: { oid: 'FID', where: "STATUS = 'Active'" },
    zones: () => censusZones('492', '491', '481', '482'),
    least: 36300,
    key: (row) => row.TAXID,
    said: (row) => ({
      number: row.TAXID, line: /\bBLK\b/i.test(`${row.PRADDCOMB} ${row.PRADDRAPT}`) ? null : row.PRADDCOMB, unit: /^\s*(?:(?:APT|UNIT|LOT|#)\s*)?#?([A-Z]?\d+[A-Z]?|[A-Z])\s*$/i.exec(row.PRADDRAPT || '')?.[1] || '', city: row.PRADDRCITY, zip: row.PRADDRZIP,
      acres: row.ACREREC, drawnAcres: row.ACRECALC,
    }),
    facts: { lot_acres: ['ACREREC', 'ACRECALC'] },
  }),
  // The layer is called 2023's and its newest rows are of October 2024, so its values and sales are too old to show.
  county('26087', 'Lapeer County', {
    layer: ONLINE('services8.arcgis.com/n1QQsnAVBkeegRxs', 'Parcels_2023/FeatureServer/0'), dataset: 'parcels of October 2024',
    columns: ['PID', 'Address', 'Apt', 'City', 'Zip', 'Class', 'MapAcres'],
    read: { oid: 'FID' }, slow: true, asOf: () => '2024-10-23',
    zones: () => censusZones('484', '480', '483', '487'),
    least: 29000,
    key: (row) => row.PID,
    said: (row) => ({ number: row.PID, line: row.Address, unit: row.Apt, city: row.City, zip: row.Zip, code: row.Class, drawnAcres: row.MapAcres }),
    facts: { lot_acres: 'MapAcres', county_use_code: 'Class' },
  }),
  county('26067', 'Ionia County', {
    layer: ONLINE('services9.arcgis.com/i2awudUyJK8gxxEe', 'Ionia_County_Tax_Parcels/FeatureServer/0'), read: { pageSize: 1000 },
    columns: ['CountyParcels_PIN', 'PROPERTYFULLADDR', 'Parcel_Data_PROPERTYCITY', 'Parcel_Data_PROPERTYZIP', 'Acreage'], least: 20000, key: (row) => row.CountyParcels_PIN,
    said: (row) => ({ number: row.CountyParcels_PIN, line: beforeTown(row.PROPERTYFULLADDR, row.Parcel_Data_PROPERTYCITY), city: row.Parcel_Data_PROPERTYCITY, zip: row.Parcel_Data_PROPERTYZIP, acres: row.Acreage }), facts: { lot_acres: 'Acreage' },
  }),
  county('26017', 'Bay County', {
    layer: ONLINE('services9.arcgis.com/VCZSohy9bsHzD6Fq', 'Parcels/FeatureServer/0'), read: { oid: 'FID' },
    columns: ['PARCELID', 'propstreet', 'propcity', 'propzip', 'propclass', 'totalacres', 'mborass', 'lastSaleDa', 'lastSalePr'], least: 40000, key: (row) => row.PARCELID,
    said: (row) => ({ number: row.PARCELID, line: row.propstreet, city: row.propcity, zip: row.propzip, code: row.propclass, assessed: row.mborass, acres: row.totalacres, sale: { price: row.lastSalePr, date: row.lastSaleDa } }),
    facts: { assessed_value: 'mborass', lot_acres: 'totalacres', county_use_code: 'propclass', sale_price: 'lastSalePr', sale_date: 'lastSaleDa' },
  }),
  // Its value is the state equalized one, half of what the home is worth. A "4 MILE RD" is a street's name here, not a unit.
  county('26081', 'Kent County', {
    layer: 'https://gis.kentcountymi.gov/agisprod/rest/services/ParcelsPublicView/FeatureServer/0',
    columns: ['PPN_TEXT', 'PROPERTYADDRESS', 'PROPADDRESSCITY', 'PROPADDRESSSTATE_ZIPCODE', 'PROPERTYCLASS', 'SEVTRIBUNAL1', 'ACREAGE'], least: 196200, key: (row) => row.PPN_TEXT,
    said: (row) => ({ number: row.PPN_TEXT, line: row.PROPERTYADDRESS, city: row.PROPADDRESSCITY, zip: /(\d{5})(?:-?\d{4})?\s*$/.exec(row.PROPADDRESSSTATE_ZIPCODE || '')?.[1] || '', code: row.PROPERTYCLASS, assessed: row.SEVTRIBUNAL1, acres: row.ACREAGE }),
    facts: { assessed_value: 'SEVTRIBUNAL1', lot_acres: 'ACREAGE', county_use_code: 'PROPERTYCLASS' },
  }),
  county('26121', 'Muskegon County', {
    layer: 'https://maps.muskegoncountygis.com/arcgis/rest/services/Layers/Parcels_Base/MapServer/31', read: { pageSize: 1000 },
    columns: ['PIN', 'Property_Address_Combined', 'Property_Address_City', 'Property_Address_ZipCode', 'Property_Class_Code', 'Assessed_Value', 'Acreage_per_Assessor', 'Acreage_per_GIS'], least: 60000, key: (row) => row.PIN,
    said: (row) => ({ number: row.PIN, line: row.Property_Address_Combined, city: row.Property_Address_City, zip: row.Property_Address_ZipCode, code: row.Property_Class_Code, assessed: row.Assessed_Value, acres: row.Acreage_per_Assessor, drawnAcres: row.Acreage_per_GIS }),
    facts: { assessed_value: 'Assessed_Value', lot_acres: ['Acreage_per_Assessor', 'Acreage_per_GIS'], county_use_code: 'Property_Class_Code' },
  }),
  county('26011', 'Arenac County', {
    layer: ONLINE('services8.arcgis.com/SWvtgOskziun2bFF', 'Arenac_Parcels_2026/FeatureServer/34'), zones: () => censusZones('486', '487'),
    columns: ['PID', 'PROPERTY_A', 'PROPCLASS', 'SEV', 'Eq_Acreage', 'GIS_ACREAG'], least: 8800, key: (row) => row.PID,
    said: (row) => ({ number: row.PID, line: String(row.PROPERTY_A ?? '').replace(/\s*\/.*$/, ''), code: row.PROPCLASS, assessed: row.SEV, acres: row.Eq_Acreage, drawnAcres: row.GIS_ACREAG }),
    facts: { assessed_value: 'SEV', lot_acres: ['Eq_Acreage', 'GIS_ACREAG'], county_use_code: 'PROPCLASS' },
  }),
  county('26037', 'Clinton County', {
    layer: ONLINE('services5.arcgis.com/nax8we6GhQgsO77P', 'Clinton_Parcels_2026/FeatureServer/0'), read: { oid: 'FID' },
    columns: ['PELNUMBER', 'PSSNUMBER', 'PDRESSDIR', 'PSSSTREET', 'PRESSCITY', 'PDRESSZIP', 'SLACREAGE', 'ASS', 'PRTYCLASS'], least: 25000, key: (row) => row.PELNUMBER,
    said: (row) => ({ number: row.PELNUMBER, line: [row.PSSNUMBER, row.PDRESSDIR, row.PSSSTREET].map((part) => String(part ?? '').trim()).filter(Boolean).join(' ').replace(/[\s(]+(?:VACANT|PARKING LOT|LAND LOCKED|UNOCC)[\s)]*$/i, ''), city: row.PRESSCITY, zip: row.PDRESSZIP, code: row.PRTYCLASS, assessed: row.ASS, acres: row.SLACREAGE }),
    facts: { assessed_value: 'ASS', lot_acres: 'SLACREAGE', county_use_code: 'PRTYCLASS' },
  }),
  county('26015', 'Barry County', {
    layer: ONLINE('services.arcgis.com/i0SsdDzLI3mLGmPR', 'Parcels2025/FeatureServer/1'), title: 'Data obtained from the Barry County open data portal',
    columns: ['Tparcel', 'prop_street_add', 'property_city', 'property_zip', 'property_unit', 'property_class', 'totalacres', 'last_sale_date', 'last_sale_price'], least: 24000, key: (row) => row.Tparcel,
    said: (row) => ({ number: row.Tparcel, line: String(row.prop_street_add ?? '').replace(/\s*\/.*$/, ''), unit: row.property_unit, city: row.property_city, zip: row.property_zip, code: row.property_class, acres: row.totalacres, sale: { price: row.last_sale_price, date: row.last_sale_date } }),
    facts: { lot_acres: 'totalacres', county_use_code: 'property_class', sale_price: 'last_sale_price', sale_date: 'last_sale_date' },
  }),
]);
