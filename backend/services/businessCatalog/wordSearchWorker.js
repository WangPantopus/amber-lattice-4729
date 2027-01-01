'use strict';

// Runs one word search at a time for wordSearch.js, in its own thread and on its own read-only handles.
// Asked { file, files, match, first, limit, keep, query, state, city }; answers { result: row ids } or { error }. The word index gives
// its rows in the file's own order, state by state, so when more than `keep` match, the names nearest to `query` are chosen
// here, out of up to `limit`, and only those are read again by the server's own thread.
const { parentPort } = require('node:worker_threads');
const { DatabaseSync } = process.getBuiltinModule('node:sqlite');
const { sqliteReadPragmas } = require('./index');
const { fold } = require('./format');

// Names are read for this long at most; what matched after that is left out, as it all was before.
const READ_NAMES_MS = 500;

const open = new Map(); // file → { db, matching, named }

function statementsFor(file, files) {
  // A file the server has replaced is let go, so it can be deleted.
  for (const [name, held] of open) {
    if (files.includes(name)) continue;
    open.delete(name);
    held.db.close();
  }
  if (!open.has(file)) {
    const db = new DatabaseSync(file, { readOnly: true });
    db.exec(sqliteReadPragmas({ defaultCacheKb: 32768 }));
    open.set(file, {
      db,
      matching: db.prepare('SELECT rowid FROM places_fts WHERE places_fts MATCH ? LIMIT ?'),
      named: db.prepare('SELECT name, city, state, open_status FROM places WHERE rid = ?'),
    });
  }
  return open.get(file);
}

/** The `keep` rows whose names are nearest to what was typed: that very name, one that begins with it, the rest. */
function nearestNames(named, rids, { keep, query, state, city }) {
  const until = performance.now() + READ_NAMES_MS;
  const kept = [];
  const typed = query.split(' ');
  for (const [at, rid] of rids.entries()) {
    if (at % 64 === 0 && at && performance.now() > until) break;
    const row = named.get(rid);
    if (!row || (state && row.state !== state) || (city && String(row.city || '').toLowerCase() !== city.toLowerCase())) continue;
    const name = fold(row.name);
    const match = name === query ? 0 : name.startsWith(`${query} `) ? 1 : typed.every((word) => ` ${name} `.includes(` ${word} `)) ? 2 : name.startsWith(query) ? 3 : 4;
    kept.push({ rid, order: match * 2 + (row.open_status === 'closed' ? 1 : 0) });
  }
  return kept.sort((a, b) => a.order - b.order).slice(0, keep).map(({ rid }) => rid);
}

parentPort.on('message', ({ file, files, match, first = null, limit, keep = limit, query = '', state = null, city = null }) => {
  try {
    const { matching, named } = statementsFor(file, files);
    // The rows come state by state: without the whole words first, a common beginning ("meta" of metal) fills the limit.
    const whole = first && first !== match ? matching.all(first, limit).map((row) => row.rowid) : [];
    const rids = whole.length < limit ? [...new Set([...whole, ...matching.all(match, limit).map((row) => row.rowid)])].slice(0, limit) : whole;
    parentPort.postMessage({ result: rids.length > keep ? nearestNames(named, rids, { keep, query, state, city }) : rids });
  } catch (error) {
    parentPort.postMessage({ error: error.message });
  }
});
