'use strict';
// Reading public data services row by row: ArcGIS layers and Socrata datasets. A connector names its columns and the
// service sends nothing else, so owner names and mailing addresses never reach this machine.

const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const readline = require('node:readline');
const { USER_AGENT } = require('./tables.cjs');
const { log } = require('./log.cjs');

const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

// Errors say what failed and how the server answered, never what a row held.
async function getJson(url, label) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      const response = await fetch(url, { headers: { 'User-Agent': USER_AGENT }, signal: AbortSignal.timeout(180000) });
      if (!response.ok) throw new Error(`answered ${response.status}`);
      const data = await response.json();
      if (data.error) throw new Error(`answered error ${data.error.code}`);
      return data;
    } catch (err) {
      if (attempt >= 8) throw new Error(`${label} failed: ${err.constructor === Error ? err.message : err.name}`);
      await wait(attempt * 15000);
    }
  }
}

/** A feature's middle as [x, y]: the server's own, its outline's box's, or the point it is. Null when it has none. */
function middleOf({ centroid, geometry }) {
  if (Number.isFinite(geometry?.x) && Number.isFinite(geometry?.y)) return [geometry.x, geometry.y];
  const corners = (geometry?.rings || []).flat();
  const halfway = (axis) => {
    const along = corners.map((corner) => corner[axis]);
    return (Math.min(...along) + Math.max(...along)) / 2;
  };
  const middle = centroid ? [centroid.x, centroid.y] : [halfway(0), halfway(1)];
  return middle.every(Number.isFinite) ? middle : null;
}

// How far a roughly drawn outline may stray, and how finely its corners are written: about 300 feet, to the foot.
const ROUGHLY = { feet: { maxAllowableOffset: '300', geometryPrecision: '0' }, degrees: { maxAllowableOffset: '0.001', geometryPrecision: '5' } };

/** A layer's object IDs in order, for a server that's slow to put its rows in order or can't. */
async function listedIds(url, where) {
  const { objectIds } = await getJson(`${url}/query?${new URLSearchParams({ where, returnIdsOnly: 'true', f: 'json' })}`, 'A map layer\'s list of rows');
  return (objectIds || []).sort((a, b) => a - b);
}

/**
 * A layer's rows in object ID order, so paging stays fast however large the layer is.
 * @param {string} url       The layer, ending in its number
 * @param {string[]} fields  The columns to ask for
 * @param {object} [options] { where (null to ask by object ID alone, for a server whose firewall turns away a filter in brackets),
 *   oid: the layer's object ID column, pageSize, optional: columns some layers don't have,
 *   centroids: a coordinate system's code (one in feet, or 4326 for longitude and latitude), for each row's shape's middle in it as `centroid`
 *     ([x, y], or null),
 *   outlines: the server doesn't work middles out, so they're the middles of roughly drawn outlines' boxes, or the layer's points themselves,
 *   factor: how many times its usual page the server may send, where it says it can and `pageSize` asks for more,
 *   standard: the server's larger page for plain rows (its standardMaxRecordCount, 32,000), where `pageSize` asks for it,
 *   text: `oid` is a column of text to go by, for a table whose object IDs can't be paged on (rows that share one may be missed),
 *   listed: the server is slow to put rows in order, so its object IDs are read first and the rows asked for between two of them }
 */
async function* layerRows(url, fields, { where = '1=1', oid = 'OBJECTID', pageSize = 2000, optional = [], centroids = null, outlines = false, factor = null, standard = false, listed = false, text = false } = {}) {
  let last = text ? '' : -1;
  let rows = 0;
  const ids = listed ? await listedIds(url, where) : null;
  let columns = fields;
  if (optional.length) {
    const info = await getJson(`${url}?f=json`, 'A map layer\'s description');
    const names = new Set((info.fields || []).map((field) => field.name));
    columns = fields.filter((name) => names.has(name) || !optional.includes(name));
  }
  for (;;) {
    const between = ids?.splice(0, pageSize);
    if (between && !between.length) break;
    const after = between ? `${oid} >= ${between[0]} AND ${oid} <= ${between[between.length - 1]}` : `${oid} > ${text ? `'${String(last).replace(/'/g, "''")}'` : last}`;
    const query = new URLSearchParams({
      where: where ? `(${where}) AND ${after}` : after, outFields: [...new Set([oid, ...columns])].join(','), returnGeometry: 'false', ...(between ? {} : { orderByFields: oid, resultRecordCount: String(pageSize) }), f: 'json', ...(factor ? { maxRecordCountFactor: String(factor) } : {}), ...(standard ? { resultType: 'standard' } : {}), ...(centroids ? { outSR: centroids } : {}),
      ...(centroids && (outlines ? { returnGeometry: 'true', ...ROUGHLY[centroids === '4326' ? 'degrees' : 'feet'] } : { returnCentroid: 'true' })),
    });
    const page = await getJson(`${url}/query?${query}`, `A map layer at row ${rows}`);
    const features = page.features || [];
    if (!features.length) break;
    for (const feature of features) {
      last = feature.attributes[oid];
      rows += 1;
      yield centroids ? { ...feature.attributes, centroid: middleOf(feature) } : feature.attributes;
    }
  }
}

/**
 * A layer that is posted again under a new name each time, by the date in the name.
 * @param {string} host      The map server, ending in /rest/services
 * @param {(name: string) => string|null} dateOf  The date (or year) a service's name gives, or null for any other service
 * @returns {Promise<{ url: string, date: string }>} The newest one's address, before its layer's number
 */
async function newestService(host, dateOf) {
  // Now and then a server answers with a short list (Kalamazoo's, December 22, 2026), so it's asked again before the layer counts as gone.
  for (let attempt = 1; attempt <= 4; attempt += 1) {
    const { services = [] } = await getJson(`${host}?f=json`, 'A map server\'s list');
    const [newest] = services.filter(({ type }) => type === 'FeatureServer').map(({ name, url }) => ({ url: url || `${host}/${name}/FeatureServer`, date: dateOf(name) }))
      .filter(({ date }) => date).sort((a, b) => (a.date < b.date ? 1 : -1));
    if (newest) return newest;
    if (attempt < 4) await wait(attempt * 15000);
  }
  throw new Error('A map server no longer lists its parcels');
}

/**
 * The newest of a layer's copies that has rows. A company that hosts counties' maps fills a second copy under another name, points the map there and empties the first, and may go back the next time.
 * @param {string} host     The account's list of services
 * @param {string[]} names  The copies' names
 * @returns {Promise<{ url: string }>}
 */
async function filledCopy(host, names) {
  const { services = [] } = await getJson(`${host}?f=json`, 'A map server\'s list');
  const copies = [];
  for (const name of names.filter((wanted) => services.some((service) => service.name === wanted))) {
    const url = `${host}/${name}/FeatureServer/0`;
    const { editingInfo = {} } = await getJson(`${url}?f=json`, 'A copy of a parcel layer');
    const { count = 0 } = await getJson(`${url}/query?${new URLSearchParams({ where: '1=1', returnCountOnly: 'true', f: 'json' })}`, 'A copy\'s count');
    if (count) copies.push({ url, edited: editingInfo.dataLastEditDate || editingInfo.lastEditDate || 0 });
  }
  if (!copies.length) throw new Error('No copy of a parcel layer has rows');
  return { url: copies.sort((a, b) => b.edited - a.edited)[0].url };
}

/** Where each parcel stands on a map layer, by its number there: Map(number -> [longitude, latitude]). `options` go to layerRows. */
async function layerMiddles(url, field, options = {}) {
  const middles = new Map();
  for await (const row of layerRows(url, [field], { centroids: '4326', ...options })) {
    const number = String(row[field] ?? '').trim();
    if (number && row.centroid && !middles.has(number)) middles.set(number, row.centroid);
  }
  if (!middles.size) throw new Error('A parcel map has no parcels');
  return middles;
}

/**
 * Each parcel's area in square feet from its own shape, asked for in a state plane system in feet (a layer's own area column is often in Web
 * Mercator, which overstates areas away from the equator). Rings are summed with their signs, so holes come out.
 * @param {string} url    The layer, ending in its number
 * @param {string} outSR  The state plane system's code, in US feet
 * @param {object} [options] { pageSize, fields: columns to send with each area, such as a parcel number when the shapes are another layer's, oid: the layer's object ID column, where: which of its rows }
 * @returns {AsyncGenerator<{ OBJECTID: number, area: number }>}
 */
async function* layerAreas(url, outSR, { pageSize = 1000, fields = [], oid = 'OBJECTID', where = '1=1' } = {}) {
  let last = -1;
  for (;;) {
    const query = new URLSearchParams({ where: where === '1=1' ? `${oid} > ${last}` : `(${where}) AND ${oid} > ${last}`, outFields: [...new Set([oid, ...fields])].join(','), returnGeometry: 'true', outSR, orderByFields: oid, resultRecordCount: String(pageSize), f: 'json' });
    const page = await getJson(`${url}/query?${query}`, 'A parcel shape page');
    const features = page.features || [];
    if (!features.length) return;
    for (const feature of features) {
      let signed = 0;
      for (const ring of feature.geometry?.rings || []) {
        for (let i = 0; i < ring.length - 1; i += 1) signed += ring[i][0] * ring[i + 1][1] - ring[i + 1][0] * ring[i][1];
      }
      yield { ...Object.fromEntries(fields.map((name) => [name, feature.attributes[name]])), OBJECTID: feature.attributes[oid], area: Math.round(Math.abs(signed) / 2) };
      last = Math.max(last, feature.attributes[oid]);
    }
  }
}

/**
 * Each parcel's shape in longitude and latitude, with the columns asked for (a parcel number), in object ID order: for
 * measuring what stands on a parcel and the parcel's own area (lib/measure.cjs). Rings as the layer draws them: outer rings
 * clockwise, holes counterclockwise.
 * @param {string} url       The layer, ending in its number
 * @param {string[]} fields  The columns to send with each shape
 * @param {object} [options] { where, oid, pageSize, listed: as layerRows takes them }
 * @returns {AsyncGenerator<{ attributes: object, rings: number[][][] }>}
 */
async function* layerShapes(url, fields, { where = '1=1', oid = 'OBJECTID', pageSize = 1000, listed = false } = {}) {
  let last = -1;
  let rows = 0;
  const ids = listed ? await listedIds(url, where) : null;
  for (;;) {
    const between = ids?.splice(0, pageSize);
    if (between && !between.length) return;
    const query = new URLSearchParams({
      where: `(${where}) AND ${between ? `${oid} >= ${between[0]} AND ${oid} <= ${between[between.length - 1]}` : `${oid} > ${last}`}`, outFields: [...new Set([oid, ...fields])].join(','), returnGeometry: 'true', outSR: '4326', geometryPrecision: '7',
      ...(between ? {} : { orderByFields: oid, resultRecordCount: String(pageSize) }), f: 'json',
    });
    const page = await getJson(`${url}/query?${query}`, `A parcel shape page at row ${rows}`);
    const features = page.features || [];
    if (!features.length) return;
    for (const feature of features) {
      last = Math.max(last, feature.attributes[oid]);
      rows += 1;
      if (feature.geometry?.rings?.length) yield { attributes: feature.attributes, rings: feature.geometry.rings };
    }
  }
}

/** A table's rows by page offset, for a table whose object ID column can't be paged on. */
async function* offsetRows(url, fields, { where = '1=1', orderBy, pageSize = 1000 } = {}) {
  let offset = 0;
  for (;;) {
    const query = new URLSearchParams({ where, outFields: fields.join(','), returnGeometry: 'false', orderByFields: orderBy, resultOffset: String(offset), resultRecordCount: String(pageSize), f: 'json' });
    const page = await getJson(`${url}/query?${query}`, `A map table at row ${offset}`);
    const features = page.features || [];
    if (!features.length) break;
    for (const feature of features) yield feature.attributes;
    offset += features.length;
  }
}

/** Rows of a Socrata dataset, in row order. */
async function* socrataRows(domain, id, fields, { where, pageSize = 50000 } = {}) {
  let offset = 0;
  for (;;) {
    const query = new URLSearchParams({ $select: fields.join(','), $order: ':id', $limit: String(pageSize), $offset: String(offset) });
    if (where) query.set('$where', where);
    const page = await getJson(`https://${domain}/resource/${id}.json?${query}`, `A dataset at row ${offset}`);
    for (const row of page) yield row;
    offset += page.length;
    if (page.length < pageSize) break;
  }
}

/** Rows of a CARTO table, in row order. */
async function* cartoRows(base, table, fields, { where = 'true', pageSize = 20000 } = {}) {
  let last = -1;
  for (;;) {
    const sql = `SELECT cartodb_id,${fields.join(',')} FROM ${table} WHERE (${where}) AND cartodb_id > ${last} ORDER BY cartodb_id LIMIT ${pageSize}`;
    const page = await getJson(`${base}?${new URLSearchParams({ q: sql })}`, `A table after row ${last}`);
    const rows = page.rows || [];
    if (!rows.length) break;
    for (const row of rows) {
      last = row.cartodb_id;
      yield row;
    }
  }
}

/** Rows of a CKAN datastore table, in row order. */
async function* ckanRows(domain, resource, fields, { pageSize = 20000 } = {}) {
  let offset = 0;
  for (;;) {
    const query = new URLSearchParams({ resource_id: resource, fields: fields.join(','), sort: '_id', limit: String(pageSize), offset: String(offset) });
    const page = await getJson(`https://${domain}/api/3/action/datastore_search?${query}`, `A table at row ${offset}`);
    const rows = page.result?.records || [];
    for (const row of rows) yield row;
    offset += rows.length;
    if (rows.length < pageSize) break;
  }
}

/** A stream of rows kept on disk while a build runs, so a re-run doesn't read the service again. */
async function* cached(file, source) {
  if (!fs.existsSync(file)) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const gzip = zlib.createGzip({ level: 1 });
    const done = new Promise((resolve, reject) => {
      gzip.pipe(fs.createWriteStream(`${file}.part`)).on('finish', resolve).on('error', reject);
    });
    let rows = 0;
    for await (const row of source()) {
      if (!gzip.write(`${JSON.stringify(row)}\n`)) await new Promise((resolve) => { gzip.once('drain', resolve); });
      rows += 1;
    }
    gzip.end();
    await done;
    fs.renameSync(`${file}.part`, file);
    log(`${path.basename(file)}: read ${rows} rows`);
  }
  for await (const line of readline.createInterface({ input: fs.createReadStream(file).pipe(zlib.createGunzip()), crlfDelay: Infinity })) {
    yield JSON.parse(line);
  }
}

module.exports = { getJson, layerRows, newestService, filledCopy, layerMiddles, layerAreas, layerShapes, offsetRows, socrataRows, cartoRows, ckanRows, cached };
