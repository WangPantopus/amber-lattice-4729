'use strict';
// Exports one state's merged Address Registry records into a compact ZSTD Parquet file
// (`<out>/registry-compact/<STATE>.parquet`) for fast, low-memory build-time NAD validation in
// `scripts/business-catalog/lib/validateAddresses.cjs` (docs/product/business-catalog-v2/02-data-and-api-contracts.md §2.2).
//
// Schema: state, zip5, house_num, street_norm, lat, lng, quality, use
// `street_norm` is `pre|name|suffix|post` as backend/services/propertyRecords/compactKey.js makes it: the catalog reads a
// listing's street with the same function, so the two join.
//
// Streams normalized building/property rows per county straight to a temp NDJSON file (O(1) JS heap even for
// 15M-address states like CA/TX) while build-registry.cjs merges the state, and lets DuckDB deduplicate per
// `(zip5, house_num, street_norm)` and write sorted ZSTD Parquet with bounded memory.
//
// The Parquet is written afterwards, by a process of its own: the merge's memory is free again by then, and whatever goes
// wrong here costs the catalog this file, never the registry its own release.
//
//   node scripts/property-index/lib/exportCompact.cjs <STATE> <work dir> <out>/registry-compact/<STATE>.parquet

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { QUALITIES } = require('../../../backend/services/propertyRecords/registryFormat');
const { zip5 } = require('../../../backend/services/propertyRecords/addressKey');
const { keyOf } = require('../../../backend/services/propertyRecords/compactKey');
const { log } = require('./log.cjs');

const QUALITY_RANK = new Map(QUALITIES.map((q, i) => [q, i]));
const USE_LABEL = { c: 'commercial', r: 'residential', m: 'mixed' };

function qualityRank(q) {
  return QUALITY_RANK.has(q) ? QUALITY_RANK.get(q) : QUALITIES.length;
}

function useLabel(code) {
  return USE_LABEL[code] || 'unknown';
}

/** Where a state's rows wait between the merge and the Parquet. */
const rowsFile = (state, workDir) => path.join(workDir, `compact-${state}.ndjson`);
/** Beside them when the merge could not set them all aside: then there is no file for the state, and the run says so. */
const stoppedFile = (state, workDir) => path.join(workDir, `compact-${state}.stopped`);

/**
 * Streaming collector for one state's building/property addresses. Appends each county's normalized rows to a
 * scratch NDJSON file (deduplicating within the single county in memory first to keep scratch I/O tiny), which
 * `writeParquet` turns into `<out>/registry-compact/<STATE>.parquet`.
 */
function createCompactStateCollector(state, workDir) {
  fs.mkdirSync(workDir, { recursive: true });
  const ndjson = rowsFile(state, workDir);
  // Start fresh if a prior interrupted run left a temp file behind.
  fs.rmSync(ndjson, { force: true });
  fs.rmSync(stoppedFile(state, workDir), { force: true });
  let writtenRaw = 0;

  function addRecords(records) {
    // Deduplicate inside one county first (cheap, bounded to a single county) to keep NDJSON small.
    const countyBest = new Map();
    for (const record of records) {
      if (!record) continue;
      if (!Array.isArray(record.point) || record.point.length < 2) continue;
      const lng = Number(record.point[0]);
      const lat = Number(record.point[1]);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
      const a = record.address;
      if (!a || !a.number || !a.name || !a.zip) continue;
      const parsed = { zip5: zip5(a.zip), ...keyOf(a, state) };
      if (!parsed.zip5) continue;
      const key = `${parsed.zip5}|${parsed.house_num}|${parsed.street_norm}`;
      const q = record.q || 'unknown';
      const use = useLabel(record.use);
      // A strip of suites may only be on record suite by suite. A unit says its building's street address exists; the
      // building's own record gives the point when there is one.
      const rank = qualityRank(q) + (record.kind === 'unit' ? QUALITIES.length + 1 : 0);
      const prev = countyBest.get(key);
      if (!prev) {
        countyBest.set(key, { rank, row: { state, ...parsed, lat, lng, quality: q, use } });
        continue;
      }
      let mergedUse = prev.row.use;
      if (mergedUse === 'unknown') mergedUse = use;
      else if (use !== 'unknown' && use !== mergedUse) mergedUse = 'mixed';
      if (rank < prev.rank) countyBest.set(key, { rank, row: { state, ...parsed, lat, lng, quality: q, use: mergedUse } });
      else prev.row.use = mergedUse;
    }
    if (countyBest.size === 0) return;
    const fd = fs.openSync(ndjson, 'a');
    try {
      let chunk = '';
      for (const { row } of countyBest.values()) {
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

  function stop() {
    fs.rmSync(ndjson, { force: true });
    fs.writeFileSync(stoppedFile(state, workDir), '');
  }

  return { addRecords, stop, size: () => writtenRaw };
}

/**
 * Writes a state's Parquet from the rows its merge set aside, and returns how many addresses it has: 0, and no file, when
 * there were none to set aside.
 */
function writeParquet(state, workDir, outFile) {
  const ndjson = rowsFile(state, workDir);
  if (fs.existsSync(stoppedFile(state, workDir))) throw new Error('the merge could not set its rows aside');
  if (!fs.existsSync(ndjson)) return 0;
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  const duckTmp = path.join(workDir, `compact-duck-${state}`);
  fs.mkdirSync(duckTmp, { recursive: true });
  const lit = (v) => `'${String(v).replace(/'/g, "''")}'`;
  const qualityCase = `CASE quality ${QUALITIES.map((q, i) => `WHEN ${lit(q)} THEN ${i}`).join(' ')} ELSE ${QUALITIES.length} END`;
  const sql = `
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
  `;
  const res = spawnSync(process.env.DUCKDB || 'duckdb', ['-bail', '-json', ':memory:'], {
    input: `${sql}\n`,
    encoding: 'utf8',
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  fs.rmSync(ndjson, { force: true });
  fs.rmSync(duckTmp, { recursive: true, force: true });
  if (res.status !== 0) {
    fs.rmSync(outFile, { force: true });
    throw new Error(`DuckDB compact parquet export failed for ${state}: ${(res.stderr || '').split('\n')[0] || `exit ${res.status}`}`);
  }
  return Number(JSON.parse(res.stdout.trim())[0].n);
}

if (require.main === module) {
  const [, , state, workDir, outFile] = process.argv;
  try {
    if (!/^[A-Z]{2}$/.test(state || '') || !workDir || !outFile) throw new Error('usage: exportCompact.cjs <STATE> <work dir> <out file>');
    const written = writeParquet(state, workDir, outFile);
    log(`compact ${state}: ${written} addresses${written ? ` (${(fs.statSync(outFile).size / 1e6).toFixed(1)} MB)` : ', no file'}`);
  } catch (err) {
    log(`compact ${state}: ${err.message}`);
    process.exitCode = 1;
  }
}

module.exports = { createCompactStateCollector, writeParquet, qualityRank, useLabel };
