/**
 * Civic sources for a county, found on its governments' and school districts' own sites (Around you Magazine build,
 * December 2, 2026; spec sections 3.2 and 3.5). For each county region the hourly feeds job hands it (two a run, each
 * again after 30 days, new counties first), it reads the county's and its largest incorporated places' official sites
 * as backend/data/localGovernments.json lists them, and its school districts' as the NCES directory lists them
 * (governments.js), and:
 *
 *  - on a CivicPlus / CivicEngage site (most US city and county sites): the platform's own News Flash and Alert
 *    Center feeds (/RSSFeed.aspx?ModID=1&CID=All-newsflash.xml, ModID=63) and the calendars its iCalendar page lists
 *    (/iCalendar.aspx -> /common/modules/iCalendar/iCalendar.aspx?catID=…&feed=calendar), chosen by the calendar's own
 *    name (events, meetings, closures; not permits or staff calendars);
 *  - on any other site: the feeds and calendars its home page names, where most sites keep one (the source finder's
 *    own discovery), and the calendar files (.ics, webcal:) its home page or its own "Calendar"/"Events" page links;
 *  - Legistar: a link from the site to <client>.legistar.com names the government's public meeting system; its
 *    public API (webapi.legistar.com/v1/<client>) becomes a 'legistar' source (feeds/legistar.js reads it).
 *
 * A town's sources go to the town's own region (the place tier: made here when the town has any, with the town's
 * sources moved in from its county's region); a school district named for its town is the town's; the county's
 * sources, and a district serving more than its town, stay with the county. A school district's sources carry the
 * topic 'kids'.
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
const { governmentSitesIn, schoolDistrictsIn } = require('../governments');
const geoResolver = require('../geoResolver');

const MAX_GOVERNMENTS = 8;
const MAX_DISTRICTS = 6;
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

// Links on a page to calendar files: .ics, webcal:, an Events Calendar export. Same site only, at most MAX_CALENDARS.
function calendarFileLinks(html, base) {
  const site = new URL(base).hostname.replace(/^www\./, '');
  const seen = new Set();
  return links(html, base)
    .map((link) => ({ ...link, href: link.href.replace(/^webcal:\/\//i, 'https://') }))
    .filter((link) => /\.ics(\?|$)|[?&](ical|outlook-ical)=1|\/ical\/?(\?|$)|feed=ical/i.test(link.href))
    .filter((link) => { try { return new URL(link.href).hostname.replace(/^www\./, '') === site; } catch { return false; } })
    .filter((link) => !seen.has(link.href) && seen.add(link.href))
    .slice(0, MAX_CALENDARS);
}

// The site's own calendar pages: links on its home page named "Calendar" or "Events", same site, at most 2.
function calendarPages(html, base) {
  const site = new URL(base).hostname.replace(/^www\./, '');
  const seen = new Set();
  return links(html, base)
    .filter((link) => /^(calendars?|events?|event calendar|community calendar|district calendar|school calendars?)$/i.test(link.text))
    .filter((link) => { try { return new URL(link.href).hostname.replace(/^www\./, '') === site; } catch { return false; } })
    .map((link) => link.href)
    .filter((href) => !seen.has(href) && seen.add(href))
    .slice(0, 2);
}

/**
 * Reads one official site (a government's or a school district's) and checks every feed and calendar it offers:
 * { name, home, live: [{ candidate, result }], noted: [...], legistar: [clients], civicplus }.
 */
async function readSite(site, { kind, topic = null, checkPlace, robotsFor, now }) {
  const sf = finder();
  const out = { name: site.name, live: [], noted: [], legistar: [], civicplus: false, read: 'not read' };
  const home = await readPage(site.url, robotsFor);
  out.read = home.status;
  if (home.status !== 'ok') return out;
  const name = site.displayName || governmentName(site, home.html);
  out.name = name;
  out.home = home.url;
  const check = async (candidate) => {
    const result = await sf.checkCandidate(candidate, checkPlace, robotsFor, now);
    if (result.status === 'proposed' && alive(result, now)) out.live.push({ candidate, result });
    else {
      out.noted.push({ name: candidate.name, url: result.url || candidate.feed_url || candidate.home_page,
        reason: result.status === 'proposed' ? 'no recent item' : (result.reason || result.status) });
    }
  };
  out.civicplus = /\/common\/modules\/|civicplus/i.test(home.html);
  const origin = new URL(home.url).origin;
  if (out.civicplus) {
    for (const feed of PLATFORM_FEEDS) {
      // Cards read "From City of Ridgefield": each source carries the government's own name.
      await check({ kind, name, home_page: '', feed_url: `${origin}${feed.path}`, why: `${name}'s own site`, topic });
    }
    const calendarPage = await readPage(`${origin}/iCalendar.aspx`, robotsFor);
    for (const calendar of calendarPage.status === 'ok' ? civicCalendars(calendarPage.html, calendarPage.url) : []) {
      await check({ kind: 'city_calendar', name, home_page: '', feed_url: calendar.href,
        why: `${name}'s own calendar: ${calendar.text}`.slice(0, 200), topic });
    }
  } else {
    await check({ kind, name, home_page: home.url, feed_url: '', why: `${name}'s own site`, topic });
    // Calendar files the site links, on its home page or on its own calendar pages.
    const files = calendarFileLinks(home.html, home.url);
    for (const page of files.length ? [] : calendarPages(home.html, home.url)) {
      const read = await readPage(page, robotsFor);
      if (read.status === 'ok') files.push(...calendarFileLinks(read.html, read.url));
    }
    for (const file of files.slice(0, MAX_CALENDARS)) {
      await check({ kind: 'city_calendar', name, home_page: '', feed_url: file.href,
        why: `${name}'s own calendar${file.text ? `: ${file.text}` : ''}`.slice(0, 200), topic });
    }
  }
  // A public meeting system the site links to.
  for (const client of legistarClients(home.html)) {
    if (await checkLegistar(client, robotsFor)) out.legistar.push(client);
  }
  return out;
}

/**
 * Finds and turns on one county region's civic sources: its governments' (the county's and its largest incorporated
 * places') and its school districts'. A town's own sources go to the town's region (made when the town has any, with
 * any of the town's sources moved in from the county's); the county's, and a district not named for its town, to the
 * county region. Resolves to a summary: { governments, districts, on, noted, legistar, places }.
 */
async function discoverCounty(region, { now = new Date() } = {}) {
  const sf = finder();
  const provisioning = require('../../seederProvisioningService');
  const sites = governmentSitesIn(region.county_fips).slice(0, MAX_GOVERNMENTS);
  const schools = schoolDistrictsIn(region.county_fips).slice(0, MAX_DISTRICTS);
  const { checkPlace } = await sf.regionContext(region);
  const robotsFor = sf.robotsReader();
  const summary = { governments: sites.length, districts: schools.length, on: [], noted: [], legistar: [], places: [], sites: [] };
  const rowsOf = new Map();
  const rowsFor = async (regionId) => {
    if (!rowsOf.has(regionId)) rowsOf.set(regionId, await sf.regionSources(regionId));
    return rowsOf.get(regionId);
  };
  const touched = new Set();

  // Where a site's sources go: its town's region for a town's government, or a district named for its town.
  const targetOf = async (site, read) => {
    if (!site.geoid || !read.live.length) return region;
    const place = await provisioning.ensurePlaceRegion(site.geoid);
    if (!place) return region;
    if (!summary.places.includes(place.region)) summary.places.push(place.region);
    const hosts = [site.url, read.home].map((url) => { try { return new URL(url).hostname; } catch { return null; } }).filter(Boolean);
    await provisioning.moveSourcesToPlace(place, region.region, hosts);
    rowsOf.delete(place.region);
    rowsOf.delete(region.region);
    return place;
  };

  const write = async (target, read) => {
    const rows = await rowsFor(target.region);
    for (const { candidate, result } of read.live) {
      const outcome = await sf.writeResult(target.region, rows, { ...candidate, placeWords: target.display_name }, result, now, {
        decision: {
          tier: 'A', active: true, review_state: 'approved', rights_tier: 'civic_full',
          gates: { rule: 'government_site' }, reason: null,
        },
      });
      if (outcome === 'approved') {
        summary.on.push({ name: candidate.name, url: result.url, region: target.region });
        touched.add(target.region);
      }
    }
    for (const client of read.legistar) {
      const record = {
        source_id: `legistar:${client}`, source_type: 'legistar', url: `${LEGISTAR_API}/${client}`, category: 'event',
        display_name: read.name.slice(0, 80), region: target.region, active: true, priority: 2, auto_approved: true,
        review_state: 'approved', rights_tier: 'civic_full', access: 'free',
        check_note: JSON.stringify({ v: 1, status: 'proposed', checked_at: now.toISOString(), tier: 'A',
          gates: { rule: 'government_site' }, kind: 'city_calendar', home_page: read.home, why: `Linked from ${read.name}'s own site` }),
      };
      const { error } = await supabaseAdmin.from('seeder_sources').upsert(record, { onConflict: 'source_id,region', ignoreDuplicates: true });
      if (!error) { summary.legistar.push(client); touched.add(target.region); }
    }
    summary.noted.push(...read.noted);
  };

  const plans = [
    ...sites.map((site) => ({
      site: { ...site, geoid: site.level === 'place' ? site.geoid : null },
      kind: site.level === 'county' ? 'county_news' : 'city_news', topic: null,
    })),
    ...schools.map((district) => {
      // A district named for its town ("Washougal School District") is the town's; another one serves the county.
      const town = district.geoid ? geoResolver.placeInfo(district.geoid) : null;
      const named = town?.incorporated && new RegExp(`\\b${town.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(district.name);
      return {
        site: { url: district.url, level: 'district', name: district.name, displayName: district.name, geoid: named ? district.geoid : null },
        kind: 'school_district', topic: 'kids',
      };
    }),
  ];
  const one = async ({ site, kind, topic }) => {
    const read = await readSite(site, { kind, topic, checkPlace, robotsFor, now });
    summary.sites.push({ url: site.url, level: site.level, read: read.read, civicplus: read.civicplus });
    await write(await targetOf(site, read), read);
  };
  for (let i = 0; i < plans.length; i += PARALLEL_SITES) {
    await Promise.all(plans.slice(i, i + PARALLEL_SITES).map((plan) => one(plan).catch((error) => {
      summary.noted.push({ name: plan.site.url, reason: error.message });
    })));
  }

  // The county's record: what was looked at, and when it is due again.
  const county = sites.find((site) => site.level === 'county');
  const { error } = await supabaseAdmin.from('seeder_sources').upsert({
    source_id: `civic_plus:${region.region}`,
    source_type: 'civic_plus',
    url: county?.url || sites[0]?.url || schools[0]?.url || null,
    category: 'community_resource',
    display_name: 'Civic sources (looked for on government and school sites)',
    region: region.region,
    active: false,
    priority: 4,
    check_note: JSON.stringify({ v: 1, checked_at: now.toISOString(), governments: summary.sites,
      on: summary.on, noted: summary.noted.slice(0, 60), legistar: summary.legistar, places: summary.places }),
  }, { onConflict: 'source_id,region' });
  if (error) throw error;
  if (touched.size) await geoResolver.touchRegions([...touched]);
  logger.info('Around you civic sources', {
    region: region.region, governments: sites.length, districts: schools.length, on: summary.on.length,
    noted: summary.noted.length, legistar: summary.legistar.length, places: summary.places.length,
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
  // Counties never looked at first (a person just arrived there), newest first; then the stale ones people read most.
  const never = (region) => !Number.isFinite(lastChecked.get(region.region));
  const due = regions.filter((region) => never(region) || now - lastChecked.get(region.region) > DUE_DAYS * DAY_MS)
    .sort((a, b) => (never(b) - never(a))
      || (never(a) ? String(b.created_at).localeCompare(String(a.created_at)) : 0))
    .filter((region) => governmentSitesIn(region.county_fips).length + schoolDistrictsIn(region.county_fips).length > 0)
    .slice(0, limit);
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
