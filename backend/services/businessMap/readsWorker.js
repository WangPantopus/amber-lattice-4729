'use strict';

// Runs one map/search read at a time for reads.js, in its own thread and on its own read-only handle.
// Accepts two message shapes:
//   - { type: 'sync_ex', version, ex }  (updates cached snapshot; sends no reply)
//   - { kind: 'map'|'search', file, params, ex? }  (answers { result } or { error })
const { parentPort } = require('node:worker_threads');
const catalog = require('../businessCatalog');
const { listingsForMap } = require('./map');
const { listingsForSearch } = require('./search');

let open = null;
let cachedEx = null;

parentPort.on('message', async (msg) => {
  if (msg && msg.type === 'sync_ex') {
    cachedEx = msg.ex || null;
    return;
  }
  const { kind, file, params, ex } = msg || {};
  try {
    // A file the server has replaced is let go, so it can be deleted.
    if (open !== file) {
      catalog.swap(catalog.openFile(file));
      open = file;
    }
    const result = await (kind === 'map' ? listingsForMap : listingsForSearch)({ ...params, ex: ex || cachedEx });
    parentPort.postMessage({ result });
  } catch (error) {
    parentPort.postMessage({ error: error.message });
  }
});
