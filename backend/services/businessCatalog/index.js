'use strict';

/**
 * The national business catalog (plan Layer A + Wave 1 national registries): every United States storefront and
 * listing from Overture, AllThePlaces and Foursquare, plus terms-verified public registries (NPPES, FMCSA, IRS
 * EO-BMF, state registries and trade licences), folded into one row per business, searched from one read-only SQLite
 * file on this server's own disk (format.js).
 *
 * Reads both schema v1 (place listings only) and schema v2 (place listings + national registries).
 *
 * Privacy invariants:
 *   - No emails and no owner names exist in the search file.
 *   - A home-like or individual row never returns a street (`street: null`).
 *   - A registry-only or individual row never carries map coordinates (`lat: null, lng: null`) and never appears in
 *     nearby map-cell searches.
 *   - An individual row (`is_individual === true`) is NEVER indexed in FTS5 and NEVER returned by `search()`; it is
 *     findable only by exact business number (`byNumber`) or exact phone (`byPhone`).
 *   - A phone that came ONLY from a registry (`phone_is_registry === 1`) is NEVER exposed in `place.phone_e164`
 *     (which is public); it lives only in `place.registry.phone_e164` for server-side masking in /find and SMS/call
 *     proofs in ladder.js.
 */

const logger = require('../../utils/logger');
const { encodeGeohash, decodeGeohashBbox } = require('../../utils/geohash');
const { normalizeUsNumber } = require('../fastCheck/phoneProvider');
const publicRecordSources = require('../../config/publicRecordSources');
const { fold, stateWord, SCHEMA_VERSION, MAX_SCHEMA_VERSION } = require('./format');

const SOURCE_LABEL = 'Business listing';
const MAX_WORDS = 6;
const NEARBY_ROWS = 400;
const WIDER_ROWS = 400;

let live = null; // { db, file, release, built_at, rows, sha256, schema, statements }
let loggedMissing = false;

function sqlite() {
  return process.getBuiltinModule('node:sqlite');
}

function registryLabel(source) {
  return publicRecordSources.SOURCES[source]?.label || 'Public record';
}

/**
 * Opens a search file read-only and checks it is one this code reads (schema v1 or v2).
 * Throws when incompatible so the watcher keeps the file it has.
 */
function openFile(file, { sha256 = null } = {}) {
  const { DatabaseSync } = sqlite();
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    const meta = Object.fromEntries(db.prepare('SELECT key, value FROM meta').all().map((r) => [r.key, r.value]));
    const schema = Number(meta.schema);
    if (schema !== 1 && schema !== SCHEMA_VERSION && schema !== MAX_SCHEMA_VERSION) {
      throw new Error(`search file schema ${meta.schema}, this server reads 1 or ${MAX_SCHEMA_VERSION}`);
    }
    db.exec('PRAGMA cache_size = -16000; PRAGMA mmap_size = 268435456; PRAGMA query_only = 1;');
    return {
      db,
      file,
      release: meta.release || null,
      built_at: meta.built_at || null,
      rows: Number(meta.rows) || 0,
      sha256,
      schema,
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
  return {
    available: true,
    release: live.release,
    built_at: live.built_at,
    rows: live.rows,
    path: live.file,
    sha256: live.sha256,
  };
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

const COMPACT_SOCIALS = {
  fb: ['facebook', 'https://www.facebook.com/'],
  ig: ['instagram', 'https://www.instagram.com/'],
  tt: ['tiktok', 'https://www.tiktok.com/'],
  x: ['x', 'https://x.com/'],
  yp: ['yelp', 'https://www.yelp.com/'],
  yt: ['youtube', 'https://www.youtube.com/'],
  li: ['linkedin', 'https://www.linkedin.com/'],
  pi: ['pinterest', 'https://www.pinterest.com/'],
};

function socialsOf(json) {
  if (!json) return {};
  let parsed;
  try { parsed = JSON.parse(json); } catch { return {}; }
  const out = {};
  if (parsed && !Array.isArray(parsed) && typeof parsed === 'object') {
    for (const [k, v] of Object.entries(parsed)) {
      if (typeof v !== 'string' || !v) continue;
      const spec = COMPACT_SOCIALS[k];
      if (spec) {
        out[spec[0]] = /^https?:\/\//i.test(v) ? v : `${spec[1]}${v.replace(/^\/+/, '')}`;
      } else if (/^https?:\/\//i.test(v)) {
        out[k] = v;
      }
    }
    return out;
  }
  for (const url of Array.isArray(parsed) ? parsed : []) {
    let host;
    try { host = new URL(url).hostname.toLowerCase(); } catch { continue; }
    const kind = (SOCIAL_HOSTS.find(([, test]) => test.test(host)) || [])[0];
    if (kind && !out[kind]) out[kind] = url;
  }
  return out;
}

function parseJson(text, fallback = null) {
  if (!text) return fallback;
  try { return JSON.parse(text); } catch { return fallback; }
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

const DEFAULT_ID_KEY = {
  nppes: 'npi',
  fmcsa: 'usdot',
  irs_eo_bmf: 'ein',
  co_sos: 'state_entity_id',
  ct_sos: 'state_entity_id',
  or_sos: 'state_entity_id',
  ny_dos: 'state_entity_id',
  fl_sunbiz: 'state_entity_id',
  wa_doh_health: 'licence',
  wa_lni_contractor: 'licence',
  or_ccb: 'licence',
  wa_lcb_liquor: 'licence',
  wa_del_childcare: 'licence',
};

const DEFAULT_KIND = {
  nppes: 'health_credential',
  wa_doh_health: 'health_credential',
  fmcsa: 'carrier',
  irs_eo_bmf: 'nonprofit',
  co_sos: 'registration',
  ct_sos: 'registration',
  or_sos: 'registration',
  ny_dos: 'registration',
  fl_sunbiz: 'registration',
  wa_lni_contractor: 'contractor_licence',
  or_ccb: 'contractor_licence',
  wa_lcb_liquor: 'liquor_licence',
  wa_del_childcare: 'childcare_licence',
};

const DEFAULT_STATUS = {
  nppes: 'ACTIVE',
  fmcsa: 'ACTIVE',
  wa_doh_health: 'ACTIVE',
  wa_lni_contractor: 'ACTIVE',
  or_ccb: 'ACTIVE',
  ct_sos: 'ACTIVE',
  irs_eo_bmf: 'Unconditional exemption',
  co_sos: 'Good Standing',
};

const DEFAULT_CATEGORY = {
  nppes: 'Health care provider',
  fmcsa: 'Motor carrier',
  irs_eo_bmf: 'Nonprofit',
  co_sos: 'Business registration',
  ct_sos: 'Business registration',
  or_sos: 'Business registration',
  ny_dos: 'Business registration',
  fl_sunbiz: 'Business registration',
};

/** Loads optional registry_meta for one row (schema v2 only). */
function registryMetaOf(row) {
  if (!live || live.schema < 2) return null;
  const meta = prepared(`SELECT reg_source, reg_source_id, kind, status, since, licence,
    identifiers_json, facts_json, reg_phone_e164 FROM registry_meta WHERE rid = ?`).get(row.rid);
  if (!meta) return null;
  const regSource = meta.reg_source || row.source;
  const phoneIsRegistry = row.phone_is_registry === 1;
  const regPhone = meta.reg_phone_e164 || (phoneIsRegistry ? row.phone_e164 : null) || null;
  const defaultKey = DEFAULT_ID_KEY[regSource];
  const identifiers = parseJson(meta.identifiers_json, null)
    || (defaultKey && meta.reg_source_id ? { [defaultKey]: meta.reg_source_id } : {});
  const status = meta.status === '' ? null : (meta.status || DEFAULT_STATUS[regSource] || null);
  return {
    source: regSource,
    source_id: meta.reg_source_id,
    source_label: registryLabel(regSource),
    kind: meta.kind || DEFAULT_KIND[regSource] || 'registration',
    status,
    since: meta.since ?? null,
    licence: meta.licence || identifiers.licence || null,
    identifiers,
    facts: parseJson(meta.facts_json, {}) || {},
    phone_e164: regPhone,
  };
}

/** A row of `places` (plus optional `registry_meta`) as the contract's CatalogPlace. */
function placeOf(row, from = null) {
  const hours = parseJson(row.hours_json, null);
  const homeLike = row.is_home_like === 1;
  const isIndividual = row.is_individual === 1;
  const hasPlaceListing = live && live.schema >= 2 ? row.has_place_listing === 1 : true;
  const category = row.category || (!hasPlaceListing ? DEFAULT_CATEGORY[row.source] || null : null);
  const codes = parseJson(row.categories_json, []) || [];
  const categories = codes.length
    ? [...new Set(codes.map(label).filter(Boolean))]
    : (category ? [category] : []);
  const phoneIsRegistry = live && live.schema >= 2 && row.phone_is_registry === 1;
  const registry = registryMetaOf(row);
  // Public place phone only; a registry-only phone stays strictly in registry.phone_e164 (never public).
  const publicPhone = phoneIsRegistry ? null : (row.phone_e164 || null);
  const website = row.website || (row.website_domain ? `https://${row.website_domain}` : null);
  const lat = hasPlaceListing && !isIndividual ? (row.lat ?? null) : null;
  const lng = hasPlaceListing && !isIndividual ? (row.lng ?? null) : null;
  const openStatus = row.open_status === 'open' || row.open_status === 'closed'
    ? row.open_status
    : (!hasPlaceListing && live && live.schema >= 2 ? 'open' : null);
  return {
    pantopus_id: row.pantopus_id,
    ids: {
      overture_id: row.overture_id || null,
      fsq_id: row.fsq_id || null,
      atp_id: row.atp_id || null,
      ...(registry ? { [`${registry.source}_id`]: registry.source_id } : {}),
    },
    name: row.name,
    brand: row.brand || null,
    category,
    categories,
    street: homeLike || isIndividual ? null : row.street || null,
    city: row.city || null,
    state: row.state || null,
    zipcode: row.zipcode || null,
    lat,
    lng,
    phone_e164: publicPhone,
    website,
    website_domain: row.website_domain || null,
    socials: socialsOf(row.socials_json),
    hours,
    hours_source: hours ? 'alltheplaces' : null,
    store_url: row.store_url || null,
    open_status: openStatus,
    confidence: row.confidence ?? null,
    source: row.source,
    source_label: hasPlaceListing ? SOURCE_LABEL : (registry ? registry.source_label : SOURCE_LABEL),
    source_date: row.source_date || (live?.built_at ? live.built_at.slice(0, 10) : null),
    home_like: homeLike || isIndividual,
    has_place_listing: hasPlaceListing,
    is_individual: isIndividual,
    registry,
    distance_m: from && lat != null && lng != null ? metres(from.lat, from.lng, lat, lng) : null,
  };
}

// ---------------------------------------------------------------- search

const COLUMNS_V1 = `rid, pantopus_id, overture_id, fsq_id, atp_id, source, name, name_fold, brand, category, categories_json,
  street, city, state, zipcode, lat, lng, phone_e164, website, website_domain, socials_json, hours_json, store_url,
  open_status, confidence, source_date, is_home_like`;

const COLUMNS_V2 = `${COLUMNS_V1}, has_place_listing, is_individual, phone_is_registry`;

const columns = () => (live && live.schema >= 2 ? COLUMNS_V2 : COLUMNS_V1);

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

function matchRank(row, query, words) {
  const name = fold(row.name);
  if (name === query) return 0;
  if (name.startsWith(query)) return 1;
  const nameWords = ` ${name} `;
  if (words.every((w) => nameWords.includes(` ${w}`))) return 2;
  return 3;
}

/** The rows in order (name match, open before closed, nearest, place before registry-only, surest). */
function rank(rows, query, words, from, want) {
  return rows
    .map((row) => ({
      row,
      match: matchRank(row, query, words),
      closed: row.open_status === 'closed' ? 1 : 0,
      distance: from && row.lat != null && row.lng != null ? metres(from.lat, from.lng, row.lat, row.lng) : null,
      placeFirst: live && live.schema >= 2 && row.has_place_listing === 0 ? 1 : 0,
    }))
    .sort((a, b) => a.match - b.match
      || a.closed - b.closed
      || (a.distance ?? Infinity) - (b.distance ?? Infinity)
      || a.placeFirst - b.placeFirst
      || (b.row.confidence ?? 0.8) - (a.row.confidence ?? 0.8))
    .slice(0, want)
    .map((r) => placeOf(r.row, from));
}

const quoted = (words) => words.map((w) => `"${w.replace(/"/g, '')}"`);

function ftsQuery(words, { state = null, city = null } = {}) {
  const name = quoted(words).map((w) => `${w}*`).join(' AND ');
  if (!state) return name;
  const place = city ? quoted(fold(city).split(' ').filter(Boolean)) : [`"${stateWord(state)}"`];
  return `{name brand category} : (${name}) AND city : (${place.join(' AND ')})`;
}

function nearby(words, lat, lng) {
  const cells = nineCells(lat, lng);
  const tests = words.map(() => 'instr(name_fold, ?) > 0').join(' AND ');
  const rows = prepared(`SELECT ${columns()} FROM places
    WHERE geohash6 IN (${cells.map(() => '?').join(',')}) AND name_fold IS NOT NULL AND ${tests} LIMIT ${NEARBY_ROWS}`)
    .all(...cells, ...words.map((w) => ` ${w}`));
  return rows;
}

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

function wider(words, { state = null, city = null, placeOnly = false } = {}) {
  const ids = prepared(`SELECT rowid FROM places_fts WHERE places_fts MATCH ? LIMIT ${WIDER_ROWS}`)
    .all(ftsQuery(words, { state, city })).map((r) => r.rowid);
  const byRid = prepared(`SELECT ${columns()} FROM places WHERE rid = ?`);
  const wantedCity = city ? city.toLowerCase() : null;
  const rows = [];
  for (const rid of ids) {
    const row = byRid.get(rid);
    if (!row) continue;
    // Double privacy guard: individuals are never returned by name search.
    if (row.is_individual === 1) continue;
    if (placeOnly && row.has_place_listing === 0) continue;
    if (!wantedCity || (String(row.city || '').toLowerCase() === wantedCity && row.state === state)) {
      rows.push(row);
    }
  }
  return rows;
}

/**
 * Finds businesses by name: near the point first (its nine map cells), then its town, then its state, then the
 * country, until `limit` are found. Never returns individual-name records.
 * @returns {Promise<object[]>} CatalogPlace[]
 */
async function search({ q, lat = null, lng = null, state = null, city = null, limit = 8, placeOnly = false } = {}) {
  if (!ready()) return [];
  const query = fold(q);
  const words = query.split(' ').filter(Boolean).slice(0, MAX_WORDS);
  if (!words.length) return [];
  const want = Math.max(1, Math.min(Number(limit) || 8, 50));
  const from = Number.isFinite(Number(lat)) && Number.isFinite(Number(lng)) && lat !== null && lng !== null
    ? { lat: Number(lat), lng: Number(lng) } : null;
  const wantedState = /^[A-Za-z]{2}$/.test(String(state || '').trim()) ? String(state).trim().toUpperCase() : null;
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
      if (out.length < want && town) add(wider(indexed, { ...town, placeOnly }));
      const inState = wantedState || (town && town.state);
      if (out.length < want && inState) add(wider(indexed, { state: inState, placeOnly }));
      if (out.length < want) add(wider(indexed, { placeOnly }));
    }
  } catch (err) {
    logger.warn('business_catalog.search_failed', { error: err.message });
  }
  return out;
}

/** Listings and national registry records with this phone (includes individuals on exact phone match). */
async function byPhone(phone, { limit = 5 } = {}) {
  if (!ready()) return [];
  const e164 = normalizeUsNumber(phone);
  if (!e164) return [];
  const want = Math.max(1, Math.min(Number(limit) || 5, 50));
  try {
    const rows = prepared(`SELECT ${columns()} FROM places WHERE phone_e164 = ? LIMIT ?`).all(e164, want);
    if (live.schema >= 2 && rows.length < want) {
      const seen = new Set(rows.map((r) => r.rid));
      const extraRids = prepared('SELECT rid FROM registry_meta WHERE reg_phone_e164 = ? LIMIT ?')
        .all(e164, want).map((r) => r.rid);
      const byRid = prepared(`SELECT ${columns()} FROM places WHERE rid = ?`);
      for (const rid of extraRids) {
        if (seen.has(rid) || rows.length >= want) continue;
        const row = byRid.get(rid);
        if (row) {
          seen.add(rid);
          rows.push(row);
        }
      }
    }
    return rows.map((row) => placeOf(row));
  } catch (err) {
    logger.warn('business_catalog.phone_failed', { error: err.message });
    return [];
  }
}

/** Exact lookup by business number (NPI, USDOT, EIN, licence, UBI, state entity id). Includes individuals. */
async function byNumber(number, { limit = 10 } = {}) {
  if (!ready() || live.schema < 2) return [];
  const clean = String(number || '').replace(/[\s-]/g, '').toUpperCase();
  if (clean.length < 4 || clean.length > 24) return [];
  const want = Math.max(1, Math.min(Number(limit) || 10, 50));
  try {
    const rids = prepared('SELECT rid FROM business_numbers WHERE num = ? LIMIT ?').all(clean, want).map((r) => r.rid);
    const byRid = prepared(`SELECT ${columns()} FROM places WHERE rid = ?`);
    const out = [];
    for (const rid of rids) {
      const row = byRid.get(rid);
      if (row) out.push(placeOf(row));
    }
    return out;
  } catch (err) {
    logger.warn('business_catalog.number_failed', { error: err.message });
    return [];
  }
}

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
    return prepared(`SELECT ${columns()} FROM places WHERE website_domain = ? LIMIT ?`)
      .all(host, Math.max(1, Math.min(Number(limit) || 5, 50))).map((row) => placeOf(row));
  } catch (err) {
    logger.warn('business_catalog.domain_failed', { error: err.message });
    return [];
  }
}

const SOURCE_PREFIXES = { ovt: 'overture_id', fsq: 'fsq_id', atp: 'atp_id' };

/**
 * One business by a Pantopus id ('biz_…', also as 'cat:biz_…'), including one since folded into another, or by a
 * source id ('ovt:<id>', 'fsq:<id>', 'atp:<id>', 'reg:<source>:<source_id>').
 */
async function byId(id) {
  if (!ready()) return null;
  const text = String(id || '').trim().replace(/^cat:/, '');
  if (!text || text.length > 200) return null;
  try {
    if (text.startsWith('biz_')) {
      let row = prepared(`SELECT ${columns()} FROM places WHERE pantopus_id = ?`).get(text);
      if (!row) {
        const alias = prepared('SELECT pantopus_id FROM aliases WHERE old_id = ?').get(text);
        if (alias) row = prepared(`SELECT ${columns()} FROM places WHERE pantopus_id = ?`).get(alias.pantopus_id);
      }
      return row ? placeOf(row) : null;
    }
    const [prefix, ...rest] = text.split(':');
    if (prefix === 'reg' && live.schema >= 2 && rest.length >= 2) {
      const regSource = rest[0];
      const regSourceId = rest.slice(1).join(':');
      const cleanNum = regSourceId.replace(/[\s-]/g, '').toUpperCase();
      const candidates = prepared('SELECT rid FROM business_numbers WHERE num = ? LIMIT 20').all(cleanNum);
      for (const { rid } of candidates) {
        const meta = prepared('SELECT reg_source, reg_source_id FROM registry_meta WHERE rid = ?').get(rid);
        if (!meta || meta.reg_source_id !== regSourceId) continue;
        const row = prepared(`SELECT ${columns()} FROM places WHERE rid = ?`).get(rid);
        if (row && (meta.reg_source || row.source) === regSource) return placeOf(row);
      }
      const other = prepared('SELECT rid FROM other_ids WHERE source_key = ?').get(text);
      if (other) {
        const row = prepared(`SELECT ${columns()} FROM places WHERE rid = ?`).get(other.rid);
        if (row) return placeOf(row);
      }
      return null;
    }
    const column = SOURCE_PREFIXES[prefix];
    const sourceId = rest.join(':');
    if (!column || !sourceId) return null;
    let row = prepared(`SELECT ${columns()} FROM places WHERE ${column} = ?`).get(sourceId);
    if (!row) {
      const other = prepared('SELECT rid FROM other_ids WHERE source_key = ?').get(`${prefix}:${sourceId}`);
      if (other) row = prepared(`SELECT ${columns()} FROM places WHERE rid = ?`).get(other.rid);
    }
    return row ? placeOf(row) : null;
  } catch (err) {
    logger.warn('business_catalog.id_failed', { error: err.message });
    return null;
  }
}

module.exports = {
  status, search, byPhone, byNumber, byDomain, byId,
  // For the watcher (./watcher.js).
  openFile, swap, close,
  // For the measurements in scripts/business-catalog/measure.cjs.
  _internal: { nineCells, domainOf, fold },
};
