#!/usr/bin/env node
'use strict';
// Web Data Commons (https://webdatacommons.org/structureddata/) Schema.org LocalBusiness bulk extractor
// (docs/product/business-catalog-v2/04-build-plan-and-step-specs.md Step 7a).
//
// Streams WDC N-Quads shards (.nq / .nq.gz / .txt) ONE page graph at a time (O(1) memory per page),
// extracts US LocalBusiness / PostalAddress entities with a real street address + 5-digit ZIP, and
// writes a compact deduplicated ZSTD Parquet file for build-time stale-address repair in build.cjs.
//
// Usage:
//   node scripts/business-catalog/sources/wdc.cjs --out <us-localbusiness.parquet> [options]
//     --release <YYYY-MM>          WDC release (default: 2024-12)
//     --local-files <f1,f2,...>    Parse local .nq / .nq.gz / .txt files instead of downloading from WDC
//     --domains-file <file>        Newline-delimited domains to filter via WDC LocalBusiness_lookup.csv
//     --shards <part_0.gz,...>     Specific WDC shard filenames to download & stream
//     --max-shards <N>             Cap shards downloaded (useful for sampling/testing)
//     --work <dir>                 Scratch directory (default: /tmp/wdc-work)
//
// Prints counts only (never a business name, domain, or street address).

const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const { spawnSync } = require('node:child_process');
const { pipeline } = require('node:stream/promises');
const { Readable } = require('node:stream');
const { lines } = require('../lib/lines.cjs');
const { STATES } = require('../lib/states.cjs');
const { normalizePhone, normalizeStreet } = require('../../../backend/utils/businessTieRule.js');

const DEFAULT_RELEASE = '2024-12';
const WDC_BASE = (release) => `https://data.dws.informatik.uni-mannheim.de/structureddata/${release}/quads/classspecific/LocalBusiness`;

const STATE_BY_NAME = new Map(
  Object.entries(STATES).flatMap(([code, [fullName]]) => [
    [code, code],
    [fullName.toUpperCase(), code],
  ])
);

const SHARED_DOMAINS = new Set([
  'facebook.com', 'm.facebook.com', 'instagram.com', 'twitter.com', 'x.com', 'linkedin.com', 'tiktok.com',
  'youtube.com', 'youtu.be', 'yelp.com', 'google.com', 'maps.google.com', 'business.site', 'linktr.ee',
  'square.site', 'wixsite.com', 'wordpress.com', 'blogspot.com', 'tumblr.com', 'pinterest.com', 'nextdoor.com',
  'tripadvisor.com', 'yellowpages.com', 'bbb.org', 'mapquest.com', 'foursquare.com', 'apple.com',
]);

const US_COUNTRIES = new Set(['', 'US', 'USA', 'U.S.', 'U.S.A.', 'UNITED STATES', 'UNITED STATES OF AMERICA']);

function isSharedDomain(domain) {
  if (!domain) return true;
  if (SHARED_DOMAINS.has(domain)) return true;
  for (const shared of SHARED_DOMAINS) {
    if (domain.endsWith(`.${shared}`)) return true;
  }
  return false;
}

/** Normalize a URL to lowercase `host/path` (no scheme, no `www.`, no query/fragment, no trailing slash). */
function normalizeUrl(raw) {
  if (!raw || typeof raw !== 'string') return null;
  let s = raw.trim();
  if (!s) return null;
  if (!/^[a-z]+:\/\//i.test(s)) s = `https://${s}`;
  try {
    const u = new URL(s);
    const host = u.hostname.toLowerCase().replace(/^www\./, '');
    if (!host || !host.includes('.')) return null;
    const p = u.pathname.replace(/\/+$/, '').toLowerCase();
    return `${host}${p}`;
  } catch {
    return null;
  }
}

/** Extract lowercase hostname without leading `www.`, or null if shared/invalid. */
function domainOfUrl(raw) {
  const norm = normalizeUrl(raw);
  if (!norm) return null;
  const slash = norm.indexOf('/');
  const host = slash >= 0 ? norm.slice(0, slash) : norm;
  return isSharedDomain(host) ? null : host;
}

/** Normalize US state code or full name -> 2-letter code, or null. */
function normalizeState(raw) {
  if (!raw) return null;
  const clean = String(raw).trim().toUpperCase().replace(/^US-/, '').replace(/\./g, '');
  return STATE_BY_NAME.get(clean) || null;
}

/** Parse `{ zip5, house_num, street_norm }` via shared businessTieRule.js#normalizeStreet. */
function parseStreetKey(street, zip5) {
  const key = normalizeStreet(street, zip5);
  if (!key) return null;
  const bar = key.lastIndexOf('|');
  if (bar < 0) return null;
  const left = key.slice(0, bar);
  const zip = key.slice(bar + 1);
  const sp = left.indexOf(' ');
  if (sp <= 0 || !zip) return null;
  const house_num = left.slice(0, sp);
  const street_norm = left.slice(sp + 1).trim();
  return house_num && street_norm ? { zip5: zip, house_num, street_norm } : null;
}

/** Unescape an N-Quads string literal body (`\"`, `\\`, `\n`, `\r`, `\t`, `\uXXXX`, `\UXXXXXXXX`). */
function unescapeNQuads(str) {
  if (!str.includes('\\')) return str;
  return str.replace(/\\(?:u([0-9a-fA-F]{4})|U([0-9a-fA-F]{8})|(["\\/bfnrt]))/g, (_, u4, u8, esc) => {
    if (u4) return String.fromCharCode(parseInt(u4, 16));
    if (u8) return String.fromCodePoint(parseInt(u8, 16));
    if (esc === 'n') return '\n';
    if (esc === 'r') return '\r';
    if (esc === 't') return '\t';
    if (esc === 'b') return '\b';
    if (esc === 'f') return '\f';
    return esc;
  });
}

/**
 * Fast, dependency-free single-line N-Quads parser.
 * Returns `{ s, p, o, oType, g }` where `oType` is `'literal' | 'iri' | 'bnode'`, or null for malformed/blank lines.
 */
function parseNQuadLine(line) {
  if (!line || line[0] === '#') return null;
  let i = 0;
  const n = line.length;
  const skipWs = () => { while (i < n && (line[i] === ' ' || line[i] === '\t')) i += 1; };

  const readTerm = () => {
    skipWs();
    if (i >= n) return null;
    const ch = line[i];
    if (ch === '<') {
      const end = line.indexOf('>', i + 1);
      if (end < 0) return null;
      const val = line.slice(i + 1, end);
      i = end + 1;
      return { type: 'iri', val };
    }
    if (ch === '_' && line[i + 1] === ':') {
      const start = i;
      while (i < n && line[i] !== ' ' && line[i] !== '\t') i += 1;
      return { type: 'bnode', val: line.slice(start, i) };
    }
    if (ch === '"') {
      i += 1;
      let raw = '';
      while (i < n) {
        const c = line[i];
        if (c === '\\' && i + 1 < n) {
          raw += c + line[i + 1];
          i += 2;
        } else if (c === '"') {
          i += 1;
          break;
        } else {
          raw += c;
          i += 1;
        }
      }
      // Skip optional ^^<datatype> or @lang suffix
      if (line[i] === '^' && line[i + 1] === '^' && line[i + 2] === '<') {
        const end = line.indexOf('>', i + 3);
        if (end < 0) return null;
        i = end + 1;
      } else if (line[i] === '@') {
        while (i < n && line[i] !== ' ' && line[i] !== '\t') i += 1;
      }
      return { type: 'literal', val: unescapeNQuads(raw) };
    }
    return null;
  };

  const s = readTerm();
  const p = readTerm();
  const o = readTerm();
  const g = readTerm();
  if (!s || !p || !o || !g || p.type !== 'iri' || g.type !== 'iri') return null;
  return { s: s.val, p: p.val, o: o.val, oType: o.type, g: g.val };
}

/** Extract the short schema.org property name (e.g. `http://schema.org/streetAddress` -> `streetAddress`), or null. */
function schemaProp(iri) {
  const m = iri.match(/^https?:\/\/schema\.org\/([A-Za-z0-9_]+)$/);
  return m ? m[1] : null;
}

const RELEVANT_PROPS = new Set([
  'name', 'legalName', 'telephone', 'url', 'address', 'geo',
  'streetAddress', 'addressLocality', 'addressRegion', 'postalCode', 'addressCountry',
  'latitude', 'longitude',
]);

const RDF_TYPE = 'http://www.w3.org/1999/02/22-rdf-syntax-ns#type';

function parseCoord(val, min, max) {
  if (val == null || val === '') return null;
  const num = Number(String(val).trim());
  return Number.isFinite(num) && num >= min && num <= max ? num : null;
}

/**
 * Flush one page's accumulated entity map (`graphUrl`, `nodes`) into zero or more clean US business records.
 */
function extractPageRecords(graphUrl, nodes, releaseDate, domainFilter) {
  const pageDomain = domainOfUrl(graphUrl);
  if (!pageDomain) return [];
  if (domainFilter && !domainFilter.has(pageDomain)) return [];

  const pageUrlNorm = normalizeUrl(graphUrl);
  const out = [];

  for (const [, node] of nodes) {
    // Require either an address link to a PostalAddress node OR inline streetAddress on a business/place node.
    const addrTargets = node.addressRefs || [];
    const candidates = [];
    for (const ref of addrTargets) {
      const target = nodes.get(ref);
      if (target && target.streetAddress) candidates.push(target);
    }
    if (candidates.length === 0 && node.streetAddress && !node.isPostalAddressOnly) {
      candidates.push(node);
    }
    if (candidates.length === 0) continue;

    // Resolve geo coordinates from linked GeoCoordinates node or direct latitude/longitude.
    let lat = parseCoord(node.latitude, 17, 72);
    let lng = parseCoord(node.longitude, -180, -64);
    if ((lat == null || lng == null) && node.geoRefs) {
      for (const ref of node.geoRefs) {
        const gNode = nodes.get(ref);
        if (!gNode) continue;
        const glat = parseCoord(gNode.latitude, 17, 72);
        const glng = parseCoord(gNode.longitude, -180, -64);
        if (glat != null && glng != null) {
          lat = glat;
          lng = glng;
          break;
        }
      }
    }

    const name = (node.name || node.legalName || '').replace(/\s+/g, ' ').trim();
    const phone = normalizePhone(node.telephone);
    // Prefer page URL domain; if the entity declares a same-domain canonical `url`, normalize it too.
    let urlNorm = pageUrlNorm;
    if (node.url) {
      const entityDomain = domainOfUrl(node.url);
      if (entityDomain === pageDomain) {
        const candidateUrl = normalizeUrl(node.url);
        if (candidateUrl) urlNorm = candidateUrl;
      }
    }

    for (const addr of candidates) {
      const country = String(addr.addressCountry || '').trim().toUpperCase();
      if (country && !US_COUNTRIES.has(country)) continue;
      const state = normalizeState(addr.addressRegion);
      if (!state) continue;
      const zipMatch = String(addr.postalCode || '').match(/\b(\d{5})\b/);
      if (!zipMatch) continue;
      const zip5 = zipMatch[1];
      const street = String(addr.streetAddress || '').replace(/\s+/g, ' ').trim();
      if (!street || street.length > 200) continue;
      const parsed = parseStreetKey(street, zip5);
      if (!parsed) continue;
      const city = addr.addressLocality ? String(addr.addressLocality).replace(/\s+/g, ' ').trim().slice(0, 100) : null;
      out.push({
        release_date: releaseDate,
        website_domain: pageDomain,
        url_norm: urlNorm,
        name: name ? name.slice(0, 200) : null,
        street,
        city: city || null,
        state,
        zip5: parsed.zip5,
        house_num: parsed.house_num,
        street_norm: parsed.street_norm,
        lat,
        lng,
        phone_e164: phone,
      });
    }
  }
  return out;
}

/**
 * Streams an N-Quads readable stream (already gunzipped) and calls `onRecord(rec)` for each extracted US business row.
 */
async function streamNQuads(readable, { releaseDate, domainFilter = null, onRecord }) {
  let currentGraph = null;
  let nodes = new Map();
  let quadsRead = 0;
  let pagesSeen = 0;
  let extracted = 0;

  const flush = () => {
    if (!currentGraph || nodes.size === 0) return;
    pagesSeen += 1;
    const recs = extractPageRecords(currentGraph, nodes, releaseDate, domainFilter);
    for (const rec of recs) {
      extracted += 1;
      onRecord(rec);
    }
    nodes = new Map();
  };

  for await (const line of lines(readable)) {
    const q = parseNQuadLine(line);
    if (!q) continue;
    quadsRead += 1;
    if (q.g !== currentGraph) {
      flush();
      currentGraph = q.g;
    }
    if (q.p === RDF_TYPE) {
      const typeName = schemaProp(q.o);
      if (typeName) {
        let node = nodes.get(q.s);
        if (!node) { node = {}; nodes.set(q.s, node); }
        if (typeName === 'PostalAddress') {
          if (node.isPostalAddressOnly === undefined) node.isPostalAddressOnly = true;
        } else {
          node.isPostalAddressOnly = false;
        }
      }
      continue;
    }
    const prop = schemaProp(q.p);
    if (!prop || !RELEVANT_PROPS.has(prop)) continue;
    let node = nodes.get(q.s);
    if (!node) { node = {}; nodes.set(q.s, node); }
    if (prop === 'address') {
      if (q.oType === 'literal') {
        if (!node.streetAddress) node.streetAddress = q.o;
      } else {
        if (!node.addressRefs) node.addressRefs = [];
        node.addressRefs.push(q.o);
      }
    } else if (prop === 'geo') {
      if (q.oType !== 'literal') {
        if (!node.geoRefs) node.geoRefs = [];
        node.geoRefs.push(q.o);
      }
    } else if (!node[prop]) {
      node[prop] = q.o;
    }
  }
  flush();
  return { quadsRead, pagesSeen, extracted };
}

/**
 * Given a set of lowercase target domains (e.g. from `flagged_addresses.parquet`), read WDC's `LocalBusiness_lookup.csv`
 * and return the deduplicated list of shard filenames (`part_N.gz`) that hold those domains.
 */
async function shardsForDomains(domains, { release = DEFAULT_RELEASE } = {}) {
  const url = `${WDC_BASE(release)}/LocalBusiness_lookup.csv`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`WDC lookup fetch failed: HTTP ${res.status}`);
  const shardSet = new Set();
  for await (const line of lines(Readable.fromWeb(res.body))) {
    if (!line || line.startsWith('pld,')) continue;
    const firstComma = line.indexOf(',');
    const lastComma = line.lastIndexOf(',');
    if (firstComma <= 0 || lastComma <= firstComma) continue;
    const pld = line.slice(0, firstComma).trim().toLowerCase();
    if (domains.has(pld)) {
      const shard = line.slice(lastComma + 1).trim();
      if (shard) shardSet.add(shard);
    }
  }
  return [...shardSet].sort();
}

/**
 * Build a deduplicated ZSTD Parquet file from one or more local files and/or remote WDC shards.
 */
async function buildWdcParquet({
  outFile,
  workDir = '/tmp/wdc-work',
  release = DEFAULT_RELEASE,
  localFiles = [],
  shards = [],
  domainFilter = null,
  log = console.log,
}) {
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  fs.mkdirSync(workDir, { recursive: true });
  const releaseDate = /^\d{4}-\d{2}$/.test(release) ? `${release}-01` : release;
  const ndjson = path.join(workDir, `wdc-extract-${Date.now()}.ndjson`);
  const fd = fs.openSync(ndjson, 'w');
  let totalQuads = 0;
  let totalPages = 0;
  let totalExtracted = 0;
  let chunk = '';

  const onRecord = (rec) => {
    chunk += `${JSON.stringify(rec)}\n`;
    if (chunk.length >= 256 * 1024) {
      fs.writeSync(fd, chunk);
      chunk = '';
    }
  };

  try {
    for (const file of localFiles) {
      const raw = fs.createReadStream(file);
      const stream = file.endsWith('.gz') ? raw.pipe(zlib.createGunzip()) : raw;
      const s = await streamNQuads(stream, { releaseDate, domainFilter, onRecord });
      totalQuads += s.quadsRead;
      totalPages += s.pagesSeen;
      totalExtracted += s.extracted;
    }

    for (const shard of shards) {
      const shardUrl = `${WDC_BASE(release)}/${shard}`;
      const tmpShard = path.join(workDir, path.basename(shard));
      try {
        const res = await fetch(shardUrl);
        if (!res.ok) {
          log(`wdc: shard ${shard} skipped (HTTP ${res.status})`);
          continue;
        }
        await pipeline(Readable.fromWeb(res.body), fs.createWriteStream(tmpShard));
        const raw = fs.createReadStream(tmpShard);
        const stream = tmpShard.endsWith('.gz') ? raw.pipe(zlib.createGunzip()) : raw;
        const s = await streamNQuads(stream, { releaseDate, domainFilter, onRecord });
        totalQuads += s.quadsRead;
        totalPages += s.pagesSeen;
        totalExtracted += s.extracted;
      } finally {
        fs.rmSync(tmpShard, { force: true });
      }
    }
    if (chunk) fs.writeSync(fd, chunk);
  } finally {
    fs.closeSync(fd);
  }

  const lit = (v) => `'${String(v).replace(/'/g, "''")}'`;
  const duckTmp = path.join(workDir, 'duck-tmp');
  fs.mkdirSync(duckTmp, { recursive: true });
  const sql = totalExtracted > 0
    ? `
      SET memory_limit = '4GB';
      SET temp_directory = ${lit(duckTmp)};
      SET threads = 2;
      CREATE TEMP TABLE raw AS
        SELECT * FROM read_json(${lit(ndjson)}, format='newline_delimited', columns={
          release_date:'VARCHAR', website_domain:'VARCHAR', url_norm:'VARCHAR', name:'VARCHAR',
          street:'VARCHAR', city:'VARCHAR', state:'VARCHAR', zip5:'VARCHAR',
          house_num:'VARCHAR', street_norm:'VARCHAR', lat:'DOUBLE', lng:'DOUBLE', phone_e164:'VARCHAR'
        });
      CREATE TEMP TABLE dedup AS
        WITH grouped AS (
          SELECT
            max(release_date) AS release_date,
            website_domain,
            url_norm,
            arg_max(name, CASE WHEN name IS NOT NULL THEN 1 ELSE 0 END) AS name,
            arg_max(street, length(street)) AS street,
            arg_max(city, CASE WHEN city IS NOT NULL THEN 1 ELSE 0 END) AS city,
            state,
            zip5,
            house_num,
            street_norm,
            arg_max({lat: lat, lng: lng}, CASE WHEN lat IS NOT NULL AND lng IS NOT NULL THEN 1 ELSE 0 END) AS pt,
            arg_max(phone_e164, CASE WHEN phone_e164 IS NOT NULL THEN 1 ELSE 0 END) AS phone_e164
          FROM raw
          GROUP BY website_domain, url_norm, state, zip5, house_num, street_norm
        )
        SELECT release_date, website_domain, url_norm, name, street, city, state, zip5,
          house_num, street_norm, pt.lat AS lat, pt.lng AS lng, phone_e164
        FROM grouped;
      COPY (SELECT * FROM dedup ORDER BY state, website_domain, zip5)
        TO ${lit(outFile)} (FORMAT PARQUET, COMPRESSION ZSTD);
      SELECT count(*)::BIGINT AS n FROM dedup;
    `
    : `
      COPY (
        SELECT ''::VARCHAR AS release_date, ''::VARCHAR AS website_domain, ''::VARCHAR AS url_norm,
          ''::VARCHAR AS name, ''::VARCHAR AS street, ''::VARCHAR AS city, ''::VARCHAR AS state,
          ''::VARCHAR AS zip5, ''::VARCHAR AS house_num, ''::VARCHAR AS street_norm,
          0.0::DOUBLE AS lat, 0.0::DOUBLE AS lng, ''::VARCHAR AS phone_e164
        WHERE false
      ) TO ${lit(outFile)} (FORMAT PARQUET, COMPRESSION ZSTD);
      SELECT 0::BIGINT AS n;
    `;
  const duckBin = process.env.DUCKDB || 'duckdb';
  const res = spawnSync(duckBin, ['-bail', '-json', ':memory:'], {
    input: `${sql}\n`,
    encoding: 'utf8',
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  fs.rmSync(ndjson, { force: true });
  fs.rmSync(duckTmp, { recursive: true, force: true });
  if (res.status !== 0) {
    throw new Error(`DuckDB WDC parquet write failed: ${(res.stderr || '').split('\n')[0] || `exit ${res.status}`}`);
  }
  let written = totalExtracted;
  try {
    const parsed = JSON.parse((res.stdout || '').trim() || '[]');
    written = Number(parsed[0]?.n || 0);
  } catch { /* keep raw count */ }
  log(`wdc (${release}): quads=${totalQuads}, pages=${totalPages}, extracted=${totalExtracted}, deduplicated=${written} -> ${path.basename(outFile)}`);
  return { release, releaseDate, quads: totalQuads, pages: totalPages, extracted: totalExtracted, deduplicated: written, file: outFile };
}

/**
 * Resolves a local WDC parquet file for `build.cjs`, downloading from optional `WDC_PARQUET_S3_URI` if configured.
 * Returns `{ file, temporary }` or `null` when WDC is not configured.
 */
function resolveWdcParquet({ wdcParquet = null, workDir, log }) {
  if (wdcParquet) {
    return fs.existsSync(wdcParquet) ? { file: wdcParquet, temporary: false } : null;
  }
  const s3Uri = (process.env.WDC_PARQUET_S3_URI || '').trim();
  if (!s3Uri) return null;
  fs.mkdirSync(workDir, { recursive: true });
  const dest = path.join(workDir, 'wdc-localbusiness.parquet');
  const region = (process.env.AWS_DEFAULT_REGION || process.env.BUSINESS_CATALOG_REGION || 'us-west-2').trim();
  const res = spawnSync('aws', ['s3', 'cp', s3Uri, dest, '--region', region, '--only-show-errors'], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  if (res.status !== 0) {
    fs.rmSync(dest, { force: true });
    log('wdc: optional WDC_PARQUET_S3_URI unavailable; skipping');
    return null;
  }
  return { file: dest, temporary: true };
}

if (require.main === module) {
  (async () => {
    const argv = process.argv.slice(2);
    const opts = { release: DEFAULT_RELEASE, localFiles: [], shards: [], work: '/tmp/wdc-work', maxShards: null };
    for (let i = 0; i < argv.length; i += 1) {
      const a = argv[i];
      if (a === '--out') opts.out = path.resolve(argv[++i]);
      else if (a === '--release') opts.release = argv[++i];
      else if (a === '--work') opts.work = path.resolve(argv[++i]);
      else if (a === '--local-files') opts.localFiles = argv[++i].split(',').map((f) => path.resolve(f.trim())).filter(Boolean);
      else if (a === '--shards') opts.shards = argv[++i].split(',').map((s) => s.trim()).filter(Boolean);
      else if (a === '--domains-file') opts.domainsFile = path.resolve(argv[++i]);
      else if (a === '--max-shards') opts.maxShards = Number(argv[++i]);
      else throw new Error(`Unknown argument: ${a}`);
    }
    if (!opts.out) throw new Error('usage: node scripts/business-catalog/sources/wdc.cjs --out <file.parquet> [options]');
    let domainFilter = null;
    if (opts.domainsFile) {
      domainFilter = new Set(
        fs.readFileSync(opts.domainsFile, 'utf8')
          .split(/\r?\n/)
          .map((d) => d.trim().toLowerCase().replace(/^www\./, ''))
          .filter((d) => d && !isSharedDomain(d))
      );
      if (!opts.localFiles.length && !opts.shards.length) {
        opts.shards = await shardsForDomains(domainFilter, { release: opts.release });
      }
    }
    if (Number.isFinite(opts.maxShards) && opts.maxShards > 0 && opts.shards.length > opts.maxShards) {
      opts.shards = opts.shards.slice(0, opts.maxShards);
    }
    await buildWdcParquet({
      outFile: opts.out,
      workDir: opts.work,
      release: opts.release,
      localFiles: opts.localFiles,
      shards: opts.shards,
      domainFilter,
    });
  })().catch((err) => {
    console.error(err.message);
    process.exit(1);
  });
}

module.exports = {
  DEFAULT_RELEASE,
  normalizeUrl,
  domainOfUrl,
  normalizeState,
  parseStreetKey,
  parseNQuadLine,
  streamNQuads,
  shardsForDomains,
  buildWdcParquet,
  resolveWdcParquet,
};
