'use strict';

// Runs one map read at a time for reads.js, in its own thread and on its own read-only handle.
// Asked { kind: 'map'|'search', file, params, ex }; answers { result } or { error }.
const { parentPort } = require('node:worker_threads');
const catalog = require('../businessCatalog');
const { listingsForMap } = require('./map');
const { listingsForSearch } = require('./search');

let open = null;

parentPort.on('message', async ({ kind, file, params, ex }) => {
  try {
    // A file the server has replaced is let go, so it can be deleted.
    if (open !== file) {
      catalog.swap(catalog.openFile(file));
      open = file;
    }
    const result = await (kind === 'map' ? listingsForMap : listingsForSearch)({ ...params, ex });
    parentPort.postMessage({ result });
  } catch (error) {
    parentPort.postMessage({ error: error.message });
  }
});
