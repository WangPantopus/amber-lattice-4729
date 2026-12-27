'use strict';

/**
 * The public Pantopus MCP server (Track C): `POST /mcp` and `GET /.well-known/mcp.json`.
 *
 * Anyone's assistant may call it without signing in, so it is built to give away only what a signed-out visitor to
 * pantopus.com can already see, and less: published businesses and their active items, never a private address, a
 * stock count, a phone, an email or anything about a customer (invariants M-INV-1 to M-INV-8, each enforced in the
 * tools and checked once more before a result leaves, ./sanitize.js assertPublic).
 *
 * Transport: stateless Streamable HTTP. Every POST is answered whole, as JSON; there is no session, no event stream to
 * hold open and no GET. Order of the guards: the kill switch, the caller's limit, then the body (16 KB at most), then
 * the batch cap and the ceiling on tool calls at work. Mounted in app.js before the app's CORS check, because this
 * endpoint is for any origin; that is also before the app's security headers, so the ones that matter are set here.
 */

const express = require('express');
const { StreamableHTTPServerTransport } = require('@modelcontextprotocol/sdk/server/streamableHttp.js');
const logger = require('../utils/logger');
const requestId = require('../middleware/requestId');
const { apmMiddleware } = require('../middleware/apm');
const config = require('./config');
const limits = require('./limits');
const { buildServer } = require('./server');

const MAX_BODY = '16kb';
const MAX_BATCH = 5;
const CACHE_PUBLIC = 'public, max-age=30';

/** A JSON-RPC error with no request to answer (the request never got as far as having an id). */
const rpcError = (code, message) => ({ jsonrpc: '2.0', error: { code, message }, id: null });

// What the app's own security headers (helmet, in app.js) would have said, had these addresses been mounted after it.
const SECURITY_HEADERS = Object.freeze({
  'X-Robots-Tag': 'noindex, nofollow',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'SAMEORIGIN',
  'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
});

/** The headers every answer carries (spec §4.1), and the ones that let a page on any origin call this. */
function commonHeaders(req, res, next) {
  res.removeHeader('X-Powered-By');
  res.set({
    'Content-Type': 'application/json',
    ...SECURITY_HEADERS,
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Expose-Headers': 'Mcp-Session-Id, Mcp-Protocol-Version, Retry-After, X-Request-Id',
  });
  next();
}

function preflight(methods) {
  return (req, res) => {
    res.set({
      'Access-Control-Allow-Methods': methods,
      'Access-Control-Allow-Headers': 'Content-Type, Accept, Mcp-Session-Id, Mcp-Protocol-Version, Last-Event-ID, X-Pantopus-Agent-Key, X-Pantopus-Agent-Client',
      'Access-Control-Max-Age': '86400',
    });
    res.removeHeader('Content-Type');
    res.status(204).end();
  };
}

function logLine(req, _res, next) {
  logger.info(`${req.method} ${req.baseUrl || ''}${req.route?.path || req.path}`, {
    requestId: req.requestId, ip: req.ip, userAgent: req.get('user-agent'), client: config.clientLabel(req),
  });
  next();
}

/** M-INV-8: off answers 503 at once, before anything is read or counted. */
function killSwitch(req, res, next) {
  if (config.publicEnabled()) return next();
  res.set('Retry-After', '300');
  return res.status(503).json(rpcError(-32000, 'The Pantopus MCP server is switched off for now. Please try again later.'));
}

function tooMany(res, refused) {
  res.set('Retry-After', String(refused.retryAfter));
  // The whole server is at its ceiling: 503, like the stop switch, so a client backs off rather than blaming itself.
  if (refused.scope === 'server') return res.status(503).json(rpcError(-32000, 'The Pantopus MCP server is busy. Please try again shortly.'));
  return res.status(429).json(rpcError(-32000, refused.scope === 'day'
    ? 'Daily request limit reached. Please try again tomorrow.'
    : 'Too many requests. Please slow down and try again shortly.'));
}

/** M-INV-6: one request spent before the body is read (the ceiling for everyone together is checked first, and answers 503). */
function rateLimit(req, res, next) {
  req.mcpCaller = limits.callerOf(req);
  const spent = limits.spend(req.mcpCaller, 1);
  return spent.ok ? next() : tooMany(res, spent);
}

/**
 * At most five messages in a batch; each one after the first is a request of its own against the limit. Then the
 * ceiling on tool calls at work: a request that would start one while every place is taken is answered 503, and
 * `initialize`, `tools/list` and `ping`, which read nothing, are let through. A request the limits refuse here gets
 * back what it had spent; one that is malformed does not.
 */
function batchCap(req, res, next) {
  const body = req.body;
  if (Array.isArray(body)) {
    if (body.length === 0 || body.length > MAX_BATCH) {
      return res.status(400).json(rpcError(-32600, `Invalid Request: a batch holds 1 to ${MAX_BATCH} messages.`));
    }
    if (body.length > 1) {
      const spent = limits.spend(req.mcpCaller, body.length - 1);
      if (!spent.ok) {
        limits.refund(req.mcpCaller, 1);
        return tooMany(res, spent);
      }
    }
  } else if (!body || typeof body !== 'object') {
    return res.status(400).json(rpcError(-32700, 'Parse error: the body must be a JSON-RPC message.'));
  }
  const messages = Array.isArray(body) ? body : [body];
  if (limits.busy() && messages.some((message) => message && message.method === 'tools/call')) {
    limits.refund(req.mcpCaller, messages.length);
    return tooMany(res, { retryAfter: 2, scope: 'server' });
  }
  return next();
}

async function handlePost(req, res) {
  const calls = [];
  // A batch is never kept by a cache: one of its messages may have been refused before it reached a tool (an unknown
  // tool, a malformed message), and that answer is in the same body without ever being counted in `calls`.
  const single = !Array.isArray(req.body);
  const server = buildServer({
    onCall(call) {
      calls.push(call);
      logger.info('mcp.tool', {
        requestId: req.requestId, tool: call.tool, outcome: call.outcome, ms: call.ms,
        partner: req.mcpCaller?.partner || undefined, client: config.clientLabel(req),
      });
      // Only searches and storefront reads that answered may be kept a moment by a cache; slots, handoffs and every
      // refusal never are. Set here, before the answer's headers are written.
      if (!res.headersSent) res.set('Cache-Control', single && call.cache === 'public' ? CACHE_PUBLIC : 'no-store');
    },
  });
  // Stateless: no session id is made or expected, and the answer is plain JSON, never an open stream.
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  res.on('close', () => {
    transport.close().catch(() => {});
    server.close().catch(() => {});
  });
  try {
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  } catch (err) {
    logger.error('mcp.request_failed', { requestId: req.requestId, error: err?.message });
    if (!res.headersSent) res.status(500).json(rpcError(-32603, 'Internal error.'));
  }
}

/** What a body that could not be read answers: too large, or not JSON. */
function bodyErrors(err, req, res, next) {
  if (res.headersSent) return next(err);
  if (err?.type === 'entity.too.large' || err?.status === 413) {
    return res.status(413).json(rpcError(-32600, 'Invalid Request: the body is larger than 16 KB.'));
  }
  if (err?.type === 'entity.parse.failed' || err instanceof SyntaxError || err?.status === 400) {
    return res.status(400).json(rpcError(-32700, 'Parse error: the body is not valid JSON.'));
  }
  logger.error('mcp.request_failed', { requestId: req.requestId, error: err?.message });
  return res.status(500).json(rpcError(-32603, 'Internal error.'));
}

function methodNotAllowed(req, res) {
  res.set('Allow', 'POST');
  res.status(405).json(rpcError(-32000, 'Method not allowed. This server answers POST only.'));
}

/**
 * GET /.well-known/mcp.json: where the server is and what it offers. The address is the API's own configured one
 * (PUBLIC_API_BASE_URL, as sign-in uses), never what a caller sent. Only where none is configured (a local run) is it
 * read from the request, and that answer is never kept by a cache. Counted against the caller's limit like a POST.
 */
function discovery(req, res) {
  const configured = config.publicEndpoint();
  const host = req.get('host');
  res.removeHeader('X-Powered-By');
  res.set({ ...SECURITY_HEADERS, 'Cache-Control': configured ? 'public, max-age=3600' : 'no-store', 'Access-Control-Allow-Origin': '*' });
  res.json({
    name: config.SERVER_NAME,
    title: config.SERVER_TITLE,
    description: config.SERVER_DESCRIPTION,
    version: config.SERVER_VERSION,
    protocol_version: config.PROTOCOL_VERSION,
    endpoint: configured || (host && /^[a-z0-9.-]+(:\d{1,5})?$/i.test(host) ? `${req.protocol}://${host}/mcp` : 'https://api.pantopus.com/mcp'),
    transport: 'streamable-http',
    authentication: { type: 'none', optional_partner_header: 'X-Pantopus-Agent-Key' },
    terms_url: config.webUrl('/terms'),
    privacy_url: config.webUrl('/privacy'),
    capabilities: { tools: true, resources: false, prompts: false },
  });
}

/** The discovery address spends one request of its caller's limit; over it, the answer is the limit's own. */
function discoveryLimit(req, res, next) {
  res.set({ ...SECURITY_HEADERS, 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*', 'Access-Control-Expose-Headers': 'Retry-After, X-Request-Id' });
  return rateLimit(req, res, next);
}

/** Adds the two public addresses to the app. Call before the app's own CORS middleware. */
function mount(app) {
  const router = express.Router();
  router.use(requestId, apmMiddleware, commonHeaders);
  router.options('/', preflight('POST, OPTIONS'));
  router.post('/', logLine, killSwitch, rateLimit, express.json({ limit: MAX_BODY, type: () => true }), batchCap, handlePost);
  router.all('/', logLine, methodNotAllowed);
  router.use(bodyErrors);
  app.use('/mcp', router);

  app.options('/.well-known/mcp.json', (req, res, next) => { res.set('Access-Control-Allow-Origin', '*'); next(); }, preflight('GET, OPTIONS'));
  app.get('/.well-known/mcp.json', requestId, apmMiddleware, discoveryLimit, discovery);
}

module.exports = { mount, MAX_BATCH, _handlers: { killSwitch, rateLimit, batchCap, bodyErrors } };
