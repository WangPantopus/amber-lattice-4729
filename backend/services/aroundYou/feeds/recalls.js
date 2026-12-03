/**
 * Federal recalls for each state's region (Around you Magazine build, December 2, 2026; spec section 3.5), read once a
 * run for the whole country from free public APIs (public record: civic_full) and written into the state regions whose
 * 'federal_recalls' source is on:
 *
 *  - recalls:fda   FDA enforcement reports for food and drugs (openFDA, api.fda.gov), the last 14 days, Class I and
 *                  II, one row per recall event (its products together). A recall whose distribution names states
 *                  goes to those states; one distributed nationwide goes to every state only when it is Class I (a
 *                  reasonable chance of serious harm), not sold online only, at most NATIONWIDE_PER_RUN, newest first.
 *  - recalls:cpsc  Consumer product recalls (CPSC, saferproducts.gov), the last 14 days; these are nationwide, so
 *                  every state gets them, at most CPSC_PER_RUN, newest first.
 *
 * Not read: USDA FSIS (its API answers 403 to automated readers; never worked around) and NHTSA (its public API answers
 * per vehicle only, with no state or date listing).
 */

const { guardedFetch, checkedUrl } = require('../guardedFetch');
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
// A seller that ships only online is not a local store's shelf.
const ONLINE_ONLY = /\b(amazon|e-?commerce|online|internet|website|web ?site|mail order|direct to consumers?)\b/i;
const MAX_TITLE = 180;

const NAMES = new Map([...STATE_CODES].map((code) => [String(stateName(code) || '').toLowerCase(), code]));

function clip(text, max) {
  const value = String(text || '').replace(/\s+/g, ' ').trim();
  return value.length > max ? `${value.slice(0, max - 1).trimEnd()}…` : value;
}

async function readJson(url, robotsFor) {
  const checked = checkedUrl(url);
  if (robotsFor && !(await robotsFor(checked)).allowed) throw new Error(`robots.txt disallows ${checked.host}`);
  const answer = await guardedFetch(checked.href, { accept: 'application/json' });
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
 * The states a distribution pattern names: { nationwide, states:Set<code> }. "Nationwide", "nationally", "all 50
 * states", "throughout the US" count as nationwide; a pattern naming more than 25 states does too.
 */
function statesOf(pattern) {
  const text = String(pattern || '');
  const states = new Set();
  const lower = text.toLowerCase();
  for (const [name, code] of NAMES) {
    if (name && new RegExp(`\\b${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(lower)) states.add(code);
  }
  for (const match of text.matchAll(/\b([A-Z]{2})\b/g)) {
    if (STATE_CODES.has(match[1]) && !['IN', 'OR', 'ME', 'OK', 'HI', 'DE', 'AS'].includes(match[1])) states.add(match[1]);
    // Two-letter codes that are also words count only in a list ("WA, OR, and CA").
    else if (STATE_CODES.has(match[1]) && /[A-Z]{2}\s*[,;/]|[,;/]\s*[A-Z]{2}|and\s+[A-Z]{2}\b/.test(text)) states.add(match[1]);
  }
  const nationwide = /\bnation\s*-?\s*wide\b|\bnationally\b|\ball 50 states\b|\bthroughout the (u\.?s\.?|united states)\b/i.test(text)
    || states.size > 25;
  return { nationwide, states };
}

/** FDA enforcement reports of the last DAYS days: [{ id, title, body, classification, nationwide, states }]. */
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
      const { nationwide, states } = statesOf(rows.map((r) => r.distribution_pattern).join('; '));
      const products = [...new Set(rows.map((r) => productName(r.product_description)).filter(Boolean))];
      const product = products.length > 1 ? `${products[0]} and ${products.length - 1} more` : products[0] || 'a product';
      const reason = words(row.reason_for_recall, 90).replace(/\.+$/, '');
      const classification = rows.some((r) => r.classification.trim() === 'Class I') ? 'Class I' : 'Class II';
      out.push({
        id,
        classification,
        nationwide,
        states,
        onlineOnly: (ONLINE_ONLY.test(row.distribution_pattern || '') || /\.(com|net|shop|store)\b/i.test(row.recalling_firm || ''))
          && !states.size,
        reported: String(row.report_date || ''),
        title: clip(`${kind.label} recall: ${product}${reason ? ` — ${reason}` : ''}`, MAX_TITLE),
        body: clip(`${classification} · ${row.recalling_firm || 'The firm'}${row.city ? `, ${row.city}` : ''}${row.state ? `, ${row.state}` : ''}. `
          + `Distributed: ${words(row.distribution_pattern, 140).replace(/\.+$/, '')}. FDA recall ${rows.map((r) => r.recall_number).filter(Boolean).slice(0, 3).join(', ')}.`, 600),
        url: FDA_PAGE,
      });
    }
  }
  return out.sort((a, b) => b.reported.localeCompare(a.reported));
}

/** CPSC recalls of the last DAYS days, newest first: [{ id, title, body, url }]. */
async function readCpsc({ robotsFor = null, now = Date.now() } = {}) {
  const since = new Date(now - DAYS * DAY_MS).toISOString().slice(0, 10);
  const data = await readJson(`https://www.saferproducts.gov/RestWebServices/Recall?format=json&RecallDateStart=${since}`, robotsFor);
  return (Array.isArray(data) ? data : [])
    .filter((row) => row.Title && /^https:\/\//i.test(String(row.URL || '')))
    .sort((a, b) => String(b.RecallDate).localeCompare(String(a.RecallDate)))
    .map((row) => {
      const units = row.Products?.[0]?.NumberOfUnits;
      const injuries = row.Injuries?.map((injury) => injury.Name).filter(Boolean).join('; ');
      const sold = row.Retailers?.map((retailer) => retailer.Name).filter(Boolean).join('; ');
      return {
        id: `cpsc:${row.RecallNumber || row.RecallID}`,
        title: clip(row.Title, MAX_TITLE),
        body: clip([units ? `Units: ${units}.` : null, injuries ? `Injuries: ${injuries}.` : null,
          sold ? `Sold at: ${sold}.` : null].filter(Boolean).join(' '), 600) || null,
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
    const here = recall.states.has(state) && !recall.nationwide;
    const everywhere = recall.nationwide && recall.classification === 'Class I' && !recall.onlineOnly
      && nationwide < NATIONWIDE_PER_RUN;
    if (!here && !everywhere) continue;
    if (!here) nationwide += 1;
    rows.push({ source: 'recalls:fda', feedId: recall.id, category: 'safety', priority: here ? 1 : 2, rank: here ? 0 : nationwide,
      title: recall.title, body: recall.body, url: recall.url });
  }
  for (const [index, recall] of (cpsc || []).slice(0, CPSC_PER_RUN).entries()) {
    rows.push({ source: 'recalls:cpsc', feedId: recall.id, category: 'safety', priority: 2, rank: index,
      title: recall.title, body: recall.body, url: recall.url });
  }
  return rows;
}

/** The source rows a state region reads recalls through (made by seederProvisioningService.ensureStateRegion). */
const RECALL_SOURCES = Object.freeze([
  { source_id: 'recalls:fda', url: 'https://api.fda.gov/food/enforcement.json', display_name: 'U.S. Food and Drug Administration' },
  { source_id: 'recalls:cpsc', url: 'https://www.saferproducts.gov/RestWebServices/Recall', display_name: 'U.S. Consumer Product Safety Commission' },
]);

module.exports = { readFda, readCpsc, recallRows, statesOf, RECALL_SOURCES };
