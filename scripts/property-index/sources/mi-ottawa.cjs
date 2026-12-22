'use strict';
// Ottawa County, Michigan (Holland, Grand Haven): the county GIS office's public parcels and its arm's length sales. Its license lets anyone copy, publish and
// build on them, commercial products included, with the credit in `dataset`, a word that they were changed, and the date they were read; scripts are
// asked not to strain its servers, so each layer is read once a build, a page at a time (read December 22, 2026). The assessed value is half of market
// value by law. No year built, size, bedrooms or baths. Owner, mailing, taxable value and principal residence columns are never asked for.

const path = require('node:path');
const { layerRows, cached } = require('../lib/services.cjs');
const { isoDate } = require('../lib/addresses.cjs');
const { isHomeSale } = require('../lib/sales.cjs');
const { oneLayer, homeRecord } = require('../lib/one-layer.cjs');

const [FIPS, COUNTY] = ['26139', 'Ottawa County'];
const SALES = 'https://services2.arcgis.com/ixRLoNIl4gmM9jgg/arcgis/rest/services/Ottawa_County_Arms_Length_Sales/FeatureServer/0';

/** Each parcel's newest arm's length sale that covered no other parcel. */
async function addSales(records, { work, today }) {
  const newest = new Map();
  for await (const row of cached(path.join(work, 'mi-ottawa', 'sales.jsonl.gz'), () => layerRows(SALES, ['FinalPIN', 'saleprice', 'saledate', 'instr', 'liberpage', 'otherparcelsinsaleflag']))) {
    const day = isoDate(row.saledate);
    if (day && day <= today && day > (newest.get(row.FinalPIN)?.day || '')) newest.set(row.FinalPIN, { day, row });
  }
  for (const { facts } of records) {
    const { day, row } = newest.get(facts.parcel_number) || {};
    if (row && !row.otherparcelsinsaleflag && !/^(?:QC|AFF)$/.test(row.instr) && isHomeSale(row.saleprice)) Object.assign(facts, { sale_price: Number(row.saleprice), sale_date: day, sale_document: String(row.liberpage).trim(), sale_market: true });
  }
}

// The state's property classes: 401 a home, 402 a vacant lot, 407 a residential condominium, 101 and 102 farms with and without buildings.
function kindOf(code, unit) {
  if (code === '401' || code === '403') return ['property', 'house'];
  if (code === '407') return unit ? ['unit', 'condo'] : ['property', 'townhouse'];
  if (code === '101') return ['property', null];
  return code === '402' || code === '102' ? ['parcel', null] : ['other', null];
}

const SQUARE_METERS_AN_ACRE = 4046.86;
/** The stated area, in acres. Three quarters of the parcels state it in square meters: the map's own measure tells which. */
function acresOf({ StatedArea, Acreage }) {
  const [stated, drawn] = [Number(StatedArea), Number(Acreage)];
  if (!(stated > 0 && drawn > 0)) return null;
  const acres = stated / drawn > 100 ? stated / SQUARE_METERS_AN_ACRE : stated;
  return acres / drawn > 0.5 && acres / drawn < 2 ? acres : null;
}

module.exports = oneLayer({
  fips: FIPS, state: 'MI', name: COUNTY, publisher: COUNTY, dataset: 'parcels and sales; data provided by Ottawa County, Michigan (Geospatial Insights & Solutions), selected and combined by Pantopus', source: 'mi-ottawa',
  layer: 'https://gis.miottawa.org/arcgis/rest/services/HostedServices/ParcelsPublic/FeatureServer/0',
  columns: ['FinalPIN', 'IsCondo', 'PropertyAddress', 'UnitOrApt', 'PropertyCity', 'PropertyZip', 'PropertyClass', 'SEVValue', 'StatedArea', 'Acreage'],
  least: 90000,
  key: (row) => row.FinalPIN,
  record: (row, { today, pieces }) => {
    // The unit column also holds notes: "(VAC)", "GARAGE", "(pvt)".
    const unit = /^(?:#|UNIT|APT)?\.? *([A-Z]?-?\d+[A-Z]?|[A-Z])$/i.exec(String(row.UnitOrApt || '').trim())?.[1];
    const code = String(row.PropertyClass || '').trim();
    const [kind, home] = kindOf(code);
    return homeRecord({
      fips: FIPS, county: COUNTY, number: row.FinalPIN, line: row.PropertyAddress, unit, city: row.PropertyCity, zip: row.PropertyZip, kind: (own) => kindOf(code, own), words: { house: 'Single-family home', townhouse: 'Condominium' }[home] || (kind === 'parcel' ? 'Vacant land' : null), code,
      assessed: row.SEVValue, acres: acresOf(row), drawnAcres: pieces === 1 ? row.Acreage : null, shared: code === '407',
    }, today);
  },
  finish: addSales,
  facts: { assessed_value: 'SEVValue', lot_acres: ['StatedArea', 'Acreage'], county_use_code: 'PropertyClass', sale_price: 'saleprice', sale_date: 'saledate' },
});
