'use strict';
// Michigan counties with a parcel layer of their own on ArcGIS Online or their map server, as each one's Equalization or GIS office posts it (all read December 22, 2026):
//   Kalamazoo, "2025 Tax roll parcels": no terms stated on it. The county's website asks scripts to stay out and isn't read
//   Jackson, the Equalization office's tax parcels, posted again under a new name every few months: no terms stated
//   Eaton, tagged open data, credit "ECGIS": no terms stated
//   Grand Traverse, "intended to be used for public facing web maps and web applications", with the last sale
//   Mason, Oceana, Osceola, Cheboygan, Huron and Presque Isle, each its Equalization office's: no limit on use stated on them or on the county's own pages
// Address, class, assessed value (half of market value by law) and lot. No year built, size, bedrooms or baths. Owner, mailing, taxable value and principal
// residence columns are never asked for.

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
]);
