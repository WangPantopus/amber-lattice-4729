'use strict';
// Kodiak Island Borough, Alaska (Kodiak): the borough's parcels on its own ArcGIS Online account, with its Assessing Department's use and its certified 2025 values, no limit on use stated on them or on the
// borough's own pages (read December 22, 2026). Alaska assesses at full market value. No year built, size, bedrooms or sales. Owner columns and what a home's value is after exemptions are never asked for.

const { severalLayers } = require('../lib/one-layer.cjs');
const { mapped } = require('../lib/mapped-layer.cjs');
const { censusZones } = require('../lib/zip-zones.cjs');

const [YEAR, VALUE] = ['CertifiedRoll2025_Value_Year', (part) => `CertifiedRoll2025_${part}_Value`];
/** VAC (vacant), VAC/ACS (with a shed), RES, SFR, 2FR, ADU, ZLL, RES/BUS, BUS/COMM. */
function kindOf(use, unit) {
  if (/^VAC/.test(use)) return ['parcel', null];
  if (use === 'SFR') return ['property', 'house'];
  if (use === '2FR') return ['building', 'multi_unit'];
  if (/^(?:RES\/ ?BUS|RB)$/.test(use)) return ['building', null];
  return /^(?:BUS|REC)/.test(use) ? ['other', null] : ['property', null];
}
const useOf = (row) => String(row.PACS_Data_Usage ?? '').trim().toUpperCase();

module.exports = severalLayers('ak-kodiak', [
  mapped({
    fips: '02150', state: 'AK', name: 'Kodiak Island Borough', publisher: 'Kodiak Island Borough', dataset: 'parcels',
    layer: 'https://services1.arcgis.com/R5BNizttyFKxRSMm/arcgis/rest/services/KIB_Parcels/FeatureServer/0', zones: () => censusZones('996', '995'), least: 4000,
    number: 'Parcels_prop_id', line: [{ columns: ['PACS_Data_Street_Num'], of: (row) => (/^[1-9]/.test(String(row.PACS_Data_Street_Num ?? '').trim()) ? row.PACS_Data_Street_Num : '') }, 'PACS_Data_Street_Direction', 'PACS_Data_Street_Name'], unit: 'PACS_Data_Unit',
    market: VALUE('Total'), land: VALUE('Land'), building: VALUE('Build'), valueYear: YEAR, acres: 'PACS_Data_Acres', kind: { columns: ['PACS_Data_Usage'], of: (row, unit) => kindOf(useOf(row), unit) },
    words: { columns: ['PACS_Data_Usage'], of: (row) => { const [kind, home] = kindOf(useOf(row), ''); return { house: 'Single-family home', multi_unit: 'Two homes' }[home] || { parcel: 'Vacant land', property: 'Residential' }[kind] || null; } },
  }),
]);
