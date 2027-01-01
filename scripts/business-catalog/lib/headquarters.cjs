'use strict';
// Which row of the search file is a known company's headquarters, and under which names people look for it
// (backend/data/known-companies.ndjson, made by ../refresh-known-companies.cjs from the SEC and Wikidata).
//
// A company can have hundreds of rows of its own name: offices, shops, lockers. Its headquarters is, in this order:
//   1. a listing of its name at the address it gives the SEC;
//   2. a listing the build tied to that filing;
//   3. the row of the filing itself (source sec_companies);
//   4. a listing of its name close to the point Wikidata gives, or in the filing's town, best one that says "headquarters".
// Nothing further than FAR_M from that point is taken for it: better none than a branch.
//
// The search file gets them as `known_names` (name, company, weight, rid): the best row, and the best one on the map when
// that is another, since the map can't show a filing. The rows themselves stay as they are, but for one thing: a source
// calls hundreds of companies' offices "Party and event planning", which is put right for these names only.

const fs = require('node:fs');
const path = require('node:path');
const { rowsOf, literal } = require('./duck.cjs');
const { foldSql } = require('./fold.cjs');
const { houseNumberSql } = require('./houseNumber.cjs');
const { metresSql } = require('./validateAddresses.cjs');

const LIST = path.join(__dirname, '../../../backend/data/known-companies.ndjson');
const NEAR_M = 2000;
const FAR_M = 40000;
const OFFICE = 'Corporate or business office';
const MISLABELLED = 'Party and event planning';

// What an office's name has beside the company's: "Meta Headquarters", "Walmart Home Office", "Alphabet Inc.".
const BESIDE = '(headquarters|headquarter|hq|corporate|office|offices|global|world|worldwide|home|main|campus|inc|incorporated|corp|corporation|llc|co|company|ltd|usa)';

/** A folded name without those words, unless nothing else is in it ("The Home Office" stays). SQL. */
const companyKeySql = (folded) => `coalesce(nullif(trim(regexp_replace(regexp_replace(' ' || ${folded} || ' ', ' (${BESIDE} )+', ' ', 'g'), ' +', ' ', 'g')), ''), ${folded})`;

/** Makes the table `known_names_out` from `numbered`; answers what the report says about it. */
async function knownNames({ run, workDir, inCatalogSql, log, list = LIST }) {
  if (!fs.existsSync(list)) {
    log('known companies: no list, so no headquarters');
    await run('CREATE TABLE known_names_out (name VARCHAR, company VARCHAR, weight INTEGER, rid BIGINT, in_catalog BOOLEAN);');
    return { companies: 0, found: 0, on_map: 0, relabelled: 0 };
  }
  const file = path.join(workDir, 'known-names.ndjson');
  const out = fs.openSync(file, 'w');
  let companies = 0;
  try {
    for (const line of fs.readFileSync(list, 'utf8').split('\n')) {
      if (!line) continue;
      const c = JSON.parse(line);
      companies += 1;
      for (const name of c.names) {
        fs.writeSync(out, `${JSON.stringify({ name, company: c.id, weight: c.weight, cik: c.cik ? `CIK${c.cik}` : null, domain: c.domain || null,
          lat: c.at?.[0] ?? null, lng: c.at?.[1] ?? null, street: c.hq?.street || null, city: c.hq?.city || null, state: c.hq?.state || null, zip: c.hq?.zip || null })}\n`);
      }
    }
  } finally {
    fs.closeSync(out);
  }
  const distance = metresSql('r.lat', 'r.lng', 'k.lat', 'k.lng');
  await run(`
    CREATE TABLE known AS SELECT DISTINCT *, ${companyKeySql('name')} AS key, ltrim(${houseNumberSql('street', 'state')}, '0') AS house
      FROM read_json(${literal(file)}, format='newline_delimited', columns={name: 'VARCHAR', company: 'VARCHAR', weight: 'INTEGER', cik: 'VARCHAR',
        domain: 'VARCHAR', lat: 'DOUBLE', lng: 'DOUBLE', street: 'VARCHAR', city: 'VARCHAR', state: 'VARCHAR', zip: 'VARCHAR'});
    CREATE TABLE called AS SELECT * FROM (
      SELECT rid, ${inCatalogSql} AS in_catalog, has_place_listing, name, category, website_domain, street, city, state, substr(zipcode, 1, 5) AS zip5,
        lat, lng, confidence, source, CASE WHEN reg_source = 'sec_companies' THEN reg_source_id END AS cik, ${companyKeySql(foldSql('name'))} AS key
        -- A listing tied to the company's own filing is the company, also when it is shown without its street.
        FROM numbered WHERE NOT is_individual AND (NOT home_like OR reg_source = 'sec_companies') AND open_status IS DISTINCT FROM 'closed')
      WHERE key IN (SELECT key FROM known) OR cik IS NOT NULL;
    CREATE TABLE seats AS
      SELECT k.company, r.rid, r.in_catalog, max(
        CASE WHEN r.cik = k.cik THEN if(r.source = 'sec_companies', 70, 90)
             WHEN k.zip = r.zip5 AND k.house <> '' AND k.house = ltrim(${houseNumberSql('r.street', 'r.state')}, '0') THEN 100
             WHEN ${distance} <= ${NEAR_M} THEN 50
             WHEN k.state = r.state AND lower(k.city) = lower(r.city) THEN 30
             -- Wikidata's point can be the middle of the city; a filing says the town, and Fremont is not Los Gatos.
             WHEN k.zip IS NULL AND ${distance} <= ${FAR_M} THEN 20 END
        + CASE WHEN regexp_matches(lower(r.name), '\\b(headquarters|hq)\\b') THEN 12 ELSE 0 END
        + CASE WHEN r.website_domain = k.domain THEN 4 ELSE 0 END
        + CASE WHEN regexp_matches(lower(coalesce(r.category, '')), 'office|company|software|manufactur') THEN 3 ELSE 0 END
        + coalesce(r.confidence, 0)) AS score
      FROM known k JOIN called r ON r.cik = k.cik OR (r.cik IS NULL AND r.key = k.key)
      GROUP BY ALL HAVING score IS NOT NULL;
    CREATE TABLE known_names_out AS
      WITH best AS (
        SELECT company, rid, in_catalog FROM seats QUALIFY row_number() OVER (PARTITION BY company ORDER BY score DESC, rid) = 1
        UNION
        SELECT company, rid, in_catalog FROM seats WHERE in_catalog QUALIFY row_number() OVER (PARTITION BY company ORDER BY score DESC, rid) = 1)
      SELECT DISTINCT k.name, k.company, k.weight, b.rid, b.in_catalog FROM known k JOIN best b USING (company);
    -- Also the ones shown without their street, which are nobody's headquarters above.
    CREATE TABLE relabel AS SELECT rid, ${inCatalogSql} AS in_catalog FROM numbered
      WHERE category = ${literal(MISLABELLED)} AND NOT is_individual AND ${companyKeySql(foldSql('name'))} IN (SELECT key FROM known);
    UPDATE numbered SET category = ${literal(OFFICE)}, categories = [${literal(OFFICE)}]
      FROM relabel l WHERE numbered.rid = l.rid AND (${inCatalogSql}) = l.in_catalog;
  `, { threads: 2 });
  const [counts] = rowsOf(await run(`SELECT (SELECT count(DISTINCT company) FROM known_names_out) AS found,
    (SELECT count(DISTINCT company) FROM known_names_out WHERE in_catalog) AS on_map, (SELECT count(*) FROM relabel) AS relabelled`));
  await run('DROP TABLE known; DROP TABLE called; DROP TABLE seats; DROP TABLE relabel;');
  log(`known companies: ${companies}, headquarters found for ${counts.found} (${counts.on_map} on the map); ${counts.relabelled} offices relabelled`);
  return { companies, ...counts };
}

module.exports = { knownNames };
