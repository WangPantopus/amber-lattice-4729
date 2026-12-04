/**
 * The forecasters' own words about the coming weather (Around you Magazine build, December 2026; spec section 3.5, "NWS
 * Area Forecast Discussions"): the synopsis of the latest Area Forecast Discussion from the National Weather Service
 * office that forecasts for a county region, public record. The office comes from the Weather Service's own county
 * table (data/countyOffices.json, built by scripts/build-around-you-offices.js); nothing is asked per county.
 *
 * Read from the office's public discussion page on forecast.weather.gov, which has no robots.txt (api.weather.gov's
 * robots.txt asks every automated reader to stay out, so it is not used): one request per office, a second apart, and
 * an office read in the last READ_EVERY_MS is not read again. A region gets one row per office per day, in the office's
 * words, rewritten as the office issues new discussions (two to four a day), so it keeps its post. Its link is the same
 * page. An office whose discussion has no synopsis (or key messages) gives no row.
 */

const { pacedFetch, checkedUrl } = require('../guardedFetch');

const SOURCE = 'forecast:nws';
const PAGE = 'https://forecast.weather.gov/product.php';
const READ_EVERY_MS = 2 * 3_600_000;
const RETRY_MS = 20 * 60_000;
const MAX_TITLE = 160;
const MAX_BODY = 900;

let offices = null;
/** The Weather Service office that forecasts for a county (its three-letter code), or null. */
function officeOf(fips) {
  if (!offices) offices = require('../../../data/countyOffices.json').offices;
  return offices[String(fips || '')] || null;
}

const lastRead = new Map(); // office -> { at, discussion }

function pageUrl(office) {
  return `${PAGE}?site=${office}&issuedby=${office}&product=AFD`;
}

function decode(text) {
  return String(text)
    .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'").replace(/&amp;/g, '&');
}

function clip(text, max) {
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}

/**
 * The discussion on an office's page: { office (its name: "Portland OR"), issued ("340 PM PST Wed Dec 2 2026"),
 * synopsis }, or null when it has neither a synopsis nor key messages.
 */
function parseDiscussion(html) {
  const pre = /<pre[^>]*>([\s\S]*?)<\/pre>/i.exec(String(html || ''));
  if (!pre) return null;
  const text = decode(pre[1].replace(/<[^>]+>/g, ''));
  const office = /National Weather Service ([^\n]+)/.exec(text)?.[1]?.trim() || null;
  const issued = /^\s*(\d{3,4} [AP]M [A-Z]{3,4} [A-Z][a-z]{2} [A-Z][a-z]{2} \d{1,2} \d{4})\s*$/m.exec(text)?.[1] || null;
  const end = '(?=\\n\\s*&&|\\n\\.[A-Z][A-Z0-9 /,&-]{2,}\\.\\.\\.|$)';
  const section = new RegExp(`\\n\\.SYNOPSIS\\.\\.\\.([\\s\\S]*?)${end}`).exec(text)
    || new RegExp(`\\n\\.KEY MESSAGES\\.\\.\\.([\\s\\S]*?)${end}`).exec(text);
  if (!section) return null;
  // Key messages (and some synopses) are a list under an "Issued at 119 PM EST Wed Dec 2 2026" line: one sentence each.
  const raw = section[1].replace(/^\s*\.+/, '').replace(/^\s*(?:issued|updated) at [^\n]*\n/i, '');
  const parts = raw.split(/\n\s*(?:[-*\u2022]|\d{1,2}[.)])\s+/)
    .map((part) => part.replace(/\s+/g, ' ').replace(/^(?:[-*\u2022]|\d{1,2}[.)])\s+/, '').trim())
    .filter(Boolean)
    .map((part) => (/[.!?]$/.test(part) ? part : `${part}.`));
  const synopsis = parts.join(' ');
  if (synopsis.length < 40) return null;
  return { office, issued, synopsis, lead: parts[0] };
}

/**
 * This run's discussions for the offices of the given regions: { discussions: Map(office code -> discussion), failed:
 * [office codes not read] }. An office read lately gives what was read then; one that fails is tried again in RETRY_MS,
 * keeping its last discussion meanwhile.
 */
async function readDiscussions(regions, { robotsFor = null, now = Date.now() } = {}) {
  const wanted = new Set(regions.map((region) => officeOf(region.county_fips)).filter(Boolean));
  const out = new Map();
  const failed = [];
  for (const office of wanted) {
    const kept = lastRead.get(office);
    if (kept && now - kept.at < READ_EVERY_MS) {
      if (kept.discussion) out.set(office, kept.discussion);
      continue;
    }
    try {
      const checked = checkedUrl(pageUrl(office));
      if (robotsFor && !(await robotsFor(checked)).allowed) throw new Error(`robots.txt disallows ${checked.host}`);
      const answer = await pacedFetch(checked.href, { accept: 'text/html' });
      if (answer.status !== 200) throw new Error(`HTTP ${answer.status} from ${checked.host}`);
      const discussion = parseDiscussion(answer.body.toString('utf8'));
      lastRead.set(office, { at: now, discussion });
      if (discussion) out.set(office, discussion);
    } catch {
      lastRead.set(office, { at: now - READ_EVERY_MS + RETRY_MS, discussion: kept?.discussion || null });
      if (kept?.discussion) out.set(office, kept.discussion);
      failed.push(office);
    }
  }
  return { discussions: out, failed };
}

function dayIn(timeZone, now) {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: timeZone || 'America/Los_Angeles' }).format(now);
  } catch {
    return new Date(now).toISOString().slice(0, 10);
  }
}

/** The row for one county region (or a region from before the tiers placed in its county). */
function discussionRows(region, discussions, now = Date.now()) {
  const office = officeOf(region.county_fips);
  const discussion = office && discussions?.get(office);
  if (!discussion) return [];
  const first = (discussion.lead || discussion.synopsis).split(/(?<=[.!?])\s+(?=[A-Z])/)[0].replace(/[.\s]+$/, '');
  const credit = `National Weather Service ${discussion.office || office}${discussion.issued ? `, forecast discussion of ${discussion.issued}` : ', forecast discussion'}.`;
  return [{
    source: SOURCE, feedId: `${office}:${dayIn(region.timezone, now)}`, category: 'weather', priority: 3, rank: 0,
    title: clip(first, MAX_TITLE), body: clip(`${discussion.synopsis} (${credit})`, MAX_BODY), url: pageUrl(office),
  }];
}

module.exports = { SOURCE, officeOf, parseDiscussion, readDiscussions, discussionRows };
