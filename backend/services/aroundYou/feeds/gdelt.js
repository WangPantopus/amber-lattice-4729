/**
 * GDELT 2.0 (the GDELT Project's free DOC API, api.gdeltproject.org) as Around you's discovery backstop for metro
 * regions (Around you Magazine build, December 2, 2026; spec section 3.5): local stories from outlets that publish no
 * feed — small-town papers, television stations — found by the metro's own place names in the last 24 hours.
 *
 * Only metro regions whose 'gdelt' source is on are read, people's places first (seeder_config.last_opened_at), at
 * most MAX_PER_RUN a run, each SPACING_MS at least after the previous answer (GDELT asks for one every 5 seconds);
 * after a 429 the process waits BACKOFF_MS before asking again. Kept: English articles from US outlets whose title names one of the
 * metro's places, not from a blocked site (social networks, aggregators) or a national outlet, at most 10 a metro,
 * newest first. A row is the outlet's own headline with a link to the story at the outlet (rights: brief-only). The
 * articles themselves are never fetched.
 */

const { guardedFetch, checkedUrl, siteOf } = require('../guardedFetch');
const { localWords } = require('../sourceTiers');

const API = 'https://api.gdeltproject.org/api/v2/doc/doc';
const MAX_PER_RUN = 6;
const MAX_ROWS = 10;
const SPACING_MS = 6_000;
const BACKOFF_MS = 3_600_000;
const MAX_TITLE = 200;
const MAX_QUERY_WORDS = 6;

// Never shown: social networks and aggregators, and national outlets (a local mention in a national story is not a
// local story).
const SKIP_SITES = [
  'news.google.com', 'facebook.com', 'reddit.com', 'x.com', 'twitter.com', 'instagram.com', 'nextdoor.com', 'tiktok.com',
  'youtube.com', 'linkedin.com', 'msn.com', 'yahoo.com', 'aol.com', 'newsbreak.com', 'ground.news', 'flipboard.com',
  'nytimes.com', 'washingtonpost.com', 'wsj.com', 'usatoday.com', 'cnn.com', 'foxnews.com', 'nbcnews.com', 'cbsnews.com',
  'abcnews.go.com', 'apnews.com', 'reuters.com', 'bloomberg.com', 'npr.org', 'theguardian.com', 'bbc.com', 'bbc.co.uk',
  'forbes.com', 'businessinsider.com', 'newsweek.com', 'thehill.com', 'politico.com', 'axios.com', 'dailymail.co.uk',
  'nypost.com', 'breitbart.com', 'huffpost.com', 'vox.com', 'theatlantic.com', 'time.com', 'cnbc.com', 'marketwatch.com',
  'prnewswire.com', 'businesswire.com', 'globenewswire.com', 'einpresswire.com', 'benzinga.com', 'seekingalpha.com',
];

let nextAt = 0;
let pausedUntil = 0;

function skipped(domain) {
  const site = siteOf(String(domain || '').toLowerCase());
  return SKIP_SITES.some((blocked) => site === blocked || site.endsWith(`.${blocked}`));
}

function clip(text, max) {
  const value = String(text || '').replace(/\s+/g, ' ').trim();
  return value.length > max ? `${value.slice(0, max - 1).trimEnd()}…` : value;
}

// GDELT's "20261202T231500Z".
function seenAt(value) {
  const match = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/.exec(String(value || ''));
  return match ? Date.UTC(+match[1], +match[2] - 1, +match[3], +match[4], +match[5], +match[6]) : null;
}

/** The metro's names to search: its Census title's cities, then its counties' base names. */
function queryWords(region) {
  return localWords(region)
    .filter((word) => !/\bcounty\b/i.test(word) || word.split(/\s+/).length > 1)
    .slice(0, MAX_QUERY_WORDS);
}

/** One metro's articles: [{ url, title, domain, seen }], or null when GDELT asked us to wait. */
async function readMetro(region, { robotsFor = null } = {}) {
  if (Date.now() < pausedUntil) return null;
  const words = queryWords(region);
  if (!words.length) return [];
  const query = `(${words.map((word) => `"${word}"`).join(' OR ')}) sourcecountry:US sourcelang:english`;
  const url = `${API}?query=${encodeURIComponent(query)}&mode=artlist&maxrecords=75&timespan=24h&format=json&sort=datedesc`;
  const checked = checkedUrl(url);
  if (robotsFor && !(await robotsFor(checked)).allowed) throw new Error('robots.txt disallows api.gdeltproject.org');
  const wait = nextAt - Date.now();
  if (wait > 0) await new Promise((resolve) => { setTimeout(resolve, wait); });
  let answer;
  try {
    answer = await guardedFetch(checked.href, { accept: 'application/json' });
  } finally {
    // GDELT counts its five seconds from the end of the last answer: a request sent as soon as a slow answer (16 s on
    // the rig) arrived was refused on 2026-12-03, so the next one waits SPACING_MS from here.
    nextAt = Date.now() + SPACING_MS;
  }
  if (answer.status === 429) {
    pausedUntil = Date.now() + BACKOFF_MS;
    return null;
  }
  if (answer.status !== 200) throw new Error(`HTTP ${answer.status} from api.gdeltproject.org`);
  const text = answer.body.toString('utf8').trim();
  // GDELT answers an empty body (not JSON) when nothing matches.
  if (!text) return [];
  const data = JSON.parse(text);
  return (Array.isArray(data?.articles) ? data.articles : []).map((article) => ({
    url: article.url, title: article.title, domain: article.domain, seen: seenAt(article.seendate),
  }));
}

// A town's name that is part of a street's elsewhere ("Austin Bluffs Parkway" in Colorado Springs, "Manhattan Drive" in
// Burlington, Vermont) does not make a story the metro's.
const STREET_TYPES = new Set(['street', 'st', 'avenue', 'ave', 'road', 'rd', 'drive', 'dr', 'boulevard', 'blvd', 'parkway',
  'pkwy', 'lane', 'ln', 'highway', 'hwy', 'court', 'ct', 'circle', 'terrace', 'expressway', 'freeway', 'turnpike', 'pike']);

function streetAfter(rest) {
  const words = /^\s+([A-Za-z][\w'-]*)\.?(?:\s+([A-Za-z][\w'-]*))?/.exec(rest);
  if (!words) return false;
  const [, first, second] = words;
  if (STREET_TYPES.has(first.toLowerCase())) return true;
  return /^[A-Z]/.test(first) && Boolean(second) && STREET_TYPES.has(second.toLowerCase());
}

// Whether a headline names one of the metro's places other than as part of a street's name.
function namesPlace(title, pattern) {
  for (const match of title.matchAll(pattern)) {
    if (!streetAfter(title.slice(match.index + match[0].length))) return true;
  }
  return false;
}

// GDELT's headlines come with spaces before punctuation and the outlet's name after " :: " ("Rosa Parks Day , a woman
// took a seat on Austin No . 4 bus :: WRAL . com").
function cleanTitle(title) {
  return String(title || '')
    .replace(/\s+::\s+.*$/, '')
    .replace(/\s+([,.;:!?)%])/g, '$1')
    .replace(/([($])\s+/g, '$1')
    .replace(/\s+'\s*(s|t|re|ve|ll|d)\b/g, "'$1")
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/** The rows for one metro region from its read. */
function gdeltRows(region, source, articles) {
  const pattern = new RegExp(`\\b(${localWords(region).map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})\\b`, 'gi');
  const seen = new Set();
  return (articles || [])
    .filter((article) => /^https:\/\//i.test(String(article.url || '')) && article.title && !skipped(article.domain))
    .map((article) => ({ ...article, title: cleanTitle(article.title) }))
    .filter((article) => article.title && namesPlace(article.title, pattern))
    .filter((article) => {
      const key = article.title.toLowerCase().replace(/\W+/g, ' ').trim();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, MAX_ROWS)
    .map((article, index) => ({
      source: source.source_id,
      feedId: article.url,
      category: 'local_news',
      priority: 3,
      rank: index,
      title: clip(article.title, MAX_TITLE),
      body: `From ${article.domain}.`,
      url: article.url,
    }));
}

module.exports = { readMetro, gdeltRows, queryWords, cleanTitle, namesPlace, MAX_PER_RUN, SKIP_SITES };
