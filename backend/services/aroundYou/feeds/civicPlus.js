/**
 * Civic sources for a county, found on its governments' own sites (Around you Magazine build, December 2, 2026;
 * spec section 3.5). For each county region the hourly feeds job hands it (two a run, each again after 30 days), it
 * reads the county's and its largest incorporated places' official sites as backend/data/localGovernments.json lists
 * them (governments.js), and:
 *
 *  - on a CivicPlus / CivicEngage site (most US city and county sites): the platform's own News Flash and Alert
 *    Center feeds (/RSSFeed.aspx?ModID=1&CID=All-newsflash.xml, ModID=63) and the calendars its iCalendar page lists
 *    (/iCalendar.aspx -> /common/modules/iCalendar/iCalendar.aspx?catID=…&feed=calendar), chosen by the calendar's own
 *    name (events, meetings, closures; not permits or staff calendars);
 *  - on any other site: the feeds and calendars its home page names, and where most sites keep one (the source
 *    finder's own discovery);
 *  - Legistar: a link from the site to <client>.legistar.com names the government's public meeting system; its
 *    public API (webapi.legistar.com/v1/<client>) becomes a 'legistar' source (feeds/legistar.js reads it).
 *
 * Every address is read through the fetch guard after robots.txt allows it (a site that refuses automated readers is
 * left alone, never worked around). A government's own feed that reads with a recent item (a calendar: an event in
 * the next 30 days) is turned on by rule (Tier A, public record); one that is dead or empty is noted only. What was
 * looked at is kept on one inactive row per county (source_type 'civic_plus', `civic_plus:<region>`), which is also
 * when the county is due again. Nothing here logs a point or a person.
 */

const supabaseAdmin = require('../../../config/supabaseAdmin');
const logger = require('../../../utils/logger');
const { checkedUrl } = require('../guardedFetch');
const { governmentSitesIn } = require('../governments');

const MAX_GOVERNMENTS = 8;
const MAX_CALENDARS = 3;
const FRESH_DAYS = 60;
const DUE_DAYS = 30;
const DAY_MS = 24 * 3_600_000;
const PARALLEL_SITES = 3;
const LEGISTAR_API = 'https://webapi.legistar.com/v1';

// The platform's own feeds on a CivicPlus site: News Flash (every category) and Alert Center (every category).
const PLATFORM_FEEDS = [
  { path: '/RSSFeed.aspx?ModID=1&CID=All-newsflash.xml', kind: 'city_news' },
  { path: '/RSSFeed.aspx?ModID=63&CID=All-0', kind: 'city_news' },
];
const CALENDAR_PICK = /event|community|main|meeting|council|closure|special|holiday|parks/i;
const CALENDAR_SKIP = /permit|volunteer|passport|staff|employ|internal|rental|room|reserv|test|training/i;

function finder() {
  // Required here: sourceFinder requires feeds/place, which this file's callers share.
  return require('../sourceFinder');
}

function decode(text) {
  return String(text || '').replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&quot;/g, '"')
    .replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
}

// "City of Battle Ground" from the site's title when it says so; else "City of <place>" / the county's name.
function governmentName(site, html) {
  const title = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html || '')?.[1] || '';
  const named = /\b((?:City|Town|Village|Borough|Township|County) of [A-Z][\w .'-]{1,40}?)(?=\s*[-|,:]|\s*$)/.exec(decode(title));
  if (named) return named[1].trim();
  if (site.level === 'county') return site.name || 'County government';
  return `City of ${site.name}`;
}

// Links on a page: [{ href, text }], absolute.
function links(html, base) {
  const out = [];
  for (const match of String(html || '').matchAll(/<a\b[^>]*href\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
    try {
      out.push({ href: new URL(match[1].replace(/&amp;/g, '&'), base).href, text: decode(match[2]) });
    } catch { /* not an address */ }
  }
  return out;
}

async function readPage(url, robotsFor) {
  let checked;
  try {
    checked = checkedUrl(url);
  } catch {
    return { status: 'bad_address' };
  }
  if (!(await robotsFor(checked)).allowed) return { status: 'robots' };
  try {
    const answer = await finder().pacedFetch(checked.href, { accept: 'text/html,application/xhtml+xml' });
    if (answer.status !== 200) return { status: `answered ${answer.status}` };
    return { status: 'ok', html: answer.body.toString('utf8'), url: answer.url };
  } catch (error) {
    return { status: error.code || 'error' };
  }
}

// A government feed is turned on only when it is alive: an item in the last FRESH_DAYS (a calendar: an event coming
// up in the next 30 days).
function alive(result, now) {
  const n = result.numbers || {};
  if (n.format === 'ical') return (n.upcoming_30d ?? 0) > 0;
  const newest = Date.parse(n.newest_at || '');
  return Number.isFinite(newest) && now - newest <= FRESH_DAYS * DAY_MS;
}

/** The calendars a CivicPlus iCalendar page lists, by their own names: [{ url, name }]. */
function civicCalendars(html, base) {
  const seen = new Set();
  return links(html, base)
    .filter((link) => /\/common\/modules\/iCalendar\/iCalendar\.aspx\?/i.test(link.href) && /feed=calendar/i.test(link.href))
    .filter((link) => link.text && CALENDAR_PICK.test(link.text) && !CALENDAR_SKIP.test(link.text))
    .filter((link) => !seen.has(link.href) && seen.add(link.href))
    .slice(0, MAX_CALENDARS);
}

/** Legistar clients a page links to: <client>.legistar.com. */
function legistarClients(html) {
  const clients = new Set();
  for (const match of String(html || '').matchAll(/https?:\/\/([a-z0-9-]{2,40})\.legistar\.com/gi)) {
    const client = match[1].toLowerCase();
    if (!['www', 'webapi', 'legistar'].includes(client)) clients.add(client);
  }
  return [...clients].slice(0, 2);
}

async function checkLegistar(client, robotsFor) {
  const url = `${LEGISTAR_API}/${encodeURIComponent(client)}/bodies?$top=1`;
  const checked = checkedUrl(url);
  if (!(await robotsFor(checked)).allowed) return false;
  try {
    const answer = await finder().pacedFetch(checked.href, { accept: 'application/json' });
    if (answer.status !== 200) return false;
    return Array.isArray(JSON.parse(answer.body.toString('utf8')));
  } catch {
    return false;
  }
}

/**
 * Finds and turns on one county region's civic sources. Resolves to a summary: { governments, on, noted, legistar }.
 */
async function discoverCounty(region, { now = new Date() } = {}) {
  const sf = finder();
  const sites = governmentSitesIn(region.county_fips).slice(0, MAX_GOVERNMENTS);
  const { checkPlace, placeWordsText } = await sf.regionContext(region);
  const rows = await sf.regionSources(region.region);
  const robotsFor = sf.robotsReader();
  const summary = { governments: sites.length, on: [], noted: [], legistar: [], sites: [] };

  const write = async (candidate, result) => {
    const live = result.status === 'proposed' && alive(result, now);
    if (!live) {
      summary.noted.push({ name: candidate.name, url: result.url || candidate.feed_url || candidate.home_page,
        reason: result.status === 'proposed' ? 'no recent item' : (result.reason || result.status) });
      return;
    }
    const outcome = await sf.writeResult(region.region, rows, { ...candidate, placeWords: placeWordsText }, result, now, {
      decision: {
        tier: 'A', active: true, review_state: 'approved', rights_tier: 'civic_full',
        gates: { rule: 'government_site' }, reason: null,
      },
    });
    if (outcome === 'approved') summary.on.push({ name: candidate.name, url: result.url });
  };

  const one = async (site) => {
    const home = await readPage(site.url, robotsFor);
    const entry = { url: site.url, level: site.level, read: home.status };
    summary.sites.push(entry);
    if (home.status !== 'ok') return;
    const name = governmentName(site, home.html);
    const kind = site.level === 'county' ? 'county_news' : 'city_news';
    entry.civicplus = /\/common\/modules\/|civicplus/i.test(home.html);
    const origin = new URL(home.url).origin;
    if (entry.civicplus) {
      for (const feed of PLATFORM_FEEDS) {
        // Cards read "From City of Ridgefield": each source carries the government's own name.
        const candidate = { kind, name, home_page: '', feed_url: `${origin}${feed.path}`, why: `${name}'s own site` };
        await write(candidate, await sf.checkCandidate(candidate, checkPlace, robotsFor, now));
      }
      const calendarPage = await readPage(`${origin}/iCalendar.aspx`, robotsFor);
      for (const calendar of calendarPage.status === 'ok' ? civicCalendars(calendarPage.html, calendarPage.url) : []) {
        const candidate = {
          kind: 'city_calendar', name, home_page: '', feed_url: calendar.href,
          why: `${name}'s own calendar: ${calendar.text}`.slice(0, 200),
        };
        await write(candidate, await sf.checkCandidate(candidate, checkPlace, robotsFor, now));
      }
    } else {
      const candidate = { kind, name, home_page: home.url, feed_url: '', why: `${name}'s own site` };
      await write(candidate, await sf.checkCandidate(candidate, checkPlace, robotsFor, now));
    }
    // A public meeting system the site links to.
    for (const client of legistarClients(home.html)) {
      if (!(await checkLegistar(client, robotsFor))) continue;
      const record = {
        source_id: `legistar:${client}`,
        source_type: 'legistar',
        url: `${LEGISTAR_API}/${client}`,
        category: 'event',
        display_name: name.slice(0, 80),
        region: region.region,
        active: true,
        priority: 2,
        auto_approved: true,
        review_state: 'approved',
        rights_tier: 'civic_full',
        access: 'free',
        check_note: JSON.stringify({ v: 1, status: 'proposed', checked_at: now.toISOString(), tier: 'A',
          gates: { rule: 'government_site' }, kind: 'city_calendar', home_page: home.url, why: `Linked from ${name}'s own site` }),
      };
      const { error } = await supabaseAdmin.from('seeder_sources')
        .upsert(record, { onConflict: 'source_id,region', ignoreDuplicates: true });
      if (!error) summary.legistar.push(client);
    }
  };

  for (let i = 0; i < sites.length; i += PARALLEL_SITES) {
    await Promise.all(sites.slice(i, i + PARALLEL_SITES).map((site) => one(site).catch((error) => {
      summary.noted.push({ name: site.url, reason: error.message });
    })));
  }

  // The county's record: what was looked at, and when it is due again.
  const county = sites.find((site) => site.level === 'county');
  const { error } = await supabaseAdmin.from('seeder_sources').upsert({
    source_id: `civic_plus:${region.region}`,
    source_type: 'civic_plus',
    url: county?.url || sites[0]?.url || null,
    category: 'community_resource',
    display_name: 'Civic sources (looked for on government sites)',
    region: region.region,
    active: false,
    priority: 4,
    check_note: JSON.stringify({ v: 1, checked_at: now.toISOString(), governments: summary.sites,
      on: summary.on, noted: summary.noted.slice(0, 40), legistar: summary.legistar }),
  }, { onConflict: 'source_id,region' });
  if (error) throw error;
  if (summary.on.length || summary.legistar.length) require('../geoResolver').resetRegionCache();
  logger.info('Around you civic sources', {
    region: region.region, governments: sites.length, on: summary.on.length, noted: summary.noted.length,
    legistar: summary.legistar.length,
  });
  return summary;
}

/**
 * The county regions due for civic discovery (never looked at, or over DUE_DAYS ago), people's places first. Runs at
 * most `limit` of them. Resolves to { ran: [region ids] }.
 */
async function runDue({ limit = 2, now = new Date() } = {}) {
  const { data: regions, error } = await supabaseAdmin.from('seeder_config')
    .select('region, display_name, state, county_fips, county_name, geo_tier, geo_key, metro_code, last_opened_at, created_at')
    .eq('active', true).eq('geo_tier', 'county').not('county_fips', 'is', null)
    .order('last_opened_at', { ascending: false, nullsFirst: false })
    .order('created_at', { ascending: true })
    .limit(1000);
  if (error) throw error;
  if (!regions?.length) return { ran: [] };
  const { data: records, error: recordError } = await supabaseAdmin.from('seeder_sources')
    .select('region, check_note').eq('source_type', 'civic_plus').in('region', regions.map((r) => r.region));
  if (recordError) throw recordError;
  const lastChecked = new Map((records || []).map((row) => {
    let at = NaN;
    try { at = Date.parse(JSON.parse(row.check_note || '{}').checked_at); } catch { /* no note */ }
    return [row.region, at];
  }));
  const due = regions.filter((region) => {
    const at = lastChecked.get(region.region);
    return !Number.isFinite(at) || now - at > DUE_DAYS * DAY_MS;
  }).filter((region) => governmentSitesIn(region.county_fips).length > 0).slice(0, limit);
  const ran = [];
  for (const region of due) {
    try {
      await discoverCounty(region, { now });
      ran.push(region.region);
    } catch (err) {
      logger.warn('Around you civic sources failed for a region', { region: region.region, error: err.message });
    }
  }
  return { ran };
}

module.exports = { discoverCounty, runDue, civicCalendars, legistarClients, governmentName };
