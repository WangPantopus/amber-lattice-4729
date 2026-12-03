'use strict';

/**
 * The national business catalog (plan Layer A): every United States storefront and listing from Overture, AllThePlaces
 * and Foursquare, folded into one row per business, searched from one read-only SQLite file on this server's own disk
 * (format.js). The file is built monthly (scripts/business-catalog) and put in place by the watcher (./watcher.js);
 * a request never waits on S3.
 *
 * Every function answers `[]`, `null` or `{ available: false }` when there is no file, and never throws for that.
 * Nothing here returns an email or an owner's name (the file holds none), and a home-like business has no street
 * and its point is its ZIP's middle (the file holds no other).
 *
 * Queries run synchronously on Node's own SQLite (node:sqlite): each takes under a few milliseconds (the search's
 * widest step, a common word across the country, about 30), and a swap to a new month's file happens between two
 * of them.
 */

const logger = require('../../utils/logger');
const { encodeGeohash, decodeGeohashBbox } = require('../../utils/geohash');
const { normalizeUsNumber } = require('../fastCheck/phoneProvider');
const { fold, stateWord, SCHEMA_VERSION } = require('./format');

const SOURCE_LABEL = 'Business listing';
const MAX_WORDS = 6;
// How many rows a step reads before ranking: enough that the best match is among them.
const NEARBY_ROWS = 400;
const WIDER_ROWS = 400;

let live = null; // { db, file, release, built_at, rows, sha256, statements }
let loggedMissing = false;

function sqlite() {
  // Node's own SQLite (22.13 and newer; the production image's node:22 has FTS5). It still prints an experimental
  // warning when first loaded, so it is loaded only when a file is opened. Asked for by name rather than required:
  // scripts/deploy/check-requires.cjs reads prefix-only built-ins as packages.
  return process.getBuiltinModule('node:sqlite');
}

/**
 * Opens a search file read-only and checks it is one this code reads. Throws when it isn't; the watcher then keeps
 * the file it has.
 */
function openFile(file, { sha256 = null } = {}) {
  const { DatabaseSync } = sqlite();
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    const meta = Object.fromEntries(db.prepare('SELECT key, value FROM meta').all().map((r) => [r.key, r.value]));
    if (Number(meta.schema) !== SCHEMA_VERSION) {
      throw new Error(`search file schema ${meta.schema}, this server reads ${SCHEMA_VERSION}`);
    }
    // Reads stay in the page cache the OS keeps; SQLite's own cache stays small.
    db.exec('PRAGMA cache_size = -16000; PRAGMA mmap_size = 268435456; PRAGMA query_only = 1;');
    return {
      db,
      file,
      release: meta.release || null,
      built_at: meta.built_at || null,
      rows: Number(meta.rows) || 0,
      sha256,
      statements: new Map(),
    };
  } catch (err) {
    db.close();
    throw err;
  }
}

/** Makes `next` (from openFile) the file every query reads, and closes the one it replaces. Returns the old path. */
function swap(next) {
  const old = live;
  live = next;
  loggedMissing = false;
  if (old) {
    try { old.db.close(); } catch (err) { logger.warn('business_catalog.close_failed', { error: err.message }); }
  }
  return old ? old.file : null;
}

function close() {
  swap(null);
}

function prepared(sql) {
  let statement = live.statements.get(sql);
  if (!statement) {
    statement = live.db.prepare(sql);
    live.statements.set(sql, statement);
  }
  return statement;
}

function ready() {
  if (live) return true;
  if (!loggedMissing) {
    loggedMissing = true;
    logger.info('business_catalog.unavailable');
  }
  return false;
}

function status() {
  if (!live) return { available: false, release: null, built_at: null, rows: 0, path: null, sha256: null };
  return { available: true, release: live.release, built_at: live.built_at, rows: live.rows, path: live.file,
    sha256: live.sha256 };
}

// ---------------------------------------------------------------- shaping a row

const SOCIAL_HOSTS = [
  ['facebook', /(^|\.)(facebook\.com|fb\.com|fb\.me)$/],
  ['instagram', /(^|\.)instagram\.com$/],
  ['tiktok', /(^|\.)tiktok\.com$/],
  ['x', /(^|\.)(twitter\.com|x\.com)$/],
  ['yelp', /(^|\.)yelp\.com$/],
  ['youtube', /(^|\.)(youtube\.com|youtu\.be)$/],
  ['linkedin', /(^|\.)linkedin\.com$/],
  ['pinterest', /(^|\.)pinterest\.com$/],
];

function socialsOf(json) {
  if (!json) return {};
  let urls;
  try { urls = JSON.parse(json); } catch { return {}; }
  const out = {};
  for (const url of Array.isArray(urls) ? urls : []) {
    let host;
    try { host = new URL(url).hostname.toLowerCase(); } catch { continue; }
    const kind = (SOCIAL_HOSTS.find(([, test]) => test.test(host)) || [])[0];
    if (kind && !out[kind]) out[kind] = url;
  }
  return out;
}

const label = (code) => {
  const words = String(code).replace(/^[a-z_:]+=/, '').replace(/_/g, ' ');
  return words ? words[0].toUpperCase() + words.slice(1) : null;
};

function metres(lat1, lng1, lat2, lng2) {
  if (![lat1, lng1, lat2, lng2].every(Number.isFinite)) return null;
  const rad = Math.PI / 180;
  const a = Math.sin(((lat2 - lat1) * rad) / 2) ** 2
    + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(((lng2 - lng1) * rad) / 2) ** 2;
  return Math.round(6371000 * 2 * Math.asin(Math.sqrt(a)));
}

/** A row of `places` as the contract's CatalogPlace (CONTRACT.md 4.2). */
function placeOf(row, from = null) {
  let hours = null;
  if (row.hours_json) {
    try { hours = JSON.parse(row.hours_json); } catch { hours = null; }
  }
  let codes = [];
  if (row.categories_json) {
    try { codes = JSON.parse(row.categories_json) || []; } catch { codes = []; }
  }
  const homeLike = row.is_home_like === 1;
  return {
    pantopus_id: row.pantopus_id,
    ids: { overture_id: row.overture_id || null, fsq_id: row.fsq_id || null, atp_id: row.atp_id || null },
    name: row.name,
    brand: row.brand || null,
    category: row.category || null,
    categories: [...new Set(codes.map(label).filter(Boolean))],
    street: homeLike ? null : row.street || null,
    city: row.city || null,
    state: row.state || null,
    zipcode: row.zipcode || null,
    lat: row.lat ?? null,
    lng: row.lng ?? null,
    phone_e164: row.phone_e164 || null,
    website: row.website || null,
    website_domain: row.website_domain || null,
    socials: socialsOf(row.socials_json),
    hours,
    hours_source: hours ? 'alltheplaces' : null,
    store_url: row.store_url || null,
    open_status: row.open_status === 'open' || row.open_status === 'closed' ? row.open_status : null,
    confidence: row.confidence ?? null,
    source: row.source,
    source_label: SOURCE_LABEL,
    source_date: row.source_date || null,
    home_like: homeLike,
    distance_m: from ? metres(from.lat, from.lng, row.lat, row.lng) : null,
  };
}

// ---------------------------------------------------------------- search

const COLUMNS = `rid, pantopus_id, overture_id, fsq_id, atp_id, source, name, name_fold, brand, category, categories_json,
  street, city, state, zipcode, lat, lng, phone_e164, website, website_domain, socials_json, hours_json, store_url,
  open_status, confidence, source_date, is_home_like`;

/** The nine 6-letter cells around a point (about 3.6 by 1.8 km at mid latitudes). */
function nineCells(lat, lng) {
  const centre = encodeGeohash(lat, lng, 6);
  const box = decodeGeohashBbox(centre);
  const dLat = box.maxLat - box.minLat;
  const dLng = box.maxLng - box.minLng;
  const cells = new Set();
  for (const i of [-1, 0, 1]) {
    for (const j of [-1, 0, 1]) {
      const cLat = Math.max(-89.999, Math.min(89.999, (box.minLat + box.maxLat) / 2 + i * dLat));
      let cLng = (box.minLng + box.maxLng) / 2 + j * dLng;
      if (cLng > 180) cLng -= 360;
      if (cLng < -180) cLng += 360;
      cells.add(encodeGeohash(cLat, cLng, 6));
    }
  }
  return [...cells];
}

/**
 * How well a row's words answer the query's (lower is better): 0 the name is the query, 1 the name starts with it,
 * 2 every query word starts a word of the name, 3 the words are found only with the brand or category.
 */
function matchRank(row, query, words) {
  const name = fold(row.name);
  if (name === query) return 0;
  if (name.startsWith(query)) return 1;
  const nameWords = ` ${name} `;
  if (words.every((w) => nameWords.includes(` ${w}`))) return 2;
  return 3;
}

/** The rows in order (name match, open before closed, nearest, surest), each shaped as a CatalogPlace. */
function rank(rows, query, words, from, want) {
  return rows
    .map((row) => ({
      row,
      match: matchRank(row, query, words),
      closed: row.open_status === 'closed' ? 1 : 0,
      distance: from ? metres(from.lat, from.lng, row.lat, row.lng) : null,
    }))
    .sort((a, b) => a.match - b.match
      || a.closed - b.closed
      || (a.distance ?? Infinity) - (b.distance ?? Infinity)
      || (b.row.confidence ?? 0.8) - (a.row.confidence ?? 0.8))
    .slice(0, want)
    .map((r) => placeOf(r.row, from));
}

const quoted = (words) => words.map((w) => `"${w.replace(/"/g, '')}"`);

/**
 * The FTS5 query for the words: each a prefix of a word of the name, brand or category, all required, quoted so no
 * word is read as an operator; within a town or a state, its words in the city column too.
 */
function ftsQuery(words, { state = null, city = null } = {}) {
  const name = quoted(words).map((w) => `${w}*`).join(' AND ');
  if (!state) return name;
  // A town's own words are a short list; the state's word is long, so it is used only without a town.
  const place = city ? quoted(fold(city).split(' ').filter(Boolean)) : [`"${stateWord(state)}"`];
  return `{name brand category} : (${name}) AND city : (${place.join(' AND ')})`;
}

function nearby(words, lat, lng) {
  const cells = nineCells(lat, lng);
  const tests = words.map(() => 'instr(name_fold, ?) > 0').join(' AND ');
  const rows = prepared(`SELECT ${COLUMNS} FROM places
    WHERE geohash6 IN (${cells.map(() => '?').join(',')}) AND ${tests} LIMIT ${NEARBY_ROWS}`)
    .all(...cells, ...words.map((w) => ` ${w}`));
  return rows;
}

/** The town and state a point is in, as the nearest listed business there says. */
function townAt(lat, lng) {
  const cells = nineCells(lat, lng);
  const rows = prepared(`SELECT city, state, lat, lng FROM places
    WHERE geohash6 IN (${cells.map(() => '?').join(',')}) AND city IS NOT NULL AND state IS NOT NULL LIMIT 300`)
    .all(...cells);
  let best = null;
  for (const row of rows) {
    const d = metres(lat, lng, row.lat, row.lng);
    if (d != null && (!best || d < best.d)) best = { d, city: row.city, state: row.state };
  }
  return best;
}

/**
 * The word index's matches in the town, the state or the whole country: up to WIDER_ROWS of them, in the file's order
 * (by map cell), ranked afterwards by how well the name matches. bm25 would rank every match first, which costs
 * 10 to 100 ms for a common word, and among businesses of one name it orders them no better.
 */
function wider(words, { state = null, city = null } = {}) {
  const ids = prepared(`SELECT rowid FROM places_fts WHERE places_fts MATCH ? LIMIT ${WIDER_ROWS}`)
    .all(ftsQuery(words, { state, city })).map((r) => r.rowid);
  const byRid = prepared(`SELECT ${COLUMNS} FROM places WHERE rid = ?`);
  const wantedCity = city ? city.toLowerCase() : null;
  const rows = [];
  for (const rid of ids) {
    const row = byRid.get(rid);
    // A town's words also match a longer name ("East Portland") and the same name in another state.
    if (row && (!wantedCity || (String(row.city || '').toLowerCase() === wantedCity && row.state === state))) {
      rows.push(row);
    }
  }
  return rows;
}

/**
 * Finds businesses by name: near the point first (its nine map cells), then its town, then its state, then the
 * country, until `limit` are found. `state` and `city` stand in for the point's town when given.
 * @returns {Promise<object[]>} CatalogPlace[]
 */
async function search({ q, lat = null, lng = null, state = null, city = null, limit = 8 } = {}) {
  if (!ready()) return [];
  const query = fold(q);
  const words = query.split(' ').filter(Boolean).slice(0, MAX_WORDS);
  if (!words.length) return [];
  const want = Math.max(1, Math.min(Number(limit) || 8, 50));
  const from = Number.isFinite(Number(lat)) && Number.isFinite(Number(lng)) && lat !== null && lng !== null
    ? { lat: Number(lat), lng: Number(lng) } : null;
  const wantedState = /^[A-Za-z]{2}$/.test(String(state || '').trim()) ? String(state).trim().toUpperCase() : null;
  // The word index keeps beginnings of two letters and more; a lone letter ("J & J") is matched only nearby.
  const indexed = words.filter((w) => w.length >= 2);
  const out = [];
  const seen = new Set();
  const add = (rows) => {
    for (const place of rank(rows, words.join(' '), words, from, want + seen.size)) {
      if (out.length >= want) return;
      if (seen.has(place.pantopus_id)) continue;
      seen.add(place.pantopus_id);
      out.push(place);
    }
  };
  try {
    let town = city && wantedState ? { city: String(city), state: wantedState } : null;
    if (from) {
      add(nearby(words, from.lat, from.lng));
      if (!town) town = townAt(from.lat, from.lng);
    }
    if (indexed.length) {
      if (out.length < want && town) add(wider(indexed, town));
      const inState = wantedState || (town && town.state);
      if (out.length < want && inState) add(wider(indexed, { state: inState }));
      if (out.length < want) add(wider(indexed));
    }
  } catch (err) {
    logger.warn('business_catalog.search_failed', { error: err.message });
  }
  return out;
}

/** Listings with this phone (any common US form). */
async function byPhone(phone, { limit = 5 } = {}) {
  if (!ready()) return [];
  const e164 = normalizeUsNumber(phone);
  if (!e164) return [];
  try {
    return prepared(`SELECT ${COLUMNS} FROM places WHERE phone_e164 = ? LIMIT ?`)
      .all(e164, Math.max(1, Math.min(Number(limit) || 5, 50))).map((row) => placeOf(row));
  } catch (err) {
    logger.warn('business_catalog.phone_failed', { error: err.message });
    return [];
  }
}

/** A website's domain as the file stores it: lowercase host, no scheme, no "www.", no path. */
function domainOf(input) {
  const text = String(input || '').trim().toLowerCase();
  const match = /^(?:[a-z][a-z0-9+.-]*:\/\/)?(?:[^@/]*@)?(?:www\.)?([^/:?#\s]+)/.exec(text);
  const host = match ? match[1].replace(/\.$/, '') : '';
  return /^[a-z0-9.-]+\.[a-z]{2,}$/.test(host) ? host : null;
}

/** Listings whose website is on this domain. */
async function byDomain(domain, { limit = 5 } = {}) {
  if (!ready()) return [];
  const host = domainOf(domain);
  if (!host) return [];
  try {
    return prepared(`SELECT ${COLUMNS} FROM places WHERE website_domain = ? LIMIT ?`)
      .all(host, Math.max(1, Math.min(Number(limit) || 5, 50))).map((row) => placeOf(row));
  } catch (err) {
    logger.warn('business_catalog.domain_failed', { error: err.message });
    return [];
  }
}

const SOURCE_PREFIXES = { ovt: 'overture_id', fsq: 'fsq_id', atp: 'atp_id' };

/**
 * One business by a Pantopus id ('biz_…', also as 'cat:biz_…'), including one since folded into another, or by a
 * source id ('ovt:<id>', 'fsq:<id>', 'atp:<id>').
 */
async function byId(id) {
  if (!ready()) return null;
  const text = String(id || '').trim().replace(/^cat:/, '');
  if (!text || text.length > 200) return null;
  try {
    if (text.startsWith('biz_')) {
      let row = prepared(`SELECT ${COLUMNS} FROM places WHERE pantopus_id = ?`).get(text);
      if (!row) {
        const alias = prepared('SELECT pantopus_id FROM aliases WHERE old_id = ?').get(text);
        if (alias) row = prepared(`SELECT ${COLUMNS} FROM places WHERE pantopus_id = ?`).get(alias.pantopus_id);
      }
      return row ? placeOf(row) : null;
    }
    const [prefix, ...rest] = text.split(':');
    const column = SOURCE_PREFIXES[prefix];
    const sourceId = rest.join(':');
    if (!column || !sourceId) return null;
    let row = prepared(`SELECT ${COLUMNS} FROM places WHERE ${column} = ?`).get(sourceId);
    if (!row) {
      const other = prepared('SELECT rid FROM other_ids WHERE source_key = ?').get(`${prefix}:${sourceId}`);
      if (other) row = prepared(`SELECT ${COLUMNS} FROM places WHERE rid = ?`).get(other.rid);
    }
    return row ? placeOf(row) : null;
  } catch (err) {
    logger.warn('business_catalog.id_failed', { error: err.message });
    return null;
  }
}

module.exports = {
  status, search, byPhone, byDomain, byId,
  // For the watcher (./watcher.js).
  openFile, swap, close,
  // For the measurements in scripts/business-catalog/measure.cjs.
  _internal: { nineCells, domainOf, fold },
};
