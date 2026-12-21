'use strict';
// Build-time Address Registry (NAD) validation & bad-pin snapping (docs/product/business-catalog-v2/04-build-plan-and-step-specs.md Step 4).
//
// Streams ONE state at a time against Pantopus's compact Address Registry Parquet (`registry-compact/<STATE>.parquet`),
// keeping DuckDB RAM well under 2 GB and runner disk overhead under ~250 MB.
//
// Rules:
//   - Exact `(zip5, house_num, street_norm)` match (using backend/utils/businessTieRule.js#normalizeStreet):
//       - pin within 250 m            -> address_status = 'verified' (coordinates unchanged)
//       - pin > 250 m and <= 50 km    -> snap (lat, lng) to registry rooftop/structure point, address_status = 'pin_corrected'
//       - raw point missing           -> populate (lat, lng) from registry point, address_status = 'pin_corrected'
//       - drift > 50 km               -> do NOT blindly teleport across cities/states; address_status = 'unverified_street'
//   - No match in a ZIP covered by `<STATE>.parquet`:
//       - address_status = 'unverified_street'
//       - NEVER auto-replace the street or snap to the nearest residential house!
//   - State file unavailable or ZIP uncovered -> address_status = NULL (unchecked).
//
// Prints counts only (never a business name or street address).

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { rowsOf, literal } = require('./duck.cjs');
const { lines } = require('./lines.cjs');
const { normalizeStreet } = require('../../../backend/utils/businessTieRule.js');

const DRIFT_SNAP_MIN_M = 250;
const DRIFT_SNAP_MAX_M = 50000;

function parseNormalized(street, zip5) {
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

/**
 * Resolves `<STATE>.parquet` either from a local folder (`compactDir`) or by fetching one state at a time from S3
 * (`s3Bucket`, prefix `index/registry-compact`). Returns `{ file, temporary }` or `null` if unavailable.
 */
function resolveStateParquet(state, { compactDir, s3Bucket, s3Prefix, s3Region, tempDir }) {
  if (compactDir) {
    const local = path.join(compactDir, `${state}.parquet`);
    return fs.existsSync(local) ? { file: local, temporary: false } : null;
  }
  if (!s3Bucket) return null;
  fs.mkdirSync(tempDir, { recursive: true });
  const dest = path.join(tempDir, `${state}.parquet`);
  const env = { ...process.env };
  if (process.env.PROPERTY_INDEX_AWS_ACCESS_KEY_ID && process.env.PROPERTY_INDEX_AWS_SECRET_ACCESS_KEY) {
    env.AWS_ACCESS_KEY_ID = process.env.PROPERTY_INDEX_AWS_ACCESS_KEY_ID;
    env.AWS_SECRET_ACCESS_KEY = process.env.PROPERTY_INDEX_AWS_SECRET_ACCESS_KEY;
  }
  const uri = `s3://${s3Bucket}/${s3Prefix}/${state}.parquet`;
  const res = spawnSync('aws', ['s3', 'cp', uri, dest, '--region', s3Region, '--only-show-errors'], {
    encoding: 'utf8',
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  if (res.status !== 0) {
    fs.rmSync(dest, { force: true });
    return null;
  }
  return { file: dest, temporary: true };
}

/**
 * Validates house-numbered place listings in DuckDB table `rows`, snapping verified drifted pins (>250 m) in place
 * BEFORE `foldBlocks` so bad-pin duplicates collapse naturally, and attaching `address_status`, `pin_drift_m`, and
 * `nad_use` columns to `rows`.
 */
async function validateRowAddresses({ run, workDir, compactDir = null, log }) {
  const s3Bucket = compactDir ? null : (process.env.PROPERTY_INDEX_BUCKET || '').trim().replace(/^s3:\/\//, '').replace(/\/+$/, '');
  const s3Prefix = (process.env.ADDRESS_REGISTRY_COMPACT_PREFIX || 'index/registry-compact').replace(/^\/+|\/+$/g, '');
  const s3Region = (process.env.PROPERTY_INDEX_REGION || 'us-west-2').trim();

  if (!compactDir && !s3Bucket) {
    await run(`
      ALTER TABLE rows ADD COLUMN address_status VARCHAR;
      ALTER TABLE rows ADD COLUMN pin_drift_m DOUBLE;
      ALTER TABLE rows ADD COLUMN nad_use VARCHAR;
    `);
    log('address validation: no compact Address Registry configured; skipping');
    return { enabled: false, states_validated: 0, verified: 0, pin_corrected: 0, unverified_street: 0, unchecked: 0 };
  }

  const states = rowsOf(await run(`
    SELECT DISTINCT state FROM rows
    WHERE is_place AND state IS NOT NULL AND zip5 IS NOT NULL AND street IS NOT NULL
    ORDER BY state
  `)).map((r) => r.state).filter((s) => /^[A-Z]{2}$/.test(s));

  await run(`
    CREATE TABLE row_addr_val (
      rid BIGINT PRIMARY KEY,
      address_status VARCHAR,
      snap_lat DOUBLE,
      snap_lng DOUBLE,
      pin_drift_m DOUBLE,
      nad_use VARCHAR
    );
  `);

  const valDir = path.join(workDir, 'addr-val');
  fs.mkdirSync(valDir, { recursive: true });
  let statesValidated = 0;
  let statesMissing = 0;

  for (const state of states) {
    const resolved = resolveStateParquet(state, { compactDir, s3Bucket, s3Prefix, s3Region, tempDir: valDir });
    if (!resolved) {
      statesMissing += 1;
      continue;
    }

    const rawNdjson = path.join(valDir, `raw-${state}.ndjson`);
    const normNdjson = path.join(valDir, `norm-${state}.ndjson`);
    try {
      await run(`
        COPY (
          SELECT rid, zip5, street, lat, lng FROM rows
          WHERE is_place AND state = ${literal(state)}
            AND zip5 IS NOT NULL AND street IS NOT NULL
            AND regexp_matches(street, '^\\s*\\d')
        ) TO ${literal(rawNdjson)} (FORMAT JSON);
      `, { threads: 2 });

      // Normalize streets in Node using the exact shared normalizer (businessTieRule.js#normalizeStreet).
      const outFd = fs.openSync(normNdjson, 'w');
      let candCount = 0;
      try {
        let buf = '';
        for await (const line of lines(fs.createReadStream(rawNdjson))) {
          if (!line) continue;
          const row = JSON.parse(line);
          const norm = parseNormalized(row.street, row.zip5);
          if (!norm) continue;
          candCount += 1;
          buf += `${JSON.stringify({
            rid: row.rid,
            zip5: norm.zip5,
            house_num: norm.house_num,
            street_norm: norm.street_norm,
            lat: row.lat,
            lng: row.lng,
          })}\n`;
          if (buf.length >= 256 * 1024) {
            fs.writeSync(outFd, buf);
            buf = '';
          }
        }
        if (buf) fs.writeSync(outFd, buf);
      } finally {
        fs.closeSync(outFd);
      }

      if (candCount > 0) {
        // Haversine distance in metres between raw listing pin and verified Address Registry rooftop point.
        const driftSql = `CASE
          WHEN c.lat IS NULL OR c.lng IS NULL THEN NULL
          ELSE 6371000.0 * 2.0 * asin(least(1.0, sqrt(
            pow(sin(radians(n.lat - c.lat) / 2.0), 2)
            + cos(radians(c.lat)) * cos(radians(n.lat)) * pow(sin(radians(n.lng - c.lng) / 2.0), 2)
          )))
        END`;
        await run(`
          WITH nad AS (
            SELECT zip5, house_num, street_norm, lat, lng, use
            FROM read_parquet(${literal(resolved.file)})
            QUALIFY row_number() OVER (
              PARTITION BY zip5, house_num, street_norm
              ORDER BY CASE quality WHEN 'rooftop' THEN 0 WHEN 'entrance' THEN 1 WHEN 'structure' THEN 2 WHEN 'site' THEN 3 ELSE 9 END
            ) = 1
          ),
          covered_zips AS (
            SELECT DISTINCT zip5 FROM nad
          ),
          cand AS (
            SELECT * FROM read_json(${literal(normNdjson)}, format='newline_delimited', columns={
              rid:'BIGINT', zip5:'VARCHAR', house_num:'VARCHAR', street_norm:'VARCHAR', lat:'DOUBLE', lng:'DOUBLE'
            })
          ),
          joined AS (
            SELECT c.rid, c.lat AS raw_lat, c.lng AS raw_lng,
              n.lat AS nad_lat, n.lng AS nad_lng, n.use AS nad_use,
              (cz.zip5 IS NOT NULL) AS zip_covered,
              ${driftSql} AS drift_m
            FROM cand c
            LEFT JOIN nad n
              ON n.zip5 = c.zip5 AND n.house_num = c.house_num AND n.street_norm = c.street_norm
            LEFT JOIN covered_zips cz
              ON cz.zip5 = c.zip5
          )
          INSERT INTO row_addr_val
          SELECT rid,
            CASE
              WHEN nad_lat IS NOT NULL AND (raw_lat IS NULL OR raw_lng IS NULL) THEN 'pin_corrected'
              WHEN nad_lat IS NOT NULL AND drift_m <= ${DRIFT_SNAP_MIN_M} THEN 'verified'
              WHEN nad_lat IS NOT NULL AND drift_m > ${DRIFT_SNAP_MIN_M} AND drift_m <= ${DRIFT_SNAP_MAX_M} THEN 'pin_corrected'
              WHEN nad_lat IS NOT NULL AND drift_m > ${DRIFT_SNAP_MAX_M} THEN 'unverified_street'
              WHEN zip_covered THEN 'unverified_street'
              ELSE NULL
            END AS address_status,
            CASE
              WHEN nad_lat IS NOT NULL AND (
                raw_lat IS NULL OR raw_lng IS NULL
                OR (drift_m > ${DRIFT_SNAP_MIN_M} AND drift_m <= ${DRIFT_SNAP_MAX_M})
              ) THEN nad_lat
              ELSE NULL
            END AS snap_lat,
            CASE
              WHEN nad_lng IS NOT NULL AND (
                raw_lat IS NULL OR raw_lng IS NULL
                OR (drift_m > ${DRIFT_SNAP_MIN_M} AND drift_m <= ${DRIFT_SNAP_MAX_M})
              ) THEN nad_lng
              ELSE NULL
            END AS snap_lng,
            round(drift_m, 1) AS pin_drift_m,
            nad_use
          FROM joined
          WHERE nad_lat IS NOT NULL OR zip_covered;
        `, { threads: 2 });
        statesValidated += 1;
      }
    } finally {
      fs.rmSync(rawNdjson, { force: true });
      fs.rmSync(normNdjson, { force: true });
      if (resolved.temporary) fs.rmSync(resolved.file, { force: true });
    }
  }
  fs.rmSync(valDir, { recursive: true, force: true });

  // Apply snapped coordinates and validation status onto `rows` BEFORE `foldBlocks` so bad-pin duplicates collapse!
  await run(`
    CREATE TABLE rows_validated AS
      SELECT r.* EXCLUDE (lat, lng),
        coalesce(v.snap_lat, r.lat) AS lat,
        coalesce(v.snap_lng, r.lng) AS lng,
        v.address_status,
        v.pin_drift_m,
        v.nad_use
      FROM rows r
      LEFT JOIN row_addr_val v USING (rid);
    DROP TABLE rows;
    DROP TABLE row_addr_val;
    ALTER TABLE rows_validated RENAME TO rows;
  `, { threads: 2 });

  const stats = rowsOf(await run(`
    SELECT
      count(*) FILTER (WHERE is_place AND address_status = 'verified')::BIGINT AS verified,
      count(*) FILTER (WHERE is_place AND address_status = 'pin_corrected')::BIGINT AS pin_corrected,
      count(*) FILTER (WHERE is_place AND address_status = 'unverified_street')::BIGINT AS unverified_street,
      count(*) FILTER (WHERE is_place AND address_status IS NULL)::BIGINT AS unchecked
    FROM rows
  `))[0];
  log(`address validation (${statesValidated} states validated, ${statesMissing} unavailable): verified=${stats.verified}, pin_corrected=${stats.pin_corrected}, unverified_street=${stats.unverified_street}, unchecked=${stats.unchecked}`);
  return { enabled: statesValidated > 0, states_validated: statesValidated, states_unavailable: statesMissing, ...stats };
}

module.exports = { validateRowAddresses, resolveStateParquet, parseNormalized, DRIFT_SNAP_MIN_M, DRIFT_SNAP_MAX_M };
