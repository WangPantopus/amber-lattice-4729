'use strict';

/**
 * The catalog's word searches, in a bounded pool of read-only worker threads (wordSearchWorker.js): a word many
 * businesses share costs time for every row that has it, whatever the LIMIT.
 */

const path = require('node:path');
const { poolFor } = require('./thread');
const metrics = require('../../utils/metrics');
const tracing = require('../../utils/tracing');

function workerCount() {
  if (process.env.NODE_ENV === 'test') return 1;
  const configured = Number.parseInt(String(process.env.BUSINESS_CATALOG_WORD_WORKERS || ''), 10);
  if (Number.isFinite(configured)) return Math.max(1, Math.min(4, configured));
  return 2;
}

const WORD_SIZE = workerCount();
const pool = poolFor(path.join(__dirname, 'wordSearchWorker.js'), {
  name: 'business_catalog.word_search',
  size: WORD_SIZE,
  mostWaiting: Math.max(48, WORD_SIZE * 24),
  onEvent(event) {
    if (event.type === 'enqueue' || event.type === 'dispatch' || event.type === 'done' || event.type === 'rejected') {
      metrics.setBusinessCatalogPoolQueue('word_search', event.queueDepth);
    }
    if (event.type === 'dispatch') {
      metrics.observeBusinessCatalogPoolWait('word_search', event.waitMs / 1000);
    }
  },
});

/**
 * The rows of one search file that match an FTS5 query. Null when it isn't answered by `until`, when too many searches
 * are already waiting, or when the thread failed: the caller goes on with what it has.
 * @param {{ file: string, files: string[], match: string, first?: string, limit: number, keep: number, query: string, state?: string|null,
 *   city?: string|null, until: number }} ask  `files`: the live search files; each worker closes any other it still has open.
 *   `first`: a narrower query whose rows are read before `match`'s, so that `limit` never cuts them off
 *   `keep`: at most this many of up to `limit` that match, the names nearest to `query` (in this state and town) first
 * @returns {Promise<number[]|null>}
 */
async function rowIds({ file, files, match, first, limit, keep, query, state, city, until }) {
  const span = tracing.startChildSpan('business_catalog.word_search');
  try {
    const result = await pool.ask({ file, files, match, first, limit, keep, query, state, city }, until);
    tracing.endSpan(span, result === null);
    return result;
  } catch (err) {
    tracing.endSpan(span, true);
    throw err;
  }
}

module.exports = { rowIds, poolStats: () => pool.stats() };
