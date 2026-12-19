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

const SCHEMA_VERSION = 1;
const MAX_PROMPT = 1000;
const MAX_SUMMARY = 500;
const MAX_PHOTOS = 6;
// The upload purpose of a request's photos (POST /api/files/upload `file_type`): stored under a name that says nothing.
const PHOTO_PURPOSE = 'dispatch_photo';
const URGENCIES = ['emergency', 'soon', 'flexible'];

const STREET_WORDS = 'street|st|avenue|ave|road|rd|drive|dr|lane|ln|court|ct|circle|cir|boulevard|blvd|way|place|pl|terrace|ter|trail|trl|parkway|pkwy|highway|hwy|loop|run|crossing|xing|square|sq';
const SCRUBS = [
  [/\b[\w.+-]+@[\w-]+(\.[\w-]+)+\b/g, ' '],                                           // emails
  [/\b(?:https?:\/\/|www\.)\S+/gi, ' '],                                              // links
  [/(?:\+?1[\s.-]?)?\(?\b\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}\b/g, ' '],                  // phone numbers
  [new RegExp(`\\b\\d{1,6}[a-z]?\\s+(?:[nsew]\\.?\\s+|north\\s+|south\\s+|east\\s+|west\\s+)?(?:[a-z0-9'.-]+\\s+){0,3}(?:${STREET_WORDS})\\b\\.?(?:\\s+(?:[nsew]{1,2}|north|south|east|west|northeast|northwest|southeast|southwest))?`, 'gi'), ' '],
  [/\b(?:apt|apartment|unit|suite|ste|#)\s*\.?\s*[a-z]?\d+[a-z]?\b/gi, ' '],          // unit numbers
  [/\b(?:gate|door|garage|lock ?box|alarm|entry|access|key ?pad)\s*(?:code|pin|combo|combination)\s*(?:is|:|=)?\s*[#*\w-]{2,12}/gi, ' '],
  [/\b(?:code|pin|combo|combination)\s*(?:is|:|=)\s*[#*\w-]{2,12}/gi, ' '],
  [/\b\d{5}(?:-\d{4})?\b/g, ' '],                                                     // postal codes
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

const labelFormat = new Intl.DateTimeFormat('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });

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
  const label = clean(value.label).slice(0, 60) || null;
  if (start == null) return label ? { start_at: null, end_at: null, label } : null;
  if (end <= start) throw fail(400, 'VALIDATION', 'The end must be after the start.', { field });
  if (end <= Date.now()) throw fail(400, 'VALIDATION', "Choose a time that hasn't passed.", { field });
  if (end - start > 60 * 24 * 60 * 60 * 1000) throw fail(400, 'VALIDATION', 'Choose a window of 60 days or less.', { field });
  return { start_at: new Date(start).toISOString(), end_at: new Date(end).toISOString(), label: label || labelFormat.format(new Date(start)) };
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
  const { data, error } = await supabaseAdmin.from('File').select('id, user_id, file_url, mime_type, is_deleted, file_context').in('id', ids);
  if (error) throw unavailable();
  const rows = new Map((data || []).map((row) => [String(row.id).toLowerCase(), row]));
  return ids.map((id) => {
    const row = rows.get(id);
    // Only a photo uploaded for a request (`file_type=dispatch_photo`): its address names nobody. Any other upload's
    // address carries its uploader's id, which a business must never read.
    if (!row || String(row.user_id).toLowerCase() !== String(userId).toLowerCase() || row.is_deleted
      || row.file_context !== PHOTO_PURPOSE || !String(row.mime_type || '').startsWith('image/') || !row.file_url) throw refuse();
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
function build({ prompt, classification, home, photoIds = [], preferredWindow = null }) {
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
    preferred_window: stored.preferred_window || null,
  };
  return role === 'requester' ? { ...shared, prompt: stored.prompt || '' } : shared;
}

module.exports = { SCHEMA_VERSION, MAX_PROMPT, MAX_SUMMARY, MAX_PHOTOS, PHOTO_PURPOSE, URGENCIES, scrub, urgencyOf, windowFrom, homeFacts, ownPhotos, photosOf, build, edited, forViewer };
