/**
 * Around you's page rules (AROUNDFEEDS piece 2, November 24, 2026): which queue rows make which section, in what
 * order, and the On watch card for a quiet place. Pure: the service (services/aroundYouService.js) reads the rows,
 * the sources and the regions, and makes the posts.
 *
 * Sections, in the order they show: Alerts · Roads · Headlines · Events · Around town · Across <State> · This season ·
 * On this day · On watch. ("More" holds the topic feeds' stories and "Weather" the forecast offices' discussions; neither
 * shows on the first page, so the apps from before the magazine never see them.) Each item also
 * gets its topics (services/aroundYou/topics.js). `hours` is how long an item stays after the fetcher or the feeds job last saw it; a source's
 * own `keep_hours` replaces it (a weekly paper keeps its stories 168 hours).
 */

const { stateName } = require('../../utils/usState');
const { roadAgency } = require('./feeds/roadwork');
const { termsForbid, TERMS_FORBID } = require('./stateOutlets');
const { topicsOf, leftOutByTags, STORY_SECTIONS } = require('./topics');

const HOUR_MS = 3_600_000;
const MAX_TITLE_LENGTH = 180;
const MAX_SUMMARY_LENGTH = 220;
// No outlet fills a section while another has something to show.
const MAX_PER_OUTLET = 5;
// Google's news search is not a source for this page (founder's choice of the everywhere layer, 2026-11-24): it lists
// pages that are not local stories and its feed is for personal readers. Its rows stay off every section; turn this
// on to bring them back.
const GOOGLE_NEWS_ON_PAGE = false;
// A calendar event leaves the page soon after it starts: the feeds job refreshes upcoming events every hour.
const CALENDAR_KEEP_HOURS = 3;
// On watch shows when these sections hold this many rows or fewer between them.
const QUIET_SECTIONS = ['alerts', 'roads', 'headlines', 'events'];
const QUIET_AT_MOST = 2;
// The feeds job's rows (services/aroundYou/feeds/): not news, so the news word lists never run on them ("Dead Horse
// Fire", "Flu shot clinic"), and their own body line shows under the title as an outlet's summary does.
const FEED_KINDS = new Set(['wildfire', 'fema', 'roadwork', 'ical', 'legistar', 'recalls', 'rivers', 'forecast']);
const BODY_LINE_KINDS = new Set(['rss', 'wildfire', 'fema', 'roadwork', 'recalls', 'rivers', 'forecast']);
// How long a feeds-job row stays after the job last saw it, where its section's own time is too long: a river gauge's
// row is seen every hour while the river is high, so one the job no longer sees is a river that dropped.
const FEED_KEEP_HOURS = { rivers: 6 };
// Rows that may share a link and still be different things: road projects share their state's map, a calendar's
// events without their own page share the calendar's site, every FDA recall links to the FDA's one recalls page.
const OWN_LINK_KINDS = new Set(['roadwork', 'ical', 'wildfire', 'recalls']);

const SECTIONS = [
  { id: 'alerts', title: 'Alerts', hours: 48, max: 4,
    takes: (row) => row.category === 'earthquake'
      || (row.category === 'safety' && ['wildfire', 'fema', 'usgs_earthquakes', 'recalls', 'rivers'].includes(row.kind)) },
  { id: 'roads', title: 'Roads', hours: 48, max: 4, takes: (row) => row.kind === 'roadwork' },
  // The forecast office's discussion of the coming weather (one a day per office, rewritten as the office issues new
  // ones): a story of its own in the magazine's Roads & weather, never on the first page.
  { id: 'weather', title: 'Weather', hours: 30, max: 0, takes: (row) => row.category === 'weather' && row.kind === 'forecast' },
  { id: 'headlines', title: 'Headlines', hours: 48, max: 8,
    takes: (row) => row.category === 'local_news' && !row.stateOutlet && !row.topicFeed },
  { id: 'events', title: 'Events', hours: 72, max: 5, takes: (row) => row.category === 'event' },
  { id: 'around_town', title: 'Around town', hours: 168, max: 4,
    takes: (row) => row.category === 'community_resource' && row.kind !== 'roadwork' && !row.topicFeed },
  // A source about one thing (an outlet's sports feed, a school district's news): its stories are in that topic's
  // list and under Earlier, never on the first page, so prep scores don't take a headline's place.
  { id: 'more', title: 'More', hours: 72, max: 0,
    takes: (row) => row.topicFeed && ['local_news', 'community_resource'].includes(row.category) },
  { id: 'across_state', title: 'Across', hours: 72, max: 3, takes: (row) => row.stateOutlet },
  { id: 'season', title: 'This season', hours: 168, max: 1, takes: (row) => row.category === 'seasonal' },
  { id: 'history', title: 'On this day', hours: 24, max: 1, takes: (row) => row.category === 'history' },
];
// 'weather' is read for the forecast offices' discussions only (the Weather section takes nothing else).
const CATEGORIES = ['earthquake', 'safety', 'community_resource', 'local_news', 'event', 'seasonal', 'history', 'weather'];
const LONGEST_HOURS = 168;

// Calm editorial policy (AYM, December 2, 2026; founder decisions 4 and 5): local crime and public safety, and local and
// state politics, are news here, written calmly (a story is marked sensitive where someone is hurt; people can mute
// both topics). Still left out, by whole words in the headline: obituaries, graphic detail, sex crimes, and national
// partisan fights with no local or state angle. Letters, opinion and legal notices are left out below. The fetcher's
// own filter (pantopus-seeder relevance_filter.py) keeps such items out of the Pulse poster's queue
// ('around_you_only').
const LEFT_OUT = new RegExp(`\\b(${[
  'obituar(y|ies)', 'death notices?', 'passed away', 'in memoriam',
  'decapitat\\w*', 'dismember\\w*', 'mutilat\\w*', 'gruesome', 'grisly', 'graphic (video|images?|footage|photos?)',
  'rape', 'raped', 'raping', 'sexual (assault|abuse)', 'sexually (assaulted|abused)', 'sex abuse',
  'child pornography', 'child sex', 'molested', 'molestation', 'sexualized', 'sex offenders?', 'predators?',
  'trafficking',
].join('|')})\\b`, 'i');
// A national fight: these names and bodies in a headline with nothing local or state-level beside them.
const NATIONAL = /\b(trump|biden|maga|gop|white house|congress(ional)?|u\.?s\.? (senate|house)|supreme court|impeach\w*|schumer|mcconnell|jeffries|pelosi)\b/i;
const LOCAL_ANGLE = /\b(count(y|ies)|cit(y|ies)|towns?|councils?|commission(ers?)?|mayors?|school boards?|school districts?|legislature|legislators?|lawmakers?|governor|gov\.|ballot|measures?|levy|levies|sheriff|police|port of)\b/i;
// Letters and opinion pieces are not news about the place; nor are a paper's legal notices.
const OPINION = /^\s*(letters?|opinion|commentary|editorial|column|poll|pov|viewpoints?|op-?ed|guest (column|opinion|commentary|view)|my turn|other views?|in my opinion|perspective)\s*:/i;
const NOTICE = /\b(notice to creditors|probate notice|summons by publication|trustee'?s sale|notice of trustee)\b/i;
// An official's own column: a governor's or a mayor's monthly letter in first person ("Governor's Message",
// "Message from the Mayor") is opinion, however the office files it.
const COLUMN = /\b(governor|mayor|county executive|superintendent|commissioner|chair)['’]?s (monthly )?(message|letter|column|corner)\b|\b(message|letter) from the (governor|mayor|county executive|superintendent|chair)\b/i;
// A topic feed mixes in wire stories; its story waits this long for the outlet's own labels (the hourly job reads
// them), which say whether it is local. A feed without labels shows after the wait.
const TOPIC_FEED_WAIT_MS = 90 * 60_000;
// Across <State>: only a state outlet's stories about what touches a home. A word list, no model; phrases rather than
// bare words that also mean something else ("fires an agency head", "graduation rates").
const HOME_WORDS = new RegExp(`\\b(${[
  'property taxe?s?', 'tax(es)? on (homes?|property)', 'levy', 'levies', 'insurance', 'insurers?', 'premiums?',
  'housing', 'homeowners?', 'home (prices?|values?|insurance|sales|buyers?|loans?)', 'rent', 'rents', 'renters?',
  'tenants?', 'landlords?', 'eviction', 'evictions', 'mortgages?', 'utility', 'utilities',
  '(utility|power|water|electric(ity)?|insurance|mortgage|sewer) (rates?|bills?)', 'rate (increases?|hikes?)',
  'roads?', 'highways?', 'tolls?', 'transportation', 'gas tax', 'schools?', 'school districts?', 'wildfires?',
  'fire season', 'burn bans?', 'floods?', 'flooding', 'drought', 'storms?',
].join('|')})\\b`, 'i');

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', hellip: '…', rsquo: '’', lsquo: '‘', ldquo: '“', rdquo: '”', mdash: '—', ndash: '–' };
function plainText(value) {
  return String(value || '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code) => String.fromCodePoint(parseInt(code, 16)))
    .replace(/&([a-z]+);/gi, (match, name) => ENTITIES[name.toLowerCase()] ?? match)
    .replace(/\s+/g, ' ')
    .trim();
}

function escapeRegExp(text) {
  return String(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// The outlet's headline. Google News ends a title with " - Outlet"; the fetcher removes most of those, and what it
// leaves (a lower-case site name) goes here, since the outlet shows on its own line. A page's row cuts a very long one;
// `whole` keeps all of it (the magazine's story headline never trails off).
function headline(row, outlet, { whole = false } = {}) {
  let text = plainText(row.raw_title);
  if (outlet) text = text.replace(new RegExp(`\\s+[-–—|]\\s+${escapeRegExp(outlet)}$`, 'i'), '').trim();
  // An office's label on its own title ("News Release: Waiāhole Elementary School Teacher Receives …") is not its
  // headline.
  text = text.replace(/^\s*((news|press|media) release|for immediate release)\s*[:–—-]\s*/i, '').trim() || text;
  if (whole) return text;
  return text.length > MAX_TITLE_LENGTH ? `${text.slice(0, MAX_TITLE_LENGTH - 1).trimEnd()}…` : text;
}

// The outlet's own summary of a feed story, as plain text, at most 220 characters cut at a word. Feeds' boilerplate
// ("The post … appeared first on …", "Continue reading") is left out, and a summary that only repeats the headline
// is no summary.
function outletSummary(row, title) {
  let text = plainText(row.raw_body)
    .replace(/\s*The post .{1,300}? appeared first on .{1,120}?\.?\s*$/i, '')
    .replace(/\s*(continue reading|read more|read the full story)\b.*$/i, '')
    .replace(/\s*\[(…|\.\.\.)\]\s*$/, '')
    .trim();
  if (!text || text.length < 25) return null;
  const bare = (value) => value.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  // A headline the feed cut ("… for the Hill Country, I-35 corridor, and Coa…") that the summary goes on to repeat:
  // the summary starts after the sentence the cut was in, never in the middle of a word.
  const titleCut = /(…|\.\.\.)$/.test(title);
  const head = title.replace(/\s*(…|\.\.\.)$/, '');
  if (head && bare(text).startsWith(bare(head))) {
    let rest = text.slice(head.length);
    if (titleCut) rest = rest.replace(/^.*?[.!?](\s+|$)/, '');
    text = rest.replace(/^[\s.:–—-]+/, '');
    if (text.length < 25) return null;
  }
  if (text.length <= MAX_SUMMARY_LENGTH) return text;
  const cut = text.slice(0, MAX_SUMMARY_LENGTH - 1);
  const atWord = cut.slice(0, Math.max(cut.lastIndexOf(' '), 120)).replace(/[\s,;:.–—-]+$/, '');
  return `${atWord}…`;
}

// Only a web link leaves this service.
function webLink(value) {
  try {
    const url = new URL(String(value || ''));
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.toString() : null;
  } catch {
    return null;
  }
}

function hostName(link) {
  if (!link) return null;
  return new URL(link).hostname.replace(/^www\./, '') || null;
}

/**
 * A source whose items leave the page, every list and every story until a person approves it again: one readers'
 * reports quarantined (AYM-SOURCES' sourceHealth: active false, review_state 'quarantined'), or one paused because its
 * site's own terms forbid what Pantopus does with a feed (active false, review_state 'paused', health.paused_by
 * 'terms' in its check note; any paused row on a site stateOutlets' TERMS_FORBID names). A source paused for going
 * quiet or failing keeps what it fetched before.
 */
function leftOutSource(source) {
  if (!source || source.active !== false) return false;
  if (source.review_state === 'quarantined') return true;
  return source.review_state === 'paused' && (pausedByTerms(source.check_note) || Boolean(termsForbid(source.url)));
}

// Whether an item's own link is on a site whose terms forbid our use (stateOutlets' TERMS_FORBID): a quick test of the
// text first, so a page's hundreds of links are not each parsed.
const FORBIDDEN_LINK = new RegExp(Object.keys(TERMS_FORBID).map((site) => site.replace(/\./g, '\\.')).join('|'), 'i');
function forbiddenLink(link) {
  return Boolean(link) && FORBIDDEN_LINK.test(String(link)) && Boolean(termsForbid(link));
}

// Events soonest first, the ones already under way after the new listings.
function eventOrder(a, b) {
  return (Number(Boolean(a._underWay)) - Number(Boolean(b._underWay))) || (a._starts - b._starts) || (a._order - b._order);
}

// Whether a source row's check note (JSON text) says its site's own terms paused it.
function pausedByTerms(note) {
  if (!note) return false;
  try {
    return (typeof note === 'string' ? JSON.parse(note) : note)?.health?.paused_by === 'terms';
  } catch {
    return false;
  }
}

// The kind of source a row came from: 'rss', 'google_news', 'wildfire', 'roadwork', 'ical', …
function kindOf(row) {
  return String(row.source || '').split(':')[0];
}

// A forecast discussion's office and when it was issued, from the credit the feeds job ends its text with:
// "… (National Weather Service Portland OR, forecast discussion of 340 PM PST Wed Dec 2 2026.)" → { office:
// "National Weather Service Portland, OR", issued: "340 PM PST Wed Dec 2 2026", at: the credit's index }, or null.
function forecastCredit(text) {
  const plain = plainText(text);
  const match = /\s*\((National Weather Service [^()]*?)(?:,\s*forecast discussion(?: of ([^()]+?))?)?\.?\)\s*$/.exec(plain);
  if (!match) return null;
  // "Portland OR" → "Portland, OR"; "Austin/San Antonio TX" → "Austin/San Antonio, TX".
  const office = match[1].replace(/\s+/g, ' ').trim().replace(/^(National Weather Service .*\S),?\s+([A-Z]{2})$/, '$1, $2');
  return { office, issued: match[2] ? match[2].trim() : null, at: match.index, text: plain };
}

function forecastOffice(text) {
  return forecastCredit(text)?.office || null;
}

// Who published it. Google News names the outlet in its summary (<font>Outlet</font>); a feed's items carry the feed's
// own name; anything else is named for the site its link opens.
function outletName(row, link, source) {
  const kind = kindOf(row);
  if (kind === 'google_news') {
    const named = /<font[^>]*>([^<]{2,80})<\/font>/i.exec(row.raw_body || '');
    return (named && plainText(named[1])) || 'Google News';
  }
  if (kind === 'seasonal') return 'Pantopus';
  if (kind === 'on_this_day') return 'Wikipedia';
  if (kind === 'usgs_earthquakes') return 'USGS';
  // A fire's link opens its InciWeb page or the AirNow Fire and Smoke Map; the body says who reported the numbers.
  if (kind === 'wildfire') return /(^|\.)inciweb\.wildfire\.gov$/.test(hostName(link) || '') ? 'InciWeb' : 'AirNow Fire and Smoke Map';
  if (kind === 'fema') return 'FEMA';
  if (kind === 'roadwork') return roadAgency(row.source);
  // River gauges: the National Water Prediction Service's page for the gauge (readings mostly by the USGS).
  if (kind === 'rivers') return 'National Water Prediction Service';
  // A forecast discussion names its office at the end: "(National Weather Service Portland OR, forecast discussion …)".
  if (kind === 'forecast') return forecastOffice(row.raw_body) || 'National Weather Service';
  // A calendar whose source row this read doesn't hold (it moved to a town's region) is named by its own body:
  // "At <place>. From City of Battle Ground."
  if (kind === 'ical' && !source?.display_name) {
    // The first paragraph: a second one is the event's own description.
    const from = /\bFrom ([^.]{2,80})\.\s*$/.exec(plainText(String(row.raw_body || '').split(/\n\s*\n/)[0]))?.[1];
    if (from) return from.trim();
  }
  // A GDELT row is an article found for the metro: its outlet is the article's own site, not the finder's name. The
  // feeds job names it at the end of the row ("From St. Louis Post-Dispatch."), else its domain.
  if (kind === 'gdelt') return /\bFrom (.{2,80}?)\.\s*$/.exec(plainText(row.raw_body || ''))?.[1]?.trim() || hostName(link) || null;
  return source?.display_name || hostName(link) || null;
}

function titleKey(title) {
  return title.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

// The words that say a story is about this region: its city and its county.
function placeWords(region) {
  const city = String(region?.display_name || '').split(',')[0].replace(/\s+metro$/i, '').trim();
  const county = String(region?.county_name || '').trim();
  return [...new Set([city, county, county.replace(/\s+county$/i, ' County')].filter((word) => word.length >= 3))]
    .map((word) => new RegExp(`\\b${escapeRegExp(word)}\\b`, 'i'));
}

function dayIn(at, timeZone) {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: timeZone || 'America/Los_Angeles' }).format(new Date(at));
  } catch {
    return new Date(at).toISOString().slice(0, 10);
  }
}

/**
 * The sections for a page. `rows` come in the order they should show (the nearest region's first, newest first within
 * a region); `sources` maps a source id to its seeder_sources row (display_name, keep_hours, access, source_type,
 * topic); `regions` are the page's regions, nearest first. `everything` lifts the sections' sizes and the outlets'
 * shares: every item the rules let through, for the lists behind the first page (a topic's list, Earlier). `anyAge`
 * also lifts how long a story stays, and returns only the sections that hold stories: what the history keeps.
 * `echoes` keeps a second outlet's identical headline (the clusterer files it as another source of the same story);
 * `stateNews` keeps every story the state outlet runs in Across <State>, not only those about homes.
 */
function buildSections(rows, sources, regions = [], now = Date.now(), { everything = false, anyAge = false, echoes = false, stateNews = false } = {}) {
  const regionIndex = new Map(regions.map((region, index) => [region.region, index]));
  const regionById = new Map(regions.map((region) => [region.region, region]));
  const words = new Map(regions.map((region) => [region.region, placeWords(region)]));
  const nearest = regions[0];
  // Across <State> reads the nearest region's own state outlet; no state outlet's story is a local headline.
  const nearestOutlet = nearest?.state ? `rss:state_${nearest.state.toLowerCase()}` : null;
  const seen = new Set();
  const sections = [];
  const forbidden = new Set(rows.filter((row) => forbiddenLink(row.source_url)).map((row) => row.id));
  // The outlets that label their stories (the hourly job found labels for at least one of these rows).
  const labelled = new Set(rows.filter((row) => Array.isArray(row.outlet_tags) && row.outlet_tags.length)
    .map((row) => row.source));
  for (const spec of SECTIONS) {
    if (anyAge && !STORY_SECTIONS.has(spec.id)) continue;
    const candidates = [];
    const taken = new Set();
    for (const row of rows) {
      const kind = kindOf(row);
      const source = sources.get(row.source);
      if (kind === 'google_news' && !GOOGLE_NEWS_ON_PAGE) continue;
      // Readers' reports quarantined the source, or its site's own terms paused it: its items wait for a person's review.
      if (leftOutSource(source)) continue;
      // An item whose own link is on a site whose terms forbid our use (a GDELT row pointing at it) is never shown.
      if (forbidden.has(row.id)) continue;
      const facts = {
        category: row.category,
        kind,
        stateOutlet: String(row.source || '').startsWith('rss:state_'),
        topicFeed: Boolean(source?.topic) && kind === 'rss',
      };
      if (spec.id === 'across_state' && row.source !== nearestOutlet) continue;
      if (!spec.takes(facts)) continue;
      const seenAt = Date.parse(row.fetched_at);
      const keepHours = Number(source?.keep_hours) > 0 ? Number(source.keep_hours)
        : (kind === 'ical' ? CALENDAR_KEEP_HOURS : (FEED_KEEP_HOURS[kind] || spec.hours));
      if (!Number.isFinite(seenAt) || (!anyAge && now - seenAt > keepHours * HOUR_MS)) continue;
      if (facts.topicFeed && !Array.isArray(row.outlet_tags) && now - seenAt < TOPIC_FEED_WAIT_MS) continue;
      // An outlet that labels its stories, and a story of its the job looked for and found no labels for: the
      // outlet's local feed doesn't list it (a wire story from before the feed was narrowed, a story it withdrew).
      if (labelled.has(row.source) && Array.isArray(row.outlet_tags) && !row.outlet_tags.length) continue;
      const link = webLink(row.source_url);
      // A headline with nowhere to read it is left out; a seasonal tip is its own text.
      if (!link && row.category !== 'seasonal') continue;
      const outlet = outletName(row, link, source);
      const title = headline(row, outlet);
      if (!title || (!FEED_KINDS.has(kind) && (LEFT_OUT.test(title) || OPINION.test(title) || COLUMN.test(title) || NOTICE.test(title)
        || (NATIONAL.test(title) && !LOCAL_ANGLE.test(title)
          && !(words.get(row.region) || []).some((word) => word.test(title)))))) continue;
      // The outlet's own labels for the story (a notice, an obituary, a wire story from elsewhere).
      if (!FEED_KINDS.has(kind) && leftOutByTags(row.outlet_tags, words.get(row.region))) continue;
      // `stateNews` (the magazine's stories): every story the state outlet runs; the first page keeps to homes.
      if (spec.id === 'across_state' && !stateNews && !HOME_WORDS.test(title)) continue;
      // `echoes` (the story clusterer's read, AYM): two outlets' identical headlines are two sources of one story, so only
      // the same outlet's repeat of a headline is left out.
      const key = echoes ? `${titleKey(title)}|${row.source}` : titleKey(title);
      // A story is one link; road projects, fires and calendar events can share one, so they are told apart by title.
      const linkKey = OWN_LINK_KINDS.has(kind) ? null : link;
      if (seen.has(key) || taken.has(key) || (linkKey && (seen.has(linkKey) || taken.has(linkKey)))) continue;
      taken.add(key);
      if (linkKey) taken.add(linkKey);
      const summary = BODY_LINE_KINDS.has(kind) ? outletSummary(row, title) : null;
      const subscription = String(source?.access || '').toLowerCase() === 'subscription';
      const region = regionById.get(row.region);
      const ownTown = (words.get(row.region) || []).some((word) => word.test(title) || (summary && word.test(summary)));
      candidates.push({
        id: row.id,
        title,
        source: outlet && subscription ? `${outlet} (subscription)` : outlet,
        url: link,
        seen_at: new Date(Date.parse(row.created_at) || seenAt).toISOString(),
        ...(summary ? { summary } : {}),
        _topics: topicsOf({
          sectionId: spec.id, kind, sourceTopic: source?.topic, tags: row.outlet_tags, title,
        }),
        _story: STORY_SECTIONS.has(spec.id),
        // The source's own topic (a school district's feeds carry 'kids'): Today's brief reads the districts' stories.
        _sourceTopic: source?.topic || null,
        _key: key,
        _link: linkKey,
        _kind: kind,
        _outlet: outlet,
        // The whole headline, for the magazine's story (the row's `title` is cut past 180 characters).
        _title: title.endsWith('…') ? headline(row, outlet, { whole: true }) : title,
        _region: regionIndex.get(row.region) ?? 0,
        _own: ownTown,
        _day: dayIn(Date.parse(row.created_at) || seenAt, region?.timezone),
        _free: !subscription,
        // The feeds job's priority: 1 for what is most this place's (a recall naming its state, a river flooding now).
        _priority: Number(row.source_priority) || 2,
        _starts: Date.parse(row.scheduled_for) || Infinity,
        // A multi-day event already under way (its calendar row says "Through <day>") comes after the new listings.
        _underWay: kind === 'ical' && Date.parse(row.scheduled_for) < now - CALENDAR_KEEP_HOURS * HOUR_MS,
        _order: candidates.length,
      });
    }
    // Headlines: the newest day first (the day a story was first seen, in the region's time); within a day, the
    // region's own town first, then free outlets before subscription ones; otherwise the order the rows came in.
    // Own town ranks only within a day: for a county region nearly every story names the county, and ranked above the
    // day it held week-old stories over the day's news (December 2, 2026).
    if (spec.id === 'headlines') {
      candidates.sort((a, b) => (a._region - b._region)
        || (a._day === b._day ? 0 : (a._day < b._day ? 1 : -1)) || (Number(b._own) - Number(a._own))
        || (Number(b._free) - Number(a._free)) || (a._order - b._order));
    }
    // Events: soonest first (a calendar row carries its start in scheduled_for); others keep the order they came in.
    if (spec.id === 'events') candidates.sort(eventOrder);
    // Alerts: the nearest region's first, and within it what the feeds job marked most this place's (a recall naming
    // its state before a nationwide one), then newest first.
    if (spec.id === 'alerts') candidates.sort((a, b) => (a._region - b._region) || (a._priority - b._priority) || (a._order - b._order));
    // First what fits with each outlet held to its share, then the rest in order if there is room. In Headlines and
    // Events each of the nearest region's outlets (calendars) gets an equal share first, so a weekly paper's story is
    // not pushed off by a daily's newer ones, nor a small calendar's event by a library's many.
    const max = everything ? Infinity : spec.max;
    let share = everything ? Infinity : MAX_PER_OUTLET;
    const fair = !everything && (spec.id === 'headlines' || spec.id === 'events');
    if (fair) {
      const nearOutlets = new Set(candidates.filter((item) => item._region === 0).map((item) => item._outlet));
      if (nearOutlets.size) share = Math.min(MAX_PER_OUTLET, Math.max(1, Math.ceil(max / nearOutlets.size)));
    }
    const perOutlet = new Map();
    const items = [];
    const held = [];
    for (const item of candidates) {
      const count = perOutlet.get(item._outlet) || 0;
      const firstPass = !fair || item._region === 0;
      if (firstPass && count < share && items.length < max) {
        perOutlet.set(item._outlet, count + 1);
        items.push(item);
      } else {
        held.push(item);
      }
    }
    items.push(...held.slice(0, Math.max(max - items.length, 0)));
    if (spec.id === 'events') items.sort(eventOrder);
    for (const item of items) {
      seen.add(item._key);
      if (item._link) seen.add(item._link);
    }
    if (!items.length) continue;
    const title = spec.id === 'across_state'
      ? `Across ${stateName(nearest?.state) || 'the state'}` : spec.title;
    sections.push({ id: spec.id, title, items });
  }
  return sections;
}

// "weather alerts, wildfire within 50 miles and earthquakes" style list of what was really checked for a region.
function checkedList(region, sources, checked) {
  const has = (type) => [...sources.values()].some((source) => source.region === region.region
    && source.source_type === type && source.active !== false);
  const facts = checked?.regions?.[region.region] || {};
  return [
    has('nws_alerts') && 'weather alerts',
    facts.wildfire && 'wildfire within 50 miles',
    has('usgs_earthquakes') && 'earthquakes',
    facts.fema && 'federal disaster notices',
    facts.roads && 'state road projects',
    facts.rivers && 'river gauges',
  ].filter(Boolean);
}

/**
 * The On watch card: one a day for the nearest region, only when Alerts, Roads, Headlines and Events hold two rows or
 * fewer between them, listing only what was really checked there. No link.
 */
function onWatch(sections, regions, sources, checked, now = Date.now()) {
  // Stamped with the feeds job's last check (it runs hourly), so the card reads "checked … ago", not hours old.
  const checkedAt = Date.parse(checked?.at);
  const stamp = Number.isFinite(checkedAt) && checkedAt <= now ? checkedAt : now;
  const region = regions[0];
  if (!region) return null;
  // A recall reaches every place in its state (most are sold online): it says nothing about this place being busy.
  const busy = sections.filter((section) => QUIET_SECTIONS.includes(section.id))
    .reduce((count, section) => count + section.items.filter((item) => item._kind !== 'recalls').length, 0);
  if (busy > QUIET_AT_MOST) return null;
  const list = checkedList(region, sources, checked);
  if (!list.length) return null;
  const city = String(region.display_name || '').split(',')[0].replace(/\s+metro$/i, '').trim() || 'here';
  const day = dayIn(now, region.timezone);
  return {
    id: 'on_watch',
    title: 'On watch',
    items: [{
      id: `on_watch:${region.region}:${day}`,
      title: `Nothing to report around ${city} today. Checked: ${list.join(', ')}.`,
      source: 'Pantopus',
      url: null,
      seen_at: new Date(stamp).toISOString(),
      _kind: 'on_watch',
      _region: 0,
    }],
  };
}

// Items as the apps receive them: no internal fields.
function publicItem(item) {
  return Object.fromEntries(Object.entries(item).filter(([key]) => !key.startsWith('_')));
}

module.exports = {
  leftOutSource,
  pausedByTerms,
  forbiddenLink,
  SECTIONS,
  CATEGORIES,
  LONGEST_HOURS,
  GOOGLE_NEWS_ON_PAGE,
  buildSections,
  onWatch,
  outletSummary,
  publicItem,
  kindOf,
  forecastCredit,
  plainText,
  webLink,
  HOME_WORDS,
};
