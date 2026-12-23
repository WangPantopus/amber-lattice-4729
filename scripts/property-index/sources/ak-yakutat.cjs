'use strict';
// City and Borough of Yakutat, Alaska: the borough's own public parcels, posted as public domain (read December 23, 2026), with use, value and lot. Alaska assesses at full market value. No year built, size, bedrooms or
// sales. Its company, city, state and ZIP columns may be the owner's, and its taxable value depends on exemptions: none is asked for.

const { severalLayers } = require('../lib/one-layer.cjs');
const { mapped } = require('../lib/mapped-layer.cjs');
const { censusZones } = require('../lib/zip-zones.cjs');

const USES = { V: ['parcel', null, 'Vacant land'], R: ['property', null, 'Residential'], M: ['property', 'mobile_home', 'Manufactured home'], A: ['building', 'apartment', 'Apartments'] };
/** "R - Residential", "V - Vacant Land" */
const use = (row) => { const said = String(row.Landuse ?? '').trim(); return USES[/^([A-Z]) ?-/.exec(said)?.[1]] || (/^Vacant/i.test(said) ? USES.V : /^Residential/i.test(said) ? USES.R : said ? ['other', null, null] : ['property', null, null]); };

module.exports = severalLayers('ak-yakutat', [
  mapped({
    fips: '02282', state: 'AK', name: 'Yakutat City and Borough', publisher: 'City and Borough of Yakutat', dataset: 'tax parcels',
    layer: 'https://services2.arcgis.com/gRKiTtxkoTx0gERB/arcgis/rest/services/ParcelsOnline/FeatureServer/0', read: { pageSize: 1000 }, zones: () => censusZones('996', '995'), least: 400,
    // Two numbers before a street are one lot's two houses: "123, 125 MAIN ST" is looked for by the first.
    number: 'ParcelID', line: { columns: ['PhysicalAddress'], of: (row) => String(row.PhysicalAddress ?? '').replace(/^\s*(\d+),\s*\d+ (?=[A-Z])/i, '$1 ') },
    market: 'TotalValue', land: 'LandValue', building: 'ImprovedValue', valueYear: 'TaxYear', drawnAcres: 'GISAcres',
    kind: { columns: ['Landuse'], of: (row) => use(row).slice(0, 2) }, words: { columns: ['Landuse'], of: (row) => use(row)[2] },
  }),
]);
