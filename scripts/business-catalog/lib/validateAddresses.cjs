'use strict';
// Build-time Address Registry (NAD) validation & bad-pin snapping (docs/product/business-catalog-v2/04-build-plan-and-step-specs.md Step 4).
//
// Streams ONE state at a time against Pantopus's compact Address Registry Parquet (`registry-compact/<STATE>.parquet`),
// keeping DuckDB RAM well under 2 GB and runner disk overhead under ~250 MB.
//
// Rules:
//   - A listing's street is read by the registry's own parser (propertyRecords/compactKey.js) and matched the way the app's
//     address lookup matches it: the same house number, street name and ZIP, with a direction or a street type only ever
//     left out, never different. At the listing's own pin a wrong ZIP, or a wrong direction or type, still counts,
//     as long as the pin is in or near the ZIP or town the listing names (a pin put in the wrong town is at a
//     same-numbered address there more often than not).
//       - pin within 250 m            -> address_status = 'verified' (coordinates unchanged)
//       - pin > 250 m and <= 50 km    -> snap (lat, lng) to registry rooftop/structure point, address_status = 'pin_corrected'
//       - raw point missing           -> populate (lat, lng) from registry point, address_status = 'pin_corrected'
//       - drift > 50 km               -> do NOT blindly teleport across cities/states; address_status = 'unverified_street'
//       - the registry says it is a home -> never move or give a pin; address_status = 'unverified_street' beyond 250 m
//       - several possible streets, none at the pin -> not for us to guess; address_status = 'unverified_street'
//       - pin already among the street's nearest numbers and the point far off -> the pin stays; address_status = 'verified'
//       - the point far from every near number on its own street -> the record is wrong, so no move; 'unverified_street'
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
const { compactKey } = require('../../../backend/services/propertyRecords/compactKey');

const DRIFT_SNAP_MIN_M = 250;
const DRIFT_SNAP_MAX_M = 50000;
// Close enough for the same house number on a street written almost alike to be the same building.
const AT_PIN_M = 100;
// How far from its ZIP's addresses, or from the middle of its town's listings, a pin can be and still be there.
const NEAR_ZIP_M = 5000;
const NEAR_TOWN_M = 50000;
// The registry has a few points in the wrong place. The numbers within a hundred of the listing's on the same street
// tell: a move further than this from a pin that is among them, or to a point further than this from three of them.
const BLOCK_NUMBERS = 100;
const OFF_BLOCK_PIN_M = 600;
const OFF_BLOCK_POINT_M = 1000;

/** SQL for the metres between two points; NULL when either is missing. */
const metresSql = (lat, lng, toLat, toLng) => `CASE
          WHEN ${lat} IS NULL OR ${lng} IS NULL THEN NULL
          ELSE 6371000.0 * 2.0 * asin(least(1.0, sqrt(
            pow(sin(radians(${toLat} - ${lat}) / 2.0), 2)
            + cos(radians(${lat})) * cos(radians(${toLat})) * pow(sin(radians(${toLng} - ${lng}) / 2.0), 2)
          )))
        END`;

/**
 * SQL true when two rows' `street_norm` (and its second part, `street_name`) read as one street: the same name, and each
 * direction and type equal or left out by one of them. The rule propertyRecords/identity.js#onStreet matches by.
 */
const sameRoadSql = (a, b) => {
  const agrees = (part) => `(split_part(${a}.street_norm, '|', ${part}) = split_part(${b}.street_norm, '|', ${part})
              OR split_part(${a}.street_norm, '|', ${part}) = '' OR split_part(${b}.street_norm, '|', ${part}) = '')`;
  return `${a}.street_name = ${b}.street_name AND ${agrees(1)} AND ${agrees(3)} AND ${agrees(4)}`;
};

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
 * `nad_use` columns to `rows`. `eachState(state, file)` runs while a state's registry file is here, so whatever else needs
 * it (lib/storefronts.cjs) doesn't fetch it again.
 */
async function validateRowAddresses({ run, workDir, compactDir = null, eachState = async () => {}, log }) {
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
          SELECT rid, zip5, street, lower(trim(city)) AS town, lat, lng FROM rows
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
            town: row.town,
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
        // From the listing's own pin; NULL when it has none, or there is nothing to measure to.
        const metresTo = (lat, lng) => metresSql('c.lat', 'c.lng', lat, lng);
        const driftSql = metresTo('n.lat', 'n.lng');
        const sameRoad = sameRoadSql('n', 'c');
        const sameStreet = `n.house_num = c.house_num AND ${sameRoad}`;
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
              rid:'BIGINT', zip5:'VARCHAR', house_num:'VARCHAR', street_norm:'VARCHAR', town:'VARCHAR', lat:'DOUBLE', lng:'DOUBLE'
            });
          INSERT INTO row_addr_val
          WITH covered_zips AS (
            SELECT zip5, quantile_cont(lat, 0.01) AS south, quantile_cont(lat, 0.99) AS north,
              quantile_cont(lng, 0.01) AS west, quantile_cont(lng, 0.99) AS east
            FROM nad GROUP BY zip5
          ),
          towns AS (
            SELECT town, median(lat) AS lat, median(lng) AS lng FROM cand
            WHERE town IS NOT NULL AND lat IS NOT NULL AND lng IS NOT NULL GROUP BY town HAVING count(*) >= 5
          ),
          pin_in_area AS (
            SELECT c.rid FROM cand c LEFT JOIN covered_zips z USING (zip5) LEFT JOIN towns t USING (town)
            WHERE (z.zip5 IS NOT NULL
                AND ${metresTo('greatest(z.south, least(z.north, c.lat))', 'greatest(z.west, least(z.east, c.lng))')} <= ${NEAR_ZIP_M})
              OR (t.town IS NOT NULL AND ${metresTo('t.lat', 't.lng')} <= ${NEAR_TOWN_M})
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
            WHERE ${driftSql} <= ${DRIFT_SNAP_MIN_M} AND c.rid IN (SELECT rid FROM pin_in_area)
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
          ),
          -- Each listing about to move, against the near numbers on its own street.
          block AS (
            SELECT j.rid, count(*) AS numbers, min(${driftSql}) AS pin_m,
              min(${metresSql('j.nad_lat', 'j.nad_lng', 'n.lat', 'n.lng')}) AS point_m
            FROM judged j JOIN cand c USING (rid)
            JOIN nad n ON n.zip5 = c.zip5 AND ${sameRoad} AND n.house_num <> c.house_num
              AND abs(try_cast(n.house_num AS BIGINT) - try_cast(c.house_num AS BIGINT)) <= ${BLOCK_NUMBERS}
            WHERE j.snaps GROUP BY j.rid
          ),
          checked AS (
            SELECT j.* EXCLUDE (snaps),
              coalesce(j.snaps AND j.drift_m > ${OFF_BLOCK_PIN_M} AND b.pin_m <= ${DRIFT_SNAP_MIN_M}, FALSE) AS on_block,
              j.snaps AND NOT coalesce(b.numbers >= 3 AND b.point_m > ${OFF_BLOCK_POINT_M}, FALSE) AS snaps
            FROM judged j LEFT JOIN block b USING (rid)
          )
          SELECT rid,
            CASE WHEN at_pin OR on_block THEN 'verified' WHEN snaps THEN 'pin_corrected' ELSE 'unverified_street' END AS address_status,
            CASE WHEN snaps AND NOT on_block THEN nad_lat END AS snap_lat,
            CASE WHEN snaps AND NOT on_block THEN nad_lng END AS snap_lng,
            round(drift_m, 1) AS pin_drift_m,
            nad_use
          FROM checked;
          DROP TABLE nad;
          DROP TABLE cand;
        `, { threads: 2 });
        statesValidated += 1;
      }
      await eachState(state, resolved.file);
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

module.exports = {
  validateRowAddresses, resolveStateParquet, metresSql, sameRoadSql,
  DRIFT_SNAP_MIN_M, DRIFT_SNAP_MAX_M, NEAR_ZIP_M, BLOCK_NUMBERS, OFF_BLOCK_POINT_M,
};
