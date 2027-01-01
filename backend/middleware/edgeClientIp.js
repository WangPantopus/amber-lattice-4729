const crypto = require('crypto');

/**
 * The visitor's address for requests the web forwards to this API.
 *
 * The web reaches the API through Vercel rewrites (`/api/*`, `/socket.io/*`): Vercel writes
 * the visitor's address into X-Forwarded-For and the server's own proxy appends Vercel's.
 * With only the server's proxies trusted (`trust proxy`), `req.ip` is therefore Vercel's
 * address, so every web visitor shares one rate-limit budget (sign-in, sign-up, anonymous
 * writes) and sessions record Vercel's address. The web's middleware adds the shared
 * EDGE_PROXY_SECRET to the requests it forwards; only then is the address one hop further
 * out trusted. Direct clients can't set it, so they can't choose their own address.
 *
 * A request that carried the secret is marked `req.viaWebEdge`, so routes can trust the
 * few headers only the web's servers may send (the share-card marker on /api/public/place;
 * the web's middleware strips it from visitors' requests).
 * One that also forwards no visitor's address is the web's own server reading for a page it
 * renders, marked `req.viaWebServer`.
 */
const HEADER = 'x-pantopus-edge';

function secretMatches(given, secret) {
  const a = Buffer.from(String(given));
  const b = Buffer.from(secret);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function edgeClientIp(req, _res, next) {
  const given = req.headers[HEADER];
  if (given === undefined) return next();
  delete req.headers[HEADER];
  const secret = process.env.EDGE_PROXY_SECRET || '';
  if (!secret || !secretMatches(given, secret)) return next();
  req.viaWebEdge = true;

  const hops = String(req.headers['x-forwarded-for'] || '')
    .split(',')
    .map((hop) => hop.trim())
    .filter(Boolean);
  const edge = hops.lastIndexOf(req.ip);
  // A read by the web's own server (a page it renders) forwards no visitor: the header is empty, or the web's own
  // address is its first hop (the one this server's proxy wrote). Routes may leave those out of a visitor's budget.
  req.viaWebServer = hops.length === 0 || edge === 0;
  if (edge > 0) {
    Object.defineProperty(req, 'ip', { value: hops[edge - 1], configurable: true, enumerable: true, writable: true });
  }
  return next();
}

module.exports = edgeClientIp;
