'use strict';
// The search file, catalog.sqlite (backend/services/businessCatalog/format.js describes schema v2). DuckDB fills its
// plain tables through its sqlite extension; Node's own SQLite (the one the API reads it with) then builds the indexes
// and the word index, so the file is built by the same SQLite that reads it.

const fs = require('node:fs');
const { DatabaseSync } = require('node:sqlite');
const { SCHEMA_VERSION } = require('../../../backend/services/businessCatalog/format.js');

const PLACES = `CREATE TABLE places (
  rid INTEGER PRIMARY KEY,
  pantopus_id TEXT NOT NULL,
  overture_id TEXT,
  fsq_id TEXT,
  atp_id TEXT,
  source TEXT NOT NULL,
  name TEXT NOT NULL,
  name_fold TEXT,
  brand TEXT,
  category TEXT,
  categories_json TEXT,
  street TEXT,
  city TEXT,
  state TEXT,
  zipcode TEXT,
  lat REAL,
  lng REAL,
  geohash6 TEXT,
  phone_e164 TEXT,
  website TEXT,
  website_domain TEXT,
  socials_json TEXT,
  hours_json TEXT,
  store_url TEXT,
  open_status TEXT,
  confidence REAL,
  source_date TEXT,
  is_home_like INTEGER NOT NULL DEFAULT 0,
  has_place_listing INTEGER NOT NULL DEFAULT 1,
  is_individual INTEGER NOT NULL DEFAULT 0,
  phone_is_registry INTEGER NOT NULL DEFAULT 0
)`;

const REGISTRY_META = `CREATE TABLE registry_meta (
  rid INTEGER PRIMARY KEY,
  reg_source TEXT,
  reg_source_id TEXT NOT NULL,
  kind TEXT,
  status TEXT,
  since INTEGER,
  licence TEXT,
  identifiers_json TEXT,
  facts_json TEXT,
  reg_phone_e164 TEXT
)`;

/** Makes an empty search file with the plain tables DuckDB fills, and a staging file for the word index's text. */
function createSearchFile(file, stageFile) {
  for (const f of [file, stageFile]) fs.rmSync(f, { force: true });
  const db = new DatabaseSync(file);
  db.exec(`PRAGMA page_size = 8192; PRAGMA journal_mode = OFF;
    ${PLACES};
    ${REGISTRY_META};
    CREATE TABLE business_numbers (num TEXT NOT NULL, rid INTEGER NOT NULL, PRIMARY KEY (num, rid)) WITHOUT ROWID;
    CREATE TABLE other_ids (source_key TEXT NOT NULL, rid INTEGER NOT NULL);
    CREATE TABLE aliases (old_id TEXT PRIMARY KEY, pantopus_id TEXT NOT NULL) WITHOUT ROWID;
    CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT) WITHOUT ROWID;`);
  db.close();
  const stage = new DatabaseSync(stageFile);
  stage.exec(`PRAGMA page_size = 8192; PRAGMA journal_mode = OFF;
    CREATE TABLE words (rid INTEGER PRIMARY KEY, name TEXT, city TEXT, brand TEXT, category TEXT);`);
  stage.close();
}

/** Builds the indexes and the word index, writes meta, and leaves the file ready to open read-only. */
function finishSearchFile(file, stageFile, meta, log, { registryOnly = false } = {}) {
  const db = new DatabaseSync(file);
  const tag = registryOnly ? 'registries file' : 'search file';
  const step = (label, sql) => {
    const started = Date.now();
    db.exec(sql);
    log(`${tag}: ${label} in ${((Date.now() - started) / 1000).toFixed(1)} s`);
  };
  db.exec('PRAGMA journal_mode = OFF; PRAGMA synchronous = OFF; PRAGMA cache_size = -1000000; PRAGMA temp_store = FILE;');
  // Partial cell index: registry-only rows and individuals have geohash6 IS NULL and never appear on maps.
  if (!registryOnly) {
    step('cell index', 'CREATE INDEX places_geohash6 ON places (geohash6) WHERE geohash6 IS NOT NULL');
  }
  step('phone index', `CREATE INDEX places_phone ON places (phone_e164) WHERE phone_e164 IS NOT NULL;
    CREATE INDEX registry_meta_phone ON registry_meta (reg_phone_e164) WHERE reg_phone_e164 IS NOT NULL;`);
  step('website index', 'CREATE INDEX places_domain ON places (website_domain) WHERE website_domain IS NOT NULL');
  step('id indexes', registryOnly
    ? `CREATE UNIQUE INDEX places_pantopus_id ON places (pantopus_id);
      CREATE INDEX other_ids_key ON other_ids (source_key);`
    : `CREATE UNIQUE INDEX places_pantopus_id ON places (pantopus_id);
      CREATE INDEX places_overture_id ON places (overture_id) WHERE overture_id IS NOT NULL;
      CREATE INDEX places_fsq_id ON places (fsq_id) WHERE fsq_id IS NOT NULL;
      CREATE INDEX places_atp_id ON places (atp_id) WHERE atp_id IS NOT NULL;
      CREATE INDEX other_ids_key ON other_ids (source_key);`);
  // Contentless FTS5 over non-individual rows only (individuals are never searchable by name).
  // prefix='2' keeps 2+ letter prefix lookups at 0.3-1.1 ms while saving ~540 MB nationwide vs '2 3'.
  step('word index', `CREATE VIRTUAL TABLE places_fts USING fts5(name, city, brand, category, content='',
      prefix='2', tokenize='unicode61 remove_diacritics 2', detail=column, columnsize=0);
    ATTACH DATABASE '${stageFile.replace(/'/g, "''")}' AS stage;
    INSERT INTO places_fts (rowid, name, city, brand, category) SELECT rid, name, city, brand, category FROM stage.words;
    DETACH DATABASE stage;
    INSERT INTO places_fts (places_fts) VALUES ('optimize');`);
  const insert = db.prepare('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)');
  for (const [key, value] of Object.entries({ ...meta, schema: SCHEMA_VERSION })) {
    insert.run(key, typeof value === 'string' ? value : JSON.stringify(value));
  }
  step('statistics', 'ANALYZE');
  db.exec('PRAGMA journal_mode = DELETE');
  db.close();
  fs.rmSync(stageFile, { force: true });
}

module.exports = { createSearchFile, finishSearchFile };
