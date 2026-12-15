'use strict';

/**
 * The catalog's word searches, in a thread of their own (wordSearchWorker.js): a word many businesses share costs time
 * for every row that has it, whatever the LIMIT.
 */

const path = require('node:path');
const { threadFor } = require('./thread');

const thread = threadFor(path.join(__dirname, 'wordSearchWorker.js'), { name: 'business_catalog.word_search', mostWaiting: 8 });

/**
 * The rows of one search file that match an FTS5 query. Null when it isn't answered by `until`, when too many searches
 * are already waiting, or when the thread failed: the caller goes on with what it has.
 * @param {{ file: string, files: string[], match: string, limit: number, until: number }} ask  `files`: the live search
 *   files; the thread closes any other it still has open
 * @returns {Promise<number[]|null>}
 */
function rowIds({ file, files, match, limit, until }) {
  return thread.ask({ file, files, match, limit }, until);
}

module.exports = { rowIds };
