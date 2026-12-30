'use strict';

// Unified 5-type autocomplete for reinvented Pulse (`POST /api/reinvented/suggest`):
// Places & street addresses · Nearby businesses & listings · Posts & Moments in view (with All-time fallback) ·
// Upcoming Plans & events · People.
// Query text arrives in POST body only, never in URLs or logs.

const { DateTime } = require('luxon');
const logger = require('../../utils/logger');
const { serializeLocalProfileForViewer, serializeUserAsLocalIdentity } = require('../../serializers/identitySerializers');
const { chosenUsernameOrNull } = require('../../utils/personalUsername');
const businessMapSuggest = require('../businessMap/suggest');
const { businessMapOn } = require('../businessMap/on');
const searchWords = require('../businessMap/searchWords');
const businessCatalog = require('../businessCatalog');
const { fold } = require('../businessCatalog/format');
const { findPersonCandidates, checkedSearchPeople } = require('../personSearch');
const pulseMap = require('./map');
const pulseSearch = require('./search');
const filtersOf = require('./filters');

// Places come from another service, so they get less time. A group that isn't read in time is left out without a word, so
// our own have long enough for a slow moment; they are usually there in a fifth of it.
const PLACES_MS = 550;
const DEADLINE_MS = 1000;
// Whoever's name isn't there to show.
const SOMEONE = 'Someone nearby';

const STARTER_PROMPTS = [
  { id: 'whats-around', label: "What's around right now", query: "What's around", icon: 'sparkles' },
  { id: 'this-weekend', label: 'This weekend', query: "What's happening this weekend?", icon: 'calendar' },
  { id: 'food-coffee', label: 'Food & coffee', query: 'Best coffee and food nearby', icon: 'coffee' },
  { id: 'lost-found', label: 'Lost and found', query: 'Lost and found', icon: 'search' },
];

const OVERVIEW_RE = /^(what'?s|whats|what\s+is|anything|show\s+me\s+what'?s?)\s+(around|nearby|happening|going\s+on|new|here|up)\b|^(around\s+here|around\s+me|nearby|what'?s\s+up|whats\s+up|what'?s\s+new)\b/i;
const WEEKEND_RE = /\b(this\s+weekend|weekend|saturday|sunday)\b/i;
const TONIGHT_RE = /\b(tonight|this\s+evening|later\s+today)\b/i;
const QUESTION_RE = /\?\s*$|^(what|where|when|who|how|is\s+there|are\s+there|any|best|good|fun|kid|kids|family|recommend|looking\s+for|can\s+i\s+find|tell\s+me)\b/i;
const TEMPORAL_WORDS = new Set(['today', 'tonight', 'evening', 'tomorrow', 'weekend', 'saturday', 'sunday', 'week', 'now', 'later', 'soon', 'this']);

function withDeadline(promise, ms = DEADLINE_MS, fallback = []) {
  let timer;
  return Promise.race([
    Promise.resolve(promise).catch(() => fallback),
    new Promise((resolve) => { timer = setTimeout(() => resolve(fallback), ms); }),
  ]).finally(() => clearTimeout(timer));
}

function classifyIntent(rawQuery) {
  const q = String(rawQuery || '').replace(/\s+/g, ' ').trim();
  if (q.length < 2) return 'empty';
  if (OVERVIEW_RE.test(q) && !WEEKEND_RE.test(q) && !TONIGHT_RE.test(q)) {
    const topic = extractTopicWords(q);
    if (topic.length === 0) return 'overview';
  }
  if (WEEKEND_RE.test(q)) return 'weekend';
  if (TONIGHT_RE.test(q)) return 'tonight';
  if (OVERVIEW_RE.test(q)) return 'overview';
  if (QUESTION_RE.test(q)) return 'question';
  return 'search';
}

/** Extract meaningful topic words (stripping stopwords + temporal filler) for business/plan filtering. */
function extractTopicWords(rawQuery) {
  const norm = String(rawQuery || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const tokens = norm.match(/[\p{L}\p{N}]+/gu) || [];
  return [...new Set(tokens)].filter((w) => w.length >= 2 && !pulseSearch.STOP.has(w) && !TEMPORAL_WORDS.has(w));
}

function formatPlanTime(startsAt, timezone) {
  if (!startsAt) return null;
  try {
    const dt = DateTime.fromISO(String(startsAt), { zone: timezone || 'America/Los_Angeles' });
    if (!dt.isValid) return null;
    return dt.toFormat('ccc h:mm a');
  } catch {
    return null;
  }
}

function textExcerpt(text, max = 90) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  if (!clean) return '';
  return clean.length > max ? `${clean.slice(0, max - 1).trimEnd()}…` : clean;
}

/** Source 1: Cached Mapbox places & street addresses, as the business map suggests them. */
async function suggestPlaces(q, center, intent, limit = 3) {
  if (intent === 'overview' || intent === 'weekend' || intent === 'tonight') return [];
  const trimmed = q.trim();
  if (trimmed.length < 3 || trimmed.split(/\s+/).length > 7 || /\?$/.test(trimmed)) return [];
  const found = await businessMapSuggest.searchAddressSuggestions({
    q: trimmed, center, streets: searchWords.readsAsAddress(trimmed) || /^\d{5}$/.test(trimmed), limit,
  });
  return found.map((s) => ({
    id: s.id,
    kind: s.kind,
    title: s.title,
    subtitle: s.subtitle,
    label: [s.title, s.subtitle].filter((part) => part && !['Address', 'Area'].includes(part)).join(', '),
    lat: s.lat,
    lng: s.lng,
    is_address: s.kind === 'address',
    distance_m: s.distance_m,
  }));
}

/**
 * The businesses and listings that answer what was typed or asked, as the business map suggests them (Ask the map uses it
 * too). A question is asked by its own words, and when nothing holds them all by the kind of business it names. `rank_m`:
 * how far each is, for our own use; one that serves an area doesn't say.
 */
async function businessesFor(user, { q, center, box, intent, topicWords, limit, waitMs, patient = false }) {
  const asked = ['question', 'weekend', 'tonight'].includes(intent) ? topicWords.slice(0, 5).join(' ') : q.trim();
  if (asked.length < 2) return [];
  const until = Date.now() + waitMs;
  const catalogOn = await businessMapOn(user);
  const ask = async (words) => {
    const { suggestions } = await businessMapSuggest.suggest({
      q: words,
      center,
      view: box ? businessCatalog.viewOf(box) : null,
      limit: limit + 2,
      catalogOn,
      ranked: true,
      patient,
      waitMs: Math.max(0, until - Date.now()),
    });
    return suggestions.filter((s) => s.kind === 'business' || s.kind === 'listing').slice(0, limit);
  };
  // "best buy" and "good feet" begin like a question and are names: a business called what was typed comes first.
  const whole = q.trim().toLowerCase();
  const [named, words] = await Promise.all([
    asked.toLowerCase() !== whole && !/\?$/.test(whole) && whole.split(/\s+/).length <= 4 ? ask(whole) : [], ask(asked)]);
  const called = named.filter((s) => ` ${fold(s.title)} `.includes(` ${fold(whole)} `));
  const found = [...called, ...words.filter((s) => !called.some((one) => one.id === s.id))].slice(0, limit);
  const kind = found.length ? null : searchWords.kindIn(asked);
  return kind && until - Date.now() > 100 ? ask(kind) : found;
}

/** Source 2: Nearby businesses & catalog listings. */
async function suggestBusinesses(user, q, center, box, intent, topicWords, limit = 3) {
  if (intent === 'overview') return [];
  try {
    const found = await businessesFor(user, { q, center, box, intent, topicWords, limit, waitMs: DEADLINE_MS - 50 });
    return found.map((s) => ({
      id: s.id,
      kind: s.kind,
      title: s.title,
      subtitle: s.subtitle,
      category: s.category,
      lat: s.lat,
      lng: s.lng,
      distance_m: s.distance_m,
      serves_area: Boolean(s.serves_area),
      open_now: s.open_now,
      on_pantopus: Boolean(s.on_pantopus),
      verified: Boolean(s.verified),
      business_user_id: s.business_user_id || null,
      username: s.username || null,
      listing_id: s.listing_id || null,
    }));
  } catch (err) {
    logger.warn('pulse.suggest_businesses_failed', { error: err.message });
    return [];
  }
}

/** Match topic words + CLOSE synonyms directly against visible posts/moments from `mapFor` (zero cron lag). */
function filterVisibleMapByWords(mapData, topicWords, outsideTime, limit) {
  if (!topicWords.length) return collectVisiblePostsFromMap(mapData, outsideTime, limit);
  const expanded = new Set(topicWords.flatMap((w) => {
    const group = pulseSearch.CLOSE.find((g) => g.includes(w));
    return group ? [w, ...group] : [w];
  }));
  const stems = [...expanded].map((w) => (w.length >= 5 ? w.slice(0, -1) : w));
  const hit = (text) => {
    const low = String(text || '').toLowerCase();
    return stems.some((s) => low.includes(s));
  };
  const filtered = {
    marks: (mapData?.marks || []).filter((m) => hit(`${m.post?.title || ''} ${m.post?.content || ''} ${m.post?.location_name || ''} ${m.post?.post_type || ''}`)),
    rings: (mapData?.rings || []).filter((r) => (r.moments || []).some((m) => hit(`${m.text || ''} ${m.caption || ''}`))),
  };
  return collectVisiblePostsFromMap(filtered, outsideTime, limit);
}

/** Narrow a `time: 'all'` lite map result in memory to what fits `rule`, avoiding a second DB round-trip. */
function visibleInTimeRule(mapData, rule) {
  const marks = (mapData?.marks || []).filter((m) => m.post && filtersOf.postInTime(m.post, rule));
  const rings = [];
  for (const ring of mapData?.rings || []) {
    const kept = (ring.moments || []).filter((m) => filtersOf.momentInTime(m.created_at, true, rule));
    if (kept.length) rings.push({ ...ring, moments: kept });
  }
  return { marks, rings };
}

/** Source 3: Posts & Moments in view (with lite `mapFor` fallback so brand-new posts match immediately). */
async function suggestPosts(user, q, box, time, intent, limit = 4) {
  if (!box) return [];
  try {
    if (intent === 'overview') {
      const mapData = await pulseMap.mapFor(user, box, { time, lite: true });
      const items = collectVisiblePostsFromMap(mapData, false, limit);
      if (items.length || time === 'all') return items;
      const allData = await pulseMap.mapFor(user, box, { time: 'all', lite: true });
      return collectVisiblePostsFromMap(allData, true, limit);
    }
    const topicWords = extractTopicWords(q);
    if (!topicWords.length) return [];
    const effectiveTime = pulseMap.FORWARD.includes(time) ? 'all' : time;
    let res = await pulseSearch.askMapDetailed(user, { q: topicWords.join(' '), box, time: effectiveTime, limit: 12 });
    let outsideTime = false;
    if (!res.matches.length && effectiveTime !== 'all') {
      res = await pulseSearch.askMapDetailed(user, { q: topicWords.join(' '), box, time: 'all', limit: 12 });
      outsideTime = res.matches.length > 0;
    }
    const indexed = formatPostPreviews(res.posts, res.moments, outsideTime, limit);
    if (indexed.length) return indexed;
    // Fallback to one lite `time: 'all'` read (skipping tickets/guess_spots/stamps/kept) and classify in-time vs
    // outside-time in memory, so newly created or unindexed posts match immediately without 16+ extra queries.
    const allMap = await pulseMap.mapFor(user, box, { time: 'all', lite: true });
    if (effectiveTime === 'all') return filterVisibleMapByWords(allMap, topicWords, false, limit);
    const rule = pulseMap.ruleFor(effectiveTime, box);
    const liveHits = filterVisibleMapByWords(visibleInTimeRule(allMap, rule), topicWords, false, limit);
    if (liveHits.length) return liveHits;
    return filterVisibleMapByWords(allMap, topicWords, true, limit);
  } catch (err) {
    logger.warn('pulse.suggest_posts_failed', { error: err.message });
    return [];
  }
}

function collectVisiblePostsFromMap(mapData, outsideTime, limit) {
  const out = [];
  for (const mark of mapData?.marks || []) {
    const p = mark.post;
    if (!p) continue;
    const author = p.creator?.displayName || p.author?.displayName || null;
    const title = textExcerpt(p.title || p.content || 'Post', 68);
    const body = p.title && p.content ? textExcerpt(p.content, 64) : null;
    out.push({
      id: p.id,
      kind: 'post',
      title,
      subtitle: [author, body || p.location_name || p.city].filter(Boolean).join(' · ') || 'Post in view',
      author_name: author,
      lat: mark.latitude ?? p.latitude ?? null,
      lng: mark.longitude ?? p.longitude ?? null,
      created_at: p.created_at || null,
      outside_time: outsideTime,
    });
    if (out.length >= limit) return out;
  }
  for (const ring of mapData?.rings || []) {
    const m = ring.moments?.[0];
    if (!m) continue;
    const author = ring.author?.name || ring.author?.username || SOMEONE;
    out.push({
      id: m.id,
      kind: 'moment',
      title: textExcerpt(m.text || m.caption || (author === SOMEONE ? 'A Moment nearby' : `${author}'s Moment`), 68),
      subtitle: [author, 'Live Moment'].filter(Boolean).join(' · '),
      author_name: author,
      lat: ring.latitude ?? null,
      lng: ring.longitude ?? null,
      created_at: ring.newest_at || m.created_at || null,
      outside_time: outsideTime,
    });
    if (out.length >= limit) return out;
  }
  return out;
}

function formatPostPreviews(posts, moments, outsideTime, limit) {
  const out = [];
  for (const p of posts || []) {
    const author = p.creator?.displayName || p.author?.displayName || null;
    const title = textExcerpt(p.title || p.content || 'Post', 68);
    const snippet = p.title && p.content ? textExcerpt(p.content, 60) : null;
    out.push({
      id: p.id,
      kind: 'post',
      title,
      subtitle: [author, snippet || p.location_name || null, outsideTime ? 'Earlier' : null].filter(Boolean).join(' · ') || 'Post',
      author_name: author,
      lat: p.latitude ?? null,
      lng: p.longitude ?? null,
      created_at: p.created_at || null,
      outside_time: outsideTime,
    });
    if (out.length >= limit) return out;
  }
  for (const { row, moment } of moments || []) {
    const author = moment?.author?.name || moment?.author?.username || null;
    const text = moment?.text || moment?.caption || row?.content || 'Moment';
    out.push({
      id: row?.id || moment?.id,
      kind: 'moment',
      title: textExcerpt(text, 68),
      subtitle: [author, outsideTime ? 'Earlier Moment' : 'Moment'].filter(Boolean).join(' · '),
      author_name: author,
      lat: moment?.latitude ?? null,
      lng: moment?.longitude ?? null,
      created_at: moment?.created_at || row?.created_at || null,
      outside_time: outsideTime,
    });
    if (out.length >= limit) return out;
  }
  return out;
}

/** Source 4: Upcoming Plans & local events in view. */
async function suggestPlans(user, q, box, intent, topicWords, limit = 3) {
  if (!box) return [];
  try {
    const window = intent === 'weekend' ? 'weekend' : (intent === 'tonight' ? 'today' : 'week');
    const pins = await pulseMap.pulsePins(user, box, window);
    if (!pins?.length) return [];
    const expanded = new Set(topicWords.flatMap((w) => {
      const group = pulseSearch.CLOSE.find((g) => g.includes(w));
      return group ? [w, ...group] : [w];
    }));
    const filtered = (intent === 'overview' || intent === 'weekend' || intent === 'tonight') && topicWords.length === 0
      ? pins
      : pins.filter((pin) => {
        if (!expanded.size) return true;
        const hay = `${pin.title || ''} ${pin.category || ''} ${pin.place_name || ''} ${pin.description || ''}`.toLowerCase();
        for (const w of expanded) {
          if (hay.includes(w)) return true;
        }
        return false;
      });
    return filtered.slice(0, limit).map((pin) => {
      const when = formatPlanTime(pin.starts_at, pin.timezone);
      return {
        id: pin.post_id || pin.id,
        kind: 'plan',
        title: textExcerpt(pin.title || 'Plan', 68),
        subtitle: [when, pin.place_name || pin.why || null].filter(Boolean).join(' · ') || 'Upcoming plan',
        lat: pin.latitude ?? null,
        lng: pin.longitude ?? null,
        starts_at: pin.starts_at || null,
        place_name: pin.place_name || null,
      };
    });
  } catch (err) {
    logger.warn('pulse.suggest_plans_failed', { error: err.message });
    return [];
  }
}

const folded = (text) => String(text || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/**
 * True when what was typed is about this person, not only where they live or what their tagline says: "camas" must not
 * list whoever shows Camas on their profile. Someone found by a name they let people find them by stays; `tier` 4 is a
 * close spelling, which has to be close to the name or username they show.
 */
function matchesPerson(typed, { tier, name, handle, profile }) {
  const words = folded(typed).split(/\s+/).filter(Boolean);
  const own = `${folded(name)} ${folded(handle)}`;
  if (words.every((word) => own.includes(word))) return true;
  if (tier === 4) {
    const ownWords = own.split(/[\s_.-]+/).filter(Boolean);
    return words.every((word) => {
      const most = word.length >= 6 ? 2 : 1;
      return ownWords.some((w) => searchWords.editDistance(word, w, most) <= most);
    });
  }
  const about = folded([profile?.tagline, profile?.public_city, profile?.public_state, profile?.public_neighborhood].filter(Boolean).join(' '));
  return !words.every((word) => about.includes(word));
}

/**
 * Source 5: people. The main people search's own index and checks (services/personSearch.js), so the same rules hold
 * here: a block either way, who each person lets find them, private profiles, and only the name, username and place
 * their profile shows (never the account's own name or city). A read that fails lists no one.
 */
async function suggestPeople(user, q, intent, limit = 2) {
  if (intent === 'overview' || intent === 'weekend' || intent === 'tonight') return [];
  const typed = q.trim().replace(/^@+/, '').trim();
  if (typed.length < 2 || /^\d+\s/.test(typed) || typed.split(/\s+/).length > 3 || /\?$/.test(typed)) return [];
  try {
    const viewerId = String(user.id);
    // Null: a database without the index (a local stack before that migration).
    const candidates = await findPersonCandidates({ viewerId, query: typed, kind: 'people', limit: 8 });
    if (!candidates?.length) return [];
    const connected = new Set(candidates.filter((c) => c.connected).map((c) => c.userId));
    const people = await checkedSearchPeople({ candidates, viewerId });
    return people
      .map(({ userId, tier, account, profile }) => {
        const handle = profile ? profile.handle : account.username;
        // Whole for a connection or a housemate, "Lena H." for anybody else (utils/shownNames.js).
        const name = (profile
          ? serializeLocalProfileForViewer({ ...profile, user: account })
          : serializeUserAsLocalIdentity(account)).displayName;
        return { userId, tier, account, profile, handle, name };
      })
      .filter((person) => person.handle && matchesPerson(typed, person))
      .slice(0, limit)
      .map(({ userId, account, profile, handle, name }) => {
        const chosen = chosenUsernameOrNull(handle);
        const place = profile?.show_neighborhood === true
          ? [profile.public_city, profile.public_state].filter(Boolean).join(', ') : null;
        return {
          id: String(userId),
          kind: 'person',
          title: name,
          subtitle: [chosen ? `@${chosen}` : null, connected.has(userId) ? 'Connection' : place || null]
            .filter(Boolean).join(' · ') || 'On Pantopus',
          username: handle,
          avatar_url: (profile ? profile.avatar_url : account.profile_picture_url) || null,
        };
      });
  } catch (err) {
    logger.warn('pulse.suggest_people_failed', { error: err.message });
    return [];
  }
}

/** Unified 5-type autocomplete for the Pulse search lens. `center`: what "nearby" is counted from (`vague`: only in order). */
async function suggest(user, { q = '', box = null, time = 'live', center = null } = {}) {
  const trimmed = String(q || '').replace(/\s+/g, ' ').trim().slice(0, 100);
  if (trimmed.length < 2) {
    return {
      intent: 'empty',
      starters: STARTER_PROMPTS,
      places: [],
      businesses: [],
      posts: [],
      plans: [],
      people: [],
    };
  }
  const intent = classifyIntent(trimmed);
  const topicWords = extractTopicWords(trimmed);

  const [rawPlaces, businesses, posts, plans, people] = await Promise.all([
    withDeadline(suggestPlaces(trimmed, center, intent, 3), PLACES_MS, []),
    withDeadline(suggestBusinesses(user, trimmed, center, box, intent, topicWords, 3), DEADLINE_MS, []),
    withDeadline(suggestPosts(user, trimmed, box, time, intent, 4), DEADLINE_MS, []),
    withDeadline(suggestPlans(user, trimmed, box, intent, topicWords, 3), DEADLINE_MS, []),
    withDeadline(suggestPeople(user, trimmed, intent, 2), DEADLINE_MS, []),
  ]);

  // Suppress faraway partial non-address Mapbox noise (e.g. "Feasterville, PA" for "Feas") when local
  // businesses, posts, or plans already matched.
  const qLower = trimmed.toLowerCase();
  const hasLocalContent = businesses.length > 0 || posts.length > 0 || plans.length > 0;
  const places = hasLocalContent
    ? rawPlaces.filter((p) => p.is_address || p.distance_m == null || p.distance_m <= 150_000 || p.title.toLowerCase() === qLower)
    : rawPlaces;
  const told = (rows) => (center?.vague ? rows.map((row) => ({ ...row, distance_m: null })) : rows);

  return {
    intent,
    starters: [],
    places: told(places),
    businesses: told(businesses),
    posts,
    plans,
    people,
  };
}

module.exports = {
  suggest,
  businessesFor,
  withDeadline,
  SOMEONE,
  classifyIntent,
  extractTopicWords,
  formatPlanTime,
  textExcerpt,
  STARTER_PROMPTS,
};
