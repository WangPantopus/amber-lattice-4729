/**
 * feedService.js — Unified feed query logic for list and map views.
 *
 * All feed surfaces (place, connections, personas) share the same
 * query pipeline: author resolution → post query → normalize →
 * mute/hide/block → politics filter → sort/trim → enrich.
 */

const supabaseAdmin = require('../config/supabaseAdmin');
const logger = require('../utils/logger');
const { GeoCache } = require('../utils/geoCache');
const { aroundYouEnabled } = require('../utils/featureFlags');
const { isUuid, isIsoTime, invalidPosition } = require('../utils/pagingValues');
const { personaPostVisibleToViewer } = require('../utils/personaPostVisibility');
const {
  applyLocationPrecision,
  leastPrecise,
  MAX_DISPLAY_OFFSET_DEGREES,
  snapToNeighborhoodCells,
  neighborhoodCellsWithin,
} = require('../utils/locationPrivacy');
const s3 = require('./s3Service');
const { readablePosts, postScopeAccess, isPubliclyShareable } = require('./pulse/readAccess');
const { unpublishedBusinessIds } = require('../utils/visibilityPolicy');
const { localDisplayNames } = require('../utils/identityProfiles');
const penName = require('./penName');
const { reactionSummary, shownReaction, signalSummary, shownSignal } = require('../utils/postReaction');
const { taggedPlaceKind } = require('../utils/postPlaceTag');
const { membershipReadRank } = require('../utils/personaReadRank');
const {
  SAFE_CREATOR_SELECT,
  serializeAudienceProfileForViewer,
  serializeLocalProfileForViewer,
  serializeUserAsLocalIdentity,
  serializeBusinessSeatForViewer,
  sanitizePersonaPostForViewer,
} = require('../serializers/identitySerializers');

// ---------------------------------------------------------------------------
// In-memory cache for mute/hide filters (60-second TTL)
// ---------------------------------------------------------------------------

const _filterCache = new GeoCache(1000); // userId → { data }, including pending read guards
const FILTER_CACHE_TTL = 60_000; // 60 seconds

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const FEED_SURFACES = ['place', 'connections', 'personas'];
// The most rows one round of a list feed reads (getListFeed's rounds double up to this).
const MAX_ROUND_ROWS = 400;
// How many muted or blocked people a list feed's query leaves out itself (the rest are filtered after the read).
const MAX_QUERY_EXCLUDED_AUTHORS = 100;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LOCAL_AUTHOR_USER_SELECT = 'id, username, name, first_name, middle_name, last_name, profile_picture_url, account_type, bio, verified, review_count, gigs_completed';

// ---------------------------------------------------------------------------
// Global pins bypass location and social-graph filters, but always use the
// current viewer's audience grants before pagination.
// ---------------------------------------------------------------------------
// Short cache for the Sports active-events list. Shared by the feed (Sports
// mode=event fallback + rank_bucket=3 eligibility) and the /api/sports route.
let _activeSportsEventsCache = { data: null, expires: 0 };
const ACTIVE_SPORTS_EVENTS_TTL = 60_000; // 60 seconds

async function getActiveSportsEvents({ forceRefresh = false } = {}) {
  const now = Date.now();
  if (!forceRefresh && _activeSportsEventsCache.data && now < _activeSportsEventsCache.expires) {
    return _activeSportsEventsCache.data;
  }

  const { data, error } = await supabaseAdmin
    .from('active_sports_events')
    .select('event_key, display_name, short_label, league, country, starts_at, ends_at, priority, cadence');

  if (error) {
    // View may not exist yet in environments that have not applied the Phase 1
    // migration. Fall back to an empty list so the feed keeps working.
    logger.warn('active_sports_events view unavailable; returning empty list', {
      error: error.message,
    });
    _activeSportsEventsCache = { data: [], expires: now + ACTIVE_SPORTS_EVENTS_TTL };
    return [];
  }

  const rows = (data || []).slice().sort((a, b) => {
    if (a.priority !== b.priority) return a.priority - b.priority;
    return new Date(b.starts_at).getTime() - new Date(a.starts_at).getTime();
  });

  _activeSportsEventsCache = { data: rows, expires: now + ACTIVE_SPORTS_EVENTS_TTL };
  return rows;
}

async function getGlobalPins(scopeAccess) {
  // Scope membership and a narrowed post take effect on the next request. Do not
  // cache post rows across viewers or paginate pins before checking their scope.
  const { data, error } = await scopeAccess.query(onlyShownPosts(supabaseAdmin
    .from('Post')
    .select(`${FEED_POST_SELECT}, radius_miles`)
    .eq('is_global_pin', true)
    .is('archived_at', null)))
    .order('created_at', { ascending: false })
    .limit(10);

  if (error) {
    logger.error('Failed to fetch global pins', { error: error.message });
    return [];
  }

  return data || [];
}

// P0.3: SAFE_CREATOR_SELECT only pulls audience-safe columns (no name,
// first_name, last_name, city, state). Routes that need to render an author
// project the resulting `creator` row through serializeUserAsLocalIdentity
// (see attachIdentityAuthors below) so the firewall is enforced at the API
// boundary regardless of what the underlying SQL row contains.
const FEED_POST_COLUMNS = `
  id, user_id, author_user_id, identity_context_type, identity_context_id,
  title, content, media_urls, media_types, media_thumbnails, media_live_urls, post_type, post_format,
  visibility, visibility_scope, location_precision, tags, read_scope, area_id, allow_external_share, moderation_state,
  like_count, comment_count, share_count, save_count, is_pinned, is_global_pin, is_edited, created_at, updated_at,
  home_id, latitude, longitude, effective_latitude, effective_longitude, location_name, location_address,
  geocode_place_id, geocode_accuracy,
  post_as, audience, business_id, business_author_id, target_place_id,
  resolved_at, archived_at, archive_reason, is_story, story_expires_at,
  distribution_targets, broadcast_channel_id, target_tier_rank, delivered_count, read_count,
  event_date, event_end_date, event_venue,
  safety_alert_kind, safety_happened_at, safety_behavior_description,
  deal_expires_at, deal_business_name,
  lost_found_type, lost_found_contact_pref,
  service_category, ref_listing_id, ref_task_id,
  purpose, utility_score, show_on_profile, profile_visibility_scope,
  is_visitor_post, state, solved_at, not_helpful_count,
  topic, sports_scope, post_metadata, origin,
  expires_at, resolution, claim_mode, quoted_post_id
`;
const FEED_POST_SELECT = `${FEED_POST_COLUMNS},
  creator:user_id (${SAFE_CREATOR_SELECT}),
  business_author:business_author_id (${SAFE_CREATOR_SELECT}),
  home:home_id (id, address, city)
`;

// The Pulse list (Place) and the map read their posts without the to-one embeds, and the page's creators and homes are
// read by id in the enrichment round that follows (loadPostEmbeds), so no round is added. PostgREST runs these reads
// as prepared statements, and once Postgres plans one generically (without the request's values) it guesses about one
// row in the box and ran the embeds for every live post there before keeping the page: ~40 ms with 5,000 posts up in
// one area, where posts that stay (since 2026-11-18) add up. business_author isn't read again: a normalized post never
// carried it (normalizeFeedPostRow), so its author fallback was already "Business".

// The embed holds the reposts by the viewer and their connections (withConnectionReposts filters it), which the list
// names in its "reposted" line (repostedByLines). normalizeFeedPostRow copies named fields, so these rows never reach
// a client. Connections reads with it, and so does the Place list.
const CONNECTION_POST_SELECT = `${FEED_POST_SELECT}, radius_miles, connection_reposts:PostShare(user_id, created_at)`;
// Place keeps connection_reposts in its query: it lifts each post to its repost time, which orders and cuts the page.
const PLACE_POST_SELECT = `${FEED_POST_COLUMNS}, radius_miles, connection_reposts:PostShare(user_id, created_at)`;

// ---------------------------------------------------------------------------
// Media URL helpers
// ---------------------------------------------------------------------------

function resolveStoredMediaUrl(url) {
  const cleanUrl = typeof url === 'string' ? url.trim() : '';
  if (!cleanUrl) return '';
  if (/^(https?:)?\/\//i.test(cleanUrl)) return cleanUrl;
  if (/^(data:|blob:)/i.test(cleanUrl)) return cleanUrl;
  return s3.getPublicUrl(cleanUrl.replace(/^\/+/, ''));
}

function normalizeMediaUrls(mediaUrls) {
  if (!Array.isArray(mediaUrls)) return [];
  return mediaUrls.map(resolveStoredMediaUrl).filter(Boolean);
}

// media_thumbnails / media_live_urls are PARALLEL arrays to media_urls —
// empty-string slots are intentional padding (see POST /upload/post-media,
// which pads them to stay index-aligned). Filtering the blanks out, the
// way normalizeMediaUrls does, shifts every later entry and breaks the
// pairing whenever a live photo / thumbnailed video isn't the first
// attachment. This variant resolves stored keys but keeps the slots.
function normalizeAlignedMediaUrls(mediaUrls) {
  if (!Array.isArray(mediaUrls)) return [];
  return mediaUrls.map((url) => resolveStoredMediaUrl(url) || '');
}

// ---------------------------------------------------------------------------
// Row normalizer (direct-query rows → frontend shape)
// ---------------------------------------------------------------------------

function normalizeFeedPostRow(row, likedPostIds = new Set(), savedPostIds = new Set()) {
  return {
    // What the row's place tag names, for the privacy read (postPrecisionForOthers); a symbol, so no answer carries it
    // and the tag's id never leaves.
    [TAG_KIND]: taggedPlaceKind(row.geocode_place_id, row.geocode_accuracy),
    // Read without its creator and home (FEED_POST_COLUMNS): the enrichment round reads them (loadPostEmbeds).
    ...(row[EMBEDS_TO_LOAD] ? { [EMBEDS_TO_LOAD]: true } : {}),
    id: row.id,
    user_id: row.user_id,
    author_user_id: row.author_user_id || row.user_id,
    identity_context_type: row.identity_context_type || (row.post_as === 'persona' ? 'persona' : row.post_as === 'home' ? 'home' : row.post_as === 'business' ? 'business' : 'local'),
    identity_context_id: row.identity_context_id || null,
    title: row.title || null,
    content: row.content,
    media_urls: normalizeMediaUrls(row.media_urls),
    media_types: row.media_types || [],
    media_thumbnails: normalizeAlignedMediaUrls(row.media_thumbnails),
    media_live_urls: normalizeAlignedMediaUrls(row.media_live_urls),
    post_type: row.post_type || 'general',
    post_format: row.post_format || 'standard',
    visibility: row.visibility || 'neighborhood',
    read_scope: row.read_scope ?? null,
    // Whether its link opens for anyone (services/pulse/readAccess.js), which is what the apps' Share buttons read.
    allow_external_share: isPubliclyShareable(row),
    moderation_state: row.moderation_state ?? null,
    visibility_scope: row.visibility_scope || 'neighborhood',
    location_precision: row.location_precision || 'approx_area',
    tags: row.tags || [],
    like_count: row.like_count || 0,
    comment_count: row.comment_count || 0,
    share_count: row.share_count || 0,
    save_count: row.save_count || 0,
    is_pinned: row.is_pinned || false,
    is_global_pin: row.is_global_pin || false,
    is_edited: row.is_edited || false,
    is_archived: !!row.archived_at,
    created_at: row.created_at,
    updated_at: row.updated_at || row.created_at,
    userHasLiked: likedPostIds.has(row.id),
    userHasSaved: savedPostIds.has(row.id),
    userHasReposted: false,
    // Each emoji's count and the viewer's own emoji (utils/postReaction.js); enrichWithUserStatus fills them in.
    reactions: [],
    userReaction: null,
    home_id: row.home_id || null,
    latitude: row.latitude || null,
    longitude: row.longitude || null,
    effective_latitude: row.effective_latitude || null,
    effective_longitude: row.effective_longitude || null,
    location_name: row.location_name || null,
    distance_meters: null,
    post_as: row.post_as || 'personal',
    audience: row.audience || 'nearby',
    business_id: row.business_id || null,
    target_place_id: row.target_place_id || null,
    resolved_at: row.resolved_at || null,
    archived_at: row.archived_at || null,
    archive_reason: row.archive_reason || null,
    is_story: row.is_story || false,
    story_expires_at: row.story_expires_at || null,
    distribution_targets: row.distribution_targets || [],
    broadcast_channel_id: row.broadcast_channel_id || null,
    target_tier_rank: row.target_tier_rank || null,
    delivered_count: row.delivered_count || 0,
    read_count: row.read_count || 0,
    event_date: row.event_date || null,
    event_end_date: row.event_end_date || null,
    event_venue: row.event_venue || null,
    safety_alert_kind: row.safety_alert_kind || null,
    safety_happened_at: row.safety_happened_at || null,
    safety_behavior_description: row.safety_behavior_description || null,
    deal_expires_at: row.deal_expires_at || null,
    deal_business_name: row.deal_business_name || null,
    lost_found_type: row.lost_found_type || null,
    lost_found_contact_pref: row.lost_found_contact_pref || null,
    service_category: row.service_category || null,
    ref_listing_id: row.ref_listing_id || null,
    ref_task_id: row.ref_task_id || null,
    purpose: row.purpose || null,
    utility_score: row.utility_score || 0,
    show_on_profile: row.show_on_profile !== false,
    profile_visibility_scope: row.profile_visibility_scope || 'public',
    is_visitor_post: row.is_visitor_post || false,
    // The author's own photo or video placed the post (POST /api/posts): the apps say "Photo taken here".
    location_basis: row.post_metadata?.location_basis === 'photo' ? 'photo' : null,
    photo_taken_at: row.post_metadata?.location_basis === 'photo' ? (row.post_metadata.photo_taken_at || null) : null,
    state: row.state || 'open',
    solved_at: row.solved_at || null,
    not_helpful_count: row.not_helpful_count || 0,
    topic: row.topic || null,
    sports_scope: row.sports_scope || null,
    post_metadata: row.post_metadata || {},
    origin: row.origin || 'user',
    // Lifecycle (contract §1): when the post ends, how it ended (null while open), and how an
    // Offer is claimed (stored on every row; it means something only on an offer).
    expires_at: row.expires_at || null,
    resolution: row.resolution || null,
    claim_mode: row.claim_mode || null,
    // "Repost with your words": the post this one is about (attachQuotedPosts turns it into `quoted_post`).
    quoted_post_id: row.quoted_post_id || null,
    // P0.3: project the raw User row through the serializer wall so the
    // legacy `creator` slot never carries User.name / city / state to a
    // client even if a callsite skips attachIdentityAuthors.
    creator: row.creator ? serializeUserAsLocalIdentity(row.creator) : null,
    author: row.author || null,
    home: row.home || null,
  };
}

// A house number and then a word: how the geocoder writes a street line ("4014 Tacoma Court").
const STREET_LINE_LABEL = /^\s*\d+[a-z]?(?:-\d+)?\s+\S/i;

// The place label everyone but the author reads names a place or a town, never a street address or the home itself
// (docs/location-privacy-matrix.md). A Home post says its home's city, as Home posts are labelled since October 6;
// older ones carry the home's name, which is often its street address, and iOS sends the address for a home with no
// city. Any other label that is a street line (an address tagged as the place, or a picker that found no town) is left
// out.
function placeLabelForOthers(post) {
  const isHomePost = post.identity_context_type === 'home' || post.post_as === 'home';
  if (isHomePost && post.home?.city) return post.home.city;
  return STREET_LINE_LABEL.test(post.location_name) ? null : post.location_name;
}

const TAG_KIND = Symbol('placeTagKind');
// Marks a Post row (and its normalized post) read with FEED_POST_COLUMNS or PLACE_POST_SELECT, whose creator and home
// the enrichment round reads (loadPostEmbeds). A symbol, so no answer carries it.
const EMBEDS_TO_LOAD = Symbol('embedsToLoad');
function withEmbedsToLoad(rows) {
  for (const row of rows) row[EMBEDS_TO_LOAD] = true;
  return rows;
}

// The Sky (phase A): whether `sky_places` is on for everyone, kept for a minute. Posts already made follow the venue-only
// rule (postPrecisionForOthers) only then, since that read doesn't depend on who is reading. Reads that can wait for it
// await refreshSkyEverywhere(); the rest use the last answer (off until the first one).
const skyEverywhereRead = { on: false, at: 0, job: null };
function refreshSkyEverywhere() {
  if (skyEverywhereRead.job) return skyEverywhereRead.job;
  if (Date.now() - skyEverywhereRead.at < 60 * 1000) return Promise.resolve();
  skyEverywhereRead.job = require('./featureFlagService').getFlag('sky_places')
    .then((flag) => { skyEverywhereRead.on = Boolean(flag?.enabled_globally); }, () => {})
    .finally(() => { skyEverywhereRead.at = Date.now(); skyEverywhereRead.job = null; });
  return skyEverywhereRead.job;
}
function skyEverywhere() {
  refreshSkyEverywhere();
  return skyEverywhereRead.on;
}

/** A floating post (the Sky): it stores only its area's point and post_metadata.area. */
function isAreaPost(post) {
  return Boolean(post?.post_metadata?.area);
}

/** The disc a floating post's point stands for, { radius_m }, or null. */
function areaOf(post) {
  const radius = Number(post?.post_metadata?.area?.radius_m);
  return isAreaPost(post) ? { radius_m: Number.isFinite(radius) ? radius : null } : null;
}

/** What a row's place tag names ('venue' | 'address' | 'area' | null), from the row or its normalized copy. */
function placeTagKind(post) {
  if (post && post.geocode_place_id !== undefined) return taggedPlaceKind(post.geocode_place_id, post.geocode_accuracy);
  return post?.[TAG_KIND] ?? null;
}

// A post its author's own photo or video placed (post_metadata.location_basis, set only by POST /api/posts) shows
// everyone the exact spot when it was stored as exact: a tagged venue, or where the photo was taken when the tag was a
// town. Every other post has a floor of approx_area for everyone but its author (docs/location-privacy-matrix.md).
// With the Sky's places on for everyone, only a venue tag keeps that exact pin (an address may be someone's home); the
// rest show as an area, and a floating post (isAreaPost) shows its stored area point as it is.
function postPrecisionForOthers(post) {
  if (isAreaPost(post)) return 'approx_area';
  const stored = post.location_precision || 'approx_area';
  if (stored === 'exact_place' && post.post_metadata?.location_basis === 'photo'
    && (!skyEverywhere() || placeTagKind(post) === 'venue')) return 'exact_place';
  return leastPrecise(stored, 'approx_area');
}

function applyPostLocationPrivacy(post, viewerUserId) {
  if (!post) return post;

  const isAuthor = post.user_id === viewerUserId;
  const effectivePrecision = isAuthor
    ? (post.location_precision || 'approx_area')
    : postPrecisionForOthers(post);
  // A floating post's stored point is its area's: shown as it is, to everyone, its author included.
  const floating = isAreaPost(post);

  if (floating) {
    post.locationUnlocked = false;
    post.area = areaOf(post);
    post.location_address = null;
    post.exact_address = null;
  } else {
    applyLocationPrecision(post, effectivePrecision, isAuthor);
  }

  if (!isAuthor) {
    // The denormalized effective point (a place tag, the author's position or the
    // home's coordinates) gets the same floor; the raw PostGIS point never leaves.
    if (!floating) {
      applyLocationPrecision(post, effectivePrecision, false, {
        latField: 'effective_latitude', lngField: 'effective_longitude', setUnlockedFlag: false, stripAddress: false,
      });
    }
    delete post.location;
    // Which home or saved place a post belongs to stays its author's, whatever is shown of where it is: an address can
    // be tried against a home's id. The apps expect `home` to have an id, so it keeps one that is no home's.
    if ('home_id' in post) post.home_id = null;
    if ('target_place_id' in post) post.target_place_id = null;
    if (post.identity_context_type === 'home') post.identity_context_id = null;
    post.locationUnlocked = !floating && effectivePrecision === 'exact_place';
    // The Sky, on for everyone: a photo post that no longer shows its exact spot doesn't say "Photo taken here".
    if (!post.locationUnlocked && post.post_metadata?.location_basis === 'photo' && skyEverywhere()) {
      post.location_basis = null;
      post.photo_taken_at = null;
    }
    if (post.location_name) post.location_name = placeLabelForOthers(post);
    if (post.home) {
      post.home = {
        ...post.home,
        id: 'home',
        address: null,
      };
    }
    // The match job measured these distances from the stored point to public business
    // locations and ranked the businesses partly by them; non-authors get neither.
    if (Array.isArray(post.matched_businesses_cache)) {
      post.matched_businesses_cache = sortMatchedBusinessesByRating(
        post.matched_businesses_cache.map((business) => ({ ...business, distance_miles: null })),
      );
    }
    if (Array.isArray(post.matched_business_ids)) {
      post.matched_business_ids = [...post.matched_business_ids].sort();
    }
  }

  return post;
}

// Matched businesses in an order that says nothing about where the post is: by rating,
// then review count, then name.
function sortMatchedBusinessesByRating(businesses) {
  return [...businesses].sort((a, b) => (
    (b.average_rating ?? -1) - (a.average_rating ?? -1)
    || (b.review_count || 0) - (a.review_count || 0)
    || String(a.name || '').localeCompare(String(b.name || ''))
    || String(a.business_user_id || '').localeCompare(String(b.business_user_id || ''))
  ));
}

// The match job's snapshot and ranked ids keep a business that closed or went back to draft after the job ran,
// until its next run. Leave such businesses out, as the live list does. If their state can't be read, show none.
async function dropUnpublishedMatches(posts) {
  const ids = posts.flatMap((post) => [
    ...(Array.isArray(post.matched_business_ids) ? post.matched_business_ids : []),
    ...(Array.isArray(post.matched_businesses_cache) ? post.matched_businesses_cache.map((b) => b?.business_user_id) : []),
  ]);
  if (!ids.length) return posts;
  let hidden = null;
  try {
    hidden = await unpublishedBusinessIds(ids);
  } catch (err) {
    logger.warn('Matched business state unavailable', { error: err.message });
  }
  const shown = (id) => hidden !== null && !hidden.has(String(id));
  for (const post of posts) {
    if (Array.isArray(post.matched_business_ids)) {
      post.matched_business_ids = post.matched_business_ids.filter(shown);
    }
    if (Array.isArray(post.matched_businesses_cache)) {
      post.matched_businesses_cache = post.matched_businesses_cache.filter((b) => shown(b?.business_user_id));
    }
  }
  return posts;
}

// Where this viewer is shown a post: the stored point for its author, the point
// applyPostLocationPrivacy gives everyone else, or null when it shows none. Worked out on a
// copy, so the post itself still gets privacy exactly once (in enrichWithUserStatus). Area
// filters and distances use this point, so a non-author's box, radius or distance never
// measures the stored one. The map draws a post at its own point; lists also place a post
// that has none at its effective point (`orEffective`), as their query does.
function displayedPoint(post, viewerUserId, { orEffective = false } = {}) {
  const shown = applyPostLocationPrivacy({
    user_id: post.user_id,
    location_precision: post.location_precision,
    post_metadata: post.post_metadata,
    latitude: post.latitude,
    longitude: post.longitude,
    effective_latitude: post.effective_latitude,
    effective_longitude: post.effective_longitude,
    [TAG_KIND]: placeTagKind(post),
  }, viewerUserId);
  if (shown.latitude != null && shown.longitude != null) {
    return { latitude: shown.latitude, longitude: shown.longitude };
  }
  if (orEffective && shown.effective_latitude != null && shown.effective_longitude != null) {
    return { latitude: shown.effective_latitude, longitude: shown.effective_longitude };
  }
  return null;
}

// ---------------------------------------------------------------------------
// Mute / hide / block filters
// ---------------------------------------------------------------------------

async function getMuteAndHideFilters(userId) {
  const cached = _filterCache.get(userId);
  if (cached?.data) {
    return cached.data;
  }
  // Asked for again while it is being read (a list, its map and its Moments open together): one read answers them all.
  // A mute or unmute takes the entry away, so whoever asks after it reads again.
  if (cached?.reading) return cached.reading;

  // A mute/unmute can invalidate this read while its database response is pending.
  const pendingEntry = { data: null };
  _filterCache.set(userId, pendingEntry, FILTER_CACHE_TTL);
  pendingEntry.reading = readMuteAndHideFilters(userId, pendingEntry).finally(() => {
    pendingEntry.reading = null;
    // A failed read is not kept: the next one asks again.
    if (!pendingEntry.data && _filterCache.get(userId) === pendingEntry) _filterCache.delete(userId);
  });
  return pendingEntry.reading;
}

async function readMuteAndHideFilters(userId, pendingEntry) {
  // Started beside the reads below, so it never adds a round of its own.
  const penNameBrake = penName.gate.isHidden();
  const [
    { data: mutes, error: mutesError },
    { data: hides, error: hidesError },
    { data: blocks, error: blocksError },
    { data: userBlocks, error: userBlocksError },
    { data: personaBlocks, error: personaBlocksError },
    { data: feedPrefs, error: feedPrefsError },
  ] = await Promise.all([
    supabaseAdmin.from('PostMute').select('muted_entity_id, muted_entity_type, surface, area_id').eq('user_id', userId),
    supabaseAdmin.from('PostHide').select('post_id').eq('user_id', userId),
    supabaseAdmin.from('Relationship')
      .select('requester_id, addressee_id')
      .eq('status', 'blocked')
      .or(`requester_id.eq.${userId},addressee_id.eq.${userId}`),
    // Profile blocks (UserBlock) hide content in both directions, like messaging.
    supabaseAdmin.from('UserBlock')
      .select('blocker_user_id, blocked_user_id')
      .or(`blocker_user_id.eq.${userId},blocked_user_id.eq.${userId}`),
    supabaseAdmin.from('PersonaBlock').select('persona_id').eq('blocked_user_id', userId),
    supabaseAdmin.from('UserFeedPreference').select('*').eq('user_id', userId).maybeSingle(),
  ]);

  const filterError = mutesError || hidesError || blocksError || userBlocksError || personaBlocksError || feedPrefsError;
  if (filterError) throw new Error(`Failed to load feed filters: ${filterError.message}`);
  // Made-up names (services/penName). The mutes above already hold the ones this person muted or blocked, so
  // nothing more is read for someone who never did; the brake is read once a minute. Both fail open on a read
  // error, as a missing mute would: they never fail the feed.
  const [penNameHidden, allPenNamesHidden] = await Promise.all([
    penName.present.hiddenIds(userId, (mutes || [])
      .filter((m) => [penName.present.MUTE, penName.present.BLOCK].includes(m.muted_entity_type))
      .map((m) => m.muted_entity_id)),
    penNameBrake,
  ]);

  const blockedUserIds = new Set();
  if (blocks) {
    for (const b of blocks) {
      if (b.requester_id === userId) blockedUserIds.add(b.addressee_id);
      else blockedUserIds.add(b.requester_id);
    }
  }
  if (userBlocks) {
    for (const b of userBlocks) {
      blockedUserIds.add(b.blocker_user_id === userId ? b.blocked_user_id : b.blocker_user_id);
    }
  }

  // Build surface-scoped topic mute sets, and the areas each Pulse topic is muted in
  const topicMutes = (mutes || []).filter(m => m.muted_entity_type === 'topic');
  const globalMutedTopics = new Set(topicMutes.filter(m => !m.surface && !m.area_id).map(m => m.muted_entity_id));
  const mutedTopicsBySurface = new Map();
  const mutedTopicAreas = new Map();
  for (const m of topicMutes) {
    if (m.area_id) {
      if (!mutedTopicAreas.has(m.muted_entity_id)) mutedTopicAreas.set(m.muted_entity_id, new Set());
      mutedTopicAreas.get(m.muted_entity_id).add(m.area_id);
    } else if (m.surface) {
      if (!mutedTopicsBySurface.has(m.surface)) mutedTopicsBySurface.set(m.surface, new Set());
      mutedTopicsBySurface.get(m.surface).add(m.muted_entity_id);
    }
  }

  // "Mute this person's Moments" (surface 'moments') hides only their Moments; every other person or business mute
  // hides their posts and their Moments.
  const accountMutes = (mutes || []).filter(m => m.surface !== 'moments');
  const result = {
    mutedUserIds: new Set(accountMutes.filter(m => m.muted_entity_type === 'user').map(m => m.muted_entity_id)),
    mutedBusinessIds: new Set(accountMutes.filter(m => m.muted_entity_type === 'business').map(m => m.muted_entity_id)),
    momentMutedIds: new Set((mutes || []).filter(m => m.surface === 'moments'
      && ['user', 'business'].includes(m.muted_entity_type)).map(m => m.muted_entity_id)),
    mutedPersonaIds: new Set((mutes || []).filter(m => m.muted_entity_type === 'persona').map(m => m.muted_entity_id)),
    hiddenPostIds: new Set((hides || []).map(h => h.post_id)),
    blockedUserIds,
    blockedPersonaIds: new Set((personaBlocks || []).map(block => block.persona_id).filter(Boolean)),
    globalMutedTopics,
    mutedTopicsBySurface,
    mutedTopicAreas,
    // Made-up names this person muted or blocked (every name the same account has had), and the brake that takes
    // every made-up-name post out of what people read (services/penName).
    hiddenPenNameIds: penNameHidden,
    penNamesHidden: allPenNamesHidden,
    sports: feedPrefs?.sports || {},
    feedPreferences: feedPrefs || {
      hide_deals_place: false, hide_alerts_place: false,
      show_politics_connections: false, show_politics_place: false,
    },
  };

  if (_filterCache.get(userId) === pendingEntry) {
    pendingEntry.data = result;
    _filterCache.set(userId, pendingEntry, FILTER_CACHE_TTL);
  }
  return result;
}

function invalidateFilterCache(userId) {
  _filterCache.delete(userId);
}

function applyMuteHideFilters(posts, filters, surface, viewerUserId = null) {
  const dealTypes = ['deal'];
  const alertTypes = ['alert'];
  const isPlace = surface === 'place';

  return posts.filter(p => {
    const isOwnPost = viewerUserId != null && p.user_id === viewerUserId;
    if (filters.hiddenPostIds.has(p.id)) return false;
    // A made-up-name post is stored under the system account, so the account checks below never match it: it is
    // hidden by its made-up name, or by the brake.
    if (penName.isPenNameRow(p)
      && (filters.penNamesHidden || filters.hiddenPenNameIds?.has(String(p.identity_context_id)))) return false;
    if (!isOwnPost) {
      if (filters.mutedUserIds.has(p.user_id)) return false;
      if (p.identity_context_type === 'persona' && filters.mutedPersonaIds?.has(p.identity_context_id)) return false;
      if (p.business_id && filters.mutedBusinessIds.has(p.business_id)) return false;
      if (filters.blockedUserIds && filters.blockedUserIds.has(p.user_id)) return false;
      if (
        p.identity_context_type === 'persona'
        && filters.blockedPersonaIds
        && filters.blockedPersonaIds.has(p.identity_context_id)
      ) return false;
      // Topic mutes apply to BOTH:
      //   - p.topic (new first-class topic column, e.g. 'sports')
      //   - p.post_type (legacy; POST /api/posts/mute/topic was originally
      //     defined over post_type, and some muted_entity_ids are post types).
      // Without this, muting the 'sports' topic would silently no-op.
      if (filters.globalMutedTopics) {
        if (p.topic && filters.globalMutedTopics.has(p.topic)) return false;
        if (filters.globalMutedTopics.has(p.post_type)) return false;
      }
      if (filters.mutedTopicsBySurface) {
        const surfaceTopics = filters.mutedTopicsBySurface.get(surface);
        if (surfaceTopics) {
          if (p.topic && surfaceTopics.has(p.topic)) return false;
          if (surfaceTopics.has(p.post_type)) return false;
        }
      }
      // A topic muted in one area hides its posts there, and posts that aren't in any area.
      const mutedAreas = p.topic ? filters.mutedTopicAreas?.get(p.topic) : null;
      if (mutedAreas && (p.area_id == null || mutedAreas.has(p.area_id))) return false;
      // Place-specific preference hiding — only apply on the Place surface
      if (isPlace && filters.feedPreferences?.hide_deals_place && dealTypes.includes(p.post_type)) return false;
      if (isPlace && filters.feedPreferences?.hide_alerts_place && alertTypes.includes(p.post_type)) return false;
    }
    return true;
  });
}

// ---------------------------------------------------------------------------
// Enrichment (like / save status)
// ---------------------------------------------------------------------------

// Run an `.in(...)` read in batches of IDS_PER_READ so large map/feed pages never hit HTTP 414 URI-Too-Long.
async function queryInBatches(ids, build) {
  if (!ids.length) return { data: [], error: null };
  if (ids.length <= IDS_PER_READ) return build(ids);
  const pages = await Promise.all(idBatches(ids).map((batch) => build(batch)));
  const failed = pages.find((page) => page?.error);
  if (failed) return { data: null, error: failed.error };
  return { data: pages.flatMap((page) => page?.data || []), error: null };
}

// The viewer's like, save and repost rows for these posts.
function loadUserStatusRows(posts, userId) {
  const postIds = posts.map(p => p.id);
  // Which of the viewer's own posts they pinned to their profile (PRF SRV-3), for their Pin / Unpin menu item.
  const ownIds = userId ? posts.filter(p => p.user_id === userId).map(p => p.id) : [];
  return Promise.all([
    queryInBatches(postIds, (batch) => supabaseAdmin.from('PostLike').select('post_id, reaction').eq('user_id', userId).in('post_id', batch)),
    queryInBatches(postIds, (batch) => supabaseAdmin.from('PostSave').select('post_id').eq('user_id', userId).in('post_id', batch)),
    queryInBatches(postIds, (batch) => supabaseAdmin.from('PostShare').select('post_id').eq('user_id', userId).eq('share_type', 'repost').in('post_id', batch)),
    ownIds.length
      ? queryInBatches(ownIds, (batch) => supabaseAdmin.from('Post').select('id').in('id', batch).not('profile_pinned_at', 'is', null))
      : Promise.resolve({ data: [] }),
  ]);
}

// Reads `post_reaction_counts` once and derives emoji reaction summaries (and signal summaries when requested)
// from the same rows, eliminating duplicate sequential/racing RPC calls for `pulse_reinvented` viewers.
async function loadReactionAndSignalSummaries(posts, includeSignals = false) {
  const reactions = new Map();
  const signals = includeSignals ? new Map() : null;
  const ids = posts.filter((post) => Number(post.like_count) > 0).map((post) => post.id);
  if (!ids.length) return { reactions, signals };
  const { data, error } = await require('./pulse/reactionRows').reactionRows(ids);
  if (error) {
    logger.warn('Post reaction counts unavailable', { error: error.message, posts: ids.length });
    return { reactions, signals };
  }
  const rowsByPost = new Map();
  for (const row of Array.isArray(data) ? data : []) {
    if (!rowsByPost.has(row.post_id)) rowsByPost.set(row.post_id, []);
    rowsByPost.get(row.post_id).push(row);
  }
  for (const [postId, rows] of rowsByPost) {
    reactions.set(postId, reactionSummary(rows));
    if (signals) signals.set(postId, signalSummary(rows));
  }
  return { reactions, signals };
}

// Each post's reactions as [{ reaction, count }], the most used emoji first (utils/postReaction.js), by post id. Only
// posts someone reacted to are read. A failed read leaves the counts out (the apps then show like_count as 👍)
// rather than failing the page.
async function loadReactionSummaries(posts) {
  return (await loadReactionAndSignalSummaries(posts, false)).reactions;
}

// Pulse, reinvented: each post's reactions as [{ signal, count }] (utils/postReaction.js signalSummary), read only
// for a viewer with `pulse_reinvented` on. A failed read leaves them out, as loadReactionSummaries does.
async function loadSignalSummaries(posts) {
  return (await loadReactionAndSignalSummaries(posts, true)).signals;
}

/** Whether `pulse_reinvented` is on for this viewer (read where the Moments read it; signed out: off). */
function reinventedFor(userId) {
  if (!userId) return Promise.resolve(false);
  // Read here, not at load: the Moments store reads this module.
  return require('./moments/momentStore').reinventedOn(userId);
}

// NOTE: This function applies location privacy via applyPostLocationPrivacy.
// Callers should NOT also call applyPostLocationPrivacy.
async function enrichWithUserStatus(posts, userId, embedsRead = null) {
  if (!posts.length) return posts;
  await refreshSkyEverywhere();
  // The matched businesses' state, the reaction/signal counts and the viewer's likes, saves and reposts don't depend on
  // each other. The creators and homes of posts read without them (loadPostEmbeds) arrive before the privacy pass below.
  const [[{ data: likes }, { data: saves }, { data: reposts }, { data: pinned }], reactionRead, , , isReinvented] = await Promise.all([
    loadUserStatusRows(posts, userId),
    loadReactionAndSignalSummaries(posts, Boolean(userId)),
    dropUnpublishedMatches(posts),
    embedsRead,
    reinventedFor(userId),
  ]);
  const reactionSummaries = reactionRead.reactions;
  // The five signals, only for a viewer with the switch on (null otherwise: nothing is added below).
  const signalSummaries = isReinvented ? reactionRead.signals : null;
  // The viewer's own reaction on each post they reacted to (a mark from before emoji reactions shows as 👍).
  const viewerReactions = new Map((likes || []).map(r => [r.post_id, shownReaction(r.reaction)]));
  const viewerSignals = signalSummaries ? new Map((likes || []).map(r => [r.post_id, shownSignal(r.reaction)])) : null;
  const savedSet = new Set((saves || []).map(r => r.post_id));
  const repostSet = new Set((reposts || []).map(r => r.post_id));
  // Left off when the read failed, so a menu never offers Pin for a pinned post.
  const pinnedSet = Array.isArray(pinned) ? new Set(pinned.map(r => r.id)) : null;
  return posts.map(p => {
    applyPostLocationPrivacy(p, userId);
    return {
      ...p,
      userHasLiked: viewerReactions.has(p.id),
      userReaction: viewerReactions.get(p.id) || null,
      reactions: reactionSummaries.get(p.id) || [],
      userHasSaved: savedSet.has(p.id),
      userHasReposted: repostSet.has(p.id),
      ...(userId && p.user_id === userId && pinnedSet ? { profile_pinned: pinnedSet.has(p.id) } : {}),
      ...(signalSummaries ? { userSignal: viewerSignals.get(p.id) || null, signals: signalSummaries.get(p.id) || [] } : {}),
    };
  });
}

// P0.4 audit follow-up (retired): legacyCreatorFromAuthor used to fabricate
// a `{ id, username, name, first_name, profile_picture_url }` shape on every
// feed post so legacy mobile/web clients could keep reading the old keys.
// All web + mobile feed consumers now read post.author (the typed identity
// — handle / displayName / avatarUrl). The legacy slot is gone; post.creator
// on a feed response is now the audience-safe output of
// serializeUserAsLocalIdentity (new keys only). Audience Profile design v2
// §16 item 3.

function redactPrivateIdentityFields(post, author, viewerUserId = null) {
  if (!author) return post;

  if (author.type === 'business') {
    // A business post names the business, never the owner or staff member who wrote it. Only that person keeps
    // their own id on it: the apps offer Edit and Delete when user_id is the viewer's (and the server lets only
    // them edit). Everyone else, the business's other team members included, gets the business's id.
    const writerId = post.author_user_id || post.user_id;
    if (viewerUserId && writerId && String(writerId) === String(viewerUserId)) return post;
    return { ...post, user_id: author.id, author_user_id: author.id };
  }

  if (author.type === 'persona') {
    return sanitizePersonaPostForViewer({
      ...post,
      // Keep legacy feed clients working without exposing the private User id.
      user_id: author.id,
      author_user_id: null,
      identity_context_id: author.id,
    });
  }

  return post;
}

const isBusinessPost = (post) => post.identity_context_type === 'business' || post.post_as === 'business';
// The business a business post was written for.
const businessIdOfPost = (post) => post.business_id || post.business_author_id || post.business_author?.id
  || post.identity_context_id || null;

// The businesses these posts were written for, as their posts show them: the name and avatar, and the handle (a link
// to the business page) only while the business is published. A failed read leaves the generic "Business".
async function loadBusinessAuthors(ids) {
  try {
    const [{ data, error }, hidden] = await Promise.all([
      queryInBatches(ids, (batch) => supabaseAdmin.from('User').select('id, username, name, profile_picture_url').in('id', batch).eq('account_type', 'business')),
      unpublishedBusinessIds(ids),
    ]);
    if (error) throw error;
    return new Map((data || []).map((row) => [String(row.id), { ...row, published: !hidden.has(String(row.id)) }]));
  } catch (err) {
    logger.warn('Business post authors unavailable', { error: err.message });
    return new Map();
  }
}

// Starts reading persona, local profile, user and business rows for these posts; also exposes the local User read
// so enrichPostsForViewer's loadPostEmbeds can reuse those rows instead of querying User twice for the same ids.
function startIdentityAuthorRows(posts) {
  const personaIds = [...new Set(posts
    .filter(p => p.identity_context_type === 'persona' && p.identity_context_id)
    .map(p => p.identity_context_id))];
  const localUserIds = [...new Set(posts
    .filter(p => p.identity_context_type !== 'persona' && !isBusinessPost(p) && !penName.isPenNameRow(p))
    .map(p => p.author_user_id || p.user_id)
    .filter(Boolean))];
  const businessIds = [...new Set(posts.filter(isBusinessPost).map(businessIdOfPost).filter(Boolean).map(String))];

  const localUserPromise = localUserIds.length
    ? queryInBatches(localUserIds, (batch) => supabaseAdmin.from('User').select(LOCAL_AUTHOR_USER_SELECT).in('id', batch))
    : Promise.resolve({ data: [] });

  const promise = Promise.all([
    personaIds.length
      ? queryInBatches(personaIds, (batch) => supabaseAdmin.from('PublicPersona').select('*').in('id', batch))
      : Promise.resolve({ data: [] }),
    localUserIds.length
      ? queryInBatches(localUserIds, (batch) => supabaseAdmin.from('LocalProfile').select('*').in('user_id', batch))
      : Promise.resolve({ data: [] }),
    localUserPromise,
    businessIds.length ? loadBusinessAuthors(businessIds) : Promise.resolve(new Map()),
  ]);

  return { promise, localUserIds, localUserPromise };
}

// The persona, local profile and user rows of these posts' authors, and the businesses of business posts.
// Every post but a persona's or a business's is credited to the person who wrote it, a Home post included.
function loadIdentityAuthorRows(posts) {
  return startIdentityAuthorRows(posts).promise;
}

// `authorRows` is loadIdentityAuthorRows' result when the caller has already read it.
async function attachIdentityAuthors(posts, viewerUserId, authorRows = null) {
  if (!posts.length) return posts;
  // Every post says whether a first reply on it may be written under a made-up name (services/penName/gate.js), so
  // no app works the rule out for itself: the reply box offers "Post as" where this is true.
  return (await attachAuthors(posts, viewerUserId, authorRows)).map((post) => ({
    ...post,
    takes_made_up_name_reply: penName.gate.replyRefusal(post) === null,
  }));
}

async function attachAuthors(posts, viewerUserId, authorRows = null) {

  const [personaResult, localResult, localUserResult, businessesById = new Map()] = authorRows || await loadIdentityAuthorRows(posts);
  // Made-up-name posts: their names, and which of them the viewer wrote. Read only when the page holds one.
  const penNames = await penName.present.read('post', posts, viewerUserId);

  const personasById = new Map((personaResult.data || []).map(row => [row.id, row]));
  const localsByUserId = new Map((localResult.data || []).map(row => [String(row.user_id), row]));
  const usersById = new Map((localUserResult.data || []).map(row => [String(row.id), row]));

  return posts.map((post) => {
    let author = null;

    // Written under a made-up name: the name is the author, and the account behind it is on nothing sent.
    if (penName.isPenNameRow(post)) return penName.present.presentPost(post, viewerUserId, penNames);

    if (post.identity_context_type === 'persona') {
      const persona = personasById.get(post.identity_context_id);
      if (persona) {
        author = serializeAudienceProfileForViewer(persona, {
          isOwner: persona.user_id === viewerUserId,
        });
      } else {
        // Its Beacon can't be read: the post names none, and never the account behind it.
        author = serializeAudienceProfileForViewer({ id: post.identity_context_id || 'beacon', display_name: 'Beacon' });
      }
    } else if (isBusinessPost(post)) {
      const businessId = businessIdOfPost(post);
      const business = businessId ? businessesById.get(String(businessId)) : null;
      author = serializeBusinessSeatForViewer({
        id: businessId || 'business',
        business_user_id: businessId,
        business_username: business?.published ? business.username : null,
        display_name: business?.name || post.business_author?.name || post.business_author?.username || 'Business',
        display_avatar_url: business?.profile_picture_url || post.business_author?.profile_picture_url || null,
        role_base: 'business',
      });
    } else {
      // A person's post shows its writer's name and photo, a Home post included: the apps' "Home Area" picks where a
      // post goes, not who it's from, and a home's only public name is its city.
      const authorUserId = post.author_user_id || post.user_id;
      const authorUserKey = String(authorUserId || '');
      const local = localsByUserId.get(authorUserKey);
      if (local) {
        author = serializeLocalProfileForViewer({
          ...local,
          user: usersById.get(authorUserKey) || post.creator || null,
        });
      }
    }

    if (!author && post.creator) {
      const authorUserId = post.author_user_id || post.user_id;
      author = serializeUserAsLocalIdentity(usersById.get(String(authorUserId || '')) || post.creator);
    }

    if (!author) return post;

    const publicPost = redactPrivateIdentityFields(post, author, viewerUserId);

    // P0.4 follow-up: legacyCreatorFromAuthor (which fabricated a
    // {username, name, first_name, profile_picture_url} legacy shape) is
    // gone. The replacement post.creator is derived from `author` (the
    // typed identity), NOT from the raw User row, so the underlying User
    // UUID and any leaky columns (email, city, legal name) never reach
    // the wire on any code path — including paths that bypass
    // normalizeFeedPostRow and pass a raw `creator` through. New code
    // reads post.author; post.creator stays as a thin projection of the
    // same identity for legacy clients.
    const safeCreator = author
      ? {
          type: author.type,
          id: author.id,
          handle: author.handle || null,
          displayName: author.displayName,
          avatarUrl: author.avatarUrl || null,
        }
      : null;
    return {
      ...publicPost,
      author,
      creator: safeCreator,
      business_author: null,
    };
  });
}

// Like/save status and typed public authors for a page of posts: enrichWithUserStatus, then
// attachIdentityAuthors. Neither lookup depends on the other, so both are read in one round
// trip; the location privacy pass still runs before the authors are attached.
async function enrichFeedPosts(posts, userId) {
  if (!posts.length) return posts;
  return attachQuotedPosts(await enrichPostsForViewer(posts, userId), userId);
}

async function enrichPostsForViewer(posts, userId) {
  const authorReads = startIdentityAuthorRows(posts);
  const embedsRead = loadPostEmbeds(posts, authorReads);
  const [withStatus, authorRows] = await Promise.all([
    enrichWithUserStatus(posts, userId, embedsRead),
    authorReads.promise,
    embedsRead,
  ]);
  return attachIdentityAuthors(withStatus, userId, authorRows);
}

function projectSafeCreatorRow(row) {
  return {
    id: row.id,
    username: row.username,
    profile_picture_url: row.profile_picture_url,
    account_type: row.account_type,
    verified: row.verified,
    bio: row.bio,
  };
}

// The creator and home of each post read without them (FEED_POST_COLUMNS), by id, as the embeds would have given them:
// the creator through the same serializer wall, the home as (id, address, city). A failed read fails the request, as a
// failed Post read does: a Home post's place label depends on its home's city.
async function loadPostEmbeds(posts, sharedAuthorReads = null) {
  const pending = posts.filter((post) => post[EMBEDS_TO_LOAD]);
  if (!pending.length) return;
  const userIds = [...new Set(pending.map((post) => post.user_id).filter(Boolean))];
  const homeIds = [...new Set(pending.map((post) => post.home_id).filter(Boolean))];
  const sharedIds = sharedAuthorReads ? new Set(sharedAuthorReads.localUserIds.map(String)) : null;
  const needsShared = Boolean(sharedIds && userIds.some((id) => sharedIds.has(String(id))));
  const extraUserIds = sharedIds ? userIds.filter((id) => !sharedIds.has(String(id))) : userIds;
  const [sharedUsers, extraUsers, homes] = await Promise.all([
    needsShared ? sharedAuthorReads.localUserPromise : { data: [] },
    extraUserIds.length ? queryInBatches(extraUserIds, (batch) => supabaseAdmin.from('User').select(SAFE_CREATOR_SELECT).in('id', batch)) : { data: [] },
    homeIds.length ? queryInBatches(homeIds, (batch) => supabaseAdmin.from('Home').select('id, address, city').in('id', batch)) : { data: [] },
  ]);
  if (needsShared && sharedUsers.error) throw new Error(`Failed to load post authors: ${sharedUsers.error.message}`);
  if (extraUsers.error) throw new Error(`Failed to load post authors: ${extraUsers.error.message}`);
  if (homes.error) throw new Error(`Failed to load post homes: ${homes.error.message}`);
  const userById = new Map();
  for (const row of sharedUsers.data || []) userById.set(row.id, projectSafeCreatorRow(row));
  for (const row of extraUsers.data || []) userById.set(row.id, row);
  const homeById = new Map((homes.data || []).map((row) => [row.id, row]));
  for (const post of pending) {
    const creator = userById.get(post.user_id);
    post.creator = creator ? serializeUserAsLocalIdentity(creator) : null;
    post.home = (post.home_id && homeById.get(post.home_id)) || null;
    delete post[EMBEDS_TO_LOAD];
  }
}

// "Repost with your words": each post written about another post (quoted_post_id) gets `quoted_post`, the card drawn
// under its words: { available: true, post } with the original as any list gives it to this viewer, or
// { available: false } when it is gone, ended, taken back, closed to this viewer, hidden by them, or by someone they
// muted or blocked. The original never carries a card of its own (one level). A failed read draws every card as
// unavailable; the posts still list.
async function attachQuotedPosts(posts, userId) {
  const ids = [...new Set(posts.map((post) => post.quoted_post_id).filter(Boolean))];
  if (!ids.length) return posts;
  const originals = new Map();
  try {
    const [{ data, error }, filters] = await Promise.all([
      queryInBatches(ids, (batch) => onlyShownPosts(supabaseAdmin.from('Post').select(FEED_POST_SELECT).in('id', batch).is('archived_at', null))),
      getMuteAndHideFilters(userId),
    ]);
    if (error) throw error;
    const readable = (await readablePosts(data || [], userId)).filter((row) => row.user_id === userId || !(
      filters.hiddenPostIds.has(row.id) || filters.mutedUserIds.has(row.user_id)
      || filters.blockedUserIds?.has(row.user_id) || (row.business_id && filters.mutedBusinessIds.has(row.business_id))
    ));
    const shown = await enrichPostsForViewer(readable.map((row) => normalizeFeedPostRow(row)), userId);
    for (const post of shown) originals.set(post.id, post);
  } catch (error) {
    logger.warn('Failed to read quoted posts', { error: error.message });
  }
  return posts.map((post) => (post.quoted_post_id
    ? {
      ...post,
      quoted_post: originals.has(post.quoted_post_id)
        ? { available: true, post: originals.get(post.quoted_post_id) }
        : { available: false },
    }
    : post));
}

// ---------------------------------------------------------------------------
// Reads started ahead of use
// ---------------------------------------------------------------------------

// A read started before it's needed holds its outcome until awaited with outcome(), so an early
// return or a failure in between leaves no rejection unhandled (app.js exits the process on one).
// A failed read still throws, where its result is used.
function settle(read) {
  return read.then((value) => ({ value }), (error) => ({ error }));
}

async function outcome(pending) {
  const { value, error } = await pending;
  if (error) throw error;
  return value;
}

// ---------------------------------------------------------------------------
// Politics filter
// ---------------------------------------------------------------------------

function isPoliticsPost(post) {
  return (post.tags || []).some(t => ['politics', 'political'].includes(t.toLowerCase()))
    || (post.purpose === 'story' && (post.tags || []).includes('politics'));
}

// ---------------------------------------------------------------------------
// What the views show
// ---------------------------------------------------------------------------

// The feeds, the map and the pins show live posts that haven't ended (contract §5). A post whose
// own end time has passed leaves them at once, before the archive job ends it (S7: a Heads-up ends
// at the time it names). A post held for review or removed by moderation (S11) leaves them too;
// its author still reads it on its page and in their own list (canReadPost). Moments (is_story)
// show only on the Moments map (routes/moments.js), never in a feed or on the posts map.
function onlyShownPosts(query) {
  return query
    .or(`expires_at.is.null,expires_at.gt.${new Date().toISOString()}`)
    .eq('moderation_state', 'live')
    .not('is_story', 'is', true);
}

// ---------------------------------------------------------------------------
// Cursor pagination helpers
// ---------------------------------------------------------------------------

function applyCursorCondition(query, cursorCreatedAt, cursorId) {
  if (!cursorCreatedAt || !cursorId) return query;
  // Routes check the position they were sent and answer 400; this keeps any other value out of the filter.
  if (!isIsoTime(cursorCreatedAt) || !isUuid(cursorId)) throw invalidPosition();
  return query.or(
    `created_at.lt.${cursorCreatedAt},and(created_at.eq.${cursorCreatedAt},id.lt.${cursorId})`
  );
}

function applyPinnedCursorCondition(query, cursorCreatedAt, cursorId, cursorIsPinned) {
  if (!cursorCreatedAt || !cursorId || cursorIsPinned == null) {
    return applyCursorCondition(query, cursorCreatedAt, cursorId);
  }
  if (!isIsoTime(cursorCreatedAt) || !isUuid(cursorId)) throw invalidPosition();

  if (cursorIsPinned) {
    return query.or(
      [
        'is_pinned.eq.false',
        `and(is_pinned.eq.true,created_at.lt.${cursorCreatedAt})`,
        `and(is_pinned.eq.true,created_at.eq.${cursorCreatedAt},id.lt.${cursorId})`,
      ].join(',')
    );
  }

  return query.or(
    [
      `and(is_pinned.eq.false,created_at.lt.${cursorCreatedAt})`,
      `and(is_pinned.eq.false,created_at.eq.${cursorCreatedAt},id.lt.${cursorId})`,
    ].join(',')
  );
}

async function getCursorPinState(cursorId) {
  if (!cursorId) return null;
  const { data, error } = await supabaseAdmin
    .from('Post')
    .select('id, is_pinned')
    .eq('id', cursorId)
    .maybeSingle();

  if (error || !data) return null;
  return !!data.is_pinned;
}

function buildCursorPagination(posts, limit, preSliceCount) {
  // If preSliceCount is provided, use it to determine hasMore (the count
  // of posts that survived filtering before trimming to limit).
  // Otherwise fall back to comparing the returned array length.
  const hasMore = preSliceCount != null ? preSliceCount > limit : posts.length >= limit;
  const lastPost = posts.length > 0 ? posts[posts.length - 1] : null;
  return {
    nextCursor: lastPost ? { createdAt: lastPost.created_at, id: lastPost.id } : null,
    hasMore,
  };
}

// ---------------------------------------------------------------------------
// Author-graph loaders (Connections / Persona)
// ---------------------------------------------------------------------------

async function loadConnectionIds(userId) {
  const { data: rels, error } = await supabaseAdmin
    .from('Relationship')
    .select('requester_id, addressee_id')
    .eq('status', 'accepted')
    .or(`requester_id.eq.${userId},addressee_id.eq.${userId}`);

  if (error) {
    throw new Error(`Failed to load connection graph: ${error.message}`);
  }
  return (rels || []).map(r =>
    r.requester_id === userId ? r.addressee_id : r.requester_id
  ).filter(Boolean);
}

// Who Connections reads (list and map alike): the posts the viewer's connections wrote for Connections and the posts
// they reposted, and the posts the viewer wrote for Connections (which their connections read) or reposted (a repost
// shows up for the person who made it too). Connections the viewer muted or blocked are left out, reposts included.
// `connectionIds` is those connections alone; the viewer is also a writer and a reposter.
async function connectionsGraph(userId, filtersRead) {
  const [allConnectionIds, filters] = await Promise.all([loadConnectionIds(userId), outcome(filtersRead)]);
  const connectionIds = allConnectionIds
    .filter(id => !filters.mutedUserIds.has(id) && !filters.blockedUserIds.has(id));
  const writerIds = [...connectionIds, userId];
  return { connectionIds, reposterIds: writerIds, writerIds, writerIdSet: new Set(writerIds) };
}

// An id no account has: the reposts embed filtered by it holds nothing.
const NO_ACCOUNT_ID = '00000000-0000-0000-0000-000000000000';

// The most ids of a person's connections that one request carries. The ids go in the request line, which the
// database's web front cuts off at about 8 KB: with every connection's id in it (twice, on Connections), the lists
// stopped loading for a person with some seventy connections (Connections) or twice that (Place). Up to this many,
// every read is sent as it always was.
const MAX_LINE_IDS = 60;
// The most ids of every kind (posts, sharers, people left out) in a request for posts by id, beside its own filters.
const MAX_POST_LINE_IDS = 100;

function idGroups(ids, size = MAX_LINE_IDS) {
  const out = [];
  for (let at = 0; at < ids.length; at += size) out.push(ids.slice(at, at + size));
  return out;
}

// The reposts embed holds only reposts by these people: the viewer and their connections, or a profile's owner (none
// when the list is empty, which would otherwise leave the embed unfiltered). `byId: false`, for more people than a
// request line holds: the embed comes with everyone's reposts, and keepRepostsBy leaves these people's before anything
// reads them.
function withConnectionReposts(query, reposterIds, { byId = true } = {}) {
  const reposts = query.eq('connection_reposts.share_type', 'repost');
  return byId ? reposts.in('connection_reposts.user_id', reposterIds.length ? reposterIds : [NO_ACCOUNT_ID]) : reposts;
}

// What the embed's own filter does, for rows read without it (`byId: false`): only these people's reposts stay on each
// row, so its place in the list and its "reposted" line are the same as when the request named them.
function keepRepostsBy(rows, reposterIdSet) {
  for (const row of rows) {
    if (Array.isArray(row.connection_reposts)) {
      row.connection_reposts = row.connection_reposts.filter((share) => reposterIdSet.has(share.user_id));
    }
  }
  return rows;
}

function connectionPostsQuery(query, { writerIds, reposterIds }) {
  return withConnectionReposts(query, reposterIds)
    .or(`and(user_id.in.(${writerIds.join(',')}),distribution_targets.ov.{connections},or(post_as.is.null,post_as.neq.business)),connection_reposts.not.is.null`);
}

// connectionPostsQuery for more people than one request line holds: `build()` is the read without them (its own
// filters, newest first, at most `size` rows). What they wrote for Connections is read a group of writers at a time,
// and what they reposted a group of reposters at a time, side by side; the newest `size` of all of it are the rows the
// one read gives. A post reposted by people of several groups comes back once per group, each time with that group's
// reposts, and is put together again here. Answers { data, error } as a read does.
async function connectionPostsInGroups(build, graph, size) {
  const reads = await Promise.all([
    ...idGroups(graph.writerIds).map((writers) => withConnectionReposts(build(), graph.reposterIds, { byId: false })
      .in('user_id', writers)
      .overlaps('distribution_targets', ['connections'])
      .or('post_as.is.null,post_as.neq.business')),
    ...idGroups(graph.reposterIds).map((reposters) => withConnectionReposts(build(), reposters)
      .or('connection_reposts.not.is.null')),
  ]);
  const byId = new Map();
  for (const { data, error } of reads) {
    if (error) return { data: null, error };
    for (const row of data || []) {
      const held = byId.get(row.id);
      if (held) held.connection_reposts = [...(held.connection_reposts || []), ...(row.connection_reposts || [])];
      else byId.set(row.id, row);
    }
  }
  const rows = keepRepostsBy([...byId.values()], graph.writerIdSet)
    .sort((a, b) => timestampMicros(b.created_at) - timestampMicros(a.created_at))
    .slice(0, size);
  return { data: rows, error: null };
}

// ---------------------------------------------------------------------------
// Connections order: each post at the time it reached the viewer
// ---------------------------------------------------------------------------

// A PostgREST timestamp in microseconds since the epoch, so two times in the same millisecond still compare.
function timestampMicros(value) {
  const text = String(value || '');
  const millis = Date.parse(text.replace(/\.\d+/, ''));
  if (Number.isNaN(millis)) return null;
  const fraction = /\.(\d+)/.exec(text)?.[1] || '';
  return millis * 1000 + Number(fraction.padEnd(6, '0').slice(0, 6));
}

// When a post reached a list: when it was written, if the list holds it as written (`written`), or the latest repost
// its embed holds (the embed holds only the reposts the list counts), whichever is later. Null for a row that is
// neither.
function reachedAt(row, written) {
  let latest = written ? { at: row.created_at, micros: timestampMicros(row.created_at) } : null;
  for (const share of row.connection_reposts || []) {
    const micros = timestampMicros(share.created_at);
    if (micros != null && (!latest || micros > latest.micros)) latest = { at: share.created_at, micros };
  }
  return latest?.micros == null ? null : latest;
}

// When a Connections post reached the viewer: when a connection (or the viewer) wrote it for Connections, or the
// latest repost by the viewer or one of their connections, whichever is later.
function reachedConnectionsAt(row, writerIdSet) {
  return reachedAt(row, writerIdSet.has(row.user_id) && (row.distribution_targets || []).includes('connections')
    && row.post_as !== 'business');
}

// Newest first, then by id, the order the list's cursor follows.
function byReachedDesc(a, b) {
  return (b.reached.micros - a.reached.micros) || (a.row.id < b.row.id ? 1 : a.row.id > b.row.id ? -1 : 0);
}

// Whether a post that reached the viewer at `reached` lies below `upper`: { at, id } is a cursor, which leaves out
// that post and everything above it; { at } alone keeps everything at that time.
function belowUpper(row, reached, upper) {
  if (!upper) return true;
  const upperMicros = timestampMicros(upper.at);
  if (reached.micros !== upperMicros) return reached.micros < upperMicros;
  return upper.id == null || row.id < upper.id;
}

// The oldest time in a full batch, below which that read may still hold rows; null when the batch was the last.
function batchFloor(times, batch) {
  if (times.length < batch) return null;
  return times.reduce((oldest, at) => (timestampMicros(at) < timestampMicros(oldest) ? at : oldest));
}

// A cursor id above every post id: with a time, "everything at or below this time" (belowUpper, applyCursorCondition).
const CURSOR_MAX_ID = 'ffffffff-ffff-ffff-ffff-ffffffffffff';

// How many reposts by one group of people a list request reads once, to answer its later reads from (sharesBelow).
const SHARES_AT_ONCE = 200;

async function readShares(sharers, upper, limit) {
  let shares = supabaseAdmin.from('PostShare').select('post_id, created_at')
    .eq('share_type', 'repost')
    .in('user_id', sharers);
  if (upper) shares = shares.lte('created_at', upper.at);
  return shares.order('created_at', { ascending: false }).order('id', { ascending: false }).limit(limit);
}

async function sharesBelow(sharers, upper, batch, held) {
  if (!held) return readShares(sharers, upper, batch);
  const key = sharers.join(',');
  if (!held.has(key)) held.set(key, readShares(sharers, null, SHARES_AT_ONCE));
  const { data, error } = await held.get(key);
  if (error) return { data: null, error };
  const every = (data || []).length < SHARES_AT_ONCE;
  if (!every && (upper || batch > SHARES_AT_ONCE)) return readShares(sharers, upper, batch);
  const upperMicros = upper && timestampMicros(upper.at);
  return { data: (upper ? data.filter((share) => timestampMicros(share.created_at) <= upperMicros) : data || []).slice(0, batch), error: null };
}

// The reposted posts `ids` names, by `reposted`, a group of ids at a time. `repostedHeld`: the ones already read in this
// request, by id, for the bands of one list. The first of them to need any reads every post of the reposts held
// (`sharesHeld`), and the others, and later rounds, take theirs from it.
async function repostedRowsOf(ids, { reposted, groupSize, sharesHeld, repostedHeld }) {
  const read = async (wanted) => {
    const reads = await Promise.all(idGroups(wanted, groupSize).map((some) => reposted(some)));
    for (const { error } of reads) if (error) throw new Error(`Feed query failed: ${error.message}`);
    return reads.flatMap(({ data }) => data || []);
  };
  if (!repostedHeld) return read(ids);
  if (ids.some((id) => !repostedHeld.has(id))) {
    const known = (await Promise.all([...sharesHeld.values()])).flatMap(({ data }) => (data || []).map((share) => share.post_id));
    const missing = [...new Set([...ids, ...known])].filter((id) => !repostedHeld.has(id));
    const reading = missing.length ? read(missing).then((rows) => new Map(rows.map((row) => [row.id, row]))) : null;
    reading?.catch(() => {});
    for (const id of missing) repostedHeld.set(id, reading);
  }
  return (await Promise.all(ids.map(async (id) => (await repostedHeld.get(id)).get(id)))).filter(Boolean);
}

// One round of a list that orders posts by when each reached it (reachedAt): the rows below `upper`, newest first.
// `written()` is the query for the posts the list holds as written and `reposted(ids)` the one for the posts
// `sharerIds` reposted, both embedding those people's reposts (withConnectionReposts); `reachedOf(row)` is when a row
// reached the list, or null when it didn't. The written posts and the reposts are each read newest first, a batch at
// a time. A post is listed only once it is newer than both batches' floors: above them neither read can still hold a
// later time for it, so no post is cut off or listed twice. The next round starts at `floor` (null: nothing is left).
//
// `holdsReposted`: the written posts are read by the same filters as the reposted ones and hold every one of them (Place:
// a repost only lifts a post of the area). A written read that came back short then holds all there is below `upper`,
// since no post is reposted before it is written, and the reposted posts aren't asked for: none could be missing.
//
// More people than one request line holds (MAX_LINE_IDS) are read a group at a time, side by side: the reposts a group
// of `sharerIds` at a time, and the written posts a group of `writerIds` at a time when the list names its writers
// (`written(ids)` is then given the group). Each read keeps its own batch and its own floor, and the round's floor is
// the highest of them all, by the same rule. `reposterIdSet`: the people whose reposts count, when the embed came with
// everyone's (keepRepostsBy). `lineIds`: how many other ids each read already carries. With no more people than a line
// holds, the reads are the two (and the one for the reposted posts) they always were.
//
// `sharesHeld`: the reposts already read in this request (sharedListReads), by group of sharers. Several bands and
// rounds of one list ask for the same people's reposts, only from a different time down: when the first read brought
// every one there is, the rest take theirs from it.
async function reachedRows({
  written, reposted, sharerIds, reachedOf, upper, batch, writerIds = null, reposterIdSet = null, lineIds = 0, sharesHeld = null,
  holdsReposted = false, repostedHeld = null, groupSize = Math.max(MAX_LINE_IDS - lineIds, 20),
}) {
  const grouped = sharerIds.length > MAX_LINE_IDS || (writerIds ? writerIds.length : 0) > MAX_LINE_IDS;
  const writerGroups = grouped && writerIds ? idGroups(writerIds) : [undefined];
  const sharerGroups = !sharerIds.length ? [] : grouped ? idGroups(sharerIds) : [sharerIds];
  const writtenRead = (writers) => {
    let writtenQuery = written(writers);
    if (upper) {
      writtenQuery = upper.id == null
        ? writtenQuery.lte('created_at', upper.at)
        : applyCursorCondition(writtenQuery, upper.at, upper.id);
    }
    return writtenQuery.order('created_at', { ascending: false }).order('id', { ascending: false }).limit(batch);
  };
  const [writtenReads, sharesReads] = await Promise.all([
    Promise.all(writerGroups.map((writers) => writtenRead(writers))),
    Promise.all(sharerGroups.map((sharers) => sharesBelow(sharers, upper, batch, sharesHeld))),
  ]);
  for (const read of [...writtenReads, ...sharesReads]) {
    if (read.error) throw new Error(`Feed query failed: ${read.error.message}`);
  }
  const writtenRows = writtenReads.flatMap((read) => read.data || []);
  const shareRows = sharesReads.flatMap((read) => read.data || []);
  const floor = [
    ...writtenReads.map((read) => batchFloor((read.data || []).map((row) => row.created_at), batch)),
    ...sharesReads.map((read) => batchFloor((read.data || []).map((share) => share.created_at), batch)),
  ].filter(Boolean).reduce((higher, at) => (higher && timestampMicros(higher) >= timestampMicros(at) ? higher : at), null);
  const floorMicros = floor && timestampMicros(floor);

  const listed = new Set(writtenRows.map((row) => row.id));
  // Read in groups, only the posts reposted above the floor are asked for: one reposted at or below it is not listed
  // this round whatever its row says, and the groups together can hold many of those.
  const wantedShares = grouped && floor
    ? shareRows.filter((share) => timestampMicros(share.created_at) > floorMicros) : shareRows;
  const heldAll = holdsReposted && writtenReads.every((read) => (read.data || []).length < batch);
  const repostedIds = heldAll ? [] : [...new Set(wantedShares.map((share) => share.post_id))].filter((id) => !listed.has(id));
  const repostedRows = repostedIds.length ? await repostedRowsOf(repostedIds, {
    reposted, sharesHeld, repostedHeld: sharesHeld && repostedHeld,
    // Named beside the sharers, they share its line: a later round's could be hundreds, and the read was refused as too long.
    groupSize: grouped || repostedHeld ? groupSize : Math.max(MAX_POST_LINE_IDS - sharerIds.length - lineIds, 20),
  }) : [];
  if (reposterIdSet) keepRepostsBy([...writtenRows, ...repostedRows], reposterIdSet);
  const rows = [...writtenRows, ...repostedRows]
    .map((row) => ({ row, reached: reachedOf(row) }))
    .filter(({ row, reached }) => reached && belowUpper(row, reached, upper)
      && (floor == null || reached.micros > floorMicros))
    .sort(byReachedDesc);
  return { rows, floor };
}

// One round of unpinned Connections rows below `upper`, newest first by when they reached the viewer.
function connectionRows({ posts, graph, upper, batch, sharesHeld = null }) {
  // With more people than a request line holds, the embed comes with everyone's reposts and reachedRows keeps these
  // people's (the reposters are the writers, connectionsGraph), and the writers are read a group at a time.
  const byId = graph.reposterIds.length <= MAX_LINE_IDS;
  return reachedRows({
    written: (writers = graph.writerIds) => withConnectionReposts(posts(), graph.reposterIds, { byId })
      .in('user_id', writers)
      .overlaps('distribution_targets', ['connections'])
      .or('post_as.is.null,post_as.neq.business'),
    reposted: (ids) => withConnectionReposts(posts(), graph.reposterIds, { byId }).in('id', ids),
    sharerIds: graph.reposterIds,
    writerIds: graph.writerIds,
    reposterIdSet: byId ? null : graph.writerIdSet,
    reachedOf: (row) => reachedConnectionsAt(row, graph.writerIdSet),
    upper,
    batch,
    sharesHeld,
  });
}

// One round of Place rows below `upper`: every post of the area (`posts()` holds the area's filters), each at the time
// it was written or, later, the time the viewer or one of their connections reposted it. A repost lifts a post the
// area already holds; it never brings in a post from somewhere else, so the list and the map hold the same posts.
// `lineIds`: how many ids `posts()` already carries (the authors left out); with the reposters past what a request line
// holds, the embed comes with everyone's reposts and reachedRows keeps the viewer's and their connections'.
// `reach`: the bands of one list read their reposted posts together, over the whole list's area (`reach.posts()`, without
// the authors left out: the caller checks every row), and each takes the ones in its own (`reach.has(row)`).
function placeRows({ posts, graph, upper, batch, lineIds = 0, sharesHeld = null, reach = null }) {
  const byId = graph.reposterIds.length + lineIds <= MAX_LINE_IDS;
  return reachedRows({
    written: () => withConnectionReposts(posts(), graph.reposterIds, { byId }),
    reposted: (ids) => withConnectionReposts((reach?.posts || posts)(), graph.reposterIds, { byId }).in('id', ids),
    ...(reach ? { repostedHeld: reach.held, groupSize: byId ? Math.max(MAX_LINE_IDS - graph.reposterIds.length, 20) : MAX_LINE_IDS } : {}),
    sharerIds: graph.reposterIds,
    reposterIdSet: byId ? null : graph.writerIdSet,
    lineIds,
    reachedOf: (row) => (!reach || reach.has(row) ? reachedAt(row, true) : null),
    upper,
    batch,
    sharesHeld,
    holdsReposted: true,
  });
}

// The pinned Connections posts below `upper`, newest first by when they reached the viewer: few, so read at once.
// More people than one request line holds are read a group at a time (connectionPostsInGroups).
async function pinnedConnectionRows({ posts, graph, upper }) {
  const { data, error } = await (graph.writerIds.length <= MAX_LINE_IDS
    ? connectionPostsQuery(posts(), graph).limit(100)
    : connectionPostsInGroups(() => posts().order('created_at', { ascending: false }).limit(100), graph, 100));
  if (error) throw new Error(`Feed query failed: ${error.message}`);
  return (data || [])
    .map((row) => ({ row, reached: reachedConnectionsAt(row, graph.writerIdSet) }))
    .filter(({ row, reached }) => reached && belowUpper(row, reached, upper))
    .sort(byReachedDesc);
}

// "You and Ben C. reposted", "Ben C. and 2 others reposted": a post that the viewer or some of their connections
// reposted names the latest two, by the name they show neighbors (as likers are named), and counts them all. The
// viewer leads the names as "You" (`viewer: true`), so an app that only joins the names reads right. The embed holds
// only the viewer and the connections they haven't muted or blocked. Returns post id → { names, count, viewer? }; none
// for a post nobody reposted, and none at all when the names can't be read (the posts still list).
const VIEWER_REPOST_NAME = 'You';

async function repostedByLines(posts, repostsByPostId, viewerId = null) {
  const reposterIds = new Map();
  for (const post of posts) {
    const latestFirst = [...(repostsByPostId.get(post.id) || [])]
      .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
    const ids = [...new Set(latestFirst.map((share) => share.user_id).filter(Boolean))];
    // The viewer first, then the others latest first.
    const viewerFirst = viewerId && ids.includes(viewerId) ? [viewerId, ...ids.filter((id) => id !== viewerId)] : ids;
    if (viewerFirst.length) reposterIds.set(post.id, viewerFirst);
  }
  if (!reposterIds.size) return new Map();
  let names;
  try {
    names = await localDisplayNames([...reposterIds.values()].flatMap((ids) => ids.slice(0, 2))
      .filter((id) => id !== viewerId));
  } catch (error) {
    logger.warn('Failed to name reposters', { error: error.message });
    return new Map();
  }
  return new Map([...reposterIds].map(([postId, ids]) => [postId, {
    names: ids.slice(0, 2)
      .map((id) => (id === viewerId ? VIEWER_REPOST_NAME : names.get(String(id)) || 'Pantopus member')),
    count: ids.length,
    ...(ids[0] === viewerId ? { viewer: true } : {}),
  }]));
}

// A legacy post its author made private keeps its older targets, so the Place query still finds it; it lists only
// for viewers its own page lets in (readAccess.canReadPost). Other rows skip the per-post check.
async function withoutUnreadablePrivatePosts(rows, userId) {
  const isPrivate = (post) => post.read_scope == null && post.visibility === 'private' && post.user_id !== userId;
  const privateRows = rows.filter(isPrivate);
  if (!privateRows.length) return rows;
  const readable = new Set((await readablePosts(privateRows, userId)).map((post) => post.id));
  return rows.filter((post) => !isPrivate(post) || readable.has(post.id));
}

async function loadFollowedPersonaMemberships(userId) {
  const { data: memberships, error } = await supabaseAdmin
    .from('PersonaMembership')
    .select('persona_id, tier_id')
    .eq('user_id', userId)
    .in('status', ['active', 'past_due']);

  if (error) {
    throw new Error(`Failed to load persona audience graph: ${error.message}`);
  }

  const rows = (memberships || []).filter(m => m.persona_id);
  const tierIds = [...new Set(rows.map(m => m.tier_id).filter(Boolean))];
  let rankByTierId = new Map();

  if (tierIds.length) {
    const { data: tiers, error: tierError } = await supabaseAdmin
      .from('PersonaTier')
      .select('id, rank')
      .in('id', tierIds);
    if (tierError) {
      logger.warn('Failed to load persona membership tier ranks for feed', {
        error: tierError.message,
        userId,
      });
    } else {
      rankByTierId = new Map((tiers || []).map(t => [t.id, Number(t.rank || 0)]));
    }
  }

  // Only a paid tier reads above rank 1; a free follow is a Follower whatever
  // relationship label the Beacon gives it. A tier read failure reads as rank 1.
  return rows.map(m => ({
    personaId: m.persona_id,
    rank: membershipReadRank(rankByTierId.get(m.tier_id)),
  }));
}

async function loadOwnedPersonaFeedTargets(userId) {
  const { data: personas, error } = await supabaseAdmin
    .from('PublicPersona')
    .select('id')
    .eq('user_id', userId)
    .eq('status', 'active');

  if (error) {
    throw new Error(`Failed to load owned persona feed targets: ${error.message}`);
  }

  return (personas || [])
    .filter(persona => persona.id)
    .map(persona => ({
      personaId: persona.id,
      rank: 4,
    }));
}

// ---------------------------------------------------------------------------
// Bounding-box helper
// ---------------------------------------------------------------------------

function boundingBoxFromCenter(lat, lng, radiusMeters) {
  const latDelta = radiusMeters / 111000;
  const lngDelta = radiusMeters / (111000 * Math.cos(lat * Math.PI / 180));
  return {
    south: lat - latDelta,
    north: lat + latDelta,
    west: lng - lngDelta,
    east: lng + lngDelta,
  };
}

// Place reads (the list feed, the Sports lane and the map) reach at most this far from their
// point: 100 miles, the apps' default radius. A wider radius, such as the apps' 1,000-mile and
// Global choices, reads this far, so no single request reads a whole region.
const MAX_PLACE_RADIUS_METERS = 160934;

// The radius a Place read uses: the one asked for, up to the cap. A zero, negative or
// non-numeric radius reads the cap, which is also the routes' default.
function placeRadiusMeters(radiusMeters) {
  const meters = Number(radiusMeters);
  return Number.isFinite(meters) && meters > 0
    ? Math.min(meters, MAX_PLACE_RADIUS_METERS)
    : MAX_PLACE_RADIUS_METERS;
}

// The part of a map box a Place read uses: at most the cap from the box's center each way.
function capPlaceBox({ south, west, north, east }) {
  const cap = boundingBoxFromCenter((south + north) / 2, (west + east) / 2, MAX_PLACE_RADIUS_METERS);
  return {
    south: Math.max(south, cap.south),
    west: Math.max(west, cap.west),
    north: Math.min(north, cap.north),
    east: Math.min(east, cap.east),
  };
}

// The box a query reads so it finds every post whose displayed point can be inside `box`. It is
// widened by the most the location rule moves a point and made of whole location cells, so the
// rows a capped query reads never depend on where in its cell a stored point is.
function widenForDisplayedPoints(box) {
  return snapToNeighborhoodCells({
    south: box.south - MAX_DISPLAY_OFFSET_DEGREES,
    north: box.north + MAX_DISPLAY_OFFSET_DEGREES,
    west: box.west - MAX_DISPLAY_OFFSET_DEGREES,
    east: box.east + MAX_DISPLAY_OFFSET_DEGREES,
  });
}

// A box every point of which is closer to the center than `radiusMeters`, however far the location rule moves the point
// a post shows; null when the circle is too small to hold one. The square inside the circle, drawn in a little (the
// box's degrees are only nearly the distance's), then by the most a point moves, in whole location cells.
function boxInsideRadius(lat, lng, radiusMeters) {
  const square = boundingBoxFromCenter(lat, lng, (radiusMeters * 0.95) / Math.SQRT2);
  const inner = {
    south: square.south + MAX_DISPLAY_OFFSET_DEGREES,
    north: square.north - MAX_DISPLAY_OFFSET_DEGREES,
    west: square.west + MAX_DISPLAY_OFFSET_DEGREES,
    east: square.east - MAX_DISPLAY_OFFSET_DEGREES,
  };
  return inner.south < inner.north && inner.west < inner.east ? neighborhoodCellsWithin(inner) : null;
}

// About how much of what a distance band's query reads is in the band: the ring's area against the box's, without the
// part left out (`inside`). At least a twentieth, so a tiny band never asks for everything.
function bandShareOfBox(box, inside, innerMeters, outerMeters) {
  const area = (b) => (b ? (b.north - b.south) * 111000 * (b.east - b.west) * 111000 * Math.cos(((b.north + b.south) / 2) * Math.PI / 180) : 0);
  const ring = Math.PI * (outerMeters ** 2 - (innerMeters || 0) ** 2);
  const share = ring / (area(box) - area(inside));
  return Number.isFinite(share) ? Math.min(Math.max(share, 0.05), 1) : 1;
}

// The rows not wholly inside `box`: their effective point or their own point is outside it, or there is no effective one.
function outsideBox({ south, west, north, east }) {
  const outside = (lat, lng) => [`${lat}.lt.${south}`, `${lat}.gt.${north}`, `${lng}.lt.${west}`, `${lng}.gt.${east}`];
  return ['effective_latitude.is.null', ...outside('effective_latitude', 'effective_longitude'), ...outside('latitude', 'longitude')].join(',');
}

// Area reads leave out other people's posts with precision `none`: they show this viewer no
// point, so they can't be in an area, and in a capped query their stored points would still
// decide which rows it reads.
function withoutOthersUnplacedPosts(query, userId) {
  return query.or(['location_precision.is.null', 'location_precision.neq.none', userId && `user_id.eq.${userId}`]
    .filter(Boolean).join(','));
}

function pointInBox(point, box) {
  return point != null
    && point.latitude >= box.south && point.latitude <= box.north
    && point.longitude >= box.west && point.longitude <= box.east;
}

/**
 * Haversine distance in meters between two lat/lng points.
 */
function haversineMeters(lat1, lng1, lat2, lng2) {
  const R = 6_371_000; // Earth radius in meters
  const toRad = (d) => d * Math.PI / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

// ---------------------------------------------------------------------------
// Surface-specific politics filter key
// ---------------------------------------------------------------------------

function politicsPrefKey(surface) {
  if (surface === 'connections') return 'show_politics_connections';
  return 'show_politics_place';
}

// ---------------------------------------------------------------------------
// getListFeed
// ---------------------------------------------------------------------------

/**
 * Unified list-feed query.
 *
 * @param {Object} opts
 * @param {string} opts.userId
 * @param {string} opts.surface        – 'place' | 'connections' | 'personas'
 * @param {number} [opts.latitude]
 * @param {number} [opts.longitude]
 * @param {number} [opts.radiusMeters] – defaults to 16 000 m, at most MAX_PLACE_RADIUS_METERS
 * @param {string} [opts.postType]
 * @param {string} [opts.cursorCreatedAt]
 * @param {string} [opts.cursorId]
 * @param {number} [opts.limit]        – defaults to 20
 * @param {string[]} [opts.tags]
 * @param {boolean} [opts.includeEnded] – also posts that ended (archived when their time ran out,
 *   or past their own end time), which still open on their pages; never one moderation removed.
 *   Off for the feeds; "Before you ask" reads earlier questions with it.
 * @returns {Promise<{ posts: object[], pagination: object }>}
 */
async function getListFeed({
  userId,
  surface,
  latitude,
  longitude,
  radiusMeters = 16000,
  postType,
  cursorCreatedAt,
  cursorId,
  cursorRankBucket,
  limit = 20,
  tags,
  topic,
  sportsMode,
  eventKey,
  includeEnded = false,
  // postScopeAccess(userId) when the caller started it earlier (GET /api/posts/feed, alongside the viewer's own place).
  scopeAccessRead = null,
  // Pulse, reinvented's list (services/pulse/list.js) only; every other caller leaves them out and reads as before.
  // `postTypes`: any of these types. `keep(post)`: a further test each shown post must pass, inside the rounds so a
  // page still fills. `minRadiusMeters`: Place keeps only posts farther than this (one distance band). `globalPins:
  // false` leaves the global pins off page 1. `withReachedAt`: the answer adds `reachedAt`, when each post reached the
  // list (its write or the repost that lifted it), the time its cursor carries.
  postTypes = null,
  keep = null,
  minRadiusMeters = null,
  globalPins = true,
  withReachedAt = false,
  // Pulse, reinvented's list with the map's time row: only posts written at or after this ISO time are read.
  createdAfter = null,
  // Pulse, reinvented's list again, which makes several of these reads for one page. `where(query)`: the part of `keep`
  // the database can test, so a page of a rare kind isn't looked for among everything else, a round at a time. `reads`:
  // sharedListReads(userId), read once for all of them. `defer`: the posts come back as read, with their `reposts`, and
  // the caller has the ones it shows made ready at once (readyListPosts).
  // `reachMeters`: how far the list these are bands of goes, so they read their reposted posts once (placeRows).
  where = null,
  reads = null,
  defer = false,
  reachMeters = null,
}) {
  // 1. Validate surface
  if (!FEED_SURFACES.includes(surface)) {
    throw new Error(`Invalid feed surface: ${surface}`);
  }
  radiusMeters = placeRadiusMeters(radiusMeters);

  // Sports topic lane: Place + topic=sports is a fundamentally different
  // query (union of local geo + national country:US) with a stable merged
  // cursor on (rank_bucket, created_at, id). Delegate to getSportsFeed.
  if (topic === 'sports' && surface === 'place') {
    return getSportsFeed({
      userId,
      latitude,
      longitude,
      radiusMeters,
      sportsMode: sportsMode || 'for_you',
      eventKey: eventKey || null,
      cursorCreatedAt: cursorCreatedAt || null,
      cursorId: cursorId || null,
      cursorRankBucket: cursorRankBucket != null ? Number(cursorRankBucket) : null,
      limit,
    });
  }

  const parsedLimit = Math.max(Number(limit) || 20, 1);
  const overFetchLimit = parsedLimit + 20;
  const isFirstPage = !cursorCreatedAt && !cursorId;
  // Place lists the global pins at the top of page 1 (step 12) and every other post newest first, so its cursor needs
  // no pin state. Connections and Personas list their pinned posts first: the cursor post's pin state says where a
  // page continues, and it is read alongside the scope.
  const ordersByPin = surface !== 'place';
  // Read filters alongside the cursor and author graph; Connections also uses them
  // to keep muted or blocked people from introducing posts through a repost.
  const filtersRead = reads?.filtersRead || settle(getMuteAndHideFilters(userId));
  const cursorPinRead = ordersByPin ? settle(getCursorPinState(cursorId)) : null;
  // The connections are read beside the scope, not after it (they do not depend on it): one wait fewer on every page.
  const needsGraph = surface === 'connections' || (surface === 'place' && latitude != null && longitude != null);
  const graphRead = needsGraph ? reads?.graphRead || settle(connectionsGraph(userId, filtersRead)) : null;
  const scopeAccess = await (scopeAccessRead || postScopeAccess(userId));
  // Connections lists only what connections wrote or reposted for the viewer and the viewer's own posts for them, so
  // the global pins (Pantopus-wide notices) lead the other surfaces only.
  const globalPinsRead = isFirstPage && surface !== 'connections' && globalPins ? settle(getGlobalPins(scopeAccess)) : null;
  const initialCursorPinned = cursorPinRead ? await outcome(cursorPinRead) : null;

  // 2–4. Resolve author IDs and distribution target per surface
  let authorIds = null;
  let connectionGraph = null;
  let distributionTarget;
  let personaRankById = new Map();

  if (surface === 'place') {
    distributionTarget = 'place';
    if (latitude == null || longitude == null) {
      return {
        posts: [],
        pagination: { nextCursor: null, hasMore: false },
        requiresViewingLocation: true,
        message: 'Set an area to see local posts.',
      };
    }
    // Place lifts a post of the area to the time the viewer or one of their connections reposted it (placeRows).
    connectionGraph = await outcome(graphRead);
  } else if (surface === 'personas') {
    distributionTarget = 'persona_followers';
    const [memberships, ownedPersonas] = await Promise.all([
      loadFollowedPersonaMemberships(userId),
      loadOwnedPersonaFeedTargets(userId),
    ]);
    personaRankById = new Map();
    for (const item of [...memberships, ...ownedPersonas]) {
      if (!item.personaId) continue;
      const rank = Number(item.rank || 1);
      personaRankById.set(item.personaId, Math.max(Number(personaRankById.get(item.personaId) || 0), rank));
    }
    authorIds = [...personaRankById.keys()];
    if (!authorIds.length) {
      return { posts: [], pagination: { nextCursor: null, hasMore: false }, emptyGraph: true };
    }
  } else {
    // connections (connectionsGraph): someone with no connections yet still sees what they wrote for Connections
    distributionTarget = 'connections';
    connectionGraph = await outcome(graphRead);
  }

  // Pre-compute the query box and center for place surface. The box is widened so it holds
  // every post whose displayed point can be inside the radius; step 8b keeps those that are.
  let box, centerLat, centerLng;
  // One distance band: what is well inside its inner edge belongs to the bands before it (step 8b drops it), so the
  // query leaves it out rather than spend its rounds on it.
  let inside = null;
  if (surface === 'place') {
    centerLat = parseFloat(latitude);
    centerLng = parseFloat(longitude);
    box = widenForDisplayedPoints(boundingBoxFromCenter(centerLat, centerLng, radiusMeters));
    inside = minRadiusMeters ? boxInsideRadius(centerLat, centerLng, minRadiusMeters) : null;
  }

  // Fetch loop: keep fetching until we have enough visible posts or the
  // DB is exhausted. This prevents premature "all caught up" when many
  // consecutive posts are filtered by mute/hide/politics rules. Each round
  // reads twice as many rows as the one before (up to MAX_ROUND_ROWS), so a
  // long run of filtered posts is crossed in a few rounds.
  const MAX_ROUNDS = 5;
  // A distance band asks at once for as many rows as should hold its posts: around a small one, the box is mostly the
  // margin of the location rule, and three rounds of rows outside it were read before the page filled.
  let batch = overFetchLimit;
  if (surface === 'place' && reachMeters) {
    batch = Math.min(Math.ceil(overFetchLimit / bandShareOfBox(box, inside, minRadiusMeters, radiusMeters)), MAX_ROUND_ROWS);
  }
  let accumulated = [];
  let loopCursorCreatedAt = cursorCreatedAt;
  let loopCursorId = cursorId;
  let loopCursorPinned = initialCursorPinned;
  let dbExhausted = false;
  // Connections and Place: the reposts each fetched post carries, for its "reposted" line.
  const repostsByPostId = new Map();
  // Connections lists pinned posts first, then the rest, each newest first by when the post reached the viewer
  // (connectionRows): a repost at the moment it was reposted. Its cursor carries that time; the cursor post's pin
  // state says which of the two it is in. Place lists the same way without the pinned part (placeRows).
  const ordersByReached = surface !== 'personas';
  const hasCursor = Boolean(cursorCreatedAt && cursorId);
  let connectionsPinned = surface === 'connections' && (!hasCursor || initialCursorPinned === true);
  let reachedUpper = hasCursor ? { at: cursorCreatedAt, id: cursorId } : null;
  const reachedAtById = new Map();
  // Place: how far each post's shown point is, by id. An answer never says it for a post under a made-up name
  // (penName/present.js), and the new Pulse's bands need it (services/pulse/list.js).
  const metersById = new Map();

  // The posts every round reads: shown (with includeEnded, ended but not removed), in this viewer's scope, and of the
  // asked type, topic and tags.
  const surfacePosts = () => {
    const rows = supabaseAdmin.from('Post').select(surface === 'place' ? PLACE_POST_SELECT
      : ordersByReached ? CONNECTION_POST_SELECT : FEED_POST_SELECT);
    let query = scopeAccess.query(includeEnded
      ? rows.eq('moderation_state', 'live').or('archive_reason.is.null,archive_reason.neq.moderation').not('is_story', 'is', true)
      : onlyShownPosts(rows.is('archived_at', null)));
    // 6. postType and topic filters (topic=sports is its own lane, above)
    if (postType) query = query.eq('post_type', postType);
    if (postTypes?.length) query = query.in('post_type', postTypes);
    if (createdAfter) query = query.gte('created_at', createdAfter);
    if (where) query = where(query);
    if (topic) query = query.eq('topic', topic);
    // 7. tags filter
    if (tags?.length) query = query.overlaps('tags', tags);
    // 7b. Around you (2026-11-14): local news lives on Today, so the curator account's posts stay out of the Pulse
    // list. The Sports lane (above) keeps its own.
    if (surface === 'place' && aroundYouEnabled()) query = query.neq('origin', 'curator');
    return query;
  };

  // The query itself leaves out the posts of people the viewer muted or blocked (never the viewer's own), so someone
  // who posts a great deal can't use up the rounds; step 9 still checks every row. Connections already left them out
  // of its author graph.
  const excludedAuthorIds = [];
  if (surface !== 'connections') {
    const filters = await outcome(filtersRead);
    excludedAuthorIds.push(...[...new Set([...filters.mutedUserIds, ...filters.blockedUserIds])]
      .filter((id) => id !== userId && UUID_PATTERN.test(String(id)))
      .slice(0, MAX_QUERY_EXCLUDED_AUTHORS));
  }

  // 5. Place: every post for the area but the global pins (they lead page 1), read newest first, an order the
  // (created_at, id) index gives without sorting every post in the box. The box falls back to latitude/longitude when
  // the effective_* columns are NULL (a stale PostgREST schema cache after migration 20260308130000).
  const placePostsIn = (area) => withoutOthersUnplacedPosts(
    surfacePosts().not('is_global_pin', 'is', true).contains('distribution_targets', ['place']).or(
      `and(effective_latitude.gte.${area.south},effective_latitude.lte.${area.north},effective_longitude.gte.${area.west},effective_longitude.lte.${area.east}),` +
      `and(effective_latitude.is.null,latitude.gte.${area.south},latitude.lte.${area.north},longitude.gte.${area.west},longitude.lte.${area.east})`
    ), userId);
  const placePosts = () => {
    let query = placePostsIn(box);
    if (excludedAuthorIds.length) query = query.not('user_id', 'in', `(${excludedAuthorIds.join(',')})`);
    return inside ? query.or(outsideBox(inside)) : query;
  };
  // A band's own area, for the reposted posts it takes from the whole reach's (placeRows).
  const reach = surface === 'place' && reachMeters && reads ? {
    held: reads.reposted,
    posts: () => placePostsIn(widenForDisplayedPoints(boundingBoxFromCenter(centerLat, centerLng, reachMeters))),
    has: (row) => pointInBox(row.effective_latitude != null
      ? { latitude: row.effective_latitude, longitude: row.effective_longitude } : row, box),
  } : null;

  for (let round = 0; round < MAX_ROUNDS && accumulated.length < parsedLimit && !dbExhausted; round++) {
    let rawRows;
    if (ordersByReached) {
      let ordered;
      if (connectionsPinned) {
        ordered = await pinnedConnectionRows({
          posts: () => surfacePosts().eq('is_pinned', true), graph: connectionGraph, upper: reachedUpper,
        });
        connectionsPinned = false;
        reachedUpper = null;
      } else {
        const read = { graph: connectionGraph, upper: reachedUpper, sharesHeld: reads?.shares };
        const { rows, floor } = surface === 'connections'
          // Business posts reach a connection only through an explicit repost, not their writer (connectionRows).
          ? await connectionRows({ ...read, posts: () => surfacePosts().eq('is_pinned', false), batch: overFetchLimit })
          : await placeRows({ ...read, posts: placePosts, batch, lineIds: excludedAuthorIds.length, reach });
        ordered = rows;
        reachedUpper = floor && { at: floor };
        dbExhausted = !floor;
        if (surface === 'place') batch = Math.min(batch * 2, MAX_ROUND_ROWS);
      }
      rawRows = ordered.map(({ row }) => row);
      if (surface === 'place') withEmbedsToLoad(rawRows);
      for (const { row, reached } of ordered) reachedAtById.set(row.id, reached.at);
    } else {
      // 5. Personas: its pinned posts first, then newest first.
      let query = surfacePosts().order('is_pinned', { ascending: false });
      if (excludedAuthorIds.length) query = query.not('user_id', 'in', `(${excludedAuthorIds.join(',')})`);
      query = query
        .order('created_at', { ascending: false })
        .order('id', { ascending: false })
        .limit(batch)
        .in('identity_context_id', authorIds)
        .eq('identity_context_type', 'persona')
        .overlaps('distribution_targets', [distributionTarget]);

      // Cursor pagination
      query = applyPinnedCursorCondition(query, loopCursorCreatedAt, loopCursorId, loopCursorPinned);

      const { data, error } = await query;
      if (error) {
        logger.error('Feed query failed', { error: error.message, userId, surface });
        throw new Error(`Feed query failed: ${error.message}`);
      }
      rawRows = data || [];
      if (rawRows.length < batch) {
        dbExhausted = true;
      }
      batch = Math.min(batch * 2, MAX_ROUND_ROWS);
    }
    // Loaded once (filtersRead above) and reused across fetch iterations.
    const filters = await outcome(filtersRead);
    const filterPolitics = !filters.feedPreferences?.[politicsPrefKey(surface)];
    if (ordersByReached) {
      for (const row of rawRows) repostsByPostId.set(row.id, row.connection_reposts || []);
    }

    // 8. Normalize
    // A connection's repost never grants access to its original audience.
    const readableRows = surface === 'connections' ? await readablePosts(rawRows, userId)
      : await withoutUnreadablePrivatePosts(rawRows, userId);
    const visibleRows = surface === 'personas'
      ? readableRows.filter((post) => personaPostVisibleToViewer(
          post, Number(personaRankById.get(post.identity_context_id) || 0),
        ))
      : readableRows;
    let posts = visibleRows.map(r => normalizeFeedPostRow(r, new Set(), new Set()));

    // 8b. Haversine distance filter for place surface (bounding box is a
    // square approximation; this removes posts outside the true radius).
    // Radius and distance use the point each post shows this viewer; a post
    // that shows no point can't be placed in the area, so it stays out.
    if (surface === 'place') {
      posts = posts.filter(p => {
        const point = displayedPoint(p, userId, { orEffective: true });
        if (!point) return false;
        const dist = haversineMeters(centerLat, centerLng, point.latitude, point.longitude);
        p.distance_meters = Math.round(dist);
        metersById.set(p.id, p.distance_meters);
        return dist <= radiusMeters && (minRadiusMeters == null || dist > minRadiusMeters);
      });
    }

    // 9. Mute / hide / block
    posts = applyMuteHideFilters(posts, filters, surface, userId);


    // 9b. Phase 1 Sports main-feed rule: national curator sports STAY OUT of
    // All surfaces. The user sees national sports content only inside the
    // Sports tab (topic='sports'). User-created sports and local utility
    // sports still flow through.
    if (topic !== 'sports') {
      posts = posts.filter(p => !(
        p.topic === 'sports'
        && p.origin === 'curator'
        && p.audience === 'national'
      ));
    }

    // 10. Politics filtering
    if (filterPolitics) {
      posts = posts.filter(p => !isPoliticsPost(p));
    }
    if (keep) posts = posts.filter(keep);

    accumulated.push(...posts);

    // Advance cursor to the last raw row for the next round (Connections and Place keep their own, above)
    if (!ordersByReached && rawRows.length > 0) {
      const lastRaw = rawRows[rawRows.length - 1];
      loopCursorCreatedAt = lastRaw.created_at;
      loopCursorId = lastRaw.id;
      loopCursorPinned = !!lastRaw.is_pinned;
    }
  }

  // 11. Trim to limit. Query order already matches the display order: Place newest first (its global pins lead page 1,
  // step 12); Personas pinned first, then newest first within each pin bucket; Connections the same, by when each post
  // reached the viewer.
  const hasMore = !dbExhausted || accumulated.length > parsedLimit;
  let posts = accumulated.slice(0, parsedLimit);
  // Where the next page starts. A page cut at the limit continues after its last post. A page that came back short
  // with rows still unread continues after the last row the rounds read: every row they read after its last post was
  // filtered out, so the next page doesn't read those again, and a long run of them can't end the feed early.
  // Place continues below the time its rounds read down to (every post at that time is still to list). So does
  // Connections read with a further test or types (Pulse, reinvented's circles and chips): a circle of a few quiet people
  // can pass none of the rows the rounds read, and with no post on the page it ended there. (After the pinned round the
  // rounds start again from the top, `reachedUpper` null: the page then goes on after its last post.) Connections read
  // without them (today's apps) keeps its cursor as it was.
  const scansReached = surface === 'place' || (surface === 'connections' && Boolean(keep || postTypes?.length));
  const scanned = scansReached
    ? reachedUpper && { createdAt: reachedUpper.at, id: CURSOR_MAX_ID }
    : surface === 'personas' && loopCursorId && { createdAt: loopCursorCreatedAt, id: loopCursorId };
  const scanCursor = hasMore && accumulated.length <= parsedLimit && scanned ? scanned : null;

  // 12. Prepend global pins on the first page (no cursor = first page), Connections aside (globalPinsRead).
  // These bypass the surface, location and author filters, but not the read check or the
  // viewer's own blocks, mutes and hides (contract §0 and §5).
  if (globalPinsRead) {
    const globalPins = await outcome(globalPinsRead);
    if (globalPins.length) {
      const readablePins = (await readablePosts(globalPins, userId)).map(r => normalizeFeedPostRow(r));
      const shownPins = applyMuteHideFilters(readablePins, await outcome(filtersRead), surface, userId);
      // Deduplicate — a global pin might also match the regular query
      const regularIds = new Set(posts.map(p => p.id));
      const uniquePins = shownPins.filter(p => !regularIds.has(p.id));
      posts = [...uniquePins, ...posts];
    }
  }

  // 13. Enrich with like/save status and typed public authors; Connections and Place also name who reposted each
  // post (the viewer and their connections).
  const shown = defer ? posts : await readyListPosts(posts, ordersByReached ? repostsByPostId : null, userId);

  // 14–15. Build pagination and return. A Connections cursor carries when its post reached the viewer, which apps send
  // back unchanged as cursorCreatedAt.
  const lastPost = shown.length > 0 ? shown[shown.length - 1] : null;
  return {
    posts: shown,
    pagination: {
      nextCursor: scanCursor
        || (lastPost ? { createdAt: reachedAtById.get(lastPost.id) || lastPost.created_at, id: lastPost.id } : null),
      hasMore,
    },
    ...(surface === 'connections' && !connectionGraph.connectionIds.length ? { emptyGraph: true } : {}),
    ...(withReachedAt ? { reachedAt: reachedAtById, metersAway: metersById } : {}),
    ...(defer ? { reposts: repostsByPostId } : {}),
  };
}

/**
 * Posts as getListFeed answers them: like and save status, typed public authors and, for the posts in `reposts` (post
 * id → its reposts by the viewer and their connections), who reposted them.
 */
async function readyListPosts(posts, reposts, userId) {
  const [enriched, repostLines] = await Promise.all([
    enrichFeedPosts(posts, userId),
    reposts ? repostedByLines(posts, reposts, userId) : new Map(),
  ]);
  return repostLines.size
    ? enriched.map((post) => (repostLines.has(post.id) ? { ...post, reposted_by: repostLines.get(post.id) } : post))
    : enriched;
}

/**
 * What the reads of one list request share (getListFeed's `reads`): the viewer's filters and connections, each read
 * once, the reposts of those connections as they are read (sharesBelow) and, for one list's bands, the reposted posts
 * (repostedRowsOf). Never kept past the request.
 */
function sharedListReads(userId) {
  const filtersRead = settle(getMuteAndHideFilters(userId));
  return { filtersRead, graphRead: settle(connectionsGraph(userId, filtersRead)), shares: new Map(), reposted: new Map() };
}

// ---------------------------------------------------------------------------
// getSportsFeed — Sports topic lane (place + national union)
//
// Builds two underlying queries:
//   1) Local:    distribution_targets @> {place}   + geo box + topic=sports
//   2) National: distribution_targets @> {country:US} + topic=sports
// Merges them, computes rank_bucket per post from the ranking ladder, and
// orders by (rank_bucket ASC, created_at DESC, id DESC). Pagination is
// keyset on that triple: the cursor encodes (rankBucket, createdAt, id),
// so the next page starts strictly after the last returned row regardless
// of which underlying source the row came from.
// ---------------------------------------------------------------------------

// Posts older than this are skipped entirely in the sports lane — game
// threads, watch prompts, and playoff starters go stale fast.
const SPORTS_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

// Minimum comment count in the last 24h to qualify as an "active thread"
// for rank_bucket = 1.
const SPORTS_ACTIVE_THREAD_MIN_COMMENTS = 3;
const SPORTS_ACTIVE_THREAD_WINDOW_MS = 24 * 60 * 60 * 1000;
const SPORTS_FETCH_PAGE_LIMIT = 200;
const SPORTS_FETCH_MAX_ROWS_PER_SIDE = 5000;
// computeSportsRankBucket's last bucket.
const SPORTS_LAST_BUCKET = 5;

/**
 * Compute the rank bucket (0 = best) for a sports post.
 * See the ranking ladder in the plan.
 */
function computeSportsRankBucket(post, ctx) {
  const {
    viewerLatitude,
    viewerLongitude,
    radiusMeters,
    activeEventKeys,
  } = ctx;

  const metadata = post.post_metadata || {};
  const scope = post.sports_scope || null;

  // distance_meters is measured to the point the post shows the viewer
  // (fetchSportsCandidates), so the ranking never tests the stored point.
  const withinRadius = viewerLatitude != null && viewerLongitude != null
    && post.distance_meters != null && post.distance_meters <= radiusMeters;

  // Bucket 0: Nearby user-created sports posts
  if (post.origin === 'user' && withinRadius) return 0;

  // Bucket 1: Active threads (high recent comment count)
  const commentWindowStart = Date.now() - SPORTS_ACTIVE_THREAD_WINDOW_MS;
  const createdMs = post.created_at ? new Date(post.created_at).getTime() : 0;
  if (
    createdMs >= commentWindowStart
    && (post.comment_count || 0) >= SPORTS_ACTIVE_THREAD_MIN_COMMENTS
  ) {
    return 1;
  }

  // Bucket 2: Local / regional team posts
  if (scope === 'local' || scope === 'regional') return 2;

  // Bucket 3: Active major-event posts
  if (metadata.event_key && activeEventKeys.has(metadata.event_key)) return 3;

  // Bucket 4: Watch / utility posts
  if (scope === 'watch' || metadata.is_watch_prompt === true) return 4;

  // Bucket 5: Seeded posts with zero engagement (fall-through)
  if (
    post.origin === 'curator'
    && (post.like_count || 0) + (post.comment_count || 0) === 0
  ) {
    return 5;
  }

  // Anything else falls into the last bucket so it still renders somewhere
  // in For You if it survived the mode/scope gates.
  return 5;
}

function isSportsFresh(post) {
  const freshUntil = post.post_metadata?.fresh_until;
  if (!freshUntil) return true;
  const deadline = new Date(freshUntil).getTime();
  if (!Number.isFinite(deadline)) return true;
  return Date.now() <= deadline;
}

function compareSportsTuple(a, b) {
  // Sort ASC by rank_bucket, DESC by created_at, DESC by id.
  if (a._rankBucket !== b._rankBucket) return a._rankBucket - b._rankBucket;
  const at = new Date(a.created_at).getTime();
  const bt = new Date(b.created_at).getTime();
  if (at !== bt) return bt - at; // newer first
  if (a.id < b.id) return 1;
  if (a.id > b.id) return -1;
  return 0;
}

async function fetchSportsCandidates({
  filters,
  surface,
  userId,
  localBox,
  localCenterLat,
  localCenterLng,
  includeLocal,
  includeNational,
  extraFilter, // optional row-level predicate
  pageLimit = SPORTS_FETCH_PAGE_LIMIT,
  maxRowsPerSide = SPORTS_FETCH_MAX_ROWS_PER_SIDE,
}) {
  const cutoffIso = new Date(Date.now() - SPORTS_MAX_AGE_MS).toISOString();
  const scopeAccess = await postScopeAccess(userId);
  // The local query reads a widened box; a local row counts when the point it
  // shows this viewer is inside localBox.
  const localQueryBox = localBox ? widenForDisplayedPoints(localBox) : null;

  async function fetchSide(kind) {
    const rows = [];
    let loopCursorCreatedAt = null;
    let loopCursorId = null;
    let exhausted = false;

    while (!exhausted && rows.length < maxRowsPerSide) {
      let query = scopeAccess.query(onlyShownPosts(supabaseAdmin
        .from('Post')
        .select(FEED_POST_SELECT)
        .is('archived_at', null)))
        .eq('topic', 'sports')
        .gte('created_at', cutoffIso)
        .order('created_at', { ascending: false })
        .order('id', { ascending: false })
        .limit(Math.min(pageLimit, maxRowsPerSide - rows.length));

      if (kind === 'local') {
        query = withoutOthersUnplacedPosts(query
          .contains('distribution_targets', ['place'])
          .or(
            `and(effective_latitude.gte.${localQueryBox.south},effective_latitude.lte.${localQueryBox.north},effective_longitude.gte.${localQueryBox.west},effective_longitude.lte.${localQueryBox.east}),`
            + `and(effective_latitude.is.null,latitude.gte.${localQueryBox.south},latitude.lte.${localQueryBox.north},longitude.gte.${localQueryBox.west},longitude.lte.${localQueryBox.east})`
          ), userId);
      } else {
        // National Sports content is platform-curated only. User-created
        // Sports posts can appear in local/social surfaces, never country-wide.
        query = query
          .eq('audience', 'national')
          .eq('origin', 'curator')
          .contains('distribution_targets', ['country:US']);
      }

      query = applyCursorCondition(query, loopCursorCreatedAt, loopCursorId);

      const { data, error } = await query;
      if (error) return { kind, data: rows, error };

      const pageRows = data || [];
      rows.push(...pageRows);
      if (pageRows.length < pageLimit) {
        exhausted = true;
      } else {
        const lastRaw = pageRows[pageRows.length - 1];
        loopCursorCreatedAt = lastRaw.created_at;
        loopCursorId = lastRaw.id;
      }
    }

    if (rows.length >= maxRowsPerSide) {
      logger.warn('Sports candidate scan hit per-side cap', { kind, maxRowsPerSide });
    }

    const shown = kind === 'local'
      ? rows.filter((row) => pointInBox(displayedPoint(row, userId, { orEffective: true }), localBox))
      : rows;
    return { kind, data: shown, error: null };
  }

  const tasks = [];
  if (includeLocal && localBox) tasks.push(fetchSide('local'));
  if (includeNational) tasks.push(fetchSide('national'));

  const results = await Promise.all(tasks);
  const seen = new Set();
  const merged = [];
  for (const r of results) {
    if (r.error) {
      logger.error('Sports query failed', { error: r.error.message, kind: r.kind });
      throw new Error(`Sports feed query failed: ${r.error.message}`);
    }
    for (const row of r.data || []) {
      if (seen.has(row.id)) continue;
      seen.add(row.id);
      merged.push(row);
    }
  }

  let posts = merged.map(row => normalizeFeedPostRow(row, new Set(), new Set()));

  // Distance bookkeeping for the local bucket scoring, to the point each post
  // shows this viewer.
  if (localCenterLat != null && localCenterLng != null) {
    posts.forEach(p => {
      const point = displayedPoint(p, userId, { orEffective: true });
      if (point) {
        p.distance_meters = Math.round(haversineMeters(localCenterLat, localCenterLng, point.latitude, point.longitude));
      }
    });
  }

  posts = applyMuteHideFilters(posts, filters, surface, userId);
  posts = posts.filter(isSportsFresh);
  if (extraFilter) posts = posts.filter(extraFilter);

  return posts;
}

async function getSportsFeed({
  userId,
  latitude,
  longitude,
  radiusMeters = 16000,
  sportsMode = 'for_you',
  eventKey = null,
  cursorCreatedAt = null,
  cursorId = null,
  cursorRankBucket = null,
  limit = 20,
}) {
  const parsedLimit = Number(limit) || 20;

  if (latitude == null || longitude == null) {
    return {
      posts: [],
      pagination: { nextCursor: null, hasMore: false },
      requiresViewingLocation: true,
      message: 'Set an area to see local posts.',
    };
  }

  const centerLat = parseFloat(latitude);
  const centerLng = parseFloat(longitude);
  const box = boundingBoxFromCenter(centerLat, centerLng, radiusMeters);

  const [activeEvents, filters] = await Promise.all([
    getActiveSportsEvents(),
    getMuteAndHideFilters(userId),
  ]);
  const activeEventKeys = new Set(activeEvents.map(e => e.event_key));
  const effectiveEventKey = eventKey || activeEvents[0]?.event_key || null;

  const filterPolitics = !filters.feedPreferences?.[politicsPrefKey('place')];

  // Mode shaping — determines which underlying queries to run and any
  // additional row-level predicate applied before bucket ranking.
  let includeLocal = true;
  let includeNational = true;
  let extraFilter = null;

  if (sportsMode === 'local') {
    includeNational = false;
  } else if (sportsMode === 'event') {
    // Event mode is national-first. If no active event exists at all, return
    // an empty result rather than silently falling back to For You.
    includeLocal = false;
    if (!effectiveEventKey) {
      return {
        posts: [],
        pagination: { nextCursor: null, hasMore: false },
        noActiveEvent: true,
      };
    }
    extraFilter = (p) => (p.post_metadata?.event_key === effectiveEventKey);
  } else if (sportsMode === 'watch') {
    extraFilter = (p) => (
      p.sports_scope === 'watch'
      || p.post_metadata?.is_watch_prompt === true
    );
  } else if (sportsMode !== 'for_you') {
    throw new Error(`Invalid sportsMode: ${sportsMode}`);
  }

  let candidates = await fetchSportsCandidates({
    filters,
    surface: 'place',
    userId,
    localBox: box,
    localCenterLat: centerLat,
    localCenterLng: centerLng,
    includeLocal,
    includeNational,
    extraFilter,
  });

  if (filterPolitics) {
    candidates = candidates.filter(p => !isPoliticsPost(p));
  }

  // For Local mode, enforce the true radius (the bounding box was a
  // square approximation), measured to the point each post shows this viewer.
  if (sportsMode === 'local') {
    candidates = candidates.filter(p => p.distance_meters != null && p.distance_meters <= radiusMeters);
  }

  const rankCtx = {
    viewerLatitude: centerLat,
    viewerLongitude: centerLng,
    radiusMeters,
    activeEventKeys,
  };

  for (const p of candidates) {
    p._rankBucket = computeSportsRankBucket(p, rankCtx);
  }

  candidates.sort(compareSportsTuple);

  // Keyset pagination on (rank_bucket, created_at, id): skip anything <= cursor tuple. The iPhone and Android apps
  // send the cursor back without its rank bucket: the cursor post's own bucket stands in, or the last bucket when it
  // is no longer a candidate, so their next page continues instead of repeating page 1.
  if (cursorCreatedAt && cursorId) {
    let cursorBucket = cursorRankBucket;
    if (!Number.isInteger(cursorBucket)) {
      const cursorPost = candidates.find((p) => p.id === cursorId);
      cursorBucket = cursorPost ? cursorPost._rankBucket : SPORTS_LAST_BUCKET;
    }
    const cutoffTime = new Date(cursorCreatedAt).getTime();
    candidates = candidates.filter(p => {
      if (p._rankBucket !== cursorBucket) return p._rankBucket > cursorBucket;
      const pt = new Date(p.created_at).getTime();
      if (pt !== cutoffTime) return pt < cutoffTime;
      return p.id < cursorId;
    });
  }

  const page = candidates.slice(0, parsedLimit);
  const hasMore = candidates.length > parsedLimit;
  const enriched = await enrichFeedPosts(page, userId);

  // Strip internal scoring field before returning to caller.
  for (const p of enriched) delete p._rankBucket;

  const last = page[page.length - 1] || null;
  return {
    posts: enriched,
    pagination: {
      nextCursor: last
        ? {
          createdAt: last.created_at,
          id: last.id,
          rankBucket: last._rankBucket ?? computeSportsRankBucket(last, rankCtx),
        }
        : null,
      hasMore,
    },
    activeEventKey: effectiveEventKey,
  };
}

// ---------------------------------------------------------------------------
// getMapFeed
// ---------------------------------------------------------------------------

// The rows a map read found that this viewer is shown, normalized: readable (a connection's repost never grants
// access to its original audience), not muted, hidden or blocked, and without politics unless the viewer chose it.
async function shownMapRows(rows, { userId, surface, filtersRead }) {
  const [readableRows, filters] = await Promise.all([
    surface === 'connections' ? readablePosts(rows, userId) : withoutUnreadablePrivatePosts(rows, userId),
    outcome(filtersRead),
  ]);
  const posts = applyMuteHideFilters(
    readableRows.map(row => normalizeFeedPostRow(row, new Set(), new Set())),
    filters,
    surface,
    userId
  );
  return filters.feedPreferences?.[politicsPrefKey(surface)] ? posts : posts.filter(p => !isPoliticsPost(p));
}

/**
 * The posts this viewer may see on the map that are displayed inside the
 * bounding box, newest first, each with its displayed point, not enriched.
 *
 * @returns {Promise<Array<{post: object, point: {latitude: number, longitude: number}}>>}
 */
async function loadMapPosts({
  userId,
  surface = 'place',
  south,
  west,
  north,
  east,
  postType,
  limit = 50,
  createdAfter = null,
  filtersRead: sharedFiltersRead = null,
  scopeAccessRead: sharedScopeAccessRead = null,
}) {
  const normalizedSurface = FEED_SURFACES.includes(surface) ? surface : 'place';
  const queryLimit = Math.max(Number(limit) || 50, 1);
  // Connections also excludes muted or blocked reposters from its author graph.
  const filtersRead = sharedFiltersRead || settle(getMuteAndHideFilters(userId));

  // 1. Who the surface reads: Place every post for the area, Connections the list's graph (connectionsGraph)
  const [scopeAccess, graph] = await Promise.all([
    sharedScopeAccessRead || postScopeAccess(userId),
    normalizedSurface === 'connections' ? connectionsGraph(userId, filtersRead) : null,
  ]);

  // 2. Build query with bounding box (fall back to latitude/longitude when effective_* is NULL).
  // Stored points are searched in the box widened by the most the location rule moves
  // a point; step 6 keeps the posts displayed inside the box itself, so which posts
  // come back follows the points the viewer sees, never the stored ones.
  const box = { south, west, north, east };
  const queryBox = widenForDisplayedPoints(box);
  const boxPosts = () => {
    const posts = withoutOthersUnplacedPosts(scopeAccess.query(onlyShownPosts(supabaseAdmin
      .from('Post')
      .select(graph ? CONNECTION_POST_SELECT : FEED_POST_COLUMNS)
      .is('archived_at', null)))
      .or(
        `and(effective_latitude.gte.${queryBox.south},effective_latitude.lte.${queryBox.north},effective_longitude.gte.${queryBox.west},effective_longitude.lte.${queryBox.east}),` +
        `and(effective_latitude.is.null,latitude.gte.${queryBox.south},latitude.lte.${queryBox.north},longitude.gte.${queryBox.west},longitude.lte.${queryBox.east})`
      ), userId)
      .order('created_at', { ascending: false })
      .limit(queryLimit + 40);
    // The new Pulse's time row (Live: the last 24 hours): only posts from its start are read, so the newest 200 of any
    // age are not read and made ready only to be dropped by the caller's own time test.
    const timed = createdAfter ? posts.gte('created_at', createdAfter) : posts;
    return postType ? timed.eq('post_type', postType) : timed;
  };

  let read;
  if (graph && graph.writerIds.length > MAX_LINE_IDS) {
    // More people than one request line holds: read a group at a time (connectionPostsInGroups).
    read = connectionPostsInGroups(boxPosts, graph, queryLimit + 40);
  } else {
    let query = boxPosts();
    query = graph ? connectionPostsQuery(query, graph) : query.overlaps('distribution_targets', ['place']);
    // Around you (2026-11-14): the curator account's posts stay off the Pulse map, as off its list.
    if (!graph && aroundYouEnabled()) query = query.neq('origin', 'curator');
    read = query;
  }

  const { data, error } = await read;
  if (error) {
    throw new Error(`Failed to load map posts: ${error.message}`);
  }

  // 3–5. Readable, not muted, hidden or blocked, politics as the viewer chose
  const rows = graph ? (data || []) : withEmbedsToLoad(data || []);
  const posts = await shownMapRows(rows, { userId, surface: normalizedSurface, filtersRead });

  // 6. Keep the posts displayed inside the box (a post without a displayed point has no pin)
  const shown = posts
    .map(post => ({ post, point: displayedPoint(post, userId) }))
    .filter(({ point }) => pointInBox(point, box));

  // 7. Trim
  return shown.slice(0, queryLimit);
}

/**
 * Map-view feed query — posts displayed within a bounding box.
 *
 * @param {Object} opts
 * @param {string} opts.userId
 * @param {string} [opts.surface]      – defaults to 'place'
 * @param {number} opts.south
 * @param {number} opts.west
 * @param {number} opts.north
 * @param {number} opts.east
 * @param {string} [opts.postType]
 * @param {number} [opts.limit]        – defaults to 50
 * @returns {Promise<object[]>}
 */
async function getMapFeed(opts) {
  // A Place map reads at most the cap around the box's center, unless the caller explicitly
  // requests a bounded wide read (Pulse, reinvented: still strictly capped at `limit` rows).
  const box = opts.surface === 'connections' || opts.allowWide ? {} : capPlaceBox(opts);
  const shown = await loadMapPosts({ ...opts, ...box });
  // 8. Enrich; this applies the response privacy, which puts each pin at its displayed point
  return enrichFeedPosts(shown.map(({ post }) => post), opts.userId);
}

/**
 * Combined Place + Connections map feed for Pulse, reinvented: shares one mute/hide filter read,
 * one postScopeAccess read, deduplicates overlapping rows before enrichment, and runs a single
 * enrichFeedPosts pass. Returns `{ posts, capped }` where `capped` is true when either surface
 * reached `limit`. `withReposts` adds `reposts`: by post id, the reposts by the viewer and their connections, which lift
 * a post in the lists (`reachedTime`) and are named in its "reposted" line (`repostedByLines`).
 */
async function getCombinedMapFeed(opts) {
  const { includePlace = true, includeConnections = true, allowWide = false, withReposts = false } = opts;
  if (!includePlace && !includeConnections) return { posts: [], capped: false, ...(withReposts ? { reposts: new Map() } : {}) };
  const queryLimit = Math.max(Number(opts.limit) || 50, 1);
  const filtersRead = settle(getMuteAndHideFilters(opts.userId));
  const scopeAccessRead = postScopeAccess(opts.userId);
  const placeBox = allowWide ? {} : capPlaceBox(opts);
  // Whose reposts count is read beside the posts; caught here too, as a failed posts read leaves it with nobody waiting.
  const graphRead = withReposts ? connectionsGraph(opts.userId, filtersRead) : null;
  graphRead?.catch(() => {});

  const [placeShown, connShown] = await Promise.all([
    includePlace
      ? loadMapPosts({ ...opts, ...placeBox, surface: 'place', filtersRead, scopeAccessRead })
      : [],
    includeConnections
      ? loadMapPosts({ ...opts, surface: 'connections', filtersRead, scopeAccessRead }).catch((error) => {
        logger.warn('feed.combined_map_connections_failed', { error: error.message });
        return [];
      })
      : [],
  ]);

  const capped = placeShown.length >= queryLimit || connShown.length >= queryLimit;
  const seen = new Set();
  const merged = [];
  for (const entry of placeShown) {
    if (!seen.has(entry.post.id)) {
      seen.add(entry.post.id);
      merged.push(entry.post);
    }
  }
  for (const entry of connShown) {
    if (!seen.has(entry.post.id)) {
      seen.add(entry.post.id);
      merged.push(entry.post);
    }
  }
  if (!merged.length) return { posts: [], capped, ...(withReposts ? { reposts: new Map() } : {}) };
  const [enriched, reposts] = await Promise.all([
    enrichFeedPosts(merged, opts.userId),
    withReposts ? repostsOf(merged.map((post) => post.id), (await graphRead).reposterIds) : null,
  ]);
  return { posts: enriched, capped, ...(withReposts ? { reposts } : {}) };
}

/**
 * The reposts of these posts by `reposterIds`, by post id. Read on their own, not taken from the Connections half above:
 * that half leaves out posts the Place half holds (its own politics choice, its cap, a failed read). Fails as a list's
 * read does, so no page is ordered without them.
 */
async function repostsOf(postIds, reposterIds) {
  const reads = await Promise.all(idBatches(postIds).flatMap((posts) => idGroups(reposterIds).map((people) => supabaseAdmin
    .from('PostShare').select('post_id, user_id, created_at')
    .eq('share_type', 'repost').in('post_id', posts).in('user_id', people))));
  const byPost = new Map();
  for (const { data, error } of reads) {
    if (error) throw new Error(`Failed to load reposts: ${error.message}`);
    for (const share of data || []) byPost.set(share.post_id, [...(byPost.get(share.post_id) || []), share]);
  }
  return byPost;
}

/** When a post reached this viewer's lists: when it was written, or its latest repost in `reposts` (getCombinedMapFeed). */
function reachedTime(post, reposts) {
  return reachedAt({ created_at: post.created_at, connection_reposts: reposts?.get(post.id) }, true)?.at || post.created_at;
}

/**
 * Pulse, reinvented's Explore (coord CONTRACT 6f): of these post ids, the ones this viewer's Place map would show,
 * wherever they are, by the map's own steps (1 to 6 of loadMapPosts with the ids in place of the box; a post without
 * a displayed point has no pin), enriched as getMapFeed's. Called by nothing of today's.
 *
 * @returns {Promise<object[]>}
 */
async function getPlaceMapPostsByIds({ userId, ids }) {
  const wanted = [...new Set((ids || []).filter(Boolean))].slice(0, 500);
  if (!wanted.length) return [];
  const filtersRead = settle(getMuteAndHideFilters(userId));
  const scopeAccess = await postScopeAccess(userId);
  // IDS_PER_READ ids at a time, side by side, read and enriched (the enrichment reads by the same ids), then joined.
  return (await Promise.all(idBatches(wanted).map(async (batch) => {
    let query = withoutOthersUnplacedPosts(scopeAccess.query(onlyShownPosts(supabaseAdmin
      .from('Post')
      .select(FEED_POST_COLUMNS)
      .is('archived_at', null)))
      .in('id', batch), userId)
      .overlaps('distribution_targets', ['place']);
    if (aroundYouEnabled()) query = query.neq('origin', 'curator');
    const { data, error } = await query;
    if (error) throw new Error(`Failed to load Explore's posts: ${error.message}`);
    const posts = await shownMapRows(withEmbedsToLoad(data || []), { userId, surface: 'place', filtersRead });
    return enrichFeedPosts(posts.filter((post) => displayedPoint(post, userId)), userId);
  }))).flat();
}

/**
 * Pulse, reinvented's lists that are not maps (Mentions of you, Atlas search): of these post ids, the ones this viewer
 * may read, by the same walls as a post's own page (readablePosts), less what they muted or hid, enriched as
 * getMapFeed's. Wherever a post was shared and whether or not it has a point to show: read through the Place map's
 * steps (getPlaceMapPostsByIds), a post shared with connections only, or one with no pin, was dropped from both lists
 * though its reader may open it. Called by nothing of today's.
 *
 * @returns {Promise<object[]>}
 */
async function getReadablePostsByIds({ userId, ids }) {
  const wanted = [...new Set((ids || []).filter(Boolean))].slice(0, 500);
  if (!wanted.length) return [];
  const filtersRead = settle(getMuteAndHideFilters(userId));
  // IDS_PER_READ ids at a time, side by side, as getPlaceMapPostsByIds.
  return (await Promise.all(idBatches(wanted).map(async (batch) => {
    let query = onlyShownPosts(supabaseAdmin.from('Post').select(FEED_POST_COLUMNS).is('archived_at', null)).in('id', batch);
    if (aroundYouEnabled()) query = query.neq('origin', 'curator');
    const { data, error } = await query;
    if (error) throw new Error(`Failed to load posts: ${error.message}`);
    const posts = await shownMapRows(withEmbedsToLoad(data || []), { userId, surface: 'connections', filtersRead });
    return enrichFeedPosts(posts, userId);
  }))).flat();
}

// Ids per read in the two reads by id above: they go in the request line, and hundreds made it too long for the
// database's web front, so the read failed (Explore then listed Moments only).
const IDS_PER_READ = 100;
function idBatches(ids) {
  const out = [];
  for (let at = 0; at < ids.length; at += IDS_PER_READ) out.push(ids.slice(at, at + IDS_PER_READ));
  return out;
}

// The most posts with no place the Connections map lists (the newest).
const MAX_UNPLACED_POSTS = 50;

/**
 * The Connections map's posts with no place: the posts the Connections list holds that show this
 * viewer no point, so no pin (written without a place, or with one only its author sees). Newest
 * first by when each reached the viewer, as the list orders them, enriched like the map's posts.
 * Place has none to list: every Place post has a place.
 *
 * @returns {Promise<{ posts: object[], hasMore: boolean }>}
 */
async function getUnplacedConnectionPosts({ userId, postType, limit = MAX_UNPLACED_POSTS, enrich = true }) {
  const filtersRead = settle(getMuteAndHideFilters(userId));
  const [scopeAccess, graph] = await Promise.all([postScopeAccess(userId), connectionsGraph(userId, filtersRead)]);
  const batch = limit + 40;
  const unplacedPosts = () => scopeAccess.query(onlyShownPosts(supabaseAdmin
    .from('Post')
    .select(CONNECTION_POST_SELECT)
    .is('archived_at', null)))
    // The rows that can show no point: none stored, or one only its author sees (displayedPoint decides below).
    .or(`latitude.is.null,longitude.is.null,and(location_precision.eq.none,user_id.neq.${userId})`);
  let read;
  if (graph.writerIds.length > MAX_LINE_IDS) {
    // More people than one request line holds: read a group at a time (connectionPostsInGroups).
    read = connectionPostsInGroups(() => {
      const posts = unplacedPosts().order('created_at', { ascending: false }).limit(batch);
      return postType ? posts.eq('post_type', postType) : posts;
    }, graph, batch);
  } else {
    let query = connectionPostsQuery(unplacedPosts(), graph)
      .order('created_at', { ascending: false })
      .limit(batch);
    if (postType) query = query.eq('post_type', postType);
    read = query;
  }
  const { data, error } = await read;
  if (error) throw new Error(`Failed to load map posts with no place: ${error.message}`);
  const rows = data || [];
  const reached = new Map(rows.map((row) => [row.id, reachedConnectionsAt(row, graph.writerIdSet)]));
  const unplaced = (await shownMapRows(rows, { userId, surface: 'connections', filtersRead }))
    .filter((post) => reached.get(post.id) && !displayedPoint(post, userId))
    .sort((a, b) => byReachedDesc({ row: a, reached: reached.get(a.id) }, { row: b, reached: reached.get(b.id) }));
  return {
    // `enrich: false` (the new Pulse's "N without a place" count): the rows as read, for a caller that only counts them.
    posts: enrich ? await enrichFeedPosts(unplaced.slice(0, limit), userId) : unplaced.slice(0, limit),
    hasMore: unplaced.length > limit || rows.length === batch,
  };
}

// Half-sides, in degrees, of the widening boxes the empty-map hint searches:
// about 11, 110 and 1,100 km north to south, then anywhere.
const NEAREST_MAP_POST_HALF_SIDES = [0.1, 1, 10, 180];

/**
 * The empty-map hint: where this viewer's map shows the post nearest to a point,
 * among the posts their map would show (same surface, post type and filters),
 * measured to and returning the displayed point. null when none is near.
 *
 * @returns {Promise<{latitude: number, longitude: number}|null>}
 */
async function findNearestMapPost({ userId, surface = 'place', postType, latitude, longitude }) {
  for (const half of NEAREST_MAP_POST_HALF_SIDES) {
    const shown = await loadMapPosts({
      userId,
      surface,
      postType,
      south: Math.max(latitude - half, -90),
      west: Math.max(longitude - half, -180),
      north: Math.min(latitude + half, 90),
      east: Math.min(longitude + half, 180),
    });
    let nearest = null;
    let nearestMeters = Infinity;
    for (const { point } of shown) {
      const meters = haversineMeters(latitude, longitude, point.latitude, point.longitude);
      if (meters < nearestMeters) {
        nearest = point;
        nearestMeters = meters;
      }
    }
    if (nearest) return nearest;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Exports
// ---------------------------------------------------------------------------

module.exports = {
  getListFeed,
  readyListPosts,
  sharedListReads,
  getMapFeed,
  getCombinedMapFeed,
  getPlaceMapPostsByIds,
  getReadablePostsByIds,
  getUnplacedConnectionPosts,
  findNearestMapPost,
  getSportsFeed,
  getActiveSportsEvents,
  // Exported for use by posts.js during migration (these still exist in posts.js too)
  normalizeMediaUrls,
  normalizeAlignedMediaUrls,
  normalizeFeedPostRow,
  attachIdentityAuthors,
  loadIdentityAuthorRows,
  getMuteAndHideFilters,
  applyMuteHideFilters,
  enrichWithUserStatus,
  enrichFeedPosts,
  attachQuotedPosts,
  loadReactionSummaries,
  loadSignalSummaries,
  loadReactionAndSignalSummaries,
  reinventedFor,
  applyPostLocationPrivacy,
  // Where everyone but its author is shown a post (Pulse, reinvented's search index, services/pulse/searchIndex.js).
  displayedPoint,
  placeLabelForOthers,
  areaOf,
  refreshSkyEverywhere,
  sortMatchedBusinessesByRating,
  dropUnpublishedMatches,
  applyCursorCondition,
  buildCursorPagination,
  applyPinnedCursorCondition,
  isPoliticsPost,
  invalidateFilterCache,
  FEED_POST_SELECT,
  onlyShownPosts,
  // Lists that order posts by when each reached them (a repost at the time it was reposted)
  reachedRows,
  reachedAt,
  reachedTime,
  repostedByLines,
  withConnectionReposts,
  CURSOR_MAX_ID,
  VIEWER_REPOST_NAME,
  // P0.3: legacy CREATOR_SELECT removed. Importers should pull
  // SAFE_CREATOR_SELECT directly from serializers/identitySerializers.
};
