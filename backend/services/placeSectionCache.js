/**
 * Place Section Cache (W0.3)
 *
 * Shared read-through TTL cache for PlaceIntelligence section providers,
 * backed by the PlaceSectionCache table (migration 156). Section adapters
 * (civic, EPA layers, HUD FMR, DSIRE, …) wrap their provider fetch in
 * `readThrough` and get the Step-1 freshness model for free:
 *
 *   const { payload, fetchedAt, stale } = await readThrough({
 *     cacheKey: `geo:${geohash6}`,        // 'home:…' | 'geo:…' | 'geo9:…' | 'zip:…' | 'county:…'
 *     sectionId: 'civic_districts',
 *     ttlMs: 90 * 24 * 60 * 60 * 1000,
 *     fetch: () => civicProvider.fetchDistricts(latLng),
 *   });
 *
 * Behavior, in order:
 *   1. Fresh row (now < expires_at) → returned without calling `fetch`.
 *   2. Miss/expired → `fetch()` runs; the result is upserted and returned.
 *   3. `fetch()` throws but an expired row exists → that row is returned
 *      with `stale: true` so the composer can emit a `stale` envelope
 *      (section-level degradation, never all-or-nothing).
 *   4. `fetch()` throws with nothing cached → the error propagates to the
 *      caller (composers map it to an `error`/`unavailable` envelope).
 *   5. A provider that timed out is left alone for TIMEOUT_COOLDOWN_MS:
 *      steps 2–4 answer at once (stale row, or the error) instead of
 *      waiting out the timeout again on every Place load while it's down.
 *   6. With an expired row at hand, a provider gets STALE_WAIT_MS to answer;
 *      then the row is served (`stale: true`) and the fetch goes on to refresh
 *      it. Without this a slow provider ran past the section's time budget and
 *      the card read "Couldn't load this" with a good copy in the table.
 *
 * Public facts (SHARED_KEY) are also kept in this process for MEMORY_MS, since
 * each table read is a round trip and one Place load makes about fourteen; and
 * requests that miss the same row together share one provider call.
 *
 * A null or empty fetch result is treated as "provider had nothing"
 * and is NOT cached, so a transient empty answer can't mask data for a
 * full TTL.
 *
 * Resilience: if the table itself is missing (migration not applied yet),
 * the helper logs once and degrades to a direct fetch passthrough — a
 * pre-migration deploy stays correct, just uncached.
 */

const supabaseAdmin = require('../config/supabaseAdmin');
const logger = require('../utils/logger');
const { GeoCache } = require('../utils/geoCache');
const { hasData } = require('./external/cacheHelper');

const TABLE = 'PlaceSectionCache';

// Log the missing-table condition once per process, not once per request.
let warnedMissingTable = false;

// A section's provider that just timed out (EPA ECHO answering nothing for
// minutes, say) is most likely down for every address. Until the cooldown
// ends, misses for that section don't call it again: each would hold the
// whole Place response for the provider's full timeout. Successes and other
// failures don't start a cooldown; the first request after it tries again.
const TIMEOUT_COOLDOWN_MS = 2 * 60 * 1000;
const timedOutUntil = new Map(); // sectionId → epoch ms

// How long an expired row waits for its provider before it's served as it is.
const STALE_WAIT_MS = 1200;

// ── This process's copy of fresh public rows ──
// Only keys that name an area or a public body, never a home or an address record, which can change under
// another process's hand. Kept as JSON, so a caller may edit what it gets. Off under Jest, which mocks the rows.
const SHARED_KEY = /^(geo|geo9|point|zip|county|state|tract|pws|cpsc|us)(:|$)/;
const MEMORY_MS = 5 * 60 * 1000;
const MEMORY_MAX_CHARS = 256 * 1024;
const memory = new GeoCache(3000);

const isShared = (cacheKey) => SHARED_KEY.test(cacheKey) && process.env.NODE_ENV !== 'test';
const rowId = (cacheKey, sectionId) => `${sectionId}|${cacheKey}`;

function remember(cacheKey, sectionId, payload, fetchedAt, expiresAtMs) {
  if (!isShared(cacheKey)) return;
  const json = JSON.stringify({ payload, fetchedAt });
  if (json.length > MEMORY_MAX_CHARS) return;
  memory.set(rowId(cacheKey, sectionId), json, Math.min(expiresAtMs - Date.now(), MEMORY_MS));
}

function recall(cacheKey, sectionId) {
  const kept = memory.get(rowId(cacheKey, sectionId));
  return kept ? JSON.parse(kept) : null;
}

function isTimeout(err) {
  return Boolean(err) && (err.name === 'AbortError' || err.name === 'TimeoutError');
}

function isMissingTableError(error) {
  const msg = String((error && error.message) || '');
  return (
    (error && (error.code === 'PGRST205' || error.code === '42P01')) ||
    msg.includes('schema cache') ||
    msg.includes('does not exist')
  );
}

function warnMissingTableOnce(where, error) {
  if (warnedMissingTable) return;
  warnedMissingTable = true;
  logger.warn(`placeSectionCache: ${where} failed — running uncached (is migration 156 applied?)`, {
    error: error && error.message,
  });
}

// A building-level location cell (`geo9:`, ~5 m) never goes into a log line
// whole: its ~1 km prefix is enough to debug a cache problem.
function logKey(cacheKey) {
  const key = String(cacheKey || '');
  if (key.startsWith('point:')) return 'point:[redacted]';
  return key.startsWith('geo9:') ? `${key.slice(0, 11)}…` : key;
}

async function readRow(cacheKey, sectionId) {
  const { data, error } = await supabaseAdmin
    .from(TABLE)
    .select('payload, fetched_at, expires_at')
    .eq('cache_key', cacheKey)
    .eq('section_id', sectionId)
    .maybeSingle();
  if (error) {
    if (isMissingTableError(error)) warnMissingTableOnce('read', error);
    else logger.warn('placeSectionCache: read failed', { cacheKey: logKey(cacheKey), sectionId, error: error.message });
    return null;
  }
  return data || null;
}

/**
 * readRow through this process's copy, for a reader that takes a stored public row whatever its age (NFIP).
 * Only a payload `keep` accepts is remembered, so a marker another process will replace is read again.
 */
async function readKeptRow(cacheKey, sectionId, keep) {
  const kept = recall(cacheKey, sectionId);
  if (kept) return { payload: kept.payload, fetched_at: kept.fetchedAt };
  const row = await readRow(cacheKey, sectionId);
  if (row && keep(row.payload)) remember(cacheKey, sectionId, row.payload, row.fetched_at, Infinity);
  return row;
}

async function writeRow(cacheKey, sectionId, payload, ttlMs, fetchedAtIso, retain = false) {
  memory.delete(rowId(cacheKey, sectionId));
  const { error } = await supabaseAdmin.from(TABLE).upsert(
    {
      cache_key: cacheKey,
      section_id: sectionId,
      payload,
      fetched_at: fetchedAtIso,
      expires_at: retain ? 'infinity' : new Date(Date.parse(fetchedAtIso) + ttlMs).toISOString(),
    },
    { onConflict: 'cache_key,section_id' },
  );
  if (error) {
    if (isMissingTableError(error)) warnMissingTableOnce('write', error);
    else logger.warn('placeSectionCache: write failed', { cacheKey: logKey(cacheKey), sectionId, error: error.message });
  }
}

/**
 * Read-through cache for one section payload.
 *
 * @param {object} params
 * @param {string} params.cacheKey   Scope-prefixed key ('home:…' | 'geo:…' | 'zip:…' | …).
 * @param {string} params.sectionId  Launch-set section id.
 * @param {number} params.ttlMs      Freshness budget for this section.
 * @param {function(): Promise<*>} params.fetch  Provider fetch; runs only on miss/expiry.
 * @param {boolean} [params.reuseStored=false] Stable facts reuse any valid row;
 *                                              retain it beyond TTL cleanup.
 * @param {function} [params.isUsable]           Validate both stored and fetched data.
 * @param {boolean} [params.allowStale=true]     Serve an expired row when `fetch` fails.
 * @param {number}  [params.maxStaleMs]          Oldest `fetched_at` age a stale row may
 *                                               have; older rows are not served. Omitted
 *                                               ⇒ no limit (the long-standing behavior).
 * @returns {Promise<{payload: *, fetchedAt: string|null, hit: boolean, stale: boolean}>}
 * @throws When `fetch` fails and no (allowed) cached row exists.
 */
async function readThrough({ cacheKey, sectionId, ttlMs, fetch, allowStale = true, maxStaleMs,
  reuseStored = false, isUsable = hasData }) {
  if (!cacheKey || !sectionId || !Number.isFinite(ttlMs) || typeof fetch !== 'function') {
    throw new Error('placeSectionCache.readThrough: cacheKey, sectionId, ttlMs and fetch are required');
  }

  const kept = recall(cacheKey, sectionId);
  if (kept && isUsable(kept.payload)) return { ...kept, hit: true, stale: false };

  const storedRow = await readRow(cacheKey, sectionId);
  const row = storedRow && isUsable(storedRow.payload) ? storedRow : null;
  const now = Date.now();

  if (row && (reuseStored || Date.parse(row.expires_at) > now)) {
    if (reuseStored && row.expires_at !== 'infinity') {
      await writeRow(cacheKey, sectionId, row.payload, ttlMs, row.fetched_at, true);
    }
    remember(cacheKey, sectionId, row.payload, row.fetched_at, reuseStored ? Infinity : Date.parse(row.expires_at));
    return { payload: row.payload, fetchedAt: row.fetched_at, hit: true, stale: false };
  }

  // Past maxStaleMs an expired row is never served, whether the provider just
  // failed, is slow or is cooling down after a timeout.
  const staleAgeOk = !Number.isFinite(maxStaleMs)
    || (row && now - Date.parse(row.fetched_at) <= maxStaleMs);
  const staleRow = row && allowStale && staleAgeOk
    ? { payload: row.payload, fetchedAt: row.fetched_at, hit: true, stale: true } : null;

  const coolingUntil = timedOutUntil.get(sectionId);
  if (coolingUntil > now) {
    if (staleRow) return staleRow;
    throw new Error(`provider timed out; next try after ${new Date(coolingUntil).toISOString()}`);
  }

  const refreshing = refresh({ cacheKey, sectionId, ttlMs, fetch, isUsable, reuseStored });
  if (!staleRow) return refreshing;
  let timer = null;
  const patience = new Promise((resolve) => { timer = setTimeout(() => resolve(staleRow), STALE_WAIT_MS); });
  const answer = refreshing.catch((err) => {
    logger.warn('placeSectionCache: fetch failed — serving stale', {
      cacheKey: logKey(cacheKey),
      sectionId,
      error: err.message,
    });
    return staleRow;
  });
  return Promise.race([answer, patience]).finally(() => clearTimeout(timer));
}

// Provider calls under way: requests that miss the same public row together share one, each with its own copy.
// A private key's caller always runs its own `fetch`, which may tell it more than the payload does. A call that
// hasn't ended after SHARE_MS is stuck, and nobody else joins it.
const SHARE_MS = 10 * 1000;
const refreshes = new Map(); // row id → { call, startedAt }

function refresh(request) {
  if (!isShared(request.cacheKey)) return fetchAndStore(request);
  const id = rowId(request.cacheKey, request.sectionId);
  const running = refreshes.get(id);
  if (running && Date.now() - running.startedAt < SHARE_MS) return running.call.then((result) => structuredClone(result));
  const mine = { startedAt: Date.now() };
  mine.call = fetchAndStore(request).finally(() => { if (refreshes.get(id) === mine) refreshes.delete(id); });
  refreshes.set(id, mine);
  return mine.call;
}

async function fetchAndStore({ cacheKey, sectionId, ttlMs, fetch, isUsable, reuseStored }) {
  const now = Date.now();
  try {
    const payload = await fetch();
    // "Nothing there" is a valid provider answer — surfaced, not cached.
    if (!isUsable(payload)) return { payload: null, fetchedAt: null, hit: false, stale: false };
    const fetchedAtIso = new Date(now).toISOString();
    await writeRow(cacheKey, sectionId, payload, ttlMs, fetchedAtIso, reuseStored);
    remember(cacheKey, sectionId, payload, fetchedAtIso, reuseStored ? Infinity : now + ttlMs);
    return { payload, fetchedAt: fetchedAtIso, hit: false, stale: false };
  } catch (err) {
    if (isTimeout(err)) {
      timedOutUntil.set(sectionId, Date.now() + TIMEOUT_COOLDOWN_MS);
      logger.warn('placeSectionCache: provider timed out — skipping it for a while', {
        sectionId,
        cooldown_ms: TIMEOUT_COOLDOWN_MS,
      });
    }
    throw err;
  }
}

/**
 * The janitor migration 156 promised ("expired rows are kept until
 * overwritten … a future job"). Stale-serving is a feature, so only rows
 * a full `graceDays` PAST expiry are removed — nothing refreshed them in
 * a month, so nothing is reading them either. Batched deletes keep any
 * single run cheap; call it from a job, not a request path.
 *
 * @returns {Promise<number>} rows deleted this run.
 */
async function cleanupLongExpired({ graceDays = 30, batch = 500, maxBatches = 4 } = {}) {
  const cutoff = new Date(Date.now() - graceDays * 24 * 60 * 60 * 1000).toISOString();
  let deleted = 0;
  for (let i = 0; i < maxBatches; i++) {
    const { data: rows, error } = await supabaseAdmin
      .from(TABLE)
      .select('id')
      .lt('expires_at', cutoff)
      .order('expires_at', { ascending: true })
      .limit(batch);
    if (error) {
      if (isMissingTableError(error)) warnMissingTableOnce('cleanup', error);
      else logger.warn('placeSectionCache: cleanup scan failed', { error: error.message });
      return deleted;
    }
    if (!rows || rows.length === 0) break;
    const { error: delErr } = await supabaseAdmin
      .from(TABLE)
      .delete()
      .in('id', rows.map((r) => r.id));
    if (delErr) {
      logger.warn('placeSectionCache: cleanup delete failed', { error: delErr.message });
      return deleted;
    }
    deleted += rows.length;
    if (rows.length < batch) break;
  }
  if (deleted > 0) logger.info('placeSectionCache: janitor removed long-expired rows', { deleted });
  return deleted;
}

module.exports = {
  readThrough,
  cleanupLongExpired,
  // Direct row access for cache-only composition patterns (NFIP: the
  // provider is too slow for the request path, so a background job owns
  // the fetch and the composer only ever reads/marks rows).
  readRow,
  readKeptRow,
  writeRow,
  // Exported for testing/janitor use.
  _internals: { isMissingTableError },
};
