'use strict';

// Runs one map/search/cell5 read at a time for reads.js, in its own thread and on its own read-only handle.
// Accepts two message shapes:
//   - { type: 'sync_ex', version, ex }  (updates cached snapshot & builds geohash-5 override index; sends no reply)
//   - { kind: 'map'|'search'|'near'|'cell5'|'search_cells'|'osm_twins', file, params, ex? }  (answers { result } or { error })
const { parentPort } = require('node:worker_threads');
const catalog = require('../businessCatalog');
const exclusions = require('./exclusions');
const { listingsForMap, pinnableRowsInCell } = require('./map');
const { listingsForSearch, listingsNear, searchRowsInCells } = require('./search');
const { twinsIn } = require('./osmTwins');

let open = null;
let cachedEx = null;

parentPort.on('message', async (msg) => {
  if (msg && msg.type === 'sync_ex') {
    cachedEx = msg.ex || null;
    if (cachedEx) {
      exclusions.indexOverrides(cachedEx);
      exclusions.indexSubmissions(cachedEx);
    }
    return;
  }
  const { kind, file, params, ex } = msg || {};
  try {
    // A file the server has replaced is let go, so it can be deleted.
    if (open !== file) {
      catalog.swap(catalog.openFile(file));
      open = file;
    }
    const activeEx = ex || cachedEx;
    if (activeEx && !activeEx.overridesByCell5) exclusions.indexOverrides(activeEx);
    if (activeEx && !activeEx.submissionsByCell5) exclusions.indexSubmissions(activeEx);
    let result;
    if (kind === 'cell5') {
      result = await pinnableRowsInCell({ ...params, ex: activeEx });
    } else if (kind === 'search_cells') {
      result = await searchRowsInCells({ ...params, ex: activeEx });
    } else if (kind === 'osm_twins') {
      result = twinsIn(catalog.mapHandle().handle, params.cell, params.stores);
    } else if (kind === 'near') {
      result = await listingsNear({ ...params, ex: activeEx });
    } else if (kind === 'map') {
      result = await listingsForMap({ ...params, ex: activeEx });
    } else {
      result = await listingsForSearch({ ...params, ex: activeEx });
    }
    parentPort.postMessage({ result });
  } catch (error) {
    parentPort.postMessage({ error: error.message });
  }
});
