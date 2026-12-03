/**
 * Federal recalls for each state's region (Around you Magazine build, December 2, 2026; spec section 3.5), read once a
 * run for the whole country from free public APIs (public record: civic_full) and written into the state regions whose
 * 'federal_recalls' source is on:
 *
 *  - recalls:fda   FDA enforcement reports for food and drugs (openFDA, api.fda.gov), the last 14 days, Class I and
 *                  II, one row per recall event (its products together). Where it goes is read from the record's own
 *                  distribution_pattern (December 3, 2026):
 *                    · it names up to NAMED_AT_MOST states (names or postal codes): those states, Class I or II (also
 *                      when it says nationwide too: "online nationwide and stores in WA" is Washington's recall);
 *                    · it says nationwide ("Nationwide", "U.S. nationwide", "throughout the United States", "all 50
 *                      states"): every other state too, only when Class I (a reasonable chance of serious harm) and not
 *                      sold online only, at most NATIONWIDE_PER_RUN a run, newest first;
 *                    · it names more states than NAMED_AT_MOST: as nationwide, but only to the states it names;
 *                    · it names no state and doesn't say nationwide ("Unknown at this time"): no state.
 *                  Each state's row says first where the recall went ("Distributed in Washington and 22 other states",
 *                  "Distributed nationwide"), so a firm's own town ("Lakewood, CO") never reads as the reach.
 *  - recalls:cpsc  Consumer product recalls (CPSC, saferproducts.gov), the last 14 days, by the same rule from where
 *                  the record says it was sold: "Sold At: … dealers in Utah, Ohio, …" goes to the states named
 *                  ("Sold in Utah and 9 other states"); in stores with no state named or "nationwide", to every state
 *                  ("Sold nationwide", "Nationwide recall"), at most CPSC_PER_RUN a run, newest first; "Sold Online At:"
 *                  only (Amazon, a firm's own site) to none, as with the FDA's.
 *
 * Not read: USDA FSIS (its API answers 403 to automated readers; never worked around) and NHTSA (its public API answers
 * per vehicle only, with no state or date listing).
 */

const { pacedFetch, checkedUrl } = require('../guardedFetch');
const { STATE_CODES, stateName } = require('../../../utils/usState');

const DAYS = 14;
const DAY_MS = 24 * 3_600_000;
const FDA_KINDS = [
  { path: 'food', label: 'Food' },
  { path: 'drug', label: 'Drug' },
];
const FDA_PAGE = 'https://www.fda.gov/safety/recalls-market-withdrawals-safety-alerts';
const CPSC_PER_RUN = 3;
const NATIONWIDE_PER_RUN = 3;
// A distribution naming more states than this is read as nationwide.
const NAMED_AT_MOST = 25;
// A seller that ships only online is not a local store's shelf...
const ONLINE_ONLY = /\b(amazon|ebay|etsy|e-?commerce|online|internet|website|web ?site|mail order|direct to consumers?)\b/i;
// ...unless the record also names places people buy or are served in person.
const IN_PERSON = /\b(retail(ers?)?|stores?|grocer(s|y|ies)?|supermarkets?|distributors?|wholesal\w*|restaurants?|pharmac(y|ies)|hospitals?|clinics?|food ?service)\b/i;
const MAX_TITLE = 180;
const MAX_DISTRIBUTION = 300;
// CPSC's own words for where a product was sold.
const SOLD_AT = /^\s*sold\s+at\s*:\s*/i;
const SOLD_ONLINE_AT = /^\s*sold\s+online\s+at\s*:\s*/i;

// Longest names first, so "West Virginia" is read before "Virginia" can match inside it.
const NAMES = [...STATE_CODES]
  .map((code) => [String(stateName(code) || '').toLowerCase(), code])
  .filter(([name]) => name)
  .sort((a, b) => b[0].length - a[0].length)
  .map(([name, code]) => [new RegExp(`\\b${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '\\s+')}\\b`, 'gi'), code]);
// "Washington, D.C." is the District of Columbia, not Washington state.
const CAPITAL = /\bwashington,?\s*d\.?\s*c\b\.?/gi;
// A postal code counts only where a list or a place puts it: after a comma, slash, colon or "in", "to", "and"…, or
// before a comma or "only" ("AR, AZ, and WY", "Distributed in OR.", "TX only"); "OR", "IN" or "ME" in a sentence don't,
// nor "LA County" or "a CO area".
const CODE_BEFORE = /(?:^|[,;/:(&]|\b(?:in|to|into|within|of|and|or|including|plus))\s*$/i;
const CODE_AFTER = /^\s*(?:[,;/)&]|only\b|and\b|or\b)/i;
const NOT_A_STATE_AFTER = /^\s*(?:county|area|metro\w*|city|region)\b/i;
const NATIONWIDE = new RegExp([
  /\bnation\s*-?\s*wide\b/,
  /\bnationally\b/,
  /\ball\s+(?:50\s+|fifty\s+)?states\b/,
  /\b(?:in|within|across|throughout)\s+(?:the\s+)?(?:u\.?\s?s\.?a?|united\s+states)(?![a-z])(?!\.?\s+states?\b)/,
].map((part) => part.source).join('|'), 'i');

function clip(text, max) {
  const value = String(text || '').replace(/\s+/g, ' ').trim();
  return value.length > max ? `${value.slice(0, max - 1).trimEnd()}…` : value;
}

async function readJson(url, robotsFor) {
  const checked = checkedUrl(url);
  if (robotsFor && !(await robotsFor(checked)).allowed) throw new Error(`robots.txt disallows ${checked.host}`);
  const answer = await pacedFetch(checked.href, { accept: 'application/json' });
  // openFDA answers 404 when a search matches nothing.
  if (answer.status === 404 && checked.host === 'api.fda.gov') return { results: [] };
  if (answer.status !== 200) throw new Error(`HTTP ${answer.status} from ${checked.host}`);
  return JSON.parse(answer.body.toString('utf8'));
}

// Whole words up to `max` characters: "Potential E. coli O157:H7 contamination" stays whole where it fits.
function words(text, max) {
  const value = String(text || '').replace(/\s+/g, ' ').trim();
  if (value.length <= max) return value;
  const cut = value.slice(0, max - 1);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(' '), max / 2)).replace(/[\s,;:—-]+$/, '')}…`;
}

// The product's name: its description up to the first sentence end or size ("NET WT …", "Net weight …").
function productName(description) {
  const text = String(description || '').replace(/\s+/g, ' ').trim();
  const name = text.split(/\.\s+(?=[A-Z0-9])|\s+(?:NET\s*WT|Net\s+Wt|Net\s+weight|UPC)\b/i)[0];
  return words(name, 70).replace(/[\s,;:.\-–—]+(…?)$/, '$1');
}

function ymd(ms) {
  return new Date(ms).toISOString().slice(0, 10).replace(/-/g, '');
}

/**
 * Where a distribution pattern says a recall went: { nationwide, everywhere, states:Set<code> }. `everywhere`: the
 * pattern says so ("Nationwide", "nationally", "all 50 states", "throughout the United States", "in the USA").
 * `nationwide`: that, or more than NAMED_AT_MOST states named.
 */
function statesOf(pattern) {
  const states = new Set();
  let text = String(pattern || '').replace(CAPITAL, ' District of Columbia ');
  for (const [name, code] of NAMES) {
    text = text.replace(name, () => {
      states.add(code);
      return ' ; ';
    });
  }
  for (const match of text.matchAll(/\b[A-Z]{2}\b/g)) {
    const code = match[0];
    if (!STATE_CODES.has(code) || states.has(code)) continue;
    const before = text.slice(Math.max(0, match.index - 16), match.index);
    const after = text.slice(match.index + 2, match.index + 16);
    if (NOT_A_STATE_AFTER.test(after)) continue;
    if (CODE_BEFORE.test(before) || CODE_AFTER.test(after)) states.add(code);
  }
  const everywhere = NATIONWIDE.test(String(pattern || ''));
  return { nationwide: everywhere || states.size > NAMED_AT_MOST, everywhere, states };
}

// Where a recall went, said first: the alert strip shows a recall's first sentence. FDA records say where a product
// was distributed, CPSC's where it was sold.
function reachOf(recall, state) {
  if (recall.everywhere) return recall.nationwideText || 'Distributed nationwide';
  const verb = recall.verb || 'Distributed';
  const named = (code) => (code === 'DC' ? 'the District of Columbia' : stateName(code) || code);
  const name = named(state);
  const others = [...recall.states].filter((code) => code !== state);
  if (!others.length) return `${verb} in ${name}`;
  if (others.length === 1) return `${verb} in ${name} and ${named(others[0])}`;
  return `${verb} in ${name} and ${others.length} other states`;
}

// One state's text of an FDA recall: where it went, its class and firm, the record's own words, its numbers.
function fdaBody(recall, state) {
  const who = recall.firmPlace ? `${recall.firm} (${recall.firmPlace})` : recall.firm.replace(/\.+$/, '');
  return clip(`${reachOf(recall, state)}. ${recall.classification} recall by ${who}. Distribution: ${recall.distribution}.`
    + `${recall.numbers ? ` FDA recall ${recall.numbers}.` : ''}`, 600);
}

/**
 * FDA enforcement reports of the last DAYS days: [{ id, title, classification, nationwide, everywhere, states,
 * onlineOnly, firm, firmPlace, distribution, numbers, url }]; recallRows writes each state's text.
 */
async function readFda({ robotsFor = null, now = Date.now() } = {}) {
  const out = [];
  for (const kind of FDA_KINDS) {
    const url = `https://api.fda.gov/${kind.path}/enforcement.json?search=${encodeURIComponent(
      `report_date:[${ymd(now - DAYS * DAY_MS)} TO ${ymd(now)}]`,
    )}&limit=100`;
    const data = await readJson(url, robotsFor);
    // One row per recall event: a firm's several products recalled for one reason.
    const events = new Map();
    for (const row of Array.isArray(data?.results) ? data.results : []) {
      if (!/Class I{1,2}$/.test(String(row.classification || '').trim())) continue;
      const key = `${kind.path}:${row.event_id || row.recall_number}`;
      if (!events.has(key)) events.set(key, []);
      events.get(key).push(row);
    }
    for (const [id, rows] of events) {
      const row = rows[0];
      // Every product's own distribution: one event's products can go to different states.
      const distribution = [...new Set(rows.map((r) => String(r.distribution_pattern || '').replace(/\s+/g, ' ').trim()
        .replace(/\.+$/, '')).filter(Boolean))].join('; ');
      const { nationwide, everywhere, states } = statesOf(distribution);
      const products = [...new Set(rows.map((r) => productName(r.product_description)).filter(Boolean))];
      const product = products.length > 1 ? `${products[0]} and ${products.length - 1} more` : products[0] || 'a product';
      const reason = words(row.reason_for_recall, 90).replace(/\.+$/, '');
      const classification = rows.some((r) => r.classification.trim() === 'Class I') ? 'Class I' : 'Class II';
      out.push({
        id,
        classification,
        nationwide,
        everywhere,
        states,
        onlineOnly: (ONLINE_ONLY.test(distribution) || /\.(com|net|shop|store)\b/i.test(row.recalling_firm || ''))
          && !IN_PERSON.test(distribution) && !states.size,
        reported: String(row.report_date || ''),
        title: clip(`${kind.label} recall: ${product}${reason ? ` — ${reason}` : ''}`, MAX_TITLE),
        firm: clip(row.recalling_firm || 'the firm', 100).replace(/[\s,;]+$/, ''),
        firmPlace: [row.city, row.state || (/^united states$/i.test(String(row.country || '').trim()) ? '' : row.country)]
          .map((part) => String(part || '').trim()).filter(Boolean).join(', '),
        distribution: words(distribution, MAX_DISTRIBUTION).replace(/\.+$/, '') || 'not given',
        numbers: rows.map((r) => r.recall_number).filter(Boolean).slice(0, 3).join(', '),
        url: FDA_PAGE,
      });
    }
  }
  return out.sort((a, b) => b.reported.localeCompare(a.reported));
}

/**
 * CPSC recalls of the last DAYS days, newest first: [{ id, title, nationwide, everywhere, states, onlineOnly, details,
 * url }]. Where it was sold is read from the record's retailers in CPSC's own words: "Sold At: …" (stores, dealers;
 * the states they name, else everywhere) and "Sold Online At: …" (online only when that is all there is).
 */
async function readCpsc({ robotsFor = null, now = Date.now() } = {}) {
  const since = new Date(now - DAYS * DAY_MS).toISOString().slice(0, 10);
  const data = await readJson(`https://www.saferproducts.gov/RestWebServices/Recall?format=json&RecallDateStart=${since}`, robotsFor);
  return (Array.isArray(data) ? data : [])
    .filter((row) => row.Title && /^https:\/\//i.test(String(row.URL || '')))
    .sort((a, b) => String(b.RecallDate).localeCompare(String(a.RecallDate)))
    .map((row) => {
      const units = String(row.Products?.[0]?.NumberOfUnits || '').trim().replace(/\.+$/, '');
      const injuries = (row.Injuries || []).map((injury) => String(injury?.Name || '').trim().replace(/\.+$/, ''))
        .filter(Boolean).join('; ');
      const lines = (row.Retailers || []).map((retailer) => String(retailer?.Name || '').replace(/\s+/g, ' ').trim())
        .filter(Boolean);
      const inStores = lines.filter((line) => SOLD_AT.test(line)).map((line) => line.replace(SOLD_AT, ''));
      const online = lines.some((line) => SOLD_ONLINE_AT.test(line));
      const where = statesOf(inStores.join('; '));
      // A recall sold in stores that names no state is national, as CPSC's recalls are.
      const everywhere = where.everywhere || !where.states.size;
      const sold = lines.map((line) => line.replace(SOLD_ONLINE_AT, 'online at ').replace(SOLD_AT, '')).join('; ');
      return {
        id: `cpsc:${row.RecallNumber || row.RecallID}`,
        title: clip(row.Title, MAX_TITLE),
        nationwide: everywhere || where.states.size > NAMED_AT_MOST,
        everywhere,
        states: where.states,
        onlineOnly: online && !inStores.length,
        verb: 'Sold',
        nationwideText: where.everywhere ? 'Sold nationwide' : 'Nationwide recall',
        details: [units ? `Units: ${units}.` : null, injuries ? `Injuries: ${injuries}.` : null,
          sold ? `Sold at: ${sold.replace(/\.+$/, '')}.` : null].filter(Boolean).join(' '),
        url: row.URL,
      };
    });
}

/** The rows for one state region (`region.state`) from this run's reads. */
function recallRows(region, { fda = null, cpsc = null }) {
  const state = String(region.state || '').toUpperCase();
  const rows = [];
  let nationwide = 0;
  for (const recall of fda || []) {
    const named = recall.states.has(state);
    // Named in the record's short list of states ("online nationwide and retail stores in WA" names WA too): this
    // state's recall, Class I or II.
    const here = named && recall.states.size <= NAMED_AT_MOST;
    // Distributed nationwide (or to most states, this one named): Class I, not online only, a few a run.
    const wide = recall.nationwide && (recall.everywhere || named) && recall.classification === 'Class I'
      && !recall.onlineOnly && nationwide < NATIONWIDE_PER_RUN;
    if (!here && !wide) continue;
    if (!here) nationwide += 1;
    rows.push({ source: 'recalls:fda', feedId: recall.id, category: 'safety', priority: here ? 1 : 2, rank: here ? 0 : nationwide,
      title: recall.title, body: fdaBody(recall, state), url: recall.url });
  }
  // CPSC: the same rule, by where it was sold (any hazard class; CPSC has none), at most CPSC_PER_RUN nationwide ones.
  let nationwideCpsc = 0;
  for (const recall of cpsc || []) {
    if (recall.onlineOnly) continue;
    const named = recall.states.has(state);
    const here = named && recall.states.size <= NAMED_AT_MOST;
    const wide = recall.nationwide && (recall.everywhere || named) && nationwideCpsc < CPSC_PER_RUN;
    if (!here && !wide) continue;
    if (!here) nationwideCpsc += 1;
    rows.push({ source: 'recalls:cpsc', feedId: recall.id, category: 'safety', priority: here ? 1 : 2,
      rank: here ? 0 : nationwideCpsc, title: recall.title, body: clip(`${reachOf(recall, state)}. ${recall.details}`, 600),
      url: recall.url });
  }
  return rows;
}

/** The source rows a state region reads recalls through (made by seederProvisioningService.ensureStateRegion). */
const RECALL_SOURCES = Object.freeze([
  { source_id: 'recalls:fda', url: 'https://api.fda.gov/food/enforcement.json', display_name: 'U.S. Food and Drug Administration' },
  { source_id: 'recalls:cpsc', url: 'https://www.saferproducts.gov/RestWebServices/Recall', display_name: 'U.S. Consumer Product Safety Commission' },
]);

module.exports = { readFda, readCpsc, recallRows, statesOf, RECALL_SOURCES };
