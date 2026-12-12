'use strict';

/**
 * How Insights calls its database functions (all read-only). With DIRECT_DB_READS=on (config/directDb.js: staging,
 * and production once it is switched on) a call goes straight to Postgres over the read-only direct pool, a few
 * milliseconds instead of a Data API round trip; any failure there falls back to the Data API, which answers as before.
 * Otherwise (off, or shadow, whose comparisons are for the reads that opted into them) the Data API answers.
 *
 * Answers what supabase-js's rpc does: { data, error }.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const directDb = require('../../config/directDb');

const NAME = /^[a-z_][a-z0-9_]*$/;

async function rpc(fn, args) {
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

module.exports = { rpc };
