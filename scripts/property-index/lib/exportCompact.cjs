'use strict';
// Exports one state's merged Address Registry records into a compact ZSTD Parquet file
// (`<out>/registry-compact/<STATE>.parquet`) for fast, low-memory build-time NAD validation in
// `scripts/business-catalog/lib/validateAddresses.cjs` (docs/product/business-catalog-v2/02-data-and-api-contracts.md §2.2).
//
// Schema: state, zip5, house_num, street_norm, lat, lng, quality, use
// Uses backend/utils/businessTieRule.js#normalizeStreet so street keys match the business catalog 100%.
//
// Streams normalized building/property rows per county straight to a temp NDJSON file (O(1) JS heap even for
// 15M-address states like CA/TX) and lets DuckDB deduplicate per `(zip5, house_num, street_norm)` and write
// sorted ZSTD Parquet with bounded memory.

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { QUALITIES } = require('../../../backend/services/propertyRecords/registryFormat');
const { normalizeStreet } = require('../../../backend/utils/businessTieRule');

const QUALITY_RANK = new Map(QUALITIES.map((q, i) => [q, i]));
const USE_LABEL = { c: 'commercial', r: 'residential', m: 'mixed' };

function qualityRank(q) {
  return QUALITY_RANK.has(q) ? QUALITY_RANK.get(q) : QUALITIES.length;
}

function useLabel(code) {
  return USE_LABEL[code] || 'unknown';
}

/**
 * Extracts `{ zip5, house_num, street_norm }` from a street string + ZIP using the exact shared normalizer
 * (`backend/utils/businessTieRule.js#normalizeStreet`), or null if unreadable / PO box / missing house number.
 */
function parseNormalizedStreetKey(street, zipcode) {
  const key = normalizeStreet(street, zipcode);
  if (!key) return null;
  const bar = key.lastIndexOf('|');
  if (bar < 0) return null;
  const left = key.slice(0, bar);
  const zip5 = key.slice(bar + 1);
  const sp = left.indexOf(' ');
  if (sp <= 0 || !zip5) return null;
  const house_num = left.slice(0, sp);
  const street_norm = left.slice(sp + 1).trim();
  if (!house_num || !street_norm) return null;
  return { zip5, house_num, street_norm };
}

/**
 * Streaming collector for one state's building/property addresses. Appends each county's normalized rows to a
 * scratch NDJSON file (deduplicating within the single county in memory first to keep scratch I/O tiny) and
 * finalizes via DuckDB into `<out>/registry-compact/<STATE>.parquet`.
 */
function createCompactStateCollector(state, workDir) {
  fs.mkdirSync(workDir, { recursive: true });
  const ndjson = path.join(workDir, `compact-${state}.ndjson`);
  // Start fresh if a prior interrupted run left a temp file behind.
  fs.rmSync(ndjson, { force: true });
  let writtenRaw = 0;

  function addRecords(records) {
    // Deduplicate inside one county first (cheap, bounded to a single county) to keep NDJSON small.
    const countyBest = new Map();
    for (const record of records) {
      if (!record || record.kind === 'unit') continue;
      if (!Array.isArray(record.point) || record.point.length < 2) continue;
      const lng = Number(record.point[0]);
      const lat = Number(record.point[1]);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
      const a = record.address;
      if (!a || !a.number || !a.name || !a.zip) continue;
      const line = [a.number, a.pre, a.name, a.suffix, a.post].filter(Boolean).join(' ');
      const parsed = parseNormalizedStreetKey(line, a.zip);
      if (!parsed) continue;
      const key = `${parsed.zip5}|${parsed.house_num}|${parsed.street_norm}`;
      const q = record.q || 'unknown';
      const use = useLabel(record.use);
      const prev = countyBest.get(key);
      if (!prev) {
        countyBest.set(key, { state, ...parsed, lat, lng, quality: q, use });
        continue;
      }
      let mergedUse = prev.use;
      if (prev.use === 'unknown' && use !== 'unknown') mergedUse = use;
      else if ((prev.use === 'residential' && use === 'commercial') || (prev.use === 'commercial' && use === 'residential')) {
        mergedUse = 'mixed';
      }
      if (qualityRank(q) < qualityRank(prev.quality)) {
        countyBest.set(key, { state, ...parsed, lat, lng, quality: q, use: mergedUse });
      } else if (mergedUse !== prev.use) {
        prev.use = mergedUse;
      }
    }
    if (countyBest.size === 0) return;
    const fd = fs.openSync(ndjson, 'a');
    try {
      let chunk = '';
      for (const row of countyBest.values()) {
        chunk += `${JSON.stringify(row)}\n`;
        writtenRaw += 1;
        if (chunk.length >= 256 * 1024) {
          fs.writeSync(fd, chunk);
          chunk = '';
        }
      }
      if (chunk) fs.writeSync(fd, chunk);
    } finally {
      fs.closeSync(fd);
    }
  }

  function writeParquet(outFile) {
    fs.mkdirSync(path.dirname(outFile), { recursive: true });
    const duckTmp = path.join(workDir, `compact-duck-${state}`);
    fs.mkdirSync(duckTmp, { recursive: true });
    const lit = (v) => `'${String(v).replace(/'/g, "''")}'`;
    const qualityCase = `CASE quality ${QUALITIES.map((q, i) => `WHEN ${lit(q)} THEN ${i}`).join(' ')} ELSE ${QUALITIES.length} END`;
    const sql = writtenRaw > 0
      ? `
        SET memory_limit = '6GB';
        SET temp_directory = ${lit(duckTmp)};
        SET threads = 2;
        CREATE TEMP TABLE raw AS
          SELECT state::VARCHAR AS state, zip5::VARCHAR AS zip5, house_num::VARCHAR AS house_num,
            street_norm::VARCHAR AS street_norm, lat::DOUBLE AS lat, lng::DOUBLE AS lng,
            quality::VARCHAR AS quality, use::VARCHAR AS use
          FROM read_json(${lit(ndjson)}, format='newline_delimited', columns={
            state:'VARCHAR', zip5:'VARCHAR', house_num:'VARCHAR', street_norm:'VARCHAR',
            lat:'DOUBLE', lng:'DOUBLE', quality:'VARCHAR', use:'VARCHAR'
          });
        CREATE TEMP TABLE dedup AS
          WITH grouped AS (
            SELECT
              any_value(state) AS state,
              zip5,
              house_num,
              street_norm,
              arg_min({lat: lat, lng: lng, quality: quality}, {q: ${qualityCase}, lat: lat, lng: lng}) AS best,
              CASE
                WHEN bool_or(use = 'mixed') OR (bool_or(use = 'commercial') AND bool_or(use = 'residential')) THEN 'mixed'
                WHEN bool_or(use = 'commercial') THEN 'commercial'
                WHEN bool_or(use = 'residential') THEN 'residential'
                ELSE 'unknown'
              END AS use
            FROM raw
            GROUP BY zip5, house_num, street_norm
          )
          SELECT state, zip5, house_num, street_norm, best.lat AS lat, best.lng AS lng, best.quality AS quality, use
          FROM grouped;
        COPY (SELECT * FROM dedup ORDER BY zip5, house_num, street_norm)
          TO ${lit(outFile)} (FORMAT PARQUET, COMPRESSION ZSTD);
        SELECT count(*)::BIGINT AS n FROM dedup;
      `
      : `
        COPY (
          SELECT ''::VARCHAR AS state, ''::VARCHAR AS zip5, ''::VARCHAR AS house_num,
            ''::VARCHAR AS street_norm, 0.0::DOUBLE AS lat, 0.0::DOUBLE AS lng,
            ''::VARCHAR AS quality, ''::VARCHAR AS use WHERE false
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
      throw new Error(`DuckDB compact parquet export failed for ${state}: ${(res.stderr || '').split('\n')[0] || `exit ${res.status}`}`);
    }
    try {
      const parsed = JSON.parse((res.stdout || '').trim() || '[]');
      return Number(parsed[0]?.n || 0);
    } catch {
      return writtenRaw;
    }
  }

  return { addRecords, writeParquet, size: () => writtenRaw };
}

module.exports = { createCompactStateCollector, parseNormalizedStreetKey, qualityRank, useLabel };
