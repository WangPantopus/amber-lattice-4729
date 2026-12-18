'use strict';

/**
 * The business map's reads of the catalog (map.js, search.js) in a thread of their own (readsWorker.js): a wide view, a
 * dense city or "Open now" looks at tens of thousands of rows, and every other request waits while the main thread does.
 */

const path = require('node:path');
const catalog = require('../businessCatalog');
const { threadFor } = require('../businessCatalog/thread');
const exclusions = require('./exclusions');

// How long a person waits for the listings; the businesses on Pantopus are answered either way.
const ANSWER_MS = 4000;
const thread = threadFor(path.join(__dirname, 'readsWorker.js'), { name: 'business_map.read', mostWaiting: 24 });

async function read(kind, params) {
  const map = catalog.mapHandle();
  // No search file here: the answer is the empty one, at once.
  if (!map) return kind === 'map' ? require('./map').listingsForMap(params) : require('./search').listingsForSearch(params);
  const answer = await thread.ask({ kind, file: map.handle.file, params, ex: await exclusions.current() }, Date.now() + ANSWER_MS);
  if (!answer) throw new Error('The map read was not answered in time');
  return answer;
}

/** map.listingsForMap and search.listingsForSearch, off the main thread. Throw when they can't be answered. */
const listingsForMap = (params) => read('map', params);
const listingsForSearch = (params) => read('search', params);

module.exports = { listingsForMap, listingsForSearch };
