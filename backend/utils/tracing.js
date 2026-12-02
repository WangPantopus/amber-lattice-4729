// Traces for Grafana Cloud (Tempo), only where OTEL_EXPORTER_OTLP_ENDPOINT is set: the hosts' deploy points it at
// Alloy on the Docker bridge, which forwards to Grafana Cloud (docs/grafana-cloud.md). Without it nothing here loads
// or runs. app.js and worker.js call start() before they load http and Express, so both can be instrumented.
//
// What a trace shows: the API request (by Express route pattern) or the job run, its route handlers, and its
// database calls and other outgoing requests, with their times and status codes. A ratio of new traces is kept
// (OTEL_TRACES_SAMPLER_ARG, 0.25 by default); a sampled request keeps all of its spans.
//
// Privacy. Spans leave this process only through SafeExporter, which rebuilds each one from an allowlist, so an
// attribute an instrumentation adds in a later version is dropped, not sent. It never sends a query string, a raw
// path (a server span shows its route pattern, as in middleware/apm.js), a Supabase filter, a Storage object key, an
// Auth user id, a request or response body, a header, a client address, a user agent, an error message or a stack.
// Outgoing requests to anything but Supabase show only their host. Trace context is read from incoming requests but
// never added to outgoing ones, so third parties get no trace ids.
const http = require('node:http');
const os = require('node:os');

let provider = null;
let tracer = null;
let api = null;

const DEFAULT_RATIO = 0.25;
const METHODS = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']);

// Requests not worth a trace: Docker's readiness check every 5 s, the liveness root, the APM snapshot, Socket.IO's
// transport (its events aren't traced), and Prometheus scrapes on the metrics port.
const UNTRACED_PATH = /^\/(?:$|health$|api\/health\/metrics$|socket\.io(?:\/|$))/;

// Attributes copied as they are, when present. Everything else is dropped.
const KEEP = [
  'http.request.method', 'http.method',
  'http.response.status_code', 'http.status_code',
  'network.protocol.version', 'http.flavor',
  'url.scheme', 'http.scheme',
  'server.port',
  'express.type',
  'pantopus.job',
  'pantopus.queue',
];
const MAX_TEXT = 128;

function sampleRatio() {
  const value = Number.parseFloat(process.env.OTEL_TRACES_SAMPLER_ARG);
  return Number.isFinite(value) && value >= 0 && value <= 1 ? value : DEFAULT_RATIO;
}

function text(value) {
  return typeof value === 'string' ? value.slice(0, MAX_TEXT) : undefined;
}

function methodOf(attributes) {
  const method = String(attributes['http.request.method'] || attributes['http.method'] || '').toUpperCase();
  return METHODS.has(method) ? method : 'OTHER';
}

// A route pattern from code can still be written with a literal id or a bearer code in a mount path; any segment
// that isn't a plain word or a :param (at most two digits, as in v1 or oauth2) becomes ":id", and bearer-link paths
// keep their prefix only.
const WORD_SEGMENT = /^(?::?[A-Za-z_][\w.-]{0,47}\??|\*\w{0,32})?$/;
function safeSegment(segment) {
  return WORD_SEGMENT.test(segment) && segment.replace(/\D/g, '').length <= 2 ? segment : ':id';
}

function safePattern(value) {
  if (typeof value !== 'string' || !value) return undefined;
  const { redactBearerPath } = require('./redactLogMeta');
  return redactBearerPath(value).split('/').map(safeSegment).join('/').slice(0, MAX_TEXT);
}

function supabaseHost() {
  try {
    return new URL(process.env.SUPABASE_URL).host;
  } catch {
    return null;
  }
}

// "/rest/v1/HomeOccupancy", "/rest/v1/rpc/home_record_context", "/auth/v1/admin", "/storage/v1/object": the
// table, function or area only (utils/dbTiming.js names calls the same way). Never the rest of the path.
function supabasePath(pathname) {
  const [service, version, first, second] = String(pathname || '').split('/').filter(Boolean);
  const clean = (value) => String(value || '').replace(/[^A-Za-z0-9_]/g, '').slice(0, 64);
  const parts = [service, version, first].map(clean);
  if (service === 'rest' && first === 'rpc') parts.push(clean(second));
  return `/${parts.filter(Boolean).join('/')}`;
}

function clientTarget(attributes, supabase) {
  let url = null;
  try {
    url = new URL(attributes['url.full'] || attributes['http.url']);
  } catch {
    // An http client span without a parsable URL still has its peer.
  }
  const host = url?.host || text(attributes['server.address'] || attributes['net.peer.name']) || 'unknown';
  const scheme = url?.protocol.replace(':', '') || text(attributes['url.scheme']) || 'https';
  if (supabase && host === supabase) {
    const path = supabasePath(url?.pathname);
    return { host, path, full: `${scheme}://${host}${path}`, label: path.replace(/^\/(rest|auth|storage)\/v1\//, '$1 ') };
  }
  return { host, path: undefined, full: `${scheme}://${host}`, label: host };
}

function safeAttributes(span, supabase) {
  const source = span.attributes || {};
  const out = {};
  for (const key of KEEP) {
    const value = source[key];
    if (typeof value === 'number' || typeof value === 'boolean') out[key] = value;
    else if (typeof value === 'string') out[key] = value.slice(0, MAX_TEXT);
  }
  const errorType = text(source['error.type']);
  if (errorType && /^[\w.:-]+$/.test(errorType)) out['error.type'] = errorType;

  const kind = span.kind;
  let name;
  if (kind === api.SpanKind.SERVER) {
    const route = safePattern(source['pantopus.route']) || 'unmatched';
    out['http.route'] = route;
    out['url.path'] = route;
    const host = text(source['server.address'] || source['net.host.name']);
    if (host && /^[A-Za-z0-9.-]+$/.test(host)) out['server.address'] = host;
    name = `${methodOf(source)} ${route}`;
  } else if (kind === api.SpanKind.CLIENT) {
    const target = clientTarget(source, supabase);
    out['server.address'] = target.host;
    out['url.full'] = target.full;
    if (target.path) out['url.path'] = target.path;
    name = `${methodOf(source)} ${target.label}`;
  } else {
    // Express handler and router spans ("request handler - /api/homes/:id"), job runs ("cron weather-alerts"),
    // direct SQL reads ("SQL pulse_list"): named in code. Their patterns pass through safePattern all the same.
    const route = safePattern(source['http.route']);
    if (route) out['http.route'] = route;
    const expressName = safePattern(source['express.name']);
    if (expressName) out['express.name'] = expressName;
    const [prefix, ...rest] = String(span.name || '').split(' - ');
    name = rest.length ? `${prefix.slice(0, 40)} - ${safePattern(rest.join(' - ')) || ''}` : String(span.name || '').slice(0, MAX_TEXT);
  }
  return { name, attributes: out };
}

/** Wraps the OTLP exporter: every span is rebuilt from the allowlist above before it is sent. */
class SafeExporter {
  constructor(inner) {
    this.inner = inner;
    this.supabase = supabaseHost();
  }

  export(spans, done) {
    let safe;
    try {
      safe = spans.map((span) => {
        const { name, attributes } = safeAttributes(span, this.supabase);
        // The rest of the span (ids, times, kind, resource, scope) is read through the original.
        return Object.create(span, {
          name: { value: name, enumerable: true },
          attributes: { value: attributes, enumerable: true },
          status: { value: { code: span.status?.code ?? api.SpanStatusCode.UNSET }, enumerable: true },
          events: {
            value: (span.events || [])
              .filter((event) => event.name === 'exception')
              .map((event) => ({
                name: 'exception',
                time: event.time,
                attributes: text(event.attributes?.['exception.type'])
                  ? { 'exception.type': text(event.attributes['exception.type']) }
                  : {},
                droppedAttributesCount: 0,
              })),
            enumerable: true,
          },
          links: { value: [], enumerable: true },
          droppedAttributesCount: { value: 0, enumerable: true },
          droppedEventsCount: { value: 0, enumerable: true },
          droppedLinksCount: { value: 0, enumerable: true },
        });
      });
    } catch (error) {
      done({ code: 1, error });
      return;
    }
    this.inner.export(safe, done);
  }

  shutdown() {
    return this.inner.shutdown();
  }

  forceFlush() {
    return this.inner.forceFlush ? this.inner.forceFlush() : Promise.resolve();
  }
}

/**
 * Starts tracing for `serviceName` ("pantopus-api" or "pantopus-worker") when OTEL_EXPORTER_OTLP_ENDPOINT is set.
 * Returns whether it started. Call before http and express are required.
 */
function start(serviceName) {
  const endpoint = String(process.env.OTEL_EXPORTER_OTLP_ENDPOINT || '').trim().replace(/\/+$/, '');
  if (provider || !endpoint || process.env.NODE_ENV === 'test') return false;

  api = require('@opentelemetry/api');
  const { AsyncLocalStorageContextManager } = require('@opentelemetry/context-async-hooks');
  const { W3CTraceContextPropagator } = require('@opentelemetry/core');
  const { resourceFromAttributes } = require('@opentelemetry/resources');
  const {
    BatchSpanProcessor, ParentBasedSampler, TraceIdRatioBasedSampler, TracerProvider,
  } = require('@opentelemetry/sdk-trace');
  const { OTLPTraceExporter } = require('@opentelemetry/exporter-trace-otlp-http');
  const { registerInstrumentations } = require('@opentelemetry/instrumentation');
  const { HttpInstrumentation } = require('@opentelemetry/instrumentation-http');
  const { ExpressInstrumentation, ExpressLayerType } = require('@opentelemetry/instrumentation-express');
  const { UndiciInstrumentation } = require('@opentelemetry/instrumentation-undici');
  const { metricsPort } = require('./metrics');

  const environment = process.env.APP_ENV || process.env.NODE_ENV || 'development';
  provider = new TracerProvider({
    resource: resourceFromAttributes({
      'service.name': serviceName,
      'service.namespace': 'pantopus',
      'service.instance.id': os.hostname(),
      'deployment.environment': environment,
      'deployment.environment.name': environment,
    }),
    sampler: new ParentBasedSampler({ root: new TraceIdRatioBasedSampler(sampleRatio()) }),
    spanLimits: { attributeValueLengthLimit: 512, eventCountLimit: 16, linkCountLimit: 4 },
    spanProcessors: [new BatchSpanProcessor({
      exporter: new SafeExporter(new OTLPTraceExporter({ url: `${endpoint}/v1/traces` })),
      maxQueueSize: 2048,
      scheduledDelayMillis: 5000,
    })],
  });

  // Reads an incoming traceparent; adds none to outgoing requests.
  class ExtractOnlyPropagator extends W3CTraceContextPropagator {
    inject() {}
  }
  api.context.setGlobalContextManager(new AsyncLocalStorageContextManager().enable());
  api.propagation.setGlobalPropagator(new ExtractOnlyPropagator());
  api.trace.setGlobalTracerProvider(provider);
  tracer = api.trace.getTracer('pantopus');

  const scrapePort = metricsPort();
  registerInstrumentations({
    tracerProvider: provider,
    instrumentations: [
      new HttpInstrumentation({
        ignoreIncomingRequestHook: (request) => request.socket?.localPort === scrapePort
          || UNTRACED_PATH.test(String(request.url || '').split('?')[0]),
        // Background work (polling, pushes) without a request or job span makes no trace of its own.
        requireParentforOutgoingSpans: true,
        applyCustomAttributesOnSpan: (span, request) => {
          // The route pattern middleware/apm.js uses; read when the response is done, after routing.
          if (request instanceof http.IncomingMessage) {
            span.setAttribute('pantopus.route', String(require('../middleware/apm').getRoutePattern(request)));
          }
        },
      }),
      new ExpressInstrumentation({ ignoreLayersType: [ExpressLayerType.MIDDLEWARE, ExpressLayerType.ROUTER] }),
      new UndiciInstrumentation({ requireParentforSpans: true }),
    ],
  });

  const stop = () => provider.shutdown().catch(() => {});
  process.once('beforeExit', stop);
  require('./logger').info('Tracing started', { service: serviceName, sample_ratio: sampleRatio() });
  return true;
}

/** Sends the spans still waiting, before the process exits. */
function flush() {
  return provider ? provider.forceFlush().catch(() => {}) : Promise.resolve();
}

/**
 * Runs `fn` in a new trace named `name` (a job run: "cron weather-alerts", "pgboss mail-interrupt-notification"), so
 * its database calls are grouped under it. Only names and attributes from code; an error records its type only.
 */
async function inRootSpan(name, attributes, fn) {
  if (!tracer) return fn();
  return tracer.startActiveSpan(name, { root: true, attributes }, async (span) => {
    try {
      return await fn();
    } catch (error) {
      span.setStatus({ code: api.SpanStatusCode.ERROR });
      span.setAttribute('error.type', String(error?.name || 'Error'));
      throw error;
    } finally {
      span.end();
    }
  });
}

/** A child span of the current one, or null when nothing is traced here. End it with endSpan. */
function startChildSpan(name, attributes) {
  if (!tracer || !api.trace.getActiveSpan()?.isRecording()) return null;
  return tracer.startSpan(name, { attributes });
}

function endSpan(span, failed) {
  if (!span) return;
  if (failed) span.setStatus({ code: api.SpanStatusCode.ERROR });
  span.end();
}

/** The current sampled trace's id, for log lines; null when nothing is traced. */
function currentTraceId() {
  if (!tracer) return null;
  const context = api.trace.getActiveSpan()?.spanContext();
  return context && context.traceFlags & api.TraceFlags.SAMPLED ? context.traceId : null;
}

module.exports = { start, flush, inRootSpan, startChildSpan, endSpan, currentTraceId, SafeExporter };
