/**
 * Local events from calendar files: each active seeder_sources row of type 'ical' in a region (a library's, a city's,
 * a chamber's). Kept: events starting in the next 7 days, at most 10 per calendar, soonest first (the page's Events
 * section shows five between all calendars; the Events list shows them all), then up to 2 events under way (begun,
 * running over more than one day, ending within 30 days; a drive, a festival week), ending soonest first. Title:
 * "<event> · <weekday, month day, time>" in the region's time zone; one under way says its last day, "<event> ·
 * Through Monday, Jan 4". Body: "At <the event's LOCATION>. From <calendar>." (the "At" part only when the event
 * names a place; Around you's "Coming up" cards read it as the event's place); one under way ends "Through Monday,
 * January 4, 2027." (its last day, which the server reads as the listing's end). The calendar's DESCRIPTION, when it says
 * something, follows as a second paragraph (Today's brief reads it). Its start stays the event's own. Link:
 * the event's own page, else the calendar's site. Picture: the event's own image, when the calendar gives one as a secure
 * link (an IMAGE, or an ATTACH it marks as an image), kept as the row's media_urls and shown from its own address,
 * never copied; never one on a site whose own terms forbid reuse (TERMS_FORBID).
 */

const { DateTime, Duration } = require('luxon');
const { rrulestr } = require('rrule');
const { pacedFetch } = require('../guardedFetch');
const { termsForbid } = require('../stateOutlets');

const DAY_MS = 24 * 3_600_000;
const AHEAD_MS = 7 * DAY_MS;
// An event under way is listed only when it ends within this (a months-long run never holds the shelf), at most this
// many per calendar.
const UNDER_WAY_ENDS_MS = 30 * DAY_MS;
const MAX_UNDER_WAY = 2;
const MAX_PER_CALENDAR = 10;
const MAX_TITLE = 140;
const MAX_PLACE = 120;
const MAX_DESCRIPTION = 400;
// The longest picture link Around you shows (aroundYouService's MAX_PICTURE_LINK_LENGTH).
const MAX_PICTURE_LINK = 2048;

// Lines folded with a leading space or tab are one line (RFC 5545 3.1).
function unfold(text) {
  return String(text || '').replace(/\r\n/g, '\n').replace(/\n[ \t]/g, '').split('\n');
}

const ENTITIES = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', rsquo: '’', lsquo: '‘',
  rdquo: '”', ldquo: '“', hellip: '…',
};

// Some calendars (CivicPlus) put HTML in a text value: "<p>Battle Ground City Hall &ndash; Chambers (2<sup>nd</sup>
// Floor)</p>". The text is kept, the markup dropped.
function htmlText(value) {
  return String(value || '')
    // A block ends a phrase ("<p>Council Chambers</p><p>Review agenda…</p>"); an inline tag does not ("2<sup>nd</sup>").
    .replace(/<\/?(p|div|br|li|ul|ol|tr|td|th|table|h[1-6]|section|article)\b[^>]*>/gi, ' ')
    .replace(/<[^>]*>/g, '')
    .replace(/&#(\d+);/g, (_, code) => { try { return String.fromCodePoint(Number(code)); } catch { return ' '; } })
    .replace(/&#x([0-9a-f]+);/gi, (_, code) => { try { return String.fromCodePoint(parseInt(code, 16)); } catch { return ' '; } })
    .replace(/&([a-z]+);/gi, (match, name) => ENTITIES[name.toLowerCase()] ?? match);
}

function unescape(value) {
  return htmlText(String(value || '')
    .replace(/\\n/gi, ' ')
    .replace(/\\([,;\\])/g, '$1'))
    .replace(/\s+/g, ' ')
    .trim();
}

// Where a property's name and parameters end: the first ':' outside a quoted parameter value, as in
// 'IMAGE;ALTREP="https://…";VALUE=URI:https://…' (RFC 5545 3.2). Parameters are split at ';' the same way. A line whose
// quotes never close is read up to its first ':' as before.
function head(line) {
  const parts = [];
  let from = 0;
  let quoted = false;
  for (let at = 0; at < line.length; at += 1) {
    const char = line[at];
    if (char === '"') {
      quoted = !quoted;
    } else if (!quoted && char === ';') {
      parts.push(line.slice(from, at));
      from = at + 1;
    } else if (!quoted && char === ':') {
      parts.push(line.slice(from, at));
      return { colon: at, parts };
    }
  }
  const colon = line.indexOf(':');
  return colon < 0 ? null : { colon, parts: line.slice(0, colon).split(';') };
}

// "DTSTART;TZID=America/Los_Angeles:20261124T100000" -> { name, params, value }.
function property(line) {
  const found = head(line);
  if (!found) return null;
  const { colon, parts: [name, ...rest] } = found;
  const params = Object.fromEntries(rest.map((part) => {
    const eq = part.indexOf('=');
    return eq < 0 ? [part.toUpperCase(), ''] : [part.slice(0, eq).toUpperCase(), part.slice(eq + 1).replace(/^"|"$/g, '')];
  }));
  return { name: name.toUpperCase(), params, value: line.slice(colon + 1) };
}

// A date-time property (DTSTART, EXDATE value, RECURRENCE-ID) as a wall clock in its own zone: { wall (a luxon
// DateTime in that zone), allDay, zone }. A TZID luxon does not know gives null, so the event is left out rather than
// shown at a guessed hour.
function wallTime(value, params, calendarZone) {
  const text = String(value || '').trim();
  if (params.VALUE === 'DATE' || /^\d{8}$/.test(text)) {
    const wall = DateTime.fromFormat(text.slice(0, 8), 'yyyyMMdd', { zone: calendarZone });
    return wall.isValid ? { wall, allDay: true, zone: calendarZone } : null;
  }
  const zone = text.endsWith('Z') ? 'utc' : (params.TZID || calendarZone);
  const wall = DateTime.fromFormat(text.replace(/Z$/, ''), "yyyyMMdd'T'HHmmss", { zone });
  return wall.isValid ? { wall, allDay: false, zone } : null;
}

// Every instant (ms) a list of EXDATE / RECURRENCE-ID properties names.
function instantsOf(props, calendarZone) {
  const out = new Set();
  for (const prop of props || []) {
    for (const value of String(prop.value || '').split(',')) {
      const time = wallTime(value, prop.params, calendarZone);
      if (time) out.add(time.wall.toMillis());
    }
  }
  return out;
}

function parseCalendar(text) {
  const lines = unfold(text);
  const calendar = { site: null, events: [] };
  let event = null;
  for (const line of lines) {
    if (line === 'BEGIN:VEVENT') { event = { exdates: [], images: [], attachments: [] }; continue; }
    if (line === 'END:VEVENT') { if (event) calendar.events.push(event); event = null; continue; }
    const prop = property(line);
    if (!prop) continue;
    if (!event) {
      if (prop.name === 'X-ORIGINAL-URL') calendar.site = prop.value.trim();
      continue;
    }
    if (prop.name === 'SUMMARY') event.summary = unescape(prop.value);
    else if (prop.name === 'DTSTART') event.start = prop;
    else if (prop.name === 'DTEND') event.end = prop;
    else if (prop.name === 'DURATION') event.duration = prop.value.trim();
    else if (prop.name === 'URL') event.url = prop.value.trim();
    else if (prop.name === 'LOCATION') event.location = unescape(prop.value);
    else if (prop.name === 'DESCRIPTION') event.description = unescape(prop.value);
    else if (prop.name === 'UID') event.uid = prop.value.trim();
    else if (prop.name === 'STATUS') event.status = prop.value.trim().toUpperCase();
    else if (prop.name === 'RRULE') event.rrule = prop.value.trim();
    else if (prop.name === 'EXDATE') event.exdates.push(prop);
    else if (prop.name === 'RECURRENCE-ID') event.recurrence = prop;
    else if (prop.name === 'IMAGE') event.images.push(prop);
    else if (prop.name === 'ATTACH') event.attachments.push(prop);
  }
  return calendar;
}

// A wall clock as rrule's "floating" date (its UTC fields hold the local clock), and back.
function floating(wall) {
  return new Date(Date.UTC(wall.year, wall.month - 1, wall.day, wall.hour, wall.minute, wall.second));
}
function fromFloating(date, zone) {
  return DateTime.fromObject({
    year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate(),
    hour: date.getUTCHours(), minute: date.getUTCMinutes(), second: date.getUTCSeconds(),
  }, { zone });
}

// Every start of an event within [now, now + 7 days]. A repeating event is expanded in its own wall time (so the
// weekday and the hour stay the calendar's across daylight time), minus its EXDATEs and the occurrences another event
// with the same UID replaces (RECURRENCE-ID). A rule that cannot be expanded gives nothing: no event beats a wrong time.
function occurrences(event, calendarZone, now, replaced = new Set()) {
  const first = event.start && wallTime(event.start.value, event.start.params, calendarZone);
  if (!first) return [];
  const inWindow = (at) => at >= now && at <= now + AHEAD_MS;
  if (!event.rrule) {
    const at = first.wall.toMillis();
    return inWindow(at) ? [{ at, allDay: first.allDay, zone: first.zone }] : [];
  }
  try {
    const rule = rrulestr(`RRULE:${event.rrule}`, { dtstart: floating(first.wall) });
    const from = floating(DateTime.fromMillis(now - 24 * 3_600_000, { zone: first.zone }));
    const to = floating(DateTime.fromMillis(now + AHEAD_MS + 24 * 3_600_000, { zone: first.zone }));
    const skipped = instantsOf(event.exdates, calendarZone);
    const out = [];
    for (const date of rule.between(from, to, true)) {
      const wall = fromFloating(date, first.zone);
      if (!wall.isValid) return [];
      const at = wall.toMillis();
      if (!inWindow(at) || skipped.has(at) || replaced.has(at)) continue;
      out.push({ at, allDay: first.allDay, zone: first.zone });
      if (out.length >= MAX_PER_CALENDAR) break;
    }
    return out;
  } catch {
    return [];
  }
}

// When an event ends: its DTEND, else its start plus its DURATION, else (neither given) the end of its one day if it
// is a whole-day event, its start if not.
function endOf(event, first, calendarZone) {
  if (event.end) return wallTime(event.end.value, event.end.params, calendarZone)?.wall || null;
  if (event.duration) {
    const length = Duration.fromISO(event.duration);
    return length.isValid ? first.wall.plus(length) : null;
  }
  return first.allDay ? first.wall.plus({ days: 1 }) : first.wall;
}

// An event under way now: one event (not a repeating series, whose own occurrences are listed as they start) that began
// before now, runs over more than one day (whole days: its last day is a later date than its first; with times: at
// least 24 hours), and ends after now but within UNDER_WAY_ENDS_MS. Gives its start, its end and its last day: the
// date it last runs in the calendar's zone (a whole-day DTEND is the day after, and so is a timed end at midnight).
function underWay(event, calendarZone, now) {
  if (event.rrule) return null;
  const first = event.start && wallTime(event.start.value, event.start.params, calendarZone);
  if (!first) return null;
  const endWall = endOf(event, first, calendarZone);
  if (!endWall?.isValid) return null;
  const at = first.wall.toMillis();
  const end = endWall.toMillis();
  if (!(at < now && end > now && end <= now + UNDER_WAY_ENDS_MS)) return null;
  // In English whatever the server's locale: the server reads "Through <weekday>, <month> <day>, <year>." back.
  const lastDay = DateTime.fromMillis(end - 1, { zone: calendarZone, locale: 'en-US' }).startOf('day');
  const firstDay = DateTime.fromMillis(at, { zone: calendarZone }).startOf('day');
  const multiDay = first.allDay ? lastDay > firstDay : end - at >= DAY_MS;
  return multiDay ? { at, end, lastDay } : null;
}

// "Tuesday, Nov 24, 7:00 PM"; a whole-day event, or one set at exactly midnight (an exhibit's opening day), by date.
function whenLabel(at, allDay, zone) {
  const time = DateTime.fromMillis(at, { zone });
  return allDay || (time.hour === 0 && time.minute === 0) ? time.toFormat('cccc, LLL d') : time.toFormat('cccc, LLL d, h:mm a');
}

function secureLink(value) {
  try {
    const url = new URL(String(value || ''));
    return url.protocol === 'https:' ? url.toString() : null;
  } catch {
    return null;
  }
}

// The event's picture: an IMAGE given as a link (RFC 7986; a full-size, graphic or thumbnail one before a badge-sized
// one), else an ATTACH the calendar marks as an image (FMTTYPE image/…), as "ATTACH;FMTTYPE=image/jpeg:https://…".
// Pictures sent inside the file (base64) are skipped. At most one, https only, never on a TERMS_FORBID site.
function pictureOf(event) {
  const isLink = (prop) => !prop.params.ENCODING && ['', 'URI'].includes(String(prop.params.VALUE || '').toUpperCase());
  const large = (prop) => /(^|,)\s*(FULLSIZE|GRAPHIC|THUMBNAIL)\s*(,|$)/i.test(prop.params.DISPLAY || '');
  const images = (event.images || []).filter(isLink);
  const candidates = [
    ...images.filter(large),
    ...images.filter((prop) => !large(prop)),
    ...(event.attachments || []).filter((prop) => isLink(prop) && /^image\//i.test(prop.params.FMTTYPE || '')),
  ];
  for (const prop of candidates) {
    const link = secureLink(String(prop.value || '').trim());
    if (link && link.length <= MAX_PICTURE_LINK && !termsForbid(link)) return link;
  }
  return null;
}

// The rows for one calendar source row.
// "At Camas Public Library, 625 NE 4th Ave. From Camas Public Library." A place that is only a link (an online event)
// is left out; a trailing period is dropped so the sentence reads once.
function placeOf(event) {
  const text = String(event.location || '')
    // CivicPlus writes "<venue> - <address>", with "- <address>" when the venue is blank.
    .replace(/^[\s\-–—,:;]+/, '')
    // The country adds nothing on a local card.
    .replace(/,?\s*(US|USA|United States)\.?$/i, '')
    .replace(/[.\s]+$/, '')
    .trim();
  if (!text || /^https?:\/\//i.test(text)) return null;
  const place = onceEach(text);
  return place.length > MAX_PLACE ? `${place.slice(0, MAX_PLACE - 1).trimEnd()}…` : place;
}

// A place that names a part twice reads it once: "Downtown Camas, Downtown Camas" → "Downtown Camas" (any case; the
// first one stays). A place without a repeated part is left exactly as written.
function onceEach(text) {
  const parts = text.split(',');
  const seen = new Set();
  const kept = parts.filter((part) => {
    const key = part.trim().toLowerCase();
    if (!key) return true;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  return kept.length === parts.length ? text : kept.map((part) => part.trim()).filter(Boolean).join(', ');
}

// The calendar's own words about the event (its DESCRIPTION), as plain text: a second paragraph of the row's body, after
// the line Around you reads ("At <place>. From <calendar>."), so Today's brief can say what the event offers. A link
// or a bare address says nothing of the event and is left out.
function descriptionOf(event) {
  const text = String(event.description || '').replace(/\s+/g, ' ').trim();
  if (text.length < 12 || /^https?:\/\/\S+$/i.test(text)) return null;
  return text.length > MAX_DESCRIPTION ? `${text.slice(0, MAX_DESCRIPTION - 1).trimEnd()}…` : text;
}

function bodyOf(event, source) {
  const place = placeOf(event);
  const parts = [place ? `At ${place}.` : null, source.display_name ? `From ${source.display_name}.` : null].filter(Boolean);
  return parts.length ? parts.join(' ') : null;
}

function calendarRows(region, source, text, now = Date.now()) {
  const zone = region.timezone || 'America/Los_Angeles';
  const calendar = parseCalendar(text);
  const site = secureLink(calendar.site) || (() => {
    try { return `${new URL(source.url).origin}/`; } catch { return null; }
  })();
  // Occurrences of a series that another event (same UID, RECURRENCE-ID) replaces.
  const replacedBy = new Map();
  for (const event of calendar.events) {
    if (!event.recurrence || !event.uid) continue;
    if (!replacedBy.has(event.uid)) replacedBy.set(event.uid, new Set());
    instantsOf([event.recurrence], zone).forEach((at) => replacedBy.get(event.uid).add(at));
  }
  const found = [];
  const running = [];
  for (const event of calendar.events) {
    if (!event.summary || event.status === 'CANCELLED') continue;
    const replaced = event.rrule && event.uid ? (replacedBy.get(event.uid) || new Set()) : new Set();
    for (const occurrence of occurrences(event, zone, now, replaced)) {
      found.push({ event, ...occurrence });
    }
    const under = underWay(event, zone, now);
    if (under) running.push({ event, ...under });
  }
  const seen = new Set();
  const once = ({ event, at }) => {
    const key = `${event.summary.toLowerCase()}|${at}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  };
  // The week's new events first, then those under way, ending soonest first.
  const listed = [
    ...found.sort((a, b) => a.at - b.at).filter(once),
    ...running.sort((a, b) => a.end - b.end).filter(once).slice(0, MAX_UNDER_WAY),
  ];
  return listed
    .slice(0, MAX_PER_CALENDAR)
    .map(({ event, at, allDay, zone: eventZone, end, lastDay }) => {
      const name = event.summary.length > MAX_TITLE ? `${event.summary.slice(0, MAX_TITLE - 1).trimEnd()}…` : event.summary;
      const body = bodyOf(event, source);
      return {
        source: source.source_id,
        // The same id before and after it starts, so an event keeps its row (and its post) once it is under way.
        feedId: `${event.uid || event.summary}|${at}`,
        category: 'event',
        priority: 2,
        // Under way: after every new event of the week (rows.js keeps a source's lowest ranks).
        rank: lastDay ? end + AHEAD_MS : at,
        startsAt: at,
        title: lastDay
          ? `${name} · Through ${lastDay.toFormat('cccc, LLL d')}`
          : `${name} · ${whenLabel(at, allDay, allDay ? eventZone : zone)}`,
        body: [
          lastDay ? [body, `Through ${lastDay.toFormat('cccc, LLLL d, yyyy')}.`].filter(Boolean).join(' ') : body,
          descriptionOf(event),
        ].filter(Boolean).join('\n\n') || null,
        url: secureLink(event.url) || site,
        picture: pictureOf(event),
      };
    })
    .filter((row) => row.url);
}

// A calendar's address may have come from the source finder (a model reading the open web), so it is read through the
// fetch guard: public addresses only, checked on every connection and redirect.
async function readCalendar(source) {
  const answer = await pacedFetch(source.url, { accept: 'text/calendar, text/plain' });
  if (answer.status !== 200) throw new Error(`HTTP ${answer.status} from ${new URL(answer.url).host}`);
  return answer.body.toString('utf8');
}

module.exports = { readCalendar, calendarRows, parseCalendar };
