'use strict';
// The search file, catalog.sqlite (backend/services/businessCatalog/format.js describes it). DuckDB fills its plain
// tables through its sqlite extension; Node's own SQLite (the one the API reads it with) then builds the indexes and
// the word index, so the file is built by the same SQLite that reads it.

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
  name_fold TEXT NOT NULL,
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
  is_home_like INTEGER NOT NULL DEFAULT 0
)`;

/** Makes an empty search file with the plain tables DuckDB fills, and a staging file for the word index's text. */
function createSearchFile(file, stageFile) {
  for (const f of [file, stageFile]) fs.rmSync(f, { force: true });
  const db = new DatabaseSync(file);
  db.exec(`PRAGMA page_size = 4096; PRAGMA journal_mode = OFF;
    ${PLACES};
    CREATE TABLE other_ids (source_key TEXT NOT NULL, rid INTEGER NOT NULL);
    CREATE TABLE aliases (old_id TEXT PRIMARY KEY, pantopus_id TEXT NOT NULL) WITHOUT ROWID;
    CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT) WITHOUT ROWID;`);
  db.close();
  const stage = new DatabaseSync(stageFile);
  stage.exec(`PRAGMA journal_mode = OFF;
    CREATE TABLE words (rid INTEGER PRIMARY KEY, name TEXT, city TEXT, brand TEXT, category TEXT);`);
  stage.close();
}

/** Builds the indexes and the word index, writes meta, and leaves the file ready to open read-only. */
function finishSearchFile(file, stageFile, meta, log) {
  const db = new DatabaseSync(file);
  const step = (label, sql) => {
    const started = Date.now();
    db.exec(sql);
    log(`search file: ${label} in ${((Date.now() - started) / 1000).toFixed(1)} s`);
  };
  db.exec('PRAGMA journal_mode = OFF; PRAGMA synchronous = OFF; PRAGMA cache_size = -1000000; PRAGMA temp_store = MEMORY;');
  step('cell index', 'CREATE INDEX places_geohash6 ON places (geohash6)');
  step('phone index', 'CREATE INDEX places_phone ON places (phone_e164) WHERE phone_e164 IS NOT NULL');
  step('website index', 'CREATE INDEX places_domain ON places (website_domain) WHERE website_domain IS NOT NULL');
  step('id indexes', `CREATE UNIQUE INDEX places_pantopus_id ON places (pantopus_id);
    CREATE INDEX places_overture_id ON places (overture_id) WHERE overture_id IS NOT NULL;
    CREATE INDEX places_fsq_id ON places (fsq_id) WHERE fsq_id IS NOT NULL;
    CREATE INDEX places_atp_id ON places (atp_id) WHERE atp_id IS NOT NULL;
    CREATE INDEX other_ids_key ON other_ids (source_key);`);
  // Contentless: the text was folded when it was staged, and the rows are read from places by rowid. Without word
  // positions or row sizes (detail=column, columnsize=0): the reader asks only for words and word beginnings in named
  // columns and ranks in JavaScript, and the index is a third smaller.
  step('word index', `CREATE VIRTUAL TABLE places_fts USING fts5(name, city, brand, category, content='',
      prefix='2 3 4', tokenize='unicode61 remove_diacritics 2', detail=column, columnsize=0);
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
