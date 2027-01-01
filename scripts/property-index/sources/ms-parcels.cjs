'use strict';
// Mississippi: the state's map of every county's parcels, which the Department of Environmental Quality compiles from the counties' tax offices and MARIS, the state's map office, gives out. "There are no
// restrictions on the use of this data distributed by MARIS" (its data disclaimer of October 2026, read December 23, 2026). Address, acres, and the assessor's true value, land and all, while a release is under
// two years old. No use, year built, size, bedrooms, baths or sales.
//   The newest release the state's map server has is read, and "the data that is released is a year behind the current calendar year": the 2024 one, as of its August
//   Left to their own connectors, whose layers are newer: DeSoto (ms-desoto.cjs) and the 37 counties of ms-counties.cjs
//   Eleven counties' own lists of addresses, of 2022 and 2023, are given out there too, with no limit on use stated: a parcel with no street address of its own takes the one that stands on it, as all of
//     Harrison's and Winston's do
//   Left out for want of house numbers: Amite, Carroll, Franklin, George, Greene, Issaquena, Kemper, Montgomery, Neshoba, Walthall and Wilkinson
// The owner's columns are never asked for, nor the improvements' two values, which are kept apart by Mississippi's classes: the first is for homes their owners live in.

const path = require('node:path');
const { getJson, layerRows, cached } = require('../lib/services.cjs');
const { homeRecord, slowly } = require('../lib/one-layer.cjs');
const { parcelRecords } = require('../lib/parcel-addresses.cjs');
const { addressesByPlace } = require('../lib/address-lists.cjs');
const { positive, word } = require('../lib/values.cjs');
const { condoBuildings } = require('../lib/condos.cjs');
const { placeNearby } = require('../lib/address-places.cjs');
const { censusZones, zoneRecords } = require('../lib/zip-zones.cjs');
const { log } = require('../lib/log.cjs');

const SERVER = 'https://gis.mississippi.edu/server/rest/services/';
const COLUMNS = ['PARNO', 'SITEADD', 'TAXACRES', 'GISACRES', 'LANDVAL', 'TOTVAL', 'TAXYEAR', 'LATDEC', 'LONGDEC'];
// Each county, the half of the state it's in, and fewer records than it can have unless its part of the map has changed.
const COUNTIES = {
  '007': ['Attala', 'East', 6300], '009': ['Benton', 'East', 1900], '019': ['Choctaw', 'East', 4300], '031': ['Covington', 'East', 8100], '045': ['Hancock', 'East', 22200], '047': ['Harrison', 'East', 69900], '049': ['Hinds', 'West', 71600],
  '051': ['Holmes', 'West', 6000], '057': ['Itawamba', 'East', 9200], '059': ['Jackson', 'East', 51100], '061': ['Jasper', 'East', 7100], '063': ['Jefferson', 'West', 3500], '075': ['Lauderdale', 'East', 25800], '079': ['Leake', 'East', 7200], '085': ['Lincoln', 'West', 12400],
  '087': ['Lowndes', 'East', 19200], '089': ['Madison', 'West', 37600], '091': ['Marion', 'West', 3200], '103': ['Noxubee', 'East', 4800], '113': ['Pike', 'West', 14900], '115': ['Pontotoc', 'East', 9800], '117': ['Prentiss', 'East', 9800],
  '119': ['Quitman', 'West', 2900], '121': ['Rankin', 'West', 52400], '131': ['Stone', 'East', 5300], '135': ['Tallahatchie', 'West', 3600], '139': ['Tippah', 'East', 7600], '141': ['Tishomingo', 'East', 7000], '149': ['Warren', 'West', 15900], '151': ['Washington', 'West', 18600],
  '155': ['Webster', 'East', 5000], '159': ['Winston', 'East', 11100], '161': ['Yalobusha', 'West', 5100],
};

// Eleven counties' lists of addresses. `columns` are those of the two that don't follow the state's standard, and `only` marks the two whose parcels' own street line isn't used: Harrison's is a house number
// alone, and an eighth of Winston's are one address on three parcels and more, some of them miles apart.
const LISTS = {
  '019': { name: 'Choctaw_PointAddresses_2022' }, '031': { name: 'Covington_PointAddresses_2022' }, '047': { name: 'Harrrison_PointAddresses_Oct2022', columns: ['ADDRESS', 'UNIT', 'COMMUNITY', 'ZCTA5CE10'], only: true },
  '057': { name: 'Itawamba_PointAddresses_2022' }, '063': { name: 'Jefferson_PointAddresses_2022' }, '089': { name: 'Madison_PointAddresses_2023' }, '103': { name: 'Noxubee_PointAddresses_2022' }, '117': { name: 'Prentiss_PointAddresses_2022' },
  '121': { name: 'Rankin_PointAddresses_2023', columns: ['FULL_ADDRE', 'UNIT', 'COMMUNITY', 'ZIPCODE'] }, '155': { name: 'Webster_PointAddresses_2022' }, '159': { name: 'Winston_PointAddresses_2022', only: true },
};
const STANDARD = ['FullAddr', 'BldgUnit', 'Post_Comm', 'Zipcode'];

/** A county's listed addresses by the parcel each stands on. */
async function listedAddresses(dir, code, layer, where) {
  const { name, columns = STANDARD } = LISTS[code];
  const points = [];
  const rows = () => layerRows(`${SERVER}CountyPointAddresses/${name}/MapServer/0`, columns, { oid: 'FID', listed: true, pageSize: 1000, centroids: '4326', outlines: true });
  for await (const row of cached(path.join(dir, `${code}-addresses.jsonl.gz`), rows)) {
    const [line, unit, city, zip] = columns.map((column) => String(row[column] ?? '').trim());
    if (/^[1-9]/.test(line) && row.centroid) points.push({ line, unit, city, zip, x: row.centroid[0], y: row.centroid[1], point: row.centroid });
  }
  return addressesByPlace(path.join(dir, `${code}-shapes.jsonl.gz`), layer, { field: 'PARNO', points, read: { where, oid: 'FID', listed: true } });
}

/** The year of the newest release whose two halves are both there. */
async function newest() {
  const { services = [] } = await getJson(`${SERVER}Cadastral?f=json`, 'Mississippi\'s list of maps');
  const years = (half) => services.map(({ name }) => Number(new RegExp(`^Cadastral/MS_MDEQPARCELS_${half}_(20\\d\\d)$`).exec(name)?.[1])).filter(Boolean);
  const both = years('East').filter((year) => years('West').includes(year));
  if (!both.length) throw new Error('Mississippi\'s parcels are no longer where they were');
  return Math.max(...both);
}

async function* build({ work, today }) {
  const only = (process.env.PROPERTY_INDEX_ONLY || '').split(',').filter(Boolean);
  const day = today.toISOString().slice(0, 10);
  const release = await newest();
  const asOf = `${release}-08-31`;
  const { aged, stale_after_days: stands } = slowly(asOf, day);
  const wanted = Object.entries(COUNTIES).filter(([code]) => !only.length || only.includes(`28${code}`));
  const zones = await censusZones('386', '387', '388', '389', '390', '391', '392', '393', '394', '395', '396', '397');
  const failed = [];
  for (const [code, [short, half, least]] of wanted) {
    const [fips, name] = [`28${code}`, `${short} County`];
    const layer = `${SERVER}Cadastral/MS_MDEQPARCELS_${half}_${release}/MapServer/0`;
    const where = `CNTYFIPS='${code}'`;
    const rows = new Map();
    const pieces = new Map();
    let total = 0;
    // The server can't put rows in order, so they're asked for by their own numbers.
    for await (const row of cached(path.join(work, 'ms-parcels', `${code}-${release}.jsonl.gz`), () => layerRows(layer, COLUMNS, { where, oid: 'FID', listed: true, pageSize: 2000 }))) {
      total += 1;
      const number = word(row.PARNO)?.replace(/\s+/g, ' ');
      if (!number) continue;
      if (!rows.has(number)) rows.set(number, row);
      pieces.set(number, (pieces.get(number) || 0) + 1);
    }
    const listed = LISTS[code] ? await listedAddresses(path.join(work, 'ms-parcels'), `${code}`, layer, where) : new Map();
    const lineOf = (row) => word(row.SITEADD)?.toUpperCase().replace(/\s+/g, ' ');
    const onLine = new Map();
    for (const row of rows.values()) onLine.set(lineOf(row), (onLine.get(lineOf(row)) || 0) + 1);
    const records = [];
    const middles = new Map();
    for (const [number, row] of rows) {
      const [land, whole] = [positive(row.LANDVAL), positive(row.TOTVAL)];
      const building = land && whole ? Math.max(0, whole - land) : null;
      const kind = land && building === 0 ? ['parcel', null] : ['property', null];
      const said = {
        fips, county: name, number, kind: () => kind, words: kind[0] === 'parcel' ? 'Vacant land' : null, market: whole, land, building, valueYear: row.TAXYEAR,
        acres: row.TAXACRES, drawnAcres: pieces.get(number) === 1 ? row.GISACRES : null, aged,
      };
      const own = LISTS[code]?.only ? null : homeRecord({ ...said, line: row.SITEADD }, day);
      // Bare land carries the address of a house elsewhere on the farm: the house keeps it.
      if (own?.kind === 'parcel' && onLine.get(lineOf(row)) > 1) continue;
      for (const made of own ? [own] : parcelRecords(said, listed.get(String(row.PARNO).trim()) || [], day)) {
        const at = made.point || (row.LATDEC > 30 && row.LONGDEC < -88 ? [row.LONGDEC, row.LATDEC] : null);
        delete made.point;
        records.push(made);
        if (at) middles.set(made.id, at);
      }
    }
    log(`${name}: ${records.length} of ${rows.size} parcels have an address, of ${total} rows`);
    // One county's part of the map changing leaves the others built.
    if (records.length < least) {
      failed.push(name);
      continue;
    }
    for (const building of condoBuildings(records, { fips, county: name })) records.push(building);
    placeNearby(records, ({ id }) => middles.get(id), { work, fips, state: 'MS', name });
    await zoneRecords(records, ({ id }) => middles.get(id), { name, zones });
    yield {
      fips, state: 'MS', name, publisher: 'Mississippi Department of Environmental Quality', dataset: `${release} statewide parcels from the county tax offices`, method: 'state', source: 'ms-parcels', title: 'State records', as_of: asOf, stale_after_days: stands, records,
    };
  }
  if (failed.length) throw new Error(`${failed.length} of ${wanted.length} counties weren't built, for want of addresses: ${failed.join(', ')}`);
}

module.exports = {
  build,
  dictionary: {
    layer: 'the newest release of the state\'s parcels',
    facts: { market_value: 'TOTVAL', market_land_value: 'LANDVAL', market_building_value: ['TOTVAL', 'LANDVAL'], value_year: 'TAXYEAR', lot_acres: ['TAXACRES', 'GISACRES'] },
  },
};
