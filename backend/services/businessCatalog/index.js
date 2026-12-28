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
 *     nearby map-cell searches. The one exception is a storefront pinned from a public permit (`permit_key`), which the
 *     build lets through its own checks (scripts/business-catalog/lib/storefronts.cjs).
 *   - An individual row (`is_individual === true`) is NEVER indexed in FTS5 and NEVER returned by `search()`; it is
 *     findable only by exact business number (`byNumber`) or exact phone (`byPhone`).
 *   - A phone that came ONLY from a registry (`phone_is_registry === 1`) is NEVER exposed in `place.phone_e164`
 *     (which is public); it lives only in `place.registry.phone_e164` for server-side masking in /find and SMS/call
 *     proofs in ladder.js.
 */

const fs = require('node:fs');
const path = require('node:path');
const logger = require('../../utils/logger');
const { encodeGeohash, decodeGeohashBbox, countGeohashes } = require('../../utils/geohash');
const { normalizeUsNumber } = require('../fastCheck/phoneProvider');
const publicRecordSources = require('../../config/publicRecordSources');
const { permitKey, readPermitKey, sameHouse } = require('../propertyRecords/compactKey');
const { fold, stateWord, SCHEMA_VERSION, MAX_SCHEMA_VERSION } = require('./format');
const searchWords = require('../businessMap/searchWords');
const groups = require('./groups');
const wordSearch = require('./wordSearch');

const SOURCE_LABEL = 'Business listing';
const MAX_WORDS = 6;
const NEARBY_ROWS = 400;
// Of up to so many listings with the typed words, those with the nearest names are read.
const WIDER_ROWS = 4000;
const WIDER_KEEP = 150;
// All the word searches of one lookup together; then it answers with what it has.
const WORDS_MS = 2500;
// Words on millions of rows. Matched whole, not as the start of a longer word: a start is worked out over every row that
// has it before the first is answered.
const COMMON_WORDS = new Set(['llc', 'inc', 'ltd', 'corp', 'corporation', 'company', 'the', 'and', 'for', 'service',
  'services', 'group', 'center', 'store', 'shop', 'association', 'foundation', 'enterprises', 'holdings', 'trucking',
  'transport', 'construction', 'restaurant', 'church', 'health', 'care', 'medical', 'auto', 'home']);
// Trailing legal entity suffixes dropped on a retry when a strict search finds nothing: "Acme Plumbing LLC" still
// finds "Acme Plumbing", and cleanly confirms a miss when a cold-cache "llc" scan runs out of time.
const LEGAL_SUFFIXES = new Set([
  'llc', 'inc', 'incorporated', 'corp', 'corporation', 'co', 'company', 'ltd', 'limited',
  'lp', 'llp', 'lllp', 'pllc', 'pc', 'pa', 'plc',
]);
// The longer words a common one is short for, matched whole beside it: "Acme Corp" is Acme Corporation.
const LONGER_FORMS = {
  inc: ['incorporated'], ltd: ['limited'], corp: ['corporation'], service: ['services'], group: ['groups'], center: ['centers'],
  store: ['stores'], shop: ['shops', 'shopping'], association: ['associates', 'associations'], foundation: ['foundations'],
  transport: ['transportation', 'transporting'], restaurant: ['restaurants'], church: ['churches'], health: ['healthcare', 'healthy'],
  auto: ['autos', 'automotive'], home: ['homes'],
};

// Active read-only catalog handle(s): primary (`catalog.sqlite`) plus optional sibling `registries.sqlite`.
let live = null; // { primary: Handle, registries: Handle | null }
let loggedMissing = false;

function sqlite() {
  return process.getBuiltinModule('node:sqlite');
}

function registryLabel(source) {
  return publicRecordSources.SOURCES[source]?.label || 'Public record';
}

function clampInt(value, fallback, min, max) {
  const parsed = Number.parseInt(String(value ?? ''), 10);
  return Number.isFinite(parsed) ? Math.max(min, Math.min(max, parsed)) : fallback;
}

/** Read-only SQLite tuning pragmas shared by main handles and workers (env-overridable). */
function sqliteReadPragmas({ defaultCacheKb = 65536, defaultMmapBytes = 1073741824 } = {}) {
  const cacheKb = clampInt(process.env.BUSINESS_CATALOG_CACHE_KB, defaultCacheKb, 4096, 524288);
  const mmapBytes = clampInt(process.env.BUSINESS_CATALOG_MMAP_BYTES, defaultMmapBytes, 0, 4294967296);
  return `PRAGMA cache_size = -${cacheKb}; PRAGMA mmap_size = ${mmapBytes}; PRAGMA temp_store = MEMORY; PRAGMA query_only = 1;`;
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
    db.exec(sqliteReadPragmas());
    return {
      db,
      file,
      release: meta.release || null,
      built_at: meta.built_at || null,
      rows: Number(meta.rows) || 0,
      part: meta.part || 'all',
      sha256,
      schema,
      statements: new Map(),
      activeReaders: 0,
      pendingClose: false,
    };
  } catch (err) {
    db.close();
    throw err;
  }
}

/** Opens a sibling `registries.sqlite` beside a local `catalog.sqlite` if present; returns null otherwise. */
function openSiblingRegistries(primaryFile) {
  const sibling = path.join(path.dirname(path.resolve(primaryFile)), 'registries.sqlite');
  if (path.resolve(primaryFile) === sibling || !fs.existsSync(sibling)) return null;
  return openFile(sibling);
}

function closeHandle(handle) {
  if (!handle) return;
  if ((handle.activeReaders || 0) > 0) {
    handle.pendingClose = true;
    return;
  }
  handle.pendingClose = false;
  try { handle.db.close(); } catch (err) { logger.warn('business_catalog.close_failed', { error: err.message }); }
}

function acquireReader(handle) {
  handle.activeReaders = (handle.activeReaders || 0) + 1;
}

function releaseReader(handle) {
  handle.activeReaders = Math.max(0, (handle.activeReaders || 0) - 1);
  if (handle.pendingClose && handle.activeReaders === 0) closeHandle(handle);
}

/**
 * Keeps `handle` open for as long as `fn` runs, across its awaits. A request that reads the file several times (its
 * reads yield to the event loop between them) holds it this way: a new file swapped in meanwhile closes this one
 * only once the request has its answer.
 */
async function withReader(handle, fn) {
  acquireReader(handle);
  try {
    return await fn();
  } finally {
    releaseReader(handle);
  }
}

/**
 * Makes `next` (from openFile) and optional `nextRegistries` the live file(s) every query reads, closing what they
 * replace. Returns the previous primary file path (or null), preserving backward compatibility with callers.
 */
function swap(next, nextRegistries = null) {
  const old = live;
  live = next ? { primary: next, registries: nextRegistries || null } : null;
  loggedMissing = false;
  if (old) {
    closeHandle(old.primary);
    closeHandle(old.registries);
  }
  return old ? old.primary.file : null;
}

function close() {
  swap(null);
}

function prepared(handle, sql) {
  let statement = handle.statements.get(sql);
  if (!statement) {
    statement = handle.db.prepare(sql);
    handle.statements.set(sql, statement);
  }
  return statement;
}

function handles() {
  if (!live) return [];
  return live.registries ? [live.primary, live.registries] : [live.primary];
}

function ready() {
  if (live) return true;
  if (!loggedMissing) {
    loggedMissing = true;
    logger.info('business_catalog.unavailable');
  }
  return false;
}

/** Is this server meant to have a search file and has none open (still downloading, or it doesn't open)? Not the same as finding nothing. */
function missing() {
  return !live && Boolean((process.env.BUSINESS_CATALOG_PATH || '').trim() || (process.env.BUSINESS_CATALOG_BUCKET || '').trim());
}

/** Throws while the search file is missing(): the answer is "couldn't look", never "none". */
function assertLoaded() {
  if (missing()) throw new Error('the business catalog is not loaded');
}

function status() {
  if (!live) {
    return {
      available: false, release: null, built_at: null, rows: 0, path: null, sha256: null,
      registries_available: false, registries_path: null, registries_sha256: null, registries_rows: 0,
    };
  }
  const { primary, registries } = live;
  return {
    available: true,
    release: primary.release,
    built_at: primary.built_at,
    rows: primary.rows + (registries ? registries.rows : 0),
    path: primary.file,
    sha256: primary.sha256,
    registries_available: Boolean(registries),
    registries_path: registries ? registries.file : null,
    registries_sha256: registries ? registries.sha256 : null,
    registries_rows: registries ? registries.rows : 0,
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
  pa_dos: 'state_entity_id',
  tx_franchise: 'state_entity_id',
  wa_doh_health: 'licence',
  wa_lni_contractor: 'licence',
  or_ccb: 'licence',
  wa_lcb_liquor: 'licence',
  wa_del_childcare: 'licence',
  pa_sales_tax: 'licence',
  pa_childcare: 'licence',
  tx_sales_tax: 'licence',
  tx_childcare: 'licence',
  la_businesses: 'licence',
  sf_businesses: 'licence',
  seattle_biz: 'licence',
  de_biz: 'licence',
  de_prof: 'licence',
  de_childcare: 'licence',
  co_tradenames: 'licence',
  co_dora: 'licence',
  co_childcare: 'licence',
  denver_biz: 'licence',
  ct_dcp: 'licence',
  or_bcd: 'licence',
  wa_cpa: 'licence',
  kcmo_biz: 'licence',
  brla_biz: 'licence',
  dc_bbl: 'licence',
  fdic_banks: 'licence',
  ncua_cu: 'licence',
  usda_snap: 'licence',
  sec_adv: 'licence',
  usda_fsis: 'licence',
  cms_providers: 'licence',
  cms_clia: 'licence',
  cms_pos: 'licence',
  king_health: 'licence',
  nola_biz: 'licence',
  co_liquor: 'licence',
  tx_mixed_bev: 'licence',
  buffalo_biz: 'licence',
  ct_auto: 'licence',
  moco_food: 'licence',
  austin_food: 'licence',
  cambridge_food: 'licence',
  boston_food: 'licence',
  pgh_food: 'licence',
  clark_food: 'licence',
  or_olcc_liquor: 'licence',
  dc_corp: 'state_entity_id',
  tx_tdlr: 'licence',
  tx_insurance: 'licence',
  fl_dbpr: 'licence',
  ny_liquor: 'licence',
  ny_beauty: 'licence',
  ny_contractors: 'licence',
  ny_food_retail: 'licence',
  ny_food_service: 'licence',
  ny_realestate: 'licence',
  mo_liquor: 'licence',
  sd_biz: 'licence',
  berkeley_biz: 'licence',
  nyc_dcwp: 'licence',
  nyc_food: 'licence',
  tacoma_biz: 'licence',
  lasvegas_biz: 'licence',
  tucson_biz: 'licence',
  philly_biz: 'licence',
  norfolk_biz: 'licence',
  de_food: 'licence',
  pgc_food: 'licence',
  brla_food: 'licence',
  fairfax_food: 'licence',
  louisville_food: 'licence',
  ak_biz: 'licence',
  fl_dbpr_hr: 'licence',
  chicago_biz: 'licence',
  chicago_food: 'licence',
  ny_tobacco: 'licence',
  ny_cannabis: 'licence',
  dc_alcohol: 'licence',
  moco_alcohol: 'licence',
  detroit_biz: 'licence',
  dol_5500: 'ein',
  va_sos: 'state_entity_id',
  va_dpor: 'licence',
  ca_abc: 'licence',
  ca_cslb: 'licence',
  longbeach_biz: 'licence',
  sacramento_biz: 'licence',
  anaheim_biz: 'licence',
  ia_sos: 'state_entity_id',
};

const DEFAULT_STATUS = {
  nppes: 'ACTIVE',
  fmcsa: 'ACTIVE',
  wa_doh_health: 'ACTIVE',
  wa_lni_contractor: 'ACTIVE',
  wa_del_childcare: 'ACTIVE',
  or_ccb: 'ACTIVE',
  or_sos: 'ACTIVE',
  ny_dos: 'ACTIVE',
  fl_sunbiz: 'ACTIVE',
  ct_sos: 'ACTIVE',
  irs_eo_bmf: 'Unconditional exemption',
  co_sos: 'Good Standing',
  pa_dos: 'ACTIVE',
  pa_sales_tax: 'ACTIVE',
  pa_childcare: 'ACTIVE',
  tx_franchise: 'ACTIVE',
  tx_sales_tax: 'ACTIVE',
  tx_childcare: 'ACTIVE',
  la_businesses: 'ACTIVE',
  sf_businesses: 'ACTIVE',
  seattle_biz: 'ACTIVE',
  de_biz: 'ACTIVE',
  de_prof: 'ACTIVE',
  de_childcare: 'ACTIVE',
  co_tradenames: 'ACTIVE',
  co_dora: 'ACTIVE',
  co_childcare: 'ACTIVE',
  denver_biz: 'ACTIVE',
  ct_dcp: 'ACTIVE',
  or_bcd: 'ACTIVE',
  wa_cpa: 'ACTIVE',
  kcmo_biz: 'ACTIVE',
  brla_biz: 'ACTIVE',
  dc_bbl: 'ACTIVE',
  fdic_banks: 'ACTIVE',
  ncua_cu: 'ACTIVE',
  usda_snap: 'ACTIVE',
  sec_adv: 'ACTIVE',
  usda_fsis: 'ACTIVE',
  cms_providers: 'ACTIVE',
  cms_clia: 'ACTIVE',
  cms_pos: 'ACTIVE',
  king_health: 'ACTIVE',
  nola_biz: 'ACTIVE',
  co_liquor: 'ACTIVE',
  tx_mixed_bev: 'ACTIVE',
  buffalo_biz: 'ACTIVE',
  ct_auto: 'ACTIVE',
  moco_food: 'ACTIVE',
  austin_food: 'ACTIVE',
  cambridge_food: 'ACTIVE',
  boston_food: 'ACTIVE',
  pgh_food: 'ACTIVE',
  clark_food: 'ACTIVE',
  or_olcc_liquor: 'ACTIVE',
  sba_loans: 'ACTIVE',
  dc_corp: 'ACTIVE',
  tx_tdlr: 'ACTIVE',
  tx_insurance: 'ACTIVE',
  fl_dbpr: 'ACTIVE',
  ny_liquor: 'ACTIVE',
  ny_beauty: 'ACTIVE',
  ny_contractors: 'ACTIVE',
  ny_food_retail: 'ACTIVE',
  ny_food_service: 'ACTIVE',
  ny_realestate: 'ACTIVE',
  mo_liquor: 'ACTIVE',
  sd_biz: 'ACTIVE',
  berkeley_biz: 'ACTIVE',
  nyc_dcwp: 'ACTIVE',
  nyc_food: 'ACTIVE',
  tacoma_biz: 'ACTIVE',
  lasvegas_biz: 'ACTIVE',
  tucson_biz: 'ACTIVE',
  philly_biz: 'ACTIVE',
  norfolk_biz: 'ACTIVE',
  de_food: 'ACTIVE',
  pgc_food: 'ACTIVE',
  brla_food: 'ACTIVE',
  fairfax_food: 'ACTIVE',
  louisville_food: 'ACTIVE',
  ak_biz: 'ACTIVE',
  fl_dbpr_hr: 'ACTIVE',
  chicago_biz: 'ACTIVE',
  chicago_food: 'ACTIVE',
  ny_tobacco: 'ACTIVE',
  ny_cannabis: 'ACTIVE',
  dc_alcohol: 'ACTIVE',
  moco_alcohol: 'ACTIVE',
  detroit_biz: 'ACTIVE',
  dol_5500: 'ACTIVE',
  irs_ptin: 'ACTIVE',
  va_sos: 'ACTIVE',
  va_dpor: 'ACTIVE',
  ca_abc: 'ACTIVE',
  ca_cslb: 'ACTIVE',
  longbeach_biz: 'ACTIVE',
  sacramento_biz: 'ACTIVE',
  anaheim_biz: 'ACTIVE',
  ia_sos: 'ACTIVE',
  il_sos: 'ACTIVE',
  sec_companies: 'ACTIVE',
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
  pa_dos: 'Business registration',
  tx_franchise: 'Business registration',
  pa_sales_tax: 'Sales tax permit',
  tx_sales_tax: 'Sales tax permit',
  la_businesses: 'Business registration',
  sf_businesses: 'Business registration',
  seattle_biz: 'Business registration',
  de_biz: 'Business license',
  co_tradenames: 'Trade name',
  denver_biz: 'Business license',
  kcmo_biz: 'Business license',
  brla_biz: 'Business registration',
  dc_bbl: 'Business license',
  wa_cpa: 'CPA',
  fdic_banks: 'Bank branch',
  ncua_cu: 'Credit union branch',
  usda_snap: 'Grocery store',
  sec_adv: 'Registered investment adviser',
  usda_fsis: 'USDA food establishment',
  cms_providers: 'Health care provider',
  cms_clia: 'Clinical laboratory',
  cms_pos: 'Healthcare facility',
  king_health: 'Food establishment',
  nola_biz: 'Business license',
  co_liquor: 'Liquor license',
  tx_mixed_bev: 'Liquor license',
  buffalo_biz: 'Business license',
  ct_auto: 'Auto dealer / repairer',
  moco_food: 'Food establishment',
  austin_food: 'Food establishment',
  cambridge_food: 'Food establishment',
  boston_food: 'Food establishment',
  pgh_food: 'Food establishment',
  clark_food: 'Food establishment',
  or_olcc_liquor: 'Liquor license',
  sba_loans: 'Small business',
  dc_corp: 'Business registration',
  tx_tdlr: 'Trade license',
  tx_insurance: 'Insurance agency',
  fl_dbpr: 'Contractor',
  ny_liquor: 'Liquor license',
  ny_beauty: 'Salon / barbershop',
  ny_contractors: 'Contractor',
  ny_food_retail: 'Retail food store',
  ny_food_service: 'Food establishment',
  ny_realestate: 'Real estate license',
  mo_liquor: 'Liquor license',
  sd_biz: 'Business registration',
  berkeley_biz: 'Business license',
  nyc_dcwp: 'Business license',
  nyc_food: 'Food establishment',
  tacoma_biz: 'Business license',
  lasvegas_biz: 'Business license',
  tucson_biz: 'Business license',
  philly_biz: 'Business license',
  norfolk_biz: 'Business license',
  de_food: 'Food establishment',
  pgc_food: 'Food establishment',
  brla_food: 'Food establishment',
  fairfax_food: 'Food establishment',
  louisville_food: 'Food establishment',
  ak_biz: 'Business license',
  fl_dbpr_hr: 'Restaurant',
  chicago_biz: 'Business license',
  chicago_food: 'Food establishment',
  ny_tobacco: 'Retail store',
  ny_cannabis: 'Cannabis license',
  dc_alcohol: 'Liquor license',
  moco_alcohol: 'Liquor license',
  detroit_biz: 'Business license',
  dol_5500: 'Employer',
  irs_ptin: 'Tax preparation',
  va_sos: 'Business registration',
  va_dpor: 'Professional license',
  ca_abc: 'Liquor licence',
  ca_cslb: 'Contractor',
  longbeach_biz: 'Business license',
  sacramento_biz: 'Business license',
  anaheim_biz: 'Business license',
  ia_sos: 'Business registration',
  il_sos: 'Business registration',
  sec_companies: 'Public company',
};

/** Loads optional registry_meta for one row (schema v2 only). */
function registryMetaOf(handle, row) {
  if (!handle || handle.schema < 2) return null;
  const meta = prepared(handle, `SELECT reg_source, reg_source_id, kind, status, since, licence,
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
    kind: meta.kind || publicRecordSources.SOURCES[regSource]?.kind || 'registration',
    status,
    since: meta.since ?? null,
    licence: meta.licence || identifiers.licence || null,
    identifiers,
    facts: parseJson(meta.facts_json, {}) || {},
    phone_e164: regPhone,
  };
}

/** Can the map show this row: a place listing, or a storefront pinned from a public permit; never an individual. */
const onMap = (handle, row) => !handle || handle.schema < 2
  || ((row.has_place_listing === 1 || Boolean(row.permit_key)) && row.is_individual !== 1);

/** A row of `places` (plus optional `registry_meta`) as the contract's CatalogPlace. */
function placeOf(handle, row, from = null) {
  const hours = parseJson(row.hours_json, null);
  const homeLike = row.is_home_like === 1;
  const isIndividual = row.is_individual === 1 || groups.atSomeonesHome(row);
  const hasPlaceListing = handle && handle.schema >= 2 ? row.has_place_listing === 1 : true;
  const category = row.category || (!hasPlaceListing ? DEFAULT_CATEGORY[row.source] || null : null);
  const codes = parseJson(row.categories_json, []) || [];
  const categories = codes.length
    ? [...new Set(codes.map(label).filter(Boolean))]
    : (category ? [category] : []);
  const phoneIsRegistry = handle && handle.schema >= 2 && row.phone_is_registry === 1;
  const registry = registryMetaOf(handle, row);
  // Public place phone only; a registry-only phone stays strictly in registry.phone_e164 (never public).
  const publicPhone = phoneIsRegistry ? null : (row.phone_e164 || null);
  const website = row.website || (row.website_domain ? `https://${row.website_domain}` : null);
  const shown = onMap(handle, row) && !isIndividual;
  const lat = shown ? (row.lat ?? null) : null;
  const lng = shown ? (row.lng ?? null) : null;
  const openStatus = row.open_status === 'open' || row.open_status === 'closed'
    ? row.open_status
    : (!hasPlaceListing && handle && handle.schema >= 2 ? 'open' : null);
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
    source_date: row.source_date || (handle?.built_at ? handle.built_at.slice(0, 10) : null),
    home_like: homeLike || isIndividual,
    has_place_listing: hasPlaceListing,
    // On the map, which a storefront known only from a public permit is too.
    on_map: shown,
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

const columns = (handle) => {
  if (!handle || handle.schema < 2) return COLUMNS_V1;
  return extrasOf(handle).permitKey ? `${COLUMNS_V2}, permit_key` : COLUMNS_V2;
};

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
  if (name.startsWith(`${query} `)) return 1;
  const nameWords = ` ${name} `;
  // Whole words before the beginnings of longer ones: "Meta" is Meta Platforms before it is Metal Coat Tile.
  if (words.every((w) => nameWords.includes(` ${w} `))) return 2;
  if (name.startsWith(query)) return 3;
  if (words.every((w) => nameWords.includes(` ${w}`))) return 4;
  return 5;
}

/** The rows in order (name match, open before closed, nearest, place before registry-only, surest). */
function rank(entries, query, words, from, want) {
  return entries
    .map(({ handle, row }) => ({
      handle,
      row,
      match: matchRank(row, query, words),
      closed: row.open_status === 'closed' ? 1 : 0,
      distance: from && row.lat != null && row.lng != null ? metres(from.lat, from.lng, row.lat, row.lng) : null,
      placeFirst: onMap(handle, row) ? 0 : 1,
    }))
    .sort((a, b) => a.match - b.match
      || a.closed - b.closed
      || (a.distance ?? Infinity) - (b.distance ?? Infinity)
      || a.placeFirst - b.placeFirst
      || (b.row.confidence ?? 0.8) - (a.row.confidence ?? 0.8))
    .slice(0, want)
    .map((r) => placeOf(r.handle, r.row, from));
}

const quoted = (words) => words.map((w) => `"${w.replace(/"/g, '')}"`);

/** A word as the start of longer ones, or, when it is on millions of rows, whole beside the longer ones it is short for. */
function startOf(word) {
  const [w] = quoted([word]);
  // One letter as a beginning would be nearly every name.
  if (word.length < 2) return w;
  if (!COMMON_WORDS.has(word)) return `${w}*`;
  const longer = Object.hasOwn(LONGER_FORMS, word) ? LONGER_FORMS[word] : [];
  return longer.length ? `(${[w, ...quoted(longer)].join(' OR ')})` : w;
}

/** `whole`: only names that hold the words as they were typed, for the ones to read first. */
function ftsQuery(words, { state = null, city = null, whole = false } = {}) {
  const name = (whole ? quoted(words) : words.map(startOf)).join(' AND ');
  if (!state) return name;
  const place = city ? quoted(fold(city).split(' ').filter(Boolean)) : [`"${stateWord(state)}"`];
  return `{name brand category} : (${name}) AND city : (${place.join(' AND ')})`;
}

function nearby(words, lat, lng) {
  const handle = live.primary;
  const cells = nineCells(lat, lng);
  const tests = words.map(() => 'instr(name_fold, ?) > 0').join(' AND ');
  const rows = prepared(handle, `SELECT ${columns(handle)} FROM places
    WHERE geohash6 IN (${cells.map(() => '?').join(',')}) AND name_fold IS NOT NULL AND ${tests} LIMIT ${NEARBY_ROWS}`)
    .all(...cells, ...words.map((w) => ` ${w}`));
  return rows.map((row) => ({ handle, row }));
}

function townAt(lat, lng) {
  const handle = live.primary;
  const cells = nineCells(lat, lng);
  const rows = prepared(handle, `SELECT city, state, lat, lng FROM places
    WHERE geohash6 IN (${cells.map(() => '?').join(',')}) AND city IS NOT NULL AND state IS NOT NULL LIMIT 300`)
    .all(...cells);
  let best = null;
  for (const row of rows) {
    const d = metres(lat, lng, row.lat, row.lng);
    if (d != null && (!best || d < best.d)) best = { d, city: row.city, state: row.state };
  }
  return best;
}

async function widerInHandle(handle, words, { state = null, city = null, placeOnly = false, time, query } = {}) {
  if (placeOnly && handle.part === 'registries') return [];
  const ids = await wordSearch.rowIds({ file: handle.file, files: handles().map((h) => h.file),
    match: ftsQuery(words, { state, city }), first: ftsQuery(words, { state, city, whole: true }), limit: WIDER_ROWS, keep: WIDER_KEEP, query, state, city, until: time.until });
  // Not answered in time, or a new file went live meanwhile and this one is closed.
  if (!ids || !handles().includes(handle)) { time.missed = true; return []; }
  const byRid = prepared(handle, `SELECT ${columns(handle)} FROM places WHERE rid = ?`);
  const wantedCity = city ? city.toLowerCase() : null;
  const entries = [];
  for (const rid of ids) {
    const row = byRid.get(rid);
    if (!row) continue;
    // Double privacy guard: individuals, and what stands at someone's home, are never returned by name search.
    if (row.is_individual === 1 || groups.atSomeonesHome(row)) continue;
    if (placeOnly && !onMap(handle, row)) continue;
    if (!wantedCity || (String(row.city || '').toLowerCase() === wantedCity && row.state === state)) {
      entries.push({ handle, row });
    }
  }
  return entries;
}

// Of the companies one name can mean, this many, and none much less known than the first: "linkedin" is not LinkedIn Learning.
const KNOWN_MOST = 2;
const AROUND_M = 40000;

/**
 * The headquarters of the companies known by just this name (the build's `known_names`, lib/headquarters.cjs), the better
 * known first: "tesla" is Tesla in Austin before any of its shops. `placeOnly`: the one the map can show.
 */
function headquartersOf(words, { state = null, city = null, placeOnly = false } = {}) {
  const typed = words.join(' ');
  const plain = typed.replace(/ (headquarters?|hq|corporate|head office|home office|main office)$/, '');
  const names = [...new Set([typed, plain, (withoutLegalSuffix(plain.split(' ')) || []).join(' ')])].filter((name) => name.length >= 2);
  const found = new Map();
  for (const handle of handles()) {
    if (!extrasOf(handle).knownNames || (placeOnly && handle.part === 'registries')) continue;
    for (const name of names) {
      for (const known of prepared(handle, 'SELECT company, weight, rid FROM known_names WHERE name = ?').all(name)) {
        const row = prepared(handle, `SELECT ${columns(handle)} FROM places WHERE rid = ?`).get(known.rid);
        if (!row || row.is_individual === 1 || (placeOnly && !onMap(handle, row))) continue;
        if ((state && row.state !== state) || (city && String(row.city || '').toLowerCase() !== city.toLowerCase())) continue;
        // One company can have two: its filing's address, and the listing on the map. The map's leads if it is at that address.
        const other = found.get(known.company);
        const shown = onMap(handle, row);
        const better = !other || (shown === onMap(other.handle, other.row) ? false : shown === (row.zipcode === other.row.zipcode));
        if (better) found.set(known.company, { handle, row, company: known.company, weight: known.weight });
      }
    }
  }
  // Google and Alphabet, known by one name in one building, are one line.
  const lines = new Map();
  const seats = [...found.values()].sort((a, b) => b.weight - a.weight);
  for (const seat of seats.filter(({ weight }) => weight * 2 >= seats[0].weight)) {
    const line = `${fold(seat.row.name)}|${seat.row.zipcode || seat.row.city}`;
    if (!lines.has(line)) lines.set(line, seat);
  }
  return [...lines.values()].slice(0, KNOWN_MOST);
}

/**
 * For a list that is ordered elsewhere (services/businessMap/suggest.js): the headquarters on the map of the companies known
 * by what was typed, and whether a name is one of theirs.
 * @returns {{ places: object[], isOwn: (name: string) => boolean }}
 */
function headquarters(q, from = null) {
  const words = fold(q).split(' ').filter(Boolean).slice(0, MAX_WORDS);
  const seats = ready() && words.length ? headquartersOf(words, { placeOnly: true }) : [];
  const typed = words.join(' ');
  const companies = seats.map((seat) => seat.company);
  return {
    places: seats.map(({ handle, row }) => ({ ...placeOf(handle, row, from), headquarters: true })),
    isOwn: (name) => fold(name) === typed || isNameOf(fold(name), companies),
  };
}

/** Whether one of these companies is known by this (folded) name. */
function isNameOf(name, companies) {
  return handles().some((handle) => extrasOf(handle).knownNames
    && companies.some((company) => prepared(handle, 'SELECT 1 FROM known_names WHERE name = ? AND company = ?').get(name, company)));
}

/** Drops trailing legal entity words ("Acme Plumbing LLC" -> ["acme", "plumbing"]), or null when nothing changes. */
function withoutLegalSuffix(words) {
  let end = words.length;
  while (end > 1 && LEGAL_SUFFIXES.has(words[end - 1])) end -= 1;
  const trimmed = words.slice(0, end);
  return trimmed.length < words.length && trimmed.some((w) => w.length >= 2) ? trimmed : null;
}

async function wider(words, opts) {
  const { primary, registries } = live || {};
  if (!primary) return [];
  if (opts?.placeOnly || !registries) return widerInHandle(primary, words, opts);
  const [primaryEntries, registryEntries] = await Promise.all([
    widerInHandle(primary, words, opts),
    widerInHandle(registries, words, opts),
  ]);
  return [...primaryEntries, ...registryEntries];
}

/**
 * Finds businesses by name: near the point first (its nine map cells), then its town, then its state, then the
 * country, until `limit` are found. Never returns individual-name records. Rejects when nothing was found because the
 * search was too busy or too slow to finish.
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
  const out = [];
  const seen = new Set();
  const time = { until: Date.now() + WORDS_MS, missed: false };
  const add = (rows, rankWords) => {
    for (const place of rank(rows, rankWords.join(' '), rankWords, from, want + seen.size)) {
      if (out.length >= want) return;
      if (seen.has(place.pantopus_id)) continue;
      seen.add(place.pantopus_id);
      out.push(place);
    }
  };
  let town = city && wantedState ? { city: String(city), state: wantedState } : null;
  if (from && !town) town = townAt(from.lat, from.lng);
  const inState = wantedState || (town && town.state);
  const runPass = async (passWords, passTime) => {
    // "A & A Construction" is a name of its own among all the constructions; one letter alone is too little to look for.
    const indexed = passWords.some((w) => w.length >= 2) ? passWords : [];
    const typed = passWords.join(' ');
    if (from) add(nearby(passWords, from.lat, from.lng), passWords);
    if (indexed.length) {
      if (out.length < want && town) add(await wider(indexed, { ...town, placeOnly, time: passTime, query: typed }), passWords);
      if (out.length < want && inState) add(await wider(indexed, { state: inState, placeOnly, time: passTime, query: typed }), passWords);
      if (out.length < want) add(await wider(indexed, { placeOnly, time: passTime, query: typed }), passWords);
    }
  };
  try {
    await runPass(words, time);
    if (!out.length) {
      const stripped = withoutLegalSuffix(words);
      if (stripped) {
        // Retry without trailing legal suffixes ("LLC", "Inc", ...): finds businesses listed under their trading name,
        // and when this broader search finishes cleanly with 0 hits it also proves the stricter search had no matches.
        const retryTime = { until: Date.now() + WORDS_MS, missed: false };
        await runPass(stripped, retryTime);
        time.missed = retryTime.missed;
      }
    }
  } catch (err) {
    logger.warn('business_catalog.search_failed', { error: err.message });
  }
  try {
    const seats = headquartersOf(words, { state: wantedState, city: wantedState ? city : null, placeOnly })
      .map(({ handle, row, company }) => ({ company, place: { ...placeOf(handle, row, from), headquarters: true } }));
    if (seats.length) {
      const typed = words.join(' ');
      const companies = seats.map((seat) => seat.company);
      const others = out.filter((place) => !seats.some((seat) => seat.place.pantopus_id === place.pantopus_id));
      // Somebody who said where they are gets the company's own places around them first (the nearest Costco Wholesale for
      // "costco"), but not Apple Tree Day Care before Apple.
      const around = new Set(from ? others.filter((place) => place.distance_m != null && place.distance_m <= AROUND_M
        && (fold(place.name) === typed || isNameOf(fold(place.name), companies))).slice(0, Math.max(0, want - seats.length)) : []);
      out.splice(0, out.length, ...[...around, ...seats.map((seat) => seat.place), ...others.filter((place) => !around.has(place))].slice(0, want));
    }
  } catch (err) {
    logger.warn('business_catalog.headquarters_failed', { error: err.message });
  }
  // Nothing found because the search didn't finish is not "no such business".
  if (!out.length && time.missed) throw new Error('The word search was not answered in time');
  return out;
}

/** Listings and national registry records with this phone (includes individuals on exact phone match). */
async function byPhone(phone, { limit = 5 } = {}) {
  if (!ready()) return [];
  const e164 = normalizeUsNumber(phone);
  if (!e164) return [];
  const want = Math.max(1, Math.min(Number(limit) || 5, 50));
  try {
    const out = [];
    const seenPid = new Set();
    for (const handle of handles()) {
      if (out.length >= want) break;
      const rows = prepared(handle, `SELECT ${columns(handle)} FROM places WHERE phone_e164 = ? LIMIT ?`).all(e164, want);
      const seenRid = new Set(rows.map((r) => r.rid));
      for (const row of rows) {
        if (seenPid.has(row.pantopus_id) || out.length >= want) continue;
        seenPid.add(row.pantopus_id);
        out.push(placeOf(handle, row));
      }
      if (handle.schema >= 2 && out.length < want) {
        const extraRids = prepared(handle, 'SELECT rid FROM registry_meta WHERE reg_phone_e164 = ? LIMIT ?')
          .all(e164, want).map((r) => r.rid);
        const byRid = prepared(handle, `SELECT ${columns(handle)} FROM places WHERE rid = ?`);
        for (const rid of extraRids) {
          if (seenRid.has(rid) || out.length >= want) continue;
          const row = byRid.get(rid);
          if (row && !seenPid.has(row.pantopus_id)) {
            seenRid.add(rid);
            seenPid.add(row.pantopus_id);
            out.push(placeOf(handle, row));
          }
        }
      }
    }
    return out;
  } catch (err) {
    logger.warn('business_catalog.phone_failed', { error: err.message });
    throw err; // couldn't look: not the same as none
  }
}

/** Exact lookup by business number (NPI, USDOT, EIN, licence, UBI, state entity id). Includes individuals. */
async function byNumber(number, { limit = 10 } = {}) {
  if (!ready()) return [];
  const clean = String(number || '').replace(/[\s-]/g, '').toUpperCase();
  if (clean.length < 4 || clean.length > 24) return [];
  const want = Math.max(1, Math.min(Number(limit) || 10, 50));
  try {
    const out = [];
    const seenPid = new Set();
    for (const handle of handles()) {
      if (handle.schema < 2 || out.length >= want) continue;
      const rids = prepared(handle, 'SELECT rid FROM business_numbers WHERE num = ? LIMIT ?').all(clean, want).map((r) => r.rid);
      const byRid = prepared(handle, `SELECT ${columns(handle)} FROM places WHERE rid = ?`);
      for (const rid of rids) {
        if (out.length >= want) break;
        const row = byRid.get(rid);
        if (row && !seenPid.has(row.pantopus_id)) {
          seenPid.add(row.pantopus_id);
          out.push(placeOf(handle, row));
        }
      }
    }
    return out;
  } catch (err) {
    logger.warn('business_catalog.number_failed', { error: err.message });
    throw err; // couldn't look: not the same as none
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
  const want = Math.max(1, Math.min(Number(limit) || 5, 50));
  try {
    const out = [];
    const seenPid = new Set();
    for (const handle of handles()) {
      if (out.length >= want) break;
      const rows = prepared(handle, `SELECT ${columns(handle)} FROM places WHERE website_domain = ? LIMIT ?`).all(host, want);
      for (const row of rows) {
        if (seenPid.has(row.pantopus_id) || out.length >= want) continue;
        seenPid.add(row.pantopus_id);
        out.push(placeOf(handle, row));
      }
    }
    return out;
  } catch (err) {
    logger.warn('business_catalog.domain_failed', { error: err.message });
    throw err; // couldn't look: not the same as none
  }
}

const SOURCE_PREFIXES = { ovt: 'overture_id', fsq: 'fsq_id', atp: 'atp_id' };

function byIdInHandle(handle, text) {
  if (text.startsWith('biz_')) {
    let row = prepared(handle, `SELECT ${columns(handle)} FROM places WHERE pantopus_id = ?`).get(text);
    if (!row) {
      const alias = prepared(handle, 'SELECT pantopus_id FROM aliases WHERE old_id = ?').get(text);
      if (alias) row = prepared(handle, `SELECT ${columns(handle)} FROM places WHERE pantopus_id = ?`).get(alias.pantopus_id);
    }
    return row ? placeOf(handle, row) : null;
  }
  const [prefix, ...rest] = text.split(':');
  if (prefix === 'reg' && handle.schema >= 2 && rest.length >= 2) {
    const regSource = rest[0];
    const regSourceId = rest.slice(1).join(':');
    const cleanNum = regSourceId.replace(/[\s-]/g, '').toUpperCase();
    const candidates = prepared(handle, 'SELECT rid FROM business_numbers WHERE num = ? LIMIT 20').all(cleanNum);
    for (const { rid } of candidates) {
      const meta = prepared(handle, 'SELECT reg_source, reg_source_id FROM registry_meta WHERE rid = ?').get(rid);
      if (!meta || meta.reg_source_id !== regSourceId) continue;
      const row = prepared(handle, `SELECT ${columns(handle)} FROM places WHERE rid = ?`).get(rid);
      if (row && (meta.reg_source || row.source) === regSource) return placeOf(handle, row);
    }
    const other = prepared(handle, 'SELECT rid FROM other_ids WHERE source_key = ?').get(text);
    if (other) {
      const row = prepared(handle, `SELECT ${columns(handle)} FROM places WHERE rid = ?`).get(other.rid);
      if (row) return placeOf(handle, row);
    }
    return null;
  }
  const column = SOURCE_PREFIXES[prefix];
  const sourceId = rest.join(':');
  if (!column || !sourceId) return null;
  if (handle.part === 'registries') return null;
  let row = prepared(handle, `SELECT ${columns(handle)} FROM places WHERE ${column} = ?`).get(sourceId);
  if (!row) {
    const other = prepared(handle, 'SELECT rid FROM other_ids WHERE source_key = ?').get(`${prefix}:${sourceId}`);
    if (other) row = prepared(handle, `SELECT ${columns(handle)} FROM places WHERE rid = ?`).get(other.rid);
  }
  return row ? placeOf(handle, row) : null;
}

/**
 * One business by a Pantopus id ('biz_…', also as 'cat:biz_…'), including one since folded into another, or by a
 * source id ('ovt:<id>', 'fsq:<id>', 'atp:<id>', 'reg:<source>:<source_id>').
 */
async function byId(id) {
  if (!ready()) return null;
  const text = String(id || '').trim().replace(/^cat:/, '');
  if (!text || text.length > 200) return null;
  try {
    for (const handle of handles()) {
      const found = byIdInHandle(handle, text);
      if (found) return found;
    }
    return null;
  } catch (err) {
    logger.warn('business_catalog.id_failed', { error: err.message });
    throw err; // couldn't look: not the same as none
  }
}

// ---------------------------------------------------------------- the business map (CONTRACT.md §4, §5, §9)

/** onMap in SQL. */
const onMapSql = (handle) => {
  if (handle.schema < 2) return '1';
  return `${extrasOf(handle).permitKey ? '(has_place_listing = 1 OR permit_key IS NOT NULL)' : 'has_place_listing = 1'} AND is_individual = 0`;
};

// The list and search (§7): live businesses the map can show, and home-like listings, which serve an area and are drawn
// with no point (their row's is their ZIP's middle).
const listable = (handle) => `geohash6 IS NOT NULL AND ${onMapSql(handle)} AND coalesce(open_status, 'open') <> 'closed'`;

// The pins: live businesses the map can show with a point of their own. Never another registry-only row or an
// individual (they have no geohash6 at all), never a home-like row, never a closed listing.
const pinnable = (handle) => `${listable(handle)} AND is_home_like = 0`;

/** What a file carries beyond schema 2's tables: `places.category_group` and the `cell_counts` table (§9). */
function extrasOf(handle) {
  if (!handle.extras) {
    const columns = handle.db.prepare('PRAGMA table_info(places)').all().map((c) => c.name);
    const tables = handle.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((t) => t.name);
    let precisions = [];
    if (tables.includes('cell_counts')) {
      precisions = handle.db.prepare('SELECT DISTINCT precision FROM cell_counts ORDER BY precision').all()
        .map((r) => r.precision);
    }
    handle.extras = {
      group: columns.includes('category_group'),
      addressStatus: columns.includes('address_status'),
      permitKey: columns.includes('permit_key'),
      flagReason: columns.includes('flag_reason'),
      knownNames: tables.includes('known_names'),
      cellCounts: precisions.length > 0,
      precisions,
    };
  }
  return handle.extras;
}

/** A row's group: the file's own column when it has one, else the groups module from its kinds. None at someone's home. */
function groupOfRow(handle, row) {
  if (groups.atSomeonesHome(row)) return null;
  if (extrasOf(handle).group) return row.category_group || null;
  // The main kind's label first, then the alternates: the build's own order (scripts/business-catalog/lib/sqlite.cjs).
  const codes = parseJson(row.categories_json, null);
  return groups.groupOf([row.category, ...(Array.isArray(codes) ? codes : [])]);
}

const geohashCellSize = (precision) => {
  const box = decodeGeohashBbox('0'.repeat(precision));
  return { dLat: box.maxLat - box.minLat, dLng: box.maxLng - box.minLng };
};

/** Clamp a view to the world; null for nonsense. West greater than east (across the date line) is not supported. */
function viewOf({ south, west, north, east }) {
  const s = Math.max(-90, Math.min(90, Number(south)));
  const n = Math.max(-90, Math.min(90, Number(north)));
  const w = Math.max(-180, Math.min(180, Number(west)));
  const e = Math.max(-180, Math.min(180, Number(east)));
  if (![s, n, w, e].every(Number.isFinite) || n <= s || e <= w) return null;
  return { south: s, west: w, north: n, east: e };
}

/**
 * The geohash cells of one precision that cover a view (each a contiguous range of the cell index), or null when there
 * are more than `most`. They are counted before any is listed: a country's take seconds to list, the world's a minute.
 */
function cellsCovering(view, precision, most = Infinity) {
  if (countGeohashes(view, precision) > most) return null;
  const { dLat, dLng } = geohashCellSize(precision);
  const cells = new Set();
  for (let lat = view.south; lat < view.north + dLat; lat += dLat) {
    for (let lng = view.west; lng < view.east + dLng; lng += dLng) {
      cells.add(encodeGeohash(Math.min(lat, view.north), Math.min(lng, view.east), precision));
    }
  }
  return [...cells];
}

/** The finest precision (at most 6) whose covering of the view stays within `most` cells. */
function coveringPrecision(view, most = 24) {
  for (let p = 6; p >= 1; p -= 1) {
    const { dLat, dLng } = geohashCellSize(p);
    const n = (Math.ceil((view.north - view.south) / dLat) + 1) * (Math.ceil((view.east - view.west) / dLng) + 1);
    if (n <= most) return p;
  }
  return 1;
}

// A view is read one covering cell at a time, each a range of the cell index (`geohash6 >= cell AND < cell~`): an OR
// of the ranges makes SQLite gather and sort row ids first, about four times slower.
const IN_CELL = 'geohash6 >= ? AND geohash6 < ?';

function* eachInCells(statement, cells, args) {
  for (const cell of cells) yield* statement.iterate(cell, `${cell}~`, ...args);
}

/**
 * How many rows a view's covering cells hold (an index-only count; the view's own edges are tighter). Used to decide
 * whether a view can be read row by row in time.
 */
function roughCount(handle, view, most = Number.MAX_SAFE_INTEGER - 1) {
  const cells = cellsCovering(view, coveringPrecision(view));
  const statement = prepared(handle, `SELECT count(*) AS n FROM (SELECT 1 FROM places WHERE ${IN_CELL} LIMIT ?)`);
  let sum = 0;
  for (const cell of cells) {
    sum += statement.get(cell, `${cell}~`, most + 1 - sum).n;
    if (sum > most) break;
  }
  return sum;
}

const MAP_COLUMNS = (handle) => `rid, pantopus_id, source, name, brand, category, categories_json, lat, lng, hours_json,
  confidence, phone_e164, website, website_domain, geohash6${handle.schema >= 2 ? ', phone_is_registry' : ''}${
  extrasOf(handle).group ? ', category_group' : ''}${extrasOf(handle).addressStatus ? ', address_status' : ''}`;

/**
 * Every pinnable row in a view, each as { row, group }, with `groups` (keys) applied and the business map's never-shown
 * kinds left out. Stops after `most` rows and says so.
 */
function rowsInView(handle, view, { groups: wanted = null, most = Infinity, withHours = false } = {}) {
  const cells = cellsCovering(view, coveringPrecision(view));
  const hasGroup = extrasOf(handle).group;
  const groupSql = hasGroup && wanted ? ` AND category_group IN (${wanted.map(() => '?').join(',')})` : '';
  const statement = prepared(handle, `SELECT ${MAP_COLUMNS(handle)} FROM places
    WHERE ${IN_CELL} AND ${pinnable(handle)}
      AND lat BETWEEN ? AND ? AND lng BETWEEN ? AND ?${groupSql}${withHours ? ' AND hours_json IS NOT NULL' : ''}`);
  const out = [];
  let more = false;
  for (const row of eachInCells(statement, cells, [view.south, view.north, view.west, view.east,
    ...(hasGroup && wanted ? wanted : [])])) {
    const group = groupOfRow(handle, row);
    if (!group) continue;
    if (wanted && !wanted.includes(group)) continue;
    if (out.length >= most) { more = true; break; }
    out.push({ row, group });
  }
  return { rows: out, more };
}

/**
 * Every business with a place in a view, the closed ones included: `rid`, name, brand, kind, address and point, for
 * telling whether the catalog has a business at all (businessMap/osmTwins.js), which reads the rest of one with textByRid.
 * Those that serve an area from a home are homeLikeIn.
 */
function* everyPlaceIn(handle, view) {
  const statement = prepared(handle, `SELECT rid, name, brand, street, zipcode, lat, lng${
    extrasOf(handle).group ? ', category_group' : ''} FROM places
    WHERE ${IN_CELL} AND geohash6 IS NOT NULL AND ${onMapSql(handle)}
      AND is_home_like = 0 AND lat BETWEEN ? AND ? AND lng BETWEEN ? AND ?`);
  yield* eachInCells(statement, cellsCovering(view, 6), [view.south, view.north, view.west, view.east]);
}

/** What the search looks in for one of those (businessMap/searchWords.js, textOf), and its Pantopus id. */
const textByRid = (handle, rid) => prepared(handle, `SELECT pantopus_id, name, brand, category, street, city, zipcode
  FROM places WHERE rid = ?`).get(rid);

/** The businesses of a map cell that serve an area, closed ones included; their point is their ZIP's middle. */
function homeLikeIn(handle, cell) {
  return prepared(handle, `SELECT name, brand, zipcode, lat, lng FROM places
    WHERE ${IN_CELL} AND geohash6 IS NOT NULL AND ${onMapSql(handle)} AND is_home_like = 1`).all(cell, `${cell}~`);
}

const LIST_COLUMNS = (handle) => `${MAP_COLUMNS(handle)}, street, city, state, zipcode, is_home_like`;

/** A column's words as fold() has them (format.js), as far as SQL can say it; `apart`: the marks that stand between words. */
const wordsSql = (column, apart) => [...apart].reduce((sql, mark) => `replace(${sql}, '${mark}', ' ')`,
  `replace(replace(replace(lower(coalesce(${column}, '')), '.', ''), '''', ''), 'ñ', 'n')`);
const TOWN_SQL = `' ' || ${wordsSql('city', '-')} || ' ' || coalesce(zipcode, '') || ' '`;
const STREET_SQL = `' ' || ${wordsSql('street', '-,#/')} || ${TOWN_SQL}`;

/**
 * The search's words as tests on a listing (businessMap/searchWords.js, `matches`, says the same in JavaScript). A stem is
 * one term, its forms with '|' between them, and holds when any of them does ('bbq |barbecue'): in the folded name, brand
 * and kind, or, with two stems or more, for all but one of them in its town or ZIP ("pizza camas"). `street`: a typed
 * address, which may be in the street of a place people go to; a home-like listing is asked for its name and town only.
 */
function stemTests(stems, { street = false } = {}) {
  const forms = stems.map((stem) => String(stem).split('|').map((form) => ` ${form}`));
  const inText = (text, list) => list.map(() => `instr(${text}, ?) > 0`).join(' OR ');
  const own = forms.map((list) => inText('name_fold', list));
  if (stems.length < 2 && !street) {
    return { sql: own.map((test) => ` AND (${test})`).join(''), args: forms.flat() };
  }
  const at = street ? `CASE WHEN is_home_like = 1 THEN ${TOWN_SQL} ELSE ${STREET_SQL} END` : TOWN_SQL;
  return {
    sql: `${forms.map((list, i) => ` AND (${own[i]} OR ${inText(at, list)})`).join('')} AND (${
      street ? 'is_home_like = 0 OR ' : ''}${own.join(' OR ')})`,
    args: [...forms.flatMap((list) => [...list, ...list]), ...forms.flat()],
  };
}

/**
 * One form of a term (businessMap/searchWords.js) for the word index: a whole word or phrase when it ends in a space,
 * else a start. The index keeps no word positions, so a phrase asks for its words.
 */
function formQuery(form) {
  const words = form.trim().split(' ').filter(Boolean);
  const each = words.map((word, i) => (i === words.length - 1 && !form.endsWith(' ') ? startOf(word) : quoted([word])[0]));
  return each.length === 1 ? each[0] : `(${each.join(' AND ')})`;
}

const termsQuery = (terms) => terms.map((forms) => `(${[...new Set(forms.map(formQuery))].join(' OR ')})`).join(' AND ');

// A box or a set of cells with more rows than this is asked of the word index when words were typed: reading them all
// costs about 4 µs a row, and the index goes straight to the ones that match.
const WORDS_FROM_ROWS = 12000;
// Listings read for one such search, at most; a word on more than that is common enough to be found close by.
const WORDS_MOST_ROWS = 12000;
// Two ranges of rows this close are asked as one: every ask of a word's start gathers all its words first.
const RANGE_GAP = 60000;

/**
 * Are this file's listings numbered in map-cell order? The build does so (scripts/business-catalog/build.cjs: rid by
 * geohash6), which makes a cell one range of row ids. Looked at once, on 64 rows across the file.
 */
function inCellOrder(handle) {
  if (handle.cellOrder === undefined) {
    const most = handle.db.prepare('SELECT max(rid) AS rid FROM places').get()?.rid || 0;
    const at = handle.db.prepare('SELECT geohash6 FROM places WHERE rid >= ? AND geohash6 IS NOT NULL ORDER BY rid LIMIT 1');
    let last = '';
    handle.cellOrder = most > 0;
    for (let i = 0; i < 64 && handle.cellOrder; i += 1) {
      const cell = at.get(Math.floor((most * i) / 64) + 1)?.geohash6;
      if (!cell) continue;
      if (cell < last) handle.cellOrder = false;
      last = cell;
    }
  }
  return handle.cellOrder;
}

// A brand on this many listings is a chain's: the field also holds one business's own name, a home-based one's too. So
// many of the listings with its words are looked at.
const CHAIN_LISTINGS = 10;
const CHAIN_LOOKS = 600;

/** Is this brand a chain's? Kept with the file once looked up. */
function isChain(handle, brand) {
  if (!handle.chains) handle.chains = new Map();
  let chain = handle.chains.get(brand);
  if (chain === undefined) {
    const words = quoted(fold(brand).split(' ').filter(Boolean));
    let same = 0;
    if (words.length) {
      const looks = prepared(handle, `SELECT p.brand FROM places_fts JOIN places p ON p.rid = places_fts.rowid
        WHERE places_fts MATCH ? LIMIT ${CHAIN_LOOKS}`);
      for (const row of looks.iterate(`{name brand} : (${words.join(' AND ')})`)) {
        if (row.brand === brand) same += 1;
        if (same >= CHAIN_LISTINGS) break;
      }
    }
    chain = same >= CHAIN_LISTINGS;
    handle.chains.set(brand, chain);
  }
  return chain;
}

/** The rows of some map cells as ranges of row ids, in order. */
function rowRanges(handle, cells) {
  const first = prepared(handle, `SELECT rid FROM places WHERE ${IN_CELL} ORDER BY geohash6, rid LIMIT 1`);
  const last = prepared(handle, `SELECT rid FROM places WHERE ${IN_CELL} ORDER BY geohash6 DESC, rid DESC LIMIT 1`);
  const out = [];
  for (const cell of [...cells].sort()) {
    const from = first.get(cell, `${cell}~`)?.rid;
    if (from === undefined) continue;
    const to = last.get(cell, `${cell}~`).rid;
    const before = out[out.length - 1];
    if (before && from <= before.to + 1) before.to = Math.max(before.to, to);
    else out.push({ from, to });
  }
  return out;
}

/** The folded names of the listings in some cells, `most` at most: the words used around here (businessMap/search.js). */
function foldedNames(handle, cells, most) {
  const statement = prepared(handle, `SELECT name_fold FROM places
    WHERE ${IN_CELL} AND ${listable(handle)} LIMIT ?`);
  const out = [];
  for (const cell of cells) {
    for (const row of statement.all(cell, `${cell}~`, most - out.length)) out.push(row.name_fold);
    if (out.length >= most) break;
  }
  return out;
}

/** How many rows some cells hold (an index-only count), up to `most`. */
function rowsInCells(handle, cells, most) {
  const statement = prepared(handle, `SELECT count(*) AS n FROM (SELECT 1 FROM places WHERE ${IN_CELL} LIMIT ?)`);
  let sum = 0;
  for (const cell of cells) {
    sum += statement.get(cell, `${cell}~`, most + 1 - sum).n;
    if (sum > most) break;
  }
  return sum;
}

/**
 * The listings of some cells that hold every stem, found with the word index instead of read one by one. Null when
 * reading them is as quick, when the file isn't in cell order, or when too many match: the caller reads the cells.
 */
function rowsByWords(handle, cells, { stems, groups: wanted = null, withHours = false, view = null }) {
  const terms = stems.map((stem) => String(stem).split('|')).filter(searchWords.indexed);
  if (!terms.length || rowsInCells(handle, cells, WORDS_FROM_ROWS) <= WORDS_FROM_ROWS || !inCellOrder(handle)) return null;
  const words = termsQuery(terms);
  const match = stems.length > 1 ? words : `{name brand category} : (${words})`;
  const ranges = rowRanges(handle, cells);
  const asks = [];
  for (const range of ranges) {
    const before = asks[asks.length - 1];
    if (before && range.from - before.to <= RANGE_GAP) { before.to = range.to; before.ranges.push(range); } else {
      asks.push({ from: range.from, to: range.to, ranges: [range] });
    }
  }
  const matching = prepared(handle, 'SELECT rowid AS rid FROM places_fts WHERE places_fts MATCH ? AND rowid BETWEEN ? AND ? LIMIT ?');
  const ids = [];
  for (const ask of asks) {
    let at = 0;
    const found = matching.all(match, ask.from, ask.to, WORDS_MOST_ROWS * 2 + 1);
    if (found.length > WORDS_MOST_ROWS * 2) return null;
    for (const { rid } of found) {
      while (at < ask.ranges.length && rid > ask.ranges[at].to) at += 1;
      if (at < ask.ranges.length && rid >= ask.ranges[at].from) ids.push(rid);
    }
    if (ids.length > WORDS_MOST_ROWS) return null;
  }
  const hasGroup = extrasOf(handle).group;
  const groupSql = hasGroup && wanted ? ` AND category_group IN (${wanted.map(() => '?').join(',')})` : '';
  const tests = stemTests(stems);
  const row = prepared(handle, `SELECT ${LIST_COLUMNS(handle)} FROM places
    WHERE rid = ? AND ${listable(handle)}${
  view ? ' AND lat BETWEEN ? AND ? AND lng BETWEEN ? AND ?' : ''}${tests.sql}${groupSql}${withHours ? ' AND hours_json IS NOT NULL' : ''}`);
  const args = [...(view ? [view.south, view.north, view.west, view.east] : []), ...tests.args, ...(hasGroup && wanted ? wanted : [])];
  const out = [];
  for (const rid of ids) {
    const found = row.get(rid, ...args);
    if (!found) continue;
    const group = groupOfRow(handle, found);
    if (group && (!wanted || wanted.includes(group))) out.push({ row: found, group });
  }
  return { rows: out, more: false, byWords: true };
}

/**
 * Listings in a box for the list and search (§7): pinnable and home-like rows whose folded name, brand and kind hold
 * every stem (stemTests). Each as { row, group }; stops after `most` rows and says so.
 */
function listRows(handle, view, { stems = [], street = false, groups: wanted = null, most = Infinity, withHours = false } = {}) {
  const cells = cellsCovering(view, coveringPrecision(view));
  const hasGroup = extrasOf(handle).group;
  const groupSql = hasGroup && wanted ? ` AND category_group IN (${wanted.map(() => '?').join(',')})` : '';
  const tests = stemTests(stems, { street });
  const statement = prepared(handle, `SELECT ${LIST_COLUMNS(handle)} FROM places
    WHERE ${IN_CELL} AND ${listable(handle)}
      AND lat BETWEEN ? AND ? AND lng BETWEEN ? AND ?${tests.sql}${groupSql}${withHours ? ' AND hours_json IS NOT NULL' : ''}`);
  const out = [];
  let more = false;
  for (const row of eachInCells(statement, cells, [view.south, view.north, view.west, view.east,
    ...tests.args, ...(hasGroup && wanted ? wanted : [])])) {
    const group = groupOfRow(handle, row);
    if (!group) continue;
    if (wanted && !wanted.includes(group)) continue;
    if (out.length >= most) { more = true; break; }
    out.push({ row, group });
  }
  return { rows: out, more };
}

/** Plan for reading pre-computed cell_counts for a view at `precision`, or null when the file has no counts. */
function countsPlan(handle, view, precision) {
  const extras = extrasOf(handle);
  if (!extras.cellCounts) return null;
  const stored = extras.precisions.find((p) => p >= precision) ?? extras.precisions[extras.precisions.length - 1];
  const cover = coveringPrecision(view, 64);
  const prefixes = cellsCovering(view, Math.min(cover, stored)).sort();
  return { stored, prefixes };
}

/**
 * Unclipped count bubbles aggregated over `prefixes` from `cell_counts` (each with exact mean lat/lng).
 * Separate from view-bounds clipping so callers can L1-cache by (prefixes, precision, groups).
 */
function countsInPrefixes(handle, prefixes, stored, precision, { groups: wanted = null } = {}) {
  // One primary-key range per covering cell (an OR of ranges would scan the table).
  const range = prepared(handle, 'SELECT cell, category_group, n, lat, lng FROM cell_counts WHERE precision = ? AND cell >= ? AND cell < ?');
  const merged = new Map();
  for (const prefix of prefixes) {
    for (const row of range.iterate(stored, prefix, `${prefix}~`)) {
      if (wanted ? !wanted.includes(row.category_group) : row.category_group == null) continue;
      const key = row.cell.slice(0, precision);
      const m = merged.get(key) || { cell: key, n: 0, latSum: 0, lngSum: 0 };
      m.n += row.n;
      m.latSum += row.lat * row.n;
      m.lngSum += row.lng * row.n;
      merged.set(key, m);
    }
  }
  const out = [];
  for (const m of merged.values()) {
    out.push({ cell: m.cell, lat: m.latSum / m.n, lng: m.lngSum / m.n, count: m.n });
  }
  return out;
}

/**
 * The count bubbles of a view at one cell precision, from the file's `cell_counts` (§9): [{ cell, lat, lng, count }].
 * `precision` may be coarser than the file's; its counts are then summed. Null when the file has no counts.
 */
function countsInView(handle, view, precision, { groups: wanted = null } = {}) {
  const plan = countsPlan(handle, view, precision);
  if (!plan) return null;
  return countsInPrefixes(handle, plan.prefixes, plan.stored, precision, { groups: wanted })
    .filter((c) => c.lat >= view.south && c.lat <= view.north && c.lng >= view.west && c.lng <= view.east);
}

const yieldLoop = () => new Promise((resolve) => setImmediate(resolve));
const SLICE_MS = 12;
const SLICE_CHECK_EVERY = 250;

/**
 * Non-blocking version of rowsInView that yields to the event loop between time slices so large map views never
 * starve concurrent requests (auth, payments, webhooks).
 */
async function rowsInViewAsync(handle, view, { groups: wanted = null, most = Infinity, withHours = false } = {}) {
  const cells = cellsCovering(view, coveringPrecision(view));
  const hasGroup = extrasOf(handle).group;
  const groupSql = hasGroup && wanted ? ` AND category_group IN (${wanted.map(() => '?').join(',')})` : '';
  const sql = `SELECT ${MAP_COLUMNS(handle)} FROM places
    WHERE ${IN_CELL} AND ${pinnable(handle)}
      AND lat BETWEEN ? AND ? AND lng BETWEEN ? AND ?${groupSql}${withHours ? ' AND hours_json IS NOT NULL' : ''}`;
  const args = [view.south, view.north, view.west, view.east, ...(hasGroup && wanted ? wanted : [])];
  const out = [];
  let more = false;
  let sliceStart = performance.now();
  let seen = 0;
  acquireReader(handle);
  try {
    // Per-call StatementSync: sharing a cached StatementSync across async yields invalidates concurrent iterators (ERR_INVALID_STATE).
    const statement = handle.db.prepare(sql);
    for (const cell of cells) {
      for (const row of statement.iterate(cell, `${cell}~`, ...args)) {
        seen += 1;
        const group = groupOfRow(handle, row);
        if (group && (!wanted || wanted.includes(group))) {
          if (out.length >= most) { more = true; break; }
          out.push({ row, group });
        }
        if (seen % SLICE_CHECK_EVERY === 0 && performance.now() - sliceStart >= SLICE_MS) {
          await yieldLoop();
          sliceStart = performance.now();
        }
      }
      if (more) break;
      if (performance.now() - sliceStart >= SLICE_MS) {
        await yieldLoop();
        sliceStart = performance.now();
      }
    }
  } finally {
    releaseReader(handle);
  }
  return { rows: out, more };
}

/**
 * Non-blocking read of all pinnable rows in one geohash prefix cell (e.g. geohash-5 for quantized L1 pin caching).
 */
async function rowsInCellAsync(handle, cell, { groups: wanted = null, most = Infinity, withHours = false } = {}) {
  const hasGroup = extrasOf(handle).group;
  const groupSql = hasGroup && wanted ? ` AND category_group IN (${wanted.map(() => '?').join(',')})` : '';
  const sql = `SELECT ${MAP_COLUMNS(handle)} FROM places
    WHERE ${IN_CELL} AND ${pinnable(handle)}${groupSql}${withHours ? ' AND hours_json IS NOT NULL' : ''}`;
  const args = hasGroup && wanted ? wanted : [];
  const out = [];
  let more = false;
  let sliceStart = performance.now();
  let seen = 0;
  acquireReader(handle);
  try {
    const statement = handle.db.prepare(sql);
    for (const row of statement.iterate(cell, `${cell}~`, ...args)) {
      seen += 1;
      const group = groupOfRow(handle, row);
      if (group && (!wanted || wanted.includes(group))) {
        if (out.length >= most) { more = true; break; }
        out.push({ row, group });
      }
      if (seen % SLICE_CHECK_EVERY === 0 && performance.now() - sliceStart >= SLICE_MS) {
        await yieldLoop();
        sliceStart = performance.now();
      }
    }
  } finally {
    releaseReader(handle);
  }
  return { rows: out, more };
}

/**
 * Non-blocking version of listRows that yields to the event loop between time slices. A big box with typed words is
 * asked of the word index (rowsByWords), which is quick enough not to need slices; one it can't answer for is read only
 * when its cells hold at most `scanMost` rows.
 */
async function listRowsAsync(handle, view, { stems = [], street = false, groups: wanted = null, most = Infinity,
  withHours = false, scanMost = null } = {}) {
  const cells = cellsCovering(view, coveringPrecision(view));
  const byWords = street ? null : rowsByWords(handle, cells, { stems, groups: wanted, withHours, view });
  if (byWords) return byWords;
  if (scanMost !== null && rowsInCells(handle, cells, scanMost) > scanMost) return { rows: [], more: true };
  const hasGroup = extrasOf(handle).group;
  const groupSql = hasGroup && wanted ? ` AND category_group IN (${wanted.map(() => '?').join(',')})` : '';
  const tests = stemTests(stems, { street });
  const sql = `SELECT ${LIST_COLUMNS(handle)} FROM places
    WHERE ${IN_CELL} AND ${listable(handle)}
      AND lat BETWEEN ? AND ? AND lng BETWEEN ? AND ?${tests.sql}${groupSql}${withHours ? ' AND hours_json IS NOT NULL' : ''}`;
  const args = [view.south, view.north, view.west, view.east, ...tests.args, ...(hasGroup && wanted ? wanted : [])];
  const out = [];
  let more = false;
  let sliceStart = performance.now();
  let seen = 0;
  acquireReader(handle);
  try {
    // Per-call StatementSync: sharing a cached StatementSync across async yields invalidates concurrent iterators (ERR_INVALID_STATE).
    const statement = handle.db.prepare(sql);
    for (const cell of cells) {
      for (const row of statement.iterate(cell, `${cell}~`, ...args)) {
        seen += 1;
        const group = groupOfRow(handle, row);
        if (group && (!wanted || wanted.includes(group))) {
          if (out.length >= most) { more = true; break; }
          out.push({ row, group });
        }
        if (seen % SLICE_CHECK_EVERY === 0 && performance.now() - sliceStart >= SLICE_MS) {
          await yieldLoop();
          sliceStart = performance.now();
        }
      }
      if (more) break;
      if (performance.now() - sliceStart >= SLICE_MS) {
        await yieldLoop();
        sliceStart = performance.now();
      }
    }
  } finally {
    releaseReader(handle);
  }
  return { rows: out, more };
}

/**
 * Non-blocking read of all listable rows (pinnable + home-like) in a set of geohash prefix cells matching `stems`
 * and `groups` (used by readsWorker to populate the geohash-5 quantized L1 search cache).
 */
async function listRowsInCellsAsync(handle, cells, { stems = [], street = false, groups: wanted = null, most = Infinity,
  withHours = false } = {}) {
  const byWords = street ? null : rowsByWords(handle, cells, { stems, groups: wanted, withHours });
  if (byWords) return byWords;
  const hasGroup = extrasOf(handle).group;
  const groupSql = hasGroup && wanted ? ` AND category_group IN (${wanted.map(() => '?').join(',')})` : '';
  const tests = stemTests(stems, { street });
  const sql = `SELECT ${LIST_COLUMNS(handle)} FROM places
    WHERE ${IN_CELL} AND ${listable(handle)}${tests.sql}${groupSql}${withHours ? ' AND hours_json IS NOT NULL' : ''}`;
  const args = [...tests.args, ...(hasGroup && wanted ? wanted : [])];
  const out = [];
  let more = false;
  let sliceStart = performance.now();
  let seen = 0;
  acquireReader(handle);
  try {
    const statement = handle.db.prepare(sql);
    for (const cell of cells) {
      for (const row of statement.iterate(cell, `${cell}~`, ...args)) {
        seen += 1;
        const group = groupOfRow(handle, row);
        if (group && (!wanted || wanted.includes(group))) {
          if (out.length >= most) { more = true; break; }
          out.push({ row, group });
        }
        if (seen % SLICE_CHECK_EVERY === 0 && performance.now() - sliceStart >= SLICE_MS) {
          await yieldLoop();
          sliceStart = performance.now();
        }
      }
      if (more) break;
      if (performance.now() - sliceStart >= SLICE_MS) {
        await yieldLoop();
        sliceStart = performance.now();
      }
    }
  } finally {
    releaseReader(handle);
  }
  return { rows: out, more };
}

/**
 * Non-blocking version of countsByRows that yields during both SQLite scanning and per-row keep/hours filtering.
 */
async function countsByRowsAsync(handle, view, precision, { groups: wanted = null, most, keep = null, withHours = false } = {}) {
  const { rows, more } = await rowsInViewAsync(handle, view, { groups: wanted, most, withHours });
  if (more) return null;
  const merged = new Map();
  let sliceStart = performance.now();
  for (let i = 0; i < rows.length; i += 1) {
    if (i > 0 && i % SLICE_CHECK_EVERY === 0 && performance.now() - sliceStart >= SLICE_MS) {
      await yieldLoop();
      sliceStart = performance.now();
    }
    const { row } = rows[i];
    if (keep && !keep(row)) continue;
    const key = row.geohash6.slice(0, precision);
    const m = merged.get(key) || { cell: key, n: 0, latSum: 0, lngSum: 0 };
    m.n += 1;
    m.latSum += row.lat;
    m.lngSum += row.lng;
    merged.set(key, m);
  }
  return [...merged.values()].map((m) => ({ cell: m.cell, lat: m.latSum / m.n, lng: m.lngSum / m.n, count: m.n }));
}

/**
 * The count bubbles of a view worked out row by row (a file without `cell_counts`), within `most` rows; null when the
 * view holds more than that.
 */
function countsByRows(handle, view, precision, { groups: wanted = null, most, keep = null, withHours = false } = {}) {
  const { rows, more } = rowsInView(handle, view, { groups: wanted, most, withHours });
  if (more) return null;
  const merged = new Map();
  for (const { row } of rows) {
    if (keep && !keep(row)) continue;
    const key = row.geohash6.slice(0, precision);
    const m = merged.get(key) || { cell: key, n: 0, latSum: 0, lngSum: 0 };
    m.n += 1;
    m.latSum += row.lat;
    m.lngSum += row.lng;
    merged.set(key, m);
  }
  return [...merged.values()].map((m) => ({ cell: m.cell, lat: m.latSum / m.n, lng: m.lngSum / m.n, count: m.n }));
}

/**
 * Pantopus ids as they are in the live file: an id folded into another since (aliases) becomes that one. For each id
 * found: { id, geohash6, group, pinnable, name, street, lat, lng } (the map's exclusions and overrides need where a
 * listing originally sat, to adjust bubble counts and to know OpenStreetMap's copy of it).
 */
async function resolveIds(ids) {
  if (!ready() || !ids || !ids.length) return new Map();
  const handle = live.primary;
  const out = new Map();
  try {
    const v2Cols = `${handle.schema >= 2 ? ', has_place_listing, is_individual' : ''}${extrasOf(handle).permitKey ? ', permit_key' : ''}`;
    const byPid = prepared(handle, `SELECT pantopus_id, geohash6, name, street, lat, lng, category, categories_json, is_home_like, open_status${v2Cols}${
      extrasOf(handle).group ? ', category_group' : ''} FROM places WHERE pantopus_id = ?`);
    const alias = prepared(handle, 'SELECT pantopus_id FROM aliases WHERE old_id = ?');
    for (const id of ids) {
      let row = byPid.get(id);
      if (!row) {
        const a = alias.get(id);
        if (a) row = byPid.get(a.pantopus_id);
      }
      if (row) {
        const group = groupOfRow(handle, row);
        const isPinnable = Boolean(row.geohash6)
          && Boolean(group)
          && row.is_home_like === 0
          && onMap(handle, row)
          && (row.open_status || 'open') !== 'closed';
        out.set(id, { id: row.pantopus_id, geohash6: row.geohash6 || null, group, pinnable: isPinnable,
          name: row.name, street: row.street, lat: row.lat, lng: row.lng });
      }
    }
  } catch (err) {
    logger.warn('business_catalog.resolve_failed', { error: err.message });
  }
  return out;
}

/**
 * The storefronts pinned from public permits at one house's address, however either side writes the street:
 * [{ pantopus_id, unit }] (businessMap/exclusions.js hides them when somebody on Pantopus lives there).
 * @param {{ zip5: string, house_num: string, street_norm: string }} key  propertyRecords/compactKey.js
 */
function storefrontsAt(key) {
  if (!ready() || !extrasOf(live.primary).permitKey) return [];
  const [zip, number, name] = permitKey(key).split('|');
  const start = `${zip}|${number}|${name}|`;
  return prepared(live.primary, 'SELECT pantopus_id, permit_key FROM places WHERE permit_key >= ? AND permit_key < ?')
    .all(start, `${start}~`)
    .map((row) => ({ pantopus_id: row.pantopus_id, ...readPermitKey(row.permit_key) }))
    .filter((storefront) => sameHouse(storefront, key));
}

/** Does the live file say which listings' addresses need a check (`flag_reason`)? */
const hasFlags = () => ready() && extrasOf(live.primary).flagReason;

const SITE_COLUMNS = `pantopus_id, name, brand, street, city, state, zipcode, lat, lng, phone_e164, website_domain,
  coalesce(website, 'https://' || website_domain) AS website`;

/**
 * Flagged listings with a website of their own, in id order after `after`: the website check's work list
 * (jobs/verifyFlaggedListings.js). Every flagged listing is a live place listing that isn't home-like.
 */
function flaggedListings({ after = '', states, most }) {
  if (!hasFlags()) return [];
  return prepared(live.primary, `SELECT ${SITE_COLUMNS}, flag_reason FROM places
    WHERE flag_reason IS NOT NULL AND website_domain IS NOT NULL AND state IN (${states.map(() => '?').join(',')}) AND pantopus_id > ?
    ORDER BY pantopus_id LIMIT ?`).all(...states, after, most);
}

/** The listings with these ids that have a website, as flaggedListings gives them. */
function listingsById(ids) {
  if (!hasFlags()) return [];
  const one = prepared(live.primary, `SELECT ${SITE_COLUMNS}, flag_reason FROM places WHERE pantopus_id = ? AND website_domain IS NOT NULL`);
  return ids.map((id) => one.get(id)).filter(Boolean);
}

/** The live place listings with a page on this website. */
function listingsOnSite(domain) {
  if (!ready()) return [];
  return prepared(live.primary, `SELECT ${SITE_COLUMNS} FROM places
    WHERE website_domain = ? AND ${onMapSql(live.primary)} AND coalesce(open_status, 'open') <> 'closed' LIMIT 5000`).all(domain);
}

/** The live places within `metres` of a point, with the kinds the map leaves out (`category_group` null: a post office). */
function placesBeside(lat, lng, metres) {
  if (!hasFlags()) return [];
  const dLat = metres / 111000;
  const dLng = dLat / Math.cos((lat * Math.PI) / 180);
  const view = { south: lat - dLat, north: lat + dLat, west: lng - dLng, east: lng + dLng };
  const statement = prepared(live.primary, `SELECT pantopus_id, name, category, category_group FROM places
    WHERE ${IN_CELL} AND ${pinnable(live.primary)} AND lat BETWEEN ? AND ? AND lng BETWEEN ? AND ?`);
  return [...eachInCells(statement, cellsCovering(view, 6), [view.south, view.north, view.west, view.east])];
}

/** The live file's handle and what it carries, for the map's reader (services/businessMap). */
function mapHandle() {
  if (!ready()) return null;
  const handle = live.primary;
  return { handle, release: handle.release, built_at: handle.built_at, extras: extrasOf(handle) };
}

/** One row by Pantopus id (or a folded one) on an explicit handle; null if none. */
function rawByIdInHandle(handle, id) {
  if (!handle) return null;
  const text = String(id || '').trim().replace(/^cat:/, '');
  if (!/^biz_[a-z0-9]{1,40}$/.test(text)) return null;
  try {
    const cols = `${columns(handle)}, geohash6${extrasOf(handle).group ? ', category_group' : ''}`;
    let row = prepared(handle, `SELECT ${cols} FROM places WHERE pantopus_id = ?`).get(text);
    if (!row) {
      const alias = prepared(handle, 'SELECT pantopus_id FROM aliases WHERE old_id = ?').get(text);
      if (alias) row = prepared(handle, `SELECT ${cols} FROM places WHERE pantopus_id = ?`).get(alias.pantopus_id);
    }
    if (!row) return null;
    return { handle, row, place: placeOf(handle, row), group: groupOfRow(handle, row) };
  } catch (err) {
    logger.warn('business_catalog.raw_id_failed', { error: err.message });
    throw err; // couldn't look: not the same as none
  }
}

/** One row by Pantopus id (or a folded one), as the raw row plus its group, for the listing card; null if none. */
function rawById(id) {
  if (!ready()) return null;
  return rawByIdInHandle(live.primary, id);
}

// Geohash prefixes spread across US regions to pre-fault interior B-tree pages of places_geohash6 before swap.
const WARMUP_CELLS = ['9q', '9v', '9z', 'c2', 'dn', 'dp', 'dr', 'f2'];
// Common FTS5 tokens probed on swap/startup so cold index pages (especially in registries.sqlite) don't stall the
// first word searches past WORDS_MS.
const WARMUP_FTS_TOKENS = ['"llc"', '"inc"', '"uswa"', '"usca"', '"ustx"'];

/**
 * Pre-warms OS page cache for `cell_counts` and top B-tree / FTS5 index pages before swapping in a newly downloaded
 * file (both `catalog.sqlite` and `registries.sqlite`), eliminating post-swap p99 latency spikes. Never throws so a
 * swap is never blocked.
 * @returns {{ ms: number, cells: number }}
 */
function warmupHandle(handle) {
  const started = performance.now();
  let cells = 0;
  try {
    const extras = extrasOf(handle);
    if (extras.cellCounts) {
      const row = handle.db.prepare('SELECT count(*) AS cells, coalesce(sum(n), 0) AS total FROM cell_counts').get();
      cells = Number(row?.cells) || 0;
    }
    if (handle.part !== 'registries') {
      const probeCell = handle.db.prepare('SELECT pantopus_id FROM places WHERE geohash6 >= ? AND geohash6 < ? LIMIT 1');
      for (const prefix of WARMUP_CELLS) probeCell.get(prefix, `${prefix}~`);
    }
    handle.db.prepare('SELECT pantopus_id FROM places ORDER BY pantopus_id LIMIT 1').get();
    const probeFts = handle.db.prepare('SELECT rowid FROM places_fts WHERE places_fts MATCH ? LIMIT 1');
    for (const token of WARMUP_FTS_TOKENS) probeFts.get(token);
    if (handle.schema >= 2) {
      handle.db.prepare('SELECT num FROM business_numbers ORDER BY num LIMIT 1').get();
    }
  } catch (err) {
    logger.warn('business_catalog.warmup_failed', { error: err.message });
  }
  return { ms: Math.round((performance.now() - started) * 10) / 10, cells };
}

module.exports = {
  status, missing, assertLoaded, search, headquarters, AROUND_M, byPhone, byNumber, byDomain, byId,
  // The business map (services/businessMap).
  mapHandle, withReader, rowsInView, rowsInViewAsync, rowsInCellAsync, listRows, listRowsAsync, listRowsInCellsAsync,
  foldedNames, rowsInCells, everyPlaceIn, textByRid, homeLikeIn, isChain, onMap, storefrontsAt,
  countsPlan, countsInPrefixes, countsInView, countsByRows, countsByRowsAsync, roughCount, resolveIds,
  hasFlags, flaggedListings, listingsById, listingsOnSite, placesBeside,
  rawById, rawByIdInHandle, viewOf, groupOfRow,
  cellsCovering, coveringPrecision, pinnable,
  // For the watcher (./watcher.js) and worker tuning.
  openFile, openSiblingRegistries, swap, close, warmupHandle, sqliteReadPragmas,
  // For the measurements in scripts/business-catalog/measure.cjs.
  _internal: { nineCells, domainOf, fold },
};
