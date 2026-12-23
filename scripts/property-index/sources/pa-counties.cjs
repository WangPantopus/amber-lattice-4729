'use strict';
// Pennsylvania counties with an open parcel layer of their own (all read December 22, 2026):
//   Lackawanna (Scranton), its own map server: no terms stated on it, and the county site's terms page is blank
//   Northumberland (Sunbury, Shamokin), "County-wide address and parcel data" for tax year 2027: no terms stated; the county's websites ask scripts to stay out and aren't read
//   Bedford: the county's parcels on its ArcGIS Online, no terms stated there or on the county's GIS and assessment pages, with year built, living area and the last sale
// Address, kind (Northumberland), the assessment of each county's old base year, lot, and Northumberland's and Bedford's last sales. No rooms, and year and size only in Bedford. ZIPs come from the Census
// Bureau's ZIP areas. Owner, billing, residency and exemption columns are never asked for.

const { word } = require('../lib/values.cjs');
const { severalLayers, homeRecord } = require('../lib/one-layer.cjs');
const { censusZones } = require('../lib/zip-zones.cjs');
const { mapped } = require('../lib/mapped-layer.cjs');
const { positive } = require('../lib/values.cjs');

/** A year in two columns, its century ("20") and the rest ("7"). */
const wholeYear = (century, year) => (positive(century) ? `${century}${String(year ?? '').padStart(2, '0')}` : String(year ?? ''));

const number = (text) => Number(String(text ?? '').replace(/[$,\s]/g, '')) || null;

// "123 MAIN ST L 12 SCRANTON PA 18503": the lot on its plat and the town after a street, which its columns say too.
const LOT = /\s+(?:W?L-?\s?\d|WD\s?\d|REAR\b).*$/;
const TOWNS = ['SCRANTON', 'DUNMORE', 'CARBONDALE', 'OLD FORGE', 'S ABINGTON', 'SOUTH ABINGTON', 'ARCHBALD', 'SCOTT', 'DICKSON CITY', 'JEFFERSON', 'MOOSIC', 'JESSUP', 'CLARKS SUMMIT', 'CLARKS GREEN', 'OLYPHANT', 'TAYLOR', 'THROOP', 'BLAKELY', 'PECKVILLE', 'FELL', 'SIMPSON', 'NEWTON',
  'GREENFIELD', 'CLIFTON', 'SPRING BROOK', 'COVINGTON', 'ROARING BROOK', 'MAYFIELD', 'MADISON', 'JERMYN', 'RANSOM', 'DALTON', 'THORNHURST', 'BENTON', 'MOSCOW', 'VANDLING', 'WAVERLY', 'GLENBURN', 'LA PLUME', 'LAPLUME', 'N ABINGTON', 'NORTH ABINGTON', 'W ABINGTON', 'WEST ABINGTON', 'ELMHURST', 'CHINCHILLA', 'FACTORYVILLE', 'GOULDSBORO', 'LEHIGH', 'CARBONDALE'];
const TOWN = new RegExp(`\\s+(?:${TOWNS.join('|')})(?:\\s+(?:CITY|TWP|TOWNSHIP|BOROUGH|BORO))?$`);
function lackawannaLine(location) {
  const [, text, zip] = /^(.*?)(?:\s+PA(?:\s+(\d{5}))?)?$/.exec(String(location || '').toUpperCase().replace(/\s+/g, ' ').trim());
  return { line: text.replace(LOT, '').replace(TOWN, '').replace(LOT, ''), zip };
}

module.exports = severalLayers('pa-counties', [
  {
    fips: '42069', state: 'PA', name: 'Lackawanna County', publisher: 'Lackawanna County', dataset: 'parcels',
    layer: 'https://gis.lackawannacounty.org/arcgis/rest/services/GISViewer/LandRecords/MapServer/85',
    columns: ['ParcelPIN', 'DwellingCode', 'LOCATION', 'Municipality', 'LandValue', 'ImprovedValue', 'TotalValue', 'ASSESSEDACRES'],
    // The server works no middles out.
    read: { outlines: true },
    zones: () => censusZones('184', '185', '186'),
    least: 70000,
    key: (row) => row.ParcelPIN,
    record: (row, { today }) => {
      // The dwelling codes have no list: nearly every home has 007 or 008, and the rest cover shops, cabins and more, so what stands there isn't said, but for those that are words
      // (GOV, CNT, MUN, STT and OTE, which no tax is paid on).
      const [code, building] = [word(row.DwellingCode), number(row.ImprovedValue)];
      const kind = [!building ? 'parcel' : /^(?:GOV|CNT|MUN|STT|OTE)$/.test(code || '') ? 'other' : 'property', null];
      const { line, zip } = lackawannaLine(row.LOCATION);
      return homeRecord({
        fips: '42069', county: 'Lackawanna County', number: row.ParcelPIN, line, zip, city: String(row.Municipality || '').replace(/ City$/i, (city) => (/dickson/i.test(row.Municipality) ? city : '')), kind: () => kind, words: !building ? 'Vacant land' : /^00[78]$/.test(code || '') ? 'Residential' : null,
        assessed: number(row.TotalValue), land: number(row.LandValue), building, acres: row.ASSESSEDACRES,
      }, today);
    },
    facts: { assessed_value: 'TotalValue', assessed_land_value: 'LandValue', assessed_building_value: 'ImprovedValue', lot_acres: 'ASSESSEDACRES' },
  },
  {
    fips: '42097', state: 'PA', name: 'Northumberland County', publisher: 'Northumberland County', dataset: 'parcels',
    layer: 'https://services5.arcgis.com/UJc8Z3gzSlWf0msD/arcgis/rest/services/NC_Parcels_2027/FeatureServer/2',
    columns: ['PIN', 'TYPE_LAND_USE', 'LAND_CATEGORY', 'LOCATION', 'DEED_ACRES', 'LAND_ASSESSED_VALUE', 'BLDG_ASSESSED_VALUE', 'TOTAL_ASSESSED_VALUE', 'SALE_DATE', 'SALE_PRICE'],
    zones: () => censusZones('170', '177', '178'),
    // Its state plane system is drawn in feet.
    areas: '2271',
    least: 33000,
    key: (row) => row.PIN,
    record: (row, { today }) => {
      const use = String(row.TYPE_LAND_USE || '').trim()[0];
      const built = row.BLDG_ASSESSED_VALUE > 0;
      const kind = { R: built ? ['property', null] : ['parcel', null], T: ['property', 'mobile_home'], A: built ? ['property', null] : ['parcel', null], V: ['parcel', null] }[use] || ['other', null];
      return homeRecord({
        fips: '42097', county: 'Northumberland County', number: row.PIN, line: row.LOCATION, kind: () => kind, words: use === 'E' ? null : { R: 'Residential', T: 'Mobile home', A: 'Agriculture', V: 'Vacant', C: 'Commercial', I: 'Industrial' }[use],
        assessed: row.TOTAL_ASSESSED_VALUE, land: row.LAND_ASSESSED_VALUE, building: row.BLDG_ASSESSED_VALUE, acres: row.DEED_ACRES, drawnSqft: row.area, sale: { price: number(row.SALE_PRICE), date: row.SALE_DATE },
      }, today);
    },
    facts: { assessed_value: 'TOTAL_ASSESSED_VALUE', assessed_land_value: 'LAND_ASSESSED_VALUE', assessed_building_value: 'BLDG_ASSESSED_VALUE', lot_acres: 'DEED_ACRES', sale_price: 'SALE_PRICE', sale_date: 'SALE_DATE' },
  },
  mapped({
    fips: '42009', state: 'PA', name: 'Bedford County', publisher: 'Bedford County', dataset: 'parcels',
    layer: 'https://services2.arcgis.com/tXFMtuwRfEDEFdnG/arcgis/rest/services/April2023Parcels/FeatureServer/0', read: { oid: 'FID' }, zones: () => censusZones('155', '166', '156'), least: 5000,
    number: 'taxidnum', line: 'SITUS_DESC', assessed: 'TOT_VAL', land: 'LAND_VAL', building: 'IMPROV_VAL', acres: 'ACRES', year: { columns: ['CENTURY_BU', 'YEAR_BUILT'], of: (row) => wholeYear(row.CENTURY_BU, row.YEAR_BUILT) }, sqft: 'GROSS_LIVI',
    sale: { price: 'SALE_AMT', date: { columns: ['SALE_CENTU', 'SALE_YEAR', 'SALE_MTH', 'SALE_DAY'], of: (row) => {
      const year = wholeYear(row.SALE_CENTU, row.SALE_YEAR);
      return /^(?:19|20)\d\d$/.test(year) && positive(row.SALE_MTH) ? `${year}-${String(row.SALE_MTH).padStart(2, '0')}-${String(positive(row.SALE_DAY) || 1).padStart(2, '0')}` : null;
    } } },
  }),
]);
