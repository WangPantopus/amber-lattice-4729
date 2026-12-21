'use strict';
// Build-time Address Registry (NAD) validation & bad-pin snapping (docs/product/business-catalog-v2/04-build-plan-and-step-specs.md Step 4).
//
// Streams ONE state at a time against Pantopus's compact Address Registry Parquet (`registry-compact/<STATE>.parquet`),
// keeping DuckDB RAM well under 2 GB and runner disk overhead under ~250 MB.
//
// Rules:
//   - A listing's street is read by the registry's own parser (exportCompact.cjs#compactKey) and matched the way the app's
//     address lookup matches it: the same house number, street name and ZIP, with a direction or a street type only ever
//     left out, never different. At the listing's own pin a wrong ZIP, or a wrong direction or type, still counts.
//       - pin within 250 m            -> address_status = 'verified' (coordinates unchanged)
//       - pin > 250 m and <= 50 km    -> snap (lat, lng) to registry rooftop/structure point, address_status = 'pin_corrected'
//       - raw point missing           -> populate (lat, lng) from registry point, address_status = 'pin_corrected'
//       - drift > 50 km               -> do NOT blindly teleport across cities/states; address_status = 'unverified_street'
//       - the registry says it is a home -> never move or give a pin; address_status = 'unverified_street' beyond 250 m
//       - several possible streets, none at the pin -> not for us to guess; address_status = 'unverified_street'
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
const { compactKey } = require('../../property-index/lib/exportCompact.cjs');

const DRIFT_SNAP_MIN_M = 250;
const DRIFT_SNAP_MAX_M = 50000;
// Close enough for the same house number on a street written almost alike to be the same building.
const AT_PIN_M = 100;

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

      // Read each street in Node with the registry's own parser.
      const outFd = fs.openSync(normNdjson, 'w');
      let candCount = 0;
      try {
        let buf = '';
        for await (const line of lines(fs.createReadStream(rawNdjson))) {
          if (!line) continue;
          const row = JSON.parse(line);
          const norm = compactKey(row.street, row.zip5, state);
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
        // Equal, or one side doesn't say: the rule propertyRecords/identity.js#onStreet matches by.
        const agrees = (part) => `(split_part(n.street_norm, '|', ${part}) = split_part(c.street_norm, '|', ${part})
              OR split_part(n.street_norm, '|', ${part}) = '' OR split_part(c.street_norm, '|', ${part}) = '')`;
        const sameStreet = `n.house_num = c.house_num AND n.street_name = c.street_name
              AND ${agrees(1)} AND ${agrees(3)} AND ${agrees(4)}`;
        // The same street as people write it: OB RILEY and O B RILEY, HWY 99 and HWY 99N, LOWER BOONES FRY and BOONES FRY.
        const bare = (row) => `coalesce(nullif(regexp_extract(${row}.street_name, '^(?:HWY )?(\\d+)[A-Z]?$', 1), ''), replace(${row}.street_name, ' ', ''))`;
        const alike = `(${bare('n')} = ${bare('c')}
              OR contains(' ' || n.street_name || ' ', ' ' || c.street_name || ' ')
              OR contains(' ' || c.street_name || ' ', ' ' || n.street_name || ' '))`;
        await run(`
          CREATE TEMP TABLE nad AS
            SELECT zip5, house_num, street_norm, split_part(street_norm, '|', 2) AS street_name, lat, lng, use
            FROM read_parquet(${literal(resolved.file)})
            QUALIFY row_number() OVER (
              PARTITION BY zip5, house_num, street_norm
              ORDER BY CASE quality WHEN 'rooftop' THEN 0 WHEN 'entrance' THEN 1 WHEN 'structure' THEN 2 WHEN 'site' THEN 3 ELSE 9 END
            ) = 1;
          CREATE TEMP TABLE cand AS
            SELECT *, split_part(street_norm, '|', 2) AS street_name
            FROM read_json(${literal(normNdjson)}, format='newline_delimited', columns={
              rid:'BIGINT', zip5:'VARCHAR', house_num:'VARCHAR', street_norm:'VARCHAR', lat:'DOUBLE', lng:'DOUBLE'
            });
          INSERT INTO row_addr_val
          WITH covered_zips AS (
            SELECT DISTINCT zip5 FROM nad
          ),
          possible AS (
            SELECT c.rid, n.lat AS nad_lat, n.lng AS nad_lng, n.use AS nad_use,
              (n.street_norm = c.street_norm) AS written_alike, ${driftSql} AS drift_m
            FROM cand c
            JOIN nad n ON n.zip5 = c.zip5 AND ${sameStreet}
            UNION ALL
            SELECT c.rid, n.lat, n.lng, n.use, (n.street_norm = c.street_norm), ${driftSql}
            FROM cand c
            JOIN nad n ON n.zip5 <> c.zip5 AND ${sameStreet}
            WHERE ${driftSql} <= ${DRIFT_SNAP_MIN_M}
            UNION ALL
            SELECT c.rid, n.lat, n.lng, n.use, FALSE, ${driftSql}
            FROM cand c
            JOIN nad n ON n.zip5 = c.zip5 AND n.house_num = c.house_num AND NOT (${sameStreet}) AND ${alike}
            WHERE ${driftSql} <= ${AT_PIN_M}
          ),
          -- The address at the pin first, then the one written alike. One that only leaves a part out has to be the only one.
          picked AS (
            SELECT *, count(*) OVER (PARTITION BY rid) AS choices
            FROM possible
            QUALIFY row_number() OVER (
              PARTITION BY rid
              ORDER BY coalesce(drift_m <= ${DRIFT_SNAP_MIN_M}, FALSE) DESC, written_alike DESC, drift_m NULLS LAST, nad_lat, nad_lng
            ) = 1
          ),
          found AS (
            SELECT * FROM picked
            WHERE written_alike OR choices = 1 OR drift_m <= ${DRIFT_SNAP_MIN_M}
          ),
          judged AS (
            SELECT c.rid, f.nad_lat, f.nad_lng, f.nad_use, f.drift_m,
              coalesce(f.drift_m <= ${DRIFT_SNAP_MIN_M}, FALSE) AS at_pin,
              f.nad_lat IS NOT NULL AND f.nad_use IS DISTINCT FROM 'residential'
                AND (f.drift_m IS NULL OR (f.drift_m > ${DRIFT_SNAP_MIN_M} AND f.drift_m <= ${DRIFT_SNAP_MAX_M})) AS snaps
            FROM cand c
            LEFT JOIN found f USING (rid)
            WHERE f.nad_lat IS NOT NULL OR c.zip5 IN (SELECT zip5 FROM covered_zips)
          )
          SELECT rid,
            CASE WHEN at_pin THEN 'verified' WHEN snaps THEN 'pin_corrected' ELSE 'unverified_street' END AS address_status,
            CASE WHEN snaps THEN nad_lat END AS snap_lat,
            CASE WHEN snaps THEN nad_lng END AS snap_lng,
            round(drift_m, 1) AS pin_drift_m,
            nad_use
          FROM judged;
          DROP TABLE nad;
          DROP TABLE cand;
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

module.exports = { validateRowAddresses, resolveStateParquet, DRIFT_SNAP_MIN_M, DRIFT_SNAP_MAX_M };
