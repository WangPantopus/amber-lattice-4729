'use strict';
// Michigan counties with a parcel layer of their own on ArcGIS Online or their map server, as each one's Equalization or GIS office posts it (all read December 22, 2026):
//   Kalamazoo, "2025 Tax roll parcels": no terms stated on it. The county's website asks scripts to stay out and isn't read
//   Jackson, the Equalization office's tax parcels, posted again under a new name every few months: no terms stated
//   Eaton, tagged open data, credit "ECGIS": no terms stated
//   Grand Traverse, "intended to be used for public facing web maps and web applications", with the last sale
// Address, class, assessed value (half of market value by law) and lot. No year built, size, bedrooms or baths. Owner, mailing, taxable value and principal
// residence columns are never asked for.

const path = require('node:path');
const { layerRows, newestService, cached } = require('../lib/services.cjs');
const { zipCode, streetParts } = require('../lib/addresses.cjs');
const { word } = require('../lib/values.cjs');
const { severalLayers, homeRecord } = require('../lib/one-layer.cjs');
const { michigan, michiganWords } = require('../lib/state-classes.cjs');

const ONLINE = (account, name) => `https://${account}/arcgis/rest/services/${name}`;
const JACKSON = 'https://services2.arcgis.com/aL7oFTnnlZAfBpP1/arcgis/rest/services';
const KALAMAZOO = 'https://services3.arcgis.com/RGltUbqpl4h9E3Qh/arcgis/rest/services';
const EATON_POINTS = ONLINE('services2.arcgis.com/c9l1e4fKpsCnqD7H', 'Eaton_County_Site_Address_Points/FeatureServer/0');

const county = (fips, name, { said, ...rest }) => ({
  fips, state: 'MI', name, publisher: name, dataset: 'tax parcels', ...rest,
  record: (row, { today, pieces }) => {
    const { code, drawnAcres, ...own } = said(row);
    return homeRecord({ fips, county: name, kind: (unit) => michigan(code, unit), code, words: michiganWords(code), shared: Number(code) === 407, drawnAcres: pieces === 1 ? drawnAcres : null, ...own }, today);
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
]);
