'use strict';

/**
 * How Insights calls its database functions (all read-only). With DIRECT_DB_READS=on (config/directDb.js: staging,
 * and production once it is switched on) a call goes straight to Postgres over the read-only direct pool, a few
 * milliseconds instead of a Data API round trip; any failure there falls back to the Data API, which answers as before.
 * Otherwise (off, or shadow, whose comparisons are for the reads that opted into them) the Data API answers.
 *
 * Answers what supabase-js's rpc does: { data, error }.
 */

const { AsyncLocalStorage } = require('node:async_hooks');
const supabaseAdmin = require('../../config/supabaseAdmin');
const directDb = require('../../config/directDb');

const NAME = /^[a-z_][a-z0-9_]*$/;

// The computation in progress (services/businessInsights/index.js computePayload): each call's round trip is noted
// on it for Server-Timing (`rt.<function>`, the longest when a function is called more than once).
const timingStore = new AsyncLocalStorage();

async function rpc(fn, args) {
  const started = performance.now();
  try {
    return await call(fn, args);
  } finally {
    const timings = timingStore.getStore();
    if (timings) timings[`rt.${fn}`] = Math.max(timings[`rt.${fn}`] || 0, performance.now() - started);
  }
}

async function call(fn, args) {
  if (directDb.mode() === 'on' && NAME.test(fn)) {
    const names = Object.keys(args);
    try {
      const text = `select public.${fn}(${names.map((name, i) => `${name} => $${i + 1}`).join(', ')}) as r`;
      const rows = await directDb.read(`insights.${fn}`, text, names.map((name) => args[name]));
      return { data: rows[0] ? rows[0].r : null, error: null };
    } catch (error) {
      directDb.fellBack(`insights.${fn}`, error);
    }
  }
  return supabaseAdmin.rpc(fn, args);
}

module.exports = { rpc, timingStore };
