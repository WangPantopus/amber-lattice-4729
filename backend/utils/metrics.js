// Prometheus metrics for Grafana Cloud. The API and the worker each serve them on port 9464 at /metrics, inside the
// container: the port isn't published, and the hosts' Alloy scrapes the container's own address (docs/grafana-cloud.md).
//
// Labels never hold an id, a path someone typed or anything from a request: routes are Express's patterns (the same
// keys as middleware/apm.js), database calls are counted by kind, and jobs by their names in code. Every label set
// below is bounded, so the whole set stays well under Grafana Cloud Free's 10k series; the HTTP histogram, the only
// one that grows with the app, also stops adding label sets after MAX_HTTP_LABEL_SETS.
const http = require('node:http');
const client = require('@prometheus-io/client');

const registry = new client.Registry();

// ── HTTP requests ────────────────────────────────────────────────────────
const httpDuration = new client.Histogram({
  name: 'pantopus_http_request_duration_seconds',
  help: 'API request time, by method, Express route pattern and status class',
  labelNames: ['method', 'route', 'status_class'],
  buckets: [0.05, 0.1, 0.3, 1, 3],
  registers: [registry],
});

const METHODS = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']);
// Each label set is 8 series (5 buckets, +Inf, sum, count). Past this many, a new one is counted as route "other".
const MAX_HTTP_LABEL_SETS = 200;
const httpLabelSets = new Set();

function statusClass(status) {
  return status >= 100 && status < 600 ? `${Math.floor(status / 100)}xx` : 'other';
}

/** One finished API request. `route` is a pattern from middleware/apm.js ("/api/homes/:id", or "unmatched"). */
function observeHttp(method, route, status, seconds) {
  const labels = {
    method: METHODS.has(method) ? method : 'OTHER',
    route,
    status_class: statusClass(status),
  };
  const key = `${labels.method} ${labels.route} ${labels.status_class}`;
  if (!httpLabelSets.has(key)) {
    if (httpLabelSets.size >= MAX_HTTP_LABEL_SETS) labels.route = 'other';
    else httpLabelSets.add(key);
  }
  httpDuration.observe(labels, seconds);
}

// ── Database calls (utils/dbTiming.js) ───────────────────────────────────
const dbDuration = new client.Histogram({
  name: 'pantopus_db_call_duration_seconds',
  help: 'Supabase and direct database call time, by kind (read, write, rpc, auth, storage, sql) and outcome',
  labelNames: ['kind', 'outcome'],
  buckets: [0.01, 0.05, 0.1, 0.3, 1, 3],
  registers: [registry],
});
const dbConnections = new client.Counter({
  name: 'pantopus_db_new_connections_total',
  help: 'New connections opened to Supabase (DNS, TCP and TLS), by outcome',
  labelNames: ['outcome'],
  registers: [registry],
});
const dbRetries = new client.Counter({
  name: 'pantopus_db_retries_total',
  help: 'Supabase read calls sent again by the client after a network error',
  registers: [registry],
});

const DB_KINDS = new Set(['read', 'write', 'rpc', 'auth', 'storage', 'sql', 'other']);
const DB_OUTCOMES = new Set(['ok', 'rejected', 'failed']);

function observeDbCall(kind, outcome, seconds) {
  dbDuration.observe({
    kind: DB_KINDS.has(kind) ? kind : 'other',
    outcome: DB_OUTCOMES.has(outcome) ? outcome : 'failed',
  }, seconds);
}

function countDbConnection(outcome) {
  dbConnections.inc({ outcome: outcome === 'ok' ? 'ok' : 'failed' });
}

function countDbRetry() {
  dbRetries.inc();
}

// ── Jobs ─────────────────────────────────────────────────────────────────
const pgbossJobs = new client.Counter({
  name: 'pantopus_pgboss_jobs_total',
  help: 'pg-boss job runs in this process, by queue and outcome (completed, failed)',
  labelNames: ['queue', 'outcome'],
  registers: [registry],
});
const pgbossJobSeconds = new client.Counter({
  name: 'pantopus_pgboss_job_seconds_total',
  help: 'Time spent running pg-boss jobs in this process, by queue',
  labelNames: ['queue'],
  registers: [registry],
});
// The job's name goes in `cron`: Prometheus keeps `job` for the scrape itself.
const cronRuns = new client.Counter({
  name: 'pantopus_cron_runs_total',
  help: 'node-cron job runs in this process, by job name (cron) and outcome (completed, failed, skipped)',
  labelNames: ['cron', 'outcome'],
  registers: [registry],
});

/** `queue` and `job` are the names jobs are registered under in code (jobs/pgBossJobs.js, jobs/index.js). */
function countPgbossJob(queue, outcome, seconds) {
  pgbossJobs.inc({ queue, outcome });
  pgbossJobSeconds.inc({ queue }, seconds);
}

function countCronRun(job, outcome) {
  cronRuns.inc({ cron: job, outcome });
}

// pg-boss keeps each queue's counts in its queue table, refreshed by its monitor every 30 s (jobs/pgBossManager.js),
// so reading them is one small query. A scrape reuses the last reading for 25 s.
const QUEUE_READ_MS = 25_000;
let queueSource = null;
let queueReading = { at: 0, queues: [] };
let queueRead = null;

async function readQueues() {
  if (!queueSource) return [];
  if (Date.now() - queueReading.at < QUEUE_READ_MS) return queueReading.queues;
  queueRead ??= queueSource()
    .then((queues) => { queueReading = { at: Date.now(), queues: Array.isArray(queues) ? queues : [] }; })
    .catch(() => { queueReading = { at: Date.now(), queues: [] }; })
    .finally(() => { queueRead = null; });
  await queueRead;
  return queueReading.queues;
}

new client.Gauge({
  name: 'pantopus_pgboss_queue_size',
  help: 'pg-boss jobs per queue by state: queued (waiting to start), active, deferred (scheduled later)',
  labelNames: ['queue', 'state'],
  registers: [registry],
  async collect() {
    this.reset();
    for (const queue of await readQueues()) {
      if (!queue?.name) continue;
      this.set({ queue: queue.name, state: 'queued' }, Number(queue.queuedCount) || 0);
      this.set({ queue: queue.name, state: 'active' }, Number(queue.activeCount) || 0);
      this.set({ queue: queue.name, state: 'deferred' }, Number(queue.deferredCount) || 0);
    }
  },
});

/** `read` resolves to pg-boss's getQueues() rows. Called once pg-boss has started. */
function watchPgbossQueues(read) {
  queueSource = read;
}

// ── Business catalog & map ───────────────────────────────────────────────
// Strictly bounded labels so series count stays minimal under Grafana Cloud Free's 10k series cap.
const businessMapDuration = new client.Histogram({
  name: 'pantopus_business_map_duration_seconds',
  help: 'Business map, search and card read time, by endpoint, mode and outcome',
  labelNames: ['endpoint', 'mode', 'outcome'],
  buckets: [0.005, 0.015, 0.04, 0.08, 0.15, 0.3, 1, 2.5],
  registers: [registry],
});
const businessCatalogPoolWait = new client.Histogram({
  name: 'pantopus_business_catalog_pool_wait_seconds',
  help: 'Time a catalog read spent waiting for an idle worker thread, by pool',
  labelNames: ['pool'],
  buckets: [0.001, 0.005, 0.02, 0.05, 0.15, 0.5, 1.5],
  registers: [registry],
});
const businessCatalogPoolQueue = new client.Gauge({
  name: 'pantopus_business_catalog_pool_queue_depth',
  help: 'Catalog reads currently waiting in the worker pool queue, by pool',
  labelNames: ['pool'],
  registers: [registry],
});
const businessCatalogRows = new client.Gauge({
  name: 'pantopus_business_catalog_rows',
  help: 'Rows in the currently loaded business catalog search files',
  registers: [registry],
});
const businessCatalogDiskFreeBytes = new client.Gauge({
  name: 'pantopus_business_catalog_disk_free_bytes',
  help: 'Free bytes on the business catalog volume',
  registers: [registry],
});
const businessCatalogSwapWarmupSeconds = new client.Gauge({
  name: 'pantopus_business_catalog_swap_warmup_seconds',
  help: 'Pre-swap SQLite page-cache warmup time for the live catalog file',
  registers: [registry],
});
const businessCatalogCacheEvents = new client.Counter({
  name: 'pantopus_business_catalog_cache_events_total',
  help: 'Business catalog cache lookups by layer, surface and outcome',
  labelNames: ['layer', 'surface', 'outcome'],
  registers: [registry],
});
const businessMapOsmFallbackDuration = new client.Histogram({
  name: 'pantopus_business_map_osm_fallback_duration_seconds',
  help: 'Read-time OSM storefront fallback lookup time, by mode and outcome',
  labelNames: ['mode', 'outcome'],
  buckets: [0.002, 0.005, 0.015, 0.04, 0.08, 0.12, 0.3],
  registers: [registry],
});
const businessMapOsmTimeouts = new client.Counter({
  name: 'pantopus_business_map_osm_timeouts_total',
  help: 'Read-time OSM storefront fallback timeouts and circuit-breaker trips, by mode',
  labelNames: ['mode'],
  registers: [registry],
});

let catalogBuiltAtMs = null;
new client.Gauge({
  name: 'pantopus_business_catalog_release_age_seconds',
  help: 'Age in seconds of the currently loaded business catalog build',
  registers: [registry],
  collect() {
    if (catalogBuiltAtMs != null) {
      this.set(Math.max(0, (Date.now() - catalogBuiltAtMs) / 1000));
    }
  },
});

const BIZ_ENDPOINTS = new Set(['map', 'search', 'near', 'card']);
const BIZ_MODES = new Set(['pins', 'cells', 'zoom_in', 'search', 'card', 'other']);
const BIZ_OUTCOMES = new Set(['ok', 'timeout', 'rejected', 'error']);
const BIZ_POOLS = new Set(['map', 'word_search']);
const BIZ_CACHE_LAYERS = new Set(['l1', 'l2']);
const BIZ_CACHE_SURFACES = new Set(['card', 'cells', 'pins', 'search']);
const BIZ_CACHE_OUTCOMES = new Set(['hit', 'miss', 'coalesced', 'evicted']);
const BIZ_OSM_MODES = new Set(['pins', 'search', 'card']);
const BIZ_OSM_OUTCOMES = new Set(['ok', 'timeout', 'circuit_open', 'error']);

function observeBusinessMap(endpoint, mode, outcome, seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return;
  businessMapDuration.observe({
    endpoint: BIZ_ENDPOINTS.has(endpoint) ? endpoint : 'map',
    mode: BIZ_MODES.has(mode) ? mode : 'other',
    outcome: BIZ_OUTCOMES.has(outcome) ? outcome : 'error',
  }, seconds);
}

function observeBusinessCatalogPoolWait(pool, seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return;
  businessCatalogPoolWait.observe({ pool: BIZ_POOLS.has(pool) ? pool : 'map' }, seconds);
}

function setBusinessCatalogPoolQueue(pool, depth) {
  if (!Number.isFinite(depth) || depth < 0) return;
  businessCatalogPoolQueue.set({ pool: BIZ_POOLS.has(pool) ? pool : 'map' }, depth);
}

function recordBusinessCatalogStatus({ rows = null, diskFreeBytes = null, builtAt = null, warmupSeconds = null } = {}) {
  if (Number.isFinite(rows)) businessCatalogRows.set(rows);
  if (Number.isFinite(diskFreeBytes)) businessCatalogDiskFreeBytes.set(diskFreeBytes);
  if (Number.isFinite(warmupSeconds)) businessCatalogSwapWarmupSeconds.set(warmupSeconds);
  if (builtAt) {
    const parsed = Date.parse(builtAt);
    if (Number.isFinite(parsed)) catalogBuiltAtMs = parsed;
  }
}

function countBusinessCatalogCache(layer, surface, outcome) {
  businessCatalogCacheEvents.inc({
    layer: BIZ_CACHE_LAYERS.has(layer) ? layer : 'l1',
    surface: BIZ_CACHE_SURFACES.has(surface) ? surface : 'pins',
    outcome: BIZ_CACHE_OUTCOMES.has(outcome) ? outcome : 'miss',
  });
}

function observeBusinessMapOsmFallback(mode, outcome, seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return;
  businessMapOsmFallbackDuration.observe({
    mode: BIZ_OSM_MODES.has(mode) ? mode : 'pins',
    outcome: BIZ_OSM_OUTCOMES.has(outcome) ? outcome : 'error',
  }, seconds);
}

function countBusinessMapOsmTimeout(mode) {
  businessMapOsmTimeouts.inc({ mode: BIZ_OSM_MODES.has(mode) ? mode : 'pins' });
}

// ── Finding things ───────────────────────────────────────────────────────
// How often each choice gets each kind of answer. Never who asked, nor where.
const ideas = new client.Counter({
  name: 'pantopus_ideas_total',
  help: 'Answers of POST /api/ideas, by what was wanted (eat, do, done, friends, around) and the state of the answer',
  labelNames: ['want', 'state'],
  registers: [registry],
});
const countIdea = (want, state) => ideas.inc({ want, state });

const weekJobs = new client.Counter({
  name: 'pantopus_your_week_total',
  help: 'Your week: jobs offered, added and undone, and requests sent to someone at home',
  labelNames: ['what'],
  registers: [registry],
});
const countWeek = (what, count) => { if (count > 0) weekJobs.inc({ what }, count); };

// ── Socket.IO ────────────────────────────────────────────────────────────
let socketServer = null;
new client.Gauge({
  name: 'pantopus_socketio_connections',
  help: 'Open Socket.IO connections to this API process',
  registers: [registry],
  collect() {
    this.set(socketServer?.engine?.clientsCount || 0);
  },
});

function watchSocketServer(io) {
  socketServer = io;
}

// ── /metrics ─────────────────────────────────────────────────────────────
const DEFAULT_PORT = 9464;
let server = null;

/** The port /metrics is served on, or null when METRICS_PORT is "off" or 0. */
function metricsPort() {
  const configured = String(process.env.METRICS_PORT ?? '').trim().toLowerCase();
  if (configured === '') return DEFAULT_PORT;
  if (['off', 'false', 'no', '0'].includes(configured)) return null;
  const port = Number.parseInt(configured, 10);
  return Number.isInteger(port) && port > 0 && port < 65536 ? port : DEFAULT_PORT;
}

/**
 * Serves /metrics and starts the Node.js and process metrics. Not in tests. The scraper labels each process itself
 * (service, environment, instance), so no label here says which one this is. A port already in use (an API and a
 * worker run side by side on one machine without Docker) is logged and skipped; the process carries on.
 */
function startServer() {
  if (server || process.env.NODE_ENV === 'test') return;
  const port = metricsPort();
  if (!port) return;
  client.collectDefaultMetrics({
    register: registry,
    gcDurationBuckets: [0.001, 0.01, 0.1, 1],
    eventLoopUtilizationBuckets: [0.25, 0.5, 0.75, 0.9, 1],
  });
  server = http.createServer(async (req, res) => {
    if (req.method !== 'GET' || req.url.split('?')[0] !== '/metrics') {
      res.writeHead(404).end();
      return;
    }
    try {
      const body = await registry.metrics();
      res.writeHead(200, { 'Content-Type': registry.contentType }).end(body);
    } catch {
      res.writeHead(500).end();
    }
  });
  server.on('error', (error) => {
    require('./logger').warn('Metrics server not started', { port, error: error.code || error.message });
    server = null;
  });
  // Every address inside the container; the port is reachable only from the host (no -p for it).
  server.listen(port, process.env.METRICS_HOST || '0.0.0.0');
  server.unref();
}

module.exports = {
  registry,
  metricsPort,
  observeHttp,
  observeDbCall,
  countDbConnection,
  countDbRetry,
  countPgbossJob,
  countCronRun,
  watchPgbossQueues,
  watchSocketServer,
  observeBusinessMap,
  observeBusinessCatalogPoolWait,
  setBusinessCatalogPoolQueue,
  recordBusinessCatalogStatus,
  countBusinessCatalogCache,
  observeBusinessMapOsmFallback,
  countBusinessMapOsmTimeout,
  countIdea,
  countWeek,
  startServer,
};
