'use strict';

/** Small helpers the kinds of things a chat can carry share (services/chatItems). */

const supabaseAdmin = require('../../config/supabaseAdmin');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Rows of `table` by `key`, a hundred ids to a read (they travel in the request's address). Throws on a failed read. */
async function rowsBy(table, columns, ids, key = 'id', narrow = (query) => query) {
  const wanted = [...new Set((ids || []).filter(Boolean).map(String))];
  const rows = new Map();
  for (let i = 0; i < wanted.length; i += 100) {
    const { data, error } = await narrow(supabaseAdmin.from(table).select(columns).in(key, wanted.slice(i, i + 100)));
    if (error) throw error;
    for (const row of data || []) rows.set(String(row[key]), row);
  }
  return rows;
}

/** One line of `text`, at most `max` characters, cut at a word where it can be. */
function line(text, max = 120) {
  const flat = String(text || '').replace(/\s+/g, ' ').trim();
  if (flat.length <= max) return flat;
  const cut = flat.slice(0, max);
  const word = cut.lastIndexOf(' ');
  return `${(word > max / 2 ? cut.slice(0, word) : cut).trimEnd()}…`;
}

const join = (...parts) => parts.filter(Boolean).join(' · ');

function dollars(amount) {
  const value = Number(amount);
  if (amount == null || !Number.isFinite(value)) return null;
  return `$${value.toLocaleString('en-US', { minimumFractionDigits: Number.isInteger(value) ? 0 : 2, maximumFractionDigits: 2 })}`;
}
const cents = (amount) => (amount == null ? null : dollars(Number(amount) / 100));

/** A stored picture's address, or null. Local development stores pictures over http. */
function picture(...urls) {
  const allowed = process.env.NODE_ENV === 'production' ? /^https:\/\// : /^https?:\/\//;
  return urls.find((url) => typeof url === 'string' && allowed.test(url)) || null;
}

/** A PostgREST `ilike` pattern for what someone typed; null for nothing typed. */
function pattern(text) {
  const typed = String(text || '').replace(/[%_\\,()*]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60);
  return typed ? `%${typed}%` : null;
}

module.exports = { UUID, rowsBy, line, join, dollars, cents, picture, pattern };
