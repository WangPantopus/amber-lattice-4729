/**
 * Around you's story clusterer (AYM, December 2, 2026). The fetcher keeps every outlet's item about an event
 * (seeder_content_queue); this puts the items about one event into one story (around_you_stories), with every outlet's
 * item kept as one of its sources (around_you_story_sources, which outlive the queue's purges):
 *
 * - Items are filed by place: a state outlet's (rss:state_xx) under its state ('state:WA'), every other under its
 *   region's geo_key (a legacy region without one under 'region:<id>').
 * - An item joins a story when its headline (and, for a close call, the outlet's summary) is about the same event as
 *   one of the story's items within 72 hours (services/aroundYou/storyMatch.js). A later item that updates a story
 *   within 7 days joins it too, under a stricter test, and adds a dated entry to its living timeline.
 * - A town's, its county's and its metro area's stories are one family (their readers read all three): an item may
 *   join a story of a wider or a narrower tier of its own (under the stricter test), never another town's or county's.
 *   A story that a wider tier's item joins moves up to that tier, where its readers see it too (its id, slug, post and
 *   thread stay).
 * - The same item seen again (a source moved from a county to its town, an outlet fetched for two regions) is known
 *   by its key across the family: an event by its link, start and title, a road project by its source and title, an
 *   article by its link (by link and headline when the link is only a site's front page).
 * - A story keeps one anchor Post: the curator post of its earliest item (aroundYouService's postIdFor), so its
 *   reactions, replies and saves stay with it. An item whose post isn't made yet waits for the next pass.
 * - A calendar event is a story of its own (one per listing), ready at once: its brief is the listing's facts.
 * - A forecast office's discussion of the weather is a story of its own, one a day per office (a county and its metro
 *   area share it), ready at once in the office's own words (public record).
 * - A listing's, a road project's and a forecast's story follow their rows: when the feeds job rewrites a row (the
 *   listing's place came in, the project's dates moved, the office issued a new discussion), the story says it too.
 * - A story that gains a source is marked for a new brief (brief_status 'pending'); its id, slug, post and thread stay.
 *
 * Runs where the posts are made: on a page build (services/aroundYouService.js readPage) and in the hourly history
 * pass (archivePass). Only items not yet clustered are looked at, so a quiet hour costs nothing. No model.
 */

const { createHash } = require('crypto');
const { DateTime } = require('luxon');
const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const { featuresOf, weightsOf, sameEvent } = require('./storyMatch');
const { storyTopicsOf, capTopics } = require('./topics');
const { kindOf, webLink, plainText, forecastCredit } = require('./sections');
const { STATE_CODES } = require('../../utils/usState');
const {
  uuidFrom, slugify, bucketOfRegion, stateBucket, hostOf, rightsOfSource, accessOf, storyRights, isEventStory,
  isRoadStory, isWeatherStory, dateParts, roadDates, routeName, laneImpact, rowPictures,
} = require('./storyDto');

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
const SAME_EVENT_MS = 72 * HOUR_MS;
const LIVING_MS = 7 * DAY_MS;
// A source this much later than the timeline's latest entry is a new entry; sooner, it joins that entry.
const TIMELINE_GAP_MS = 3 * HOUR_MS;
const MAX_SOURCES = 12;
const MAX_TIMELINE = 12;
const NEWS_SECTIONS = new Set(['headlines', 'around_town', 'across_state', 'more']);
// Sections whose items are stories made from official data, one item each, that follow their rows.
const OFFICIAL_SECTIONS = new Set(['events', 'roads', 'weather']);
// Not stories, whatever a page shows: a paper's vital statistics and death notices, readers' letters.
const NOT_A_STORY = /^\s*(vital statistics|death notices?|obituar(y|ies)|readers?'? respond|letters?( to the editor)?|in memoriam)\b/i;
const STORY_COLUMNS = 'id, post_id, cluster_key, geo_tier, geo_key, region, state_code, city_slug, place_label, slug, '
  + 'rights_tier, headline, dek, brief_status, brief_json, timeline_json, hero_kind, hero_json, topics, is_sensitive, '
  + 'source_count, importance_score, published_at, brief_updated_at, created_at, updated_at';
const SOURCE_COLUMNS = 'id, story_id, citation_index, queue_row_id, source_id, outlet_name, outlet_domain, access, '
  + 'original_title, original_url, thumbnail_url, published_at, added_at';

// One clustering of a family (a metro area, or a county outside one, with what is inside it) at a time in this
// process: the page build and the hourly pass may meet.
const running = new Map();
// The tiers a story moves up through: a town's story is its county's readers' too once a county outlet joins it.
const TIER_RANK = { place: 0, county: 1, metro: 2 };

function chunks(list, size = 100) {
  const out = [];
  for (let index = 0; index < list.length; index += size) out.push(list.slice(index, index + size));
  return out;
}

function sha1(text) {
  return createHash('sha1').update(String(text)).digest('hex');
}

// A link as the same story is known by, whatever tracking the feed added.
function normalLink(link) {
  try {
    const url = new URL(String(link));
    url.hash = '';
    for (const key of [...url.searchParams.keys()]) {
      if (/^(utm_|fbclid|gclid|mc_|cmpid|ref$|src$)/i.test(key)) url.searchParams.delete(key);
    }
    url.hostname = url.hostname.replace(/^www\./, '').toLowerCase();
    return url.toString().replace(/\/$/, '');
  } catch {
    return String(link || '');
  }
}

// A site's front page, which a city's calendar or news feed may give every item that has no page of its own.
function siteRoot(link) {
  try {
    const url = new URL(String(link));
    return (url.pathname === '/' || url.pathname === '') && !url.search;
  } catch {
    return false;
  }
}

function foldTitle(title) {
  return String(title || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

/**
 * What an item is known by across passes, rows and tiers: a road project by its source and title (projects share their
 * state's map link), a listing by its link, start and title (a calendar may give every listing its front page), an
 * article by its link, or by its link and headline when the link is only a site's front page.
 */
function clusterKeyOf(entry) {
  if (entry.isRoad) return `road:${sha1(`${entry.sourceId}|${entry.title}`)}`;
  // A forecast office's discussion: one story a day (the office's page is the same link every day).
  if (entry.isWeather) return `weather:${sha1(`${entry.urlKey}|${entry.weather?.day || ''}`)}`;
  if (entry.isEvent) return `event:${sha1(`${entry.urlKey}|${entry.action?.starts_at || ''}|${entry.title}`)}`;
  if (!entry.urlKey) return `news:${sha1(entry.itemId)}`;
  return `news:${sha1(siteRoot(entry.urlKey) ? `${entry.urlKey}|${foldTitle(entry.title)}` : entry.urlKey)}`;
}

/** When the outlet published an item: its own time when the fetcher kept it, otherwise when the fetcher first saw it. */
function publishedAt(row, item) {
  const seen = Date.parse(item?.seen_at) || Date.parse(row?.created_at) || Date.parse(row?.fetched_at) || Date.now();
  const own = Date.parse(row?.published_at);
  // An outlet's time a month before the fetcher saw the item, or in the future, is a feed's mistake.
  if (Number.isFinite(own) && own <= seen + HOUR_MS && seen - own <= 30 * DAY_MS) return own;
  return seen;
}

// "Toddler Storytime · Wednesday, Dec 2, 10:30 AM" → "Toddler Storytime".
function eventTitle(title) {
  return String(title || '').replace(/\s+·\s+(through\s+)?(mon|tues|wednes|thurs|fri|satur|sun)day,\s.*$/i, '').trim() || title;
}

// The last day of an event under way (AYM-SOURCES' calendar rows for a multi-day event that started before today:
// "At <place>. From <calendar>. Through Sunday, January 4, 2027."): the end of that day in the calendar's zone, as
// ISO, or null when the row says no such day (coordinator, 2026-12-03: Coming up lists them as "Through <day>").
const THROUGH_DAY = new RegExp('\\bThrough (?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday), '
  + '(January|February|March|April|May|June|July|August|September|October|November|December) (\\d{1,2}), (\\d{4})\\.');
function eventEnd(row, zone) {
  const match = THROUGH_DAY.exec(String(row?.raw_body || ''));
  if (!match) return null;
  const day = DateTime.fromFormat(`${match[1]} ${match[2]} ${match[3]}`, 'LLLL d yyyy', { zone, locale: 'en-US' });
  return day.isValid ? day.endOf('day').toUTC().toISO() : null;
}

// "At Camas Public Library, 625 NE 4th Ave. From Camas Public Library." → the event's place (AYM-SOURCES' calendar rows).
function eventPlace(row) {
  const match = /^\s*At (.{2,400}?)\.\s+From\s/i.exec(String(row?.raw_body || ''));
  return match ? cleanPlace(match[1]) : null;
}

// A calendar's place as plain words: some calendars send HTML ("<p>Manor City Hall</p>") or a styled paragraph.
function cleanPlace(text) {
  // A calendar that wraps notes in more paragraphs ("<p>Council Chambers</p><p>Review updated packet <a>here</a>.</p>
  // - 5803 Thunderbird St …"): the place is the first, then the address after them.
  const firstBlock = String(text || '').replace(/(<\/p>)\s*<p[^>]*>[\s\S]*<\/p>/i, '$1');
  const plain = plainText(firstBlock).replace(/\s+-\s+-\s+/g, ' - ').replace(/^[\s,–—-]+|[\s,–—-]+$/g, '');
  return plain && plain.length <= 140 && !/[<>{}]|font-|rgb\(/i.test(plain) ? plain : null;
}

function eventAction(item, row, region) {
  const start = Date.parse(row?.scheduled_for);
  if (!Number.isFinite(start)) return null;
  const zone = region?.timezone || 'America/Los_Angeles';
  // An event under way runs whole days until its last one.
  const end = eventEnd(row, zone);
  const allDay = Boolean(end) || !/\d{1,2}(:\d{2})?\s?(am|pm)\b/i.test(String(item.title || ''));
  return {
    kind: 'event',
    title: eventTitle(item.title),
    starts_at: new Date(start).toISOString(),
    ends_at: end,
    all_day: allDay,
    timezone: zone,
    place_label: eventPlace(row),
    detail: null,
    url: item.url || null,
  };
}

// A road project's name, dates and closure action, from its row: "014: Contract - XE3708 Cape Horn area" with
// "Started Nov 29; ends Dec 2, 2026." → "SR 14: Cape Horn area", Nov 29 – Dec 2. A project the feeds job lists as
// several days comes as one row with its whole window (aroundYouService's joinRoadDays).
function roadOf(item, row, region) {
  const title = String(item._title || item.title || '').replace(/\s+/g, ' ').trim();
  const match = /^0*(\d{1,3}[A-Z]?):\s*(?:contract\s*-\s*\S+\s*)?(.*)$/i.exec(title);
  const route = match ? routeName(match[1], region?.state) : routeIn(title);
  const where = match ? match[2].trim() : (firstSentence(title.replace(/^[^:]{1,40}:\s*/, '')) || null);
  const short = route && match ? `${route}${where ? `: ${where}` : ' roadwork'}` : title.replace(/\s+:\s+/g, ': ');
  const zone = region?.timezone || 'America/Los_Angeles';
  const told = item.summary || row.raw_body || '';
  // What the record says the lanes do (the feeds job's words for WZDx vehicle_impact): a title that speaks of lane
  // closures while every lane stays open is road work, so the headline never says "lane closures" then.
  const said = laneImpact(told);
  const titleWork = workOf(title);
  const work = workWith(title, said);
  // A ramp's record says "All lanes closed" of the ramp, not of the road it leaves.
  const impact = work === 'ramp closure' && said === 'All lanes closed' ? 'Ramp closed' : said;
  const name = readableRoadTitle(short) && work === titleWork ? short : roadHeadline(title, route, work);
  const { start, end } = roadDates(told, zone);
  const window = roadWindow(start, end, zone);
  return {
    name,
    route,
    where: where || null,
    work,
    impact,
    window,
    // What a card and the brief say of it: "Thu, Dec 10 · All lanes open", else the record's own words.
    when: [window, impact].filter(Boolean).join(' · ') || item.summary || null,
    action: start || end ? {
      kind: 'closure',
      title: /roadwork|road work|closure|construction|work zone|closed|night work/i.test(name) ? name : `${name} roadwork`,
      starts_at: start || end,
      ends_at: start && end && end > start ? end : null,
      all_day: true,
      timezone: zone,
      place_label: where || null,
      // The dates are the item's own; the line under them says what the lanes do.
      detail: impact,
      url: item.url || null,
    } : null,
  };
}

// The words that say lanes close, which a record whose lanes all stay open doesn't mean ("Intermittent lane closure").
const CLOSING_WORDS = /\b(?:intermittent(?:ly)?\s+)?(?:(?:a|one|two|\d+|right|left|center|outside|inside)\s+)?lanes?\s+(?:is\s+|are\s+)?closed(?:\s+intermittently)?|\b(?:alternating\s+)?lane\s+closures?|\breduced\s+to\s+one\s+lane|\blane\s+restrictions?|\b(?:bridge\s+)?closed\b|\b(?:bridge\s+)?closures?\b/gi;
const CLOSING_WORK = new Set(['lane closures', 'closure', 'bridge closure', 'ramp closure']);

// The kind of work a headline names, as the record's title says it and its lanes allow: "lane closures" only where
// lanes close (a title's "Intermittent lane closure" with all lanes open is its other words' work: "night work"), a
// "closure" that closes only some lanes is "lane closures", and lane closures that close every lane are a closure.
function workWith(title, impact) {
  const said = workOf(title);
  if (impact === 'All lanes open' && CLOSING_WORK.has(said)) return workOf(String(title).replace(CLOSING_WORDS, ' '));
  if ((impact === 'Some lanes closed' || impact === 'One lane, taking turns') && (said === 'closure' || said === 'bridge closure')) {
    return 'lane closures';
  }
  if (impact === 'All lanes closed' && said === 'lane closures') return 'closure';
  return said;
}

// A road project's days as people say them: "Thu, Dec 10" for one day, "Fri, Dec 4 – Thu, Dec 10" for a few; a window
// reaching another year says the years and leaves the weekdays out ("Dec 2, 2026 – Dec 2, 2027"); "Until Thu, Dec 10" or
// "From Fri, Dec 4" when the record gives one end only; null when it gives no day.
function roadWindow(start, end, zone, now = Date.now()) {
  const yearOf = (at) => Number(new Intl.DateTimeFormat('en-US', { timeZone: zone, year: 'numeric' }).format(new Date(at)));
  const thisYear = yearOf(now);
  const near = [start, end].filter(Boolean).every((at) => yearOf(at) === thisYear);
  const day = (at) => (near ? dateParts(at, zone).day : `${dateParts(at, zone).short}, ${yearOf(at)}`);
  if (start && end) return day(start) === day(end) ? day(start) : `${day(start)} – ${day(end)}`;
  if (end) return `Until ${day(end)}`;
  if (start) return `From ${day(start)}`;
  return null;
}

// The longest road project headline: a work zone registry's record can run to 500 characters (Maine's), Iowa's to 350.
const ROAD_HEADLINE = 60;
const ROUTE_IN = /\b(I|US|SR|SH|[A-Z]{2})[- ]?(\d{1,3}[A-Z]{0,2})\b/g;

// The route a record names first ("SR-260", "I95", "MD 100", "US-34"), as people say it: I-95, US 34, SR 260.
function routeIn(text) {
  for (const found of String(text).matchAll(ROUTE_IN)) {
    const [, prefix, number] = found;
    if (prefix === 'I') return `I-${number}`;
    if (prefix === 'US' || prefix === 'SR' || prefix === 'SH' || STATE_CODES.has(prefix)) return `${prefix} ${number}`;
  }
  return null;
}

// Where on its road a record puts the work: the cross street, route or exit after "at" ("going Eastbound on I-4 at MM
// 60/SR-429 with Right lane blocked" → SR 429, "at MM 62/World Dr" → World Dr, "at Exit 296 - C.R. 470" → Exit 296);
// a mile marker alone is no place.
function spotOf(title) {
  const found = /\b(?:at|ramp to)\s+(?:MM\s*[\d.]+[A-Z]?\s*\/\s*)?(?!MM\b)((?:Exit|Ramp)\s+\d{1,4}[A-Z]?\b|[A-Z]{1,3}[- ]?\d{1,4}[A-Z]?\b|[A-Z][a-z][\w.'’]*(?:\s+[A-Z][\w.'’]*){0,3})/
    .exec(String(title || ''));
  if (!found) return null;
  return routeIn(found[1]) || found[1].replace(/[.,]+$/, '').replace(/\s+(?:NB|SB|EB|WB)$/, '');
}

function firstSentence(text) {
  // Not after a street's or a place's short form ("Main St. Bridge", "Mt. Hood").
  const sentence = String(text || '').split(/(?<=[a-z0-9)])(?<!\b(?:St|Rd|Ave|Dr|Blvd|Hwy|Mt|Ft|No|Co|Jr|Sr|Ln|Pkwy))\.\s+(?=[A-Z])/)[0]
    .replace(/\.\s*$/, '').trim();
  return sentence || null;
}

// A record's own title is the headline when it reads as one: short, in words, not a list of road codes in capitals
// ("Janice Rd: work zone", "KY-424 at MM 1.0 in Taylor County"; not "SHOULDER WORK" or "BROADWAY ST / D / RT D").
function readableRoadTitle(title) {
  const letters = title.replace(/[^A-Za-z]/g, '').length;
  const capitals = title.replace(/[^A-Z]/g, '').length;
  return title.length <= ROAD_HEADLINE && /\s/.test(title) && !/[_/•@]/.test(title)
    && !(letters > 8 && capitals / letters > 0.6);
}

// What the crews are doing, as a record says it. A closed shoulder is shoulder work, not a closed road.
function workOf(text) {
  const t = String(text).toLowerCase().replace(/\bshoulders? (is |are )?closed|\bshoulder closures?/g, 'shoulder work');
  if (/bridge (is )?closed|bridge closure/.test(t)) return 'bridge closure';
  if (/\b(off-|on-|exit )?ramps? (is |are )?closed|\bramp closures?/.test(t)) return 'ramp closure';
  if (/lanes? (is |are )?closed|lane closures?|alternating|reduced to one lane|lane restriction|one lane/.test(t)) return 'lane closures';
  if (/\bclosed\b|\bclosures?\b/.test(t)) return 'closure';
  if (/night ?time (construction|work)|night (construction|work)/.test(t)) return 'night work';
  if (/construction/.test(t)) return 'construction';
  if (/shoulder work/.test(t)) return 'shoulder work';
  if (/work zone/.test(t)) return 'work zone';
  return 'roadwork';
}

/**
 * A long record's headline, at most 60 characters and never cut: its route (or road), the kind of work and the place
 * it names: its town, else the spot on the road, else its county ("US 34 construction near Creston" for Iowa's
 * 338-character "US-34: Between IA 25 (Creston) and US 169 (1 mile west of the Thayer area). Road construction work is
 * in progress. …", "I-4 construction at World Dr" for Florida's "I4: Planned construction in Osceola county going
 * Westbound on I-4 at MM 62/World Dr with Right lane blocked").
 */
function roadHeadline(title, route, work = workOf(title)) {
  // The road by its name when no route is given: the record's first road ("BROADWAY ST / D / …" → Broadway St).
  const named = /^([A-Za-z0-9 .'’-]{3,30}?)\s*(?:\/|:)/.exec(title)?.[1].trim();
  // A name in capitals reads in title case; a route code (TH-1) stays as the record wrote it.
  const road = route || (named && /[a-z]/i.test(named)
    ? (/\d/.test(named) ? named : named.toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase())) : null);
  const town = /\((?:near\s+)?([A-Z][A-Za-z.'’ -]{1,28}[a-z])\)/.exec(title)?.[1];
  const spot = town ? null : spotOf(title);
  const county = /\bin ([A-Z][A-Za-z.'’ -]{1,24}?) [Cc]ounty\b/.exec(title)?.[1];
  const place = town ? ` near ${town}` : spot && spot !== road ? ` at ${spot}` : county ? ` in ${county} County` : '';
  const what = road ? `${road} ${work}` : (work === 'roadwork' ? 'Road work' : work.charAt(0).toUpperCase() + work.slice(1));
  return [`${what}${place}`, what].find((option) => option.length <= ROAD_HEADLINE) || what;
}

/** A road project's headline from its page item alone (the alert strip's line): the same name its story has. */
function roadName(item, region) {
  return roadOf(item, { raw_body: item.summary || '' }, region).name || null;
}

// What the lanes do, as a sentence says it.
const LANES_SAID = {
  'All lanes open': 'all lanes stay open',
  'Some lanes closed': 'some lanes are closed',
  'All lanes closed': 'all lanes are closed',
  'Ramp closed': 'the ramp is closed',
  'One lane, taking turns': 'traffic takes turns on one lane',
  'Flaggers on the road': 'flaggers direct traffic',
  'A temporary traffic signal': 'a temporary signal directs traffic',
};

/** The facts of a road project as a brief: where, when, who reports it. Ready at once; no model writes it. */
function roadBrief(road, outlet, now) {
  const host = outlet || 'The state transportation department';
  // In 15 Seconds says when and what the lanes do, never the headline again: "Thu, Dec 10: all lanes stay open [1]."
  const lanes = LANES_SAID[road.impact] || 'crews are at work';
  const told = road.window ? `${road.window}: ${lanes}` : `${lanes.charAt(0).toUpperCase()}${lanes.slice(1)}`;
  const work = road.work === 'roadwork' ? 'road work' : road.work;
  const on = `${road.route || road.name}${road.where && road.route ? `: ${road.where}` : ''}`.replace(/[\s.]+$/, '');
  return {
    in_15_seconds: [
      `${told} [1].`,
      `${host} lists this work zone in the national work zone registry [1].`,
      'Check the department\'s traffic map before you drive.',
    ],
    sections: [{
      heading: 'The work zone',
      paragraphs: [`${host} lists ${work} on ${on}. ${told} [1].`],
    }],
    key_facts: [
      ...(road.route ? [{ label: 'Road', value: road.route }] : []),
      ...(road.window ? [{ label: 'When', value: road.window }] : (road.when ? [{ label: 'When', value: road.when.replace(/\.$/, '') }] : [])),
      ...(road.impact ? [{ label: 'Lanes', value: road.impact }] : []),
      ...(road.where ? [{ label: 'Where', value: road.where }] : []),
      { label: 'Listed by', value: host },
    ].slice(0, 4),
    action_item: road.action,
    read_minutes: 1,
    model: 'official-data',
    generated_at: new Date(now).toISOString(),
  };
}

/** The facts of a calendar listing as a brief: what, when, who lists it. Ready at once; no model writes it. */
function eventBrief(action, outlet, now) {
  const when = dateParts(action.starts_at, action.timezone);
  const host = outlet || 'A local calendar';
  // An event under way says until when it runs.
  const last = action.ends_at ? dateParts(action.ends_at, action.timezone).day : null;
  const at = last ? `${when.day} – ${last}` : (action.all_day ? when.day : `${when.day}, ${when.time}`);
  return {
    in_15_seconds: [
      last ? `${action.title} runs through ${last}.` : `${action.title} is ${action.all_day ? 'on' : 'at'} ${at}.`,
      `${host} lists it on its public calendar [1].`,
      'Add it to your calendar, or open the listing for details.',
    ],
    sections: [{
      heading: 'The listing',
      paragraphs: [last ? `${host} lists ${action.title}, running through ${last} [1].` : `${host} lists ${action.title} on ${at} [1].`],
    }],
    key_facts: [{ label: 'When', value: last ? `Through ${last}` : at }, { label: 'Listed by', value: host }],
    action_item: action,
    read_minutes: 1,
    model: 'calendar',
    generated_at: new Date(now).toISOString(),
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Forecast discussions (the feeds job's forecast rows: AYM-SOURCES' feeds/forecastDiscussion.js)
// ---------------------------------------------------------------------------------------------------------------

// Sentences, not split after a short form ("Mt. Hood", "St. Johns River", "U.S. 97").
const SHORT_FORM = /(?:\b(?:St|Mt|Ft|No|Co|Jr|Sr|Dr|Gov|Sen|Rep|Rd|Ave|Blvd|Hwy|Pkwy|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sept?|Oct|Nov|Dec|vs|etc|approx)|\b[A-Z]|U\.S)\.$/;
function sentencesOf(text) {
  const out = [];
  for (const part of String(text || '').replace(/\s+/g, ' ').trim().split(/(?<=[.!?])\s+(?=["“‘(A-Z0-9])/)) {
    if (out.length && SHORT_FORM.test(out[out.length - 1])) out[out.length - 1] += ` ${part}`;
    else if (part) out.push(part);
  }
  return out;
}

const countWords = (text) => String(text || '').split(/\s+/).filter(Boolean).length;
// As long as a written brief's headline may be.
const WEATHER_HEADLINE_WORDS = 16;

// The discussion's first sentence as a headline: whole when it is short, else its main clause (before "with", "as",
// "while", a semicolon or a dash), never cut in the middle of one; null when neither fits. Never at a comma: forecasters
// set off what they add with commas ("Patchy to areas of fog, locally dense, are forecast …").
function weatherHeadline(sentence) {
  const text = String(sentence || '').replace(/[.!?]+$/, '').trim();
  if (!text) return null;
  if (countWords(text) <= WEATHER_HEADLINE_WORDS) return text;
  let best = null;
  const breaks = /\s+(?:with|as|while|then|followed by|along with|before|after)\s+|;\s+|\s+[–—-]\s+/g;
  for (const found of text.matchAll(breaks)) {
    const head = text.slice(0, found.index).trim();
    if (countWords(head) > WEATHER_HEADLINE_WORDS) break;
    const balanced = (head.match(/\(/g) || []).length === (head.match(/\)/g) || []).length;
    if (countWords(head) >= 5 && balanced && !/\b(a|an|the|of|to|in|on|for|and|or|at|by|from)$/i.test(head)) best = head;
  }
  return best;
}

// "340 PM PST Wed Dec 2 2026" → "3:40 PM PST Wed, Dec 2" and its instant (the office's own zone abbreviation).
const ZONE_HOURS = { HST: -10, AKST: -9, AKDT: -8, PST: -8, PDT: -7, MST: -7, MDT: -6, CST: -6, CDT: -5, EST: -5, EDT: -4, AST: -4, CHST: 10, SST: -11 };
const MONTH_INDEX = { Jan: 0, Feb: 1, Mar: 2, Apr: 3, May: 4, Jun: 5, Jul: 6, Aug: 7, Sep: 8, Oct: 9, Nov: 10, Dec: 11 };
function issuedOf(text) {
  const match = /^(\d{1,2}?)(\d{2}) ([AP]M) ([A-Za-z]{3,4}) ([A-Z][a-z]{2}) ([A-Z][a-z]{2}) (\d{1,2}) (\d{4})$/.exec(String(text || '').trim());
  if (!match) return { label: text ? String(text).trim() : null, at: null };
  const [, h, m, half, zone, weekday, month, day, year] = match;
  let hour = Number(h) % 12;
  if (half === 'PM') hour += 12;
  const offset = ZONE_HOURS[zone.toUpperCase()];
  const at = Number.isFinite(offset) && month in MONTH_INDEX
    ? Date.UTC(Number(year), MONTH_INDEX[month], Number(day), hour - offset, Number(m)) : null;
  return { label: `${Number(h) || 12}:${m} ${half} ${zone.toUpperCase()} ${weekday}, ${month} ${Number(day)}`, at };
}

/**
 * A forecast row as a story's facts: { office ("National Weather Service Portland, OR"), city ("Portland, OR"),
 * issued ("3:40 PM PST Wed, Dec 2"), issuedAt, sentences, headline, dek, day (its office's day in the region's time) },
 * or null when the row has no discussion to tell.
 */
function weatherOf(row, region) {
  const credit = forecastCredit(row?.raw_body);
  const text = credit ? credit.text.slice(0, credit.at).trim() : plainText(row?.raw_body || '');
  let sentences = sentencesOf(text);
  // The feeds job clips a very long discussion (and its credit with it): the unfinished last sentence goes.
  if (sentences.length > 1 && /(…|\.\.\.)$/.test(sentences[sentences.length - 1])) sentences = sentences.slice(0, -1);
  sentences = sentences.filter((sentence) => !/(…|\.\.\.)$/.test(sentence));
  if (!sentences.length) return null;
  const office = credit?.office || 'National Weather Service';
  const city = office.replace(/^National Weather Service\s*/, '').trim() || null;
  const issued = issuedOf(credit?.issued);
  const zone = region?.timezone || 'America/Los_Angeles';
  let day;
  try {
    day = new Intl.DateTimeFormat('en-CA', { timeZone: zone }).format(new Date(Date.parse(row.created_at) || Date.now()));
  } catch {
    day = new Date(Date.parse(row.created_at) || Date.now()).toISOString().slice(0, 10);
  }
  return {
    office,
    city,
    issued: issued.label,
    issuedAt: issued.at,
    sentences,
    headline: weatherHeadline(sentences[0]) || `What forecasters${city ? ` in ${city}` : ''} expect`,
    dek: sentences[1] || null,
    day,
  };
}

/** The forecast as a brief: the office's own sentences, cited. Ready at once; no model writes it. */
function weatherBrief(weather, now) {
  const cite = (text) => `${String(text).replace(/[.!?\s]+$/, '')} [1].`;
  const more = weather.sentences.slice(3);
  const where = weather.city ? `the National Weather Service office in ${weather.city}` : 'the National Weather Service';
  return {
    in_15_seconds: weather.sentences.slice(0, 3).map(cite),
    sections: [
      ...(more.length ? [{ heading: 'What else forecasters say', paragraphs: [cite(more.join(' '))] }] : []),
      {
        heading: 'About this forecast',
        paragraphs: [`From the forecast discussion ${where} issued${weather.issued ? ` at ${weather.issued}` : ''}. `
          + 'Forecasters write a new one two to four times a day; this brief follows the newest [1].'],
      },
    ],
    key_facts: [
      { label: 'Forecast office', value: weather.city ? `NWS ${weather.city}` : 'National Weather Service' },
      ...(weather.issued ? [{ label: 'Issued', value: weather.issued }] : []),
    ],
    action_item: null,
    read_minutes: 1,
    model: 'official-data',
    generated_at: new Date(now).toISOString(),
  };
}

function weatherHero(weather, headline) {
  const town = String(weather.city || '').split(',')[0].trim();
  return {
    kind: 'typography',
    eyebrow: `FORECAST${town ? ` · ${town.toUpperCase()}` : ''}`,
    callout: headline,
    caption: `${weather.office}${weather.issued ? ` · ${weather.issued}` : ''}`,
  };
}

// The source card's title for a discussion: what the office calls it, and when it was issued.
function weatherSourceTitle(weather) {
  return `Area Forecast Discussion${weather.issued ? `, ${weather.issued}` : ''}`;
}

function importanceOf(story) {
  if (isEventStory(story)) return 0.5;
  if (isRoadStory(story)) return 0.6;
  if (isWeatherStory(story)) return 0.4;
  const outlets = new Set((story.sources || []).map((source) => source.outlet_name)).size || 1;
  const official = (story.sources || []).some((source) => source.access === 'official');
  const entries = Array.isArray(story.timeline_json) ? story.timeline_json.length : 0;
  return Math.round((outlets + (official ? 0.6 : 0) + (story.own ? 0.4 : 0) + (entries > 1 ? 0.2 : 0)
    + (story.topicFeedOnly ? -1 : 0)) * 100) / 100;
}

function relabel(timeline) {
  return timeline
    .sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
    .slice(-MAX_TIMELINE)
    .map((entry, index) => ({ ...entry, label: index === 0 ? 'First reported' : (entry.label === 'First reported' ? 'Update' : entry.label) }));
}

// A source joins the timeline: with the entry it is within three hours of, or as a new dated entry.
function addToTimeline(timeline, at, summary, citation) {
  const entries = Array.isArray(timeline) ? timeline.map((entry) => ({ ...entry, citation_indexes: [...(entry.citation_indexes || [])] })) : [];
  const near = entries.find((entry) => Math.abs(Date.parse(entry.at) - at) < TIMELINE_GAP_MS);
  if (near) {
    if (!near.citation_indexes.includes(citation)) near.citation_indexes.push(citation);
    if (at < Date.parse(near.at)) near.at = new Date(at).toISOString();
    return relabel(entries);
  }
  entries.push({ at: new Date(at).toISOString(), label: 'Update', summary, citation_indexes: [citation] });
  return relabel(entries);
}

// 'around_you_only:crime' → ['crime'], 'around_you_only:politics' → ['government'] (the old lists' id for politics).
function calmTopic(row) {
  const match = /^around_you_only:(crime|politics)$/.exec(String(row?.failure_reason || ''));
  if (!match) return [];
  return [match[1] === 'politics' ? 'government' : 'crime'];
}

// An item as the clusterer weighs it.
function entryOf(item, sectionId, row, region, sourceRow, now) {
  const kind = kindOf(row);
  const link = webLink(row.source_url) || item.url;
  const isEvent = sectionId === 'events';
  // A state road project (the feeds job's work-zone rows): a story of its own, from public DOT data.
  const isRoad = sectionId === 'roads' && kind === 'roadwork';
  // A forecast office's discussion (the feeds job's forecast rows): a story of its own, in the office's words.
  const isWeather = sectionId === 'weather' && kind === 'forecast';
  const weather = isWeather ? weatherOf(row, region) : null;
  const official = isRoad || isWeather;
  const bucket = String(row.source || '').startsWith('rss:state_') && region?.state
    ? stateBucket(region.state) : bucketOfRegion(region);
  const rights = official ? 'civic_full' : rightsOfSource(sourceRow, link);
  return {
    itemId: item.id,
    postId: item.post_id,
    // The whole headline (a page's row cuts one past 180 characters): a story's never trails off. A discussion is
    // listed under what the office calls it.
    title: weather ? weatherSourceTitle(weather) : (item._title || item.title),
    summary: item.summary || null,
    url: link,
    urlKey: normalLink(link),
    sourceId: row.source,
    outlet: item._outlet || String(item.source || '').replace(/\s+\(subscription\)$/, '') || hostOf(link) || 'Local outlet',
    access: official ? 'official' : accessOf(sourceRow, rights),
    rights,
    // The fetcher's calm-policy reason names the topic it kept the item for ('around_you_only:crime').
    legacyTopics: [...(item._topics || []), ...calmTopic(row)],
    topicFeed: Boolean(sourceRow?.topic) && kind === 'rss',
    own: Boolean(item._own),
    // The first picture the outlet's feed gave the item: an image an app can load as is (storyDto's rowPictures).
    thumbnail: rowPictures(row)[0] || null,
    at: (weather && Number.isFinite(weather.issuedAt) && weather.issuedAt <= now + HOUR_MS ? weather.issuedAt : null)
      || publishedAt(row, item),
    isEvent,
    isRoad,
    isWeather,
    weather,
    road: isRoad ? roadOf(item, row, region) : null,
    action: isEvent ? eventAction(item, row, region) : null,
    bucket,
    region,
    features: featuresOf({ title: item.title, summary: item.summary }),
    now,
  };
}

function sourceRowOf(story, entry, citation) {
  return {
    story_id: story.id,
    citation_index: citation,
    queue_row_id: entry.itemId,
    source_id: entry.sourceId,
    outlet_name: entry.outlet,
    outlet_domain: hostOf(entry.url),
    access: entry.access,
    original_title: entry.title,
    original_url: entry.url,
    thumbnail_url: entry.thumbnail,
    published_at: new Date(entry.at).toISOString(),
  };
}

function newStory(entry, clusterKey = clusterKeyOf(entry)) {
  const { bucket } = entry;
  const id = uuidFrom(`pantopus:around-you-story:v1:${bucket.geo_key}:${clusterKey}`);
  const headline = entry.isRoad ? entry.road.name
    : entry.isWeather ? entry.weather.headline
      : entry.isEvent ? (entry.action?.title || eventTitle(entry.title)) : entry.title;
  const { topics: found, isSensitive } = storyTopicsOf({
    legacyTopics: entry.legacyTopics, titles: [entry.title], kind: entry.isEvent ? 'event' : null,
  });
  const topics = entry.isRoad || entry.isWeather ? ['roads'] : found;
  const story = {
    id,
    post_id: entry.postId,
    cluster_key: clusterKey,
    geo_tier: bucket.geo_tier,
    geo_key: bucket.geo_key,
    region: entry.region?.region || null,
    state_code: bucket.state_code,
    city_slug: bucket.city_slug,
    place_label: bucket.place_label,
    slug: `${slugify(headline) || 'story'}-${id.slice(0, 8)}`,
    rights_tier: storyRights([entry.rights]),
    headline,
    dek: entry.isEvent ? null : (entry.isRoad ? entry.road.when : (entry.isWeather ? entry.weather.dek : entry.summary)),
    brief_status: 'pending',
    brief_json: null,
    timeline_json: entry.isEvent || entry.isRoad || entry.isWeather ? [] : [{
      at: new Date(entry.at).toISOString(), label: 'First reported', summary: entry.title, citation_indexes: [1],
    }],
    hero_kind: 'typography',
    hero_json: null,
    topics,
    is_sensitive: entry.isWeather ? false : isSensitive,
    source_count: 1,
    published_at: new Date(entry.at).toISOString(),
    // In memory only.
    isNew: true,
    own: entry.own,
    topicFeedOnly: entry.topicFeed,
    sources: [],
    members: [{ at: entry.at, sourceId: entry.sourceId, features: entry.features, title: entry.title }],
    newSources: [],
    rowIds: [entry.itemId],
  };
  if (entry.isEvent && entry.action) {
    story.brief_status = 'ready';
    story.brief_json = eventBrief(entry.action, entry.outlet, entry.now);
    story.brief_updated_at = new Date(entry.now).toISOString();
    story.hero_kind = 'stat';
  }
  if (entry.isRoad) {
    story.brief_status = 'ready';
    story.brief_json = roadBrief(entry.road, entry.outlet, entry.now);
    story.brief_updated_at = new Date(entry.now).toISOString();
    story.hero_kind = 'stat';
  }
  if (entry.isWeather) {
    story.brief_status = 'ready';
    story.brief_json = weatherBrief(entry.weather, entry.now);
    story.brief_updated_at = new Date(entry.now).toISOString();
    story.hero_json = weatherHero(entry.weather, headline);
  }
  const source = sourceRowOf(story, entry, 1);
  story.sources.push(source);
  story.newSources.push(source);
  story.importance_score = importanceOf(story);
  return story;
}

function joinStory(story, entry) {
  story.rowIds.push(entry.itemId);
  if (story.sources.some((source) => normalLink(source.original_url) === entry.urlKey)) return;
  story.members.push({ at: entry.at, sourceId: entry.sourceId, features: entry.features, title: entry.title });
  if (story.sources.length >= MAX_SOURCES) return;
  const citation = story.sources.reduce((max, source) => Math.max(max, Number(source.citation_index) || 0), 0) + 1;
  const source = sourceRowOf(story, entry, citation);
  story.sources.push(source);
  story.newSources.push(source);
  story.source_count = story.sources.length;
  story.timeline_json = addToTimeline(story.timeline_json, entry.at, entry.title, citation);
  if (entry.at < Date.parse(story.published_at)) story.published_at = new Date(entry.at).toISOString();
  // The newest report names the story until a brief does: a strike's "tentative deal" over its first "talks go on".
  const newest = story.members.every((member) => member.at <= entry.at);
  if (newest) {
    story.headline = entry.title;
    if (entry.summary) story.dek = entry.summary;
  }
  const { topics, isSensitive } = storyTopicsOf({
    legacyTopics: entry.legacyTopics, titles: story.members.map((member) => member.title),
  });
  story.topics = capTopics([...(story.topics || []), ...topics]);
  story.is_sensitive = Boolean(story.is_sensitive || isSensitive);
  // The story's rights are its sources' together: an official story stays official only while every source is.
  story.rights_tier = storyRights([story.rights_tier, entry.rights]);
  story.own = story.own || entry.own;
  story.topicFeedOnly = story.topicFeedOnly && entry.topicFeed;
  story.importance_score = importanceOf(story);
  // A brief that doesn't cite this source is due again; reactions, replies, the slug and the post stay.
  if (story.brief_status !== 'generating') story.brief_status = 'pending';
  story.changed = true;
}

// The news stories of these places that items from `since` on can still join (newest first), with their sources and
// their items' features. Listings and road projects are known by their keys alone (storiesByKey).
async function readStories(keys, since) {
  const stories = [];
  for (let from = 0; from < 2000; from += 1000) {
    const { data, error } = await supabaseAdmin.from('around_you_stories').select(STORY_COLUMNS)
      .in('geo_key', keys).gte('published_at', new Date(since).toISOString())
      .not('cluster_key', 'like', 'event:%').not('cluster_key', 'like', 'road:%').not('cluster_key', 'like', 'weather:%')
      .order('published_at', { ascending: false }).order('id', { ascending: true })
      .range(from, from + 999);
    if (error) throw error;
    stories.push(...(data || []));
    if ((data || []).length < 1000) break;
  }
  const sources = [];
  for (const batch of chunks(stories.map((story) => story.id), 100)) {
    const answer = await supabaseAdmin.from('around_you_story_sources').select(SOURCE_COLUMNS).in('story_id', batch)
      .order('citation_index', { ascending: true });
    if (answer.error) throw answer.error;
    sources.push(...(answer.data || []));
  }
  const byStory = new Map();
  for (const source of sources) {
    if (!byStory.has(source.story_id)) byStory.set(source.story_id, []);
    byStory.get(source.story_id).push(source);
  }
  return stories.map((story) => {
    const own = byStory.get(story.id) || [];
    return {
      ...story,
      sources: own,
      members: own.map((source) => ({
        at: Date.parse(source.published_at || source.added_at),
        sourceId: source.source_id,
        features: featuresOf({ title: source.original_title }),
        title: source.original_title,
      })),
      newSources: [],
      rowIds: [],
      topicFeedOnly: false,
    };
  });
}

// The stories of these places with these keys, whenever they were made: cluster key -> [{ id, geo_key, geo_tier }].
async function storiesByKey(keys, clusterKeys) {
  const found = new Map();
  for (const batch of chunks([...new Set(clusterKeys.filter(Boolean))], 25)) {
    const { data, error } = await supabaseAdmin.from('around_you_stories').select('id, geo_key, geo_tier, cluster_key')
      .in('geo_key', keys).in('cluster_key', batch);
    if (error) throw error;
    for (const row of data || []) {
      if (!found.has(row.cluster_key)) found.set(row.cluster_key, []);
      found.get(row.cluster_key).push({ id: row.id, geo_key: row.geo_key, geo_tier: row.geo_tier });
    }
  }
  return found;
}

// Links already kept as a source of one of these places' news stories (an article the fetcher saw again under a new
// row): link -> [{ id, geo_key, geo_tier, title }].
async function storiesByLink(keys, links) {
  const found = new Map();
  // Links are long: a few at a time keeps each read's address short.
  for (const batch of chunks([...new Set(links.filter(Boolean))], 15)) {
    const { data, error } = await supabaseAdmin.from('around_you_story_sources')
      .select('story_id, original_url, original_title, story:around_you_stories!inner(geo_key, geo_tier, cluster_key)')
      .in('original_url', batch).in('story.geo_key', keys).like('story.cluster_key', 'news:%');
    if (error) throw error;
    for (const row of data || []) {
      const link = normalLink(row.original_url);
      if (!found.has(link)) found.set(link, []);
      found.get(link).push({
        id: row.story_id, geo_key: row.story?.geo_key, geo_tier: row.story?.geo_tier, title: row.original_title,
      });
    }
  }
  return found;
}

// The anchor posts that exist: a story is made only once its item's post is.
async function existingPosts(ids) {
  const found = new Set();
  for (const batch of chunks([...new Set(ids.filter(Boolean))], 100)) {
    const { data, error } = await supabaseAdmin.from('Post').select('id').in('id', batch);
    if (error) throw error;
    for (const row of data || []) found.add(row.id);
  }
  return found;
}

// A story's updated_at is when it last moved: its newest source's time, never when a pass happened to run (the first
// pass over a week of items would otherwise make every story look new).
function activityOf(story) {
  const times = (story.sources || []).map((source) => Date.parse(source.published_at || source.added_at))
    .concat(Date.parse(story.published_at)).filter(Number.isFinite);
  return new Date(times.length ? Math.max(...times) : Date.now()).toISOString();
}

function storyRow(story) {
  return {
    id: story.id,
    post_id: story.post_id,
    cluster_key: story.cluster_key,
    geo_tier: story.geo_tier,
    geo_key: story.geo_key,
    region: story.region,
    state_code: story.state_code,
    city_slug: story.city_slug,
    place_label: story.place_label,
    slug: story.slug,
    rights_tier: story.rights_tier,
    headline: story.headline,
    dek: story.dek,
    brief_status: story.brief_status,
    brief_json: story.brief_json,
    timeline_json: story.timeline_json,
    hero_kind: story.hero_kind,
    hero_json: story.hero_json,
    topics: story.topics,
    is_sensitive: story.is_sensitive,
    source_count: story.source_count,
    importance_score: story.importance_score,
    published_at: story.published_at,
    brief_updated_at: story.brief_updated_at || null,
    updated_at: activityOf(story),
  };
}

// New stories, a hundred at a time; when another process filed one of them a moment ago under the same key in its
// place (a story moved up there), the rest go in one by one and that one waits for the next pass. Returns the ids
// that didn't go in.
async function insertStories(created) {
  const skipped = new Set();
  for (const batch of chunks(created, 100)) {
    const { error } = await supabaseAdmin.from('around_you_stories')
      .upsert(batch.map(storyRow), { onConflict: 'id', ignoreDuplicates: true });
    if (!error) continue;
    if (error.code !== '23505') throw error;
    for (const story of batch) {
      const one = await supabaseAdmin.from('around_you_stories')
        .upsert([storyRow(story)], { onConflict: 'id', ignoreDuplicates: true });
      if (one.error && one.error.code !== '23505') throw one.error;
      if (one.error) skipped.add(story.id);
    }
  }
  return skipped;
}

async function writeStories(stories, assigned) {
  const skipped = await insertStories(stories.filter((story) => story.isNew));
  const sourceRows = stories.filter((story) => !skipped.has(story.id)).flatMap((story) => story.newSources);
  for (const batch of chunks(sourceRows, 200)) {
    const { error } = await supabaseAdmin.from('around_you_story_sources')
      .upsert(batch, { onConflict: 'story_id,original_url', ignoreDuplicates: true });
    if (error) throw error;
  }
  const changed = stories.filter((story) => !story.isNew && story.changed);
  for (const batch of chunks(changed, 20)) {
    const results = await Promise.all(batch.map((story) => supabaseAdmin.from('around_you_stories').update({
      headline: story.headline,
      dek: story.dek,
      source_count: story.source_count,
      importance_score: story.importance_score,
      timeline_json: story.timeline_json,
      topics: story.topics,
      is_sensitive: story.is_sensitive,
      rights_tier: story.rights_tier,
      published_at: story.published_at,
      brief_status: story.brief_status,
      updated_at: activityOf(story),
    }).eq('id', story.id)));
    const failed = results.find((result) => result.error);
    if (failed) throw failed.error;
  }
  // A story a wider tier's item joined moves up to that tier; when the wider tier already has a story of the same key
  // (another process's), this one stays where it is.
  for (const story of stories.filter((one) => !one.isNew && one.widened)) {
    const { error } = await supabaseAdmin.from('around_you_stories')
      .update({ geo_key: story.geo_key, geo_tier: story.geo_tier, region: story.region }).eq('id', story.id);
    if (error && error.code !== '23505') throw error;
  }
  const byStory = new Map();
  for (const [rowId, storyId] of assigned) {
    if (skipped.has(storyId)) continue;
    if (!byStory.has(storyId)) byStory.set(storyId, []);
    byStory.get(storyId).push(rowId);
  }
  for (const batch of chunks([...byStory.entries()], 20)) {
    const results = await Promise.all(batch.map(([storyId, rowIds]) => supabaseAdmin.from('seeder_content_queue')
      .update({ story_id: storyId }).in('id', rowIds)));
    const failed = results.find((result) => result.error);
    if (failed) throw failed.error;
  }
  for (const id of skipped) {
    for (const [rowId, storyId] of assigned) if (storyId === id) assigned.delete(rowId);
  }
}

/**
 * The tiers of the active regions (seeder_config rows with geo_key, geo_tier, county_fips and metro_code): for each
 * town, county and metro area, the wider ones its readers also read (a town's county and metro area, a county's metro
 * area) and the narrower ones inside it. Only active regions count, so a story never moves up to a tier no one reads.
 * Two towns (or two counties) are never related: no reader reads both.
 */
function tiersOf(regions = []) {
  const active = new Map();
  for (const region of regions) {
    if (region?.geo_key && Object.hasOwn(TIER_RANK, region.geo_tier)) active.set(region.geo_key, region);
  }
  const up = new Map();
  for (const [key, region] of active) {
    const wider = [];
    if (region.geo_tier === 'place' && region.county_fips) wider.push(`county:${region.county_fips}`);
    if (region.geo_tier !== 'metro' && region.metro_code) wider.push(`metro:${region.metro_code}`);
    up.set(key, wider.filter((other) => other !== key && active.has(other)));
  }
  // Wider through the county too: a town whose row names no metro area is in its county's.
  const widerOf = new Map();
  for (const key of active.keys()) {
    const found = new Set();
    const walk = (at) => {
      for (const next of up.get(at) || []) {
        if (found.has(next)) continue;
        found.add(next);
        walk(next);
      }
    };
    walk(key);
    widerOf.set(key, found);
  }
  const narrowerOf = new Map();
  for (const [key, wider] of widerOf) {
    for (const other of wider) {
      if (!narrowerOf.has(other)) narrowerOf.set(other, new Set());
      narrowerOf.get(other).add(key);
    }
  }
  const rank = (key) => TIER_RANK[active.get(key)?.geo_tier] ?? -1;
  return {
    /** A place and the places its stories may share an event with. */
    related: (key) => new Set([key, ...(widerOf.get(key) || []), ...(narrowerOf.get(key) || [])]),
    /** The widest place over this one: a family is clustered together, one family at a time. */
    rootOf: (key) => [...(widerOf.get(key) || [])].reduce((root, other) => (rank(other) > rank(root) ? other : root), key),
  };
}

const rankOf = (tier) => TIER_RANK[tier] ?? -1;

// A wider tier's item about a town's (or a county's) story takes the story up to its tier, where that tier's readers
// see it too. Its id, slug, post, thread and place name stay.
function widen(story, entry) {
  if (!story || rankOf(entry.bucket.geo_tier) <= rankOf(story.geo_tier)) return;
  story.geo_key = entry.bucket.geo_key;
  story.geo_tier = entry.bucket.geo_tier;
  story.region = entry.region?.region || story.region;
  story.widened = true;
}

// The story an item already belongs to, in its own place or a related one (the widest when there are two): an event
// or a road project by its key, an article by its key or by its link (with the same headline when the link is only a
// site's front page, which a city's feed may give every item).
function knownStory(entry, clusterKey, related, byKey, byLink) {
  const pick = (found) => (found || []).filter((story) => related.has(story.geo_key))
    .sort((a, b) => rankOf(b.geo_tier) - rankOf(a.geo_tier))[0] || null;
  const exact = pick(byKey.get(clusterKey));
  if (exact || entry.isEvent || entry.isRoad || entry.isWeather) return exact;
  const title = foldTitle(entry.title);
  const linked = [...(byLink.get(entry.urlKey) || []), ...(byLink.get(normalLink(entry.url)) || [])]
    .filter((story) => !siteRoot(entry.urlKey) || foldTitle(story.title) === title);
  return pick(linked);
}

// Clusters one family's new items (a metro area's, or a county's outside one, with the towns and counties inside it).
async function clusterFamily(entries, tiers) {
  const relatedOf = new Map();
  for (const entry of entries) {
    if (!relatedOf.has(entry.bucket.geo_key)) relatedOf.set(entry.bucket.geo_key, tiers.related(entry.bucket.geo_key));
  }
  const keys = [...new Set([...relatedOf.values()].flatMap((related) => [...related]))];
  const oldest = Math.min(...entries.map((entry) => entry.at));
  const clusterKeys = new Map(entries.map((entry) => [entry.itemId, clusterKeyOf(entry)]));
  const articles = entries.filter((entry) => !entry.isEvent && !entry.isRoad && !entry.isWeather);
  const [stories, byKey, byLink, posts] = await Promise.all([
    articles.length ? readStories(keys, oldest - LIVING_MS) : [],
    storiesByKey(keys, [...clusterKeys.values()]),
    articles.length ? storiesByLink(keys, articles.flatMap((entry) => [entry.urlKey, entry.url])) : new Map(),
    existingPosts(entries.map((entry) => entry.postId)),
  ]);
  const weights = weightsOf([
    ...entries.map((entry) => entry.features),
    ...stories.flatMap((story) => story.members.map((member) => member.features)),
  ]);
  const assigned = new Map();
  const storyById = new Map(stories.map((story) => [story.id, story]));
  for (const entry of [...entries].sort((a, b) => a.at - b.at)) {
    const related = relatedOf.get(entry.bucket.geo_key);
    const clusterKey = clusterKeys.get(entry.itemId);
    const known = knownStory(entry, clusterKey, related, byKey, byLink);
    if (known) {
      assigned.set(entry.itemId, known.id);
      widen(storyById.get(known.id), entry);
      continue;
    }
    let best = null;
    if (!entry.isEvent && !entry.isRoad && !entry.isWeather) {
      for (const story of storyById.values()) {
        if (!related.has(story.geo_key) || isEventStory(story) || isRoadStory(story) || isWeatherStory(story)
          || entry.at - Date.parse(story.published_at) > LIVING_MS) continue;
        for (const member of story.members) {
          const gap = Math.abs(entry.at - member.at);
          if (gap > LIVING_MS) continue;
          // Another tier's story needs the stricter test too: two outlets' areas overlap only in part, so a shared
          // topic ("ski resorts" opening late, in Oregon and at Stevens Pass) is likelier to be two events.
          const strict = gap > SAME_EVENT_MS || member.sourceId === entry.sourceId || story.geo_key !== entry.bucket.geo_key;
          const match = sameEvent(entry.features, member.features, weights, { strict });
          if (match.same && (!best || match.score > best.score)) best = { story, score: match.score };
        }
      }
    }
    if (best) {
      joinStory(best.story, entry);
      widen(best.story, entry);
      assigned.set(entry.itemId, best.story.id);
      continue;
    }
    // A new story needs its anchor post; without it the item waits for the next pass.
    if (!posts.has(entry.postId)) continue;
    if (entry.isEvent && !entry.action) continue;
    if (entry.isWeather && !entry.weather) continue;
    const story = newStory(entry, clusterKey);
    if (storyById.has(story.id)) {
      // Made by another pass already (the same anchor link): this item is that story's.
      assigned.set(entry.itemId, story.id);
      continue;
    }
    storyById.set(story.id, story);
    // Another tier's copy of the same item later in this pass joins this story.
    if (!byKey.has(clusterKey)) byKey.set(clusterKey, []);
    byKey.get(clusterKey).push({ id: story.id, geo_key: story.geo_key, geo_tier: story.geo_tier });
    assigned.set(entry.itemId, story.id);
  }
  // A story made in this pass and moved up by a later item is simply made in the wider tier.
  for (const story of storyById.values()) {
    if (story.isNew) story.widened = false;
  }
  await writeStories([...storyById.values()], assigned);
  return assigned;
}

// What a listing's, a road project's or a forecast's story says now, from its row: { kind, headline, dek, brief,
// hero? }, or null when the row no longer makes one.
function officialNow(entry) {
  if (entry.isEvent && entry.action) {
    return { kind: 'event:', headline: entry.action.title || eventTitle(entry.title), dek: null, brief: eventBrief(entry.action, entry.outlet, entry.now) };
  }
  if (entry.isRoad && entry.road) {
    return { kind: 'road:', headline: entry.road.name, dek: entry.road.when, brief: roadBrief(entry.road, entry.outlet, entry.now) };
  }
  if (entry.isWeather && entry.weather) {
    return {
      kind: 'weather:',
      headline: entry.weather.headline,
      dek: entry.weather.dek,
      brief: weatherBrief(entry.weather, entry.now),
      hero: weatherHero(entry.weather, entry.weather.headline),
    };
  }
  return null;
}

// A listing's story as refreshOfficial reads it, with its sources' pictures.
const REFRESH_COLUMNS = 'id, cluster_key, headline, dek, brief_status, brief_json, hero_json, updated_at, '
  + 'around_you_story_sources(id, queue_row_id, thumbnail_url)';
const sameJson = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const withoutTime = (brief) => (brief && typeof brief === 'object' ? { ...brief, generated_at: null } : brief);

/**
 * Lets the stories of these rows follow them (story id → the row's entry as the row reads now): a listing's place or
 * time, a road project's dates, a forecast office's newest discussion, and the picture the row's feed gives now (a
 * calendar that adds an event's image gives its story the picture; one that drops it takes it away: CONTRACT §7b).
 * Only what changed is written; reactions, replies, the slug and the post stay. A forecast's story also takes the
 * discussion's time as its update.
 */
async function refreshOfficial(entries) {
  const changed = [];
  const pictures = [];
  for (const batch of chunks([...entries.keys()], 100)) {
    const { data, error } = await supabaseAdmin.from('around_you_stories')
      .select(REFRESH_COLUMNS).in('id', batch);
    if (error) throw error;
    for (const story of data || []) {
      const entry = entries.get(story.id);
      // The row's own source card (same item): its picture as the row has it now.
      const own = entry && (story.around_you_story_sources || []).find((source) => source.queue_row_id === entry.itemId);
      if (own && (own.thumbnail_url || null) !== (entry.thumbnail || null)) {
        pictures.push({ id: own.id, thumbnail_url: entry.thumbnail || null });
      }
      const now = entry && officialNow(entry);
      // Only a story of the row's own kind: a row filed into a news story never rewrites it.
      if (!now || !String(story.cluster_key || '').startsWith(now.kind)) continue;
      if (story.brief_status === 'ready' && story.headline === now.headline && (story.dek || null) === (now.dek || null)
        && sameJson(withoutTime(story.brief_json), withoutTime(now.brief)) && (!now.hero || sameJson(story.hero_json, now.hero))) continue;
      changed.push({ story, entry, now });
    }
  }
  for (const batch of chunks(changed, 20)) {
    const results = await Promise.all(batch.map(async ({ story, entry, now }) => {
      const update = {
        headline: now.headline,
        dek: now.dek,
        brief_status: 'ready',
        brief_json: now.brief,
        brief_updated_at: new Date(entry.now).toISOString(),
      };
      if (now.hero) {
        update.hero_kind = now.hero.kind;
        update.hero_json = now.hero;
      }
      // A newer discussion is the story's update: its source card and its "updated" time say when it was issued.
      const at = entry.isWeather ? entry.at : null;
      if (at && at > (Date.parse(story.updated_at) || 0)) update.updated_at = new Date(at).toISOString();
      const answer = await supabaseAdmin.from('around_you_stories').update(update).eq('id', story.id);
      if (answer.error || !entry.isWeather) return answer;
      return supabaseAdmin.from('around_you_story_sources')
        .update({ original_title: entry.title, ...(at ? { published_at: new Date(at).toISOString() } : {}) })
        .eq('story_id', story.id);
    }));
    const failed = results.find((result) => result.error);
    if (failed) throw failed.error;
  }
  for (const batch of chunks(pictures, 20)) {
    const results = await Promise.all(batch.map(({ id, thumbnail_url: picture }) => supabaseAdmin
      .from('around_you_story_sources').update({ thumbnail_url: picture }).eq('id', id)));
    const failed = results.find((result) => result.error);
    if (failed) throw failed.error;
  }
  return changed.length + pictures.length;
}

// A region that gained a geo_key (AYM-SOURCES' tiers) takes its stories filed under 'region:<id>' along, once per
// process: a story keeps its id, slug, post and thread.
const refiled = new Set();
async function refile(region) {
  if (!region?.geo_key || region.geo_tier === 'state' || refiled.has(region.region)) return;
  const bucket = bucketOfRegion(region);
  const { error } = await supabaseAdmin.from('around_you_stories')
    .update({ geo_key: bucket.geo_key, geo_tier: bucket.geo_tier })
    .eq('geo_key', `region:${region.region}`);
  if (error) throw error;
  refiled.add(region.region);
}

/**
 * Clusters the items of these sections that aren't in a story yet. `sections` are a page's or the history pass's
 * sections with post ids (their items keep the internal fields buildSections gives them), `rowsById` the queue rows
 * behind them, `regionOfItem` an item id → region id map, `regions` the seeder_config rows the items are from,
 * `tierRegions` every active region (with county_fips and metro_code: which towns, counties and metro areas are one
 * family; `regions` when not given) and `sourceRows` the seeder_sources rows by source id (region-aware where the
 * caller has them). Returns item id → story id for every item that is in a story, the ones clustered before included.
 * A family that fails is logged and left for the next pass.
 */
async function clusterSections({ sections, rowsById, regionOfItem, regions, tierRegions = null, sourceRows, now = Date.now() }) {
  const regionById = new Map(regions.map((region) => [region.region, region]));
  await Promise.all(regions.map((region) => refile(region).catch((err) => {
    logger.warn('Around you stories could not be refiled', { region: region.region, error: err.message });
  })));
  const tiers = tiersOf(tierRegions || regions);
  const result = new Map();
  const byFamily = new Map();
  // The listings, road projects and forecasts already in stories, as their rows read now (story id → entry).
  const refresh = new Map();
  for (const section of sections) {
    if (!NEWS_SECTIONS.has(section.id) && !OFFICIAL_SECTIONS.has(section.id)) continue;
    for (const item of section.items) {
      const row = rowsById.get(item.id);
      if (!row || !item.post_id) continue;
      const region = regionById.get(regionOfItem.get(item.id) || row.region);
      const sourceRow = sourceRows instanceof Map ? sourceRows.get(row.source) : null;
      if (row.story_id) {
        result.set(item.id, row.story_id);
        if (OFFICIAL_SECTIONS.has(section.id) && region && !refresh.has(row.story_id)) {
          refresh.set(row.story_id, entryOf(item, section.id, row, region, sourceRow, now));
        }
        continue;
      }
      if (NOT_A_STORY.test(String(item.title || ''))) continue;
      if (!region) continue;
      const entry = entryOf(item, section.id, row, region, sourceRow, now);
      if (!entry.url) continue;
      const root = tiers.rootOf(entry.bucket.geo_key);
      if (!byFamily.has(root)) byFamily.set(root, []);
      byFamily.get(root).push(entry);
    }
  }
  for (const [root, entries] of byFamily) {
    const previous = running.get(root) || Promise.resolve();
    const work = previous.catch(() => {}).then(() => clusterFamily(entries, tiers));
    running.set(root, work);
    try {
      const assigned = await work;
      for (const [itemId, storyId] of assigned) result.set(itemId, storyId);
    } catch (err) {
      logger.warn('Around you stories could not be clustered for a place', { geo_key: root, error: err.message });
    } finally {
      if (running.get(root) === work) running.delete(root);
    }
  }
  if (refresh.size) {
    await refreshOfficial(refresh).catch((err) => {
      logger.warn('Around you listings could not follow their rows', { error: err.message });
    });
  }
  return result;
}

module.exports = {
  cleanPlace,
  clusterSections, eventTitle, eventBrief, normalLink, publishedAt, addToTimeline, STORY_COLUMNS, SOURCE_COLUMNS,
  NOT_A_STORY, roadName, roadOf, eventEnd, eventPlace,
};
