'use strict';
// National and state public business registries (Wave 1), built into the monthly catalog file by reusing
// backend/services/publicRecords/sources/* directly (zero duplicated parsers).
//
// Each source is checked against backend/config/publicRecordSources.js: sources whose terms are not verified
// (refusal(key) !== null) are skipped unless allowUnverifiedTerms is set (local measuring only; never in CI/prod).
// Owner/principal names (private_people) are discarded immediately and never written to Parquet, SQLite, or logs.
// Raw downloads live under <workDir>/registries/<key>/ and are deleted as soon as the sanitized Parquet is written.

const fs = require('node:fs');
const path = require('node:path');
const config = require('../../../backend/config/publicRecordSources');
const readers = require('../../../backend/services/publicRecords/sources');
const normalize = require('../../../backend/services/publicRecords/normalize');
const { csvRows } = require('../../../backend/services/publicRecords/csv');
const { downloadToFile } = require('../../../backend/services/publicRecords/download');
const { duck, rowsOf, literal } = require('../lib/duck.cjs');

const BAD_STATUS = /(suspend|revok|expired|cancel|inactive|closed|denied|surrender|dissolv|delinquent|noncompliant|out of business|deactivated)/i;
const ACRONYMS = /\b(hvac\/r|hvac|llc|llp|lllp|lp|cpa|ems|rn|lpn|arnp|dds|md|do)\b/g;

function sentenceCase(text) {
  const value = String(text || '').replace(/\s+/g, ' ').trim().toLowerCase();
  if (!value) return null;
  const restored = value.replace(ACRONYMS, (word) => word.toUpperCase());
  return restored.charAt(0).toUpperCase() + restored.slice(1);
}

/** Matches backend/services/publicRecords/index.js categoryOf(). */
function categoryOf(fields) {
  const facts = fields.facts || {};
  switch (fields.kind) {
    case 'contractor_licence': {
      const type = String(facts.licence?.type || '');
      const specialty = String((facts.licence?.specialties || [])[0] || '');
      if (/^construction contractor$/i.test(type)) {
        return !specialty || /^general$/i.test(specialty) ? 'General contractor' : sentenceCase(specialty);
      }
      return sentenceCase(type.replace(/\b(residential|commercial)\b/ig, '').replace(/\blevel\s*\d+\b/ig, '')) || 'Contractor';
    }
    case 'health_credential':
      return facts.health?.credential
        ? sentenceCase(String(facts.health.credential).replace(/\s+(license|licence|registration|certification|certificate|permit)$/i, ''))
        : 'Health care provider';
    case 'childcare_licence':
      return sentenceCase(facts.trade?.facility) || 'Child care';
    case 'liquor_licence':
      return facts.trade?.kind === 'cannabis' ? 'Cannabis licence' : 'Liquor licence';
    case 'nonprofit':
      return 'Nonprofit';
    case 'carrier':
      return 'Motor carrier';
    case 'registration':
      return facts.registration?.entity_type || 'Business registration';
    default:
      return null;
  }
}

const yearOf = (iso) => (iso && /^\d{4}/.test(String(iso)) ? Number(String(iso).slice(0, 4)) : null);

// Single default identifier key per source; when identifiers holds only { [key]: source_id }, we omit identifiers_json
// to save ~500 MB across national registry rows (businessCatalog/index.js reconstructs it on read).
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

const COMPACT_REG_SOURCES = new Set([
  'co_sos', 'ct_sos', 'or_sos', 'ny_dos', 'fl_sunbiz', 'pa_dos', 'pa_sales_tax', 'tx_franchise', 'tx_sales_tax',
  'la_businesses', 'sf_businesses', 'seattle_biz', 'de_biz', 'co_tradenames',
  'denver_biz', 'kcmo_biz', 'brla_biz', 'dc_bbl',
  'fdic_banks', 'ncua_cu', 'usda_snap', 'sec_adv', 'usda_fsis',
  'nola_biz', 'buffalo_biz', 'cambridge_food', 'boston_food', 'clark_food',
  'sba_loans', 'dc_corp', 'tx_insurance', 'ny_beauty', 'ny_food_retail',
  'sd_biz', 'berkeley_biz', 'nyc_dcwp', 'tacoma_biz', 'lasvegas_biz', 'tucson_biz', 'philly_biz', 'norfolk_biz',
  'louisville_food', 'ak_biz', 'chicago_biz', 'ny_tobacco', 'detroit_biz',
  'dol_5500', 'irs_ptin', 'va_sos', 'longbeach_biz', 'sacramento_biz', 'anaheim_biz', 'ia_sos', 'il_sos', 'sec_companies',
]);

const COMPACT_LIC_SOURCES = new Set([
  'co_dora', 'ct_dcp', 'de_prof', 'or_bcd', 'wa_cpa', 'ct_auto',
  'tx_tdlr', 'fl_dbpr', 'ny_contractors', 'ny_realestate', 'va_dpor',
]);

const INSPECTION_SOURCES = new Set([
  'king_health', 'moco_food', 'austin_food', 'pgh_food',
  'ny_food_service', 'nyc_food', 'de_food', 'pgc_food', 'brla_food', 'fairfax_food',
  'fl_dbpr_hr', 'chicago_food',
]);

function slimFacts(sourceKey, facts) {
  if (!facts || typeof facts !== 'object') return {};
  if (INSPECTION_SOURCES.has(sourceKey)) {
    const out = {};
    if (facts.registration?.entity_type) out.registration = { entity_type: facts.registration.entity_type };
    if (facts.inspection) out.inspection = normalize.compact(facts.inspection);
    return out;
  }
  if (sourceKey === 'nppes' && facts.health) {
    // NPPES carries taxonomy codes without labels; keep credential (and any labelled taxonomy) only, saving ~600 MB.
    const out = {};
    if (facts.health.credential) out.credential = facts.health.credential;
    const labelled = Array.isArray(facts.health.taxonomies)
      ? facts.health.taxonomies.filter((t) => t && t.label).slice(0, 1)
      : [];
    if (labelled.length) out.taxonomies = labelled;
    return Object.keys(out).length ? { health: out } : {};
  }
  if (sourceKey === 'irs_eo_bmf' && facts.nonprofit) {
    const np = normalize.compact({ subsection: facts.nonprofit.subsection, ruling: facts.nonprofit.ruling });
    return Object.keys(np).length ? { nonprofit: np } : {};
  }
  if (sourceKey === 'fmcsa' && facts.carrier) {
    const c = normalize.compact({
      authority: facts.carrier.authority,
      safety_rating: facts.carrier.safety_rating,
    });
    return Object.keys(c).length ? { carrier: c } : {};
  }
  if (sourceKey === 'wa_doh_health') {
    const out = {};
    if (facts.health?.credential) out.health = { credential: facts.health.credential };
    if (facts.trade?.expires) out.licence = { expires: facts.trade.expires };
    return out;
  }
  if (COMPACT_REG_SOURCES.has(sourceKey) && facts.registration) {
    // Standing is already in registry_meta.status and formed year is in since; keep entity_type + naics only.
    const reg = normalize.compact({
      entity_type: facts.registration.entity_type,
      naics: facts.registration.naics,
    });
    return Object.keys(reg).length ? { registration: reg } : {};
  }
  if (COMPACT_LIC_SOURCES.has(sourceKey) && facts.licence) {
    const lic = normalize.compact({
      type: facts.licence.type,
      expires: facts.licence.expires,
    });
    return Object.keys(lic).length ? { licence: lic } : {};
  }
  return facts;
}

/**
 * Normalizes one staged record from a publicRecords source reader into the flat sanitized row written to Parquet.
 * Never carries private_people or emails.
 */
function sanitizeRecord(sourceKey, fields, today) {
  const address = normalize.streetLine(fields.address, fields.address2);
  const city = normalize.clean(fields.city);
  const st = normalize.state(fields.state);
  const zip = normalize.zipcode(fields.zipcode);
  const isIndividual = Boolean(fields.is_individual);
  const name = normalize.clean(fields.name) || normalize.clean(fields.source_id);
  const sourceId = String(fields.source_id || '').trim();
  if (!sourceId || !name) return null;

  const isHomeLike = fields.is_home_like === true || normalize.homeLike({
    address: fields.address, address2: fields.address2, isIndividual, kind: fields.kind, serviceArea: fields.service_area,
  });
  const phone = normalize.normalizePhone(fields.phone);
  const websiteDomain = normalize.clean(fields.website_domain);
  const status = normalize.clean(fields.status);
  const openStatus = status && BAD_STATUS.test(status) ? 'closed' : 'open';
  // Keep active registry rows in the monthly search file (historical delinquent/expired rows — e.g. 1M+ CO Delinquent
  // shells and decade-old expired licences — bloat the 14 GB search-file budget without representing live businesses).
  if (openStatus === 'closed') return null;
  const identifiers = normalize.compact(fields.identifiers || {});
  const rawFacts = normalize.compact(fields.facts || {});

  // Non-sole-proprietor individual credentials (salaried hospital doctors/nurses in NPPES type 1, WA DOH RNs/CNAs,
  // individual CPAs/real-estate/occupational licensees) are kept searchable by number/phone in registries.sqlite,
  // but marked individual_credential so our honest live_businesses count does not double-count employees as businesses.
  let individualCredential;
  if (typeof fields.individual_credential === 'boolean') {
    individualCredential = fields.individual_credential;
  } else {
    const isSoleProprietorBusiness = !isIndividual
      || fields.kind === 'contractor_licence'
      || fields.kind === 'carrier'
      || Boolean(rawFacts.health?.sole_proprietor);
    individualCredential = isIndividual && !isSoleProprietorBusiness;
  }
  const facts = slimFacts(sourceKey, rawFacts);

  // IRS religion-related nonprofits (NTEE X*) stay searchable by name/EIN, classified honestly as not_commercial:worship.
  const ntee = rawFacts.nonprofit?.ntee ? String(rawFacts.nonprofit.ntee) : '';
  const notCommercialKind = sourceKey === 'irs_eo_bmf' && /^X/i.test(ntee) ? 'worship' : null;

  // Match publicRecords/index.js: `licence` is only a real licence number (never an EIN, NPI, USDOT or SOS entity id).
  const licence = identifiers.licence || null;
  const sinceYear = yearOf(facts.licence?.since || facts.registration?.formed || facts.nonprofit?.ruling || fields.valid_from);

  const idKeys = Object.keys(identifiers);
  const isDefaultOnlyId = idKeys.length === 1 && idKeys[0] === DEFAULT_ID_KEY[sourceKey]
    && String(identifiers[idKeys[0]]) === sourceId;

  // Every exact uppercase stripped business number that Find your business can look this record up by.
  const numSet = new Set();
  for (const val of Object.values(identifiers)) {
    const cleanNum = String(val || '').replace(/[\s-]/g, '').toUpperCase();
    if (cleanNum.length >= 4 && cleanNum.length <= 24) numSet.add(cleanNum);
  }
  const sourceNum = sourceId.replace(/[\s-]/g, '').toUpperCase();
  if (sourceNum.length >= 4 && sourceNum.length <= 24 && !sourceNum.includes(':')) numSet.add(sourceNum);

  // A permit of a kind that may put a storefront on the map (lib/storefronts.cjs checks the rest).
  const permit = fields.permit && !isIndividual && fields.is_home_like !== true ? fields.permit : null;
  const pin = permit ? config.pinFor(sourceKey, permit.types || []) : null;
  const [permitLat, permitLng] = pin ? [permit.lat, permit.lng].map((value) => Number(value) || null) : [null, null];

  return {
    source: sourceKey,
    source_id: sourceId,
    kind: fields.kind,
    name,
    category: categoryOf(fields),
    street: address,
    city,
    state: st,
    postcode: zip,
    phone,
    website: websiteDomain ? `https://${websiteDomain}` : null,
    status,
    open_status: openStatus,
    since_year: sinceYear,
    source_date: fields.source_updated_at || today,
    is_individual: isIndividual,
    is_home_like: isHomeLike,
    individual_credential: individualCredential,
    not_commercial_kind: notCommercialKind,
    licence,
    identifiers_json: idKeys.length && !isDefaultOnlyId ? JSON.stringify(identifiers) : null,
    facts_json: Object.keys(facts).length ? JSON.stringify(facts) : null,
    tie_ein: identifiers.ein || null,
    tie_ubi: identifiers.ubi || null,
    tie_npi: identifiers.npi || null,
    tie_usdot: identifiers.usdot || null,
    permit_category: pin ? pin.category : null,
    permit_proof: pin ? pin.proof : null,
    permit_lat: permitLat && permitLng ? permitLat : null,
    permit_lng: permitLat && permitLng ? permitLng : null,
    numbers: [...numSet],
  };
}

/**
 * Which registry sources should run for `states` (null = whole country).
 * Respects config.refusal(key) unless allowUnverifiedTerms is explicitly requested locally.
 */
function selectSources({ states, givenFiles = {}, allowUnverifiedTerms = false, log }) {
  const selected = [];
  const skipped = [];
  for (const [key, meta] of Object.entries(config.SOURCES)) {
    const reader = readers[key];
    if (!reader) {
      skipped.push({ key, reason: 'no reader' });
      continue;
    }
    if (!meta.national && states && !states.includes(meta.state)) continue;
    const refused = config.refusal(key);
    if (refused && !(refused === 'terms not verified' && allowUnverifiedTerms)) {
      skipped.push({ key, reason: refused });
      continue;
    }
    const localGiven = givenFiles[key] || null;
    if (meta.fetch === 'manual' && !localGiven && !(reader.canFetch && reader.canFetch())) {
      skipped.push({ key, reason: 'manual fetch (pass --registry-file to include)' });
      continue;
    }
    selected.push({ key, meta, reader, given: localGiven });
  }
  if (skipped.length && log) {
    log(`registries skipped: ${skipped.map((s) => `${s.key} (${s.reason})`).join(', ')}`);
  }
  return selected;
}

// Raised when a column is added: a file kept from earlier the same day doesn't have it.
const LAYOUT = 2;

const PARQUET_COLUMNS = `{
  source: 'VARCHAR', source_id: 'VARCHAR', kind: 'VARCHAR', name: 'VARCHAR', category: 'VARCHAR',
  street: 'VARCHAR', city: 'VARCHAR', state: 'VARCHAR', postcode: 'VARCHAR', phone: 'VARCHAR',
  website: 'VARCHAR', status: 'VARCHAR', open_status: 'VARCHAR', since_year: 'INTEGER',
  source_date: 'VARCHAR', is_individual: 'BOOLEAN', is_home_like: 'BOOLEAN',
  individual_credential: 'BOOLEAN', not_commercial_kind: 'VARCHAR', licence: 'VARCHAR',
  identifiers_json: 'VARCHAR', facts_json: 'VARCHAR',
  tie_ein: 'VARCHAR', tie_ubi: 'VARCHAR', tie_npi: 'VARCHAR', tie_usdot: 'VARCHAR',
  permit_category: 'VARCHAR', permit_proof: 'VARCHAR', permit_lat: 'DOUBLE', permit_lng: 'DOUBLE',
  numbers: 'VARCHAR[]'
}`;

// The columns of a source's file, with no rows.
const NO_ROWS = `SELECT NULL::VARCHAR AS source, NULL::VARCHAR AS source_id, NULL::VARCHAR AS kind, NULL::VARCHAR AS name,
  NULL::VARCHAR AS category, NULL::VARCHAR AS street, NULL::VARCHAR AS city, NULL::VARCHAR AS state,
  NULL::VARCHAR AS postcode, NULL::VARCHAR AS phone, NULL::VARCHAR AS website, NULL::VARCHAR AS status,
  NULL::VARCHAR AS open_status, NULL::INTEGER AS since_year, NULL::VARCHAR AS source_date,
  NULL::BOOLEAN AS is_individual, NULL::BOOLEAN AS is_home_like, NULL::BOOLEAN AS individual_credential,
  NULL::VARCHAR AS not_commercial_kind, NULL::VARCHAR AS licence, NULL::VARCHAR AS identifiers_json,
  NULL::VARCHAR AS facts_json, NULL::VARCHAR AS tie_ein, NULL::VARCHAR AS tie_ubi,
  NULL::VARCHAR AS tie_npi, NULL::VARCHAR AS tie_usdot, NULL::VARCHAR AS permit_category,
  NULL::VARCHAR AS permit_proof, NULL::DOUBLE AS permit_lat, NULL::DOUBLE AS permit_lng, []::VARCHAR[] AS numbers
  WHERE false`;

/** What a source's file is called after: the country, the states of a regional build, or the source's own state. */
const tagOf = (meta, states) => (meta.national ? (states ? `us-${states.join('-')}` : 'us') : meta.state.toLowerCase());

/**
 * Fetches and converts one registry source into a sanitized Parquet file under
 * `<rawDir>/<key>/<today>/<us|us-DC-RI>.v<LAYOUT>.parquet` unless already cached there.
 */
async function fetchOneRegistry({ key, meta, reader, given, states, rawDir, workDir, today, log }) {
  const dir = path.join(rawDir, key, today);
  const tag = tagOf(meta, states);
  const file = path.join(dir, `${tag}.v${LAYOUT}.parquet`);
  if (fs.existsSync(file)) {
    log(`${key}: using ${path.relative(rawDir, file)}`);
    return { key, file, date: today, label: meta.label, kind: meta.kind, cached: true };
  }

  fs.mkdirSync(dir, { recursive: true });
  const stageDir = path.join(workDir, 'registries', key);
  fs.mkdirSync(stageDir, { recursive: true });
  const scope = {
    states: meta.national ? (states || 'ALL') : [meta.state],
    activeOnly: true,
    types: ['organization', 'individual'],
  };
  const started = Date.now();
  const downloadedFiles = {};
  try {
    const wanted = reader.files ? await reader.files(scope, { given, skipPrincipals: true }) : [];
    for (const spec of wanted) {
      if (given && given[spec.role]) {
        downloadedFiles[spec.role] = given[spec.role];
        continue;
      }
      const dest = path.join(stageDir, spec.name);
      if (spec.url) {
        await downloadToFile(spec.url, dest, { label: `${key} ${spec.role}`, timeoutMs: 30 * 60 * 1000 });
        downloadedFiles[spec.role] = dest;
      } else if (spec.fetch) {
        await spec.fetch(dest);
        downloadedFiles[spec.role] = dest;
      }
    }

    const ndjson = path.join(stageDir, `${key}.ndjson`);
    const out = fs.createWriteStream(ndjson, { highWaterMark: 1 << 20 });
    let kept = 0;
    let individuals = 0;
    const ctx = {
      today,
      scope,
      normalize,
      csvRows,
      limit: null,
      file: (role) => downloadedFiles[role] || null,
      makeRecord(fields) {
        const address = normalize.streetLine(fields.address, fields.address2);
        const city = normalize.clean(fields.city);
        const st = normalize.state(fields.state);
        const zip = normalize.zipcode(fields.zipcode);
        const isIndividual = Boolean(fields.is_individual);
        const name = normalize.clean(fields.name) || normalize.clean(fields.source_id);
        return {
          source_id: String(fields.source_id).trim(),
          kind: fields.kind,
          name,
          name_folded: normalize.nameFolded(name),
          address,
          city,
          state: st,
          zipcode: zip,
          address_hash: null,
          phone_e164: normalize.normalizePhone(fields.phone),
          is_individual: isIndividual,
          is_home_like: fields.is_home_like === true || normalize.homeLike({
            address: fields.address, address2: fields.address2, isIndividual, kind: fields.kind, serviceArea: fields.service_area,
          }),
        };
      },
      async put(fields) {
        const clean = sanitizeRecord(key, fields, today);
        if (!clean) return true;
        kept += 1;
        if (clean.is_individual) individuals += 1;
        if (!out.write(`${JSON.stringify(clean)}\n`)) {
          await new Promise((resolve) => out.once('drain', resolve));
        }
        return true;
      },
    };

    await reader.stage(ctx);
    await new Promise((resolve, reject) => out.end((err) => (err ? reject(err) : resolve())));

    const partial = `${file}.part`;
    await runDuckLocked(async () => {
      if (kept === 0) {
        await duck(`COPY (${NO_ROWS}) TO ${literal(partial)} (FORMAT PARQUET, COMPRESSION ZSTD)`);
      } else {
        await duck(`COPY (
          SELECT * FROM read_json(${literal(ndjson)}, format='newline_delimited', columns=${PARQUET_COLUMNS})
          QUALIFY row_number() OVER (PARTITION BY source_id ORDER BY name) = 1
        ) TO ${literal(partial)} (FORMAT PARQUET, COMPRESSION ZSTD)`, {
          settings: { temp_directory: path.join(workDir, 'duck-tmp') },
        });
      }
    });
    fs.renameSync(partial, file);
    log(`${key}: ${kept} rows (${individuals} individuals) -> ${(fs.statSync(file).size / 1e6).toFixed(1)} MB in ${Math.round((Date.now() - started) / 1000)} s`);
    // A list a person downloaded says how old it is.
    return { key, file, date: today, label: meta.label, kind: meta.kind, rows: kept, individuals, ...(ctx.asOf ? { as_of: ctx.asOf } : {}) };
  } finally {
    // Delete raw CSV/zip downloads immediately so runner disk stays flat and private_people never lingers on disk.
    fs.rmSync(stageDir, { recursive: true, force: true });
  }
}

// Every source is tried 3 times. One that doesn't answer, or comes back with much less than last time, has its rows of the last
// good build for a while (publish.cjs previous brings that copy), so one city's server being down doesn't cost the month: a
// build that lost a source is refused (lib/checks.cjs). Without such a copy a core national registry stops the build, and
// another source is left out.
const CORE_REGISTRIES = new Set(['irs_eo_bmf', 'nppes', 'fmcsa']);
const KEEP_DAYS = 70;
const BROKEN_UNDER = 0.9;
const FETCH_CONCURRENCY = 4;

let duckQueue = Promise.resolve();
function runDuckLocked(fn) {
  const next = duckQueue.then(fn, fn);
  duckQueue = next.catch(() => {});
  return next;
}

const rowsIn = async (file) => Number(rowsOf(await runDuckLocked(() => duck(`SELECT count(*) AS n FROM read_parquet(${literal(file)})`)))[0].n);

/** The newest earlier copy of a source under the raw folder, at most KEEP_DAYS old, in today's columns; null without one. */
async function lastCopy({ key, meta, states, rawDir, workDir, today, log }, because) {
  const home = path.join(rawDir, key);
  const tag = tagOf(meta, states);
  const oldest = new Date(Date.parse(today) - KEEP_DAYS * 86400000).toISOString().slice(0, 10);
  const found = (fs.existsSync(home) ? fs.readdirSync(home) : [])
    .filter((day) => /^\d{4}-\d{2}-\d{2}$/.test(day) && day < today && day >= oldest).sort().reverse()
    .flatMap((day) => [`${tag}.v${LAYOUT}.parquet`, ...Array.from({ length: LAYOUT - 1 }, (_, i) => `${tag}.v${LAYOUT - 1 - i}.parquet`), `${tag}.parquet`]
      .map((name) => ({ day, name, file: path.join(home, day, name) })))
    .find((copy) => fs.existsSync(copy.file));
  if (!found) return null;
  let { file } = found;
  if (found.name !== `${tag}.v${LAYOUT}.parquet`) {
    // Written before a column was added: it has nothing there.
    const upgraded = path.join(workDir, 'registries', `${key}-${found.day}.parquet`);
    fs.mkdirSync(path.dirname(upgraded), { recursive: true });
    await runDuckLocked(() => duck(`COPY (${NO_ROWS} UNION ALL BY NAME SELECT * FROM read_parquet(${literal(file)}))
      TO ${literal(upgraded)} (FORMAT PARQUET, COMPRESSION ZSTD)`));
    file = upgraded;
  }
  const rows = await rowsIn(file);
  log(`${key}: ${because}; kept its ${rows} rows of ${found.day}`);
  // `raw`: where this copy already is, for the report.
  return { key, file, raw: found.file, date: found.day, label: meta.label, kind: meta.kind, rows, kept_because: because };
}

async function fetchWithRetries(opts) {
  let lastErr;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      const fresh = await fetchOneRegistry(opts);
      // Half a file reads like a whole one. Given by hand, it is what it is.
      const before = opts.given || fresh.cached ? null : await lastCopy({ ...opts, log: () => {} }, 'came back short');
      if (!before || fresh.rows >= before.rows * BROKEN_UNDER) return fresh;
      opts.log(`${opts.key}: came back with ${fresh.rows} rows, ${before.rows} last time; kept those of ${before.date}`);
      // Not kept as this month's copy, for the next build to go by.
      fs.rmSync(fresh.file, { force: true });
      return before;
    } catch (err) {
      lastErr = err;
      if (attempt < 3) {
        opts.log(`${opts.key}: attempt ${attempt} failed (${err.message}); retrying in ${attempt * 5} s`);
        await new Promise((r) => setTimeout(r, attempt * 5000));
      }
    }
  }
  const kept = await lastCopy(opts, `no answer: ${lastErr.message}`);
  if (kept) return kept;
  if (CORE_REGISTRIES.has(opts.key)) throw lastErr;
  opts.log(`${opts.key}: skipped after 3 failed attempts (${lastErr.message})`);
  return { key: opts.key, left_out: lastErr.message };
}

/** Fetches every eligible registry for `states` (null = whole US), returning [{ key, file, date, label, kind, ... }].
 * `leftOut` gathers { key: why } for the sources that failed, for the build's report. */
async function fetchRegistries({ states, rawDir, workDir, today, givenFiles = {}, allowUnverifiedTerms = false, leftOut = {}, log }) {
  const selected = selectSources({ states, givenFiles, allowUnverifiedTerms, log });
  const results = new Array(selected.length).fill(null);
  let cursor = 0;
  const workers = Array.from({ length: Math.min(FETCH_CONCURRENCY, Math.max(1, selected.length)) }, async () => {
    while (true) {
      const idx = cursor;
      cursor += 1;
      if (idx >= selected.length) return;
      results[idx] = await fetchWithRetries({ ...selected[idx], states, rawDir, workDir, today, log });
    }
  });
  await Promise.all(workers);
  for (const result of results) if (result?.left_out) leftOut[result.key] = result.left_out;
  return results.filter((result) => result && !result.left_out);
}

/** The files a person downloads, by source: { il_sos: { corp_master: 'cdxallmst.zip', … } }. */
const manualFiles = () => Object.fromEntries(Object.entries(readers).filter(([, reader]) => reader.manualFiles).map(([key, reader]) => [key, reader.manualFiles]));

/** What of them is in `<dir>/<source>/`, as fetchRegistries takes it. A source missing one of its files is left out, and says so. */
function givenIn(dir, log) {
  const given = {};
  for (const [key, files] of Object.entries(manualFiles())) {
    const there = Object.entries(files).map(([role, name]) => [role, path.join(dir, key, name)]).filter(([, file]) => fs.existsSync(file));
    const missing = Object.values(files).filter((name) => !there.some(([, file]) => path.basename(file) === name));
    if (!missing.length) given[key] = Object.fromEntries(there);
    else if (there.length) log(`${key}: left out, ${missing.join(' and ')} not there`);
  }
  return given;
}

module.exports = {
  manualFiles,
  givenIn,
  fetchRegistries,
  selectSources,
  sanitizeRecord,
  categoryOf,
};
