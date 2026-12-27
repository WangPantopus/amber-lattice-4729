'use strict';
// Kauai County, Hawaii: the parcels of the county's property tax data for 2026, made "for use in the public web app", and its site addresses (read December 23, 2026), with market value, address and lot. The county asks
// whoever uses them to answer for claims that come of it, which the founder accepted. Each address goes to the parcel it stands on: a condominium's units lie on one another and aren't told apart. The tax class says
// whether an owner lives there, and the taxable value whether there's an exemption: neither is asked for. The county's own layer of buildings, with bedrooms and size, is "limited to internal and partner official use"
// and isn't read.

const { severalLayers } = require('../lib/one-layer.cjs');
const { mapped, withoutUnit } = require('../lib/mapped-layer.cjs');
const { censusZones } = require('../lib/zip-zones.cjs');

const KAUAI = 'https://services1.arcgis.com/0DaVqrPt2eyXUS9g/arcgis/rest/services/';

module.exports = severalLayers('hi-kauai', [
  mapped({
    fips: '15007', state: 'HI', name: 'Kauai County', publisher: 'County of Kauai', dataset: 'property tax parcels for 2026 and site addresses',
    layer: `${KAUAI}TY26_PropertyTaxData/FeatureServer/0`, zones: () => censusZones('967'), asOf: () => '2026-02-11', least: 25000,
    number: 'PARTXT', acres: 'TAXACRES', market: 'MODTOT',
    list: { layer: `${KAUAI}SiteAddressPoint/FeatureServer/0`, columns: ['fulladdr', 'unitid'], line: (row) => withoutUnit(row.fulladdr, row.unitid), unit: (row) => row.unitid, options: { oid: 'FID' } },
  }),
]);
