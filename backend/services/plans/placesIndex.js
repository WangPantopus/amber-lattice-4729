'use strict';

/**
 * Our own index of the public places the host's place picker shows
 * (planPlaces.js), for the 50 states, DC, Puerto Rico and the US Virgin
 * Islands, so a new area answers in a second instead of waiting on the busy
 * public Overpass servers (they stay the fallback).
 *
 * scripts/places/build-index.cjs builds it each month from Geofabrik's
 * OpenStreetMap extracts, keeping the same elements and tags the Overpass
 * query asks for, and .github/workflows/places-index.yml publishes it as two
 * files on the repo's `places-index` release (and mirrors venues to S3 for
 * local SSD serving via businessCatalog/watcher.js):
 *   - manifest.json: the data file's name and, for each ~20 × 28 km area
 *     (geohash 4) that has places, [byte offset, byte length, element count];
 *   - places-<date>.bin: each area's elements as one gzip'd JSON array, back
 *     to back. An element is [type ("n" or "w"), OSM id, lat, lng, tags].
 *
 * When local SSD files (`manifestPath`, `dataPath`) are attached via env or
 * `setLocalFiles()`, byte-range reads run directly via `FileHandle.read()`
 * (<0.5 ms, zero external SPOF); otherwise HTTP range requests read the
 * published manifestUrl as fallback. Areas read lately stay in memory.
 *
 * The post place-tag picker's venues index has the same shape
 * (venues-manifest.json, venues-<date>.bin; placesIndexFormat VENUES) and is
 * read through createIndexReader (services/geo/venues.js).
 *
 * The data is © OpenStreetMap contributors under the ODbL; the pickers show
 * that credit (planPlaces ATTRIBUTION).
 */

const fsp = require('node:fs/promises');
const path = require('node:path');
const zlib = require('node:zlib');
const { promisify } = require('node:util');
const gunzipAsync = promisify(zlib.gunzip);
const logger = require('../../utils/logger');
const { encodeGeohash } = require('../../utils/geohash');
const { FORMAT, PRECISION, SELECTORS, decodeElement } = require('./placesIndexFormat');

const RELEASE_URL = 'https://github.com/WangPantopus/amber-lattice-4729/releases/download/places-index';
const MANIFEST_FRESH_MS = 60 * 60 * 1000;
// After a failed manifest read, the last good one (or none) is used this long before asking again.
const MANIFEST_RETRY_MS = 5 * 60 * 1000;
const READ_TIMEOUT_MS = 15000;
// How far past a box (~2 km) the areas are read for parks that reach into it.
const REACH_DEGREES = 0.02;
// The most points looked at to find the areas a box touches: a 25-mile search, the widest there is, needs about 1,900 at
// 45° north and 4,100 at the top of Alaska.
const MAX_SAMPLES = 10000;

/**
 * A reader for one published index (supporting both local SSD FileHandle reads and HTTPS range requests).
 *
 * @param {object} opts
 * @param {string} opts.manifestUrl   Empty: remote index is off (local files still work if configured).
 * @param {string} [opts.localManifestPath]  Optional local SSD manifest JSON path (preferred over HTTPS).
 * @param {string} [opts.localDataPath]      Optional local SSD `.bin` path paired with `localManifestPath`.
 * @param {number} opts.precision     The geohash precision of its areas.
 * @param {object} [opts.set]         { name, version } a manifest must name (the Plans index names none).
 * @param {string} opts.logPrefix
 * @param {string} opts.userAgent
 * @param {number} opts.keptAreas     Areas kept in memory.
 * @param {number} opts.maxCellElements  At most this many elements a box, the nearest its middle.
 * @param {number} [opts.sampleDegrees]  For areas smaller than a box: how far apart the points are that find
 *   every area it touches (under an area's size). Without it, the box's corners.
 * @param {boolean} [opts.anywhere]  The caller decides where the index is the whole answer: a box whose middle
 *   is in no area it holds gets what the index has in the box, not null.
 */
function createIndexReader({
  manifestUrl, localManifestPath = null, localDataPath = null, precision, set = null, logPrefix, userAgent, keptAreas,
  maxCellElements, sampleDegrees = null, anywhere = false,
}) {
  let manifest = null;
  let manifestEtag = null;
  let manifestAt = 0;
  let manifestTriedAt = 0;
  let manifestJob = null;

  // Local SSD state: preferred whenever configured & valid; swaps cleanly without restarting the process.
  let localPaths = localManifestPath && localDataPath ? { manifestPath: localManifestPath, dataPath: localDataPath } : null;
  let localState = null; // { manifestPath, dataPath, manifest, handlePromise, activeReads, pendingClose }
  let localLoadJob = null;
  let localTriedAt = 0;

  function validateManifest(data) {
    if (data?.v !== FORMAT || data.precision !== precision || typeof data.data !== 'string'
      || !data.regions || typeof data.regions !== 'object'
      || (set && (data.set !== set.name || data.version !== set.version))) {
      throw new Error('The places index manifest is not one this server reads');
    }
    return data;
  }

  function closeLocalState(st) {
    if (!st) return;
    if ((st.activeReads || 0) > 0) {
      st.pendingClose = true;
      return;
    }
    st.pendingClose = false;
    st.handlePromise?.then((fh) => fh.close().catch(() => {})).catch(() => {});
  }

  /**
   * Attach or hot-swap local SSD index files (called by watcher.js after downloading & verifying a new release).
   * Pass null to detach local files and revert to HTTPS fallback.
   */
  function setLocalFiles(next) {
    const prev = localState;
    localPaths = next && next.manifestPath && next.dataPath
      ? { manifestPath: next.manifestPath, dataPath: next.dataPath }
      : null;
    localState = null;
    localLoadJob = null;
    localTriedAt = 0;
    areas.clear();
    if (prev) closeLocalState(prev);
    // Read now: the map waits a tenth of a second for these places, less than the first read takes.
    if (localPaths) currentLocal();
  }

  async function currentLocal() {
    if (!localPaths) return null;
    if (localState && localState.manifestPath === localPaths.manifestPath && localState.dataPath === localPaths.dataPath) {
      return localState;
    }
    const now = Date.now();
    if (localLoadJob) return localLoadJob;
    if (now - localTriedAt < MANIFEST_RETRY_MS) return null;
    localTriedAt = now;
    const target = { ...localPaths };
    localLoadJob = (async () => {
      const raw = JSON.parse(await fsp.readFile(target.manifestPath, 'utf8'));
      const data = validateManifest(raw);
      const dataPath = target.dataPath || path.join(path.dirname(target.manifestPath), data.data);
      const handlePromise = fsp.open(dataPath, 'r');
      await handlePromise; // Fail fast if the data file is unreadable before installing localState.
      const nextState = {
        manifestPath: target.manifestPath,
        dataPath,
        manifest: { ...data, dataUrl: null, local: true },
        handlePromise,
        activeReads: 0,
        pendingClose: false,
      };
      if (localPaths && localPaths.manifestPath === target.manifestPath && localPaths.dataPath === target.dataPath) {
        const prev = localState;
        localState = nextState;
        if (prev) closeLocalState(prev);
        logger.info(`${logPrefix}.local_index_ready`, { data: data.data, count: data.count || null });
        return localState;
      }
      closeLocalState(nextState);
      return null;
    })().catch((err) => {
      logger.warn(`${logPrefix}.local_index_failed`, { error: err.message });
      return null;
    }).finally(() => {
      localLoadJob = null;
    });
    return localLoadJob;
  }

  async function readLocalRange(st, offset, length) {
    st.activeReads += 1;
    try {
      const fh = await st.handlePromise;
      const buf = Buffer.allocUnsafe(length);
      let readTotal = 0;
      while (readTotal < length) {
        const { bytesRead } = await fh.read(buf, readTotal, length - readTotal, offset + readTotal);
        if (bytesRead <= 0) throw new Error('The local places index answered a short read');
        readTotal += bytesRead;
      }
      return buf;
    } finally {
      st.activeReads = Math.max(0, st.activeReads - 1);
      if (st.pendingClose && st.activeReads === 0) closeLocalState(st);
    }
  }

  async function readManifest() {
    const response = await fetch(manifestUrl, {
      headers: { 'User-Agent': userAgent, ...(manifest && manifestEtag ? { 'If-None-Match': manifestEtag } : {}) },
      signal: AbortSignal.timeout(READ_TIMEOUT_MS),
    });
    // It changes monthly. Unchanged, the hourly check downloads nothing and parses nothing (the venues manifest
    // is ~5 MB, a pause for every request on this server).
    if (response.status === 304) return manifest;
    if (!response.ok) throw new Error(`The places index manifest answered ${response.status}`);
    const data = validateManifest(await response.json());
    manifestEtag = response.headers.get('etag');
    return { ...data, dataUrl: new URL(data.data, manifestUrl).toString(), local: false };
  }

  /**
   * The newest manifest, preferring local SSD files when available and falling back to HTTPS range requests.
   * Only the first read is waited for.
   */
  async function currentManifest() {
    const local = await currentLocal();
    if (local) return { manifest: local.manifest, local };
    if (!manifestUrl) return null;
    const now = Date.now();
    const due = (!manifest || now - manifestAt >= MANIFEST_FRESH_MS) && now - manifestTriedAt >= MANIFEST_RETRY_MS;
    if (due && !manifestJob) {
      manifestTriedAt = now;
      manifestJob = readManifest()
        .then((read) => {
          manifest = read;
          manifestAt = Date.now();
        }, (err) => {
          logger.warn(`${logPrefix}.index_manifest_failed`, { error: err.message });
        })
        .finally(() => { manifestJob = null; });
    }
    if (!manifest && manifestJob) await manifestJob;
    return manifest ? { manifest, local: null } : null;
  }

  async function readRange(url, offset, length) {
    const response = await fetch(url, {
      headers: { Range: `bytes=${offset}-${offset + length - 1}`, 'User-Agent': userAgent },
      signal: AbortSignal.timeout(READ_TIMEOUT_MS),
    });
    // Anything but the range asked for (a 200 would be the whole file) is a failure.
    if (response.status !== 206) {
      await response.body?.cancel();
      throw new Error(`The places index answered ${response.status}`);
    }
    const bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.length !== length) throw new Error('The places index answered a short read');
    return bytes;
  }

  // `${data file}:${area}` → Promise<Element[]>, most recently used last.
  const areas = new Map();

  function areaElements(source, area) {
    const current = source.manifest;
    const key = `${current.local ? 'local:' : ''}${current.data}:${area}`;
    let job = areas.get(key);
    if (job) {
      areas.delete(key);
    } else {
      const [offset, length] = current.regions[area];
      const reader = source.local
        ? readLocalRange(source.local, offset, length)
        : readRange(current.dataUrl, offset, length);
      job = reader
        .then(async (bytes) => JSON.parse((await gunzipAsync(bytes)).toString('utf8')).map(decodeElement));
      job.catch(() => areas.delete(key));
    }
    areas.set(key, job);
    while (areas.size > keptAreas) areas.delete(areas.keys().next().value);
    return job;
  }

  /**
   * Read every decoded element in a single area key (e.g. geohash-5 cell) directly from cache / local SSD / HTTPS.
   * Returns `[]` if the area has no elements, or `null` when the index itself is unavailable.
   */
  async function elementsInArea(area) {
    const source = await currentManifest();
    if (!source) return null;
    if (!source.manifest.regions[area]) return [];
    return areaElements(source, area);
  }

  /**
   * The index's elements inside the box ({ south, west, north, east }, smaller
   * than one area, as a padded geohash-5 cell is), in Overpass's shape. Null
   * when the index can't answer there: not published or unreadable just now,
   * or the box's middle is in no area it holds (outside the US, or a stretch
   * with no places at all), so the caller asks Overpass. Empty for a box over
   * more areas than are kept. Throws when an area it holds couldn't be read. `anywhere`: as the reader's own, for one call.
   */
  async function elementsIn(box, { reachDegrees = REACH_DEGREES, anywhere: takesAnywhere = anywhere } = {}) {
    const source = await currentManifest();
    if (!source) return null;
    const current = source.manifest;
    const middle = { latitude: (box.south + box.north) / 2, longitude: (box.west + box.east) / 2 };
    if (!takesAnywhere && !current.regions[encodeGeohash(middle.latitude, middle.longitude, precision)]) return null;
    // A park whose middle is just past the box (in the next area) can still reach into it.
    const reach = Number.isFinite(reachDegrees) && reachDegrees >= 0 ? reachDegrees : REACH_DEGREES;
    const s = box.south - reach;
    const n = box.north + reach;
    const w = box.west - reach;
    const e = box.east + reach;
    // Every area the box touches is read at once, so a box over more areas than are kept (a state, the whole country) gets
    // no elements: starting that many reads stops the server for everybody. By its size first, because only finding the
    // areas of a country-wide box takes a second. Not null: nobody asks Overpass for a country either.
    if (sampleDegrees && ((n - s) / sampleDegrees) * ((e - w) / sampleDegrees) > MAX_SAMPLES) return [];
    // The areas the reach box touches: its corners, and with `sampleDegrees` (areas smaller than the box)
    // the ones between them too.
    const along = (from, to) => {
      if (!sampleDegrees) return [from, to];
      const points = [];
      for (let at = from; at < to; at += sampleDegrees) points.push(at);
      return [...points, to];
    };
    const touched = new Set();
    for (const lat of along(s, n)) {
      for (const lng of along(w, e)) touched.add(encodeGeohash(lat, lng, precision));
    }
    const held = [...touched].filter((area) => current.regions[area]);
    if (held.length > keptAreas) return [];
    const lists = await Promise.all(held.map((area) => areaElements(source, area)));
    // As Overpass: an element counts when any of it is in the box.
    const inside = lists.flat().filter((el) => el.lat - el.halfLat <= box.north && el.lat + el.halfLat >= box.south
      && el.lon - el.halfLng <= box.east && el.lon + el.halfLng >= box.west);
    const away = (el) => (el.lat - middle.latitude) ** 2 + (el.lon - middle.longitude) ** 2;
    const kept = inside.length <= maxCellElements ? inside
      : inside.sort((a, b) => away(a) - away(b)).slice(0, maxCellElements);
    // Overpass's order (nodes, then ways, each by id): toPlaces keeps the first of same-named neighbors.
    return kept.sort((a, b) => (a.type === b.type ? a.id - b.id : a.type < b.type ? -1 : 1));
  }

  /** How old the list is: { asOf } (when the map data was copied, ISO), or null when no list can be read just now. */
  async function about() {
    const source = await currentManifest();
    return source ? { asOf: source.manifest.osm_data_as_of || source.manifest.built_at || null } : null;
  }

  function status() {
    return {
      mode: localState ? 'local' : (manifest ? 'remote' : 'unloaded'),
      data: localState?.manifest?.data || manifest?.data || null,
      cachedAreas: areas.size,
    };
  }

  return { elementsIn, elementsInArea, about, setLocalFiles, status };
}

// An empty PLACES_INDEX_URL turns the index off (every area asks Overpass).
const plans = createIndexReader({
  manifestUrl: process.env.PLACES_INDEX_URL ?? `${RELEASE_URL}/manifest.json`,
  precision: PRECISION,
  logPrefix: 'plans.places',
  userAgent: 'Pantopus/1.0 (Nearby Plans place picker)',
  keptAreas: 40,
  // Overpass answers at most 1,500 elements a cell; a downtown box can hold more. The nearest are kept.
  maxCellElements: 3000,
});

module.exports = { elementsIn: plans.elementsIn, about: plans.about, SELECTORS, createIndexReader, RELEASE_URL };
