'use strict';
// The City of St. Louis, Missouri (a city that is its own county): the Assessor's parcels, from the public map service its open data portal lists among the "Parcel Data" files, and the
// portal's yearly property sales. The portal's datasets are given "free of charge", "to assist developers, civic groups, and public interests", with no warranty and no limit on use (its terms
// of use for public datasets, read December 23, 2026 in the Internet Archive's copy of June 2025). A line on the Planning Agency's site against passing on what's on "the map pages" is
// about its own drawn maps, none of which is read.
// Address, unit, use, year built, the Assessor's appraised values, lot, and the last sale; the building's total area for homes sold since 2009, which is where the city gives it (its other
// area column is the ground floor's). No bedrooms or baths. The layer's owner, mailing, tax bill and tax balance columns, and the one that says whether an owner lives there, are never asked for.

const path = require('node:path');
const { oneLayer, homeRecord } = require('../lib/one-layer.cjs');
const { download, zipMembers, zipTable } = require('../lib/tables.cjs');
const { positive, word } = require('../lib/values.cjs');
const { log } = require('../lib/log.cjs');

const SALES = 'https://static.stlouis-mo.gov/open-data/ASSESSOR/sales_history.zip';
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** "Mon Jan 05 2026 00:00:00 GMT-0600 (Central Standard Time)" as 2026-01-05. */
function dayOf(text) {
  const [, month, day, year] = /^\w{3} (\w{3}) (\d\d) (\d{4})\b/.exec(text || '') || [];
  return MONTHS.includes(month) ? `${year}-${String(MONTHS.indexOf(month) + 1).padStart(2, '0')}-${day}` : null;
}

// The city's use codes (its open data portal's "Assessor Land Use" list): a short-term rental is the kind of home its last two digits say.
function kindOf(code, worth, unit) {
  const use = String(code ?? '');
  if (/^10[019]?0$|^1015$/.test(use)) return use === '1000' ? ['property', null, null] : [worth >= 20000 ? 'property' : 'parcel', null, null];
  if (/^1[13]1[45]$/.test(use)) return unit ? ['unit', 'condo', 'Condominium'] : ['property', null, 'Condominium'];
  if (/^1[13]10$/.test(use)) return ['property', 'house', 'Single-family home'];
  if (use === '1111') return ['property', 'townhouse', 'Townhouse'];
  if (/^1[13]2[02]$/.test(use)) return ['building', 'multi_unit', 'Two-family home'];
  if (/^1[13]30$/.test(use)) return ['building', 'multi_unit', 'Three-family home'];
  if (/^1[13]40$/.test(use)) return ['building', 'multi_unit', 'Four-family home'];
  if (/^1[13](?:[5678]0|85|90)$/.test(use)) return ['building', 'apartment', 'Apartments'];
  // Several houses on a parcel, homes over shops, and homes under a program for people of small means, which isn't said.
  if (/^11(?:00|18|2[13-9]|3[1-9]|45|55)$|^1017$|^1307$/.test(use)) return ['property', null, null];
  return use ? ['other', null, null] : [worth >= 20000 ? 'property' : 'parcel', null, null];
}

// Each parcel's total building area and its open-market sales, by parcel number.
const sold = new Map();
module.exports = oneLayer({
  fips: '29510', state: 'MO', name: 'St. Louis City', publisher: 'City of St. Louis Assessor', dataset: 'parcels', source: 'mo-st-louis-city',
  layer: 'https://maps8.stlouis-mo.gov/arcgis/rest/services/ASSESSOR/Assessor_Public_Parcels/MapServer/11',
  columns: ['ParcelId', 'LowAddrNum', 'LowAddrSuf', 'StPreDir', 'StName', 'StType', 'StSufDir', 'StdUnitNum', 'ZIP', 'AsrLandUse1', 'LandArea', 'SQFT', 'AprLand', 'AprResImprove', 'AprComImprove', 'AprAgrImprove', 'FirstYearBuilt', 'NbrOfBldgsRes', 'ResSalePrice', 'ResSaleDate'],
  least: 110000,
  before: async (work) => {
    const zip = path.join(work, 'mo-st-louis-city', 'sales.zip');
    download(SALES, zip);
    let rows = 0;
    for (const member of zipMembers(zip).filter((name) => /public-sales-history-\d{4}\.csv$/.test(name)).sort()) {
      for await (const row of zipTable(zip, member, ['ParcelNumber', 'SalesDate', 'SalesTransactionType', 'TotalArea'], { encoding: 'utf8' })) {
        const number = row.ParcelNumber.replace(/\D/g, '');
        if (!number) continue;
        rows += 1;
        if (!sold.has(number)) sold.set(number, { area: null, open: new Set() });
        const held = sold.get(number);
        // The files run from the oldest year, so the newest area stands.
        held.area = positive(row.TotalArea) || held.area;
        if (/arms? length/i.test(row.SalesTransactionType)) held.open.add(dayOf(row.SalesDate));
      }
    }
    log(`St. Louis: ${rows} sales of ${sold.size} parcels`);
    if (sold.size < 50000) throw new Error('St. Louis\'s sales are no longer all there');
  },
  key: (row) => row.ParcelId,
  record: (row, { today }) => {
    const building = ['AprResImprove', 'AprComImprove', 'AprAgrImprove'].reduce((total, name) => total + (positive(row[name]) || 0), 0);
    const total = (positive(row.AprLand) || 0) + building;
    const kind = (unit) => kindOf(row.AsrLandUse1, building, unit);
    const [what, , words] = kind(word(row.StdUnitNum));
    const held = sold.get(String(row.ParcelId).trim());
    const one = !(row.NbrOfBldgsRes > 1);
    const date = row.ResSaleDate ? new Date(row.ResSaleDate).toISOString().slice(0, 10) : null;
    // Its lanes are "LA", and a letter after the number is the building's.
    const line = [`${row.LowAddrNum || ''}${word(row.LowAddrSuf) || ''}`, row.StPreDir, row.StName, String(row.StType || '').replace(/^LA$/, 'LN'), row.StSufDir].map(word).filter(Boolean).join(' ');
    return homeRecord({
      fips: '29510', county: 'St. Louis City', number: String(row.ParcelId).trim(), line, unit: word(row.StdUnitNum), city: 'SAINT LOUIS', zip: row.ZIP, kind: (unit) => kind(unit).slice(0, 2), words: what === 'parcel' ? 'Vacant land' : words,
      year: one ? row.FirstYearBuilt : null, sqft: one ? held?.area : null,
      // A condominium's row says 0 or 1: the city keeps its value on another account.
      ...(total >= 100 ? { market: total, land: row.AprLand, building } : { market: null }),
      sqftLot: row.LandArea, drawnSqft: row.SQFT, sale: { price: row.ResSalePrice, date, market: Boolean(date && held?.open.has(date)) },
    }, today);
  },
  facts: {
    year_built: 'FirstYearBuilt', living_sqft: 'TotalArea', gross_sqft: 'TotalArea', market_value: ['AprLand', 'AprResImprove', 'AprComImprove', 'AprAgrImprove'], market_land_value: 'AprLand', market_building_value: ['AprResImprove', 'AprComImprove', 'AprAgrImprove'], lot_sqft: ['LandArea', 'SQFT'],
    land_use: 'AsrLandUse1', sale_price: 'ResSalePrice', sale_date: 'ResSaleDate',
  },
});
