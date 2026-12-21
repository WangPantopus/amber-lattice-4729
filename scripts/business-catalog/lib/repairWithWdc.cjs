'use strict';
// Build-time Web Data Commons (schema.org/LocalBusiness) address repair pass for stale or unverified listings
// (docs/product/business-catalog-v2/04-build-plan-and-step-specs.md Step 7a).
//
// Runs right AFTER Step 4 `validateRowAddresses()` and BEFORE `foldBlocks` so repaired addresses snap to
// verified NAD rooftop coordinates and collapse duplicates naturally inside the tie pass.
//
// Strict anti-corporate-HQ safety guards (every gate is mandatory):
//   1. Scope: ONLY stale/unverified commercial place listings with an owned `website_domain`
//      (`address_status = 'unverified_street'` OR frozen Microsoft Overture `<= 2025-10-20`).
//      Never touches home-like listings, individuals, practitioners, or non-commercial rows.
//   2. NAD Existence: the WDC candidate `(zip5, house_num, street_norm)` MUST exist in Pantopus's compact
//      Address Registry (`registry-compact/<STATE>.parquet`) for the same state.
//   3. Spatial / Local Guard:
//      - When the listing has coordinates, the NAD rooftop for the WDC address MUST be <= 5,000 m (5 km)
//        from the listing's existing pin (blocks corporate HQs and distant branches 100%).
//      - When the listing has no coordinates, the WDC city must match (case-insensitive) OR share zip3.
//   4. Identity Match:
//      - `unverified_street` rows accept exact normalized URL, `(website_domain + phone_e164)`, or
//        `(website_domain + namesAgree)`.
//      - Frozen Microsoft rows whose current street IS already in NAD require exact normalized URL or
//        `(website_domain + phone_e164)` (stronger proof before replacing an existing NAD street).
//   5. Unambiguous Winner & Residential Guard:
//      - If more than one distinct NAD-verified address passes Gates 1-4 for the same listing `rid`, SKIP it.
//      - If NAD tags the candidate building as `residential`, require an exact URL or phone match.
//
// Prints counts only (never a business name, URL, or street address).

const fs = require('node:fs');
const path = require('node:path');
const { rowsOf, literal } = require('./duck.cjs');
const { lines } = require('./lines.cjs');
const { resolveStateParquet } = require('./validateAddresses.cjs');
const { resolveWdcParquet, normalizeUrl } = require('../sources/wdc.cjs');
const { namesAgree } = require('../../../backend/utils/businessTieRule.js');

const MAX_REPAIR_DISTANCE_M = 5000;

function haversineMeters(lat1, lng1, lat2, lng2) {
  const rad = Math.PI / 180;
  const a = Math.sin(((lat2 - lat1) * rad) / 2) ** 2
    + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(((lng2 - lng1) * rad) / 2) ** 2;
  return 6371000 * 2 * Math.asin(Math.min(1, Math.sqrt(a)));
}

function cleanCity(c) {
  return String(c || '').trim().toLowerCase().replace(/[^a-z0-9 ]+/g, '').replace(/\s+/g, ' ');
}

/**
 * Repairs eligible stale/unverified rows in DuckDB table `rows` using a WDC LocalBusiness Parquet extract
 * validated against Pantopus's per-state compact Address Registry Parquet.
 */
async function repairRowsWithWdc({ run, workDir, wdcParquet = null, compactDir = null, log }) {
  const resolvedWdc = resolveWdcParquet({ wdcParquet, workDir: path.join(workDir, 'wdc-repair'), log });
  if (!resolvedWdc) {
    return { enabled: false, states_checked: 0, eligible_rows: 0, repaired: 0, repaired_unverified: 0, repaired_frozen_msft: 0, skipped_ambiguous: 0 };
  }

  const s3Bucket = compactDir ? null : (process.env.PROPERTY_INDEX_BUCKET || '').trim().replace(/^s3:\/\//, '').replace(/\/+$/, '');
  const s3Prefix = (process.env.ADDRESS_REGISTRY_COMPACT_PREFIX || 'index/registry-compact').replace(/^\/+|\/+$/g, '');
  const s3Region = (process.env.PROPERTY_INDEX_REGION || 'us-west-2').trim();

  if (!compactDir && !s3Bucket) {
    if (resolvedWdc.temporary) fs.rmSync(resolvedWdc.file, { force: true });
    log('wdc repair: compact Address Registry unavailable (required for NAD anti-HQ guard); skipping');
    return { enabled: false, states_checked: 0, eligible_rows: 0, repaired: 0, repaired_unverified: 0, repaired_frozen_msft: 0, skipped_ambiguous: 0 };
  }

  const repairDir = path.join(workDir, 'wdc-repair');
  fs.mkdirSync(repairDir, { recursive: true });

  const frozenExpr = `coalesce(
    source = 'overture'
    AND lower(coalesce(ovt_dataset, '')) = 'microsoft'
    AND coalesce(try_cast(substr(ovt_version, 1, 10) AS DATE), source_date) <= DATE '2025-10-20',
    FALSE
  )`;

  let statesChecked = 0;
  let eligibleTotal = 0;
  let repaired = 0;
  let repairedUnverified = 0;
  let repairedFrozenMsft = 0;
  let skippedAmbiguous = 0;

  try {
    const states = rowsOf(await run(`
      SELECT DISTINCT state FROM rows
      WHERE is_place AND NOT home_like_kind AND NOT is_practitioner AND not_commercial_kind IS NULL
        AND state IS NOT NULL AND website_domain IS NOT NULL
        AND (address_status = 'unverified_street' OR ${frozenExpr})
      ORDER BY state
    `)).map((r) => r.state).filter((s) => /^[A-Z]{2}$/.test(s));

    const patchesPath = path.join(repairDir, 'wdc-patches.ndjson');
    const patchFd = fs.openSync(patchesPath, 'w');
    let patchBuf = '';

    try {
      for (const state of states) {
        const resolvedNad = resolveStateParquet(state, { compactDir, s3Bucket, s3Prefix, s3Region, tempDir: repairDir });
        if (!resolvedNad) continue;

        const candFile = path.join(repairDir, `wdc-cand-${state}.ndjson`);
        try {
          // Join eligible stale/unverified listings in this state with WDC rows on the same (state, website_domain)
          // AND enforce Gate 2 (NAD existence in compact Address Registry) directly inside DuckDB!
          const countRow = rowsOf(await run(`
            SELECT count(*)::BIGINT AS n FROM rows
            WHERE is_place AND NOT home_like_kind AND NOT is_practitioner AND not_commercial_kind IS NULL
              AND state = ${literal(state)} AND website_domain IS NOT NULL
              AND (address_status = 'unverified_street' OR ${frozenExpr})
          `))[0];
          eligibleTotal += Number(countRow?.n || 0);
          if (!countRow || Number(countRow.n) === 0) continue;

          await run(`
            COPY (
              WITH elig AS (
                SELECT rid, name, street, city, state, zip5, lat, lng, phone_e164, website, website_domain,
                  CAST(source_date AS VARCHAR) AS source_date, address_status, (${frozenExpr}) AS is_frozen_msft
                FROM rows
                WHERE is_place AND NOT home_like_kind AND NOT is_practitioner AND not_commercial_kind IS NULL
                  AND state = ${literal(state)} AND website_domain IS NOT NULL
                  AND (address_status = 'unverified_street' OR ${frozenExpr})
              ),
              nad AS (
                SELECT zip5, house_num, street_norm, lat AS nad_lat, lng AS nad_lng, use AS nad_use
                FROM read_parquet(${literal(resolvedNad.file)})
                QUALIFY row_number() OVER (
                  PARTITION BY zip5, house_num, street_norm
                  ORDER BY CASE quality WHEN 'rooftop' THEN 0 WHEN 'entrance' THEN 1 WHEN 'structure' THEN 2 WHEN 'site' THEN 3 ELSE 9 END
                ) = 1
              ),
              wdc_nad AS (
                SELECT w.release_date, w.website_domain, w.url_norm, w.name AS wdc_name,
                  w.street AS wdc_street, w.city AS wdc_city, w.state AS wdc_state, w.zip5 AS wdc_zip5,
                  w.house_num, w.street_norm, w.phone_e164 AS wdc_phone,
                  n.nad_lat, n.nad_lng, n.nad_use
                FROM read_parquet(${literal(resolvedWdc.file)}) w
                INNER JOIN nad n
                  ON n.zip5 = w.zip5 AND n.house_num = w.house_num AND n.street_norm = w.street_norm
                WHERE w.state = ${literal(state)}
              )
              SELECT e.rid, e.name, e.street, e.city, e.state, e.zip5, e.lat, e.lng,
                e.phone_e164, e.website, e.source_date, e.address_status, e.is_frozen_msft,
                w.release_date AS wdc_release_date, w.url_norm AS wdc_url_norm, w.wdc_name,
                w.wdc_street, w.wdc_city, w.wdc_state, w.wdc_zip5, w.house_num, w.street_norm,
                w.wdc_phone, w.nad_lat, w.nad_lng, w.nad_use
              FROM elig e
              INNER JOIN wdc_nad w
                ON w.website_domain = e.website_domain
              ORDER BY e.rid
            ) TO ${literal(candFile)} (FORMAT JSON);
          `, { threads: 2 });

          // Evaluate Gates 3, 4, and 5 per `rid` in streaming order (O(1) memory per rid).
          let currentRid = null;
          let group = [];

          const evaluateGroup = (items) => {
            if (!items.length) return;
            const row = items[0];
            const rowUrlNorm = normalizeUrl(row.website);
            const hasCoords = row.lat != null && row.lng != null;
            const rowCity = cleanCity(row.city);
            const rowZip3 = row.zip5 ? String(row.zip5).slice(0, 3) : null;
            const isUnverified = row.address_status === 'unverified_street';

            // Deduplicate qualifying candidates by exact NAD street key `(zip5, house_num, street_norm)`
            const passing = new Map();
            for (const c of items) {
              // Gate 2b: same state already enforced in SQL; double-check here
              if (c.wdc_state !== row.state) continue;

              // Gate 3: Anti-corporate-HQ spatial / local proximity guard
              let distM = null;
              if (hasCoords) {
                distM = haversineMeters(row.lat, row.lng, c.nad_lat, c.nad_lng);
                if (distM > MAX_REPAIR_DISTANCE_M) continue;
              } else {
                const sameCity = Boolean(rowCity) && rowCity === cleanCity(c.wdc_city);
                const sameZip3 = Boolean(rowZip3) && rowZip3 === String(c.wdc_zip5 || '').slice(0, 3);
                if (!sameCity && !sameZip3) continue;
              }

              // Gate 4: Identity match tier (exact URL > phone > name)
              const urlMatch = Boolean(rowUrlNorm && c.wdc_url_norm && rowUrlNorm === c.wdc_url_norm);
              const phoneMatch = Boolean(row.phone_e164 && c.wdc_phone && row.phone_e164 === c.wdc_phone);
              const nameMatch = Boolean(row.name && c.wdc_name && namesAgree(row.name, c.wdc_name));

              if (isUnverified) {
                if (!urlMatch && !phoneMatch && !nameMatch) continue;
              } else {
                // Row is frozen Microsoft whose existing street IS in NAD -> require strong URL or phone proof
                // and a newer WDC release date than the existing source_date.
                if (!urlMatch && !phoneMatch) continue;
                if (row.source_date && c.wdc_release_date && c.wdc_release_date <= row.source_date) continue;
              }

              // Gate 5: Residential building guard (require exact URL or phone match before assigning a residential building)
              if (c.nad_use === 'residential' && !urlMatch && !phoneMatch) continue;

              const matchRank = urlMatch ? 3 : (phoneMatch ? 2 : 1);
              const addrKey = `${c.wdc_zip5}|${c.house_num}|${c.street_norm}`;
              const prev = passing.get(addrKey);
              if (!prev || matchRank > prev.matchRank) {
                passing.set(addrKey, { c, matchRank, distM });
              }
            }

            if (passing.size === 0) return;

            // Keep only the highest match-rank tier; if multiple distinct addresses tie at the top tier, skip as ambiguous.
            const bestRank = Math.max(...[...passing.values()].map((p) => p.matchRank));
            const top = [...passing.values()].filter((p) => p.matchRank === bestRank);
            if (top.length > 1) {
              skippedAmbiguous += 1;
              return;
            }

            const winner = top[0].c;
            // Honest source date: use the winning WDC release date (never keep a stale/misleading upstream date).
            const nextDate = winner.wdc_release_date || row.source_date;
            repaired += 1;
            if (isUnverified) repairedUnverified += 1;
            else repairedFrozenMsft += 1;

            patchBuf += `${JSON.stringify({
              rid: Number(row.rid),
              street: winner.wdc_street,
              city: winner.wdc_city || row.city,
              state: winner.wdc_state,
              zip5: winner.wdc_zip5,
              postcode: winner.wdc_zip5,
              lat: winner.nad_lat,
              lng: winner.nad_lng,
              source_date: nextDate || null,
              address_status: 'wdc_verified',
              pin_drift_m: top[0].distM != null ? Math.round(top[0].distM * 10) / 10 : null,
              nad_use: winner.nad_use || null,
            })}\n`;
            if (patchBuf.length >= 256 * 1024) {
              fs.writeSync(patchFd, patchBuf);
              patchBuf = '';
            }
          };

          for await (const line of lines(fs.createReadStream(candFile))) {
            if (!line) continue;
            const item = JSON.parse(line);
            const rid = Number(item.rid);
            if (rid !== currentRid) {
              evaluateGroup(group);
              currentRid = rid;
              group = [item];
            } else {
              group.push(item);
            }
          }
          evaluateGroup(group);
          statesChecked += 1;
        } finally {
          fs.rmSync(candFile, { force: true });
          if (resolvedNad.temporary) fs.rmSync(resolvedNad.file, { force: true });
        }
      }
      if (patchBuf) fs.writeSync(patchFd, patchBuf);
    } finally {
      fs.closeSync(patchFd);
    }

    if (repaired > 0) {
      await run(`
        CREATE TEMP TABLE wdc_patches AS
          SELECT * FROM read_json(${literal(patchesPath)}, format='newline_delimited', columns={
            rid:'BIGINT', street:'VARCHAR', city:'VARCHAR', state:'VARCHAR', zip5:'VARCHAR', postcode:'VARCHAR',
            lat:'DOUBLE', lng:'DOUBLE', source_date:'VARCHAR', address_status:'VARCHAR',
            pin_drift_m:'DOUBLE', nad_use:'VARCHAR'
          });
        CREATE TABLE rows_wdc AS
          SELECT
            r.* EXCLUDE (street, city, state, zip5, postcode, lat, lng, source_date, address_status, pin_drift_m, nad_use),
            coalesce(p.street, r.street) AS street,
            coalesce(p.city, r.city) AS city,
            coalesce(p.state, r.state) AS state,
            coalesce(p.zip5, r.zip5) AS zip5,
            coalesce(p.postcode, r.postcode) AS postcode,
            coalesce(p.lat, r.lat) AS lat,
            coalesce(p.lng, r.lng) AS lng,
            coalesce(try_cast(p.source_date AS DATE), r.source_date) AS source_date,
            coalesce(p.address_status, r.address_status) AS address_status,
            coalesce(p.pin_drift_m, r.pin_drift_m) AS pin_drift_m,
            coalesce(p.nad_use, r.nad_use) AS nad_use
          FROM rows r
          LEFT JOIN wdc_patches p USING (rid);
        DROP TABLE rows;
        DROP TABLE wdc_patches;
        ALTER TABLE rows_wdc RENAME TO rows;
      `, { threads: 2 });
    }
    fs.rmSync(patchesPath, { force: true });
  } finally {
    if (resolvedWdc.temporary) fs.rmSync(resolvedWdc.file, { force: true });
    fs.rmSync(repairDir, { recursive: true, force: true });
  }

  log(`wdc repair (${statesChecked} states): eligible=${eligibleTotal}, repaired=${repaired} (unverified=${repairedUnverified}, frozen_msft=${repairedFrozenMsft}), skipped_ambiguous=${skippedAmbiguous}`);
  return {
    enabled: true,
    states_checked: statesChecked,
    eligible_rows: eligibleTotal,
    repaired,
    repaired_unverified: repairedUnverified,
    repaired_frozen_msft: repairedFrozenMsft,
    skipped_ambiguous: skippedAmbiguous,
  };
}

module.exports = { repairRowsWithWdc, MAX_REPAIR_DISTANCE_M };
