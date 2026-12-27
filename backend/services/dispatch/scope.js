'use strict';

/**
 * The ScopePacket of a dispatch (Real-World Dispatch, Stage 2; D2-INV-2): the only facts an invited business reads
 * before the job is theirs. A fixed set of keys, written here and nowhere else:
 *
 *   schema_version, category, category_label, category_source, summary, urgency, home_facts, photo_file_ids,
 *   preferred_window, prompt
 *
 * `summary` is the requester's words with anything that could say who or where taken out (emails, phone numbers,
 * links, street-address lines, unit numbers, codes): the requester reads it and may edit it before it is sent.
 * `prompt` is what they typed, kept for them alone: the serializer never gives it to anyone else. `home_facts` are a
 * home's plain facts (type, year, floors, size), never its address. A business reads them banded (the decade it was
 * built, the size to the nearest 250 sq ft): the exact year and size beside the city would single out one house in a
 * county's public property search. `category_source` says where the category came from (rules | model | requester):
 * the firewall's rule C reads it; nobody is shown it.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const { fail, unavailable, isUuid } = require('./errors');
const { timezoneFromCoordinates, validTimezone } = require('../../utils/timezone');
const { MEASURE_WORDS, NOT_A_MEASURE } = require('./goods/policy');

const SCHEMA_VERSION = 1;
const MAX_PROMPT = 1000;
const MAX_SUMMARY = 500;
const MAX_PHOTOS = 6;
// The upload purpose of a request's photos (POST /api/files/upload `file_type`): stored under a name that says nothing.
const PHOTO_PURPOSE = 'dispatch_photo';
// Where the standalone upload keeps them (routes/files.js): an opaque key under this folder.
const PHOTO_FOLDER = 'dispatch-photos/';
const URGENCIES = ['emergency', 'soon', 'flexible'];

const STREET_WORDS = 'street|st|avenue|ave|road|rd|drive|dr|lane|ln|court|ct|circle|cir|boulevard|blvd|way|place|pl|terrace|ter|trail|trl|parkway|pkwy|highway|hwy|loop|crossing|xing|square';
// The states' own two letters, before a postal code ("Camas, WA 98607").
const STATES = 'AL|AK|AZ|AR|CA|CO|CT|DE|FL|GA|HI|ID|IL|IN|IA|KS|KY|LA|ME|MD|MA|MI|MN|MS|MO|MT|NE|NV|NH|NJ|NM|NY|NC|ND|OH|OK|OR|PA|RI|SC|SD|TN|TX|UT|VT|VA|WA|WV|WI|WY|DC';
const SCRUBS = [
  [/\b[\w.+-]+@[\w-]+(\.[\w-]+)+\b/g, ' '],                                           // emails
  [/\b(?:https?:\/\/|www\.)\S+/gi, ' '],                                              // links
  [/(?:\+?1[\s.-]?)?\(?\b\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}\b/g, ' '],                  // phone numbers
  // A house number, a name and a street word. A number that is a size or a count is no house number ("1500 sq ft"),
  // and a bare street word right after a number ("3 way switch", "2 place rack") has no street name before it.
  [new RegExp(`\\b\\d{1,6}[a-z]?\\s+${NOT_A_MEASURE}(?:(?:[nsew]{1,2}\\.?\\s+|north\\s+|south\\s+|east\\s+|west\\s+)(?:[a-z0-9'.-]+\\s+){0,3}|(?:[a-z0-9'.-]+\\s+){1,3})(?:${STREET_WORDS})\\b\\.?(?:\\s+(?:[nsew]{1,2}|north|south|east|west|northeast|northwest|southeast|southwest)\\b)?`, 'gi'), ' '],
  [/(?:\b(?:apt|apartment|unit|suite|ste)\.?|(?<!\w)#)\s*[a-z]?\d+[a-z]?\b/gi, ' '],    // unit numbers ("#4B" too: no word edge before a #)
  [/\b(?:gate|door|garage|lock ?box|alarm|entry|access|key ?pad)\s*(?:code|pin|combo|combination)\s*(?:is|:|=)?\s*[#*\w-]{2,12}/gi, ' '],
  [/\b(?:code|pin|combo|combination)\s*(?:is|:|=)\s*[#*\w-]{2,12}/gi, ' '],
  // Postal codes: said to be one ("zip 98607", "zip is 98607"), after a state ("WA 98607", ", wa 98607"), or with
  // their four more digits. Never every five-digit number: "12000 BTU" and "$15000" are not places.
  [/\b(?:zip|postal)(?:\s*code)?(?:\s*(?:is|:|=))?\s*\d{5}(?:-\d{4})?\b/gi, ' '],
  [new RegExp(`\\b(?:${STATES}),?\\s+\\d{5}(?:-\\d{4})?\\b`, 'g'), ' '],
  [new RegExp(`,\\s*(?:${STATES}),?\\s+\\d{5}(?:-\\d{4})?\\b(?!\\s+(?:${MEASURE_WORDS})\\b)`, 'gi'), ' '],
  [/\b\d{5}-\d{4}\b/g, ' '],
];

const clean = (value) => String(value || '').replace(/\s+/g, ' ').trim();

/** Words safe for an invited business to read: nothing that says who the requester is or where the home stands. */
function scrub(text, max = MAX_SUMMARY) {
  let out = String(text || '');
  for (const [pattern, to] of SCRUBS) out = out.replace(pattern, to);
  // What is left around a removed piece ("at ,", "or ,", "zip .") goes with it.
  out = clean(out).replace(/\s+([,.;:!?])/g, '$1');
  for (let i = 0; i < 3; i += 1) {
    out = out.replace(/\b(at|in|or|and|zip|is|to|on)(?=[,.;:!?]|$)/gi, '').replace(/\s+([,.;:!?])/g, '$1').replace(/[,;:]+([,.;:!?])/g, '$1');
  }
  out = clean(out).replace(/^[,.;:\s]+/, '').replace(/[,;:\s]+$/, '');
  return out.length > max ? `${out.slice(0, max - 1).trimEnd()}…` : out;
}

/** How soon, from their words; null when they didn't say. */
function urgencyOf(text) {
  const words = String(text || '');
  if (/\b(emergency|urgent\w*|asap|right now|right away|immediately|flooding|burst|no (heat|hot water|power|water)|today|tonight)\b/i.test(words)) return 'emergency';
  if (/\b(this week|tomorrow|soon|next few days|by (mon|tues|wednes|thurs|fri|satur|sun)day|this weekend)\b/i.test(words)) return 'soon';
  if (/\b(no rush|whenever|flexible|sometime|next month|this (spring|summer|fall|winter)|in the next few weeks)\b/i.test(words)) return 'flexible';
  return null;
}

// ── Days, as the home's own clock has them ───────────────────
// A day the server writes ("Tue, Dec 22", in a window's label or a status line) is the day at the home the work is
// for, never the server's own (UTC: an evening on the west coast is already tomorrow there). The home's time zone is
// kept in the packet when the scope is made (`tz`, found from the home's point, offline); a packet without one reads
// as the pilot's.
const DEFAULT_ZONE = 'America/Los_Angeles';
const dayFormats = new Map();
function dayFormatFor(zone) {
  if (!dayFormats.has(zone)) dayFormats.set(zone, new Intl.DateTimeFormat('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: zone }));
  return dayFormats.get(zone);
}

/** The time zone a packet's days are written in. */
const zoneOf = (packet) => validTimezone(packet?.tz) || DEFAULT_ZONE;

/** The time zone of a home, from its point ({ lat, lon } as homes.resolve answers it). */
// The coordinates as they are: a missing one is no point at all (as a number it would read as zero, another continent).
const zoneOfHome = (home) => timezoneFromCoordinates(home?.lat, home?.lon, DEFAULT_ZONE) || DEFAULT_ZONE;

/** "Tue, Dec 22" for a time, in a zone. */
const isTime = (value) => value != null && Number.isFinite(Date.parse(value));
/** Empty for a time that can't be read (a stored value gone wrong never fails a read). */
const dayLabel = (time, zone = DEFAULT_ZONE) => (isTime(time) ? dayFormatFor(validTimezone(zone) || DEFAULT_ZONE).format(new Date(time)) : '');

const HALF_DAY = 12 * 60 * 60 * 1000;
/** "Tue, Dec 22, 9 AM to 12 PM" for a window of hours; the day alone for a longer one (a week, a whole day). */
function whenLabel(start, end, zone = DEFAULT_ZONE) {
  const day = dayLabel(start, zone);
  if (!isTime(end) || !(Date.parse(end) - Date.parse(start) <= HALF_DAY)) return day;
  const timeZone = validTimezone(zone) || DEFAULT_ZONE;
  const clock = (at) => new Date(at).toLocaleTimeString('en-US', { timeZone, hour: 'numeric', minute: '2-digit' }).replace(':00', '');
  return `${day}, ${clock(start)} to ${clock(end)}`;
}

// The day label the server used to store with a window, written in UTC: recognised so it is written again rightly.
const utcDay = (time) => (isTime(time) ? dayFormatFor('UTC').format(new Date(time)) : '');

/**
 * A stored window as it is answered: its times, and a label that is the sender's own words when they gave some, else
 * the day of its start at the home, with its hours when it is a window of hours.
 */
function labelled(window, zone = DEFAULT_ZONE) {
  if (!window) return null;
  // A start that can't be read as a time is no time: the label alone, if there is one.
  if (!isTime(window.start_at)) return window.label ? { start_at: null, end_at: null, label: window.label } : null;
  const own = window.label && ![utcDay(window.start_at), dayLabel(window.start_at, zone)].includes(window.label) ? window.label : null;
  return { start_at: new Date(window.start_at).toISOString(), end_at: isTime(window.end_at) ? new Date(window.end_at).toISOString() : null, label: own || whenLabel(window.start_at, window.end_at, zone) };
}

/**
 * A window as it is kept ({ start_at, end_at, label }), from what a client sent; null for none. A time that has
 * passed, an end before its start or a span over 60 days is refused with the field.
 */
function windowFrom(value, field = 'preferred_window') {
  if (value == null) return null;
  if (typeof value !== 'object' || Array.isArray(value)) throw fail(400, 'VALIDATION', 'Choose when this works for you.', { field });
  const at = (raw) => {
    if (raw == null || raw === '') return null;
    const time = Date.parse(raw);
    if (!Number.isFinite(time)) throw fail(400, 'VALIDATION', 'Choose a day and a time.', { field });
    return time;
  };
  const start = at(value.start_at);
  const end = at(value.end_at);
  if ((start == null) !== (end == null)) throw fail(400, 'VALIDATION', 'Choose when it starts and when it ends.', { field });
  // A label is the sender's own words and is sent to the businesses asked: scrubbed like the summary.
  const label = scrub(value.label, 60) || null;
  if (start == null) return label ? { start_at: null, end_at: null, label } : null;
  if (end <= start) throw fail(400, 'VALIDATION', 'The end must be after the start.', { field });
  if (end <= Date.now()) throw fail(400, 'VALIDATION', "Choose a time that hasn't passed.", { field });
  if (end - start > 60 * 24 * 60 * 60 * 1000) throw fail(400, 'VALIDATION', 'Choose a window of 60 days or less.', { field });
  // No label is made up here: the day is written when the window is read, in the home's own time zone.
  return { start_at: new Date(start).toISOString(), end_at: new Date(end).toISOString(), label };
}

/** A home's plain facts for a scope: nothing that places it. `home` is its row (home_type, year_built, sq_ft, niche_data). */
function homeFacts(home) {
  if (!home) return null;
  const facts = {};
  if (home.home_type) facts.home_type = String(home.home_type).slice(0, 40);
  const year = Number(home.year_built);
  if (Number.isInteger(year) && year > 1600 && year <= new Date().getFullYear() + 1) facts.year_built = year;
  const size = Number(home.sq_ft);
  if (Number.isFinite(size) && size > 0 && size < 100000) facts.sqft = Math.round(size);
  const told = home.niche_data?.household_facts?.fields?.stories;
  const stories = Number(told?.value ?? told ?? home.niche_data?.property_record?.stories);
  if (Number.isFinite(stories) && stories > 0 && stories <= 10) facts.stories = stories;
  return Object.keys(facts).length ? facts : null;
}

/**
 * The caller's own uploaded request photos among these ids, in the order given: `[{ id, url }]`. Throws FILE_NOT_USABLE
 * when one is not theirs, not an image, gone, or not uploaded as a request's photo. The upload route
 * (POST /api/files/upload, `file_type=dispatch_photo`) has already removed where and with what each was taken.
 */
async function ownPhotos(fileIds, userId, field = 'photo_file_ids') {
  const ids = [...new Set((fileIds || []).map((id) => String(id).toLowerCase()))];
  if (!ids.length) return [];
  const refuse = () => fail(422, 'FILE_NOT_USABLE', "One of those photos can't be used. Add it again.", { field });
  if (ids.length > MAX_PHOTOS || ids.some((id) => !isUuid(id))) throw refuse();
  const { data, error } = await supabaseAdmin.from('File').select('id, user_id, file_url, file_path, file_type, mime_type, is_deleted, file_context').in('id', ids);
  if (error) throw unavailable();
  const rows = new Map((data || []).map((row) => [String(row.id).toLowerCase(), row]));
  return ids.map((id) => {
    const row = rows.get(id);
    // Only a photo uploaded for a request (`file_type=dispatch_photo`): its address names nobody. Any other upload's
    // address carries its uploader's id, which a business must never read.
    // The purpose alone is not proof: other upload routes let a person name a category of their own, and keep files
    // under an address that carries a user's or a home's id. So also where it was put and as what: only the standalone
    // upload writes kind `other` into the request-photo folder, under a key that names nobody.
    if (!row || String(row.user_id).toLowerCase() !== String(userId).toLowerCase() || row.is_deleted
      || row.file_context !== PHOTO_PURPOSE || row.file_type !== 'other' || !String(row.file_path || '').startsWith(PHOTO_FOLDER)
      || !String(row.mime_type || '').startsWith('image/') || !row.file_url) throw refuse();
    return { id: row.id, url: row.file_url };
  });
}

/** The addresses of a scope's photos, for whoever may see them: `[{ id, url }]`, ones since deleted left out. */
async function photosOf(fileIds) {
  const ids = (fileIds || []).filter(isUuid);
  if (!ids.length) return [];
  const { data, error } = await supabaseAdmin.from('File').select('id, file_url, is_deleted').in('id', ids);
  if (error) throw unavailable();
  const rows = new Map((data || []).map((row) => [String(row.id).toLowerCase(), row]));
  return ids.map((id) => rows.get(String(id).toLowerCase())).filter((row) => row && !row.is_deleted && row.file_url).map((row) => ({ id: row.id, url: row.file_url }));
}

/** A new scope packet, as it is stored. */
function build({ prompt, classification, home, photoIds = [], preferredWindow = null, zone = null }) {
  const words = clean(prompt).slice(0, MAX_PROMPT);
  return {
    schema_version: SCHEMA_VERSION,
    category: classification.category,
    category_label: classification.categoryLabel,
    category_source: classification.source === 'model' ? 'model' : 'rules',
    summary: scrub(words),
    urgency: urgencyOf(words),
    home_facts: homeFacts(home),
    photo_file_ids: photoIds,
    preferred_window: preferredWindow,
    prompt: words,
    // The home's time zone, for the days the server writes. Never a place: every home in a region shares it.
    tz: validTimezone(zone) || DEFAULT_ZONE,
  };
}

/**
 * A stored packet with the requester's edits before it is sent: only `summary`, `urgency` and `category` may change
 * (the category's label and the licence rule follow from the table, by the caller).
 */
function edited(packet, edits = {}) {
  const next = { ...packet };
  if (edits.summary != null) {
    const summary = scrub(edits.summary);
    if (summary.length < 3) throw fail(400, 'VALIDATION', 'Say what you need in a few words.', { field: 'scope_edits.summary' });
    next.summary = summary;
  }
  if (edits.urgency !== undefined) {
    if (edits.urgency !== null && !URGENCIES.includes(edits.urgency)) throw fail(400, 'VALIDATION', 'Choose how soon.', { field: 'scope_edits.urgency' });
    next.urgency = edits.urgency;
  }
  return next;
}

/** A home's facts as a business reads them: the decade built and the size to the nearest 250 sq ft. */
function bandedFacts(facts) {
  if (!facts) return null;
  const out = {};
  if (facts.home_type) out.home_type = facts.home_type;
  if (Number.isInteger(facts.year_built)) out.built_decade = `${Math.floor(facts.year_built / 10) * 10}s`;
  if (Number.isFinite(facts.stories)) out.stories = facts.stories;
  if (Number.isFinite(facts.sqft)) out.sqft_about = Math.max(250, Math.round(facts.sqft / 250) * 250);
  return Object.keys(out).length ? out : null;
}

/**
 * What a viewer reads of a stored packet. `requester`: all of it. `business`: the whitelisted facts, never the typed
 * words. `closed` (a released or expired invite): the category alone.
 */
function forViewer(packet, role, photos = []) {
  const stored = packet || {};
  const base = { schema_version: stored.schema_version || SCHEMA_VERSION, category: stored.category || null, category_label: stored.category_label || null };
  if (role === 'closed') return { ...base, summary: null, urgency: null, home_facts: null, photos: [], preferred_window: null };
  const shared = {
    ...base,
    summary: stored.summary || '',
    urgency: URGENCIES.includes(stored.urgency) ? stored.urgency : null,
    // Exact for the requester (their own home); banded for anyone else.
    home_facts: role === 'requester' ? stored.home_facts || null : bandedFacts(stored.home_facts),
    photos,
    preferred_window: labelled(stored.preferred_window, zoneOf(stored)),
  };
  return role === 'requester' ? { ...shared, prompt: stored.prompt || '' } : shared;
}

module.exports = {
  SCHEMA_VERSION, MAX_PROMPT, MAX_SUMMARY, MAX_PHOTOS, PHOTO_PURPOSE, URGENCIES, scrub, urgencyOf, windowFrom, homeFacts, ownPhotos, photosOf, build, edited, forViewer,
  zoneOf, zoneOfHome, dayLabel, whenLabel, labelled,
};
