/**
 * The guarded fetch for pages a person points us at: link previews, a profile link's proof line, and a business's
 * own website when the owner claims it (services/businessEnrichment). Moved here from routes/linkPreview.js, with
 * its limits unchanged:
 *
 * - http(s) only, no user name or password, at most 2,048 characters;
 * - public addresses only. The check runs on the addresses DNS gives for the connection itself, and the socket is
 *   handed only those, so no second lookup can swap them. An address literal is checked before anything is sent.
 *   Loopback, private, link-local (cloud metadata), carrier-grade NAT, multicast and the IPv6 transition ranges are
 *   refused, and a name with any such address is refused whole;
 * - redirects are followed by the caller one hop at a time (at most 3), and every hop is checked from the start;
 * - at most 2 MB a page, counted on the bytes received and on the decoded body alike. Nothing is buffered: the body
 *   streams as text into the caller's reader, which keeps only what it needs. A caller that asks for `bytes` gets
 *   buffers instead, up to 10 MB;
 * - one deadline is the caller's AbortSignal (link previews use 5 seconds for the wait, DNS, redirects and body);
 * - fetch slots per API process, with a per-person share, so slow links can't hold the pool.
 *
 * Errors are SafeFetchError with a short `code`, an HTTP-ish `status` and a plain message. A timeout is the
 * request's own AbortError.
 */

const http = require('node:http');
const https = require('node:https');
const dns = require('node:dns');
const net = require('node:net');
const zlib = require('node:zlib');
const { StringDecoder } = require('node:string_decoder');
const ipaddr = require('ipaddr.js');

// Bytes read per page. Nothing is buffered, so this bounds work, not memory;
// YouTube's tags sit about 825 KB in.
const MAX_BODY_BYTES = 2 * 1024 * 1024;
// A file read as bytes (a menu's PDF, an item's photo, a shop's product feed) may be larger, when the caller says so.
const MAX_FILE_BYTES = 10 * 1024 * 1024;
const MAX_URL_LENGTH = 2048;
const FETCH_DEADLINE_MS = 5000;
const MAX_REDIRECTS = 3;
const USER_AGENT = 'PantopusBot/1.0 (+https://pantopus.com)';
const HTML_ACCEPT = 'text/html,application/xhtml+xml';
const HTML_TYPE = /^(text\/html|application\/xhtml\+xml)(?:\s*;|$)/i;
const REDIRECT_STATUSES = [301, 302, 303, 307, 308];

const BLOCKED_MESSAGE = 'Invalid or blocked URL';
const FAILED_MESSAGE = 'Failed to fetch URL';
const BUSY_MESSAGE = 'Fetch service is busy. Please try again shortly.';

class SafeFetchError extends Error {
  /**
   * @param {string} code    invalid_url | blocked_address | bad_status | not_html | bad_encoding | fetch_failed |
   *                         too_many_redirects | busy
   * @param {string} message A plain sentence a route can answer with.
   * @param {number} status  The HTTP status a route answers with.
   * @param {object} [extra] { httpStatus } for bad_status.
   */
  constructor(code, message, status = 502, extra = {}) {
    super(message);
    this.name = 'SafeFetchError';
    this.code = code;
    this.status = status;
    Object.assign(this, extra);
  }
}

// ── Fetch slots ──────────────────────────────────────────────

// Fetch slots per API process. A feed asks for several previews at once, so a
// request over a person's share waits for a slot within its deadline instead of
// failing (the web caches a failed preview for the page's life). The share
// still bounds how much of the pool one account can hold with slow links.
const MAX_ACTIVE_FETCHES = 16;
const MAX_USER_ACTIVE_FETCHES = 3;
const MAX_USER_PENDING = 12;
let activeFetches = 0;
const userActive = new Map();
const userPending = new Map();
const waiting = [];

function adjust(counts, key, delta) {
  const next = (counts.get(key) || 0) + delta;
  if (next > 0) counts.set(key, next); else counts.delete(key);
}

function canStart(userId) {
  return activeFetches < MAX_ACTIVE_FETCHES && (userActive.get(userId) || 0) < MAX_USER_ACTIVE_FETCHES;
}

/** Wait for a fetch slot. Rejects with `busy` (429) when the person has too many waiting, (503) when `signal` ends. */
function acquireSlot(userId, signal) {
  if ((userPending.get(userId) || 0) >= MAX_USER_PENDING) {
    return Promise.reject(new SafeFetchError('busy', BUSY_MESSAGE, 429));
  }
  if (signal.aborted) return Promise.reject(new SafeFetchError('busy', BUSY_MESSAGE, 503));
  adjust(userPending, userId, 1);
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      const index = waiting.indexOf(waiter);
      if (index >= 0) waiting.splice(index, 1);
      adjust(userPending, userId, -1);
      reject(new SafeFetchError('busy', BUSY_MESSAGE, 503));
    };
    const waiter = {
      userId,
      start() {
        signal.removeEventListener('abort', onAbort);
        activeFetches += 1;
        adjust(userActive, userId, 1);
        resolve();
      },
    };
    if (canStart(userId)) return waiter.start();
    signal.addEventListener('abort', onAbort, { once: true });
    waiting.push(waiter);
  });
}

/** Give back a slot acquireSlot gave. */
function releaseSlot(userId) {
  activeFetches -= 1;
  adjust(userActive, userId, -1);
  adjust(userPending, userId, -1);
  for (let i = 0; i < waiting.length && activeFetches < MAX_ACTIVE_FETCHES;) {
    if (canStart(waiting[i].userId)) waiting.splice(i, 1)[0].start();
    else i += 1;
  }
}

// ── Addresses ────────────────────────────────────────────────

/** True only for global unicast: never loopback, private, link-local/metadata, CGNAT, multicast or transition ranges. */
function publicAddress(address) {
  try {
    // process also normalizes IPv4-mapped IPv6. Only global unicast is allowed:
    // no loopback, link-local/metadata, private, multicast or transition ranges.
    const parsed = ipaddr.process(address);
    // ipaddr.js calls the deprecated IPv4-compatible block (::/96, e.g.
    // ::7f00:1 for 127.0.0.1) unicast; no public host answers from it.
    if (parsed.kind() === 'ipv6' && parsed.parts.slice(0, 6).every(part => part === 0)) return false;
    return parsed.range() === 'unicast';
  } catch { return false; }
}

/** The address as a URL this fetcher will request. Throws SafeFetchError (400) when it isn't one. */
function parsePublicUrl(value) {
  let url;
  try { url = new URL(value); } catch { throw new SafeFetchError('invalid_url', BLOCKED_MESSAGE, 400); }
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (value.length > MAX_URL_LENGTH || !['http:', 'https:'].includes(url.protocol)
      || url.username || url.password) {
    throw new SafeFetchError('invalid_url', BLOCKED_MESSAGE, 400);
  }
  if (net.isIP(host) && !publicAddress(host)) throw new SafeFetchError('blocked_address', BLOCKED_MESSAGE, 400);
  return url;
}

// Validate DNS at the actual connection's lookup, and return only those checked
// addresses to the socket. There is no second lookup between checking and using
// them. New connections and redirects repeat the check; TLS still verifies the
// original hostname. Mixed public/private answers are refused in their entirety.
function publicLookup(hostname, options, callback) {
  dns.lookup(hostname, { all: true, verbatim: true }, (error, addresses) => {
    if (error) return callback(error);
    if (!addresses.length || addresses.some(({ address }) => !publicAddress(address))) {
      return callback(new SafeFetchError('blocked_address', BLOCKED_MESSAGE, 400));
    }
    if (options.all) return callback(null, addresses);
    return callback(null, addresses[0].address, addresses[0].family);
  });
}

// ── One request ──────────────────────────────────────────────

const DECODERS = {
  gzip: () => zlib.createGunzip(),
  'x-gzip': () => zlib.createGunzip(),
  deflate: () => zlib.createInflate(),
  br: () => zlib.createBrotliDecompress(),
};

/**
 * One GET through the guard, no redirect followed. The decoded body streams as text into `reader.write` until
 * `reader.done()` says it has what it needs, or the byte ceiling, whichever comes first; the rest is cancelled.
 *
 * @param {URL} url                     From parsePublicUrl.
 * @param {object} p
 * @param {AbortSignal} p.signal        The deadline.
 * @param {{ write(text: string|Buffer): void, done(): boolean }} p.reader
 * @param {string} [p.accept]           Accept header (HTML by default).
 * @param {RegExp|null} [p.contentType] The Content-Type the body must have; null accepts any (HTML by default).
 * @param {object} [p.headers]          Extra request headers.
 * @param {number} [p.maxBytes]         Byte ceiling (2 MB by default, never more; with `bytes`, up to 10 MB).
 * @param {boolean} [p.bytes]           Hand the reader the decoded body as Buffers, not text (a photo, a PDF).
 * @returns {Promise<{ location: string|undefined } | { status: number, contentType: string, bytes: number,
 *   complete: boolean, lastModified: string|null, etag: string|null }>} `location` for a redirect; otherwise the page
 *   was read into the reader. `complete` is false when reading stopped at the ceiling or when the reader said done.
 */
function fetchOnce(url, { signal, reader, accept = HTML_ACCEPT, contentType = HTML_TYPE, headers = {}, maxBytes = MAX_BODY_BYTES, bytes = false }) {
  const ceiling = Math.min(maxBytes, bytes ? MAX_FILE_BYTES : MAX_BODY_BYTES);
  return new Promise((resolve, reject) => {
    let decoder = null;
    const fail = error => { decoder?.destroy(); reject(error); };
    const request = (url.protocol === 'https:' ? https : http).get(url, {
      agent: false, lookup: publicLookup, signal, maxHeaderSize: 16 * 1024,
      headers: { 'User-Agent': USER_AGENT, Accept: accept, 'Accept-Encoding': 'gzip, deflate, br', ...headers },
    }, response => {
      const stop = error => { response.destroy(); fail(error); };
      response.on('error', fail);
      if (REDIRECT_STATUSES.includes(response.statusCode)) {
        const location = response.headers.location;
        response.destroy();
        return resolve({ location });
      }
      if (response.statusCode < 200 || response.statusCode >= 300) {
        return stop(new SafeFetchError('bad_status', FAILED_MESSAGE, 502, { httpStatus: response.statusCode }));
      }
      const type = String(response.headers['content-type'] || '');
      if (contentType && !contentType.test(type)) {
        return stop(new SafeFetchError('not_html', 'URL does not return HTML', 422));
      }
      const encoding = String(response.headers['content-encoding'] || 'identity').trim().toLowerCase();
      if (encoding !== 'identity' && !DECODERS[encoding]) {
        return stop(new SafeFetchError('bad_encoding', 'Unsupported encoding', 422));
      }
      // Read until the reader has what it needs or the byte ceiling, whichever
      // comes first, and cancel the rest. Big pages (video, news, code hosts)
      // still read; the page itself is never buffered.
      const text = new StringDecoder('utf8');
      let size = 0;
      let done = false;
      let ended = false;
      const finish = () => {
        if (done) return;
        done = true;
        response.destroy();
        decoder?.destroy();
        resolve({
          status: response.statusCode, contentType: type, bytes: size, complete: ended,
          lastModified: response.headers['last-modified'] || null, etag: response.headers.etag || null,
        });
      };
      let body = response;
      if (encoding !== 'identity') {
        // The ceiling covers the bytes received and the decoded HTML alike.
        let received = 0;
        response.on('data', chunk => {
          received += chunk.length;
          if (received >= ceiling) finish();
        });
        decoder = DECODERS[encoding]();
        decoder.on('error', () => stop(new SafeFetchError('fetch_failed', FAILED_MESSAGE)));
        body = response.pipe(decoder);
      }
      body.on('data', chunk => {
        if (done) return;
        const kept = chunk.subarray(0, ceiling - size);
        size += kept.length;
        reader.write(bytes ? kept : text.write(kept));
        if (size >= ceiling || reader.done()) finish();
      });
      body.on('end', () => {
        if (!done) {
          ended = true;
          if (!bytes) reader.write(text.end());
        }
        finish();
      });
    });
    request.on('error', fail);
    request.on('upgrade', (_response, socket) => {
      socket.destroy();
      fail(new SafeFetchError('fetch_failed', FAILED_MESSAGE));
    });
  });
}

/**
 * fetchOnce, following up to 3 redirects. Every hop is parsed and checked again from the start, and `beforeHop`
 * (optional) may refuse one by throwing (robots.txt, same-site rules). A fresh reader is made for each hop.
 *
 * @param {URL} url                          From parsePublicUrl.
 * @param {object} p                         fetchOnce's options, with `makeReader` in place of `reader`.
 * @param {() => object} p.makeReader
 * @param {(url: URL, hop: number) => Promise<void>|void} [p.beforeHop]
 * @returns {Promise<{ url: URL, reader: object, status: number, contentType: string, bytes: number,
 *   complete: boolean, redirects: number }>}
 */
async function fetchFollowing(url, { makeReader, beforeHop, ...options }) {
  let target = url;
  for (let redirects = 0; redirects <= MAX_REDIRECTS; redirects += 1) {
    if (beforeHop) await beforeHop(target, redirects);
    const reader = makeReader();
    const result = await fetchOnce(target, { ...options, reader });
    if (!('location' in result)) return { ...result, url: target, reader, redirects };
    if (!result.location || redirects === MAX_REDIRECTS) {
      throw new SafeFetchError('too_many_redirects', 'Too many or invalid redirects');
    }
    target = parsePublicUrl(new URL(result.location, target).href);
  }
  /* istanbul ignore next: the loop always returns or throws */
  throw new SafeFetchError('too_many_redirects', 'Too many or invalid redirects');
}

module.exports = {
  SafeFetchError,
  MAX_BODY_BYTES,
  MAX_FILE_BYTES,
  MAX_URL_LENGTH,
  FETCH_DEADLINE_MS,
  MAX_REDIRECTS,
  USER_AGENT,
  HTML_TYPE,
  publicAddress,
  parsePublicUrl,
  publicLookup,
  acquireSlot,
  releaseSlot,
  fetchOnce,
  fetchFollowing,
};
