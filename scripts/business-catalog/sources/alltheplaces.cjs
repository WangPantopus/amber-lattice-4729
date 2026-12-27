'use strict';
// AllThePlaces (CC0): chain locations read from each brand's own store finder, with what Overture leaves out, opening
// hours above all, and the store's own page. Read from its latest weekly run's output directly: one zip of GeoJSON
// files, one per spider, one feature a line. The United States features are kept, written as one Parquet file (the
// raw copy: every field the catalog uses, untouched, plus the hours read into rows). Anything that names
// OpenStreetMap as its source is left out: nothing from OpenStreetMap enters the catalog (07-data-design.md, 7.2).

const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { duck, literal, rowsOf } = require('../lib/duck.cjs');
const { STATES, TERRITORIES } = require('../lib/states.cjs');
const { parseOpeningHours } = require('../lib/hours.cjs');
const { lines } = require('../lib/lines.cjs');

const LATEST = 'https://data.alltheplaces.xyz/runs/latest.json';
const HISTORY = 'https://data.alltheplaces.xyz/runs/history.json';
const OSM = /openstreetmap|overpass|\bosm\b/i;
// Each spider says what kind of list it reads: brands' store finders (most), governments, aggregators, and these two.
const NOT_BUSINESSES = new Set(['S_ATP_ADDRESSES', 'S_ATP_INFRASTRUCTURE']);
// The tags that say what a place is, most telling first. A bare "yes" doesn't: a Shell with a store is shop=yes, amenity=fuel.
const KIND_TAGS = ['shop', 'amenity', 'craft', 'office', 'healthcare', 'leisure', 'tourism', 'club', 'man_made', 'natural'];
// A store finder that breaks comes back nearly empty: on December 19 Safeway's had 188 of its 1,947 rows, Wells Fargo's none.
const BROKEN_UNDER = 0.5;
const KEEP_DAYS = 60;
const NAME_TO_CODE = Object.fromEntries(Object.entries(STATES).map(([code, [name]]) => [name.toUpperCase(), code]));

/**
 * The run to read: ATP_RUN names one (its id), otherwise the newest finished run. latest.json and history.json are
 * both read: the site's cache has been seen serving a week-old latest.json beside a current history.
 */
async function latestRun() {
  if (process.env.ATP_RUN) {
    return {
      run_id: process.env.ATP_RUN,
      output_url: `https://alltheplaces-data.openaddresses.io/runs/${process.env.ATP_RUN}/output.zip`,
    };
  }
  const runs = [];
  for (const url of [LATEST, HISTORY]) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(30000) });
      if (!response.ok) continue;
      const body = await response.json();
      runs.push(...(Array.isArray(body) ? body.slice(-10) : [body]));
    } catch {
      // The other list may still answer.
    }
  }
  const finished = runs
    .filter((run) => /^\d{4}-\d{2}-\d{2}-/.test(run.run_id || '') && run.output_url && run.end_time)
    .sort((a, b) => b.run_id.localeCompare(a.run_id));
  if (!finished.length) throw new Error('AllThePlaces lists no finished run');
  return finished[0];
}

function stateCode(word) {
  const text = String(word || '').trim().toUpperCase().replace(/^US-/, '');
  if (STATES[text]) return text;
  return NAME_TO_CODE[text] || null;
}

function download(url, file, log) {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const curl = spawn('curl', ['-fsSL', '--retry', '3', '-o', `${file}.part`, url], { stdio: ['ignore', 'ignore', 'pipe'] });
    let complaint = '';
    curl.stderr.on('data', (text) => { complaint += text; });
    curl.on('error', reject);
    curl.on('close', (code) => {
      if (code !== 0) return reject(new Error(`Downloading AllThePlaces failed (curl ${code}): ${complaint.slice(0, 200)}`));
      fs.renameSync(`${file}.part`, file);
      log(`alltheplaces: downloaded ${(fs.statSync(file).size / 1e9).toFixed(2)} GB in ${Math.round((Date.now() - started) / 1000)} s`);
      return resolve();
    });
  });
}

const HERE = new RegExp(`"addr:country": ?"(?:US|${Object.keys(TERRITORIES).join('|')})`);

/** One feature line as the row the catalog keeps, or null when it isn't a United States place in `states`. */
function rowOf(feature, spider, lineage, states) {
  const p = feature.properties || {};
  const country = String(p['addr:country'] || '').toUpperCase();
  if (country && country !== 'US' && country !== 'USA' && !TERRITORIES[country]) return null;
  if (!country && !spider.endsWith('_us')) return null;
  if (OSM.test(String(p['@source_uri'] || '')) || OSM.test(spider)) return 'osm';
  const state = TERRITORIES[country] ? country : stateCode(p['addr:state']);
  if (states && !states.has(state)) return null;
  const point = feature.geometry && feature.geometry.type === 'Point' ? feature.geometry.coordinates : null;
  const street = p['addr:street_address']
    || [p['addr:housenumber'], p['addr:street']].filter(Boolean).join(' ')
    || null;
  const kindTag = KIND_TAGS.find((tag) => typeof p[tag] === 'string' && p[tag] !== 'yes');
  const hours = parseOpeningHours(p.opening_hours);
  return {
    atp_id: String(feature.id || ''),
    spider,
    lineage,
    name: p.name || p.brand || null,
    brand: p.brand || null,
    brand_wikidata: p['brand:wikidata'] || null,
    street,
    city: p['addr:city'] || null,
    state,
    postcode: p['addr:postcode'] ? String(p['addr:postcode']) : null,
    phone: p.phone ? String(p.phone).split(';')[0] : null,
    website: p.website ? String(p.website).split(';')[0] : null,
    email: p.email ? String(p.email).split(';')[0] : null,
    opening_hours: p.opening_hours ? String(p.opening_hours).slice(0, 300) : null,
    hours_json: hours ? JSON.stringify(hours) : null,
    category: kindTag ? `${kindTag}=${p[kindTag]}` : null,
    located_in: p.located_in || null,
    lng: point && Number.isFinite(point[0]) ? point[0] : null,
    lat: point && Number.isFinite(point[1]) ? point[1] : null,
  };
}

/**
 * Writes <rawDir>/alltheplaces/<run date>/<us|us-WA-OR>.parquet unless it is already there. `zip` reuses an
 * output.zip already downloaded; otherwise it is downloaded into `workDir` and deleted afterwards.
 */
async function fetchPlaces({ run, zip, states, rawDir, workDir, log }) {
  const date = run.run_id.slice(0, 10);
  const dir = path.join(rawDir, 'alltheplaces', date);
  const file = path.join(dir, states ? `us-${states.join('-')}.parquet` : 'us.parquet');
  if (fs.existsSync(file)) {
    log(`alltheplaces ${run.run_id}: using ${path.relative(rawDir, file)}`);
    return { file, run: run.run_id, date };
  }
  fs.mkdirSync(dir, { recursive: true });
  let zipFile = zip;
  let downloaded = false;
  if (!zipFile) {
    zipFile = path.join(workDir, `alltheplaces-${run.run_id}.zip`);
    if (!fs.existsSync(zipFile)) {
      await download(run.output_url, zipFile, log);
      downloaded = true;
    }
  }
  const ndjson = path.join(workDir, `alltheplaces-${date}.ndjson`);
  const out = fs.createWriteStream(ndjson);
  const wanted = states ? new Set(states) : null;
  const counts = { lines: 0, features: 0, kept: 0, osm: 0, with_hours: 0, spiders: new Set(), lineages: {} };
  const started = Date.now();
  // unzip streams every entry, one after another; each file's first line names its spider.
  const unzip = spawn('unzip', ['-p', zipFile, 'output/*.geojson'], { stdio: ['ignore', 'pipe', 'pipe'] });
  let complaint = '';
  unzip.stderr.on('data', (text) => { if (complaint.length < 400) complaint += text; });
  const exited = new Promise((resolve, reject) => {
    unzip.on('error', reject);
    unzip.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`unzip exited ${code}: ${complaint.slice(0, 200)}`))));
  });
  let spider = '';
  let lineage = '';
  for await (const line of lines(unzip.stdout)) {
    counts.lines += 1;
    if (line.startsWith('{"type":"FeatureCollection"') || line.startsWith('{"type": "FeatureCollection"')) {
      spider = (/"@spider":\s*"([^"]+)"/.exec(line) || [])[1] || '';
      lineage = (/"spider:lineage":\s*"([^"]+)"/.exec(line) || [])[1] || '';
      continue;
    }
    if (!line.startsWith('{"type": "Feature"') && !line.startsWith('{"type":"Feature"')) continue;
    counts.features += 1;
    // Address points, chargers, cameras and post boxes are not businesses.
    if (NOT_BUSINESSES.has(lineage)) continue;
    // Cheap test before parsing: most of the world's features say another country. Since December 19 a file may hold
    // both spellings of JSON, with and without a space after the colon.
    if (!HERE.test(line) && !spider.endsWith('_us')) continue;
    let text = line.trimEnd();
    if (text.endsWith(',')) text = text.slice(0, -1);
    else if (text.endsWith(']}')) text = text.slice(0, -2);
    let feature;
    try {
      feature = JSON.parse(text);
    } catch {
      continue;
    }
    const row = rowOf(feature, spider, lineage, wanted);
    if (row === 'osm') { counts.osm += 1; continue; }
    if (!row) continue;
    counts.kept += 1;
    if (row.hours_json) counts.with_hours += 1;
    counts.spiders.add(spider);
    counts.lineages[lineage] = (counts.lineages[lineage] || 0) + 1;
    if (!out.write(`${JSON.stringify(row)}\n`)) await new Promise((resolve) => out.once('drain', resolve));
  }
  await exited;
  await new Promise((resolve, reject) => out.end((error) => (error ? reject(error) : resolve())));
  const partial = `${file}.part`;
  await duck(`COPY (
      SELECT * FROM read_json(${literal(ndjson)}, format='newline_delimited', columns={
        atp_id: 'VARCHAR', spider: 'VARCHAR', lineage: 'VARCHAR', name: 'VARCHAR', brand: 'VARCHAR',
        brand_wikidata: 'VARCHAR', street: 'VARCHAR', city: 'VARCHAR', state: 'VARCHAR', postcode: 'VARCHAR',
        phone: 'VARCHAR', website: 'VARCHAR', email: 'VARCHAR', opening_hours: 'VARCHAR', hours_json: 'VARCHAR',
        category: 'VARCHAR', located_in: 'VARCHAR', lng: 'DOUBLE', lat: 'DOUBLE'})
    ) TO ${literal(partial)} (FORMAT PARQUET, COMPRESSION ZSTD)`);
  fs.renameSync(partial, file);
  fs.rmSync(ndjson, { force: true });
  if (downloaded) fs.rmSync(zipFile, { force: true });
  log(`alltheplaces ${run.run_id}: ${counts.features} features read, ${counts.kept} kept from ${counts.spiders.size} spiders `
    + `(${counts.with_hours} with hours read), ${counts.osm} left out as OpenStreetMap, `
    + `${Math.round((Date.now() - started) / 1000)} s`);
  return {
    file,
    run: run.run_id,
    date,
    counts: { features: counts.features, kept: counts.kept, osm: counts.osm, with_hours: counts.with_hours,
      spiders: counts.spiders.size, lineages: counts.lineages },
  };
}

/**
 * The rows the build reads: the run's own and, for a store finder with under half of the rows it had in the last copy,
 * that copy's others too. Every row says which run it comes from (run_date); one from an earlier run is kept for 60 days,
 * since by then the chain itself may be gone. Written beside the run's copy as <scope>.filled.parquet, which the next
 * build fills from in turn.
 */
async function fillFromLastCopy(places, { rawDir, log }) {
  const { file, date } = places;
  const scope = path.basename(file, '.parquet');
  const home = path.join(rawDir, 'alltheplaces');
  const filled = path.join(home, date, `${scope}.filled.parquet`);
  if (fs.existsSync(filled)) return { ...places, file: filled };
  const last = fs.readdirSync(home).filter((day) => day < date).sort().reverse()
    .flatMap((day) => [`${scope}.filled.parquet`, `${scope}.parquet`].map((name) => ({ day, file: path.join(home, day, name) })))
    .find((copy) => fs.existsSync(copy.file));
  const dated = (copy, day) => `SELECT * ${copy.endsWith('.filled.parquet') ? '' : `, DATE ${literal(day)} AS run_date`}
    FROM read_parquet(${literal(copy)})`;
  const partial = `${filled}.part`;
  const [kept] = rowsOf(await duck(`
    CREATE TABLE now AS ${dated(file, date)};
    CREATE TABLE last AS SELECT * FROM (${last ? dated(last.file, last.day) : 'FROM now LIMIT 0'})
      WHERE run_date > DATE ${literal(date)} - ${KEEP_DAYS};
    CREATE TABLE broken AS SELECT spider FROM (SELECT spider, count(*) AS n FROM last GROUP BY 1) l
      LEFT JOIN (SELECT spider, count(*) AS n FROM now GROUP BY 1) t USING (spider)
      WHERE coalesce(t.n, 0) < l.n * ${BROKEN_UNDER};
    CREATE TABLE kept AS SELECT * FROM last
      WHERE spider IN (SELECT spider FROM broken) AND atp_id NOT IN (SELECT atp_id FROM now);
    COPY (SELECT * FROM now UNION ALL BY NAME SELECT * FROM kept) TO ${literal(partial)} (FORMAT PARQUET, COMPRESSION ZSTD);
    SELECT count(DISTINCT spider) AS finders, count(*) AS rows, min(run_date) AS oldest FROM kept;
  `));
  fs.renameSync(partial, filled);
  if (kept.rows) log(`alltheplaces: ${kept.finders} store finders came back broken; kept ${kept.rows} of their rows from earlier runs, the oldest of ${kept.oldest}`);
  return { ...places, file: filled, kept };
}

module.exports = { latestRun, fetchPlaces, fillFromLastCopy };
