'use strict';
// Nevada counties from the parcels on their own ArcGIS Online accounts, with no limit on use stated on them or on the counties' own pages (all read December 22, 2026). Bedrooms and baths only in Lander. The mailing
// address, the owner and the tax cap, which says who lives in a home they own, are never asked for.
//   White Pine (Ely): the Assessor's facts: year built, living area, stories and assessed value (Nevada assesses at 35% of taxable value)
//   Lincoln (Pioche, Caliente): living area and the last sale. Its value columns don't say what they hold, so none is read
//   Pershing (Lovelock): address, use and lot, and living area for one home in three
//   Nye (Pahrump, Tonopah): the county's parcels on the public map Sidwell hosts on its behalf, "as is" (read December 23, 2026), with use, lot, year built and living area
//   Lander (Battle Mountain, Austin): the parcels of August 2026 that the Assessor's public map draws, "as is" (read December 23, 2026), with use, lot, assessed value, year built, living area, bedrooms, baths and stories
//   Humboldt (Winnemucca): the parcels and address points the Assessor's public map draws, with use and lot (read December 23, 2026)
// Counties in Nevada share one list of use codes; Lincoln's layer gives its words beside them.

const { severalLayers } = require('../lib/one-layer.cjs');
const { mapped } = require('../lib/mapped-layer.cjs');
const { censusZones } = require('../lib/zip-zones.cjs');

/** What Nevada's use code says stands there. */
function nevada(code, unit) {
  const use = Number(code);
  if (use === 200 || use === 201) return ['property', 'house'];
  if (use === 210) return unit ? ['unit', 'condo'] : ['property', 'townhouse'];
  if (use >= 220 && use <= 239) return ['property', 'mobile_home'];
  // Vacant land, a yard, and land with a shed but no home on it.
  if ((use >= 100 && use < 200) || [260, 282, 600, 610, 615, 682, 695].includes(use)) return ['parcel', null];
  if (use === 300 || use === 320) return ['building', 'multi_unit'];
  if (use >= 330 && use < 350) return ['building', 'apartment'];
  // A home with a shop, a shop with a home, and a manufactured home park.
  if ([290, 350, 412, 490].includes(use)) return ['building', null];
  if ((use >= 400 && use < 600) || use === 694 || use >= 700) return ['other', null];
  return ['property', null];
}
const WORDS = { house: 'Single-family home', townhouse: 'Condominium or townhouse', condo: 'Condominium', mobile_home: 'Manufactured home', multi_unit: 'Two to four homes', apartment: 'Apartments' };
const use = (column) => ({
  code: column, kind: { columns: [column], of: (row, unit) => nevada(row[column], unit) },
  words: { columns: [column], of: (row) => { const [kind, home] = nevada(row[column], ''); return WORDS[home] || (kind === 'parcel' ? (/^[26]/.test(row[column]) && ![600, 610].includes(Number(row[column])) ? 'Land with no home on it' : 'Vacant land') : null); } },
});

const HUMBOLDT = 'https://services7.arcgis.com/cbx6hozJyAREK9DB/arcgis/rest/services/';

module.exports = severalLayers('nv-counties', [
  mapped({
    fips: '32033', state: 'NV', name: 'White Pine County', publisher: 'White Pine County', dataset: 'parcels',
    layer: 'https://services9.arcgis.com/ihyPHe2KRRmOsTPa/arcgis/rest/services/TaxParcelJoined_WhitePineNV/FeatureServer/0', zones: () => censusZones('893', '898'), least: 4000,
    number: 'GIS_Parcel_Number', line: { columns: ['TSC_Site_Address'], of: (row) => String(row.TSC_Site_Address ?? '').split(' - ')[0] }, assessed: 'TSC_net_assessed_value', land: 'TSC_land_value', building: 'improv_value', acres: 'TSC_Acreage', drawnAcres: 'GIS_DeedAcres', year: 'year_of_construction', sqft: 'ResSqFt',
    // Some hold the year or the size.
    stories: { columns: ['stories'], of: (row) => (Number(row.stories) <= 4 ? row.stories : null) }, ...use('TSC_Land_Use_Code'),
  }),
  mapped({
    fips: '32017', state: 'NV', name: 'Lincoln County', publisher: 'Lincoln County', dataset: 'tax parcels',
    layer: 'https://services7.arcgis.com/zEd0UM6DWpfqnURg/arcgis/rest/services/Tax_Parcels_WGS84WMAS_Viewer/FeatureServer/0', zones: () => censusZones('890', '893'), least: 2000,
    number: 'APN', line: 'site_addr', acres: 'acreage', sqft: 'bld_heat_area', sale: { price: 'price', date: 'dos' }, ...use('use_cd'),
  }),
  mapped({
    fips: '32027', state: 'NV', name: 'Pershing County', publisher: 'Pershing County', dataset: 'parcels',
    layer: 'https://services9.arcgis.com/qOD0sKAJC4zVpWPR/arcgis/rest/services/Landbase/FeatureServer/5', zones: () => censusZones('894', '898'), least: 2000,
    number: 'APN_NODASH', line: [{ columns: ['Loc1'], of: (row) => (Number(row.Loc1) > 0 ? String(row.Loc1) : '') }, 'Dir', 'street_name'], unit: 'unit', acres: 'py_mapped_acres', sqft: 'ResSqFt', ...use('py_use_code'),
  }),
  mapped({
    fips: '32013', state: 'NV', name: 'Humboldt County', publisher: 'Humboldt County Assessor', dataset: 'parcels and addresses',
    layer: `${HUMBOLDT}SidwellParcels/FeatureServer/0`, read: { oid: 'FID' }, zones: () => censusZones('894', '898'), least: 7200,
    number: 'PIN', drawnAcres: 'PACRES', ...use('YLDUSE'),
    list: { layer: `${HUMBOLDT}HC_Address_Points/FeatureServer/0`, columns: ['Label', 'APT', 'SPACE'], options: { oid: 'FID' }, line: (row) => row.Label, unit: (row) => row.APT || row.SPACE },
  }),
  mapped({
    fips: '32023', state: 'NV', name: 'Nye County', publisher: 'Nye County', dataset: 'parcels',
    layer: 'https://services.arcgis.com/4YineAQdtmx0tv46/arcgis/rest/services/Parcel_Nye/FeatureServer/0', zones: () => censusZones('890', '893', '894'), least: 50600,
    number: 'PARCELID', line: [{ columns: ['Loc1'], of: (row) => (Number(row.Loc1) > 0 ? String(Number(row.Loc1)) : '') }, 'Dir', 'street_name'], unit: 'unit', acres: 'py_mapped_acres', sqft: 'ResSqFt', year: 'year_of_construction', ...use('py_use_code'),
  }),
  mapped({
    fips: '32015', state: 'NV', name: 'Lander County', publisher: 'Lander County Assessor', dataset: 'parcels of August 2026',
    layer: 'https://services.arcgis.com/4YineAQdtmx0tv46/arcgis/rest/services/Parcel_LanderNV/FeatureServer/0', zones: () => censusZones('898', '893', '894'), least: 3200,
    number: 'APN', line: { columns: ['str_num', 'str_predir', 'str_name'], of: (row) => (Number(row.str_num) > 0 && !/^LOT\b/i.test(row.str_name || '') ? [row.str_num, row.str_predir, row.str_name].filter(Boolean).join(' ') : '') }, city: { columns: ['city'], of: (row) => String(row.city ?? '').replace(/ MTN$/, ' MOUNTAIN') },
    assessed: { columns: ['LandValue', 'ImprovementValue'], of: (row) => (Number(row.LandValue) || 0) + (Number(row.ImprovementValue) || 0) || null }, land: 'LandValue', building: 'ImprovementValue', acres: 'TotAcreage', year: 'OrigConstYr', sqft: 'ResSqft', beds: 'F_Beds', baths: 'F_Bath', stories: 'F_Stories', ...use('LandUseCd'),
  }),
]);
