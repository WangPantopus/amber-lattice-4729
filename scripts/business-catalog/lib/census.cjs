'use strict';
// Census business counts (County Business Patterns + Nonemployer Statistics) and 2023 county boundaries:
// the public, key-free yardstick that every catalog build measures coverage against, per state and per county.
//
// Files (all U.S. Census Bureau public domain, cached under <rawDir>/census/2023/):
//   cbp23st.zip                 State employer establishments (naics='------', lfo='-')
//   cbp23co.zip                 County employer establishments (naics='------', fipscty<>'999')
//   cbp23pr_ia_st.zip           The territories' employer establishments: reported beside the coverage, never in its totals,
//                               which are the fifty states and DC (nobody counts the territories' nonemployers yearly)
//   nonemp23st.zip              State nonemployer firms (NAICS='00', LFO='-' total and S/P/Z/C legal forms)
//   nonemp23co.zip              County nonemployer firms (NAICS='00')
//   cb_2023_us_county_500k.zip  2023 county polygons (matches CBP/Nonemp 2023 FIPS, including CT's 9 planning regions)

const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { literal } = require('./duck.cjs');
const { FIPS_TO_STATE, FIPS_TO_TERRITORY, TERRITORIES_SQL } = require('./states.cjs');

const YEAR = 2023;
const COVERAGE_DEFINITION = 'A business is covered when a person searching its name, phone, or licence/registration '
  + 'number in Find your business gets it. Honest live commercial counts exclude permanently closed listings and '
  + 'non-commercial places (worship, ATMs, government, schools, emergency services, libraries), which remain in '
  + 'catalog.sqlite for maps and search.';

const FILES = {
  cbp_st: {
    zip: 'cbp23st.zip',
    entry: 'cbp23st.txt',
    url: 'https://www2.census.gov/programs-surveys/cbp/datasets/2023/cbp23st.zip',
  },
  cbp_territories: {
    zip: 'cbp23pr_ia_st.zip',
    entry: 'cbp23pr_ia_st.txt',
    url: 'https://www2.census.gov/programs-surveys/cbp/datasets/2023/cbp23pr_ia_st.zip',
  },
  cbp_co: {
    zip: 'cbp23co.zip',
    entry: 'cbp23co.txt',
    url: 'https://www2.census.gov/programs-surveys/cbp/datasets/2023/cbp23co.zip',
  },
  nonemp_st: {
    zip: 'nonemp23st.zip',
    entry: 'nonemp23st.txt',
    url: 'https://www2.census.gov/programs-surveys/nonemployer-statistics/datasets/2023/historical-datasets/nonemp23st.zip',
  },
  nonemp_co: {
    zip: 'nonemp23co.zip',
    entry: 'nonemp23co.txt',
    url: 'https://www2.census.gov/programs-surveys/nonemployer-statistics/datasets/2023/historical-datasets/nonemp23co.zip',
  },
  counties_shp: {
    zip: 'cb_2023_us_county_500k.zip',
    entry: 'cb_2023_us_county_500k.shp',
    url: 'https://www2.census.gov/geo/tiger/GENZ2023/shp/cb_2023_us_county_500k.zip',
  },
};

function spawnChecked(cmd, args, label) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: ['ignore', 'ignore', 'pipe'] });
    let err = '';
    child.stderr.on('data', (chunk) => { if (err.length < 400) err += chunk; });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) return resolve();
      return reject(new Error(`${label} failed (${cmd} ${code}): ${err.trim().slice(0, 200)}`));
    });
  });
}

async function fetchOne(spec, cacheDir, extractDir) {
  const zipPath = path.join(cacheDir, spec.zip);
  if (!fs.existsSync(zipPath)) {
    const partial = `${zipPath}.part`;
    fs.rmSync(partial, { force: true });
    await spawnChecked('curl', ['-fsSL', '--retry', '3', '-o', partial, spec.url], `Downloading ${spec.zip}`);
    fs.renameSync(partial, zipPath);
  }
  await spawnChecked('unzip', ['-qo', zipPath, '-d', extractDir], `Unpacking ${spec.zip}`);
  const outPath = path.join(extractDir, spec.entry);
  if (!fs.existsSync(outPath)) throw new Error(`${spec.zip} did not unpack ${spec.entry}`);
  return outPath;
}

/** Downloads (cached under <rawDir>/census/2023/) and unpacks into <workDir>/census/. */
async function fetchCensus({ rawDir, workDir, log }) {
  const started = Date.now();
  const cacheDir = path.join(rawDir, 'census', String(YEAR));
  const extractDir = path.join(workDir, 'census');
  fs.mkdirSync(cacheDir, { recursive: true });
  fs.mkdirSync(extractDir, { recursive: true });
  const paths = {};
  for (const [key, spec] of Object.entries(FILES)) {
    paths[key] = await fetchOne(spec, cacheDir, extractDir);
  }
  log(`census ${YEAR}: ready in ${Math.round((Date.now() - started) / 1000)} s`);
  return paths;
}

function readNdjson(file) {
  if (!fs.existsSync(file)) return [];
  return fs.readFileSync(file, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line));
}

const ratio = (num, den) => (den > 0 ? Math.round((num / den) * 1000) / 1000 : null);

/**
 * Computes state-level and county-level Census coverage against DuckDB's `final_classified` table.
 * Expects `final_classified` columns:
 *   state, city, zipcode, lat, lng, raw_lat, raw_lng, is_closed, is_not_commercial,
 *   is_live_business, is_extra_practitioner, is_shared_ps_extra
 *
 * @returns {Promise<object>} the `report.coverage` object
 */
async function computeCoverage({ run, paths, states, workDir, log }) {
  const started = Date.now();
  const fipsValues = Object.entries(FIPS_TO_STATE)
    .map(([fips, code]) => `(${literal(fips)}, ${literal(code)})`)
    .join(', ');
  const stateFilter = states
    ? `WHERE state IN (${states.map(literal).join(', ')})`
    : '';
  const stateOut = path.join(workDir, 'census-state.ndjson');
  const territoryOut = path.join(workDir, 'census-territory.ndjson');
  const countyOut = path.join(workDir, 'census-county.ndjson');
  const assignOut = path.join(workDir, 'census-assign.ndjson');

  await run(`
    INSTALL spatial; LOAD spatial;
    CREATE TABLE _fips_state (fips VARCHAR, state VARCHAR);
    INSERT INTO _fips_state VALUES ${fipsValues};

    -- 1. Census state benchmarks (CBP 2023 employer establishments + Nonemployer Statistics 2023 firms).
    CREATE TABLE _census_st_emp AS
      SELECT f.state, CAST(c.est AS BIGINT) AS employer
      FROM read_csv(${literal(paths.cbp_st)}, auto_detect=true, types={'fipstate':'VARCHAR','naics':'VARCHAR','lfo':'VARCHAR'}) c
      JOIN _fips_state f ON f.fips = c.fipstate
      WHERE c.naics = '------' AND c.lfo = '-';

    CREATE TABLE _census_st_nonemp AS
      SELECT f.state,
        max(CAST(n.ESTAB AS BIGINT)) FILTER (WHERE n.NAICS = '00' AND n.LFO = '-') AS nonemployer,
        coalesce(max(CAST(n.ESTAB AS BIGINT)) FILTER (WHERE n.NAICS = '00' AND n.LFO = 'S'), 0) AS nonemp_sole_prop,
        coalesce(max(CAST(n.ESTAB AS BIGINT)) FILTER (WHERE n.NAICS = '00' AND n.LFO = 'P'), 0)
          + coalesce(max(CAST(n.ESTAB AS BIGINT)) FILTER (WHERE n.NAICS = '00' AND n.LFO = 'Z'), 0)
          + coalesce(max(CAST(n.ESTAB AS BIGINT)) FILTER (WHERE n.NAICS = '00' AND n.LFO = 'C'), 0) AS nonemp_entities,
        -- Non-local / platform / passive nonemployers (ride-hail/taxi 4853, couriers 492, real estate lessors 5311,
        -- agriculture 11, mining 21, utilities 22) tracked separately so we report BOTH all US firms and customer-serving.
        coalesce(sum(CAST(n.ESTAB AS BIGINT)) FILTER (WHERE n.LFO = '-' AND n.NAICS IN ('11','21','22','4853','492','5311')), 0) AS nonemp_nonlocal
      FROM read_csv(${literal(paths.nonemp_st)}, auto_detect=true, types={'ST':'VARCHAR','NAICS':'VARCHAR','LFO':'VARCHAR'}) n
      JOIN _fips_state f ON f.fips = n.ST
      WHERE n.NAICS IN ('00','11','21','22','4853','492','5311')
      GROUP BY f.state;

    CREATE TABLE _census_st AS
      SELECT f.state,
        coalesce(e.employer, 0) AS employer,
        coalesce(n.nonemployer, 0) AS nonemployer,
        coalesce(n.nonemp_entities, 0) AS nonemployer_entities,
        coalesce(n.nonemp_sole_prop, 0) AS nonemployer_sole_prop,
        coalesce(n.nonemp_nonlocal, 0) AS nonemployer_nonlocal
      FROM _fips_state f
      LEFT JOIN _census_st_emp e USING (state)
      LEFT JOIN _census_st_nonemp n USING (state)
      ${stateFilter};

    -- 2. Catalog per-state honest counts.
    CREATE TABLE _cat_st AS
      SELECT state,
        count(*)::BIGINT AS total,
        count(*) FILTER (WHERE is_live_business)::BIGINT AS live,
        count(*) FILTER (WHERE is_live_business AND has_place_listing)::BIGINT AS live_places,
        count(*) FILTER (WHERE is_live_business AND NOT is_extra_practitioner)::BIGINT AS live_ex_practitioners,
        count(*) FILTER (WHERE is_live_business AND NOT is_shared_ps_extra)::BIGINT AS distinct_locations,
        count(*) FILTER (WHERE is_closed)::BIGINT AS closed,
        count(*) FILTER (WHERE is_not_commercial)::BIGINT AS not_commercial,
        count(*) FILTER (WHERE is_individual_credential)::BIGINT AS individual_credentials,
        count(*) FILTER (WHERE is_extra_practitioner)::BIGINT AS practitioners,
        count(*) FILTER (WHERE is_shared_ps_extra)::BIGINT AS shared_ps_extra
      FROM final_classified
      WHERE state IS NOT NULL
      GROUP BY state;

    COPY (
      SELECT c.state,
        coalesce(k.total, 0) AS total,
        coalesce(k.live, 0) AS live,
        coalesce(k.live_places, 0) AS live_places,
        coalesce(k.live_ex_practitioners, 0) AS live_ex_practitioners,
        coalesce(k.distinct_locations, 0) AS distinct_locations,
        coalesce(k.closed, 0) AS closed,
        coalesce(k.not_commercial, 0) AS not_commercial,
        coalesce(k.individual_credentials, 0) AS individual_credentials,
        coalesce(k.practitioners, 0) AS practitioners,
        coalesce(k.shared_ps_extra, 0) AS shared_ps_extra,
        c.employer, c.nonemployer, c.nonemployer_entities, c.nonemployer_sole_prop, c.nonemployer_nonlocal
      FROM _census_st c
      LEFT JOIN _cat_st k USING (state)
      ORDER BY c.state
    ) TO ${literal(stateOut)} (FORMAT JSON);

    COPY (
      SELECT k.state, k.total, k.live, k.live_places, k.closed, k.not_commercial, k.individual_credentials,
        CAST(c.est AS BIGINT) AS employer
      FROM _cat_st k JOIN (VALUES ${Object.entries(FIPS_TO_TERRITORY).map(([fips, code]) => `(${literal(fips)}, ${literal(code)})`).join(', ')}) f(fips, state) USING (state)
      LEFT JOIN read_csv(${literal(paths.cbp_territories)}, auto_detect=true, types={'fipstate':'VARCHAR','naics':'VARCHAR','lfo':'VARCHAR'}) c
        ON c.fipstate = f.fips AND c.naics = '------' AND c.lfo = '-'
      ORDER BY k.state
    ) TO ${literal(territoryOut)} (FORMAT JSON);

    -- 3. Census county polygons + benchmarks (2023).
    -- Explode multipolygons with ST_Dump so antimeridian counties (Aleutians West, AK: [-179, +179]) do not produce
    -- world-wide MBRs, and materialize points before joining ONLY on ST_Within(pt, geom) so DuckDB's R-tree
    -- SPATIAL_JOIN fires (~2,665s -> ~15s nationwide).
    CREATE TABLE _county_meta AS
      SELECT s.GEOID AS geoid, f.state, s.NAMELSAD AS name
      FROM ST_Read(${literal(paths.counties_shp)}) s
      JOIN _fips_state f ON f.fips = s.STATEFP
      ${stateFilter ? `WHERE f.state IN (${states.map(literal).join(', ')})` : ''};

    CREATE TABLE _county_polys AS
      SELECT s.GEOID AS geoid, f.state, unnest(ST_Dump(s.geom)).geom AS geom
      FROM ST_Read(${literal(paths.counties_shp)}) s
      JOIN _fips_state f ON f.fips = s.STATEFP
      ${stateFilter ? `WHERE f.state IN (${states.map(literal).join(', ')})` : ''};

    CREATE TABLE _census_co_emp AS
      SELECT fipstate || fipscty AS geoid, CAST(est AS BIGINT) AS employer
      FROM read_csv(${literal(paths.cbp_co)}, auto_detect=true, types={'fipstate':'VARCHAR','fipscty':'VARCHAR','naics':'VARCHAR'})
      WHERE naics = '------' AND fipscty <> '999';

    CREATE TABLE _census_co_nonemp AS
      SELECT ST || CTY AS geoid, CAST(ESTAB AS BIGINT) AS nonemployer
      FROM read_csv(${literal(paths.nonemp_co)}, auto_detect=true, types={'ST':'VARCHAR','CTY':'VARCHAR','NAICS':'VARCHAR'})
      WHERE NAICS = '00';

    -- 4. Map catalog rows to 2023 counties: rounded coordinates via R-tree SPATIAL_JOIN, then ZIP/city fallback.
    CREATE TABLE _cells AS
      SELECT state, lat2, lng2, ST_Point(lng2, lat2) AS pt FROM (
        SELECT DISTINCT state, round(coalesce(raw_lat, lat), 2) AS lat2, round(coalesce(raw_lng, lng), 2) AS lng2
        FROM final_classified
        WHERE coalesce(raw_lat, lat) IS NOT NULL AND coalesce(raw_lng, lng) IS NOT NULL
          AND coalesce(state, '') NOT IN (${TERRITORIES_SQL})
      );

    CREATE TABLE _cell_county AS
      WITH hits AS (
        SELECT c.state, c.lat2, c.lng2, p.geoid, p.state AS p_state
        FROM _cells c
        JOIN _county_polys p ON ST_Within(c.pt, p.geom)
      )
      SELECT state, lat2, lng2,
        first(geoid ORDER BY CASE WHEN state = p_state THEN 0 ELSE 1 END, geoid) AS geoid
      FROM hits
      WHERE state IS NULL OR state = p_state
      GROUP BY state, lat2, lng2;

    CREATE TABLE _row_co_pass1 AS
      SELECT r.state, lower(trim(r.city)) AS city_norm, r.zipcode,
        r.is_closed, r.is_not_commercial, r.is_live_business, r.is_extra_practitioner, r.is_shared_ps_extra,
        cc.geoid
      FROM final_classified r
      LEFT JOIN _cell_county cc
        ON cc.state IS NOT DISTINCT FROM r.state
        AND cc.lat2 = round(coalesce(r.raw_lat, r.lat), 2)
        AND cc.lng2 = round(coalesce(r.raw_lng, r.lng), 2)
      WHERE coalesce(r.state, '') NOT IN (${TERRITORIES_SQL});

    CREATE TABLE _zip_county AS
      SELECT state, zipcode, first(geoid ORDER BY n DESC, geoid) AS geoid
      FROM (
        SELECT state, zipcode, geoid, count(*) AS n
        FROM _row_co_pass1
        WHERE state IS NOT NULL AND zipcode IS NOT NULL AND geoid IS NOT NULL
        GROUP BY 1, 2, 3
      ) GROUP BY 1, 2;

    CREATE TABLE _city_county AS
      SELECT state, city_norm, first(geoid ORDER BY n DESC, geoid) AS geoid
      FROM (
        SELECT state, city_norm, geoid, count(*) AS n
        FROM _row_co_pass1
        WHERE state IS NOT NULL AND city_norm IS NOT NULL AND city_norm <> '' AND geoid IS NOT NULL
        GROUP BY 1, 2, 3
      ) GROUP BY 1, 2;

    CREATE TABLE _single_county_state AS
      SELECT state, any_value(geoid) AS geoid
      FROM _county_meta
      GROUP BY state
      HAVING count(*) = 1;

    CREATE TABLE _row_co AS
      SELECT r.is_closed, r.is_not_commercial, r.is_live_business, r.is_extra_practitioner, r.is_shared_ps_extra,
        coalesce(r.geoid, zc.geoid, cic.geoid, sc.geoid) AS geoid
      FROM _row_co_pass1 r
      LEFT JOIN _zip_county zc ON r.geoid IS NULL AND zc.state = r.state AND zc.zipcode = r.zipcode
      LEFT JOIN _city_county cic ON r.geoid IS NULL AND zc.geoid IS NULL AND cic.state = r.state AND cic.city_norm = r.city_norm
      LEFT JOIN _single_county_state sc ON r.geoid IS NULL AND zc.geoid IS NULL AND cic.geoid IS NULL AND sc.state = r.state;

    COPY (
      SELECT
        count(*) FILTER (WHERE geoid IS NOT NULL)::BIGINT AS assigned,
        count(*) FILTER (WHERE geoid IS NULL)::BIGINT AS unassigned,
        count(*) FILTER (WHERE is_live_business AND geoid IS NOT NULL)::BIGINT AS live_assigned,
        count(*) FILTER (WHERE is_live_business AND geoid IS NULL)::BIGINT AS live_unassigned
      FROM _row_co
    ) TO ${literal(assignOut)} (FORMAT JSON);

    CREATE TABLE _cat_co AS
      SELECT geoid,
        count(*)::BIGINT AS total,
        count(*) FILTER (WHERE is_live_business)::BIGINT AS live,
        count(*) FILTER (WHERE is_live_business AND NOT is_extra_practitioner)::BIGINT AS live_ex_practitioners,
        count(*) FILTER (WHERE is_live_business AND NOT is_shared_ps_extra)::BIGINT AS distinct_locations
      FROM _row_co
      WHERE geoid IS NOT NULL
      GROUP BY geoid;

    COPY (
      SELECT p.geoid, p.state, p.name,
        coalesce(k.total, 0) AS total,
        coalesce(k.live, 0) AS live,
        coalesce(k.live_ex_practitioners, 0) AS live_ex_practitioners,
        coalesce(k.distinct_locations, 0) AS distinct_locations,
        coalesce(e.employer, 0) AS employer,
        coalesce(n.nonemployer, 0) AS nonemployer
      FROM _county_meta p
      LEFT JOIN _cat_co k USING (geoid)
      LEFT JOIN _census_co_emp e USING (geoid)
      LEFT JOIN _census_co_nonemp n USING (geoid)
      ORDER BY p.geoid
    ) TO ${literal(countyOut)} (FORMAT JSON);

    DROP TABLE _cat_co; DROP TABLE _row_co; DROP TABLE _single_county_state; DROP TABLE _city_county; DROP TABLE _zip_county;
    DROP TABLE _row_co_pass1; DROP TABLE _cell_county; DROP TABLE _cells;
    DROP TABLE _census_co_nonemp; DROP TABLE _census_co_emp; DROP TABLE _county_polys; DROP TABLE _county_meta;
    DROP TABLE _cat_st; DROP TABLE _census_st; DROP TABLE _census_st_nonemp; DROP TABLE _census_st_emp;
    DROP TABLE _fips_state;
  `);

  const stateRows = readNdjson(stateOut);
  const territories = Object.fromEntries(readNdjson(territoryOut).map(({ state, ...counts }) => [state, counts]));
  const countyRows = readNdjson(countyOut);
  const assign = readNdjson(assignOut)[0] || { assigned: 0, unassigned: 0 };
  for (const f of [stateOut, territoryOut, countyOut, assignOut]) fs.rmSync(f, { force: true });

  const byState = {};
  const totals = {
    total_listings: 0,
    live_businesses: 0,
    live_with_place_listing: 0,
    live_excluding_practitioners: 0,
    distinct_commercial_locations: 0,
    closed: 0,
    not_commercial: 0,
    individual_credentials: 0,
    practitioner_listings: 0,
    shared_phone_street_extra: 0,
    census_employer: 0,
    census_nonemployer: 0,
    census_nonemployer_entities: 0,
    census_nonemployer_sole_prop: 0,
    census_nonemployer_nonlocal: 0,
    census_customer_serving: 0,
    census_total: 0,
  };
  for (const r of stateRows) {
    const censusTotal = r.employer + r.nonemployer;
    const nonlocal = r.nonemployer_nonlocal || 0;
    const customerServing = Math.max(0, censusTotal - nonlocal);
    byState[r.state] = {
      total: r.total,
      live: r.live,
      live_places: r.live_places || 0,
      live_ex_practitioners: r.live_ex_practitioners,
      distinct_locations: r.distinct_locations,
      closed: r.closed,
      not_commercial: r.not_commercial,
      individual_credentials: r.individual_credentials || 0,
      practitioners: r.practitioners,
      employer: r.employer,
      nonemployer: r.nonemployer,
      nonemployer_entities: r.nonemployer_entities,
      nonemployer_sole_prop: r.nonemployer_sole_prop,
      nonemployer_nonlocal: nonlocal,
      census_customer_serving: customerServing,
      census_total: censusTotal,
      per_employer: ratio(r.live, r.employer),
      per_all: ratio(r.live, censusTotal),
      per_customer_serving: ratio(r.live, customerServing),
      ex_practitioners_per_all: ratio(r.live_ex_practitioners, censusTotal),
    };
    totals.total_listings += r.total;
    totals.live_businesses += r.live;
    totals.live_with_place_listing += r.live_places || 0;
    totals.live_excluding_practitioners += r.live_ex_practitioners;
    totals.distinct_commercial_locations += r.distinct_locations;
    totals.closed += r.closed;
    totals.not_commercial += r.not_commercial;
    totals.individual_credentials += r.individual_credentials || 0;
    totals.practitioner_listings += r.practitioners;
    totals.shared_phone_street_extra += r.shared_ps_extra;
    totals.census_employer += r.employer;
    totals.census_nonemployer += r.nonemployer;
    totals.census_nonemployer_entities += r.nonemployer_entities;
    totals.census_nonemployer_sole_prop += r.nonemployer_sole_prop;
    totals.census_nonemployer_nonlocal += nonlocal;
    totals.census_customer_serving += customerServing;
    totals.census_total += censusTotal;
  }
  totals.per_employer = ratio(totals.live_businesses, totals.census_employer);
  totals.per_all = ratio(totals.live_businesses, totals.census_total);
  totals.per_customer_serving = ratio(totals.live_businesses, totals.census_customer_serving);
  totals.ex_practitioners_per_employer = ratio(totals.live_excluding_practitioners, totals.census_employer);
  totals.ex_practitioners_per_all = ratio(totals.live_excluding_practitioners, totals.census_total);
  totals.ex_practitioners_per_customer_serving = ratio(totals.live_excluding_practitioners, totals.census_customer_serving);

  const byCounty = {};
  const countyRatios = [];
  for (const r of countyRows) {
    const censusTotal = r.employer + r.nonemployer;
    const perAll = ratio(r.live, censusTotal);
    byCounty[r.geoid] = {
      state: r.state,
      name: r.name,
      total: r.total,
      live: r.live,
      live_ex_practitioners: r.live_ex_practitioners,
      employer: r.employer,
      nonemployer: r.nonemployer,
      census_total: censusTotal,
      per_employer: ratio(r.live, r.employer),
      per_all: perAll,
    };
    if (censusTotal > 0 && perAll !== null) {
      countyRatios.push({ geoid: r.geoid, state: r.state, name: r.name, per_all: perAll, live: r.live, census_total: censusTotal });
    }
  }
  countyRatios.sort((a, b) => a.per_all - b.per_all);
  // A state or county with more listings than Census businesses (company registries list firms at their registered
  // address, and dormant ones) counts as 100% here, so its extra rows do not fill another place's gap.
  const capped = (rows) => ratio(
    rows.reduce((n, r) => n + Math.min(r.live, r.census_total), 0),
    rows.reduce((n, r) => n + r.census_total, 0),
  );
  totals.per_all_states_capped = capped(Object.values(byState));
  totals.per_all_counties_capped = capped(countyRatios);
  const medianCounty = countyRatios.length ? countyRatios[Math.floor(countyRatios.length / 2)] : null;
  const countySummary = {
    counties_in_scope: countyRows.length,
    rows_assigned_county: assign.assigned,
    rows_unassigned_county: assign.unassigned,
    live_assigned_county: assign.live_assigned ?? assign.assigned,
    live_unassigned_county: assign.live_unassigned ?? assign.unassigned,
    min_per_all: countyRatios[0] || null,
    median_per_all: medianCounty ? medianCounty.per_all : null,
    max_per_all: countyRatios.length ? countyRatios[countyRatios.length - 1] : null,
  };

  log(`census coverage: live ${totals.live_businesses} (${(totals.per_all * 100).toFixed(1)}% of ${totals.census_total} Census businesses; `
    + `${(totals.per_customer_serving * 100).toFixed(1)}% of ${totals.census_customer_serving} customer-serving; `
    + `${totals.per_employer}x of ${totals.census_employer} employers), `
    + `counting no state above 100%: ${((totals.per_all_states_capped || 0) * 100).toFixed(1)}%, no county: ${((totals.per_all_counties_capped || 0) * 100).toFixed(1)}%; `
    + `ex-practitioners ${totals.live_excluding_practitioners} (${(totals.ex_practitioners_per_all * 100).toFixed(1)}%), `
    + `${countySummary.counties_in_scope} counties (${countySummary.live_unassigned_county} live unassigned) in ${Math.round((Date.now() - started) / 1000)} s`);

  return {
    definition: COVERAGE_DEFINITION,
    census: { cbp_year: YEAR, nonemp_year: YEAR, tiger_year: YEAR },
    totals,
    by_state: byState,
    territories,
    county_summary: countySummary,
    by_county: byCounty,
  };
}

module.exports = { YEAR, COVERAGE_DEFINITION, fetchCensus, computeCoverage };
