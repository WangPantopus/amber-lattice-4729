#!/usr/bin/env node
// Builds the national business catalog (plan Layer A + Wave 1 national registries;
// docs/product/business-graph/07-data-design.md sections 5-9):
// every United States place from Overture, AllThePlaces' chain stores with their opening hours, Foursquare's open
// places when a Places Portal token is set, and every terms-verified public business registry (NPPES, FMCSA, IRS
// EO-BMF, state registries and trade licences); listings that are one business folded by the tie rule; each business
// given its Pantopus id from last month's ids; and the search file the API reads (backend/services/businessCatalog).
//
//   node scripts/business-catalog/build.cjs --out <dir> [--states WA,OR] [--work <dir>] [--raw <dir>]
//     [--previous <dir>] [--month YYYY-MM] [--atp-zip <output.zip>] [--no-atp]
//     [--registry-file <source>:<role>=<path>] [--allow-unverified-terms] [--accept-changes]
//
//   --states                  a regional build (a slice for local work and pull-request checks); default the whole country
//   --raw                     where the sources' raw copies go (default <out>/raw), as raw/<source>/<YYYY-MM-DD>/ in S3
//   --work                    scratch space (default <out>/work), deleted at the end
//   --previous                a folder holding the last good build's ids.parquet and report.json; default the build that
//                             <out>/search/current.json names
//   --manual                  files a person downloaded, as <dir>/<source>/<file> (default <out>/manual)
//   --atp-zip                 an AllThePlaces output.zip already downloaded
//   --registry-file           an operator-downloaded file for a manual registry (e.g. fl_sunbiz:quarterly=<path>)
//   --allow-unverified-terms  local measuring only: include registries awaiting legal terms sign-off
//   --accept-changes          publish a build the checks refuse, after a person has read its report
//
// Writes, under <out>, the plan's layout (plan 3.C), which scripts/business-catalog/publish.cjs copies to S3:
//   build/<YYYY-MM>/businesses.parquet, ids.parquet, report.json
//   search/<YYYY-MM>/catalog.sqlite.gz and search/current.json (only when the checks pass)
//   catalog.sqlite, the same file uncompressed, for BUSINESS_CATALOG_PATH on a laptop (only when the checks pass)
// A refused build goes to quarantine/<YYYY-MM>/ instead and the run exits 2.
//
// Needs the DuckDB command-line tool (DUCKDB names it; it fetches its httpfs, spatial and sqlite extensions), unzip
// and curl, and Node 22.13 or newer. The whole country needs about 25 GB of free disk and 16 GB of memory.
// This repository is public, and so are its workflow logs: the build prints counts, never a business.
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const crypto = require('node:crypto');
const { pipeline } = require('node:stream/promises');

const { duck, rowsOf, literal } = require('./lib/duck.cjs');
const { parseStates, placeStateSql, stateCodeSql, stateOfZipSql, zip5Sql } = require('./lib/states.cjs');
const { houseNumberSql } = require('./lib/houseNumber.cjs');
const { foldSql } = require('./lib/fold.cjs');
const {
  RULES, NOT_BUSINESS_FEEDS, fakeBrandsSql, homeLikeSql, notBusinessSql, notCommercialKindSql, isPractitionerSql, streetKeySql, categoryLabelSql,
  partsOfPlacesSql,
} = require('./lib/categories.cjs');
const { foldBlocks, flagsSql, RULE: TIE_RULE } = require('./lib/tie.cjs');
const { validateRowAddresses } = require('./lib/validateAddresses.cjs');
const { storefrontPins } = require('./lib/storefronts.cjs');
const { repairRowsWithWdc } = require('./lib/repairWithWdc.cjs');
const { checkBuild } = require('./lib/checks.cjs');
const { createSearchFile, finishSearchFile } = require('./lib/sqlite.cjs');
const { knownNames } = require('./lib/headquarters.cjs');
const census = require('./lib/census.cjs');
const overture = require('./sources/overture.cjs');
const alltheplaces = require('./sources/alltheplaces.cjs');
const foursquare = require('./sources/foursquare.cjs');
const registries = require('./sources/registries.cjs');
const { SHARED_SITES } = require('../../backend/services/businessClaim/proofs.js');

const log = (line) => console.log(`${new Date().toISOString()} ${line}`);

// A website on a site many unrelated businesses share says nothing about who owns a domain, so it gets no website_domain:
// the domain email proof can't use it, and another list's website is shown first. A host is looked up whole-site: by its
// last two names ("location.westernunion.com") and by its last three ("local.yahoo.com").
const onSharedSiteSql = (host) => {
  const sites = SHARED_SITES.map((site) => `'${site}'`).join(', ');
  return `(regexp_extract(${host}, '[^.]+\\.[^.]+$') IN (${sites}) OR regexp_extract(${host}, '[^.]+\\.[^.]+\\.[^.]+$') IN (${sites}))`;
};

function parseArgs(argv) {
  const opts = {
    atp: true,
    acceptChanges: false,
    allowUnverifiedTerms: false,
    registryFiles: {},
    registryCompactDir: (process.env.ADDRESS_REGISTRY_COMPACT_DIR || '').trim() || null,
    wdcParquet: (process.env.WDC_PARQUET || '').trim() || null,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--out') opts.out = argv[++i];
    else if (arg === '--states') opts.states = parseStates(argv[++i]);
    else if (arg === '--work') opts.work = argv[++i];
    else if (arg === '--raw') opts.raw = argv[++i];
    else if (arg === '--manual') opts.manual = argv[++i];
    else if (arg === '--previous') opts.previous = argv[++i];
    else if (arg === '--month') opts.month = argv[++i];
    else if (arg === '--atp-zip') opts.atpZip = argv[++i];
    else if (arg === '--no-atp') opts.atp = false;
    else if (arg === '--registry-compact-dir') opts.registryCompactDir = path.resolve(argv[++i]);
    else if (arg === '--wdc-parquet') opts.wdcParquet = path.resolve(argv[++i]);
    else if (arg === '--accept-changes') opts.acceptChanges = true;
    else if (arg === '--allow-unverified-terms') opts.allowUnverifiedTerms = true;
    else if (arg === '--registry-file') {
      const spec = String(argv[++i] || '');
      const eq = spec.indexOf('=');
      const left = eq > 0 ? spec.slice(0, eq) : '';
      const filePath = eq > 0 ? spec.slice(eq + 1) : '';
      const [sourceKey, role] = left.split(':');
      if (!sourceKey || !role || !filePath) throw new Error('--registry-file expects <source>:<role>=<path>');
      if (!opts.registryFiles[sourceKey]) opts.registryFiles[sourceKey] = {};
      opts.registryFiles[sourceKey][role] = path.resolve(filePath);
    } else throw new Error(`Unknown argument ${arg}`);
  }
  if (!opts.out) throw new Error('--out is required');
  opts.out = path.resolve(opts.out);
  opts.work = path.resolve(opts.work || path.join(opts.out, 'work'));
  opts.raw = path.resolve(opts.raw || path.join(opts.out, 'raw'));
  opts.manual = path.resolve(opts.manual || path.join(opts.out, 'manual'));
  opts.month = opts.month || new Date().toISOString().slice(0, 7);
  if (!/^\d{4}-\d{2}$/.test(opts.month)) throw new Error('--month is YYYY-MM');
  return opts;
}

/** The last good build: --previous, or the one <out>/search/current.json names. */
function findPrevious(opts) {
  let dir = opts.previous ? path.resolve(opts.previous) : null;
  if (!dir) {
    const current = path.join(opts.out, 'search', 'current.json');
    if (fs.existsSync(current)) {
      const { release } = JSON.parse(fs.readFileSync(current, 'utf8'));
      if (/^\d{4}-\d{2}$/.test(release || '')) dir = path.join(opts.out, 'build', release);
    }
  }
  if (!dir || !fs.existsSync(path.join(dir, 'report.json'))) return null;
  const report = JSON.parse(fs.readFileSync(path.join(dir, 'report.json'), 'utf8'));
  const ids = path.join(dir, 'ids.parquet');
  // A refused build never becomes "the last good one".
  if (report.checks && !report.checks.passed && !report.checks.accepted) return null;
  return { dir, report, ids: fs.existsSync(ids) ? ids : null };
}

async function sha256(file) {
  const hash = crypto.createHash('sha256');
  await pipeline(fs.createReadStream(file), hash);
  return hash.digest('hex');
}

const publicRecordConfig = require('../../backend/config/publicRecordSources');

const REGISTRY_PRIO_SQL = `CASE r.source
  WHEN 'overture' THEN 30
  WHEN 'foursquare' THEN 20
  WHEN 'alltheplaces' THEN 10
  WHEN 'wa_lni_contractor' THEN 8
  WHEN 'or_ccb' THEN 8
  WHEN 'or_bcd' THEN 8
  WHEN 'wa_del_childcare' THEN 7
  WHEN 'wa_lcb_liquor' THEN 7
  WHEN 'pa_childcare' THEN 7
  WHEN 'tx_childcare' THEN 7
  WHEN 'co_childcare' THEN 7
  WHEN 'de_childcare' THEN 7
  WHEN 'co_liquor' THEN 7
  WHEN 'tx_mixed_bev' THEN 7
  WHEN 'ct_auto' THEN 7
  WHEN 'cms_providers' THEN 7
  WHEN 'cms_pos' THEN 7
  WHEN 'cms_clia' THEN 6
  WHEN 'fdic_banks' THEN 7
  WHEN 'ncua_cu' THEN 7
  WHEN 'sec_adv' THEN 7
  WHEN 'usda_fsis' THEN 7
  WHEN 'king_health' THEN 7
  WHEN 'moco_food' THEN 7
  WHEN 'austin_food' THEN 7
  WHEN 'cambridge_food' THEN 7
  WHEN 'boston_food' THEN 7
  WHEN 'pgh_food' THEN 7
  WHEN 'clark_food' THEN 7
  WHEN 'or_olcc_liquor' THEN 7
  WHEN 'ny_liquor' THEN 7
  WHEN 'mo_liquor' THEN 7
  WHEN 'ny_beauty' THEN 7
  WHEN 'ny_contractors' THEN 7
  WHEN 'ny_food_retail' THEN 7
  WHEN 'ny_food_service' THEN 7
  WHEN 'nyc_food' THEN 7
  WHEN 'de_food' THEN 7
  WHEN 'pgc_food' THEN 7
  WHEN 'brla_food' THEN 7
  WHEN 'fairfax_food' THEN 7
  WHEN 'louisville_food' THEN 7
  WHEN 'fl_dbpr_hr' THEN 7
  WHEN 'chicago_food' THEN 7
  WHEN 'ny_cannabis' THEN 7
  WHEN 'dc_alcohol' THEN 7
  WHEN 'moco_alcohol' THEN 7
  WHEN 'seattle_biz' THEN 7
  WHEN 'la_businesses' THEN 6
  WHEN 'sf_businesses' THEN 6
  WHEN 'sd_biz' THEN 6
  WHEN 'berkeley_biz' THEN 6
  WHEN 'nyc_dcwp' THEN 6
  WHEN 'tacoma_biz' THEN 6
  WHEN 'lasvegas_biz' THEN 6
  WHEN 'tucson_biz' THEN 6
  WHEN 'philly_biz' THEN 6
  WHEN 'norfolk_biz' THEN 6
  WHEN 'ak_biz' THEN 6
  WHEN 'chicago_biz' THEN 6
  WHEN 'ny_tobacco' THEN 6
  WHEN 'detroit_biz' THEN 6
  WHEN 'dol_5500' THEN 6
  WHEN 'irs_ptin' THEN 5
  WHEN 'va_dpor' THEN 6
  WHEN 'ca_abc' THEN 7
  WHEN 'ca_cslb' THEN 8
  WHEN 'longbeach_biz' THEN 6
  WHEN 'sacramento_biz' THEN 6
  WHEN 'anaheim_biz' THEN 6
  WHEN 'tx_insurance' THEN 6
  WHEN 'fl_dbpr' THEN 6
  WHEN 'denver_biz' THEN 6
  WHEN 'kcmo_biz' THEN 6
  WHEN 'brla_biz' THEN 6
  WHEN 'nola_biz' THEN 6
  WHEN 'buffalo_biz' THEN 6
  WHEN 'dc_bbl' THEN 6
  WHEN 'de_biz' THEN 6
  WHEN 'usda_snap' THEN 6
  WHEN 'tx_sales_tax' THEN 6
  WHEN 'pa_sales_tax' THEN 6
  WHEN 'nppes' THEN 6
  WHEN 'fmcsa' THEN 6
  WHEN 'sba_loans' THEN 5
  WHEN 'tx_tdlr' THEN 5
  WHEN 'ny_realestate' THEN 5
  WHEN 'irs_eo_bmf' THEN 5
  WHEN 'co_tradenames' THEN 5
  WHEN 'co_dora' THEN 5
  WHEN 'ct_dcp' THEN 5
  WHEN 'de_prof' THEN 5
  WHEN 'pa_dos' THEN 4
  WHEN 'tx_franchise' THEN 4
  WHEN 'co_sos' THEN 4
  WHEN 'ct_sos' THEN 4
  WHEN 'or_sos' THEN 4
  WHEN 'ny_dos' THEN 4
  WHEN 'fl_sunbiz' THEN 4
  WHEN 'dc_corp' THEN 4
  WHEN 'sec_companies' THEN 9
  WHEN 'va_sos' THEN 4
  WHEN 'ia_sos' THEN 4
  WHEN 'il_sos' THEN 4
  WHEN 'wa_doh_health' THEN 3
  WHEN 'wa_cpa' THEN 3
  ELSE 2 END`;

function caseSql(col, map) {
  const entries = Object.entries(map);
  return `CASE ${col} ${entries.map(([k, v]) => `WHEN ${literal(k)} THEN ${literal(v)}`).join(' ')} END`;
}

const DEFAULT_REG_KIND = Object.fromEntries(
  Object.entries(publicRecordConfig.SOURCES).map(([key, meta]) => [key, meta.kind]),
);

const DEFAULT_REG_STATUS = {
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

const DEFAULT_REG_CATEGORY = {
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
  de_biz: 'Business licence',
  co_tradenames: 'Trade name',
  denver_biz: 'Business licence',
  kcmo_biz: 'Business licence',
  brla_biz: 'Business registration',
  dc_bbl: 'Business licence',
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
  nola_biz: 'Business licence',
  co_liquor: 'Liquor licence',
  tx_mixed_bev: 'Liquor licence',
  buffalo_biz: 'Business licence',
  ct_auto: 'Auto dealer / repairer',
  moco_food: 'Food establishment',
  austin_food: 'Food establishment',
  cambridge_food: 'Food establishment',
  boston_food: 'Food establishment',
  pgh_food: 'Food establishment',
  clark_food: 'Food establishment',
  or_olcc_liquor: 'Liquor licence',
  sba_loans: 'Small business',
  dc_corp: 'Business registration',
  tx_tdlr: 'Trade license',
  tx_insurance: 'Insurance agency',
  fl_dbpr: 'Contractor',
  ny_liquor: 'Liquor licence',
  ny_beauty: 'Salon / barbershop',
  ny_contractors: 'Contractor',
  ny_food_retail: 'Retail food store',
  ny_food_service: 'Food establishment',
  ny_realestate: 'Real estate license',
  mo_liquor: 'Liquor licence',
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
  ny_cannabis: 'Cannabis licence',
  dc_alcohol: 'Liquor licence',
  moco_alcohol: 'Liquor licence',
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

function compactSocialsSql(col) {
  const specs = [
    ['fb', '(?:www\\.|m\\.)?(?:facebook\\.com|fb\\.com|fb\\.me)'],
    ['ig', '(?:www\\.)?instagram\\.com'],
    ['tt', '(?:www\\.)?tiktok\\.com'],
    ['x', '(?:www\\.)?(?:twitter\\.com|x\\.com)'],
    ['yp', '(?:www\\.)?yelp\\.com'],
    ['yt', '(?:www\\.)?(?:youtube\\.com|youtu\\.be)'],
    ['li', '(?:www\\.)?linkedin\\.com'],
    ['pi', '(?:www\\.)?pinterest\\.com'],
  ];
  const entries = specs.map(([k, host]) => {
    const matchRe = `(?i)^https?://${host}/`;
    const extractRe = `(?i)^https?://${host}/(.+?)/?$`;
    return `{k: '${k}', v: nullif(regexp_extract(list_filter(${col}, lambda u: regexp_matches(u, '${matchRe}'))[1], '${extractRe}', 1), '')}`;
  });
  return `CASE WHEN len(${col}) = 0 THEN NULL ELSE nullif(to_json(map_from_entries(list_filter([${entries.join(', ')}], lambda e: e.v IS NOT NULL)))::VARCHAR, '{}') END`;
}

function cleanWebsiteSql(webCol, domCol) {
  const trimmed = `nullif(trim(${webCol}), '')`;
  const stripped = `rtrim(regexp_replace(regexp_replace(${trimmed}, '([?&])(?:utm_[^&]*|fbclid=[^&]*|gclid=[^&]*|y_source=[^&]*)(&|$)', '\\1', 'gi'), '[?&]+$', ''), '/')`;
  return `CASE WHEN ${trimmed} IS NULL THEN NULL
    WHEN ${domCol} IS NOT NULL AND lower(${stripped}) IN ('https://' || ${domCol}, 'https://www.' || ${domCol}, 'http://' || ${domCol}, 'http://www.' || ${domCol})
      THEN NULL
    ELSE ${stripped} END`;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const started = Date.now();
  for (const dir of [opts.out, opts.work, opts.raw]) fs.mkdirSync(dir, { recursive: true });
  const db = path.join(opts.work, 'build.duckdb');
  fs.rmSync(db, { force: true });
  fs.rmSync(`${db}.wal`, { force: true });
  const run = (sql, extraSettings = {}) => duck(sql, {
    db,
    settings: { temp_directory: path.join(opts.work, 'duck-tmp'), ...extraSettings },
  });
  // A long step, with its time in the log: the whole country takes hours, and the job it runs in has a limit.
  const step = async (what, sql, extraSettings) => {
    const began = Date.now();
    const out = await run(sql, extraSettings);
    log(`${what} in ${Math.round((Date.now() - began) / 1000)} s`);
    return out;
  };
  const scope = opts.states || 'US';
  const today = new Date().toISOString().slice(0, 10);
  log(`business catalog ${opts.month}, scope ${JSON.stringify(scope)}`);

  // 1. The sources' raw copies.
  const release = await overture.latestRelease();
  const ovt = await overture.fetchPlaces({ release, states: opts.states, rawDir: opts.raw, log });
  let atp = null;
  if (opts.atp) {
    const atpRun = await alltheplaces.latestRun();
    atp = await alltheplaces.fetchPlaces({ run: atpRun, zip: opts.atpZip, states: opts.states, rawDir: opts.raw,
      workDir: opts.work, log });
    atp = await alltheplaces.fillFromLastCopy(atp, { rawDir: opts.raw, log });
  }
  let fsq = null;
  if (foursquare.configured()) {
    fsq = await foursquare.fetchPlaces({ states: opts.states, rawDir: opts.raw, today, log });
  } else {
    log('foursquare: FSQ_PORTAL_TOKEN is not set; building without Foursquare');
  }
  const registriesLeftOut = {};
  const regList = await registries.fetchRegistries({
    leftOut: registriesLeftOut,
    states: opts.states,
    rawDir: opts.raw,
    workDir: opts.work,
    today,
    // Files a person downloaded: publish.cjs manual brings them here from the bucket.
    givenFiles: { ...registries.givenIn(opts.manual, log), ...opts.registryFiles },
    allowUnverifiedTerms: opts.allowUnverifiedTerms,
    log,
  });
  const censusPaths = await census.fetchCensus({ rawDir: opts.raw, workDir: opts.work, log });

  // 2. One table of every source row, in one shape.
  const placeDefaults = `TRUE AS is_place, FALSE AS is_individual, FALSE AS individual_credential, FALSE AS reg_home_like,
      NULL::VARCHAR AS reg_kind, NULL::VARCHAR AS reg_status, NULL::INTEGER AS reg_since, NULL::VARCHAR AS reg_licence,
      NULL::VARCHAR AS reg_identifiers_json, NULL::VARCHAR AS reg_facts_json, NULL::VARCHAR AS reg_not_commercial_kind,
      NULL::VARCHAR AS tie_ein, NULL::VARCHAR AS tie_ubi, NULL::VARCHAR AS tie_npi, NULL::VARCHAR AS tie_usdot,
      NULL::VARCHAR AS permit_category, NULL::VARCHAR AS permit_proof, NULL::DOUBLE AS permit_lat, NULL::DOUBLE AS permit_lng,
      []::VARCHAR[] AS numbers`;
  const parts = [`SELECT 'overture' AS source, id AS source_id, 'ovt:' || id AS skey,
      names."primary" AS name, brand.names."primary" AS brand, brand.wikidata AS brand_wikidata,
      taxonomy."primary" AS category, basic_category, taxonomy.hierarchy[1] AS category_root,
      list_distinct(list_filter(list_concat([taxonomy."primary"], coalesce(taxonomy.alternates, [])), c -> c IS NOT NULL)) AS categories,
      addresses[1].freeform AS street, addresses[1].locality AS city, ${placeStateSql('addresses[1].country', 'addresses[1].region')} AS region,
      addresses[1].postcode AS postcode, bbox.ymin AS lat, bbox.xmin AS lng,
      phones[1] AS phone, websites[1] AS website, coalesce(socials, []) AS socials, coalesce(emails, []) AS emails,
      NULL::VARCHAR AS hours_json, NULL::VARCHAR AS store_url,
      CASE operating_status WHEN 'open' THEN 'open' WHEN 'permanently_closed' THEN 'closed' END AS open_status,
      confidence, try_cast(substr(sources[1].update_time, 1, 10) AS DATE) AS source_date,
      sources[1].dataset AS ovt_dataset, sources[1].version AS ovt_version,
      list_filter(sources, s -> s.dataset = 'AllThePlaces')[1].record_id AS atp_link,
      ${placeDefaults}
    FROM read_parquet(${literal(ovt.file)})`];
  if (atp) {
    parts.push(`SELECT 'alltheplaces' AS source, atp_id AS source_id, 'atp:' || atp_id AS skey,
      name, brand, brand_wikidata, category, NULL::VARCHAR AS basic_category, NULL::VARCHAR AS category_root,
      CASE WHEN category IS NULL THEN []::VARCHAR[] ELSE [category] END AS categories,
      street, city, state AS region, postcode, lat, lng, phone, website, []::VARCHAR[] AS socials,
      CASE WHEN email IS NULL THEN []::VARCHAR[] ELSE [email] END AS emails, hours_json, website AS store_url,
      NULL::VARCHAR AS open_status, NULL::DOUBLE AS confidence, run_date AS source_date,
      NULL::VARCHAR AS ovt_dataset, NULL::VARCHAR AS ovt_version,
      atp_id AS atp_link,
      ${placeDefaults}
    FROM read_parquet(${literal(atp.file)}) WHERE name IS NOT NULL
      AND spider NOT IN (${NOT_BUSINESS_FEEDS.map(literal).join(', ')})
    -- A store finder now and then lists one store twice: one row per AllThePlaces id.
    QUALIFY row_number() OVER (PARTITION BY atp_id ORDER BY spider, street) = 1`);
  }
  if (fsq) {
    parts.push(`SELECT 'foursquare' AS source, fsq_place_id AS source_id, 'fsq:' || fsq_place_id AS skey,
      name, NULL::VARCHAR AS brand, NULL::VARCHAR AS brand_wikidata,
      lower(replace(fsq_category_labels[1], ' ', '_')) AS category, NULL::VARCHAR AS basic_category,
      NULL::VARCHAR AS category_root, coalesce(fsq_category_labels, []::VARCHAR[]) AS categories,
      address AS street, locality AS city, ${placeStateSql('country', 'region')} AS region, postcode, latitude AS lat, longitude AS lng,
      tel AS phone, website,
      list_filter([CASE WHEN facebook_id IS NOT NULL THEN 'https://www.facebook.com/' || facebook_id::VARCHAR END,
        CASE WHEN instagram IS NOT NULL THEN 'https://www.instagram.com/' || instagram END,
        CASE WHEN twitter IS NOT NULL THEN 'https://x.com/' || twitter END], s -> s IS NOT NULL) AS socials,
      CASE WHEN email IS NULL THEN []::VARCHAR[] ELSE [email] END AS emails, NULL::VARCHAR AS hours_json,
      NULL::VARCHAR AS store_url, CASE WHEN date_closed IS NOT NULL THEN 'closed' END AS open_status,
      NULL::DOUBLE AS confidence,
      coalesce(
        greatest(try_cast(date_refreshed AS DATE), try_cast(date_closed AS DATE)),
        try_cast(date_closed AS DATE),
        try_cast(date_refreshed AS DATE),
        try_cast(date_created AS DATE)
      ) AS source_date,
      NULL::VARCHAR AS ovt_dataset, NULL::VARCHAR AS ovt_version,
      NULL::VARCHAR AS atp_link,
      ${placeDefaults}
    FROM read_parquet(${literal(fsq.file)}) WHERE name IS NOT NULL`);
  }
  for (const reg of regList) {
    parts.push(`SELECT source, source_id, 'reg:' || source || ':' || source_id AS skey,
      name, NULL::VARCHAR AS brand, NULL::VARCHAR AS brand_wikidata,
      category, NULL::VARCHAR AS basic_category, NULL::VARCHAR AS category_root,
      CASE WHEN category IS NULL THEN []::VARCHAR[] ELSE [category] END AS categories,
      street, city, state AS region, postcode, NULL::DOUBLE AS lat, NULL::DOUBLE AS lng,
      phone, website, []::VARCHAR[] AS socials, []::VARCHAR[] AS emails,
      NULL::VARCHAR AS hours_json, NULL::VARCHAR AS store_url,
      open_status, NULL::DOUBLE AS confidence, try_cast(source_date AS DATE) AS source_date,
      NULL::VARCHAR AS ovt_dataset, NULL::VARCHAR AS ovt_version,
      NULL::VARCHAR AS atp_link,
      FALSE AS is_place, is_individual, individual_credential, is_home_like AS reg_home_like,
      kind AS reg_kind, status AS reg_status, since_year AS reg_since, licence AS reg_licence,
      identifiers_json AS reg_identifiers_json, facts_json AS reg_facts_json,
      not_commercial_kind AS reg_not_commercial_kind,
      tie_ein, tie_ubi, tie_npi, tie_usdot, permit_category, permit_proof, permit_lat, permit_lng,
      coalesce(numbers, []::VARCHAR[]) AS numbers
    FROM read_parquet(${literal(reg.file)}) WHERE name IS NOT NULL`);
  }
  const inScope = opts.states ? `WHERE state IN (${opts.states.map((s) => literal(s)).join(', ')})` : '';
  const domain = "nullif(regexp_extract(lower(trim(website)), '^(?:[a-z]+://)?(?:www\\.)?([^/:?#\\s]+)', 1), '')";
  await run(`
    -- Row numbers in source-id order, so a rebuild from the same files numbers and ties every row the same way.
    CREATE TABLE src AS SELECT row_number() OVER (ORDER BY skey) AS rid, * FROM (${parts.join('\nUNION ALL BY NAME\n')});
    CREATE TABLE fake_brands AS ${fakeBrandsSql('src')};
    -- Some chains' store finders put the branch in the name: "Grants Pass" for a KeyBank, "SE G St" for a Jiffy Lube.
    -- A name that is just the town gives way to the chain's; where a finder names its stores so, every one of them does,
    -- with what else the name says behind it. Agents, dealers and shops with a name of their own keep it, and so does one
    -- with the chain's initials ("AAA Mission Viejo South").
    CREATE TABLE branches AS SELECT rid, brand, source = 'alltheplaces' OR coalesce(ovt_dataset = 'AllThePlaces', FALSE) AS finder,
      coalesce(starts_with(lower(name), lower(city)) AND regexp_full_match(lower(name)[length(city) + 1:], '(,? +[a-z]{2})?( *\\(.*\\))?'), FALSE) AS town,
      coalesce(contains(lower(street), lower(name)), FALSE) OR regexp_full_match(name, '[^,]+, [A-Z]{2}') AS place_only,
      regexp_matches(lower(name), '\\b(agency|llc|inc|lp|llp|pllc|corp|od|dds)\\b')
        OR (length(initials) >= 3 AND regexp_matches(upper(name), '\\b' || initials || '\\b')) AS own_name
      FROM (SELECT *, regexp_replace(upper(brand), '([A-Z0-9])[A-Z0-9'']*[^A-Z0-9'']*', '\\1', 'g') AS initials FROM src
        WHERE brand_wikidata IS NOT NULL AND name IS NOT NULL
          AND NOT contains(regexp_replace(lower(name), '[^a-z0-9]+', '', 'g'), left(regexp_replace(lower(brand), '[^a-z0-9]+', '', 'g'), 4)));
    CREATE TABLE branch_finders AS SELECT brand FROM branches
      JOIN (SELECT brand, count(*) AS n FROM src WHERE brand_wikidata IS NOT NULL
              AND (source = 'alltheplaces' OR ovt_dataset = 'AllThePlaces') GROUP BY 1) USING (brand)
      WHERE finder GROUP BY brand, n HAVING count(*) >= n * 0.9 AND count(*) FILTER (WHERE town OR place_only) >= greatest(3, n * 0.08);
    UPDATE src SET name = CASE WHEN b.town OR b.place_only THEN src.brand ELSE src.brand || ' – ' || src.name END
      FROM branches b WHERE b.rid = src.rid AND (b.town OR (b.finder AND NOT b.own_name AND b.brand IN (SELECT brand FROM branch_finders)));
    DROP TABLE branches; DROP TABLE branch_finders;
    CREATE VIEW src2 AS SELECT *, ${zip5Sql('state', 'postcode')} AS zip5
      FROM (SELECT * EXCLUDE (region), ${stateCodeSql('region')} AS state,
        regexp_replace(coalesce(phone, ''), '[^0-9]', '', 'g') AS phone_digits FROM src);
    -- A row naming no state takes the one most rows with its ZIP's first three digits name.
    CREATE TABLE zip3_state AS SELECT zip3, first(state ORDER BY n DESC, state) AS state FROM (
        SELECT substr(zip5, 1, 3) AS zip3, state, count(*) AS n FROM src2
        WHERE state IS NOT NULL AND zip5 IS NOT NULL GROUP BY 1, 2) GROUP BY zip3;
    CREATE VIEW all_rows AS SELECT s.* EXCLUDE (state, phone_digits),
      coalesce(s.state, ${stateOfZipSql('s.zip5', 'z.state')}) AS state,
      -- backend/utils/businessTieRule.js normalizePhone, in SQL.
      CASE WHEN regexp_full_match(CASE WHEN length(phone_digits) = 11 AND phone_digits[1] = '1' THEN phone_digits[2:] ELSE phone_digits END,
                                  '[2-9][0-9]{2}[2-9][0-9]{6}')
           THEN '+1' || CASE WHEN length(phone_digits) = 11 AND phone_digits[1] = '1' THEN phone_digits[2:] ELSE phone_digits END
      END AS phone_e164,
      ${domain} AS domain_raw,
      CASE WHEN s.is_place THEN ${notBusinessSql()} OR (s.source = 'overture' AND s.phone IS NULL AND s.website IS NULL
             AND s.brand_wikidata IS NULL AND coalesce(s.brand IN (SELECT brand FROM fake_brands), FALSE))
        ELSE FALSE END AS not_business
      FROM src2 s LEFT JOIN zip3_state z ON z.zip3 = substr(s.zip5, 1, 3);
    CREATE TABLE rows AS SELECT * EXCLUDE (domain_raw, not_business, reg_home_like, reg_not_commercial_kind),
      CASE WHEN domain_raw IS NULL OR ${onSharedSiteSql('domain_raw')} THEN NULL ELSE domain_raw END AS website_domain,
      coalesce(reg_home_like OR ${homeLikeSql()}, FALSE) AS home_like_kind,
      -- An official record's own address made it look run from home: a PO box, an apartment, or no suite, floor or
      -- building in it (publicRecords/normalize.js#homeLike). A contractor's or a person's own licence is home-like
      -- whatever its address is.
      coalesce(reg_home_like AND NOT is_individual AND reg_kind <> 'contractor_licence' AND NOT coalesce(${homeLikeSql()}, FALSE), FALSE) AS home_like_by_address,
      coalesce(reg_not_commercial_kind, ${notCommercialKindSql()}) AS not_commercial_kind,
      (individual_credential OR ${isPractitionerSql()}) AS is_practitioner
      FROM all_rows WHERE NOT not_business ${inScope ? `AND ${inScope.slice(6)}` : ''};
    CREATE TABLE loaded_counts AS SELECT source, count(*) AS n, count(*) FILTER (WHERE not_business) AS not_business
      FROM all_rows GROUP BY 1;
    -- Working tables are dropped as soon as they are used: the whole country's would fill the runner's disk.
    DROP VIEW all_rows; DROP VIEW src2; DROP TABLE src; DROP TABLE fake_brands;
  `);
  const loaded = rowsOf(await run('SELECT source, n FROM loaded_counts ORDER BY source'));
  const kept = rowsOf(await run('SELECT source, count(*) AS n FROM rows GROUP BY 1 ORDER BY 1'));
  const notBusiness = rowsOf(await run('SELECT sum(not_business)::BIGINT AS n FROM loaded_counts'))[0].n;
  log(`rows loaded: ${loaded.map((r) => `${r.source} ${r.n}`).join(', ')}; kept in scope: ${kept.map((r) => `${r.source} ${r.n}`).join(', ')}; ${notBusiness} not businesses`);

  // The permits that may put a storefront on the map (Step 5, lib/storefronts.cjs), set aside for steps 2.5, 4 and 5.5.
  const permitPins = storefrontPins({ run, workDir: opts.work, log });
  await permitPins.keep();

  // 2.5. Build-time Address Registry (NAD) validation & bad-pin snapping (Step 4):
  //      Runs BEFORE foldBlocks so verified drifted pins (>250 m) snap to rooftop coordinates and bad-pin duplicates
  //      collapse naturally inside the tie pass, while unverified streets are flagged (never snapped to neighbors).
  const addrVal = await validateRowAddresses({
    run, workDir: opts.work, compactDir: opts.registryCompactDir, eachState: permitPins.place, log,
  });

  // 2.6. Optional Web Data Commons (schema.org/LocalBusiness) stale-address repair (Step 7a):
  //      Only touches stale/unverified rows with an owned website_domain; enforces NAD existence + <=5 km anti-HQ guard.
  const wdcRepair = await repairRowsWithWdc({
    run,
    workDir: opts.work,
    wdcParquet: opts.wdcParquet,
    compactDir: opts.registryCompactDir,
    log,
  });

  // 3. Fold listings and registry records that are one business (lib/tie.cjs).
  const tieFile = (name) => path.join(opts.work, `tie-${name}.ndjson`);
  const tiesFile = tieFile('out');
  const blockColumns = 'rid, f, name, street, city, postcode, state, brand_wikidata, lat, lng';
  const side = (r) => `{rid: ${r}.rid, f: ${r}.f, street: ${r}.street, postcode: ${r}.postcode, lat: ${r}.lat, lng: ${r}.lng}`;
  await run(`
    CREATE VIEW keyed AS SELECT r.rid, r.name, r.street, r.city, r.postcode, r.zip5, r.state, r.brand_wikidata, r.lat, r.lng,
      r.phone_e164, r.source, r.source_id, r.atp_link, r.tie_npi, r.tie_usdot, r.tie_ein, r.tie_ubi,
      ${flagsSql('r', 't.source_id IS NOT NULL')} AS f,
      r.house_num || '|' || r.zip5 AS house_zip,
      CASE WHEN r.is_place AND r.lat IS NOT NULL AND r.lng IS NOT NULL
           THEN r.house_num || '|' || round(r.lat, 2) || '|' || round(r.lng, 2) END AS house_here
      FROM (SELECT *, ${houseNumberSql('street', 'state')} AS house_num FROM rows) r LEFT JOIN (SELECT source_id FROM rows WHERE source = 'alltheplaces') t ON t.source_id = r.atp_link;
    -- Every file is in one order, so a rebuild from the same rows folds them the same way.
    COPY (SELECT house_zip AS block, ${blockColumns} FROM keyed WHERE house_zip IN (
        SELECT house_zip FROM keyed WHERE house_zip IS NOT NULL GROUP BY 1 HAVING count(*) > 1)
      ORDER BY block, rid) TO ${literal(tieFile('addresses'))} (FORMAT JSON);
    -- Listings with one house number in one square of about a kilometre, where a ZIP is missing or another one is given.
    COPY (SELECT house_here AS block, ${blockColumns} FROM keyed WHERE house_here IN (
        SELECT house_here FROM keyed WHERE house_here IS NOT NULL GROUP BY 1
        HAVING count(*) > 1 AND (count(DISTINCT zip5) > 1 OR bool_or(zip5 IS NULL)))
      ORDER BY block, rid) TO ${literal(tieFile('houses'))} (FORMAT JSON);
    COPY (SELECT phone_e164 AS block, ${blockColumns} FROM keyed WHERE phone_e164 IN (
        SELECT phone_e164 FROM keyed WHERE phone_e164 IS NOT NULL GROUP BY 1 HAVING count(*) > 1)
      ORDER BY block, rid) TO ${literal(tieFile('phones'))} (FORMAT JSON);
    COPY (SELECT * FROM (
      -- An Overture row and the AllThePlaces record it was taken from.
      SELECT 'atp_record' AS reason, ${side('o')} AS a, ${side('t')} AS b
      FROM keyed o JOIN keyed t ON t.source = 'alltheplaces' AND t.source_id = o.atp_link
      WHERE o.source <> 'alltheplaces' AND o.atp_link IS NOT NULL
      UNION ALL
      -- One NPI is one health care provider, one USDOT number one carrier.
      SELECT 'npi', ${side('a')}, ${side('b')} FROM keyed a JOIN keyed b ON a.tie_npi = b.tie_npi AND a.rid < b.rid
      UNION ALL
      SELECT 'usdot', ${side('a')}, ${side('b')} FROM keyed a JOIN keyed b ON a.tie_usdot = b.tie_usdot AND a.rid < b.rid
      ) ORDER BY reason, a.rid, b.rid
    ) TO ${literal(tieFile('records'))} (FORMAT JSON);
    -- One EIN or Washington UBI is one company, with as many places as it has.
    COPY (
      SELECT 'ein:' || tie_ein AS block, 'ein' AS reason, ${blockColumns} FROM keyed WHERE tie_ein IN (
        SELECT tie_ein FROM keyed WHERE tie_ein IS NOT NULL GROUP BY 1 HAVING count(*) BETWEEN 2 AND 50)
      UNION ALL
      SELECT 'ubi:' || tie_ubi, 'ubi', ${blockColumns} FROM keyed WHERE tie_ubi IN (
        SELECT tie_ubi FROM keyed WHERE tie_ubi IS NOT NULL GROUP BY 1 HAVING count(*) BETWEEN 2 AND 50)
      ORDER BY block, rid
    ) TO ${literal(tieFile('companies'))} (FORMAT JSON);
  `);
  let foldStarted = Date.now();
  const tieCounts = await foldBlocks({
    addressesFile: tieFile('addresses'), housesFile: tieFile('houses'), phonesFile: tieFile('phones'),
    recordsFile: tieFile('records'), companiesFile: tieFile('companies'),
    outFile: tiesFile, atHomeFile: tieFile('at-home'), size: rowsOf(await run('SELECT max(rid) AS n FROM rows'))[0].n,
  });
  log(`tie: ${JSON.stringify(tieCounts)} in ${Math.round((Date.now() - foldStarted) / 1000)} s`);
  await run(`
    ALTER TABLE rows ADD COLUMN at_home BOOLEAN DEFAULT FALSE;
    UPDATE rows SET at_home = TRUE
      WHERE rid IN (SELECT rid FROM read_json(${literal(tieFile('at-home'))}, format='newline_delimited', columns={rid: 'BIGINT'}));
  `);
  for (const name of ['addresses', 'houses', 'phones', 'records', 'companies', 'at-home']) fs.rmSync(tieFile(name), { force: true });

  // 4. One row per business (docs/product/business-catalog-v2/04-build-plan-and-step-specs.md Step 1):
  //    - Display fields keep rich taxonomy first (non-frozen Overture > Foursquare > frozen Overture Microsoft >
  //      AllThePlaces > registries), while address selection uses freshness-aware `addr_prio`:
  //      complete brand store finders (AllThePlaces) > fresh Overture/Foursquare > frozen Overture Microsoft
  //      (version <= 2025-10-20) and stale Foursquare (>18 months), breaking ties inside a tier by 180-day recency
  //      bucket, then confidence, then skey.
  //    - `source_date` comes from the winning address row (never inflated by a tied registry row's fetch date).
  //    - Closed status propagates whenever a place listing's closed signal is at least as recent as any open place row.
  //    - Place phones stay separate from registry phones so registry-only phones always stay masked in /find.
  //    - Untied rows stream straight into `grouped`, `rows` is dropped before grouping, and tied groups aggregate in
  //      16 deterministic buckets so DuckDB stays well under the runner's 10 GB memory limit on 35M+ rows.
  const frozenMsftExpr = `coalesce(
    r.source = 'overture'
    AND lower(coalesce(r.ovt_dataset, '')) = 'microsoft'
    AND coalesce(try_cast(substr(r.ovt_version, 1, 10) AS DATE), r.source_date) <= DATE '2025-10-20'
    AND coalesce(r.address_status, '') <> 'wdc_verified',
    FALSE
  )`;
  const realStreetExpr = `coalesce(
    ${houseNumberSql('r.street', 'r.state')} IS NOT NULL
    AND NOT regexp_matches(lower(r.street), '\\b(p\\.?\\s*o\\.?\\s*box|post office box)\\b'),
    FALSE
  )`;
  // The address of a shop on its chain's own store list: nobody's home, whatever a record's address or the kind of a
  // listing there suggests ("Walmart House Cleaning Services"). Not an agent's or an adviser's office, and not where the
  // county has a home.
  const storeHouseExpr = `CASE WHEN (r.source = 'alltheplaces' OR r.ovt_dataset IS NOT DISTINCT FROM 'AllThePlaces') AND r.brand_wikidata IS NOT NULL
      AND NOT r.home_like_kind AND NOT r.is_practitioner AND coalesce(r.category, '') NOT LIKE 'office=%'
      AND coalesce(r.nad_use, '') <> 'residential' AND ${realStreetExpr} AND r.zip5 IS NOT NULL
    THEN ltrim(${houseNumberSql('r.street', 'r.state')}, '0') || '|' || r.zip5 END`;
  const untold = (when, columns) => columns.map((c) => `CASE WHEN NOT base.${when} THEN base.${c} END AS ${c}`).join(', ');
  foldStarted = Date.now();
  await run(`
    CREATE TABLE ties AS SELECT * FROM read_json(${literal(tiesFile)}, format='newline_delimited',
      columns={rid: 'BIGINT', g: 'BIGINT', reason: 'VARCHAR'});
  `);
  await run(`CREATE TABLE parts AS ${partsOfPlacesSql()};`, { threads: 2 });
  await permitPins.groups();
  await run(`
    CREATE TABLE grouped AS
      SELECT r.rid AS g, 1::BIGINT AS members, r.skey AS min_skey, [r.skey] AS skeys, r.source, r.name, r.brand,
        r.category AS category_code, r.categories,
        {street: r.street, city: r.city, state: r.state, zip5: r.zip5, postcode: r.postcode, lat: r.lat, lng: r.lng,
         source_date: r.source_date, is_frozen_msft: ${frozenMsftExpr},
         ovt_dataset: r.ovt_dataset, ovt_version: r.ovt_version,
         address_status: r.address_status, pin_drift_m: r.pin_drift_m} AS addr,
        CASE WHEN r.is_place THEN r.phone_e164 END AS place_phone_e164,
        CASE WHEN NOT r.is_place THEN r.phone_e164 END AS reg_phone_e164,
        CASE WHEN r.website_domain IS NOT NULL THEN r.website END AS owned_website, r.website AS any_website,
        r.website_domain, r.socials, r.emails, r.hours_json, r.store_url, r.open_status, r.confidence, r.source_date,
        (r.home_like_kind OR r.at_home) AS home_like_kind,
        (r.at_home OR (r.home_like_kind AND NOT r.home_like_by_address)) AS home_like_sure,
        (NOT r.is_place AND r.home_like_kind AND NOT r.home_like_by_address) AS home_like_licence,
        list_filter([${storeHouseExpr}], lambda h: h IS NOT NULL) AS store_houses,
        r.not_commercial_kind, r.is_practitioner,
        r.is_place AS has_place_listing, r.is_individual, r.individual_credential,
        CASE WHEN NOT r.is_place THEN r.source END AS reg_source,
        CASE WHEN NOT r.is_place THEN r.source_id END AS reg_source_id,
        r.reg_kind, r.reg_status, r.reg_since, r.reg_licence, r.reg_identifiers_json, r.reg_facts_json,
        r.numbers,
        NULL::VARCHAR AS tie,
        CASE WHEN r.source = 'overture' THEN r.source_id END AS overture_id,
        CASE WHEN r.source = 'foursquare' THEN r.source_id END AS fsq_id,
        CASE WHEN r.source = 'alltheplaces' THEN r.source_id END AS atp_id
      FROM rows r ANTI JOIN ties t USING (rid);
    CREATE TABLE tied_rows AS
      SELECT base.* EXCLUDE (rank)
          -- A part of the place has a kind and hours of its own and may close alone. A guest, somebody else's cash
          -- machine, has its own brand, phone and website too.
          REPLACE (${untold('is_part', ['category', 'hours_json', 'open_status'])},
                   ${untold('is_guest', ['brand', 'phone_e164', 'website', 'website_domain', 'store_url', 'socials', 'emails'])}),
        -- A part's row comes after every other listing's and before every record's.
        {p: CASE WHEN base.is_part THEN 9 + base.rank / 40 ELSE base.rank END, k: base.skey} AS prio,
        {pl: base.is_place,
         hs: base.has_real_street,
         l: base.lat IS NOT NULL AND base.lng IS NOT NULL,
         valid: CASE
           WHEN base.address_status IN ('verified', 'pin_corrected', 'wdc_verified') THEN 2
           WHEN base.address_status IS NULL THEN 1
           ELSE 0
         END,
         tier: CASE
           WHEN base.source = 'alltheplaces' AND base.has_real_street AND base.lat IS NOT NULL AND base.lng IS NOT NULL
                AND base.city IS NOT NULL AND base.state IS NOT NULL AND base.zip5 IS NOT NULL THEN 40
           WHEN base.source = 'overture' AND NOT base.is_frozen_msft THEN 30
           WHEN base.source = 'foursquare'
                AND (base.source_date IS NULL OR base.source_date >= DATE ${literal(today)} - INTERVAL 548 DAY) THEN 30
           WHEN base.source = 'alltheplaces' THEN 25
           WHEN base.source = 'overture' AND base.is_frozen_msft THEN 15
           WHEN base.source = 'foursquare' THEN 15
           ELSE (${REGISTRY_PRIO_SQL.replace(/\br\.source\b/g, 'base.source')})
         END,
         recency: CASE
           WHEN base.source_date IS NULL THEN 0
           ELSE CAST(floor(date_diff('day', DATE '2000-01-01', base.source_date) / 180.0) AS INTEGER)
         END,
         conf: coalesce(base.confidence, 0.8),
         k: base.skey} AS addr_prio,
        {pl: base.is_place,
         d: coalesce(base.source_date, DATE '1900-01-01'),
         p: (CASE WHEN base.is_frozen_msft THEN 18 ELSE (${REGISTRY_PRIO_SQL.replace(/\br\.source\b/g, 'base.source')}) END)
            + coalesce(base.confidence, 0.8),
         k: base.skey} AS status_prio
      FROM (
        SELECT t.g, t.reason, r.*,
          ${frozenMsftExpr} AS is_frozen_msft,
          ${realStreetExpr} AS has_real_street,
          ${storeHouseExpr} AS store_house,
          p.rid IS NOT NULL AS is_part, coalesce(p.guest, FALSE) AS is_guest,
          (CASE WHEN is_frozen_msft THEN 18 ELSE (${REGISTRY_PRIO_SQL}) END) + coalesce(r.confidence, 0.8)
            + CASE WHEN r.street IS NOT NULL THEN 0.01 ELSE 0 END AS rank
        FROM rows r JOIN ties t USING (rid) LEFT JOIN parts p USING (rid)
      ) base;
    DROP VIEW keyed; DROP TABLE ties; DROP TABLE parts; DROP TABLE rows;
  `, { threads: 2 });
  const GROUP_BUCKETS = 16;
  for (let bucket = 0; bucket < GROUP_BUCKETS; bucket += 1) {
    await run(`
      INSERT INTO grouped BY NAME
      SELECT r.g,
        count(*) AS members,
        min(r.skey) AS min_skey,
        list(r.skey ORDER BY r.prio DESC) AS skeys,
        arg_max(r.source, r.prio) AS source,
        arg_max(r.name, r.prio) AS name,
        arg_max(r.brand, r.prio) AS brand,
        arg_max(r.category, r.prio) AS category_code,
        list_distinct(flatten(list(r.categories ORDER BY r.prio DESC))) AS categories,
        arg_max({street: r.street, city: r.city, state: r.state, zip5: r.zip5, postcode: r.postcode,
                 lat: r.lat, lng: r.lng, source_date: r.source_date, is_frozen_msft: r.is_frozen_msft,
                 ovt_dataset: r.ovt_dataset, ovt_version: r.ovt_version,
                 address_status: r.address_status, pin_drift_m: r.pin_drift_m},
                r.addr_prio) AS addr,
        arg_max(r.phone_e164, r.prio) FILTER (WHERE r.is_place) AS place_phone_e164,
        arg_max(r.phone_e164, r.prio) FILTER (WHERE NOT r.is_place) AS reg_phone_e164,
        arg_max(r.website, r.prio) FILTER (WHERE r.website_domain IS NOT NULL) AS owned_website,
        arg_max(r.website, r.prio) AS any_website,
        arg_max(r.website_domain, r.prio) AS website_domain,
        list_distinct(flatten(list(r.socials))) AS socials,
        list_distinct(flatten(list(r.emails))) AS emails,
        arg_max(r.hours_json, r.prio) AS hours_json,
        arg_max(r.store_url, r.prio) AS store_url,
        CASE
          WHEN max(r.source_date) FILTER (WHERE r.is_place AND r.open_status = 'closed') IS NOT NULL
            AND (
              max(r.source_date) FILTER (WHERE r.is_place AND r.open_status = 'open') IS NULL
              OR max(r.source_date) FILTER (WHERE r.is_place AND r.open_status = 'closed')
                 >= max(r.source_date) FILTER (WHERE r.is_place AND r.open_status = 'open')
            )
            THEN 'closed'
          WHEN bool_or(r.is_place AND r.open_status = 'closed')
            AND NOT bool_or(r.is_place AND r.open_status = 'open')
            THEN 'closed'
          ELSE arg_max(r.open_status, r.status_prio)
        END AS open_status,
        max(r.confidence) AS confidence,
        coalesce(max(r.source_date) FILTER (WHERE r.is_place), max(r.source_date)) AS source_date,
        bool_or(r.home_like_kind OR r.at_home) AS home_like_kind,
        -- By a licence or by what the business does, not only by a record's address.
        bool_or(r.at_home OR (r.home_like_kind AND NOT r.home_like_by_address)) AS home_like_sure,
        bool_or(NOT r.is_place AND r.home_like_kind AND NOT r.home_like_by_address) AS home_like_licence,
        coalesce(list_distinct(list(r.store_house) FILTER (WHERE r.store_house IS NOT NULL)), []) AS store_houses,
        nullif(arg_max(coalesce(r.not_commercial_kind, ''), r.prio), '') AS not_commercial_kind,
        arg_max(r.is_practitioner, r.prio) AS is_practitioner,
        bool_or(r.is_place) AS has_place_listing,
        (NOT bool_or(r.is_place) AND bool_and(r.is_individual)) AS is_individual,
        (NOT bool_or(r.is_place) AND bool_and(r.individual_credential)) AS individual_credential,
        arg_max(r.source, r.prio) FILTER (WHERE NOT r.is_place) AS reg_source,
        arg_max(r.source_id, r.prio) FILTER (WHERE NOT r.is_place) AS reg_source_id,
        arg_max(r.reg_kind, r.prio) FILTER (WHERE NOT r.is_place) AS reg_kind,
        arg_max(r.reg_status, r.prio) FILTER (WHERE NOT r.is_place) AS reg_status,
        arg_max(r.reg_since, r.prio) FILTER (WHERE NOT r.is_place) AS reg_since,
        arg_max(r.reg_licence, r.prio) FILTER (WHERE NOT r.is_place) AS reg_licence,
        arg_max(r.reg_identifiers_json, r.prio) FILTER (WHERE NOT r.is_place) AS reg_identifiers_json,
        arg_max(r.reg_facts_json, r.prio) FILTER (WHERE NOT r.is_place) AS reg_facts_json,
        list_distinct(flatten(list(r.numbers))) AS numbers,
        min(r.reason) AS tie,
        arg_max(r.source_id, r.prio) FILTER (WHERE r.source = 'overture') AS overture_id,
        arg_max(r.source_id, r.prio) FILTER (WHERE r.source = 'foursquare') AS fsq_id,
        arg_max(r.source_id, r.prio) FILTER (WHERE r.source = 'alltheplaces') AS atp_id
      FROM tied_rows r WHERE (r.g % ${GROUP_BUCKETS}) = ${bucket} GROUP BY r.g;
    `, { threads: 2 });
  }
  await run('DROP TABLE tied_rows;');
  fs.rmSync(tiesFile, { force: true });
  log(`businesses grouped in ${Math.round((Date.now() - foldStarted) / 1000)} s`);

  // 5. Privacy (07-data-design.md section 8 + Wave 1):
  //    - Home-like, PO box, individual or no-house-number rows never show a street, nor do listings that are only a
  //      person's name.
  //    - Unclaimed registry-only businesses and individuals get NO map coordinates (never on the map).
  //    - Home-like place listings move their point to the middle of their ZIP's storefronts.
  //    - Registry-only phones are flagged (phone_is_registry) so /find masks them and fillBlanks never publishes them.
  //    - Emails stay in businesses.parquet, never in the search file; private_people is never stored at all.
  await permitPins.onlyPeople();
  await step('listings: shaped', `
    CREATE VIEW shaped AS SELECT g.* EXCLUDE (source_date),
      coalesce(addr.source_date, g.source_date) AS source_date,
      addr.is_frozen_msft AS addr_frozen_msft,
      addr.ovt_dataset AS addr_ovt_dataset,
      addr.ovt_version AS addr_ovt_version,
      addr.address_status AS address_status_raw,
      addr.pin_drift_m AS pin_drift_m,
      addr.street AS street_raw, addr.state AS state, addr.zip5 AS zipcode,
      -- "Seattle, WA" is the town Seattle.
      CASE WHEN ends_with(upper(addr.city), ' ' || addr.state) THEN nullif(rtrim(left(addr.city, length(addr.city) - 3), ', '), '')
        ELSE addr.city END AS city,
      addr.lat AS lat_raw, addr.lng AS lng_raw,
      coalesce(place_phone_e164, reg_phone_e164) AS phone_e164,
      (place_phone_e164 IS NULL AND reg_phone_e164 IS NOT NULL) AS phone_is_registry,
      CASE WHEN place_phone_e164 IS NOT NULL AND reg_phone_e164 IS NOT NULL THEN reg_phone_e164 ELSE NULL END AS extra_reg_phone_e164,
      (is_individual
        OR o.listing IS NOT NULL
        OR addr.street IS NULL
        OR ${houseNumberSql('addr.street', 'addr.state')} IS NULL
        OR regexp_matches(lower(addr.street), '\\b(p\\.?\\s*o\\.?\\s*box|post office box)\\b')) AS no_street_to_show,
      -- The chain's own list has a store at this very address. Only a contractor's or a person's licence there hides it.
      (home_like_kind AND NOT home_like_licence AND coalesce(list_contains(store_houses,
        ltrim(${houseNumberSql('addr.street', 'addr.state')}, '0') || '|' || addr.zip5), FALSE)) AS on_store_list,
      (no_street_to_show OR (home_like_kind AND NOT on_store_list)) AS home_like,
      -- Hidden only by such a guess. A permit for a storefront at the address can still show it (step 5.5).
      (has_place_listing AND NOT no_street_to_show AND home_like_kind AND NOT home_like_sure AND NOT on_store_list) AS home_like_guessed
      FROM grouped g LEFT JOIN only_people o ON o.listing = g.g;
    CREATE TABLE zip_middle AS SELECT zipcode, median(lat_raw) AS lat, median(lng_raw) AS lng
      FROM shaped WHERE has_place_listing AND zipcode IS NOT NULL AND lat_raw IS NOT NULL AND NOT home_like GROUP BY 1;
    -- Within the state: 967 is Hawaii's and American Samoa's.
    CREATE TABLE zip3_middle AS SELECT state, substr(zipcode, 1, 3) AS zip3, median(lat_raw) AS lat, median(lng_raw) AS lng
      FROM shaped WHERE has_place_listing AND zipcode IS NOT NULL AND lat_raw IS NOT NULL AND NOT home_like GROUP BY 1, 2;
    CREATE TABLE shown AS SELECT s.*,
      CASE WHEN s.home_like OR s.is_individual THEN NULL ELSE s.street_raw END AS street,
      CASE WHEN NOT s.has_place_listing OR s.home_like OR s.is_individual THEN NULL ELSE s.address_status_raw END AS address_status,
      CASE WHEN NOT s.has_place_listing OR s.is_individual THEN NULL
           WHEN s.home_like THEN coalesce(z.lat, z3.lat)
           ELSE s.lat_raw END AS lat,
      CASE WHEN NOT s.has_place_listing OR s.is_individual THEN NULL
           WHEN s.home_like THEN coalesce(z.lng, z3.lng)
           ELSE s.lng_raw END AS lng
      FROM shaped s LEFT JOIN zip_middle z USING (zipcode) LEFT JOIN zip3_middle z3 ON z3.zip3 = substr(s.zipcode, 1, 3) AND z3.state = s.state;
    DROP VIEW shaped; DROP TABLE grouped; DROP TABLE only_people;
  `);

  // 5.5. Public permits (Step 5): the storefronts no listing has, the only registry records with a point, and the
  //      listings whose address only a guess hides, where a permit shows it is a shop's.
  const storefronts = await permitPins.pin();
  const frozenMsftCount = rowsOf(await run('SELECT count(*) FILTER (WHERE addr_frozen_msft)::BIGINT AS n FROM shown'))[0].n;

  // 6. Pantopus ids (07-data-design.md 9.2).
  const previous = findPrevious(opts);
  if (previous) log(`comparing with the build in ${path.relative(opts.out, previous.dir) || previous.dir}`);
  const prevIds = previous && previous.ids ? `read_parquet(${literal(previous.ids)})`
    : '(SELECT NULL::VARCHAR AS source_key, NULL::VARCHAR AS pantopus_id, NULL::VARCHAR AS first_seen, NULL::VARCHAR AS last_seen, NULL::VARCHAR AS was_pantopus_id WHERE false)';
  const prevMonth = previous ? previous.report.month : null;
  // Which ids were in the last build itself. A month can have several builds, so the month an id was last seen in doesn't
  // say; a list from before the `live` column has no other build of its month behind it.
  const knowsLive = previous?.ids && rowsOf(await run(`SELECT count(*) AS n FROM (DESCRIBE SELECT * FROM ${prevIds}) WHERE column_name = 'live'`))[0].n > 0;
  const wasLive = knowsLive ? 'live' : `(last_seen = ${literal(prevMonth || '')} AND source_key NOT LIKE 'biz:%')`;
  await step('ids: given', `
    CREATE TABLE prev_ids AS SELECT source_key, pantopus_id, first_seen, last_seen, was_pantopus_id, ${wasLive} AS live FROM ${prevIds};
    CREATE TABLE keys AS SELECT g, min_skey, unnest(skeys) AS skey FROM shown;
    CREATE TABLE cand AS SELECT k.g, any_value(k.min_skey) AS min_skey, p.pantopus_id AS pid, count(*) AS n,
        min(p.first_seen) AS fs
      FROM keys k JOIN prev_ids p ON p.source_key = k.skey GROUP BY k.g, p.pantopus_id;
    CREATE TABLE won AS SELECT g, pid, n, fs FROM (
      SELECT *, row_number() OVER (PARTITION BY pid ORDER BY n DESC, min_skey) AS r FROM cand) WHERE r = 1;
    DROP TABLE cand;
    CREATE TABLE kept_pid AS SELECT g, first(pid ORDER BY fs, pid) AS pid FROM won GROUP BY g;
    CREATE TABLE taken AS SELECT DISTINCT pantopus_id AS pid FROM prev_ids;
    -- A part that came off a business gets an id of its own. It carries the time of the build before, since a month can
    -- have several builds and the same business can come apart in two of them.
    CREATE TABLE gid AS SELECT s.g, coalesce(k.pid, CASE WHEN t.pid IS NULL THEN m.mint
        ELSE 'biz_' || substr(md5(s.min_skey || '|' || ${literal(`${opts.month}|split|${previous?.report.built_at || ''}`)}), 1, 20) END) AS pantopus_id
      FROM (SELECT g, min_skey FROM shown) s
      LEFT JOIN kept_pid k USING (g)
      CROSS JOIN LATERAL (SELECT 'biz_' || substr(md5(s.min_skey || '|' || ${literal(opts.month)}), 1, 20) AS mint) m
      LEFT JOIN taken t ON t.pid = m.mint;
    DROP TABLE kept_pid; DROP TABLE taken;
    CREATE TABLE new_alias AS SELECT w.pid AS old_id, gid.pantopus_id FROM won w JOIN gid USING (g)
      WHERE w.pid <> gid.pantopus_id;
    DROP TABLE won;
    CREATE TABLE alias AS
      SELECT old_id, pantopus_id FROM new_alias
      UNION
      SELECT substr(p.source_key, 5) AS old_id, coalesce(a.pantopus_id, p.pantopus_id) AS pantopus_id
        FROM prev_ids p LEFT JOIN new_alias a ON a.old_id = p.pantopus_id
        WHERE p.source_key LIKE 'biz:%';
    -- One large join at a time. With a last build to match, these joins together don't fit the runner's memory.
    CREATE TABLE key_ids AS SELECT k.skey, gid.pantopus_id FROM keys k JOIN gid USING (g);
    CREATE TABLE ids AS
      SELECT k.skey AS source_key, k.pantopus_id,
        coalesce(p.first_seen, ${literal(opts.month)}) AS first_seen, ${literal(opts.month)} AS last_seen,
        CASE WHEN p.pantopus_id IS DISTINCT FROM k.pantopus_id THEN p.pantopus_id END AS was_pantopus_id, TRUE AS live
        FROM key_ids k LEFT JOIN prev_ids p ON p.source_key = k.skey;
    INSERT INTO ids
      SELECT p.source_key, p.pantopus_id, p.first_seen, p.last_seen, p.was_pantopus_id, FALSE
        FROM prev_ids p ANTI JOIN key_ids k ON k.skey = p.source_key
        WHERE p.source_key NOT LIKE 'biz:%';
    INSERT INTO ids
      SELECT 'biz:' || old_id, pantopus_id, ${literal(opts.month)}, ${literal(opts.month)}, NULL, FALSE FROM alias;
    DROP TABLE key_ids;
  `, { threads: 2 });
  const idCounts = rowsOf(await step('ids: counted', `
    SELECT
      (SELECT count(DISTINCT pantopus_id) FROM prev_ids WHERE live) AS previous_live,
      (SELECT count(*) FROM (
        SELECT DISTINCT pantopus_id FROM prev_ids WHERE live
        EXCEPT SELECT pantopus_id FROM gid
        EXCEPT SELECT old_id FROM alias)) AS vanished,
      (SELECT count(*) FROM gid WHERE pantopus_id NOT IN (SELECT pantopus_id FROM prev_ids)) AS new_ids,
      (SELECT count(*) FROM new_alias) AS folded_ids,
      (SELECT count(*) - count(DISTINCT pantopus_id) FROM gid) AS duplicate_ids
  `, { threads: 2 }))[0];
  if (idCounts.duplicate_ids > 0) throw new Error(`${idCounts.duplicate_ids} businesses were given an id twice`);

  // 7. The build's files, honest counts, and Census coverage meter.
  const buildDir = path.join(opts.work, 'build');
  fs.mkdirSync(buildDir, { recursive: true });
  const label = categoryLabelSql('category_code');
  // Many sources write towns in capitals: a card shows the spelling most other listings of that town have.
  const oneCase = (city) => `(${city} = upper(${city}) OR ${city} = lower(${city}))`;
  const titleCaseSql = (text) => `array_to_string(list_transform(string_split(lower(${text}), ' '), lambda w: upper(w[1]) || w[2:]), ' ')`;
  // "10000 SE 82ND AVE", "10000 Se 82Nd Ave" and "10000 se 82nd ave" are all shown as "10000 SE 82nd Ave".
  const streetSql = (raw) => {
    // Some sources write an address over two lines.
    const street = `rtrim(regexp_replace(${raw}, '[\\s,]*(\\n|\\\\n)[\\s,]*', ', ', 'g'), ', ')`;
    const words = `array_to_string(list_transform(string_split(upper(trim(${street})), ' '), lambda w: CASE
      WHEN regexp_matches(w, '[0-9]|^([A-Z]\\.)+$') THEN w
      ELSE array_to_string(list_transform(string_split(w, '-'), lambda p: p[1] || lower(p[2:])), '-') END), ' ')`;
    const oneSpelling = [
      ...['Ne', 'Nw', 'Se', 'Sw', 'Us', 'Mlk'].map((w) => [`\\b${w}\\b`, w.toUpperCase()]),
      ...['st', 'nd', 'rd', 'th'].map((w) => [`([0-9])(?i:${w})\\b`, `\\1${w}`]),
      ['\\bSr ([0-9])', 'SR \\1'], ['\\s+', ' '],
    ];
    return oneSpelling.reduce((sql, [from, to]) => `regexp_replace(${sql}, '${from}', '${to}', 'g')`,
      `CASE WHEN ${oneCase(street)} THEN ${words} ELSE trim(${street}) END`);
  };
  await step('listings: written out in full', `
    CREATE TABLE towns AS SELECT state, upper(city) AS town, first(city ORDER BY n DESC, city) AS city
      FROM (SELECT state, city, count(*) AS n FROM shown WHERE has_place_listing AND city IS NOT NULL AND NOT ${oneCase('city')} GROUP BY ALL)
      GROUP BY ALL;
    CREATE TABLE final AS SELECT gid.pantopus_id, s.source, s.name, s.brand,
      CASE WHEN s.has_place_listing OR s.permit_key IS NOT NULL THEN ${label} ELSE s.category_code END AS category,
      s.category_code, s.categories,
      CASE WHEN s.has_place_listing OR s.permit_key IS NOT NULL THEN ${streetSql('s.street')} ELSE s.street END AS street,
      CASE WHEN ${oneCase('s.city')} THEN coalesce(t.city, ${titleCaseSql('s.city')}) WHEN s.permit_key IS NOT NULL THEN coalesce(t.city, s.city)
        ELSE s.city END AS city, s.state, s.zipcode, s.lat, s.lng,
      s.phone_e164, s.phone_is_registry, s.extra_reg_phone_e164,
      coalesce(s.owned_website, s.any_website) AS website, s.website_domain, s.socials,
      s.hours_json, s.store_url, s.open_status, s.confidence, s.source_date, s.home_like,
      s.address_status, s.permit_key, s.on_store_list, s.pin_drift_m, s.addr_frozen_msft, s.addr_ovt_dataset, s.addr_ovt_version,
      s.has_place_listing, s.is_individual, s.individual_credential,
      s.not_commercial_kind, s.is_practitioner,
      -- Why a live listing's address is worth reading its website for (backend/jobs/verifyFlaggedListings.js).
      CASE WHEN NOT s.has_place_listing OR s.is_individual OR s.home_like OR coalesce(s.open_status, 'open') = 'closed'
          OR s.not_commercial_kind IS NOT NULL THEN NULL
        WHEN s.address_status = 'unverified_street' THEN 'unverified_street'
        WHEN s.addr_frozen_msft THEN 'frozen_microsoft'
        WHEN s.address_status = 'pin_corrected' THEN 'pin_corrected' END AS flag_reason,
      s.reg_source, s.reg_source_id, s.reg_kind, s.reg_status, s.reg_since, s.reg_licence,
      s.reg_identifiers_json, s.reg_facts_json, s.numbers,
      s.overture_id, s.fsq_id, s.atp_id, s.skeys AS source_keys, s.members, s.tie,
      {street: s.street_raw, lat: s.lat_raw, lng: s.lng_raw, emails: s.emails} AS private
      FROM shown s JOIN gid USING (g) LEFT JOIN towns t ON t.state = s.state AND t.town = upper(s.city);
    DROP TABLE shown; DROP TABLE gid; DROP TABLE new_alias; DROP TABLE towns;
  `, { threads: 2 });
  await step('businesses.parquet', `
    COPY (SELECT * FROM final ORDER BY state, zipcode, pantopus_id) TO ${literal(path.join(buildDir, 'businesses.parquet'))} (FORMAT PARQUET, COMPRESSION ZSTD);
  `, { threads: 2 });
  await step('ids.parquet and flagged_addresses.parquet', `
    COPY (SELECT * FROM ids ORDER BY source_key) TO ${literal(path.join(buildDir, 'ids.parquet'))} (FORMAT PARQUET, COMPRESSION ZSTD);
    COPY (
      SELECT pantopus_id, name, state, city, zipcode, street, lat, lng, website, website_domain,
        source, addr_ovt_dataset AS ovt_dataset, addr_ovt_version AS ovt_version,
        CAST(source_date AS VARCHAR) AS source_date, address_status, flag_reason, pin_drift_m
      FROM final WHERE flag_reason IS NOT NULL
      ORDER BY state, zipcode, pantopus_id
    ) TO ${literal(path.join(buildDir, 'flagged_addresses.parquet'))} (FORMAT PARQUET, COMPRESSION ZSTD);
    DROP TABLE keys; DROP TABLE ids; DROP TABLE prev_ids;
  `, { threads: 2 });
  await step('listings: what each counts as', `
    CREATE TABLE final_classified AS
      WITH base AS (
        SELECT pantopus_id, state, city, zipcode, lat, lng,
          private.lat AS raw_lat, private.lng AS raw_lng,
          phone_e164, confidence, has_place_listing, reg_source, is_individual,
          (open_status = 'closed') AS is_closed,
          (coalesce(open_status, 'open') <> 'closed' AND not_commercial_kind IS NOT NULL) AS is_not_commercial,
          (coalesce(open_status, 'open') <> 'closed' AND not_commercial_kind IS NULL AND individual_credential) AS is_individual_credential,
          (coalesce(open_status, 'open') <> 'closed' AND not_commercial_kind IS NULL AND NOT individual_credential) AS is_live_business,
          not_commercial_kind,
          is_practitioner,
          ${streetKeySql('private.street', 'zipcode')} AS street_key
        FROM final
      ),
      ps_ranked AS (
        SELECT pantopus_id,
          row_number() OVER (
            PARTITION BY phone_e164, street_key
            ORDER BY CASE WHEN is_practitioner THEN 1 ELSE 0 END, coalesce(confidence, 0.8) DESC, pantopus_id
          ) AS ps_rank
        FROM base
        WHERE is_live_business AND phone_e164 IS NOT NULL AND street_key IS NOT NULL
      )
      SELECT b.state, b.city, b.zipcode, b.lat, b.lng, b.raw_lat, b.raw_lng,
        b.has_place_listing, b.reg_source, b.is_individual,
        b.is_closed, b.is_not_commercial, b.is_individual_credential, b.is_live_business,
        b.not_commercial_kind, b.is_practitioner,
        (coalesce(r.ps_rank, 1) > 1) AS is_shared_ps_extra,
        (coalesce(r.ps_rank, 1) > 1 AND b.is_practitioner) AS is_extra_practitioner
      FROM base b LEFT JOIN ps_ranked r USING (pantopus_id);
  `, { threads: 2 });
  const counts = rowsOf(await step('listings: counted', `
    SELECT count(*) AS businesses, count(*) FILTER (WHERE home_like) AS home_like,
      count(*) FILTER (WHERE hours_json IS NOT NULL) AS with_hours, count(*) FILTER (WHERE phone_e164 IS NOT NULL) AS with_phone,
      count(*) FILTER (WHERE website_domain IS NOT NULL) AS with_domain, count(*) FILTER (WHERE open_status = 'closed') AS closed,
      count(*) FILTER (WHERE members > 1) AS folded, sum(members) AS source_rows,
      count(*) FILTER (WHERE confidence < 0.5) AS low_confidence, count(*) FILTER (WHERE lat IS NULL) AS no_point,
      count(*) FILTER (WHERE home_like AND lat = private.lat AND lng = private.lng) AS home_like_on_own_point,
      count(*) FILTER (WHERE has_place_listing) AS with_place_listing,
      count(*) FILTER (WHERE NOT has_place_listing) AS registry_only,
      count(*) FILTER (WHERE permit_key IS NOT NULL AND NOT has_place_listing) AS storefronts_from_permits,
      count(*) FILTER (WHERE permit_key IS NOT NULL AND has_place_listing) AS listings_shown_by_permit,
      count(*) FILTER (WHERE on_store_list AND NOT home_like) AS listings_shown_by_store_list,
      count(*) FILTER (WHERE permit_key IS NOT NULL AND (is_individual OR home_like OR street IS NULL OR not_commercial_kind IS NOT NULL
        OR (NOT has_place_listing AND (lat IS NULL OR (phone_e164 IS NOT NULL AND NOT phone_is_registry))))) AS storefronts_breaking_a_rule,
      count(*) FILTER (WHERE permit_key IS NULL AND NOT has_place_listing AND lat IS NOT NULL) AS registry_only_with_point,
      count(*) FILTER (WHERE reg_source IS NOT NULL) AS with_registry_record,
      count(*) FILTER (WHERE has_place_listing AND reg_source IS NOT NULL) AS tied_place_and_registry,
      count(*) FILTER (WHERE is_individual) AS individuals,
      count(*) FILTER (WHERE has_place_listing AND address_status = 'verified') AS addr_verified,
      count(*) FILTER (WHERE has_place_listing AND address_status = 'pin_corrected') AS addr_pin_corrected,
      count(*) FILTER (WHERE has_place_listing AND address_status = 'wdc_verified') AS addr_wdc_verified,
      count(*) FILTER (WHERE has_place_listing AND address_status = 'unverified_street') AS addr_unverified_street,
      count(flag_reason) AS flagged_addresses
    FROM final`))[0];
  if (counts.storefronts_breaking_a_rule > 0 || counts.registry_only_with_point > 0) {
    throw new Error(`${counts.storefronts_breaking_a_rule} storefronts from permits break a rule, ${counts.registry_only_with_point} other registry records have a point`);
  }
  const honest = rowsOf(await run(`
    SELECT
      count(*) FILTER (WHERE is_live_business)::BIGINT AS live_businesses,
      count(*) FILTER (WHERE is_live_business AND has_place_listing)::BIGINT AS live_with_place_listing,
      count(*) FILTER (WHERE is_live_business AND NOT has_place_listing)::BIGINT AS live_registry_only,
      count(*) FILTER (WHERE is_live_business AND NOT is_extra_practitioner)::BIGINT AS live_businesses_excluding_practitioners,
      count(*) FILTER (WHERE is_live_business AND NOT is_shared_ps_extra)::BIGINT AS distinct_commercial_locations,
      count(*) FILTER (WHERE is_not_commercial)::BIGINT AS not_commercial,
      count(*) FILTER (WHERE is_individual_credential)::BIGINT AS individual_credentials,
      count(*) FILTER (WHERE is_extra_practitioner)::BIGINT AS practitioner_listings,
      count(*) FILTER (WHERE is_shared_ps_extra)::BIGINT AS shared_phone_street_extra
    FROM final_classified`))[0];
  const notCommercialByKind = Object.fromEntries(rowsOf(await run(`
    SELECT not_commercial_kind AS kind, count(*)::BIGINT AS n
    FROM final_classified WHERE is_not_commercial GROUP BY 1 ORDER BY 2 DESC, 1`))
    .map((r) => [r.kind, r.n]));
  const byState = Object.fromEntries(rowsOf(await run('SELECT coalesce(state, \'none\') AS state, count(*) AS n FROM final GROUP BY 1 ORDER BY 1'))
    .map((r) => [r.state, r.n]));
  const coverage = await census.computeCoverage({ run, paths: censusPaths, states: opts.states, workDir: opts.work, log });
  await run('DROP TABLE final_classified;');
  log(`honest counts: ${counts.businesses} total listings = ${honest.live_businesses} live businesses (${honest.live_with_place_listing} place + ${honest.live_registry_only} registry-only; ${counts.tied_place_and_registry} tied place+registry) + ${counts.closed} closed + ${honest.not_commercial} not-commercial (${JSON.stringify(notCommercialByKind)}) + ${honest.individual_credentials} individual credentials; ${honest.practitioner_listings} practitioner listings sharing phone+street`);
  const report = {
    month: opts.month,
    built_at: new Date().toISOString(),
    scope,
    rules: RULES,
    sources: {
      overture: { release: ovt.release, file: `raw/overture/${ovt.date}/${path.basename(ovt.file)}` },
      alltheplaces: atp ? { run: atp.run, file: `raw/alltheplaces/${atp.date}/${path.basename(atp.file)}`, ...(atp.counts ? { read: atp.counts } : {}), ...(atp.kept ? { kept: atp.kept } : {}) } : null,
      foursquare: fsq ? { date: fsq.date, file: `raw/foursquare/${fsq.date}/${path.basename(fsq.file)}` } : null,
      registries: Object.fromEntries(regList.map((r) => [r.key, {
        date: r.date, file: `raw/${r.key}/${r.date}/${path.basename(r.raw || r.file)}`,
        ...(r.rows != null ? { rows: r.rows, individuals: r.individuals } : {}),
        ...(r.kept_because ? { kept_because: r.kept_because } : {}),
        ...(r.as_of ? { as_of: r.as_of } : {}),
      }])),
      registries_left_out: registriesLeftOut,
      census: { year: census.YEAR },
    },
    counts: {
      ...counts,
      frozen_microsoft_addresses: frozenMsftCount,
      address_validation: {
        enabled: addrVal.enabled,
        states_validated: addrVal.states_validated,
        verified: counts.addr_verified,
        pin_corrected: counts.addr_pin_corrected,
        wdc_verified: counts.addr_wdc_verified,
        unverified_street: counts.addr_unverified_street,
        flagged_exported: counts.flagged_addresses,
      },
      wdc_repair: wdcRepair,
      storefronts,
      total_listings: counts.businesses,
      ...honest,
      not_commercial_by_kind: notCommercialByKind,
      by_state: byState,
      by_source: Object.fromEntries(kept.map((r) => [r.source, r.n])),
      loaded_by_source: Object.fromEntries(loaded.map((r) => [r.source, r.n])),
      not_business: notBusiness,
    },
    coverage,
    ties: { rule: TIE_RULE, ...tieCounts },
    ids: idCounts,
  };

  // 8. The checks (lib/checks.cjs).
  const checks = checkBuild(report, previous ? previous.report : null);
  report.checks = { ...checks, accepted: !checks.passed && opts.acceptChanges };
  const publishable = checks.passed || opts.acceptChanges;
  if (!checks.passed) {
    for (const reason of checks.refused) log(`REFUSED: ${reason}`);
    if (opts.acceptChanges) log('Publishing anyway: --accept-changes');
  }

  // 9. The search files (schema v2): catalog.sqlite for what the map can show (place listings, and the storefronts pinned
  //    from permits) + optional registries.sqlite for the other registry-only businesses and individual credentials, so
  //    each file stays well under the 14 GB swap ceiling.
  const sqliteFile = path.join(opts.work, 'catalog.sqlite');
  const stageFile = path.join(opts.work, 'stage.sqlite');
  const inCatalog = '(has_place_listing OR permit_key IS NOT NULL)';
  const placeRowCount = Number(counts.with_place_listing || 0) + Number(counts.storefronts_from_permits || 0);
  const regRowCount = Number(counts.registry_only || 0) - Number(counts.storefronts_from_permits || 0);
  const hasRegistryOnly = regRowCount > 0;
  const regSqliteFile = hasRegistryOnly ? path.join(opts.work, 'registries.sqlite') : null;
  const regStageFile = hasRegistryOnly ? path.join(opts.work, 'stage-reg.sqlite') : null;
  createSearchFile(sqliteFile, stageFile);
  if (hasRegistryOnly) createSearchFile(regSqliteFile, regStageFile);
  const fill = Date.now();
  const extraBrand = "CASE WHEN brand IS NOT NULL AND instr(lower(name), lower(brand)) = 0 THEN brand ELSE '' END";
  const nameFold = `' ' || ${foldSql(`name || ' ' || ${extraBrand} || ' ' || coalesce(category, '')`)} || ' '`;
  const gh = geohash6Sql('lat', 'lng');
  const defaultKindExpr = caseSql('reg_source', DEFAULT_REG_KIND);
  const defaultStatusExpr = caseSql('reg_source', DEFAULT_REG_STATUS);
  const defaultCatExpr = caseSql('source', DEFAULT_REG_CATEGORY);
  const cleanWebsite = cleanWebsiteSql('website', 'website_domain');
  const compactSocials = compactSocialsSql('socials');
  await step('search file: rows numbered', `
    CREATE TABLE numbered AS SELECT
      row_number() OVER (PARTITION BY ${inCatalog} ORDER BY geohash6, state, pantopus_id) AS rid, *
      FROM (SELECT *, ${gh} AS geohash6 FROM final);
    DROP TABLE final;
  `, { threads: 2 });
  report.known_companies = await knownNames({ run, workDir: opts.work, inCatalogSql: inCatalog, log });
  const exportPartSql = (dbPath, stPath, whereClause) => `INSTALL sqlite; LOAD sqlite;
    ATTACH ${literal(dbPath)} AS cat (TYPE sqlite);
    ATTACH ${literal(stPath)} AS stage (TYPE sqlite);
    INSERT INTO cat.places SELECT rid, pantopus_id, overture_id, fsq_id, atp_id, source, name,
      CASE WHEN ${inCatalog} AND NOT is_individual THEN ${nameFold} ELSE NULL END,
      brand,
      CASE WHEN NOT ${inCatalog} AND category IS NOT DISTINCT FROM (${defaultCatExpr}) THEN NULL ELSE category END,
      CASE WHEN len(categories) > 1 THEN to_json(categories)::VARCHAR ELSE NULL END,
      street, city, state, zipcode, round(lat, 6), round(lng, 6), geohash6,
      phone_e164,
      ${cleanWebsite},
      website_domain,
      ${compactSocials},
      hours_json,
      CASE WHEN store_url IS DISTINCT FROM website THEN nullif(trim(store_url), '') END,
      CASE WHEN NOT has_place_listing AND open_status = 'open' THEN NULL ELSE open_status END,
      round(confidence, 3),
      CASE WHEN NOT ${inCatalog} OR CAST(source_date AS VARCHAR) = ${literal(report.built_at.slice(0, 10))} THEN NULL ELSE CAST(source_date AS VARCHAR) END,
      CASE WHEN home_like THEN 1 ELSE 0 END,
      CASE WHEN has_place_listing THEN 1 ELSE 0 END,
      CASE WHEN is_individual THEN 1 ELSE 0 END,
      CASE WHEN phone_is_registry THEN 1 ELSE 0 END,
      -- The business map's group (lib/sqlite.cjs fills it): none for a row never on the map.
      CASE WHEN NOT ${inCatalog} OR is_individual OR not_commercial_kind IS NOT NULL THEN NULL ELSE '' END,
      address_status, permit_key, flag_reason
      FROM numbered WHERE ${whereClause} ORDER BY rid;
    INSERT INTO cat.registry_meta SELECT rid,
      CASE WHEN NOT has_place_listing THEN NULL ELSE reg_source END,
      reg_source_id,
      CASE WHEN reg_kind IS NOT DISTINCT FROM (${defaultKindExpr}) THEN NULL ELSE reg_kind END,
      CASE WHEN reg_status IS NULL THEN ''
           WHEN reg_status IS NOT DISTINCT FROM (${defaultStatusExpr}) THEN NULL
           ELSE reg_status END,
      reg_since, reg_licence, reg_identifiers_json, reg_facts_json, extra_reg_phone_e164
      FROM numbered WHERE ${whereClause} AND reg_source IS NOT NULL ORDER BY rid;
    INSERT INTO cat.business_numbers SELECT DISTINCT num, rid FROM (
      SELECT rid, unnest(numbers) AS num FROM numbered WHERE ${whereClause} AND len(numbers) > 0
    ) WHERE num IS NOT NULL AND num <> '' ORDER BY num, rid;
    INSERT INTO cat.other_ids SELECT skey, rid FROM (
      SELECT rid, unnest(source_keys) AS skey, overture_id, fsq_id, atp_id, reg_source, reg_source_id
      FROM numbered WHERE ${whereClause}
    ) WHERE skey NOT IN (
      'ovt:' || coalesce(overture_id, ''),
      'fsq:' || coalesce(fsq_id, ''),
      'atp:' || coalesce(atp_id, ''),
      'reg:' || coalesce(reg_source, '') || ':' || coalesce(reg_source_id, '')
    );
    INSERT INTO cat.known_names SELECT name, company, any_value(weight), min(rid) FROM known_names_out
      WHERE in_catalog = (${whereClause === inCatalog}) GROUP BY name, company;
    INSERT INTO cat.aliases SELECT a.old_id, min(a.pantopus_id)
      FROM alias a SEMI JOIN (SELECT pantopus_id FROM numbered WHERE ${whereClause}) p ON p.pantopus_id = a.pantopus_id
      GROUP BY a.old_id;
    -- Individuals (is_individual) are NEVER indexed in places_fts: findable only by business_numbers or phone_e164.
    INSERT INTO stage.words SELECT rid, ${foldSql('name')},
      trim(${foldSql('city')} || CASE WHEN state IS NULL THEN '' ELSE ' us' || lower(state) END),
      nullif(${foldSql(extraBrand)}, ''), ${foldSql('category')}
      FROM numbered WHERE ${whereClause} AND NOT is_individual;`;
  await step('search file: places written', exportPartSql(sqliteFile, stageFile, inCatalog), { threads: 2 });
  if (hasRegistryOnly) {
    await step('registries file: rows written', exportPartSql(regSqliteFile, regStageFile, `NOT ${inCatalog}`), { threads: 2 });
  }
  log(`search file: rows written in ${((Date.now() - fill) / 1000).toFixed(1)} s`);
  log(`working database: ${(fs.statSync(db).size / 1e9).toFixed(2)} GB, deleted`);
  fs.rmSync(db, { force: true });
  fs.rmSync(path.join(opts.work, 'duck-tmp'), { recursive: true, force: true });
  const metaSources = {
    overture: ovt.release,
    alltheplaces: atp ? atp.run : null,
    foursquare: fsq ? fsq.date : null,
    registries: regList.map((r) => r.key),
  };
  finishSearchFile(sqliteFile, stageFile, {
    release: opts.month, built_at: report.built_at, rows: placeRowCount, part: hasRegistryOnly ? 'places' : 'all',
    scope: JSON.stringify(scope), sources: JSON.stringify(metaSources),
  }, log, { registryOnly: false });
  const gzFile = path.join(opts.work, 'catalog.sqlite.gz');
  const gzStarted = Date.now();
  await pipeline(fs.createReadStream(sqliteFile), zlib.createGzip({ level: 6 }), fs.createWriteStream(gzFile));
  report.search_file = {
    bytes: fs.statSync(sqliteFile).size,
    gz_bytes: fs.statSync(gzFile).size,
    sha256: await sha256(gzFile),
    rows: placeRowCount,
  };
  log(`search file: ${(report.search_file.bytes / 1e6).toFixed(1)} MB, ${(report.search_file.gz_bytes / 1e6).toFixed(1)} MB compressed in ${Math.round((Date.now() - gzStarted) / 1000)} s`);
  let regGzFile = null;
  if (hasRegistryOnly) {
    finishSearchFile(regSqliteFile, regStageFile, {
      release: opts.month, built_at: report.built_at, rows: regRowCount, part: 'registries',
      scope: JSON.stringify(scope), sources: JSON.stringify(metaSources),
    }, log, { registryOnly: true });
    regGzFile = path.join(opts.work, 'registries.sqlite.gz');
    const regGzStarted = Date.now();
    await pipeline(fs.createReadStream(regSqliteFile), zlib.createGzip({ level: 6 }), fs.createWriteStream(regGzFile));
    report.search_file.registries = {
      bytes: fs.statSync(regSqliteFile).size,
      gz_bytes: fs.statSync(regGzFile).size,
      sha256: await sha256(regGzFile),
      rows: regRowCount,
    };
    log(`registries file: ${(report.search_file.registries.bytes / 1e6).toFixed(1)} MB, ${(report.search_file.registries.gz_bytes / 1e6).toFixed(1)} MB compressed in ${Math.round((Date.now() - regGzStarted) / 1000)} s`);
  }
  report.seconds = Math.round((Date.now() - started) / 1000);
  fs.writeFileSync(path.join(buildDir, 'report.json'), `${JSON.stringify(report, null, 2)}\n`);

  // 10. Into place: the plan's layout when publishable, quarantine when not.
  const place = (from, to) => {
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.rmSync(to, { force: true });
    fs.renameSync(from, to);
  };
  const home = publishable ? opts.out : path.join(opts.out, 'quarantine');
  for (const name of ['businesses.parquet', 'ids.parquet', 'flagged_addresses.parquet', 'report.json']) {
    const srcPath = path.join(buildDir, name);
    if (fs.existsSync(srcPath)) place(srcPath, path.join(home, 'build', opts.month, name));
  }
  place(gzFile, path.join(home, 'search', opts.month, 'catalog.sqlite.gz'));
  if (regGzFile) place(regGzFile, path.join(home, 'search', opts.month, 'registries.sqlite.gz'));
  if (!publishable) {
    fs.rmSync(sqliteFile, { force: true });
    if (regSqliteFile) fs.rmSync(regSqliteFile, { force: true });
    log(`Refused: kept in ${path.join(home, 'build', opts.month)}; the last good build stays current.`);
    fs.rmSync(opts.work, { recursive: true, force: true });
    process.exitCode = 2;
    return;
  }
  place(sqliteFile, path.join(opts.out, 'catalog.sqlite'));
  if (regSqliteFile) place(regSqliteFile, path.join(opts.out, 'registries.sqlite'));
  else fs.rmSync(path.join(opts.out, 'registries.sqlite'), { force: true });
  const current = {
    release: opts.month,
    key: `search/${opts.month}/catalog-${report.search_file.sha256.slice(0, 12)}.sqlite.gz`,
    sha256: report.search_file.sha256,
    gz_bytes: report.search_file.gz_bytes,
    bytes: report.search_file.bytes,
    rows: report.counts.businesses,
    built_at: report.built_at,
    scope,
    schema: require('../../backend/services/businessCatalog/format.js').SCHEMA_VERSION,
    sources: metaSources,
    ...(report.search_file.registries ? {
      registries: {
        key: `search/${opts.month}/registries-${report.search_file.registries.sha256.slice(0, 12)}.sqlite.gz`,
        sha256: report.search_file.registries.sha256,
        gz_bytes: report.search_file.registries.gz_bytes,
        bytes: report.search_file.registries.bytes,
        rows: report.search_file.registries.rows,
      },
    } : {}),
  };
  const currentFile = path.join(opts.out, 'search', 'current.json');
  fs.writeFileSync(`${currentFile}.part`, `${JSON.stringify(current, null, 2)}\n`);
  fs.renameSync(`${currentFile}.part`, currentFile);
  fs.rmSync(opts.work, { recursive: true, force: true });
  log(`done in ${report.seconds} s: ${report.counts.businesses} businesses; ${path.join(opts.out, 'catalog.sqlite')}`);
}

/** DuckDB SQL for a point's 6-letter geohash (backend/utils/geohash.js encodes the same cells). */
function geohash6Sql(lat, lng) {
  const x = `least(32767, greatest(0, CAST(floor((${lng} + 180) / 360 * 32768) AS INTEGER)))`;
  const y = `least(32767, greatest(0, CAST(floor((${lat} + 90) / 180 * 32768) AS INTEGER)))`;
  const bit = (p) => (p % 2 === 0 ? `((${x} >> ${14 - p / 2}) & 1)` : `((${y} >> ${14 - (p - 1) / 2}) & 1)`);
  const chars = [];
  for (let k = 0; k < 6; k += 1) {
    const value = [0, 1, 2, 3, 4].map((j) => `(${bit(5 * k + j)} << ${4 - j})`).join(' | ');
    chars.push(`substr('0123456789bcdefghjkmnpqrstuvwxyz', (${value}) + 1, 1)`);
  }
  return `CASE WHEN ${lat} IS NULL OR ${lng} IS NULL THEN NULL ELSE ${chars.join(' || ')} END`;
}

main().catch((error) => {
  // The error's kind and DuckDB's first lines; never a row.
  console.error(`${new Date().toISOString()} business catalog build failed: ${error.message}`);
  process.exitCode = 1;
});
