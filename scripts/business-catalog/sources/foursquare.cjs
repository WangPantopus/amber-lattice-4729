'use strict';
// Foursquare Open Source Places (Apache 2.0; keep Foursquare's NOTICE with any copy passed on), through the Places
// Portal's Iceberg catalog, which needs a free account's token: FSQ_PORTAL_TOKEN. Without one the build goes on
// without Foursquare (Overture already carries part of it) and the report says so. Foursquare's old public bucket was
// retired in October 2025. Its dates are the best open sign of a business still being open: date_closed marks a
// listing closed, date_refreshed is its source date.
//
// Not yet run against the real catalog: no token existed when this was written. The names come from the portal's own
// DuckDB snippet (endpoint, warehouse 'places', table datasets.places_os).

const fs = require('node:fs');
const path = require('node:path');
const { duck, literal } = require('../lib/duck.cjs');
const { COUNTRIES_SQL, placeStateSql, stateCodeSql } = require('../lib/states.cjs');

const ENDPOINT = 'https://catalog.h3-hub.foursquare.com/iceberg';

/** Whether a token is set; the build skips Foursquare cleanly when not. */
const configured = () => Boolean(process.env.FSQ_PORTAL_TOKEN);

/**
 * Writes <rawDir>/foursquare/<today>/<us|us-WA-OR>.parquet unless it is already there. The token never reaches a log:
 * the SQL goes to DuckDB on its standard input, and any error is printed with the token blanked.
 */
async function fetchPlaces({ states, rawDir, today, log }) {
  const token = process.env.FSQ_PORTAL_TOKEN;
  const dir = path.join(rawDir, 'foursquare', today);
  const file = path.join(dir, states ? `us-${states.join('-')}.parquet` : 'us.parquet');
  if (fs.existsSync(file)) {
    log(`foursquare: using ${path.relative(rawDir, file)}`);
    return { file, date: today };
  }
  fs.mkdirSync(dir, { recursive: true });
  const started = Date.now();
  const partial = `${file}.part`;
  const inStates = states ? `AND ${stateCodeSql(`(${placeStateSql('country', 'region')})`)} IN (${states.map((s) => `'${s}'`).join(',')})` : '';
  try {
    await duck(`INSTALL httpfs; LOAD httpfs; INSTALL iceberg; LOAD iceberg;
      CREATE SECRET fsq_portal (TYPE ICEBERG, TOKEN ${literal(token)});
      ATTACH 'places' AS fsq (TYPE iceberg, SECRET fsq_portal, ENDPOINT ${literal(ENDPOINT)});
      COPY (
        SELECT fsq_place_id, name, latitude, longitude, address, locality, region, postcode, country,
               date_created, date_refreshed, date_closed, tel, website, email, facebook_id, instagram, twitter,
               fsq_category_ids, fsq_category_labels, unresolved_flags
        FROM fsq.datasets.places_os
        WHERE country IN (${COUNTRIES_SQL}) ${inStates}
      ) TO ${literal(partial)} (FORMAT PARQUET, COMPRESSION ZSTD)`, { secrets: [token] });
  } catch (error) {
    fs.rmSync(partial, { force: true });
    throw error;
  }
  fs.renameSync(partial, file);
  log(`foursquare: fetched in ${Math.round((Date.now() - started) / 1000)} s, ${(fs.statSync(file).size / 1e6).toFixed(1)} MB`);
  return { file, date: today };
}

module.exports = { configured, fetchPlaces };
