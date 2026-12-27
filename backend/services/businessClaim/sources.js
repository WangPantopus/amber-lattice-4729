'use strict';

// The three sources the claim routes read, each owned by its own module (contract §4): the public records
// (services/publicRecords), the national catalog (services/businessCatalog) and the website reader
// (services/businessEnrichment). Each is loaded on first use. A module that is missing or fails to load counts as
// "unavailable": logged once, and the routes answer without it.

const logger = require('../../utils/logger');

const loaded = new Map();
const warned = new Map();
// Again after a while: a fault next week isn't the one that was said today.
const WARN_AGAIN_MS = 10 * 60 * 1000;

function warnOnce(key, message, meta) {
  if (Date.now() - (warned.get(key) ?? -Infinity) < WARN_AGAIN_MS) return;
  warned.set(key, Date.now());
  logger.warn(message, meta);
}

function load(name, path) {
  if (loaded.has(name)) return loaded.get(name);
  let mod = null;
  try {
    // eslint-disable-next-line global-require, import/no-dynamic-require
    mod = require(path);
  } catch (err) {
    warnOnce(`load:${name}`, 'businessClaim.source_unavailable', { source: name, error: err.code || err.message });
  }
  loaded.set(name, mod);
  return mod;
}

const records = () => load('records', '../publicRecords');
const catalog = () => load('catalog', '../businessCatalog');
const enrichment = () => load('enrichment', '../businessEnrichment');

/**
 * Call fn(module) when the module and its function exist; any failure answers `fallback` (logged every ten minutes at most per
 * source and function, never with the arguments, which can hold a phone or a name).
 */
async function call(source, fnName, args, fallback) {
  const mod = { records, catalog, enrichment }[source]();
  if (!mod || typeof mod[fnName] !== 'function') return { ok: false, value: fallback };
  try {
    return { ok: true, value: await mod[fnName](...args) };
  } catch (err) {
    warnOnce(`call:${source}.${fnName}`, 'businessClaim.source_failed', { source, fn: fnName, error: err.message });
    return { ok: false, value: fallback };
  }
}

/** Is the catalog's search file there? (S2's status(); a missing module or file is unavailable.) */
async function catalogAvailable() {
  const { ok, value } = await call('catalog', 'status', [], null);
  return ok && Boolean(value && value.available);
}

module.exports = { records, catalog, enrichment, call, catalogAvailable, warnOnce };
