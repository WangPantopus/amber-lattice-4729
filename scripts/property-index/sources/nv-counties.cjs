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
// Read December 23, 2026:
//   Lyon (Fernley, Dayton, Yerington): the county's own map server, "accessible by the public", with year built, bedrooms, baths, assessed value, use and lot. Columns on tax caps, exemptions and net value are never asked for
//   Carson City: the city's own map server, with address, use, assessed value, year built, living area and lot. Its terms ask whoever uses the data to answer for claims, which the founder accepted that day. A layer there that sets owners beside addresses isn't read

//   Storey (Virginia City): the Assessor's parcels as the county's mapping contractor posts them for its photo viewer, no terms stated (read December 23, 2026), with use, living area and lot. Its value columns don't say whether they
//     hold the taxable value or the assessed one, so none is read

const path = require('node:path');
const { severalLayers } = require('../lib/one-layer.cjs');
const { mapped } = require('../lib/mapped-layer.cjs');
const { censusZones } = require('../lib/zip-zones.cjs');
const { layerRows, cached } = require('../lib/services.cjs');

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

const CARSON = 'https://portal.carsoncity.gov/server/rest/services/';
// Carson City's address, use and assessed value, by parcel: they're on layers of their own, whose shapes are drawn in the wrong place, so the open data's parcels give the shape. The value is the newest year's open roll.
const carson = new Map();
async function carsonTables(work) {
  carson.clear();
  const table = (name, layer, columns, options) => cached(path.join(work, 'nv-counties', '32510', `${name}.jsonl.gz`), () => layerRows(`${CARSON}DEVNET/${layer}/MapServer/0`, ['parcel_number', ...columns], { pageSize: 2000, ...options }));
  for await (const row of table('homes', 'MapExplorerParcels', ['sa_house_number', 'sa_address', 'land_use'])) carson.set(String(row.parcel_number ?? '').trim(), row);
  const where = `parcel_year >= ${new Date().getUTCFullYear() - 1} AND assessment_category_desc = 'Open Roll'`;
  let valued = 0;
  for await (const row of table('values', 'AssessedValue', ['parcel_year', 'assessment_category_desc', 'market_total', 'market_land', 'market_building'], { where })) {
    const here = carson.get(String(row.parcel_number ?? '').trim());
    if (!here || !(row.market_total > 0) || here.value?.parcel_year >= row.parcel_year) continue;
    here.value = row;
    valued += 1;
  }
  // Each home's year and living area, from the newest year's sheets: only where a parcel has one.
  const sheets = new Map(); const now = `parcel_year >= ${new Date().getUTCFullYear()} AND gross_living_area > 0`;
  for await (const row of table('sheets', 'ResidentialCosting', ['parcel_year', 'structure_id', 'year_built', 'gross_living_area'], { where: now })) {
    const at = String(row.parcel_number ?? '').trim(); const held = sheets.get(at);
    if (!held || row.parcel_year > held.year) sheets.set(at, { year: row.parcel_year, homes: new Map([[row.structure_id, row]]) });
    else if (row.parcel_year === held.year) held.homes.set(row.structure_id, row);
  }
  for (const [at, { homes }] of sheets) if (homes.size === 1 && carson.has(at)) [carson.get(at).home] = homes.values();
  if (sheets.size < 13000) throw new Error('Carson City\'s homes are no longer all there');
  if (carson.size < 18000 || valued < 15000) throw new Error('Carson City\'s addresses and values are no longer all there');
}
const carsonSays = (from, of) => ({ columns: [], from, of: (row) => { const here = carson.get(String(row.APN ?? '').trim()); return here && of(here); } });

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
  mapped({
    fips: '32019', state: 'NV', name: 'Lyon County', publisher: 'Lyon County Assessor and Lyon County GIS', dataset: 'parcels',
    layer: 'https://gis.lyon-county.org/server/rest/services/Landbase/Land_Use_Parcel/MapServer/10', read: { outlines: true }, zones: () => censusZones('894', '897'), least: 26000,
    number: 'APN', line: 'PHY_ADDR', unit: 'PLOCUNUM', acres: 'PACRES', assessed: { columns: ['YLANDV', 'YIMPRV'], of: (row) => (Number(row.YLANDV) || 0) + (Number(row.YIMPRV) || 0) || null }, land: 'YLANDV', building: 'YIMPRV', year: 'PCONYR', beds: 'PBEDS', baths: 'PBATHS',
    ...use('YLDUSE'),
  }),
  mapped({
    fips: '32510', state: 'NV', name: 'Carson City', publisher: 'Carson City GIS and the Carson City Assessor', dataset: 'parcels',
    layer: `${CARSON}CarsonCity/CarsonCityNV_OpenData/MapServer/36`, read: { outlines: true, pageSize: 2000 }, before: carsonTables, zones: () => censusZones('897', '894'), least: 17600,
    number: 'APN', acres: 'ACRES', line: carsonSays([], (here) => (Number.parseInt(here.sa_house_number, 10) > 0 ? `${here.sa_house_number} ${here.sa_address ?? ''}` : '')),
    // Its columns are named for the market, but hold the state's assessed value: 35% of the taxable one, as Lyon's do.
    assessed: carsonSays(['market_total'], (here) => here.value?.market_total), land: carsonSays(['market_land'], (here) => here.value?.market_land), building: carsonSays(['market_building'], (here) => here.value?.market_building), valueYear: carsonSays(['parcel_year'], (here) => here.value?.parcel_year),
    year: carsonSays(['year_built'], (here) => here.home?.year_built), sqft: carsonSays(['gross_living_area'], (here) => here.home?.gross_living_area),
    code: carsonSays(['land_use'], (here) => here.land_use),
    kind: { columns: [], of: (row, unit) => nevada(carson.get(String(row.APN ?? '').trim())?.land_use, unit) }, words: { columns: [], of: (row) => use('land_use').words.of(carson.get(String(row.APN ?? '').trim()) || {}) },
  }),
  mapped({
    fips: '32029', state: 'NV', name: 'Storey County', publisher: 'Storey County', dataset: 'Assessor parcels',
    layer: 'https://services6.arcgis.com/uqDdpZNvJheIun5o/arcgis/rest/services/StoreyCo_Pictometry/FeatureServer/2', zones: () => censusZones('894', '895'), least: 3100,
    number: 'parcel_number', // "123 MAIN ST - VIRGINIA RANCHES", "123 MAIN ST #101 - 105": the street alone.
    line: { columns: ['phys_addr'], of: (row) => String(row.phys_addr ?? '').replace(/(?:\s+#\d+)?\s+-\s+.*$/, '') }, drawnAcres: 'py_mapped_acres', sqft: 'ResSqFt', ...use('py_use_code'),
  }),
]);
