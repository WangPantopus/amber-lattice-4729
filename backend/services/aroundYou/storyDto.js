/**
 * Around you's stories as the apps receive them (AYM, December 2, 2026; CONTRACT.md §3.1): the StoryCard of a story
 * row and its sources, and the pieces a card is made of that are worked out rather than stored: the place a story is
 * filed under, its rights (what Pantopus may show of it, and the badge that says so), its pictures and its hero, the
 * reactions it offers and its public link. Pure: the reads are in services/aroundYou/magazine.js.
 */

const { createHash } = require('crypto');
const { stateName } = require('../../utils/usState');
const { haversineM } = require('../seederProvisioningService');
const { storyTopicLabel, primaryTopic } = require('./topics');
const { TERMS_FORBID } = require('./stateOutlets');

const MILE_M = 1609.344;
// The public site a story's link opens (its /news page). A staging or local backend sets PUBLIC_WEB_URL.
const PUBLIC_SITE = () => String(process.env.PUBLIC_WEB_URL || 'https://pantopus.com').trim().replace(/\/+$/, '');

// Reactions are the post's own emoji (utils/postReaction.js); the magazine names them, and a sensitive story offers
// only the calm ones.
const REACTIONS = Object.freeze([
  { emoji: '👍', label: 'Helpful' },
  { emoji: '🎉', label: 'Great news' },
  { emoji: '😮', label: 'Surprising' },
  { emoji: '❤️', label: 'Love this' },
]);
const SENSITIVE_REACTIONS = Object.freeze([
  { emoji: '🙏', label: 'Care' },
  { emoji: '👍', label: 'Helpful' },
  { emoji: '😢', label: 'Sad' },
]);

// The brief a calendar listing, a road project, a forecast or a fact sheet makes without Claude: a story's reader
// works, but it has no public page (publicNews.js serves none) and so no share link, until a written brief.
const UNWRITTEN_MODELS = new Set(['facts-only', 'calendar', 'official-data']);

const ACCENTS = { roads: 'amber', crime: 'red', politics: 'primary', business: 'emerald', kids: 'emerald',
  sports: 'primary', events: 'primary', local: 'primary' };

/** A uuid made from a text: the same story id on every server for the same place and cluster. */
function uuidFrom(text) {
  const hex = createHash('sha256').update(text).digest('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-${(8 + (parseInt(hex[16], 16) % 4)).toString(16)}${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

function slugify(text, max = 70) {
  const slug = String(text || '')
    .normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[’'`]/g, '')
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  if (slug.length <= max) return slug;
  return slug.slice(0, max).replace(/-[^-]*$/, '') || slug.slice(0, max);
}

/** "Clark County, WA", "Portland, OR" ("Portland Metro" in seeder_config), "Washington" for a state region. */
function placeOf(region) {
  const state = String(region?.state || '').toUpperCase();
  if (region?.geo_tier === 'state') return stateName(state) || state || 'Statewide';
  const name = String(region?.display_name || '').trim();
  if (!name) return stateName(state) || '';
  if (name.includes(',')) return name;
  const town = name.replace(/\s+metro(politan)?( area)?$/i, '').trim() || name;
  return state ? `${town}, ${state}` : town;
}

/** The place a region's stories are filed under: { geo_tier, geo_key, state_code, city_slug, place_label }. */
function bucketOfRegion(region) {
  const state = String(region?.state || '').toUpperCase() || null;
  if (region?.geo_tier === 'state') {
    return { geo_tier: 'state', geo_key: region.geo_key || `state:${state}`, state_code: state, city_slug: 'statewide',
      place_label: placeOf(region) };
  }
  const tier = ['place', 'county', 'metro'].includes(region?.geo_tier) ? region.geo_tier
    : (/\bmetro\b/i.test(String(region?.display_name || '')) ? 'metro' : 'county');
  const label = placeOf(region);
  return {
    geo_tier: tier,
    geo_key: region?.geo_key || `region:${region?.region}`,
    state_code: state,
    city_slug: slugify(label.split(',')[0]) || slugify(region?.region) || null,
    place_label: label,
  };
}

/** A state's bucket: where a state outlet's stories (rss:state_xx) are filed, whichever region read them. */
function stateBucket(state) {
  const code = String(state || '').toUpperCase();
  return { geo_tier: 'state', geo_key: `state:${code}`, state_code: code, city_slug: 'statewide',
    place_label: stateName(code) || code };
}

function hostOf(link) {
  try {
    return new URL(String(link)).hostname.replace(/^www\./, '').toLowerCase() || null;
  } catch {
    return null;
  }
}

/**
 * What Pantopus may show of a source's stories: seeder_sources.rights_tier when the column is there (AYM-SOURCES),
 * otherwise an official site (.gov, a locality's .xx.us, a k12 district) is 'civic_full' and anything else
 * 'commercial_brief'.
 */
function rightsOfSource(sourceRow, link) {
  const stored = sourceRow?.rights_tier;
  if (['civic_full', 'open_license', 'commercial_brief', 'partner_full'].includes(stored)) return stored;
  const host = hostOf(sourceRow?.url) || hostOf(link) || '';
  // A .gov, a locality's .xx.us (ci.camas.wa.us) or a school district's k12 site; a plain .us anyone can register.
  if (/\.gov$/.test(host) || /\.[a-z]{2}\.us$/.test(host) || /(^|\.)k12\./.test(host)) return 'civic_full';
  return 'commercial_brief';
}

/** A source card's badge: Official for a civic source, Subscription for a metered outlet, else Free. */
function accessOf(sourceRow, rights) {
  if (rights === 'civic_full') return 'official';
  return String(sourceRow?.access || '').toLowerCase() === 'subscription' ? 'subscription' : 'free';
}

/** A story's rights from its sources': civic only when every source is official, and so on down. */
function storyRights(tiers) {
  const list = (tiers || []).filter(Boolean);
  if (!list.length) return 'commercial_brief';
  if (list.every((tier) => tier === 'civic_full')) return 'civic_full';
  if (list.every((tier) => tier === 'partner_full')) return 'partner_full';
  if (list.every((tier) => ['civic_full', 'open_license'].includes(tier))) return 'open_license';
  return 'commercial_brief';
}

function joinNames(names) {
  const list = [...new Set(names.filter(Boolean))];
  if (list.length <= 1) return list[0] || '';
  if (list.length === 2) return `${list[0]} & ${list[1]}`;
  return `${list.slice(0, -1).join(', ')} & ${list[list.length - 1]}`;
}

/** "Pantopus Local Brief · 3 sources", "Official Civic Brief · WSDOT & C-TRAN", "Full Story · Oregon Capital Chronicle (Free)". */
function rightsBadge(story, sources) {
  const outlets = [...new Set(sources.map((source) => source.outlet_name).filter(Boolean))];
  const count = Math.max(Number(story.source_count) || 0, sources.length, 1);
  if (isEventStory(story)) return `Event listing · ${outlets[0] || 'Local calendar'}`;
  if (story.rights_tier === 'civic_full') return `Official Civic Brief · ${joinNames(outlets.slice(0, 2)) || 'Official source'}`;
  if ((story.rights_tier === 'open_license' || story.rights_tier === 'partner_full') && outlets.length === 1) {
    const access = sources[0]?.access === 'subscription' ? 'Subscription' : 'Free';
    return `Full Story · ${outlets[0]} (${access})`;
  }
  return `Pantopus Local Brief · ${count} ${count === 1 ? 'source' : 'sources'}`;
}

function isEventStory(story) {
  return String(story?.cluster_key || '').startsWith('event:');
}

// A state road project as a story (the clusterer's 'road:' stories, from the feeds job's work-zone rows).
function isRoadStory(story) {
  return String(story?.cluster_key || '').startsWith('road:');
}

// A forecast office's discussion of the weather as a story (the clusterer's 'weather:' stories, one a day per office).
function isWeatherStory(story) {
  return String(story?.cluster_key || '').startsWith('weather:');
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

// A road project's dates as the strip says them, short enough for one line: "Roadwork · Nov 30 – Dec 2", "Roadwork ·
// ends today", "Roadwork tonight · 9 PM – 5 AM" when the feed gives the hours. No year unless it isn't this year's.
function roadworkWhen(summary, timeZone, now = Date.now()) {
  const text = String(summary || '');
  const zone = timeZone || 'America/Los_Angeles';
  const hours = /\b(\d{1,2}(?::\d{2})?\s?[AP]M)\s*(?:-|–|to)\s*(\d{1,2}(?::\d{2})?\s?[AP]M)\b/i.exec(text);
  const nowParts = new Intl.DateTimeFormat('en-US', { timeZone: zone, year: 'numeric', month: 'numeric', day: 'numeric' })
    .formatToParts(new Date(now)).reduce((acc, part) => ({ ...acc, [part.type]: Number(part.value) }), {});
  const day = (month, date, year) => {
    const index = MONTHS.indexOf(String(month).slice(0, 3).toLowerCase());
    return index < 0 ? null : { month: index + 1, date: Number(date), year: Number(year) || null };
  };
  const startMatch = /\bstart(?:s|ed)?\s+([A-Za-z]{3,9})\.?\s+(\d{1,2})(?:,\s*(\d{4}))?/i.exec(text);
  const endMatch = /\bends?\s+([A-Za-z]{3,9})\.?\s+(\d{1,2})(?:,\s*(\d{4}))?/i.exec(text);
  const start = startMatch ? day(startMatch[1], startMatch[2], startMatch[3]) : null;
  const end = endMatch ? day(endMatch[1], endMatch[2], endMatch[3]) : null;
  const isToday = (d) => d && d.month === nowParts.month && d.date === nowParts.day && (!d.year || d.year === nowParts.year);
  const label = (d) => `${MONTHS[d.month - 1][0].toUpperCase()}${MONTHS[d.month - 1].slice(1)} ${d.date}${d.year && d.year !== nowParts.year ? `, ${d.year}` : ''}`;
  if (hours) {
    const tonight = /PM$/i.test(hours[1].trim()) && /AM$/i.test(hours[2].trim());
    return `Roadwork ${tonight ? 'tonight' : 'today'} · ${hours[1].toUpperCase()} – ${hours[2].toUpperCase()}`;
  }
  if (end && isToday(end)) return 'Roadwork · ends today';
  if (start && isToday(start) && !end) return 'Roadwork · starts today';
  // One day says it once ("Roadwork · Dec 10"), never "Dec 10 – Dec 10".
  if (start && end && label(start) === label(end)) return `Roadwork · ${label(start)}`;
  if (start && end) return `Roadwork · ${label(start)} – ${label(end)}`;
  if (end) return `Roadwork · until ${label(end)}`;
  if (start) return `Roadwork · from ${label(start)}`;
  return 'Roadwork';
}

// How far a time zone is ahead of UTC at an instant, in ms (Los Angeles in December: -8 h).
function zoneOffsetMs(at, timeZone) {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
    }).formatToParts(new Date(at));
    const get = (type) => Number(parts.find((part) => part.type === type)?.value);
    return Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second')) - at;
  } catch {
    return 0;
  }
}

// A road project's start and end days from its row ("Started Nov 29; ends Dec 2, 2026."): { start, end } as ISO
// instants at the start of each day in the region's time, either one null when the row doesn't say it. A day the feeds
// job writes without its year is this year's, unless that would put a start it calls past ("Started Dec 29", read in
// January) after today or one it calls coming ("Starts Jan 4", read in December) before today.
function roadDates(summary, timeZone = 'America/Los_Angeles', now = Date.now()) {
  const text = String(summary || '');
  const year = Number(new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric' }).format(new Date(now)));
  // Midnight in the region's time: that day's 00:00 there, as a UTC instant.
  const midnight = (y, month, date) => Date.UTC(y, month, date) - zoneOffsetMs(Date.UTC(y, month, date, 12), timeZone);
  const pick = (pattern) => {
    const match = pattern.exec(text);
    if (!match) return null;
    const month = MONTHS.indexOf(match[1].slice(0, 3).toLowerCase());
    if (month < 0) return null;
    const date = Number(match[2]);
    let at = midnight(Number(match[3]) || year, month, date);
    if (!match[3] && /^started\b/i.test(match[0]) && at > now + 2 * 86_400_000) at = midnight(year - 1, month, date);
    if (!match[3] && /^starts?\b/i.test(match[0]) && !/^started/i.test(match[0]) && at < now - 2 * 86_400_000) {
      at = midnight(year + 1, month, date);
    }
    return new Date(at).toISOString();
  };
  return {
    start: pick(/\bstart(?:s|ed)?\s+([A-Za-z]{3,9})\.?\s+(\d{1,2})(?:,\s*(\d{4}))?/i),
    end: pick(/\bends?\s+([A-Za-z]{3,9})\.?\s+(\d{1,2})(?:,\s*(\d{4}))?/i),
  };
}

// What a road project's row says its lanes do: the feeds job's words for WZDx's vehicle_impact after the dates
// ("Starts Dec 10; ends Dec 10, 2026. All lanes open."), the most closed first; null when the row doesn't say.
const LANE_WORDS = Object.freeze(['All lanes closed', 'Some lanes closed', 'One lane, taking turns',
  'A temporary traffic signal', 'Flaggers on the road', 'All lanes open']);
function laneImpact(text) {
  const said = String(text || '');
  return LANE_WORDS.find((words) => said.includes(`${words}.`)) || null;
}

// A state road project's route as people say it: interstates as I-5, US highways as US 101, the rest as the state's own
// (SR 14 in Washington, OR 217 in Oregon, Route 9 elsewhere).
const INTERSTATES = new Set(['5', '8', '10', '15', '25', '29', '35', '40', '44', '55', '64', '65', '70', '75', '80', '81',
  '82', '84', '85', '90', '94', '95', '182', '205', '405', '705', '105', '215', '235', '270', '275', '285', '295', '435',
  '465', '494', '635', '680', '694', '805', '880']);
const US_ROUTES = { WA: new Set(['2', '12', '97', '101', '195', '395', '730']), OR: new Set(['20', '26', '30', '95', '97', '101', '197', '199', '395', '730']) };
function routeName(number, state) {
  const code = String(state || '').toUpperCase();
  const bare = String(number).replace(/^0+/, '');
  if (INTERSTATES.has(bare)) return `I-${bare}`;
  if (US_ROUTES[code]?.has(bare)) return `US ${bare}`;
  if (code === 'WA') return `SR ${bare}`;
  if (code === 'OR') return `OR ${bare}`;
  return `Route ${bare}`;
}


function reactionPalette(isSensitive) {
  return (isSensitive ? SENSITIVE_REACTIONS : REACTIONS).map((reaction) => ({ ...reaction }));
}

function briefIsWritten(story) {
  return story?.brief_status === 'ready' && story?.brief_json && !UNWRITTEN_MODELS.has(story.brief_json.model);
}

// The [n] citations a brief's own text makes (In 15 Seconds and its sections).
function citationsIn(brief) {
  const found = new Set();
  const texts = [...(Array.isArray(brief?.in_15_seconds) ? brief.in_15_seconds : []),
    ...(Array.isArray(brief?.sections) ? brief.sections : []).flatMap((section) => (Array.isArray(section?.paragraphs) ? section.paragraphs : []))];
  for (const text of texts) for (const match of String(text).matchAll(/\[(\d{1,3})\]/g)) found.add(Number(match[1]));
  return found;
}

/**
 * A brief as the sources still listed under it stand behind it (`sources`: the story's sources once the left-out
 * ones are gone: quarantined, paused by their site's terms, on a site whose terms forbid our use): a [n] whose source
 * is gone is taken out, and so is an In 15 Seconds line only such sources stood behind. Until the brief is written
 * again (briefGenerator's rewrite on the next open), no reader sees a citation that leads nowhere.
 */
function briefWithSources(brief, sources) {
  if (!brief || typeof brief !== 'object') return brief;
  const kept = new Set((sources || []).map((source) => Number(source.citation_index)));
  const gone = [...citationsIn(brief)].filter((n) => !kept.has(n));
  if (!gone.length) return brief;
  // The space before a gone citation goes with it: "… in its report [1]." → "… in its report."
  const without = (text) => String(text).replace(/\s*\[(\d{1,3})\]/g, (all, n) => (kept.has(Number(n)) ? all : ''));
  const onlyGone = (text) => {
    const cited = [...String(text).matchAll(/\[(\d{1,3})\]/g)].map((match) => Number(match[1]));
    return cited.length > 0 && cited.every((n) => !kept.has(n));
  };
  return {
    ...brief,
    in_15_seconds: (Array.isArray(brief.in_15_seconds) ? brief.in_15_seconds : []).filter((line) => !onlyGone(line)).map(without),
    sections: (Array.isArray(brief.sections) ? brief.sections : []).map((section) => ({
      ...section, paragraphs: (Array.isArray(section?.paragraphs) ? section.paragraphs : []).map(without),
    })),
  };
}

// A story's living timeline as the sources still listed under it stand behind it, where it is read (it stays whole in
// the table, so a source approved again brings its entries back): an entry only left-out sources reported goes; the
// others keep only the citations that still lead somewhere, and the first one left is where the story was first
// reported.
function timelineWithSources(timeline, sources) {
  const kept = new Set((sources || []).map((source) => Number(source.citation_index)));
  const shown = [];
  let firstAt = -1;
  (Array.isArray(timeline) ? timeline : []).forEach((entry, index) => {
    const cited = Array.isArray(entry?.citation_indexes) ? entry.citation_indexes.map(Number) : [];
    const still = cited.filter((n) => kept.has(n));
    if (cited.length && !still.length) return;
    if (firstAt < 0) firstAt = index;
    shown.push({ ...entry, citation_indexes: still });
  });
  // The story's first report was a left-out source's: the first entry shown is where the listed sources first reported.
  if (firstAt > 0 && shown[0]?.label === 'Update') shown[0] = { ...shown[0], label: 'First reported' };
  return shown;
}

/** The public page's path, "/news/wa/clark-county/<slug>", once there is a written brief to show there. */
function publicPath(story) {
  if (!briefIsWritten(story) || !story.slug || !story.city_slug || !story.state_code) return null;
  return `/news/${String(story.state_code).toLowerCase()}/${story.city_slug}/${story.slug}`;
}

function shareUrl(story) {
  const path = publicPath(story);
  return path ? `${PUBLIC_SITE()}${path}` : null;
}

const MONEY = /\$\s?\d[\d,]*(?:\.\d+)?\s*(?:billion|million|thousand|[BMK])?\b/i;
const ROAD = /\b(?:I|SR|US|Hwy|Highway|State Route|Interstate)[\s-]*(\d{1,3})\b/;
const VOTE = /\b(\d{1,2})\s?[-–]\s?(\d{1,2})\s+vote\b/i;
const PERCENT = /\b\d{1,3}(?:\.\d+)?\s?%/;

function shortMoney(text) {
  const match = MONEY.exec(text);
  if (!match) return null;
  return match[0].replace(/\s+/g, ' ').replace(/\s?(billion)\b/i, 'B').replace(/\s?(million)\b/i, 'M')
    .replace(/\s?(thousand)\b/i, 'K').replace(/\$\s/, '$').trim();
}

function roadLabel(text) {
  const match = ROAD.exec(text);
  if (!match) return null;
  const prefix = /^(I|Interstate)\b/i.test(match[0]) ? 'I' : (/^US\b/.test(match[0]) ? 'US' : 'SR');
  return `${prefix}-${match[1]}`;
}

function shortLine(text, max = 64) {
  const plain = String(text || '').replace(/\s+/g, ' ').trim();
  if (plain.length <= max) return plain;
  const cut = plain.slice(0, max - 1);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(' '), 30)).replace(/[\s,;:.–—-]+$/, '')}…`;
}

function dateParts(at, timeZone) {
  const date = new Date(at);
  const zone = timeZone || 'America/Los_Angeles';
  try {
    return {
      day: new Intl.DateTimeFormat('en-US', { timeZone: zone, weekday: 'short', month: 'short', day: 'numeric' }).format(date),
      short: new Intl.DateTimeFormat('en-US', { timeZone: zone, month: 'short', day: 'numeric' }).format(date),
      time: new Intl.DateTimeFormat('en-US', { timeZone: zone, hour: 'numeric', minute: '2-digit' }).format(date)
        .replace(':00', ''),
    };
  } catch {
    const iso = date.toISOString();
    return { day: iso.slice(0, 10), short: iso.slice(5, 10), time: iso.slice(11, 16) };
  }
}

// The same site: an official source's own picture ("www.cityofx.gov" and "cityofx.gov" are one site).
function sameSite(a, b) {
  const x = String(a || '').replace(/^www\./, '');
  const y = String(b || '').replace(/^www\./, '');
  return Boolean(x && y) && (x === y || x.endsWith(`.${y}`) || y.endsWith(`.${x}`));
}

// Only a web address leaves the server in an Around you payload (the apps open an outlet's link only when it is an
// http(s) address; dev's security audit, December 2026): a feed or a model never hands them a javascript:, data: or
// intent: link. The address is returned as stored, or null.
function httpUrl(value) {
  if (typeof value !== 'string' || !value.trim()) return null;
  try {
    const { protocol } = new URL(value.trim());
    return protocol === 'https:' || protocol === 'http:' ? value.trim() : null;
  } catch {
    return null;
  }
}

/** An action item as it leaves the server: its link only when it is a web address. */
function safeAction(action) {
  if (!action || typeof action !== 'object') return null;
  return { ...action, url: httpUrl(action.url) };
}

// A story's pictures (CONTRACT §7b; founder, 2026-12-03: "they need to come back all of them everywhere"): the
// pictures its sources' own feeds gave, shown from the outlet's own https address (never copied, resized or re-hosted),
// credited to the outlet and linked to its article, the way the curator's posts showed them (founder, 2026-11-15).
const MAX_STORY_PICTURES = 4;
const MAX_PICTURE_LINK = 2048;
// A picture whose address says it is smaller than this on its longer side (a feed's 150 px thumbnail) comes after the
// full-size ones: it fills a row's tile, not a hero.
const SMALL_PICTURE_PX = 300;
// A picture from a site whose own terms forbid what Pantopus does (stateOutlets' TERMS_FORBID) never shows, wherever
// its address names the site: on the site itself or through a photo service ("i0.wp.com/www.civilbeat.org/…").
const FORBIDDEN_PICTURE = new RegExp(`(?:^|[^a-z0-9-])(?:${Object.keys(TERMS_FORBID)
  .map((site) => site.replace(/\./g, '\\.')).join('|')})(?:[^a-z0-9-]|$)`, 'i');

/** Whether a picture's address is on (or names) a site whose terms forbid our use. */
function forbiddenPicture(link) {
  return FORBIDDEN_PICTURE.test(String(link || ''));
}

/** A picture's address when an app may load it as is: a secure web address, never one on a forbidden site; else null. */
function securePicture(value) {
  if (typeof value !== 'string') return null;
  const link = value.trim();
  if (!link || link.length > MAX_PICTURE_LINK || /\s/.test(link)) return null;
  try {
    if (new URL(link).protocol !== 'https:') return null;
  } catch {
    return null;
  }
  return forbiddenPicture(link) ? null : link;
}

// The size a picture's address says it is, its longer side in pixels ("…-1024x683.jpg", "?w=800", "&height=1200",
// "?fit=1024%2C683"), or null when it doesn't say.
function pictureSize(link) {
  const sides = [];
  const named = /-(\d{2,5})x(\d{2,5})\.(?:jpe?g|png|webp|gif|avif)(?:$|[?#])/i.exec(link);
  if (named) sides.push(Number(named[1]), Number(named[2]));
  for (const match of link.matchAll(/[?&](?:w|width|h|height)=(\d{2,5})(?=&|#|$)/gi)) sides.push(Number(match[1]));
  const fit = /[?&](?:fit|resize)=(\d{2,5})(?:%2C|,)(\d{2,5})/i.exec(link);
  if (fit) sides.push(Number(fit[1]), Number(fit[2]));
  return sides.length ? Math.max(...sides) : null;
}

/**
 * A story's pictures, best first, at most 4 and one per source: an official site's own photo of its work first, then
 * each source's picture in the story's source order (citation order), a picture its address says is small after the
 * full-size ones. `sources` are the story's sources as a read has them (left-out ones already gone); a source whose
 * own link is on a forbidden site, or that has no web link, gives none. Each is { url, alt, credit: "Photo: <Outlet>",
 * license: "Shown from <outlet's site>", link: the outlet's article }.
 */
function storyPictures(sources = []) {
  const seen = new Set();
  const found = [];
  for (const source of sources) {
    const url = securePicture(source?.thumbnail_url);
    // Credited and linked: a source the reader can't link (no web address) lends no picture.
    const link = httpUrl(source?.original_url);
    if (!url || !link || seen.has(url) || forbiddenPicture(link)) continue;
    const site = source.outlet_domain || hostOf(link);
    const outlet = String(source.outlet_name || '').replace(/\s+/g, ' ').trim() || site;
    if (!outlet || !site) continue;
    seen.add(url);
    const size = pictureSize(url);
    found.push({
      official: source.access === 'official' && sameSite(hostOf(url), site),
      small: size !== null && size < SMALL_PICTURE_PX,
      order: Number(source.citation_index) || found.length + 1,
      item: {
        url,
        alt: shortLine(source.original_title, 160) || `Photo from ${outlet}`,
        credit: `Photo: ${outlet}`,
        license: `Shown from ${String(site).replace(/^www\./, '')}`,
        link,
      },
    });
  }
  return found
    .sort((a, b) => (Number(b.official) - Number(a.official)) || (Number(a.small) - Number(b.small)) || (a.order - b.order))
    .slice(0, MAX_STORY_PICTURES)
    .map(({ item }) => item);
}

/**
 * The pictures an outlet's feed gave one item (a queue row's media_urls, with media_types beside them), as its post
 * carries them: images only, each a secure web address an app can load as is and never on a forbidden site; at most 4.
 */
function rowPictures(row) {
  const types = Array.isArray(row?.media_types) ? row.media_types : [];
  const links = Array.isArray(row?.media_urls) ? row.media_urls : [];
  const kept = [];
  links.forEach((value, index) => {
    if ((types[index] || 'image') !== 'image') return;
    const link = securePicture(value);
    if (link && !kept.includes(link)) kept.push(link);
  });
  return kept.slice(0, MAX_STORY_PICTURES);
}

/** A story's first picture as a row's tile, a shelf card or a briefing row draws it: { url, credit }, or null. */
function storyThumbnail(sources = []) {
  const [first] = storyPictures(sources);
  return first ? { url: first.url, credit: first.credit } : null;
}

/**
 * A story's hero when it has no picture and none of its own (hero_json is written by the brief, which may find a
 * place to map or a figure): a calendar card for an event, a stat card when its headline carries a figure (a dollar
 * amount, a road, a vote, a share), otherwise the typographic masthead.
 */
function defaultHero(story, sources = [], timeZone = null) {
  const topic = primaryTopic(story.topics || [], story.headline);
  const label = storyTopicLabel(topic) || 'Local news';
  const place = String(story.place_label || '').split(',')[0];
  const eyebrow = `${label}${place ? ` · ${place}` : ''}`.toUpperCase();
  const accent = story.is_sensitive ? 'red' : (ACCENTS[topic] || 'primary');
  const outlets = joinNames(sources.map((source) => source.outlet_name).slice(0, 3));
  const action = story.brief_json?.action_item;
  if (isEventStory(story) && action?.starts_at) {
    const when = dateParts(action.starts_at, action.timezone || timeZone);
    // An event under way (started before now, with a last day): until when it runs.
    const last = action.ends_at && Date.parse(action.starts_at) < Date.now()
      ? dateParts(action.ends_at, action.timezone || timeZone) : null;
    if (last) {
      return {
        kind: 'stat',
        eyebrow: `EVENT${place ? ` · ${place.toUpperCase()}` : ''}`,
        value: `Through ${last.day}`,
        sub_value: outlets || null,
        accent: 'primary',
        chips: ['Under way', action.place_label].filter(Boolean),
        tile_value: last.short,
        tile_caption: 'Through',
      };
    }
    return {
      kind: 'stat',
      eyebrow: `EVENT${place ? ` · ${place.toUpperCase()}` : ''}`,
      value: action.all_day ? when.day : `${when.day} · ${when.time}`,
      sub_value: outlets || null,
      accent: 'primary',
      chips: [action.all_day ? 'All day' : when.time, action.place_label].filter(Boolean),
      tile_value: when.short,
      tile_caption: action.all_day ? 'All day' : when.time,
    };
  }
  const text = `${story.headline || ''}`;
  const money = shortMoney(text);
  const road = roadLabel(text);
  const vote = VOTE.exec(text);
  const percent = PERCENT.exec(text);
  const value = money || road || (vote ? `${vote[1]}–${vote[2]} vote` : null) || (percent ? percent[0].replace(/\s/g, '') : null);
  const count = Math.max(Number(story.source_count) || 0, sources.length, 1);
  if (value) {
    // The line under the figure says what it is, never the headline again (it is right below): a road project's dates.
    const dates = isRoadStory(story) ? String(story.dek || '').replace(/\.\s*$/, '').trim() : '';
    return {
      kind: 'stat',
      eyebrow,
      value,
      sub_value: dates && dates.length <= 80 ? dates : null,
      accent,
      chips: [`${count} ${count === 1 ? 'source' : 'sources'}`, outlets].filter(Boolean),
      tile_value: value.length > 8 ? value.split(' ')[0] : value,
      tile_caption: road ? 'Roadwork' : label,
    };
  }
  return {
    kind: 'typography',
    eyebrow,
    callout: shortLine(story.headline, 72),
    caption: outlets ? `Reported by ${outlets}` : label,
  };
}

/**
 * Future-ready validated video clips attached to a story (from `hero_json.videos` or a source carrying a `video_url`),
 * never from a site whose terms forbid our use. Each is `{ url, poster_url, duration_sec, captions_url, title, credit,
 * license, link }`. Empty until sources/feeds populate video clips.
 */
const MAX_STORY_VIDEOS = 2;

function storyVideos(story, sources = []) {
  const seen = new Set();
  const out = [];
  const push = (raw, fallbackSource = null) => {
    if (!raw || typeof raw !== 'object' || out.length >= MAX_STORY_VIDEOS) return;
    const url = securePicture(raw.url);
    if (!url || seen.has(url)) return;
    const link = httpUrl(raw.link || fallbackSource?.original_url);
    if (link && forbiddenPicture(link)) return;
    const site = fallbackSource?.outlet_domain || (link ? hostOf(link) : hostOf(url));
    const outlet = String(raw.credit || fallbackSource?.outlet_name || '').replace(/^Video:\s*/i, '').replace(/\s+/g, ' ').trim() || site;
    const duration = Number(raw.duration_sec);
    seen.add(url);
    out.push({
      url,
      poster_url: securePicture(raw.poster_url) || securePicture(fallbackSource?.thumbnail_url) || null,
      duration_sec: Number.isFinite(duration) && duration > 0 && duration <= 7200 ? Math.round(duration) : null,
      captions_url: securePicture(raw.captions_url) || null,
      title: shortLine(raw.title || fallbackSource?.original_title || story?.headline, 160) || 'Story video',
      credit: outlet ? `Video: ${outlet}` : 'Video',
      license: (typeof raw.license === 'string' && shortLine(raw.license, 80))
        || (site ? `Shown from ${String(site).replace(/^www\./, '')}` : ''),
      link: link || null,
    });
  };
  if (Array.isArray(story?.hero_json?.videos)) {
    // A stored clip is credited to the source it came from (its link's or its own site), never to whichever source
    // the story happens to list first.
    for (const item of story.hero_json.videos) {
      const site = hostOf(httpUrl(item?.link) || '') || hostOf(securePicture(item?.url) || '');
      const plain = (host) => String(host || '').replace(/^www\./, '').toLowerCase();
      push(item, (site && sources.find((source) => plain(source?.outlet_domain) === plain(site))) || null);
    }
  }
  for (const source of sources) {
    if (source?.video_url) push({ url: source.video_url, poster_url: source.thumbnail_url, duration_sec: source.video_duration_sec }, source);
  }
  return out;
}

/** Add viewer distance metadata to a map hero when the read knows where the viewer is. */
function withMapDistance(storedHero, viewerPoint = null) {
  const hero = { ...storedHero };
  if (hero.kind !== 'map') return hero;
  delete hero.distance_miles;
  delete hero.distance_label;
  const lat = Number(hero.lat);
  const lng = Number(hero.lng);
  if (viewerPoint && Number.isFinite(lat) && Number.isFinite(lng)) {
    const meters = haversineM(Number(viewerPoint.latitude), Number(viewerPoint.longitude), lat, lng);
    if (Number.isFinite(meters)) {
      const miles = Math.round((meters / MILE_M) * 10) / 10;
      hero.distance_miles = miles;
      hero.distance_label = miles < 0.2 ? 'In your area' : `${miles} mi from your area`;
    }
  }
  return hero;
}

/**
 * The story's non-photo context hero (map pin or civic stat figure) kept alongside a photo hero so the Story Reader
 * can offer a `Photos | Map` (or `Photos | Key figure`) switcher and inline location strip without losing the map when
 * outlet photos exist. Returns null when the story has no map or stat context.
 */
function contextHeroOf(story, sources = [], { viewerPoint = null, timeZone = null } = {}) {
  const stored = story?.hero_json && typeof story.hero_json === 'object' ? story.hero_json : null;
  if (stored && (stored.kind === 'map' || stored.kind === 'stat')) {
    return withMapDistance(stored, viewerPoint);
  }
  const fallback = defaultHero(story, sources, timeZone);
  return fallback?.kind === 'stat' ? fallback : null;
}

/**
 * The story's hero: its pictures when its sources gave any (CONTRACT §7b: a picture wins over a stored map or figure,
 * which stay on the row for when no picture is left), else the hero as stored (a map pin, a stat the brief found) or its
 * default; a map gets the viewer's distance when the read knows where they are. `pictures` are storyPictures(sources)
 * when the caller has them already.
 */
function heroOf(story, sources, { viewerPoint = null, timeZone = null, pictures = null } = {}) {
  const items = pictures || storyPictures(sources);
  if (items.length) return { kind: 'licensed_media', items };
  const stored = story.hero_json && typeof story.hero_json === 'object' ? story.hero_json : null;
  // A stored licensed_media hero (an official photo an older brief kept) is its sources' picture: with none of them
  // left, the story takes its default.
  if (!stored || !['map', 'stat', 'typography'].includes(stored.kind)) {
    return defaultHero(story, sources, timeZone);
  }
  return withMapDistance(stored, viewerPoint);
}

/** A source as the reader lists it, or null when its link is not a web address (the reader leaves it out). */
function sourceDto(source) {
  const link = httpUrl(source.original_url);
  if (!link) return null;
  return {
    id: source.id,
    citation_index: Number(source.citation_index) || 1,
    outlet_name: source.outlet_name,
    outlet_domain: source.outlet_domain || null,
    access: source.access || 'free',
    original_title: source.original_title,
    original_url: link,
    // The outlet's picture as the hero shows it: a secure address, never on a site whose terms forbid our use.
    thumbnail_url: securePicture(source.thumbnail_url),
    published_at: source.published_at || null,
  };
}

// An outlet's summary the feed cut ("… Officials say … mitigation strategies…"): its whole sentences, when it has
// some (never cut after a short form: "Army Maj. Nidal Hasan", "the U.S. military").
const SHORT_FORM_END = /(?:\b(?:St|Mt|Ft|No|Co|Jr|Sr|Dr|Gov|Sen|Rep|Rd|Ave|Blvd|Hwy|Pkwy|Maj|Gen|Col|Capt|Lt|Sgt|Mr|Mrs|Ms|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sept?|Oct|Nov|Dec|vs|etc|Inc|Corp)|\b[A-Z]|U\.S)\.$/;
function wholeSentences(text) {
  const plain = String(text || '').replace(/\s+/g, ' ').trim();
  if (!plain || !/(…|\.\.\.)$/.test(plain)) return plain || null;
  const parts = [];
  for (const part of plain.split(/(?<=[.!?])\s+(?=["“‘(A-Z0-9])/)) {
    if (parts.length && SHORT_FORM_END.test(parts[parts.length - 1])) parts[parts.length - 1] += ` ${part}`;
    else parts.push(part);
  }
  const kept = parts.slice(0, -1).join(' ');
  return parts.length > 1 && kept.length >= 40 ? kept : plain;
}

function latestOf(values) {
  return values.map((value) => Date.parse(value)).filter(Number.isFinite).reduce((max, at) => Math.max(max, at), 0);
}

/**
 * The StoryCard (CONTRACT §3.1) of a story row and its sources (in citation order). `post` is the anchor post in the
 * feed's shape as the viewer sees it, or null; `viewerPoint` ({ latitude, longitude }) adds a map hero's distance.
 */
function storyCard(story, sources = [], { post = null, viewerPoint = null, timeZone = null } = {}) {
  const ordered = [...sources].sort((a, b) => (a.citation_index - b.citation_index));
  const topic = primaryTopic(story.topics || [], story.headline);
  const ready = story.brief_status === 'ready' && story.brief_json;
  // Updated: the newest source's time (a story that gains a source moves; a brief written later doesn't).
  const updated = latestOf([story.published_at, ...ordered.map((source) => source.published_at || source.added_at)]);
  const timeline = Array.isArray(story.timeline_json) ? story.timeline_json : [];
  const pictures = storyPictures(ordered);
  const hero = heroOf(story, ordered, { viewerPoint, timeZone, pictures });
  const contextHero = hero.kind === 'licensed_media'
    ? contextHeroOf(story, ordered, { viewerPoint, timeZone })
    : null;
  const videos = storyVideos(story, ordered);
  return {
    id: story.id,
    post_id: story.post_id || null,
    slug: story.slug || null,
    share_url: httpUrl(shareUrl(story)),
    headline: story.headline,
    dek: wholeSentences(story.dek),
    topic,
    topic_label: storyTopicLabel(topic) || 'Local news',
    topics: Array.isArray(story.topics) ? story.topics : [],
    geo_tier: story.geo_tier,
    place_label: story.place_label || '',
    rights_tier: story.rights_tier || 'commercial_brief',
    rights_badge: rightsBadge(story, ordered),
    brief_status: story.brief_status || 'pending',
    is_sensitive: Boolean(story.is_sensitive),
    source_count: Math.max(Number(story.source_count) || 0, ordered.length),
    sources_preview: ordered.slice(0, 3).map((source) => ({ outlet_name: source.outlet_name, access: source.access || 'free' })),
    has_official: ordered.some((source) => source.access === 'official'),
    read_minutes: ready ? (Number(story.brief_json.read_minutes) || 1) : null,
    timeline_count: timeline.length,
    published_at: new Date(story.published_at).toISOString(),
    updated_at: new Date(updated || Date.parse(story.updated_at) || Date.now()).toISOString(),
    hero,
    context_hero: contextHero,
    videos,
    // The story's first picture for a row's tile, a shelf card and the lead (CONTRACT §7b), or null.
    thumbnail: pictures.length ? { url: pictures[0].url, credit: pictures[0].credit } : null,
    action_item: ready ? safeAction(story.brief_json.action_item) : null,
    reaction_palette: reactionPalette(story.is_sensitive),
    post,
  };
}

// ---------------------------------------------------------------------------------------------------------------
// A listing's place on a shelf card
// ---------------------------------------------------------------------------------------------------------------

const STREET_END = /^(street|st|avenue|ave|road|rd|drive|dr|lane|ln|boulevard|blvd|way|court|ct|place|pl|parkway|pkwy|highway|hwy|circle|cir|terrace|ter|trail|trl|loop|crossing|xing|square|sq|plaza|run|pike|row)\.?$/i;
const SUITE = /^(suite|ste\.?|unit|apt\.?|#\S*|room|rm\.?)$/i;

// "109 SW 1st Street Battle Ground WA 98604" → { street: '109 SW 1st Street', town: 'Battle Ground' }; the town is
// what follows the street's last word (or its suite) before the state and ZIP, or `knownTown` when the address ends
// with it. Null when the text isn't an address.
function addressParts(text, knownTown = null) {
  // "… Camas WA 98607", "… Camas, WA, 98607" (some calendars put a comma before the ZIP), "… Camas, WA".
  const match = /^(.*?)[,\s]+([A-Z]{2}),?\s+\d{5}(?:-\d{4})?\s*$/.exec(text) || /^(.*?),\s*([A-Z]{2})\s*$/.exec(text);
  const body = (match ? match[1] : text).replace(/,\s*$/, '').trim();
  const words = body.split(/[\s,]+/).filter(Boolean);
  let cut = -1;
  for (let index = 0; index < words.length; index += 1) {
    const word = words[index];
    if (STREET_END.test(word) || /\d/.test(word)) cut = index;
    else if (SUITE.test(word) && index + 1 < words.length) { cut = index + 1; index += 1; }
  }
  let town = match ? words.slice(cut + 1).join(' ') : '';
  let street = words.slice(0, cut + 1).join(' ');
  if (knownTown && body.toLowerCase().endsWith(knownTown.toLowerCase()) && (!town || town.length > knownTown.length)) {
    town = knownTown;
    street = body.slice(0, body.length - knownTown.length).replace(/[\s,]+$/, '');
  }
  street = street.replace(/\s+(suite|ste\.?|unit|apt\.?|room|rm\.?)\s+\S+$/i, '').trim();
  if (!street && !town) return null;
  return { street: /^\d/.test(street) ? street : '', town: town || null };
}

/**
 * A listing's place as a shelf card says it: the venue's name ("Battle Ground City Hall – City Council Chambers (2nd
 * Floor) - 109 SW 1st Street Battle Ground WA 98604" → "Battle Ground City Hall"), with its town when that isn't the
 * edition's and the name doesn't say it ("Playmakers Sports Bar & Grill, Ridgefield"); a bare address as "<street>,
 * <town>" without the ZIP; a town alone as the town. `place` is the calendar's LOCATION as plain words (the calendar
 * entry keeps all of it), `homeTown` the edition's town, `calendarTown` the calendar's own ("City of Lakeway" →
 * "Lakeway"), used when the address doesn't name one.
 */
function shortPlace(place, { homeTown = null, calendarTown = null } = {}) {
  // A calendar that names its venue twice ("Downtown Camas, Downtown Camas") names it once.
  const text = [...new Set(String(place || '').replace(/\s+/g, ' ').replace(/[\s…]+$/, '').trim()
    .split(/\s*,\s*/).map((part) => part.trim()))].join(', ');
  if (!text) return null;
  let parts = text.split(/\s+[-–—]\s+/);
  // A venue run straight into its address ("The Black Pearl on the Columbia 56 S. First Street Washougal WA 98671").
  const runOn = parts.length === 1 && /^(\D*?[a-z])\s+(\d{1,6}\s+\S.*\s[A-Z]{2}\s+\d{5}(?:-\d{4})?)$/.exec(text);
  if (runOn && addressParts(runOn[2])?.street) parts = [runOn[1], runOn[2]];
  const first = parts[0].split(/\s*\(/)[0].trim();
  const venue = /^\d/.test(first) ? null : first;
  const address = addressParts(venue ? parts.slice(1).join(' - ') : text, calendarTown);
  // The address's own town, else the calendar's (a cut LOCATION may have lost it).
  const town = address?.town || calendarTown || null;
  const same = (a, b) => Boolean(a && b) && a.toLowerCase() === b.toLowerCase();
  if (venue && !addressParts(venue)?.street) {
    // A venue that is only a town ("Jonestown TX 78645") reads as the town.
    const only = /^(.*?)[,\s]+[A-Z]{2}\s+\d{5}/.exec(venue)?.[1];
    if (only && !/\d/.test(only)) return only;
    const named = town && !same(town, homeTown) && !venue.toLowerCase().includes(town.toLowerCase());
    return named ? `${venue}, ${town}` : venue;
  }
  if (address?.street) return town ? `${address.street}, ${town}` : address.street;
  return town || (venue || text);
}

/** The town a calendar is the government of: "City of Lakeway", "Town of Yacolt" → "Lakeway", "Yacolt". */
function calendarTownOf(name) {
  const town = /^(?:city|town|village|borough|township) of (.+)$/i.exec(String(name || '').trim())?.[1]?.trim();
  // "City of Pflugerville meetings" is a calendar of Pflugerville's.
  return town ? town.replace(/\s+(meetings?|events?|calendars?|agendas?|community|main|news|closures?)(\s+calendar)?$/i, '').trim() || null : null;
}

module.exports = {
  citationsIn,
  briefWithSources,
  timelineWithSources,
  REACTIONS,
  shortPlace,
  calendarTownOf,
  SENSITIVE_REACTIONS,
  UNWRITTEN_MODELS,
  uuidFrom,
  slugify,
  placeOf,
  bucketOfRegion,
  stateBucket,
  hostOf,
  rightsOfSource,
  accessOf,
  storyRights,
  rightsBadge,
  isEventStory,
  isRoadStory,
  isWeatherStory,
  roadworkWhen,
  roadDates,
  laneImpact,
  LANE_WORDS,
  routeName,
  reactionPalette,
  briefIsWritten,
  publicPath,
  shareUrl,
  defaultHero,
  storyPictures,
  storyThumbnail,
  storyVideos,
  rowPictures,
  securePicture,
  forbiddenPicture,
  contextHeroOf,
  heroOf,
  sourceDto,
  httpUrl,
  safeAction,
  storyCard,
  dateParts,
  joinNames,
};
