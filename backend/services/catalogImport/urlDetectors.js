'use strict';

/**
 * Lane 1, the business's website, read without AI first: a Shopify or WooCommerce product feed, then what the pages'
 * JSON-LD sells, then a plain PDF menu the site links to. Every read is same-site (a PDF may sit on the site builder's
 * file host), under the guards in site.js. Three items or more is a catalog; fewer, and the pages read here go on to
 * the AI reading (websiteAiExtractor.js).
 */

const logger = require('../../utils/logger');
const { siteOf } = require('../businessEnrichment/links');
const { RobotsRefusal, orNull } = require('./site');
const { readShopify, readWooCommerce } = require('./shopFeeds');
const { readCatalog } = require('./jsonLdCatalog');
const { readPdf, menuLines } = require('./pdfText');
const { nameKey, mergeLines } = require('./normalize');

const ENOUGH = 3;
const MAX_PAGES = 12;
const MAX_PDFS = 2;
const CRAWL_BUDGET_MS = 15_000;
// All of the site's reading: what is left of the minute belongs to the AI reading.
const SITE_BUDGET_MS = 22_000;
const AT_ONCE = 3;
// Another spelling of an address (www, http) is tried only while the ones before it failed quickly.
const OPEN_BUDGET_MS = 10_000;

const GOOD = 'menus?|food|drinks?|dinner|lunch|breakfast|brunch|desserts?|baker(?:y|ies)|bakes|breads?|pastr(?:y|ies)|coffee|cakes?|catering|services?|treatments?|pric(?:es|ing)|price-?list|rates?|fees|packages?|classes|workshops?|lessons|courses|memberships?|rentals?|shop|store|products?|collections?|flowers|arrangements|bouquets|haircuts?|colou?r|nails?|massages?|facials?|waxing|grooming|detailing|repairs?|cleaning|offerings?|what-we-(?:do|offer|bake)';
const GOOD_WORD = new RegExp(`(?:^|[-_ /&])(?:our-|the-|full-|view-|see-)?(?:${GOOD})(?=$|[-_ /&.])`, 'i');
const BEST_WORD = /(?:^|[-_ /])(?:menus?|pric(?:es|ing)|price-?list|rates?|service-menu|services|shop|products|classes)(?=$|[-_ /.])/i;
const NOT_FOR_SALE = /(?:^|[-_ /])(?:cart|checkout|account|login|signin|register|blogs?|news|privacy|terms|polic(?:y|ies)|careers?|jobs|contact|gallery|reviews?|testimonials|faqs?|about|team|staff|press|gift-?cards?|search|tag|author|wp-admin|wp-content|feed|returns?|shipping|locations?|directions|events-calendar|covid.*)(?=$|[-_ /.])/i;
const FILE = /\.(?:pdf|jpe?g|png|gif|webp|svg|zip|docx?|xlsx?|mp4|mov|xml|json|css|js|ics)$/i;
// An article's address says what it is about ("popular-nail-care-products-for-women"), a page's what it is ("nail-care").
const MAX_PAGE_WORDS = 5;
const SURE_WORD = /menu|price|pricing|rates/i;
const ARTICLE = /\/(?:19|20)\d\d\/\d{1,2}(?:\/|$)|^\/category\/|\/(?:what-(?:is|are)|how-(?:to|do|much)|why|when-to|tips|top-\d+|best)-[^/]+\/?$/i;
const PDF_WORD = /menu|price|pricing|service|rate|catalog|cater|brochure|offering/i;

/** How likely a same-site address lists what is sold: 0 not at all. */
function pageScore(url, words, home) {
  if (!/^https?:$/.test(url.protocol) || siteOf(url.hostname) !== siteOf(home.hostname) || FILE.test(url.pathname)) return 0;
  if (url.pathname === home.pathname) return 0;
  const path = decodeURIComponentSafe(url.pathname);
  const segments = path.split('/').filter(Boolean);
  const name = segments[segments.length - 1] || '';
  const article = ARTICLE.test(path) || (name.split(/[-_ ]+/).length > MAX_PAGE_WORDS && !SURE_WORD.test(name));
  if (article || NOT_FOR_SALE.test(path)) return 0;
  const depth = segments.length;
  let score = 0;
  if (BEST_WORD.test(path)) score += 5; else if (GOOD_WORD.test(path)) score += 3;
  if (words && words.length <= 40) { if (BEST_WORD.test(words)) score += 4; else if (GOOD_WORD.test(words)) score += 2; }
  return score > 0 ? Math.max(score - Math.max(0, depth - 1) - (url.search ? 1 : 0), 1) : 0;
}
function decodeURIComponentSafe(text) { try { return decodeURIComponent(text); } catch { return text; } }

/** Same-site pages worth reading, best first, from a page's links. */
function candidates(links, home, into = new Map()) {
  for (const link of links) {
    let url;
    try { url = new URL(link.url || link.href); } catch { continue; }
    url.hash = '';
    const score = pageScore(url, link.text || '', home);
    if (!score) continue;
    const key = `${url.pathname.replace(/\/$/, '')}${url.search}`;
    if (!into.has(key) || into.get(key).score < score) into.set(key, { url, score });
  }
  return into;
}

/** Addresses from the site's map, for a site whose menu isn't linked where we can see it. */
async function sitemapLinks(site, home, signal) {
  const locations = (xml) => [...String(xml || '').matchAll(/<loc>\s*(?:<!\[CDATA\[)?\s*([^<\]\s]+)/gi)].map((m) => m[1].replace(/&amp;/g, '&'));
  const first = locations(await orNull(site.text(new URL('/sitemap.xml', home.origin), home), signal)).slice(0, 2000);
  const maps = first.filter((href) => /\.xml(\?|$)/i.test(href));
  const pages = first.filter((href) => !/\.xml(\?|$)/i.test(href));
  for (const href of maps.filter((m) => /page|product|menu|service|site/i.test(m)).slice(0, 2)) {
    let url;
    try { url = new URL(href); } catch { continue; }
    pages.push(...locations(await orNull(site.text(url, home), signal)).slice(0, 2000));
  }
  return pages.map((href) => ({ url: href, text: '' }));
}

/** The pages that list what is sold, up to twelve, within the crawl's time. */
async function crawl({ site, home, page, signal, progress, siteEnds }) {
  const ends = Math.min(Date.now() + CRAWL_BUDGET_MS, siteEnds);
  const found = candidates(page?.links || [], home);
  if (found.size < 2) candidates(await sitemapLinks(site, home, signal), home, found);
  const pages = [];
  const read = new Set();
  const next = () => [...found.entries()].filter(([key]) => !read.has(key)).sort((a, b) => b[1].score - a[1].score)[0];
  const worker = async () => {
    for (;;) {
      const candidate = next();
      if (!candidate || read.size >= MAX_PAGES || Date.now() > ends - 1000 || signal.aborted) return;
      const [key, { url }] = candidate;
      read.add(key);
      const limit = AbortSignal.timeout(Math.max(500, ends - Date.now()));
      const got = await Promise.race([
        orNull(site.page(url, home), signal),
        new Promise((resolve) => { limit.addEventListener('abort', () => resolve(null), { once: true }); }),
      ]);
      if (!got) continue;
      pages.push(got);
      progress(`Reading your ${url.pathname.split('/').filter(Boolean).pop()?.replace(/\.\w+$/, '').replace(/[-_]+/g, ' ').slice(0, 40) || 'website'} page…`);
      // A menu page often links its own parts (/menu/dinner, /services/color).
      if (found.size < 60) candidates(got.links, home, found);
    }
  };
  await Promise.all(Array.from({ length: AT_ONCE }, worker));
  return pages;
}

function pdfLinks(pages) {
  const out = new Map();
  for (const page of pages) {
    for (const link of page?.links || []) {
      let url;
      try { url = new URL(link.url); } catch { continue; }
      if (!/\.pdf$/i.test(url.pathname)) continue;
      const file = decodeURIComponentSafe(url.pathname.split('/').pop());
      if (PDF_WORD.test(link.text) || PDF_WORD.test(file)) out.set(url.href, { url, score: /menu|price/i.test(`${link.text} ${file}`) ? 2 : 1 });
    }
  }
  return [...out.values()].sort((a, b) => b.score - a.score).slice(0, MAX_PDFS).map((link) => link.url);
}

/** The first address of the few a person may have meant that opens. A site that says no, or that answers, is settled. */
async function openSite(site, url, typed) {
  const tries = [url];
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(typed.trim())) {
    if (!/^www\./i.test(url.hostname) && url.hostname.split('.').length === 2) tries.push(new URL(url.href.replace('://', '://www.')));
    tries.push(new URL(url.href.replace(/^https:/, 'http:')));
  }
  const started = Date.now();
  let failed;
  for (const attempt of tries) {
    if (failed && Date.now() - started > OPEN_BUDGET_MS) break;
    try { return await site.start(attempt); } catch (err) {
      if (err instanceof RobotsRefusal && !err.unreachable) throw err;
      if (site.signal.aborted) throw err;
      // The home page said no, but the shop's own feed may still answer (a password page, a 404 at "/").
      if (err.code === 'bad_status') return { url: attempt, page: null, status: err.httpStatus, error: err };
      failed ||= err;
    }
  }
  throw failed;
}

const unique = (lines) => new Set(lines.map((line) => nameKey(line.name))).size;

/**
 * @param {object} p  site: an open SiteReader; url; typed: what the person typed; progress(sentence)
 * @returns {Promise<{ enough: boolean, platform: string|null, lines: object[], confidence: string, foreign: boolean,
 *   truncated: boolean, pages: object[], menus: { pages: string[][] }[], scans: Buffer[] }>}
 *   `lines` is the catalog when there is `enough` of it; otherwise `pages`, `menus` and `scans` are for the AI reading.
 */
async function readWebsite({ site, url, typed, signal, progress, today }) {
  const started = Date.now();
  const siteEnds = started + SITE_BUDGET_MS;
  const opened = await openSite(site, url, typed);
  const home = opened.url;
  const result = { enough: false, platform: null, lines: [], confidence: 'exact', foreign: false, truncated: false, pages: [], menus: [], scans: [] };
  const pdfs = [];
  if (opened.pdf) pdfs.push(opened.pdf);
  else {
    const signs = opened.page?.content.signs || {};
    const shopify = () => readShopify(site, home, { signal, currency: signs.currency });
    const woo = () => readWooCommerce(site, home, { signal });
    progress(signs.shopify ? 'Found a Shopify shop. Reading your products…' : 'Reading your website…');
    let feed;
    if (signs.shopify) feed = await shopify() || await woo();
    else if (signs.woocommerce) feed = await woo() || await shopify();
    else { const both = await Promise.all([shopify(), woo()]); feed = both[0] || both[1]; }
    if (feed) {
      Object.assign(result, { platform: feed.platform, lines: feed.lines, foreign: feed.foreign, truncated: feed.truncated });
      if (unique(feed.lines) >= ENOUGH) return { ...result, enough: true };
    }
    if (!opened.page && !feed) throw opened.error;
    if (opened.page) {
      result.pages = [opened.page, ...await crawl({ site, home, page: opened.page, signal, progress, siteEnds })];
      const declared = result.pages.map((page) => readCatalog(page.jsonLd, { base: page.url, today }));
      const lines = [...result.lines, ...mergeLines(declared.flatMap((d) => d.lines))];
      result.foreign ||= declared.some((d) => d.foreign);
      if (unique(lines) > unique(result.lines)) { result.platform ||= 'jsonld'; result.lines = lines; }
      if (unique(result.lines) >= ENOUGH) return { ...result, enough: true };
      for (const link of pdfLinks(result.pages)) {
        if (Date.now() > siteEnds) break;
        progress('Reading your PDF menu…');
        const bytes = await orNull(site.pdf(link), signal);
        if (bytes) pdfs.push(bytes);
      }
    }
  }
  for (const bytes of pdfs) {
    let read;
    try { read = await readPdf(bytes, { signal }); } catch (err) {
      if (signal.aborted) throw err;
      // The one file the person pointed at says what is wrong with it; one found on the site is passed over.
      if (opened.pdf) throw err;
      continue;
    }
    if (read.scanned) { result.scans.push(bytes); continue; }
    const lines = menuLines(read.pages);
    if (lines) {
      logger.info('Catalog import read a PDF menu', { items: lines.length, ms: Date.now() - started });
      return { ...result, enough: true, platform: 'pdf', lines: [...result.lines, ...lines.map((line) => ({ ...line, confidence: 'ai_extracted' }))] };
    }
    result.menus.push(read);
  }
  return result;
}

module.exports = { readWebsite };
