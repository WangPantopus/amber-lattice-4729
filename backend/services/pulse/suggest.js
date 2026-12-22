'use strict';

// Unified 5-type autocomplete for reinvented Pulse (`POST /api/reinvented/suggest`):
// Places & street addresses · Nearby businesses & listings · Posts & Moments in view (with All-time fallback) ·
// Upcoming Plans & events · People / neighbors.
// Query text arrives in POST body only, never in URLs or logs.

const { DateTime } = require('luxon');
const logger = require('../../utils/logger');
const { displayNameFromUser } = require('../../utils/identityProfiles');
const { chosenUsernameOrNull } = require('../../utils/personalUsername');
const geoProvider = require('../geo');
const { geoCache } = require('../../utils/geoCache');
const businessMapSuggest = require('../businessMap/suggest');
const businessCatalog = require('../businessCatalog');
const { findPersonCandidates, checkedSearchPeople } = require('../personSearch');
const pulseMap = require('./map');
const pulseSearch = require('./search');
const { haversineMeters } = require('../../utils/trustState');

const DEADLINE_MS = 550;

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

/** Source 1: Cached Mapbox places & street addresses. */
async function suggestPlaces(q, center, intent, limit = 3) {
  if (intent === 'overview' || intent === 'weekend' || intent === 'tonight') return [];
  const trimmed = q.trim();
  if (trimmed.length < 3 || trimmed.split(/\s+/).length > 7 || /\?$/.test(trimmed)) return [];
  const near = center ? { lat: Number(center.lat.toFixed(2)), lng: Number(center.lng.toFixed(2)) } : null;
  const cacheKey = `ac:${trimmed.toLowerCase()}${near ? `:${near.lat.toFixed(2)},${near.lng.toFixed(2)}` : ''}`;
  try {
    let raw;
    const cached = geoCache.get(cacheKey);
    if (cached && Array.isArray(cached.suggestions)) {
      raw = cached.suggestions.map((s) => ({
        suggestion_id: s.suggestion_id || s.place_id,
        primary_text: s.primary_text || s.text || s.label,
        secondary_text: s.secondary_text || '',
        label: s.label || '',
        center: Array.isArray(s.center) ? { lng: s.center[0], lat: s.center[1] } : s.center,
        kind: s.kind || 'place',
      }));
    } else {
      const res = await geoProvider.autocomplete(trimmed, {
        limit: 5,
        country: 'us',
        ...(near ? { proximity: near } : {}),
      });
      raw = res?.suggestions || [];
      geoCache.set(cacheKey, {
        suggestions: raw.map((s) => ({
          place_id: s.suggestion_id,
          label: s.label,
          center: s.center ? [s.center.lng, s.center.lat] : undefined,
          text: s.primary_text,
          suggestion_id: s.suggestion_id,
          primary_text: s.primary_text,
          secondary_text: s.secondary_text,
          kind: s.kind,
        })),
      }, 60_000);
    }
    const seen = new Set();
    const out = [];
    for (const s of raw) {
      const lat = s.center?.lat;
      const lng = s.center?.lng;
      if (!Number.isFinite(lat) || !Number.isFinite(lng) || (lat === 0 && lng === 0)) continue;
      const title = String(s.primary_text || s.label || '').trim();
      const subtitle = String(s.secondary_text || '').trim();
      const label = [title, subtitle].filter(Boolean).join(', ');
      if (!title || seen.has(label.toLowerCase())) continue;
      seen.add(label.toLowerCase());
      const isAddress = s.kind === 'address';
      const dist = center ? Math.round(haversineMeters(center.lat, center.lng, lat, lng)) : null;
      out.push({
        id: `${isAddress ? 'address' : 'place'}:${s.suggestion_id || label}`,
        kind: isAddress ? 'address' : 'place',
        title,
        subtitle: subtitle || (isAddress ? 'Address' : 'Area'),
        label,
        lat,
        lng,
        is_address: isAddress,
        distance_m: dist,
      });
      if (out.length >= limit) break;
    }
    return out;
  } catch (err) {
    logger.warn('pulse.suggest_places_failed', { error: err.message });
    return [];
  }
}

/** Source 2: Nearby businesses & catalog listings via unified businessMapSuggest. */
async function suggestBusinesses(q, center, box, intent, topicWords, limit = 3) {
  if (intent === 'overview') return [];
  const bizQuery = (intent === 'question' || intent === 'weekend' || intent === 'tonight')
    ? topicWords.slice(0, 3).join(' ')
    : q.trim();
  if (bizQuery.length < 2) return [];
  try {
    const res = await businessMapSuggest.suggest({
      q: bizQuery,
      center,
      view: box ? businessCatalog.viewOf(box) : null,
      limit: limit + 1,
      includeAddresses: false,
      catalogOn: Boolean(businessCatalog.mapHandle()),
    });
    return (res?.suggestions || [])
      .filter((s) => s.kind === 'business' || s.kind === 'listing')
      .slice(0, limit)
      .map((s) => ({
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

/** Source 3: Posts & Moments in view (with live `mapFor` fallback so brand-new posts match immediately). */
async function suggestPosts(user, q, box, time, intent, limit = 4) {
  if (!box) return [];
  try {
    if (intent === 'overview') {
      const mapData = await pulseMap.mapFor(user, box, { time });
      const items = collectVisiblePostsFromMap(mapData, false, limit);
      if (items.length || time === 'all') return items;
      const allData = await pulseMap.mapFor(user, box, { time: 'all' });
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
    // Fallback to live map read so newly created or unindexed posts in view still match immediately.
    const liveMap = await pulseMap.mapFor(user, box, { time: effectiveTime });
    const liveHits = filterVisibleMapByWords(liveMap, topicWords, false, limit);
    if (liveHits.length || effectiveTime === 'all') return liveHits;
    const allMap = await pulseMap.mapFor(user, box, { time: 'all' });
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
    const author = p.creator?.name || p.author?.name || p.author_name || null;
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
    const author = ring.author?.name || ring.author?.username || 'Neighbor';
    out.push({
      id: m.id,
      kind: 'moment',
      title: textExcerpt(m.text || m.caption || `${author}'s moment`, 68),
      subtitle: [author, 'Live moment'].filter(Boolean).join(' · '),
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
    const author = p.creator?.name || p.author?.name || p.author_name || null;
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
      subtitle: [author, outsideTime ? 'Earlier moment' : 'Moment'].filter(Boolean).join(' · '),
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
    return words.every((word) => ownWords.some((w) => businessMapSuggest.editDistanceBounded(word, w, word.length >= 6 ? 2 : 1) <= (word.length >= 6 ? 2 : 1)));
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
        const name = displayNameFromUser(profile ? { display_name: profile.display_name, username: handle } : account);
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

/** Unified 5-type autocomplete for the Pulse search lens. */
async function suggest(user, { q = '', box = null, time = 'live' } = {}) {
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
  const center = box ? { lat: (box.south + box.north) / 2, lng: (box.west + box.east) / 2 } : null;

  const [rawPlaces, businesses, posts, plans, people] = await Promise.all([
    withDeadline(suggestPlaces(trimmed, center, intent, 3), DEADLINE_MS, []),
    withDeadline(suggestBusinesses(trimmed, center, box, intent, topicWords, 3), DEADLINE_MS, []),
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

  return {
    intent,
    starters: [],
    places,
    businesses,
    posts,
    plans,
    people,
  };
}

module.exports = {
  suggest,
  classifyIntent,
  extractTopicWords,
  formatPlanTime,
  textExcerpt,
  STARTER_PROMPTS,
};
