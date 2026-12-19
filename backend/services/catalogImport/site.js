'use strict';

/**
 * Reading a business's own website for the importer, under the same guards as the website reader
 * (services/businessEnrichment): public addresses only and every redirect checked again (utils/safeFetch.js), and
 * robots.txt asked for each address before it is read. One import holds one of the person's fetch slots for all of it.
 */

const { Parser } = require('htmlparser2');
const {
  parsePublicUrl, fetchFollowing, acquireSlot, releaseSlot, SafeFetchError, MAX_FILE_BYTES,
} = require('../../utils/safeFetch');
const { mayRead } = require('../businessEnrichment/robots');
const { pageReader } = require('../businessEnrichment/pageReader');
const { siteOf } = require('../businessEnrichment/links');

const REQUEST_DEADLINE_MS = 8000;
const MAX_JSON_BYTES = 8 * 1024 * 1024;
const MAX_IMAGES = 150;
const MAX_CONTENT_CHARS = 60 * 1024;

/** robots.txt doesn't let PantopusBot read this address (or couldn't be read, which counts as no). */
class RobotsRefusal extends Error {
  constructor(unreachable) {
    super(unreachable ? 'robots.txt could not be read' : 'robots.txt disallows this page');
    this.name = 'RobotsRefusal';
    this.unreachable = unreachable;
  }
}

/** The address a person typed ("joescafe.com", "https://joescafe.com/menu#top") as a URL, or null. */
function websiteUrl(value) {
  let text = typeof value === 'string' ? value.trim() : '';
  if (!text || /\s/.test(text)) return null;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) text = `https://${text.replace(/^\/+/, '')}`;
  try {
    const url = parsePublicUrl(text);
    url.hash = '';
    return url.hostname.includes('.') ? url : null;
  } catch { return null; }
}

const bytesReader = (limit) => {
  const chunks = [];
  let size = 0;
  return {
    write(chunk) { chunks.push(chunk); size += chunk.length; },
    done: () => size >= limit,
    result: () => Buffer.concat(chunks),
  };
};

const SKIP = new Set(['script', 'style', 'noscript', 'template', 'svg', 'iframe', 'object', 'select']);
const BLOCKS = new Set(['p', 'div', 'li', 'ul', 'ol', 'br', 'tr', 'table', 'section', 'article', 'main', 'dt', 'dd', 'dl', 'h1', 'h2',
  'h3', 'h4', 'h5', 'h6', 'figcaption', 'figure', 'hr', 'header', 'footer', 'nav', 'aside', 'button', 'label']);
const CELLS = new Set(['td', 'th', 'span']);
const HEADINGS = new Set(['h1', 'h2', 'h3', 'h4', 'h5', 'h6']);
const CHROME = new Set(['nav', 'footer']);

/** The largest picture an <img> offers: its widest srcset entry, else the address a lazy loader keeps, else src. */
function imageOf(attrs, base) {
  const srcset = String(attrs.srcset || attrs['data-srcset'] || '').split(/,\s+/)
    .map((part) => { const [url, width] = part.trim().split(/\s+/); return { url, width: parseInt(width, 10) || 0 }; })
    .filter((part) => part.url).sort((a, b) => b.width - a.width);
  for (const href of [attrs['data-src'], attrs['data-image'], srcset[0]?.url, attrs.src]) {
    if (!href || /^data:/i.test(href)) continue;
    try {
      const url = new URL(href.replace('{width}', '800'), base);
      if (/^https?:$/.test(url.protocol) && !/\.(svg|gif|ico)(\?|$)/i.test(url.pathname)) return url.href;
    } catch { /* not an address */ }
  }
  return null;
}

/**
 * The page as a person reads it, for the Claude reading: text in lines, headings marked "## ", pictures marked
 * "[image 3]" where they stand. The site's menus and footer are left out. `sniff` says which shop software made it.
 */
function contentReader(baseUrl) {
  let text = '';
  const images = [];
  const skip = [];
  let heading = false;
  let sniffed = '';
  const signs = { shopify: false, woocommerce: false, currency: null };
  const add = (value) => { if (text.length < MAX_CONTENT_CHARS) text += value; };
  const parser = new Parser({
    onopentag(name, attrs) {
      if (SKIP.has(name) || CHROME.has(name)) { skip.push(name); return; }
      if (skip.length) return;
      if (HEADINGS.has(name)) { heading = true; add('\n## '); } else if (BLOCKS.has(name)) add('\n');
      else if (CELLS.has(name)) add(' ');
      if (name === 'img' && images.length < MAX_IMAGES) {
        const url = imageOf(attrs, baseUrl);
        const small = [attrs.width, attrs.height].some((v) => /^\d+$/.test(v || '') && Number(v) < 80);
        if (url && !small) {
          let n = images.findIndex((image) => image.url === url) + 1;
          if (!n) { images.push({ url, alt: String(attrs.alt || '').slice(0, 120) }); n = images.length; }
          add(` [image ${n}${attrs.alt ? `: ${String(attrs.alt).slice(0, 80)}` : ''}] `);
        }
      }
    },
    ontext(value) { if (!skip.length) add(heading ? value.replace(/\s+/g, ' ') : value); },
    onclosetag(name) {
      if (skip.length) { if (skip[skip.length - 1] === name) skip.pop(); return; }
      if (HEADINGS.has(name)) { heading = false; add('\n'); } else if (BLOCKS.has(name)) add('\n');
      else if (CELLS.has(name)) add(' ');
    },
  }, { decodeEntities: true, lowerCaseTags: true, lowerCaseAttributeNames: true });
  return {
    write(chunk) {
      // The end of the chunk before, so a word split across two is still found.
      const window = sniffed + chunk;
      if (!signs.shopify && /cdn\.shopify\.com|\/cdn\/shop\/|Shopify\.(?:theme|shop|routes)|myshopify\.com/.test(window)) signs.shopify = true;
      if (!signs.woocommerce && /woocommerce|wp-json\/wc\b/i.test(window)) signs.woocommerce = true;
      if (!signs.currency) signs.currency = /Shopify\.currency\s*=\s*\{"active":"([A-Z]{3})"/.exec(window)?.[1] || null;
      sniffed = window.slice(-120);
      parser.write(chunk);
    },
    result() {
      parser.end();
      // A price drawn in pieces ("$ 9 .50") reads as one.
      const lines = text.split('\n').map((line) => line.replace(/\s+/g, ' ').replace(/\$ (?=\d)/g, '$').replace(/(\d) \.(\d{2})\b/g, '$1.$2').trim()).filter((line) => line && line !== '##');
      return { text: lines.join('\n'), images, signs };
    },
  };
}

/** Both readers on one stream: what the website reader keeps (links, JSON-LD) and the page's own content. */
function bothReaders(url) {
  const page = pageReader(url);
  const content = contentReader(url);
  return {
    write(chunk) { page.write(chunk); content.write(chunk); },
    done: () => false,
    result: () => ({ ...page.result(), content: content.result() }),
  };
}

/** One import's reads of one site. `signal` is its deadline. */
class SiteReader {
  constructor({ userId, signal }) {
    this.userId = String(userId || 'anonymous');
    this.signal = signal;
    this.holding = false;
  }

  async open() {
    await acquireSlot(this.userId, this.signal);
    this.holding = true;
  }

  close() {
    if (this.holding) releaseSlot(this.userId);
    this.holding = false;
  }

  /** One address read through both guards; throws RobotsRefusal, SafeFetchError or an abort. */
  async read(url, { makeReader, accept, contentType, bytes = false, maxBytes, sameSite = null }) {
    let hopUrl = url;
    // For the address and its robots.txt alike: a site that takes a connection and never answers is given up on.
    const limit = AbortSignal.any([this.signal, AbortSignal.timeout(REQUEST_DEADLINE_MS)]);
    const result = await fetchFollowing(url, {
      signal: limit,
      makeReader: () => makeReader(hopUrl),
      beforeHop: async (target) => {
        hopUrl = target;
        if (sameSite && siteOf(target.hostname) !== siteOf(sameSite.hostname)) throw new SafeFetchError('invalid_url', 'Another site');
        const verdict = await mayRead(target, { signal: limit });
        if (!verdict.allowed) throw new RobotsRefusal(Boolean(verdict.unreachable));
      },
      accept, contentType, bytes, ...(maxBytes ? { maxBytes } : {}),
      headers: { 'Accept-Language': 'en-US,en;q=0.8' },
    });
    return { ...result, body: result.reader.result() };
  }

  /**
   * The address a person gave: a web page, or a PDF menu they linked to directly.
   * @returns {Promise<{ url: URL, page?: object, pdf?: Buffer }>}
   */
  async start(url) {
    if (/\.pdf$/i.test(url.pathname)) return this.pdf(url).then((pdf) => ({ url, pdf }));
    try {
      const { url: finalUrl, body } = await this.read(url, { makeReader: bothReaders });
      return { url: finalUrl, page: { ...body, url: finalUrl.href } };
    } catch (err) {
      // A menu's address can be a PDF without saying so.
      if (err.code !== 'not_html') throw err;
      return { url, pdf: await this.pdf(url) };
    }
  }

  async page(url, home) {
    const { url: finalUrl, body } = await this.read(url, { makeReader: bothReaders, sameSite: home });
    return { ...body, url: finalUrl.href };
  }

  /** A JSON feed of the site, or null when the address isn't one (404, a web page, cut short). */
  async json(url, home) {
    const { body, complete } = await this.read(url, {
      makeReader: () => bytesReader(MAX_JSON_BYTES), accept: 'application/json', contentType: /json/i, bytes: true,
      maxBytes: MAX_JSON_BYTES, sameSite: home,
    });
    if (!complete) return null;
    try { return JSON.parse(body.toString('utf8')); } catch { return null; }
  }

  async text(url, home) {
    const { body } = await this.read(url, {
      makeReader: () => bytesReader(1024 * 1024), accept: 'application/xml,text/xml,text/plain;q=0.8', contentType: /xml|text\/plain/i, bytes: true,
      maxBytes: 1024 * 1024, sameSite: home,
    });
    return body.toString('utf8');
  }

  /** A PDF the site links to (its own address or the file host its builder uses). */
  async pdf(url) {
    const { body, complete } = await this.read(url, {
      makeReader: () => bytesReader(MAX_FILE_BYTES), accept: 'application/pdf', contentType: /pdf|octet-stream/i, bytes: true,
      maxBytes: MAX_FILE_BYTES,
    });
    if (!complete) throw new SafeFetchError('too_large', 'That file is over 10 MB', 422);
    return body;
  }
}

/** A read that only might be there: its answer, or null when the site doesn't have it or robots.txt says no. */
async function orNull(promise, signal) {
  try { return await promise; } catch (err) {
    if (signal.aborted) throw err;
    return null;
  }
}

module.exports = { SiteReader, RobotsRefusal, websiteUrl, orNull };
