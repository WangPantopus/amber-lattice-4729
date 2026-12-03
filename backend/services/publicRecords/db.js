'use strict';

/**
 * Postgres for public records, straight over DATABASE_URL (the worker and the API both have it; pg-boss uses it too).
 * Two small pools, each opened on first use:
 *   - load: one connection, no statement limit, for the nightly load. A load runs on one session because it stages
 *     each file in that session's temporary tables (memory stays flat, whatever the file's size).
 *   - read: two connections with short limits, for searchRecords and the other reads behind "Find your business"
 *     and the trust lines. Ranking by trigram similarity needs SQL the Data API can't express.
 * Without DATABASE_URL both answer `available() === false` and callers degrade (logged once).
 */

const { Pool } = require('pg');
const logger = require('../../utils/logger');
const dbTiming = require('../../utils/dbTiming');

let loadPool = null;
let readPool = null;
let warned = false;

function available() {
  const ok = Boolean(process.env.DATABASE_URL);
  if (!ok && !warned) {
    warned = true;
    logger.warn('publicRecords: DATABASE_URL is not set; public records are unavailable');
  }
  return ok;
}

function onIdleError(error) {
  logger.warn('publicRecords: idle connection failed', { error: error.message, errorCode: error.code || null });
}

function getLoadPool() {
  if (!loadPool) {
    loadPool = new Pool({
      connectionString: process.env.DATABASE_URL,
      application_name: 'pantopus-public-records-load',
      max: 1,
      idleTimeoutMillis: 10 * 1000,
      connectionTimeoutMillis: 15 * 1000,
    });
    loadPool.on('error', onIdleError);
  }
  return loadPool;
}

function getReadPool() {
  if (!readPool) {
    readPool = new Pool({
      connectionString: process.env.DATABASE_URL,
      application_name: 'pantopus-public-records-read',
      max: 2,
      idleTimeoutMillis: 60 * 1000,
      keepAlive: true,
      connectionTimeoutMillis: 3000,
      statement_timeout: 2500,
      query_timeout: 3000,
    });
    readPool.on('error', onIdleError);
  }
  return readPool;
}

/** Runs `fn(client)` on the load pool's session and releases it. */
async function withLoadClient(fn) {
  const client = await getLoadPool().connect();
  try {
    return await fn(client);
  } finally {
    client.release();
  }
}

/** One read on the read pool, counted in the request's database ledger as "SQL publicRecords/<name>". */
async function read(name, text, values) {
  const call = dbTiming.startCall(new URL(`sql://public-records/${name}`), 'SQL');
  try {
    const result = await getReadPool().query(text, values);
    dbTiming.endCall(call, { status: 200 });
    return result.rows;
  } catch (error) {
    dbTiming.endCall(call, null);
    throw error;
  }
}

/**
 * Runs `fn(client)` inside one read-only transaction on the read pool (for SET LOCAL limits), counted like read().
 * A database error rolls back and is rethrown.
 */
async function readTransaction(name, fn) {
  const call = dbTiming.startCall(new URL(`sql://public-records/${name}`), 'SQL');
  const client = await getReadPool().connect();
  try {
    await client.query('BEGIN READ ONLY');
    const result = await fn(client);
    await client.query('COMMIT');
    dbTiming.endCall(call, { status: 200 });
    return result;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    dbTiming.endCall(call, null);
    throw error;
  } finally {
    client.release();
  }
}

async function close() {
  const pools = [loadPool, readPool].filter(Boolean);
  loadPool = null;
  readPool = null;
  await Promise.allSettled(pools.map((pool) => pool.end()));
}

module.exports = { available, withLoadClient, read, readTransaction, close };
