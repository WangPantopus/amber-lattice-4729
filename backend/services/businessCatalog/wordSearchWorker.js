'use strict';

// Runs one word search at a time for wordSearch.js, in its own thread and on its own read-only handles.
// Asked { file, files, match, limit }; answers { result: row ids } or { error }.
const { parentPort } = require('node:worker_threads');
const { DatabaseSync } = process.getBuiltinModule('node:sqlite');
const { sqliteReadPragmas } = require('./index');

const open = new Map(); // file → { db, statement }

function statementFor(file, files) {
  // A file the server has replaced is let go, so it can be deleted.
  for (const [name, held] of open) {
    if (files.includes(name)) continue;
    open.delete(name);
    held.db.close();
  }
  if (!open.has(file)) {
    const db = new DatabaseSync(file, { readOnly: true });
    db.exec(sqliteReadPragmas({ defaultCacheKb: 32768 }));
    open.set(file, { db, statement: db.prepare('SELECT rowid FROM places_fts WHERE places_fts MATCH ? LIMIT ?') });
  }
  return open.get(file).statement;
}

parentPort.on('message', ({ file, files, match, limit }) => {
  try {
    parentPort.postMessage({ result: statementFor(file, files).all(match, limit).map((row) => row.rowid) });
  } catch (error) {
    parentPort.postMessage({ error: error.message });
  }
});
