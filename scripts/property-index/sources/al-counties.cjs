'use strict';
// Alabama counties with an open parcel layer (both read December 22, 2026):
//   Madison (Huntsville), the whole county's parcels for tax year 2026 as the City of Madison's map server gives them: no terms stated by the city; the county's website turns
//     scripts away, and the Internet Archive's copy of it shows none either
//   Lee (Auburn, Opelika), the County Commission's GIS office: "does not represent legally recorded maps or surveys", with no limit on use
// Address, appraised (market) value, lot measured from the parcel map and, in Lee, the last sale. No year built, size or rooms, and what a parcel is used for isn't said: a parcel with a
// building is a property whose kind isn't known. Owner, mailing, exemption and assessed value columns are never asked for: the last says who lives in their own home.

const { severalLayers, homeRecord } = require('../lib/one-layer.cjs');
const { censusZones } = require('../lib/zip-zones.cjs');

const kindOf = (building) => (building > 0 ? ['property', null] : ['parcel', null]);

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
]);
