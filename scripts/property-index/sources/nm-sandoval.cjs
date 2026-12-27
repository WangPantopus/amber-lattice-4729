'use strict';
// Sandoval County, New Mexico (Rio Rancho, Bernalillo, Corrales): the Assessor's parcels on the county's ArcGIS Online, "for reference use only" (read December 22, 2026). An address on
// four parcels in ten, most of the rest being Rio Rancho's empty lots, and the lot's acres as the plat writes them. No values, year built, size, bedrooms or sales, and
// New Mexico keeps sale prices private. The layer has no ZIPs, so each comes from where the parcel is. Its owner list is never asked for.

const { oneLayer, homeRecord } = require('../lib/one-layer.cjs');
const { censusZones } = require('../lib/zip-zones.cjs');

const [FIPS, COUNTY] = ['35043', 'Sandoval County'];

module.exports = oneLayer({
  fips: FIPS, state: 'NM', name: COUNTY, publisher: 'Sandoval County Assessor', dataset: 'parcels', source: 'nm-sandoval',
  layer: 'https://services3.arcgis.com/CkhxOCyQmitz4nLa/arcgis/rest/services/Sandoval_County_Parcels/FeatureServer/0',
  columns: ['Account_No', 'Situs', 'Acrage'],
  read: { oid: 'FID', pageSize: 1000 },
  zones: () => censusZones('870', '871'),
  least: 48000,
  key: (row) => row.Account_No,
  record: (row, { today }) => homeRecord({
    fips: FIPS, county: COUNTY, number: row.Account_No, line: row.Situs, kind: () => ['property', null], acres: /^([\d.]+) ac$/.exec(String(row.Acrage || '').trim())?.[1],
  }, today),
  facts: { lot_acres: 'Acrage' },
});
