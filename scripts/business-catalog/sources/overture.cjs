'use strict';
// Overture Maps places (theme=places/type=place), the United States rows, every field, as Parquet: the raw copy the
// rest of the build reads. CDLA Permissive 2.0, with Apache 2.0 for its Foursquare part and CC0 for its AllThePlaces
// part (docs/product/business-graph/07-data-design.md, 2.1). Overture's places theme has no OpenStreetMap data.
// Read from Overture's public bucket with DuckDB, as scripts/property-index/sources/address/overture.cjs reads its
// addresses. A regional build reads only the row groups inside its states' box.

const fs = require('node:fs');
const path = require('node:path');
const { duck, literal } = require('../lib/duck.cjs');
const { boxAround } = require('../lib/states.cjs');

const STAC = 'https://stac.overturemaps.org/catalog.json';

/** The newest release Overture lists (e.g. '2026-11-18.0'), unless OVERTURE_RELEASE names one. */
async function latestRelease() {
  if (process.env.OVERTURE_RELEASE) return process.env.OVERTURE_RELEASE;
  const response = await fetch(STAC, { signal: AbortSignal.timeout(30000) });
  if (!response.ok) throw new Error(`Overture's release list answered ${response.status}`);
  const catalog = await response.json();
  if (!/^\d{4}-\d{2}-\d{2}\.\d+$/.test(catalog.latest || '')) throw new Error('Overture lists no latest release');
  return catalog.latest;
}

/**
 * Writes <rawDir>/overture/<release date>/<us|us-WA-OR>.parquet unless it is already there.
 * @returns {Promise<{file: string, release: string, date: string}>}
 */
async function fetchPlaces({ release, states, rawDir, log }) {
  const date = release.slice(0, 10);
  const dir = path.join(rawDir, 'overture', date);
  const file = path.join(dir, states ? `us-${states.join('-')}.parquet` : 'us.parquet');
  if (fs.existsSync(file)) {
    log(`overture ${release}: using ${path.relative(rawDir, file)}`);
    return { file, release, date };
  }
  fs.mkdirSync(dir, { recursive: true });
  const box = boxAround(states);
  const inBox = box
    ? `AND bbox.xmin BETWEEN ${box[0]} AND ${box[2]} AND bbox.ymin BETWEEN ${box[1]} AND ${box[3]}`
    : '';
  const started = Date.now();
  const partial = `${file}.part`;
  await duck(`COPY (
      SELECT * EXCLUDE (theme, type)
      FROM read_parquet(${literal(`s3://overturemaps-us-west-2/release/${release}/theme=places/type=place/*.parquet`)})
      WHERE addresses[1].country = 'US' ${inBox}
    ) TO ${literal(partial)} (FORMAT PARQUET, COMPRESSION ZSTD)`);
  fs.renameSync(partial, file);
  log(`overture ${release}: fetched in ${Math.round((Date.now() - started) / 1000)} s, ${(fs.statSync(file).size / 1e6).toFixed(1)} MB`);
  return { file, release, date };
}

module.exports = { latestRelease, fetchPlaces };
