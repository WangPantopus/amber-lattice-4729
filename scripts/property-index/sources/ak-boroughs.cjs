'use strict';
// Alaska boroughs whose own maps have an address, a value and a lot (read December 23, 2026). Alaska assesses at full market value. Both ask whoever uses their data to answer for claims that come of it, which the
// founder accepted.
//   Kenai Peninsula (Kenai, Soldotna, Homer, Seward): the borough's "redacted" parcels, with what each is used as. No year, size or sales
//   Juneau: the parcels of the borough's public viewer, with year built and living area
// Owner, attention and mailing columns are never asked for, nor the taxable or exempt value.

const { severalLayers } = require('../lib/one-layer.cjs');
const { mapped } = require('../lib/mapped-layer.cjs');
const { censusZones } = require('../lib/zip-zones.cjs');

/** Kenai's uses, by number: 100, 105 and 190 land and sheds, 110 a house, 112 two to four homes, 120 and 122 cabins, 130 and 132 manufactured homes, 140 a condominium, 310 apartments. */
const KENAI = {
  100: ['parcel', null, 'Vacant land'], 105: ['parcel', null, 'Land with improvements'], 190: ['parcel', null, 'Land with an outbuilding'], 110: ['property', 'house', 'Single-family home'], 112: ['building', 'multi_unit', 'Two to four homes'], 120: ['property', 'house', 'Cabin'],
  122: ['building', 'multi_unit', 'Two to four cabins'], 130: ['property', 'mobile_home', 'Manufactured home'], 132: ['building', 'multi_unit', 'Two to four manufactured homes'], 140: ['property', null, 'Condominium'], 310: ['building', 'apartment', 'Apartments'], 600: ['parcel', null, 'Vacant land'],
  610: ['property', null, 'Residential'], 620: ['property', null, 'Cabin'],
};
const kenai = (row) => { const [code] = /^\d{3}/.exec(String(row.USAGE_ASSESS ?? '').trim()) || []; return KENAI[code] || [code ? 'other' : 'property', null, null]; };
/** "123 MAIN ST, 125 MAIN ST": each address of a parcel that has several, and none where it says NONE. */
const several = (column, mark) => ({ columns: [column], of: (row) => String(row[column] ?? '').split(mark).map((text) => text.replace(/\s+/g, ' ').trim()).filter((text) => /^\d/.test(text)) });
const amount = (column) => ({ columns: [column], of: (row) => Number(String(row[column] ?? '').replace(/[$,\s]/g, '')) || null });

module.exports = severalLayers('ak-boroughs', [
  mapped({
    fips: '02122', state: 'AK', name: 'Kenai Peninsula Borough', publisher: 'Kenai Peninsula Borough', dataset: 'parcels',
    layer: 'https://services.arcgis.com/ba4DH9pIcqkXJVfl/arcgis/rest/services/Redacted_Parcels_view/FeatureServer/0', zones: () => censusZones('995', '996'), least: 38800,
    number: 'PARCEL_ID', lines: several('PHYSICAL_ADDRESSES', ','), acres: 'ACREAGE', market: 'ASSESSED_VALUE', land: 'LAND_VALUE', building: 'IMPROVEMENT_VALUE',
    kind: { columns: ['USAGE_ASSESS'], of: (row) => kenai(row).slice(0, 2) }, words: { columns: ['USAGE_ASSESS'], of: (row) => kenai(row)[2] },
  }),
  mapped({
    fips: '02110', state: 'AK', name: 'Juneau City and Borough', publisher: 'City and Borough of Juneau', dataset: 'parcels of the public parcel viewer',
    layer: 'https://services6.arcgis.com/BWss3QchpgiQNW02/arcgis/rest/services/Temp_Parcel_Viewer_WFL1/FeatureServer/1', zones: () => censusZones('998'), least: 11200,
    number: 'tax_id', lines: several('site_addrs', ';'), acres: amount('prc_acres'), year: amount('AE_YRBUILT'), sqft: amount('AE_LIVAREA'), market: amount('AE_CAMAVAL'), land: amount('AE_LANDVAL'), building: amount('AE_BLDGVAL'), valueYear: amount('AE_TAXYR'),
  }),
]);
