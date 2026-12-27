const express = require('express');
const { createHash, createHmac } = require('node:crypto');
const router = express.Router();
const supabaseAdmin = require('../config/supabaseAdmin');
const blockService = require('../services/blockService');
const verifyToken = require('../middleware/verifyToken');
const optionalAuth = require('../middleware/optionalAuth');
const validate = require('../middleware/validate');
const Joi = require('joi');
const logger = require('../utils/logger');
const {
  computeTrustState, getPostingIdentities, canPostToAudience, canPostToPlace, canHomePostToPlace, mediaCaptureNear,
} = require('../utils/trustState');
const { canPostWithIdentityToAudience } = require('../utils/identityPolicy');
const {
  ensureLocalProfile,
  getPersonaById,
  localDisplayNames,
} = require('../utils/identityProfiles');
const { isPersonaEnabled, isLaunchFeatureEnabled } = require('../utils/featureFlags');
const {
  SAFE_CREATOR_SELECT,
  serializeUserAsLocalIdentity,
  serializeUserIdentityForViewer,
  serializeFanForCreator,
  serializeAudienceProfileForViewer,
} = require('../serializers/identitySerializers');
const { matchBusinessesForPost } = require('../jobs/organicMatch');
const { checkHomePermission, getActiveOccupancy, mapLegacyRole } = require('../utils/homePermissions');
const { computeUtilityScore } = require('../utils/feedRanking');
const { reactionNotice, normalizePostReaction, shownReaction, normalizePostSignal, shownSignal } = require('../utils/postReaction');
const s3 = require('../services/s3Service');
const feedService = require('../services/feedService');
const { loadChatPeople, chatPersonRow, nameFor } = require('../services/chatPeople');
const marketplaceService = require('../services/marketplace/marketplaceService');
const { generateNeighborhoodFacts } = require('../services/ai/neighborhoodFactService');
const { encodeGeohash6: _encodeGeohash6 } = require('../utils/geohash');
const { resolveLocation } = require('../services/context/locationResolver');
const { taggedPlaceKind } = require('../utils/postPlaceTag');
const skyPlaces = require('../services/skyPlaces');
const placeRefs = require('../services/placeRefs');
const businessPulseReplies = require('../services/businessPulseReplies');
const { notifyBusinessTeam } = require('../services/businessNotifications');
const { audit: auditBusiness } = require('../services/businessActing');

// ── Cold-start seeding helpers ──────────────────────────────────────────

/**
 * Build a synthetic feed item from a FactCard.
 */
function _buildSeededItem(fact, timestamp, systemAuthor) {
  return {
    id: fact.id,
    user_id: null,
    title: fact.title,
    content: fact.body,
    media_urls: [],
    media_types: [],
    media_thumbnails: [],
    media_live_urls: [],
    post_type: fact.post_type || 'general',
    post_format: 'standard',
    visibility: 'neighborhood',
    visibility_scope: 'neighborhood',
    location_precision: 'neighborhood_only',
    tags: [],
    like_count: 0,
    comment_count: 0,
    share_count: 0,
    save_count: 0,
    is_pinned: false,
    is_edited: false,
    is_archived: false,
    created_at: timestamp,
    updated_at: timestamp,
    userHasLiked: false,
    userHasSaved: false,
    userHasReposted: false,
    home_id: null,
    latitude: null,
    longitude: null,
    effective_latitude: null,
    effective_longitude: null,
    location_name: null,
    distance_meters: null,
    post_as: 'personal',
    audience: 'nearby',
    business_id: null,
    target_place_id: null,
    resolved_at: null,
    archived_at: null,
    archive_reason: null,
    is_story: false,
    story_expires_at: null,
    distribution_targets: ['place'],
    creator: systemAuthor,
    home: null,
    is_seeded: true,
    metadata: {
      source: fact.source,
      cta: fact.cta || null,
      fact_type: fact.type,
    },
  };
}

/**
 * The seeded fact IDs a user dismissed. Empty when the lookup fails, so all facts show.
 */
async function loadDismissedSeededFactIds(userId) {
  try {
    const { data: userData } = await supabaseAdmin
      .from('User')
      .select('dismissed_seeded_facts')
      .eq('id', userId)
      .maybeSingle();
    if (Array.isArray(userData?.dismissed_seeded_facts)) {
      return new Set(userData.dismissed_seeded_facts);
    }
  } catch { /* ignore — show all facts if lookup fails */ }
  return new Set();
}

const DISMISSED_FACTS_CAP = 50;
const notificationService = require('../services/notificationService');
const { runPostCreatedHooks } = require('../services/postCreationHooksService');
const { chosenUsernameOrNull } = require('../utils/personalUsername');
const {
  normalizeFeedPostRow,
  normalizeMediaUrls,
  normalizeAlignedMediaUrls,
  getMuteAndHideFilters,
  applyMuteHideFilters,
  enrichFeedPosts,
  loadReactionSummaries,
  loadSignalSummaries,
  reinventedFor,
  attachIdentityAuthors,
  loadIdentityAuthorRows,
  applyPostLocationPrivacy,
  sortMatchedBusinessesByRating,
  dropUnpublishedMatches,
  applyCursorCondition,
  buildCursorPagination,
  FEED_POST_SELECT,
} = feedService;

// ============ VALIDATION SCHEMAS ============

const POST_TYPES = [
  // Place types
  'ask_local', 'recommendation', 'event', 'lost_found',
  'alert', 'deal', 'local_update', 'neighborhood_win', 'visitor_guide',
  // Non-Place Feed types
  'general', 'personal_update', 'announcement', 'service_offer',
  'resources_howto', 'progress_wins',
];

const FEED_SURFACES = ['place', 'connections', 'personas'];
// Types only Pulse mode creates (contract §2.5); older composers can't.
const PULSE_ONLY_TYPES = ['share', 'offer'];

const PLACE_POST_TYPES = [
  'ask_local', 'recommendation', 'event', 'lost_found',
  'alert', 'deal', 'local_update', 'neighborhood_win', 'visitor_guide',
];

const ALERT_TEMPLATE_KINDS = [
  'road_hazard', 'power_outage', 'weather_damage', 'missing_pet', 'official_notice',
];

const HOME_PLACE_TYPES = [
  'ask_local', 'recommendation', 'event', 'lost_found',
  'alert', 'deal', 'local_update', 'neighborhood_win', 'visitor_guide',
];

const POST_FORMATS = ['standard', 'quick_pulse', 'deep_dive', 'shout_out', 'show_and_tell'];

const LOCATION_PRECISIONS = ['exact_place', 'approx_area', 'neighborhood_only', 'none'];

const VISIBILITY_SCOPES = ['neighborhood', 'city', 'radius', 'global'];

const SAFETY_ALERT_KINDS = [
  'crime_incident', 'public_safety',
  'road_hazard', 'power_outage', 'weather_damage', 'missing_pet', 'official_notice',
  // Frontend-composer kinds (SafetyAlertFields.tsx)
  'theft', 'vandalism', 'suspicious', 'hazard', 'scam', 'other',
];

// Posts from before migration 081 stored these composer kinds under older enum names. They can't
// be created any more; an edit that sends one back compares it with the stored name. ('hazard' and
// 'other' are stored as themselves: 'other' used to become 'public_safety', a notice kind.)
const SAFETY_KIND_TO_DB = {
  theft: 'crime_incident',
  vandalism: 'crime_incident',
  suspicious: 'public_safety',
  scam: 'crime_incident',
};

// `(?<!ok)http`: the Android app's client is OkHttp ("okhttp/4.x"), a person, not a bot.
const BOT_UA_PATTERN = /bot|crawl|spider|slurp|facebookexternal|whatsapp|telegram|preview|fetch|(?<!ok)http|curl|wget|python|java\/|go-http|axios|node-fetch|postman/i;

function toDbSafetyKind(kind) {
  return kind ? (SAFETY_KIND_TO_DB[kind] || kind) : null;
}

// Heads-up kinds anyone may create (docs/product/pulse-build/02-contract.md §1). Official and
// curator accounts may also post the notice kinds, with a link to their source. Crime and
// suspicion kinds can't be created by anyone; old posts of those kinds stay readable.
const RESIDENT_ALERT_KINDS = ['road_hazard', 'power_outage', 'weather_damage', 'missing_pet', 'hazard', 'other'];
const SOURCED_ALERT_KINDS = ['official_notice', 'public_safety', 'crime_incident'];
const SOURCED_ALERT_ACCOUNT_TYPES = ['official', 'curator'];

/** The sentence refusing a Heads-up of this kind from this account, or null when it may post it. */
function alertKindRefusal(kind, accountType, sourceUrl) {
  if (!kind || RESIDENT_ALERT_KINDS.includes(kind)) return null;
  if (!SOURCED_ALERT_ACCOUNT_TYPES.includes(accountType) || !SOURCED_ALERT_KINDS.includes(kind)) {
    return ['official_notice', 'public_safety'].includes(kind)
      ? 'Only official accounts and Pantopus can post this kind of notice. Choose another kind of Heads-up.'
      : "Heads-ups can't be about crime or suspicious people. In an emergency, call 911.";
  }
  return sourceUrl ? null : 'Add a link to the official source for this notice.';
}

const BUSINESS_CANNOT_POST_ERROR = "Businesses can't post to Pulse. Your business page and earlier posts are unchanged.";

// 'pen_name': under the person's made-up name (services/penName). The row is still stored with post_as 'personal'.
const POST_AS_TYPES = ['personal', 'business', 'home', 'persona', 'pen_name'];
const AUDIENCE_TYPES = ['connections', 'followers', 'network', 'nearby', 'saved_place', 'household', 'neighborhood', 'target_area', 'national', 'public'];
const LOCAL_AUDIENCES = ['nearby', 'neighborhood', 'saved_place', 'target_area'];

const { PULSE_TOPICS, PULSE_TOPIC_NAMES, isPulseTopic } = require('../services/pulse/topics');
const pulseLifecycle = require('../services/pulse/lifecycle');
const pulseCompose = require('../services/pulse/compose');
const penName = require('../services/penName');
const postReportService = require('../services/postReportService');
// The created post as its author's Pulse card (contract §2.5 response).
async function pulseCard(postId, userId) {
  return (await require('../services/pulse/conversation').read(postId, userId)).post;
}
// The one read check every path uses (this file keeps calling it canViewPost).
const {
  canReadPost: canViewPost, readablePosts, postScopeAccess, isPubliclyShareable, POST_READ_SELECT, canReadReply, onlyShownReplies,
  audienceCanReadPost,
} = require('../services/pulse/readAccess');
const { scopeAccessForHomes } = require('../services/pulse/readScopes');
const { previewAudience, PREVIEW_VIEWER_ID, namesAsPreviewed } = require('../utils/profilePreview');

const TOPIC_VALUES = PULSE_TOPICS;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SPORTS_SCOPES = ['local', 'regional', 'national', 'youth', 'school', 'rec', 'watch'];
const SPORTS_LEAGUES = ['nba', 'nfl', 'mls', 'nwsl', 'mlb', 'nhl', 'college', 'youth', 'other'];
const DISTRIBUTION_TARGET_VALUES = ['place', 'connections', 'persona_followers', 'public', 'country:US'];
const createPostSchema = Joi.object({
  clientRequestId: Joi.string().uuid().optional(),
  content: Joi.string().min(1).max(5000).required(),
  title: Joi.string().max(255).optional(),
  mediaUrls: Joi.array().items(Joi.string().uri()).max(10).optional(),
  mediaTypes: Joi.array().items(Joi.string().valid('image', 'video', 'live_photo', 'document')).optional(),
  mediaThumbnails: Joi.array().items(Joi.string().uri().allow('', null)).max(10).optional(),
  mediaLiveUrls: Joi.array().items(Joi.string().uri().allow('', null)).max(10).optional(),
  postType: Joi.string().valid(...POST_TYPES, ...PULSE_ONLY_TYPES).default('general'),
  postFormat: Joi.string().valid(...POST_FORMATS).default('standard'),
  // Pulse mode (contract §2.5): a request with readScope. The server decides the rest.
  readScope: Joi.string().valid('public', 'verified_town', 'verified_area').optional(),
  areaId: Joi.string().uuid().optional(),
  claimMode: Joi.string().valid('choose', 'first').optional(),
  expiresAt: Joi.date().iso().optional(),
  visibility: Joi.string().valid('public', 'neighborhood', 'followers', 'private', 'city', 'radius', 'connections').default('neighborhood'),
  visibilityScope: Joi.string().valid(...VISIBILITY_SCOPES).default('neighborhood'),
  locationPrecision: Joi.string().valid(...LOCATION_PRECISIONS).default('approx_area'),
  homeId: Joi.string().uuid().optional(),
  // New: Post As + Audience
  postAs: Joi.string().valid(...POST_AS_TYPES).default('personal'),
  audience: Joi.string().valid(...AUDIENCE_TYPES).optional(),
  identityContextId: Joi.string().uuid().optional(),
  targetPlaceId: Joi.string().uuid().optional(),
  businessId: Joi.string().uuid().optional(),
  isStory: Joi.boolean().default(false),
  // Geo-location fields
  latitude: Joi.number().min(-90).max(90).optional(),
  longitude: Joi.number().min(-180).max(180).optional(),
  locationName: Joi.string().max(255).optional(),
  locationAddress: Joi.string().max(500).optional(),
  // Tags
  tags: Joi.array().items(Joi.string().max(50)).max(3).optional(),
  // Event fields
  eventDate: Joi.date().iso().optional(),
  eventEndDate: Joi.date().iso().optional(),
  eventVenue: Joi.string().max(255).optional(),
  // Safety Alert fields
  safetyAlertKind: Joi.string().valid(...SAFETY_ALERT_KINDS).when('postType', {
    is: 'alert', then: Joi.required(), otherwise: Joi.optional(),
  }),
  safetyHappenedAt: Joi.date().iso().optional(),
  safetyHappenedEnd: Joi.date().iso().optional(),
  safetyBehaviorDescription: Joi.string().max(2000).optional(),
  // Frontend alias for safetyBehaviorDescription
  behaviorDescription: Joi.string().max(2000).optional(),
  // The official source of an Official or curator notice; stored as post_metadata.source_url.
  sourceUrl: Joi.string().uri({ scheme: ['https', 'http'] }).max(2048).optional(),
  // Deal fields
  dealExpiresAt: Joi.date().iso().optional(),
  dealBusinessName: Joi.string().max(255).optional(),
  // Frontend alias for dealBusinessName
  businessName: Joi.string().max(255).optional(),
  // Lost & Found
  lostFoundType: Joi.string().valid('lost', 'found').optional(),
  lostFoundContactPref: Joi.string().valid('dm', 'comment', 'phone').optional(),
  // Frontend alias for lostFoundContactPref
  contactPref: Joi.string().valid('dm', 'comment', 'phone').optional(),
  // Stored as digits; the apps send the number as typed, e.g. "(555) 555-0123".
  contactPhone: Joi.string().replace(/\D/g, '').pattern(/^\d{7,15}$/).optional(),
  // Services & Offers
  serviceCategory: Joi.string().max(100).optional(),
  // Cross-surface references
  refListingId: Joi.string().uuid().optional(),
  refTaskId: Joi.string().uuid().optional(),
  // "Repost with your words": the post this one is about (stored as quoted_post_id).
  quotedPostId: Joi.string().uuid().optional(),
  // Radius for radius-based visibility
  radiusMiles: Joi.number().min(1).max(25000).optional(),
  // v1.1: Distribution targets & cross-post
  distributionTargets: Joi.array().items(Joi.string().valid(...DISTRIBUTION_TARGET_VALUES)).optional(),
  crossPostToConnections: Joi.boolean().default(false),
  // v1.1: GPS timestamp for freshness validation
  gpsTimestamp: Joi.date().iso().optional(),
  gpsLatitude: Joi.number().min(-90).max(90).optional(),
  gpsLongitude: Joi.number().min(-180).max(180).optional(),
  // Where the attachments were taken, read by the app from each one's own metadata (EXIF GPS, a video's location).
  // Like the GPS fix it is evidence for the Place check (trustState.mediaCaptureNear). The list isn't stored: at most
  // one point becomes the post's own pin (a town tag pins where its photo was taken).
  mediaLocations: Joi.array().items(Joi.object({
    latitude: Joi.number().min(-90).max(90).required(),
    longitude: Joi.number().min(-180).max(180).required(),
    capturedAt: Joi.date().iso().allow(null).optional(),
  })).max(10).optional(),
  // v1.2: Social layer fields
  purpose: Joi.string().valid(
    'ask', 'offer', 'heads_up', 'recommend', 'lost_found', 'local_update',
    'neighborhood_win', 'visitor_guide', 'learn', 'showcase', 'story', 'event', 'deal'
  ).optional(),
  profileVisibilityScope: Joi.string().valid(
    'public', 'followers', 'connections', 'local_context', 'hidden'
  ).default('public'),
  showOnProfile: Joi.boolean().default(true),
  // Geocode provenance (optional, threaded from geo.resolve)
  geocodeProvider: Joi.string().max(50).allow('', null).optional(),
  geocodeAccuracy: Joi.string().max(50).allow('', null).optional(),
  geocodePlaceId: Joi.string().max(255).allow('', null).optional(),
  // Canonical venue key (osm:node/123) for public venue tags (Wave B / business graph)
  placeRef: Joi.string().max(80).allow('', null).optional(),
  place_ref: Joi.string().max(80).allow('', null).optional(),
  // Sports topic lane (Phase 1)
  topic: Joi.string().valid(...TOPIC_VALUES).optional(),
  sportsScope: Joi.string().valid(...SPORTS_SCOPES).optional(),
  postMetadata: Joi.object({
    league: Joi.string().valid(...SPORTS_LEAGUES),
    team_tag: Joi.string().max(64),
    event_key: Joi.string().max(64),
    is_game_thread: Joi.boolean(),
    is_watch_prompt: Joi.boolean(),
    fresh_until: Joi.string().isoDate(),
    /** Sports Pulse starter / composer template (matches mobile SPORTS_PULSE_STARTERS keys). */
    starter_key: Joi.string().valid('anyone_watching', 'best_place_watch', 'youth_signups', 'pickup_weekend').optional(),
  }).unknown(true).optional(),
  // Pulse, reinvented (coord CONTRACT 6d): what the Studio adds to a post, only while the author's switch is on (403
  // PULSE_REINVENTED_OFF otherwise). Today's apps never send it. Checked again by services/pulse/postStudio.
  studio: Joi.object({
    stamps: Joi.array().max(20),
    elevation: Joi.object().allow(null),
    explore: Joi.boolean(),
    // A picture from the library: the photo's own time (CONTRACT 6d), checked by postStudio.parse.
    taken_at: Joi.string().max(40).allow(null),
    // The Live mark's checks for weather and sunset (CONTRACT 6d): the app's own camera, now, and the phone's fix.
    taken_here: Joi.boolean(),
    fix: Joi.object().allow(null),
    // Playable items and dots (CONTRACT 7b, 7c), checked by services/pulse/play.
    play: Joi.array().max(4).allow(null),
    dots: Joi.array().max(8).allow(null),
    // Mentions in the caption (CONTRACT 7h), checked by services/pulse/mentions.
    mentions: Joi.array().allow(null),
    // Passing on (CONTRACT 8f): this quote post passes the quoted post on from where its writer is.
    passed_on: Joi.boolean(),
    // Eyes on (CONTRACT 8f): an Ask that people there now answer with a Live photo.
    eyes_on: Joi.boolean(),
  }).optional(),
}).custom((value, helpers) => {
  if (PULSE_ONLY_TYPES.includes(value.postType) && value.readScope === undefined) {
    return helpers.error('any.custom', { message: 'Share and Offer posts are created in Pulse.' });
  }
  if ((value.latitude != null) !== (value.longitude != null)) {
    return helpers.error('any.custom', { message: 'latitude and longitude must both be provided together' });
  }
  // Alert: enforce location precision restrictions
  if (value.postType === 'alert' && value.locationPrecision === 'exact_place') {
    return helpers.error('any.custom', { message: 'Alerts cannot use exact_place precision' });
  }
  return value;
});

// Photos and videos must be files uploaded through the API. An outside link would show its owner
// who viewed the post and when (IP address, browser), and its picture could change after posting.
// Curator (seeded) posts keep their sources' images.
const OUTSIDE_MEDIA_ERROR = 'Attach photos and videos by uploading them.';
function hasOutsideMedia(body, attached = []) {
  const kept = new Set(attached.flat().filter(Boolean));
  return ['mediaUrls', 'mediaThumbnails', 'mediaLiveUrls'].some((field) => (body[field] || [])
    // A public upload: never a file from a private folder of the same storage (a chat's, the assistant's, a card's).
    .some((url) => url && !kept.has(url) && !s3.publicFileKey(url)));
}

const updatePostSchema = Joi.object({
  content: Joi.string().min(1).max(5000),
  title: Joi.string().max(255).allow(null, ''),
  mediaUrls: Joi.array().items(Joi.string().uri()).max(10),
  mediaTypes: Joi.array().items(Joi.string().valid('image', 'video', 'live_photo', 'document')),
  mediaThumbnails: Joi.array().items(Joi.string().uri().allow('', null)).max(10),
  mediaLiveUrls: Joi.array().items(Joi.string().uri().allow('', null)).max(10),
  postType: Joi.string().valid(...POST_TYPES, ...PULSE_ONLY_TYPES),
  postFormat: Joi.string().valid(...POST_FORMATS),
  visibility: Joi.string().valid('public', 'neighborhood', 'followers', 'private', 'city', 'radius'),
  visibilityScope: Joi.string().valid(...VISIBILITY_SCOPES),
  locationPrecision: Joi.string().valid(...LOCATION_PRECISIONS),
  latitude: Joi.number().min(-90).max(90).allow(null).optional(),
  longitude: Joi.number().min(-180).max(180).allow(null).optional(),
  locationName: Joi.string().max(255).allow(null, '').optional(),
  locationAddress: Joi.string().max(500).allow(null, '').optional(),
  tags: Joi.array().items(Joi.string().max(50)).max(3),
  eventDate: Joi.date().iso().allow(null),
  eventEndDate: Joi.date().iso().allow(null),
  eventVenue: Joi.string().max(255).allow(null, ''),
  safetyAlertKind: Joi.string().valid(...SAFETY_ALERT_KINDS).allow(null),
  safetyHappenedAt: Joi.date().iso().allow(null),
  safetyHappenedEnd: Joi.date().iso().allow(null),
  safetyBehaviorDescription: Joi.string().max(2000).allow(null, ''),
  dealExpiresAt: Joi.date().iso().allow(null),
  dealBusinessName: Joi.string().max(255).allow(null, ''),
  lostFoundType: Joi.string().valid('lost', 'found').allow(null),
  lostFoundContactPref: Joi.string().valid('dm', 'comment', 'phone').allow(null),
  serviceCategory: Joi.string().max(100).allow(null, ''),
  radiusMiles: Joi.number().min(1).max(25000).allow(null),
}).min(1);

const createCommentSchema = Joi.object({
  comment: Joi.string().allow('').max(2000).required(),
  parentCommentId: Joi.string().uuid().optional(),
  clientRequestId: Joi.string().uuid().optional(),
  // 'pen_name': under the person's made-up name (services/penName).
  // 'business': verified business reply on eligible Pulse posts (services/businessPulseReplies).
  postAs: Joi.string().valid('personal', 'pen_name', 'business').optional(),
  businessId: Joi.string().uuid().optional(),
  attachment: Joi.object({
    type: Joi.string().valid('business_page', 'catalog_item', 'booking_link', 'plan', 'message_quote').required(),
    id: Joi.string().uuid().optional(),
    plan_id: Joi.string().uuid().optional(),
    event_type_id: Joi.string().uuid().optional(),
  }).allow(null).optional(),
});

const updateCommentSchema = Joi.object({
  comment: Joi.string().min(1).max(2000).required()
});

const reportPostSchema = Joi.object({
  reason: Joi.string().valid('spam', 'harassment', 'inappropriate', 'misinformation', 'safety', 'other').required(),
  details: Joi.string().max(1000).optional()
});

const sharePostSchema = Joi.object({
  shareType: Joi.string().valid('repost', 'external').default('external'),
  checkOnly: Joi.boolean().when('shareType', { is: 'repost', then: Joi.forbidden() }),
  // The repost state the client wants; without it, a repost request toggles (older installs).
  reposted: Joi.boolean().allow(null),
});

// ============ HELPER FUNCTIONS ============

/** Derive a purpose enum from canonical postType */
// The Post id one composer command keeps across retries (POST /api/posts clientRequestId).
function commandPostId(userId, commandId) {
  return commandId ? createHash('sha256')
    .update(`pantopus:post-create:v1:${userId.toLowerCase()}:${commandId.toLowerCase()}`)
    .digest('hex').slice(0, 32) : null;
}

function derivePurposeFromPostType(postType) {
  const map = {
    ask_local: 'ask', lost_found: 'ask',
    service_offer: 'offer',
    alert: 'heads_up', local_update: 'heads_up', announcement: 'heads_up',
    recommendation: 'recommend',
    resources_howto: 'learn', visitor_guide: 'learn',
    progress_wins: 'showcase', neighborhood_win: 'showcase',
    general: 'story', personal_update: 'story',
    event: 'event',
    deal: 'deal',
  };
  return map[postType] || null;
}

/** Map surface tab names to DB-valid surface enum values */
function normalizeSurface(surface) {
  const map = { place: 'nearby', nearby: 'nearby', connections: 'connections' };
  return map[surface] || 'nearby';
}

function isUniqueConstraintError(error) {
  if (!error) return false;
  if (String(error.code) === '23505') return true;
  const message = String(error.message || '').toLowerCase();
  const details = String(error.details || '').toLowerCase();
  return message.includes('duplicate key') || message.includes('unique constraint') || details.includes('duplicate key');
}

// `areaId` applies to Pulse topic mutes only (null: everywhere); other mutes never read the column.
async function findExistingMute({ userId, entityType, entityId, surface = null, areaId }) {
  let query = supabaseAdmin
    .from('PostMute')
    .select('id')
    .eq('user_id', userId)
    .eq('muted_entity_type', entityType)
    .eq('muted_entity_id', entityId);

  query = surface == null ? query.is('surface', null) : query.eq('surface', surface);
  if (areaId !== undefined) query = areaId == null ? query.is('area_id', null) : query.eq('area_id', areaId);

  const { data, error } = await query.maybeSingle();
  if (error) throw error;
  return data;
}

async function ensurePostMute({ userId, entityType, entityId, surface = null, areaId }) {
  const existing = await findExistingMute({ userId, entityType, entityId, surface, areaId });
  if (existing) return existing;

  const muteRow = {
    user_id: userId,
    muted_entity_type: entityType,
    muted_entity_id: entityId,
    surface,
    ...(areaId !== undefined ? { area_id: areaId } : {}),
  };

  const { data, error } = await supabaseAdmin
    .from('PostMute')
    .insert(muteRow);

  if (error && !isUniqueConstraintError(error)) {
    throw error;
  }

  if (error) {
    return findExistingMute({ userId, entityType, entityId, surface, areaId });
  }

  return Array.isArray(data) ? data[0] : data;
}

// Old clients omit deleted rows and render a tree from parent_comment_id. Keep
// their surviving replies reachable without changing the stored Pulse topology.
// Read ancestry and visibility state, never return the hidden parent's identity or text.
async function legacyReplyParents(comments, postId, userId, blocked = new Set()) {
  const hidden = row => !row || row.is_deleted || blocked.has(row.user_id) || !canReadReply(row, userId);
  const known = new Map(comments.map(row => [row.id, row]));
  let missing = [...new Set(comments.map(row => row.parent_comment_id).filter(id => id && !known.has(id)))];
  while (missing.length) {
    const next = new Set();
    for (let start = 0; start < missing.length; start += 100) {
      const ids = missing.slice(start, start + 100);
      const { data, error } = await supabaseAdmin.from('PostComment')
        .select('id, parent_comment_id, is_deleted, user_id, moderation_state').eq('post_id', postId).in('id', ids);
      if (error) throw error;
      for (const id of ids) known.set(id, null);
      for (const row of data || []) known.set(row.id, row);
      for (const row of data || []) {
        if (hidden(row) && row.parent_comment_id && !known.has(row.parent_comment_id)) next.add(row.parent_comment_id);
      }
    }
    missing = [...next].filter(id => !known.has(id));
  }
  return comments.map(row => {
    let parent = row.parent_comment_id;
    const visited = new Set([row.id]);
    while (parent && hidden(known.get(parent))) {
      if (visited.has(parent)) { parent = null; break; }
      visited.add(parent);
      parent = known.get(parent)?.parent_comment_id || null;
    }
    return parent === row.parent_comment_id ? row : { ...row, parent_comment_id: parent };
  });
}

// Filter before paging: a page full of blocked authors must not hide later
// replies. Both detail clients and the paged web reader get the same like state.
async function readCommentPage(post, userId, blocked, limit, offset) {
  let query = onlyShownReplies(supabaseAdmin.from('PostComment')
    .select('*, author:user_id (id, username, name, first_name, last_name, profile_picture_url)')
    .eq('post_id', post.id).eq('is_deleted', false), userId);
  if (blocked.size) query = query.not('user_id', 'in', `(${[...blocked].join(',')})`);
  const { data: comments, error } = await query
    .order('created_at', { ascending: true }).order('id', { ascending: true })
    .range(offset, offset + limit - 1);
  if (error) throw error;

  // The viewer's likes, the attachments and the writers' names each need only the page, so they're read together.
  const rows = comments || [];
  const [liked, withFiles, names] = await Promise.all([
    likedCommentIds(rows.map(comment => comment.id), userId),
    attachFilesToComments(rows),
    loadCommentNames(rows, post),
  ]);
  const projected = await legacyReplyParents(
    await serializeCommentsForViewer(withFiles, post, userId, undefined, { blocked, names }),
    post.id, userId, blocked);
  return {
    comments: projected.map(comment => ({ ...comment, userHasLiked: liked.has(comment.id) })),
    readCount: rows.length,
  };
}

// Native detail screens consume the whole thread. Read bounded pages so
// PostgREST's row cap cannot silently cut off a busy conversation.
async function readWholeThread(post, userId, blocked) {
  const rows = [];
  for (let offset = 0; ; offset += 100) {
    const page = await readCommentPage(post, userId, blocked, 100, offset);
    rows.push(...page.comments);
    if (page.readCount < 100) return rows;
  }
}

async function likedCommentIds(commentIds, userId) {
  if (!commentIds.length) return new Set();
  const { data, error } = await supabaseAdmin.from('CommentLike')
    .select('comment_id').eq('user_id', userId).in('comment_id', commentIds);
  if (error) throw error;
  return new Set((data || []).map(like => like.comment_id));
}

async function attachFilesToComments(comments) {
  if (!Array.isArray(comments) || comments.length === 0) return [];

  const commentIds = comments.map((comment) => comment.id).filter(Boolean);
  if (commentIds.length === 0) return comments;

  const { data: files, error } = await supabaseAdmin
    .from('File')
    .select('id, comment_id, file_url, original_filename, mime_type, file_size, file_type, created_at')
    .in('comment_id', commentIds)
    .eq('is_deleted', false);

  if (error) {
    logger.warn('Comment attachment fetch error', { error: error.message, commentIds });
    throw error;
  }

  const attachmentsByCommentId = new Map();
  for (const file of files || []) {
    const key = file.comment_id;
    if (!key) continue;
    if (!attachmentsByCommentId.has(key)) attachmentsByCommentId.set(key, []);
    attachmentsByCommentId.get(key).push({
      id: file.id,
      comment_id: file.comment_id,
      file_url: file.file_url,
      original_filename: file.original_filename,
      mime_type: file.mime_type,
      file_size: file.file_size,
      file_type: file.file_type,
      created_at: file.created_at,
    });
  }

  return comments.map((comment) => ({
    ...comment,
    attachments: attachmentsByCommentId.get(comment.id) || [],
  }));
}

// Whether this person wrote the row. A post or reply under a made-up name is stored under the system account, and
// only its own writer's request reads it as theirs (services/penName); `id` is the row's id when the row was read
// without it.
async function isWriter(row, userId, kind, id) {
  if (!row || !userId) return false;
  if (row.user_id === userId) return true;
  if (row.user_id !== penName.SYSTEM_ACCOUNT_ID) return false;
  return (await penName.owner.mine(userId, kind, [row.id || id])).size > 0;
}

async function loadPersonaCommentAuthors(post, userIds) {
  if (post?.identity_context_type !== 'persona') return null;
  const authors = new Map();
  const ids = [...new Set(userIds.filter(Boolean))];
  const fanIds = ids.filter((id) => id !== post.user_id);
  if (fanIds.length) {
    const { data: identities, error } = await supabaseAdmin.from('AudienceIdentity')
      .select('user_id, handle, display_name, avatar_url')
      .in('user_id', fanIds).eq('status', 'active');
    if (error) throw error;
    const byUser = new Map((identities || []).map((identity) => [identity.user_id, identity]));
    for (const userId of fanIds) {
      const identity = byUser.get(userId);
      const fan = serializeFanForCreator({
        fan_handle: identity?.handle,
        fan_display_name: identity?.display_name,
        fan_avatar_url: identity?.avatar_url,
      });
      // Existing native DTOs require string IDs. An empty identity is deliberately
      // non-navigable; it must never identify the private account behind a fan.
      authors.set(userId, { id: '', handle: fan.fanHandle || null,
        displayName: fan.fanDisplayName || 'Fan', avatarUrl: fan.fanAvatarUrl || null, href: null });
    }
  }
  if (ids.includes(post.user_id)) {
    const { data: persona, error } = await supabaseAdmin.from('PublicPersona')
      .select('id, handle, display_name, avatar_url').eq('id', post.identity_context_id).maybeSingle();
    if (error) throw error;
    const identity = serializeAudienceProfileForViewer(persona);
    authors.set(post.user_id, { id: '', type: 'persona', handle: identity?.handle || null,
      displayName: identity?.displayName || 'Beacon', avatarUrl: identity?.avatarUrl || null,
      href: identity?.href || null });
  }
  return authors;
}

function serializeCommentForViewer(comment, audienceAuthor, viewerUserId, person) {
  if (!comment) return null;
  const { author: rawAuthor, user_id: actorUserId, actor_user_id: _staffActorId, ...safe } = comment;
  return {
    ...safe,
    user_id: audienceAuthor ? (actorUserId === viewerUserId ? actorUserId : '') : actorUserId,
    author: audienceAuthor || person || serializeUserAsLocalIdentity(rawAuthor),
  };
}

// The names these comments' writers go by: on a persona post the fans' and the persona's identities. Off a persona post,
// commenters go by the name the post's author does: a person by their Local Profile's name, handle and photo, a
// business (or anyone without a Local Profile) by the account. A chat names people that way, so its lookup is reused;
// `id` stays the account id the web's hover card follows and connects by.
async function loadCommentNames(comments, post, preparedAuthors) {
  // Made-up-name and business replies carry their own serializers.
  const userIds = comments
    .filter((comment) => !penName.isPenNameRow(comment) && !businessPulseReplies.isBusinessCommentRow(comment))
    .map((comment) => comment.user_id);
  const authors = preparedAuthors ?? await loadPersonaCommentAuthors(post, userIds);
  return { authors, people: authors ? null : await loadChatPeople(userIds) };
}

// `prepared` is what the caller has already read: the viewer's block list (`blocked`) and loadCommentNames' result
// for these comments (`names`).
async function serializeCommentsForViewer(comments, post, viewerUserId, preparedAuthors, prepared = {}) {
  // Comments from users blocked by / blocking the viewer are never shown to them.
  const blocked = prepared.blocked || (viewerUserId ? await blockService.blockedUserIds(viewerUserId) : new Set());
  const unblocked = blocked.size ? comments.filter((comment) => !blocked.has(comment.user_id)) : comments;
  // Replies under a made-up name: hidden by the made-up names this person muted or blocked (or by the brake), named
  // by the made-up name, and the viewer's own marked as theirs. Read only when the list holds one.
  const hasPenNames = unblocked.some(penName.isPenNameRow);
  const hasBusinessReplies = unblocked.some(businessPulseReplies.isBusinessCommentRow);
  const [hiddenPenNames, allPenNamesHidden] = hasPenNames
    ? await Promise.all([penName.present.hiddenIds(viewerUserId), penName.gate.isHidden()]) : [new Set(), false];
  const visible = hasPenNames ? unblocked.filter((comment) => !penName.isPenNameRow(comment)
    || (!allPenNamesHidden && !hiddenPenNames.has(String(comment.identity_context_id)))) : unblocked;
  const [{ authors, people }, penNames, bizHydration] = await Promise.all([
    prepared.names || loadCommentNames(visible, post, preparedAuthors),
    hasPenNames ? penName.present.read('comment', visible, viewerUserId) : null,
    hasBusinessReplies ? businessPulseReplies.prepareBusinessCommentHydration(visible, { postId: post?.id, viewerUserId }) : null,
  ]);
  return visible.map((comment) => {
    if (penName.isPenNameRow(comment)) {
      const { author: _storedUnder, actor_user_id: _staffActorId, ...row } = comment;
      return penName.present.presentComment(row, viewerUserId, penNames);
    }
    if (businessPulseReplies.isBusinessCommentRow(comment)) {
      return businessPulseReplies.presentBusinessComment(comment, bizHydration);
    }
    return serializeCommentForViewer(comment,
      authors ? authors.get(comment.user_id) || { id: '', displayName: 'Fan', href: null } : null,
      viewerUserId, people?.get(String(comment.user_id)));
  // Who marked a reply helpful and what a moderator noted are not for its readers.
  }).map(({ helpful_by: _by, moderation_rule: _rule, moderation_note: _note, ...shown }) => shown);
}

function serializeLikeForViewer(like) {
  if (!like) return null;
  const { user: rawUser, ...safe } = like;
  // Named by the route, for this reader.
  const identity = serializeUserIdentityForViewer(rawUser, { asGiven: true });
  return {
    ...safe,
    user: identity,
    identity,
  };
}

// `authorRows` is loadIdentityAuthorRows([post])' result when the caller has already read it.
async function serializePostForViewer(post, viewerUserId, authorRows = null) {
  if (!post) return null;
  const [serialized] = await attachIdentityAuthors([post], viewerUserId, authorRows);
  const shown = serialized || post;
  // The Sky: a floating post's disc (its point is the area's).
  if (shown.post_metadata?.area && shown.area === undefined) shown.area = feedService.areaOf(shown);
  return shown;
}

// A reader who isn't signed in (the web's public post page and its link preview,
// frontend/apps/web/src/app/posts/[id]/page.tsx) gets what that page shows and nothing else.
const SIGNED_OUT_POST_FIELDS = ['id', 'title', 'content', 'post_type', 'state', 'media_urls', 'media_live_urls',
  'ref_task_id', 'ref_listing_id', 'location_name', 'created_at', 'post_metadata'];

// A signed-in reader who isn't the author gets what the web, iOS and Android post pages read: the post, its
// approximate place, the Lost & Found contact (phone|<digits> when the poster asked for calls), what decides whether
// it can be shared, its counts (each reaction emoji's too) and the viewer's own reaction, save and repost, and the
// replies. Only the author, whose edit form reads it, gets the rest of the row: moderation notes, geocoding, the GPS
// fix time, account, home and place ids, audience and profile settings, and the view and delivery counts.
const READER_POST_FIELDS = [
  'id', 'user_id', 'author_user_id', 'author', 'creator', 'home', 'created_at', 'is_edited',
  'title', 'content', 'post_type', 'purpose', 'tags', 'media_urls', 'media_types', 'media_thumbnails', 'media_live_urls',
  'location_name', 'latitude', 'longitude', 'locationUnlocked', 'location_basis', 'photo_taken_at',
  'state', 'resolution', 'expires_at', 'archived_at', 'archive_reason',
  'read_scope', 'visibility', 'audience', 'allow_external_share', 'moderation_state',
  'event_date', 'event_end_date', 'event_venue', 'safety_alert_kind', 'deal_business_name', 'deal_expires_at',
  'lost_found_type', 'lost_found_contact_pref', 'service_category', 'ref_task_id', 'ref_listing_id',
  'like_count', 'comment_count', 'share_count', 'userHasLiked', 'userHasSaved', 'userHasReposted', 'comments',
  'reactions', 'userReaction', 'quoted_post', 'post_metadata', 'area',
  // Written under a made-up name (services/penName), and whether this reader is the one who wrote it.
  'made_up_name', 'viewer_is_author',
  // Whether a first reply on it may be written under a made-up name (feedService.attachIdentityAuthors).
  'takes_made_up_name_reply',
];

// The part of post_metadata every reader gets: where the post's story was published (an Around you headline's outlet
// and its name, an Official or curator notice's source), and for a post Around you made, that it is one and its
// topics, so its page draws it as its card does (the outlet named, the headline apart from the summary). Only the
// server sets those keys (POST /api/posts, services/aroundYouService.js); the rest of the metadata stays with the
// author.
function sourceMetadata(post) {
  const { source_url: url, source_name: name, around_you: around } = post?.post_metadata || {};
  const story = around && typeof around === 'object'
    ? { around_you: { section: around.section || null, topics: Array.isArray(around.topics) ? around.topics : [] } }
    : null;
  if (!url && !story) return null;
  return { ...(url ? { source_url: url, ...(name ? { source_name: name } : {}) } : {}), ...(story || {}) };
}

// "Photo taken here": the author's own photo or video placed the post (set at posting, in post_metadata).
function photoBasisFields(post) {
  // Hidden by the privacy read (feedService.applyPostLocationPrivacy) for a post that doesn't show its exact spot.
  const photo = post?.post_metadata?.location_basis === 'photo' && post.location_basis !== null;
  return { location_basis: photo ? 'photo' : null, photo_taken_at: photo ? (post.post_metadata.photo_taken_at || null) : null };
}

function signedOutPostView(post) {
  const view = Object.fromEntries(SIGNED_OUT_POST_FIELDS.map((field) => [field, post[field] ?? null]));
  view.post_metadata = sourceMetadata(post);
  // An Around you story's public page says how many replies it has (a number only; who and what stay in the app).
  if (view.post_metadata?.around_you) view.comment_count = Number(post.comment_count) || 0;
  // The author as the post shows them, without the profile or home id behind it.
  const { id: _creatorId, ...creator } = post.creator || {};
  view.creator = post.creator ? creator : null;
  return view;
}

// A Moment as the public post page reads a post (SIGNED_OUT_POST_FIELDS): its words, its picture (a video's poster),
// the place it shows, its author's name and when it was posted. `post_metadata.moment` tells the page it is a Moment.
function signedOutMomentView(moment) {
  const picture = moment.kind === 'video' ? moment.poster_url : moment.media_url || moment.poster_url;
  const author = moment.author || null;
  return {
    id: moment.id,
    title: null,
    content: moment.text || moment.caption || '',
    post_type: 'moment',
    state: null,
    media_urls: picture ? [picture] : [],
    media_live_urls: [],
    ref_task_id: null,
    ref_listing_id: null,
    location_name: moment.place_label || null,
    created_at: moment.created_at,
    post_metadata: { moment: { kind: moment.kind, expires_at: moment.expires_at || null } },
    creator: author ? { name: author.name || null, avatar_url: author.avatar_url || null } : null,
  };
}

function readerPostView(post) {
  return {
    ...Object.fromEntries(READER_POST_FIELDS.map((field) => [field, post[field] ?? null])), post_metadata: sourceMetadata(post),
    // Pulse, reinvented: the five signals, on the post only for a reader with the switch on.
    ...(post.signals !== undefined ? { userSignal: post.userSignal ?? null, signals: post.signals } : {}),
  };
}



const POST_VISIBILITY_SELECT = POST_READ_SELECT;
const POST_REFS_SELECT = `${POST_VISIBILITY_SELECT},ref_task_id,ref_listing_id`;
const POST_BUSINESS_REPLY_SELECT = `${POST_REFS_SELECT},matched_business_ids,service_category,latitude,longitude,state,created_at,content,title,place_ref,post_metadata`;

/** Web notification `link` + metadata extras for gig/listing-backed posts (canonical public URLs). */
function postEngagementNotificationLink(post, postId) {
  if (post?.ref_task_id) {
    return {
      link: `/gigs/${post.ref_task_id}`,
      extraMeta: { ref_task_id: post.ref_task_id, gig_id: post.ref_task_id },
    };
  }
  if (post?.ref_listing_id) {
    return {
      link: `/listing/${post.ref_listing_id}`,
      extraMeta: { ref_listing_id: post.ref_listing_id, listing_id: post.ref_listing_id },
    };
  }
  return { link: `/posts/${postId}`, extraMeta: {} };
}

// `blocked`: the reader's block list in flight, for canViewPost (see GET /:id).
async function requireVisiblePost({ postId, userId, res, select = POST_VISIBILITY_SELECT, blocked }) {
  const { data: post, error } = await supabaseAdmin
    .from('Post')
    .select(select)
    .eq('id', postId)
    .single();

  // No row, or an id that isn't a UUID, is "not found"; a failed read is not.
  if (error && !['PGRST116', '22P02'].includes(error.code)) {
    logger.warn('Post read failed', { postId, errorCode: error.code });
    res.status(503).json({ error: 'This post could not be loaded. Please try again.' });
    return null;
  }
  if (!post) {
    res.status(404).json({ error: 'Post not found' });
    return null;
  }

  const hasAccess = await canViewPost(post, userId, undefined, blocked);
  if (!hasAccess) {
    res.status(403).json({ error: 'You do not have access to this post' });
    return null;
  }

  return post;
}

// A like, comment, reply or repost notice names the person who acted as their comments do: a person by their Local
// Profile's name, a business (or anyone without a Local Profile) by the account. The metadata keeps the account id.
// `reader`: the one the notice goes to, by whom the name is whole or "Lena H." (utils/shownNames.js).
function getUserDisplayName(userId, reader) {
  return nameFor(reader, userId);
}

// ============ POST ROUTES ============

/**
 * POST /api/posts/precheck
 * Soft AI pre-check before submitting a post.
 * Returns suggestions — never blocks the post outright.
 *
 * The composers call it again with `stage: "post"` when the person taps Post. That adds
 * `findings`, the kindness and safety check (AI assistant phase 2 contract §6.6,
 * services/ai/postCheck.js): a heated tone, a phone number or street address in the words, a
 * Heads-up kind this route's create would refuse. The apps show them with "Edit" and "Post anyway".
 */
router.post('/precheck', verifyToken, async (req, res) => {
  try {
    const { content, postType, purpose, surface, latitude, longitude } = req.body;
    const userId = req.user.id;
    const { stage, title, safetyAlertKind, sourceUrl } = req.body;
    // Runs alongside the reads below; it never throws.
    const findingsRead = stage === 'post'
      ? require('../services/ai/postCheck').checkPost({
        userId,
        title: typeof title === 'string' ? title : null,
        content: typeof content === 'string' ? content : '',
        postType,
        kindRefusal: postType === 'alert' && typeof safetyAlertKind === 'string'
          ? alertKindRefusal(safetyAlertKind, req.user.accountType, sourceUrl) : null,
      }).catch((err) => {
        logger.warn('Post check failed', { userId, error: err.message });
        return [];
      })
      : null;

    const suggestions = [];
    const flags = [];

    // 1. Check if user has an active cooldown on this surface
    const { data: cooldown } = await supabaseAdmin
      .from('UserPostingCooldown')
      .select('restriction_level, expires_at, reason')
      .eq('user_id', userId)
      .eq('surface', normalizeSurface(surface))
      .gt('expires_at', new Date().toISOString())
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (cooldown) {
      flags.push({
        type: 'cooldown',
        level: cooldown.restriction_level,
        message: `You have a posting restriction: ${cooldown.reason || 'please keep posts helpful'}`,
        expiresAt: cooldown.expires_at,
      });
    }

    // 2. Content pattern heuristics (no external AI needed for MVP)
    const lowerContent = (content || '').toLowerCase();

    // Rant/complaint detection
    const rantWords = ['ridiculous', 'unacceptable', 'terrible', 'furious', 'disgusting',
      'sick of', 'tired of', 'always do this', 'worst neighbor', 'called the cops'];
    const rantMatches = rantWords.filter(w => lowerContent.includes(w));
    if (rantMatches.length >= 2 && surface === 'place') {
      suggestions.push({
        type: 'tone_check',
        message: 'This reads a bit heated. Nearby posts work best when they\'re helpful or constructive. Consider rephrasing or sharing to Connections instead.',
        suggestedAction: 'rephrase_or_move_surface',
      });
    }

    // Callout/name-shame detection
    const calloutPatterns = [/my neighbor at \d+/i, /the person at/i, /[A-Z][a-z]+ on [A-Z][a-z]+ St/];
    if (calloutPatterns.some(p => p.test(content || '')) && surface === 'place') {
      flags.push({
        type: 'callout_risk',
        message: 'Avoid naming or identifying specific people. Pantopus is not a call-out platform.',
        suggestedAction: 'remove_names',
      });
    }

    // Politics detection in Nearby
    const politicsWords = ['democrat', 'republican', 'biden', 'trump', 'maga', 'liberal', 'conservative',
      'vote for', 'political party'];
    if (surface === 'place' && politicsWords.some(w => lowerContent.includes(w))) {
      suggestions.push({
        type: 'politics_in_nearby',
        message: 'Political content in the Nearby feed is shown only to people who opt in. Consider posting to Connections/Following instead for broader reach.',
        suggestedAction: 'move_to_connections',
      });
    }

    // Purpose/intent mismatch suggestions
    if (postType === 'ask_local' && !content?.includes('?') && (content || '').length > 200) {
      suggestions.push({
        type: 'intent_mismatch',
        message: 'This is tagged as a question but reads like a statement. Try ending with a question or change the intent to "Story" or "Heads-up".',
      });
    }

    // 3. Visitor post awareness
    const isVisitor = latitude && longitude ? await isVisitorAt(userId, latitude, longitude) : false;

    if (isVisitor && surface === 'place') {
      suggestions.push({
        type: 'visitor_context',
        message: 'You\'re posting to a place you\'re visiting. Your post will show a visitor badge. Ask and Recommend intents work best for visitors.',
        suggestedIntents: ['ask', 'recommend'],
      });
    }

    return res.json({
      ok: true,
      canPost: !cooldown || !['cooldown_1h', 'cooldown_24h'].includes(cooldown.restriction_level),
      cooldown: cooldown || null,
      flags,
      suggestions,
      isVisitor,
      ...(findingsRead ? { findings: await findingsRead } : {}),
    });
  } catch (err) {
    logger.error('Post precheck error', { error: err.message });
    // Always fail open — never block posting due to precheck errors
    res.json({
      ok: true, canPost: true, flags: [], suggestions: [], isVisitor: false, ...(req.body?.stage === 'post' ? { findings: [] } : {}),
    });
  }
});

function parsePostGISPoint(point) {
  if (!point) return null;
  if (typeof point === 'object' && point.latitude != null && point.longitude != null) {
    return { latitude: Number(point.latitude), longitude: Number(point.longitude) };
  }
  if (typeof point === 'object' && point.type === 'Point' && Array.isArray(point.coordinates)) {
    return { longitude: point.coordinates[0], latitude: point.coordinates[1] };
  }
  if (typeof point === 'string') {
    const wktMatch = point.match(/POINT\(([-\d.]+)\s+([-\d.]+)\)/i);
    if (wktMatch) return { longitude: parseFloat(wktMatch[1]), latitude: parseFloat(wktMatch[2]) };
  }
  // WKB hex (Supabase returns geography columns in this format)
  const str = String(point);
  if (/^[0-9a-fA-F]+$/.test(str) && (str.length === 42 || str.length === 50)) {
    try {
      const buf = Buffer.from(str, 'hex');
      const le = buf[0] === 1;
      const wkbType = le ? buf.readUInt32LE(1) : buf.readUInt32BE(1);
      const hasSRID = (wkbType & 0x20000000) !== 0;
      const geomType = wkbType & 0xFF;
      if (geomType !== 1) return null;
      const coordOffset = hasSRID ? 9 : 5;
      const lng = le ? buf.readDoubleLE(coordOffset) : buf.readDoubleBE(coordOffset);
      const lat = le ? buf.readDoubleLE(coordOffset + 8) : buf.readDoubleBE(coordOffset + 8);
      if (Number.isFinite(lng) && Number.isFinite(lat)) return { longitude: lng, latitude: lat };
    } catch (_) { return null; }
  }
  return null;
}

function resolveHomeCoordinates(home) {
  if (!home) return { latitude: null, longitude: null };
  const parsed = parsePostGISPoint(home.location);
  if (parsed) return { latitude: parsed.latitude, longitude: parsed.longitude };
  return { latitude: null, longitude: null };
}

// The Place check for a Home post by the Home's id (creating a post already has the Home's row).
async function homePlaceCheck(homeId, latitude, longitude) {
  const { data: home, error } = await supabaseAdmin.from('Home').select('location').eq('id', homeId).maybeSingle();
  if (error) throw error;
  return canHomePostToPlace({ home: resolveHomeCoordinates(home), targetLatitude: latitude, targetLongitude: longitude });
}

// A poster is a visitor when every Home of their household is more than ~35 miles
// (0.5° of latitude or longitude) from where they post; with no such Home they aren't one.
// The household is the one shared rule (householdHomeIds: trusted, unexpired occupancies,
// never a pending claim that anyone can file on any Home; fails closed).
// Home.location arrives as WKB hex, so it goes through parsePostGISPoint.
async function isVisitorAt(userId, latitude, longitude) {
  const lat = parseFloat(latitude);
  const lng = parseFloat(longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return false;
  const { householdHomeIds } = require('../utils/homeMailAccess');
  const homeIds = await householdHomeIds(userId);
  if (homeIds.length === 0) return false;
  const { data, error } = await supabaseAdmin
    .from('Home')
    .select('id, location')
    .in('id', homeIds);
  if (error) {
    logger.warn('Visitor detection failed', { error: error.message, userId });
    return false;
  }
  const homes = (data || []).map((home) => parsePostGISPoint(home.location)).filter(Boolean);
  return homes.length > 0
    && homes.every((home) => Math.abs(lat - home.latitude) > 0.5 || Math.abs(lng - home.longitude) > 0.5);
}

// An event may omit its times, but an end requires a strictly earlier start.
// Edits call this with the resulting pair, not just the fields in the request.
function eventRangeError(start, end) {
  if (end == null) return null;
  if (start == null) return 'Choose an event start time before setting its end time.';
  if (new Date(end).getTime() <= new Date(start).getTime()) {
    return 'The event end time must be after its start time.';
  }
  return null;
}

/**
 * Passing on a Heads-up (CONTRACT 8f): the pass is the passer's own words over the original, which stays the Heads-up.
 * The apps send the original's kind with the pass, and a Heads-up needs its own alert type, so every pass of one was
 * refused before it was looked at. The pass is posted as a local update; the quoted Heads-up carries the alert.
 */
function passOfHeadsUp(req, _res, next) {
  if (req.body && req.body.studio?.passed_on === true && req.body.postType === 'alert') {
    req.body.postType = 'local_update';
    for (const key of ['safetyAlertKind', 'safetyHappenedAt', 'safetyHappenedEnd', 'safetyBehaviorDescription', 'behaviorDescription']) {
      delete req.body[key];
    }
  }
  next();
}

router.post('/', verifyToken, passOfHeadsUp, validate(createPostSchema), async (req, res) => {
  try {
    const dateError = eventRangeError(req.body.eventDate, req.body.eventEndDate);
    if (dateError) return res.status(400).json({ error: dateError, code: 'INVALID_EVENT_DATES' });
    const {
      content, title, mediaUrls, mediaTypes, mediaThumbnails, mediaLiveUrls, postType, postFormat,
      visibility, visibilityScope, locationPrecision,
      homeId, latitude, longitude, locationName, locationAddress,
      tags, eventDate, eventEndDate, eventVenue,
      safetyAlertKind, safetyHappenedEnd,
      // Accept both canonical and frontend-alias field names
      safetyBehaviorDescription: _safetyBehaviorDesc, behaviorDescription: _behaviorDesc,
      dealBusinessName: _dealBusinessName, businessName: _businessName,
      lostFoundContactPref: _lostFoundContactPref, contactPref: _contactPref, contactPhone,
      dealExpiresAt,
      lostFoundType,
      serviceCategory, refListingId, refTaskId, radiusMiles,
      postAs: bodyPostAs, audience, identityContextId, targetPlaceId, businessId,
      distributionTargets, crossPostToConnections, gpsTimestamp, gpsLatitude, gpsLongitude, mediaLocations,
      purpose, profileVisibilityScope, showOnProfile,
      geocodeProvider, geocodeAccuracy, geocodePlaceId,
      topic, sportsScope, postMetadata, sourceUrl, quotedPostId,
    } = req.body;
    // Under a made-up name (services/penName): everything below treats the post as the person's own, so every check
    // of who may post where runs on the real account. Only at the end is the row saved under the system account.
    const underPenName = bodyPostAs === 'pen_name';
    const rawPostAs = underPenName ? 'personal' : bodyPostAs;
    // Pulse, reinvented (coord CONTRACT 6d): the Studio's stamps and Explore, read only while the author's switch is on.
    // Sent while it is off: 403 PULSE_REINVENTED_OFF and nothing is posted, so the app goes back to today's screens.
    let studioParsed = null;
    if (req.body.studio !== undefined) {
      if (!(await reinventedFor(req.user.id))) {
        const { REINVENTED_OFF } = require('../services/moments/momentStore');
        return res.status(REINVENTED_OFF.status).json({ error: REINVENTED_OFF.message, code: REINVENTED_OFF.code });
      }
      try {
        const things = Array.isArray(req.body.studio?.dots) && req.body.studio.dots.some((dot) => dot?.kind === 'thing')
          ? await require('../services/pulse/aiSetting').aiOn(req.user.id) : true;
        studioParsed = require('../services/pulse/postStudio').parse(req.body.studio, { penName: underPenName, things });
      } catch (studioError) {
        return res.status(400).json({ error: studioError.message, code: 'POST_INVALID' });
      }
      // Eyes on (CONTRACT 8f): an Ask of a picked public place (a venue), or it isn't one (LEAD-3 07:03).
      if (studioParsed.eyesOn) {
        try {
          require('../services/pulse/eyesOn').checkAsk({
            postType: req.body.postType, placeId: req.body.geocodePlaceId, accuracy: req.body.geocodeAccuracy,
            latitude: req.body.latitude, longitude: req.body.longitude,
          });
        } catch (eyesError) {
          return res.status(eyesError.status).json({ error: eyesError.message, code: eyesError.code });
        }
      }
      // Passing on (CONTRACT 8f): the quoted post must be one that may travel, passed once per person.
      if (studioParsed.passedOn) {
        try {
          studioParsed.passedFrom = await require('../services/pulse/passOn').check(req.user.id, req.body.quotedPostId);
        } catch (passError) {
          if (!passError.status) throw passError;
          return res.status(passError.status).json({ error: passError.message, code: passError.code });
        }
      }
    }
    // P2.4 / unified-IA §4.1 — defense-in-depth. Persona-context posts
    // must go through the audience-zone composer (P2.5) and the
    // /api/personas/:id/posts (or broadcast) routes, not /api/posts.
    // Even if a malicious or stale client sends postAs='persona' here,
    // refuse with a clear error so the route can never accidentally
    // create cross-zone Post rows. UI enforcement lives in PostComposer.tsx.
    //
    // Beacon/broadcast publishing now has its own route that writes
    // persona-context Post rows with the proper distribution and tier fields.
    if (rawPostAs === 'persona') {
      return res.status(400).json({
        error: 'Persona-context posts must use /api/personas/:id/posts',
        code: 'wrong_post_route',
      });
    }
    // Pulse mode (contract §2.5): the server decides where the post is and who may start it.
    const pulseMode = req.body.readScope !== undefined;
    // Pulse mode is the redesign's composer (launch cut 11); the October 13 composer never sends readScope.
    if (pulseMode && !isLaunchFeatureEnabled('pulse_redesign')) {
      return res.status(403).json({ error: "This isn't available yet.", code: 'PULSE_REDESIGN_UNAVAILABLE' });
    }
    // Infer postAs from homeId/businessId when client sends 'personal' (backwards compat)
    const postAs = pulseMode ? (rawPostAs || 'personal')
      : (rawPostAs === 'personal' && homeId) ? 'home'
      : (rawPostAs === 'personal' && businessId) ? 'business'
      : rawPostAs;
    // Normalize aliased fields: canonical name takes precedence
    const safetyBehaviorDescription = _safetyBehaviorDesc || _behaviorDesc;
    const dealBusinessName = _dealBusinessName || _businessName;
    const _resolvedContactPref = _lostFoundContactPref || _contactPref;
    const lostFoundContactPref = _resolvedContactPref === 'phone' && contactPhone
      ? `phone|${contactPhone}` : _resolvedContactPref;
    // Auto-fill safetyHappenedAt if not provided for alert posts
    const safetyHappenedAt = req.body.safetyHappenedAt || (postType === 'alert' ? new Date().toISOString() : null);
	    const userId = req.user.id;
	    let requestedAudience = audience || (postAs === 'persona' ? 'followers' : 'nearby');
	    if (postAs === 'business' && (requestedAudience === 'followers' || visibility === 'followers')) {
	      return res.status(400).json({
	        error: 'Business posts can no longer target followers. Use Public instead.',
	        code: 'business_followers_audience_removed',
	      });
	    }
	    if (postAs !== 'persona' && requestedAudience === 'followers') {
	      requestedAudience = 'connections';
	    }
    const requestedVisibility = postAs !== 'persona' && visibility === 'followers'
      ? 'connections'
      : visibility;
    // The author's choice limits who sees the post: one for their connections goes to them, never to the people around a
    // place or to everyone, whatever audience or targets came with it.
    const connectionsOnly = requestedVisibility === 'connections';
    if (connectionsOnly && [...LOCAL_AUDIENCES, 'public'].includes(requestedAudience)) requestedAudience = 'connections';
    if (postAs === 'persona' && !isPersonaEnabled()) {
      return res.status(404).json({ error: 'Beacons are not enabled.' });
    }
    // Curator accounts are platform-owned content seeders — they post with
    // explicit lat/lng and skip home/trust/place-eligibility checks.
    const isCurator = req.user.accountType === 'curator';
    if (!isCurator && hasOutsideMedia(req.body)) {
      return res.status(400).json({ error: OUTSIDE_MEDIA_ERROR });
    }

    // ── A made-up name: who may use one, for what, and how often (the words are read further down) ──
    let pen = null;
    if (underPenName) {
      const refusal = pulseMode || isCurator
        ? { status: 400, code: 'PEN_NAME_NOT_FOR_THIS', message: "This can't be posted under a made-up name." }
        : await penName.gate.accountRefusal(userId)
          || penName.gate.postRefusal({
            postType, audience: requestedAudience, visibility: requestedVisibility, distributionTargets, postAs,
            homeId, businessId, quotedPostId, crossPostToConnections, isStory: req.body.isStory === true,
            hasMedia: [mediaUrls, mediaThumbnails, mediaLiveUrls].some((list) => Array.isArray(list) && list.some(Boolean)),
          })
          || await penName.gate.limitRefusal(userId, 'post');
      if (refusal) return res.status(refusal.status).json({ error: refusal.message, code: refusal.code });
      try {
        pen = await penName.write.requireName(userId);
      } catch (nameError) {
        if (!nameError.code) throw nameError;
        return res.status(nameError.status).json({ error: nameError.message, code: nameError.code });
      }
    }

    // Origin is server-derived from the caller's account type. It is the
    // durable "is this a seeded post?" marker. Never trusted from the body.
    const origin =
      req.user.accountType === 'curator' ? 'curator' :
      req.user.accountType === 'system'  ? 'system'  :
      'user';

    // 'national' audience is a curator-only distribution (Sports lane Phase 1).
    // Reject early before any expensive validation so misuse returns a clear 403.
    if (requestedAudience === 'national' && !isCurator) {
      return res.status(403).json({ error: 'National audience is restricted to curator accounts.' });
    }
    const requestedDistributionTargets = Array.isArray(distributionTargets) ? distributionTargets : [];
    const hasCountryDistributionTarget = requestedDistributionTargets.some((target) => (
      typeof target === 'string' && target.startsWith('country:')
    ));
    if (hasCountryDistributionTarget && !isCurator) {
      return res.status(403).json({ error: 'Country-wide distribution is restricted to curator accounts.' });
    }
    if (hasCountryDistributionTarget && requestedAudience !== 'national') {
      return res.status(400).json({ error: 'Country-wide distribution requires national audience.' });
    }
    // Businesses never start Pulse feed posts (standing founder rule; Wave B closes the public audience loophole).
    if (postAs === 'business') {
      return res.status(403).json({ error: BUSINESS_CANNOT_POST_ERROR, code: 'BUSINESS_CANNOT_POST' });
    }
    const alertRefusal = alertKindRefusal(safetyAlertKind, req.user.accountType, sourceUrl);
    if (alertRefusal) {
      return res.status(400).json({ error: alertRefusal, code: 'ALERT_KIND_NOT_ALLOWED' });
    }

    let pulse = null;
    let pulseRetry = false;
    if (pulseMode) {
      // A retry of a post this command already created skips the limits and returns it.
      const retryId = commandPostId(userId, req.body.clientRequestId);
      if (retryId) {
        const { data: prior, error: priorError } = await supabaseAdmin.from('Post').select('id').eq('id', retryId).maybeSingle();
        if (priorError) throw priorError;
        pulseRetry = !!prior;
      }
      pulse = await pulseCompose.prepareCreate({ userId, accountType: req.user.accountType, body: req.body, retry: pulseRetry });
      if (pulse.refusal) return res.status(pulse.refusal.status).json(pulse.refusal.body);
    }

    let homeContext = null;

    // ── Post As validation ──
    if (homeId && postAs !== 'persona' && !pulse) {
      const { data: home, error: homeErr } = await supabaseAdmin
        .from('Home')
        .select('id, owner_id, name, address, city, state, location')
        .eq('id', homeId)
        .maybeSingle();
      if (!home) {
        logger.warn('Home not found for post creation', { homeId, userId, dbError: homeErr?.message || null });
        return res.status(404).json({ error: 'Home not found' });
      }
      const occ = await getActiveOccupancy(homeId, userId);
      const postAccess = await checkHomePermission(homeId, userId, 'home.view');
      if (!postAccess.hasAccess) {
        return res.status(403).json({ error: 'You do not have access to post from this home' });
      }

      const roleBase = occ?.role_base || mapLegacyRole(occ?.role) || (postAccess.isOwner ? 'owner' : null);
      homeContext = {
        home,
        roleBase,
        isOwner: postAccess.isOwner,
      };

      if (postAs === 'home' && requestedAudience === 'neighborhood' && !['owner', 'admin'].includes(roleBase)) {
          return res.status(403).json({ error: 'Only Home Owners and Admins can publish nearby posts as this Home.' });
      }
    }

    let personaContext = null;
    if (postAs === 'persona') {
      const policy = canPostWithIdentityToAudience({
        identityType: 'persona',
        audience: requestedAudience,
      });
      if (!policy.allowed) {
        return res.status(403).json({ error: policy.reason, code: policy.code });
      }

      if (!identityContextId) {
        return res.status(400).json({ error: 'identityContextId is required when posting as a Beacon.' });
      }

      personaContext = await getPersonaById(identityContextId);
      if (!personaContext || personaContext.user_id !== userId || personaContext.status !== 'active') {
        return res.status(403).json({ error: 'You cannot post as this Beacon.' });
      }
    }

    let effectiveLatitude = latitude;
    let effectiveLongitude = longitude;
    let effectiveLocationName = locationName;
    let effectiveLocationAddress = locationAddress;

    if (postAs === 'home' && homeContext) {
      const coords = resolveHomeCoordinates(homeContext.home);
      if (effectiveLatitude == null) effectiveLatitude = coords.latitude;
      if (effectiveLongitude == null) effectiveLongitude = coords.longitude;
      if (!effectiveLocationName) {
        // Everyone who can see the post reads its place label. A home's name is often its
        // street address, so a home post is labelled with its city, never the home itself.
        effectiveLocationName = homeContext.home.city || 'Home';
      }
      if (!effectiveLocationAddress) {
        effectiveLocationAddress = [homeContext.home.address, homeContext.home.city, homeContext.home.state]
          .filter(Boolean)
          .join(', ') || null;
      }
    }

    const isHomeIdentityPost = postAs === 'home' && !!homeContext;

    // Reuse the existing Post primary key for retries of one composer command.
    const commandId = req.body.clientRequestId;
    const postId = commandPostId(userId, commandId);
    const selection = `*, creator:user_id (${SAFE_CREATOR_SELECT}), business_author:business_author_id (${SAFE_CREATOR_SELECT}), home:home_id (id, address, city)`;
    const readRetry = async () => {
      const { data, error: readError } = await supabaseAdmin.from('Post')
        .select(selection).eq('id', postId).maybeSingle();
      if (readError) throw readError;
      return data;
    };
    // The trust check, the visitor check and the retry lookup don't depend on each other, so they start together.
    // The checks below still refuse before anything is written; the other two answers are used only once they pass.
    // The audience guardrails and the Place gate ask about the same person at the same point: one trust check
    // answers both.
    const trustStateRead = !isCurator && postAs !== 'persona' && !pulse && !isHomeIdentityPost
      && effectiveLatitude != null && effectiveLongitude != null
      ? computeTrustState(userId, effectiveLatitude, effectiveLongitude) : null;
    // Curator accounts have no home — no visitor detection (platform-owned, not a real neighbor).
    const visitorRead = !isCurator && postAs !== 'persona' && effectiveLatitude != null && effectiveLongitude != null
      ? isVisitorAt(userId, effectiveLatitude, effectiveLongitude) : null;
    visitorRead?.catch(() => {});
    const retryRead = postId ? readRetry() : null;
    retryRead?.catch(() => {});

    // ── Audience guardrails ──
    // Curator accounts bypass trust-state checks — they are platform-owned, not a real neighbor.
    // Pulse posts use their label and area instead (pulse/compose.js).
    if (!isCurator && postAs !== 'persona' && !pulse) {
      if (effectiveLatitude != null && effectiveLongitude != null) {
        const trustState = isHomeIdentityPost
          ? { level: 'verified_resident', roleBase: homeContext.roleBase }
          : await trustStateRead;
        const roleBase = trustState.roleBase || homeContext?.roleBase || null;
        const check = canPostToAudience({
          postAs: postAs || 'personal',
          audience: requestedAudience,
          postType: postType || 'general',
          trustLevel: trustState.level,
          homeId,
          roleBase,
        });
        if (!check.allowed) {
          return res.status(403).json({ error: check.reason });
        }
      } else {
        // No location — still enforce General ban from Nearby
        const localAudiences = ['nearby', 'neighborhood', 'saved_place', 'target_area'];
        if (localAudiences.includes(requestedAudience) && postType === 'general') {
          return res.status(400).json({ error: 'General posts cannot be shared to local/public audiences. Please choose a specific category.' });
        }
      }
    }

    // ── v1.1: Place posting eligibility gate ──
    const placeAudiences = ['nearby', 'neighborhood', 'saved_place', 'target_area'];
    const isPlacePost = postAs !== 'persona' && !connectionsOnly && (
      placeAudiences.includes(requestedAudience) ||
      (distributionTargets && distributionTargets.includes('place'))
    );

    if (isPlacePost && !pulse && (effectiveLatitude == null || effectiveLongitude == null)) {
      return res.status(400).json({ error: 'Place posts require a target location or a verified home address.' });
    }

    // Curator accounts bypass place eligibility — platform-owned, not a real neighbor
    let placeBasis = null;
    if (!isCurator && !pulse && isPlacePost && effectiveLatitude != null && effectiveLongitude != null) {
      const eligibility = isHomeIdentityPost
        ? canHomePostToPlace({
          home: resolveHomeCoordinates(homeContext.home),
          targetLatitude: effectiveLatitude,
          targetLongitude: effectiveLongitude,
        })
        : canPostToPlace({
          trustLevel: (await trustStateRead).level,
          gpsTimestamp: gpsTimestamp || null,
          gpsLatitude: gpsLatitude ?? null,
          gpsLongitude: gpsLongitude ?? null,
          targetLatitude: effectiveLatitude,
          targetLongitude: effectiveLongitude,
          mediaLocations: mediaLocations || null,
          postType: postType || 'general',
        });
      if (!eligibility.eligible) {
        return res.status(403).json({ error: eligibility.reason });
      }
      placeBasis = eligibility.basis || null;
    }

    // ── v1.1: Post type enforcement for Place surface ──
    // Curator accounts bypass Place type restrictions — platform-owned, not a real neighbor
    if (isPlacePost && !isCurator && !pulse) {
      if (!PLACE_POST_TYPES.includes(postType)) {
        return res.status(400).json({
          error: `Post type "${postType}" is not allowed on the Place feed. Allowed types: ${PLACE_POST_TYPES.join(', ')}`,
        });
      }

      // Deal requires deal_expires_at
      if (postType === 'deal' && !dealExpiresAt) {
        return res.status(400).json({ error: 'Deals must include an expiration date.' });
      }

      // Alert requires safety_alert_kind
      if (postType === 'alert' && !safetyAlertKind) {
        return res.status(400).json({ error: 'Alerts must specify an alert type (e.g., road_hazard, power_outage).' });
      }

      // Home Place type enforcement
      if (postAs === 'home' && !HOME_PLACE_TYPES.includes(postType)) {
        return res.status(400).json({
          error: `Home posts to the Place feed are limited to: Ask Local, Recommendations, Events, Lost & Found, Alerts, Deals, Local Updates, Local Wins, and Visitor Guides.`,
        });
      }

      // v1.1: Home Place rate limit — 2 per day per home
      if (postAs === 'home' && homeId) {
        const oneDayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
        let homePlacePosts = supabaseAdmin
          .from('Post')
          .select('id', { count: 'exact', head: true })
          .eq('home_id', homeId)
          .contains('distribution_targets', ['place'])
          .gte('created_at', oneDayAgo);
        // A retry of a post this composer command already saved (to attach photos
        // after a failed upload) is not a new post, so it doesn't count against itself.
        const retryId = commandPostId(userId, req.body.clientRequestId);
        if (retryId) homePlacePosts = homePlacePosts.neq('id', retryId);
        const { count } = await homePlacePosts;
        if (count >= 2) {
          return res.status(429).json({ error: 'Home posting limit reached (2 posts per day to Place feed). Try again later.' });
        }
      }
    }

    // ── A photo or video taken at the place ──
    // A post the person's own attachment places (mediaCaptureNear) shows on the map exactly where it was: at the
    // venue or address they tagged, or where the photo was taken when the tag is a town or an area or there is no tag.
    // The founder chose an exact pin everywhere, the author's own home included (2026-11-05). Only an alert (it's about
    // an area; alerts never take exact_place) and a draft that asked for less keep the approximate area. Readers see
    // "Photo taken here" (post_metadata.location_basis, photo_taken_at).
    let photoPlace = null;
    if (!isCurator && !pulse && isPlacePost && postAs === 'personal'
      && effectiveLatitude != null && effectiveLongitude != null) {
      const tagKind = taggedPlaceKind(geocodePlaceId, geocodeAccuracy);
      const nearest = mediaCaptureNear(mediaLocations, effectiveLatitude, effectiveLongitude, postType);
      if (nearest && (tagKind || placeBasis === 'photo')) {
        const pin = tagKind === 'venue' || tagKind === 'address'
          ? { latitude: Number(effectiveLatitude), longitude: Number(effectiveLongitude) }
          : { latitude: nearest.latitude, longitude: nearest.longitude };
        const exact = postType !== 'alert' && !['neighborhood_only', 'none'].includes(locationPrecision);
        photoPlace = { pin, exact, takenAt: nearest.capturedAt };
        if (exact) {
          effectiveLatitude = pin.latitude;
          effectiveLongitude = pin.longitude;
        }
      }
    }

    // ── The Sky: approximate places (phase A, behind `sky_places` for the author; services/skyPlaces.js) ──
    // A personal or Home place post keeps an exact pin only at a tagged venue where its own photo or video was taken;
    // anything else (an address or a town tag, a bare photo, no photo, a Home post) floats over its area and stores
    // only the area's point (applied below, once the post's point is known). A post asked for with precision
    // neighborhood_only or none keeps that. "Were you there" evidence (the GPS fix, the photo's point) was read above
    // and isn't stored.
    const tagKind = taggedPlaceKind(geocodePlaceId, geocodeAccuracy);
    // A made-up-name post always floats, whatever the flag or the precision asked for.
    const sky = isPlacePost && !isCurator && !pulse && (postAs === 'personal' || postAs === 'home')
      && (underPenName || (!['neighborhood_only', 'none'].includes(locationPrecision) && await skyPlaces.skyOn(req.user)));
    const skyVenue = sky && postAs === 'personal' && tagKind === 'venue' ? await skyPlaces.venueCheck({
      userId, placeId: geocodePlaceId, latitude: Number(effectiveLatitude), longitude: Number(effectiveLongitude),
    }) : null;
    const skyPin = Boolean(photoPlace?.exact && skyVenue?.pinnable && !skyVenue.atHome);
    // A floating post says nothing about where its photo was taken.
    if (sky && !skyPin) photoPlace = null;

    // v1.1: Force approx_area precision for Home Place posts. Only a photo-placed post may be exact for others
    // (feedService.applyPostLocationPrivacy), so any other request for exact_place stays as it was, and a photo-placed
    // post that may not be exact is never stored as exact.
    const effectiveLocationPrecision = (isPlacePost && postAs === 'home') ? 'approx_area'
      : photoPlace?.exact ? 'exact_place'
        : photoPlace && !['neighborhood_only', 'none'].includes(locationPrecision) ? 'approx_area'
          : (locationPrecision || 'approx_area');

    const localProfile = postAs === 'personal' ? await ensureLocalProfile(userId) : null;
    const identityContextType = postAs === 'persona' ? 'persona'
      : postAs === 'home' ? 'home'
      : postAs === 'business' ? 'business'
      : 'local';
    const resolvedIdentityContextId = postAs === 'persona' ? personaContext.id
      : postAs === 'home' ? (homeId || null)
      : postAs === 'business' ? (businessId || null)
      : (localProfile?.id || null);

    // "Repost with your words": the post this one is about must be one its writer can read now. A Moment can't be
    // reposted, and the words go to the audience the writer chose, never to the original's.
    let quotedPost = null;
    if (quotedPostId) {
      const { data: original, error: originalError } = await supabaseAdmin.from('Post')
        .select(POST_VISIBILITY_SELECT).eq('id', quotedPostId).maybeSingle();
      if (originalError) {
        logger.warn('Quoted post read failed', { quotedPostId, errorCode: originalError.code });
        return res.status(503).json({ error: 'This post could not be loaded. Please try again.' });
      }
      if (original?.is_story === true || req.body.isStory === true) {
        return res.status(400).json({ error: "This post can't be reposted.", code: 'QUOTED_POST_NOT_ALLOWED' });
      }
      if (!original || original.archived_at || !(await canViewPost(original, userId).catch(() => false))) {
        return res.status(404).json({ error: "This post isn't available anymore.", code: 'QUOTED_POST_UNAVAILABLE' });
      }
      const refused = await penName.gate.repostRefusal(userId, original, quotedPostId);
      if (refused) return res.status(refused.status).json({ error: refused.message, code: refused.code });
      quotedPost = original;
    }

    const postData = {
      user_id: userId,
      author_user_id: userId,
      identity_context_type: identityContextType,
      identity_context_id: resolvedIdentityContextId,
      home_id: homeId || null,
      title: title || null,
      content,
      media_urls: mediaUrls || [],
      media_types: mediaTypes || [],
      media_thumbnails: mediaThumbnails || [],
      media_live_urls: mediaLiveUrls || [],
      post_type: postType || 'general',
      post_format: postFormat || 'standard',
      visibility: postAs === 'persona'
        ? (requestedAudience === 'public' ? 'public' : 'followers')
        : (requestedVisibility || 'neighborhood'),
      visibility_scope: visibilityScope || 'neighborhood',
      location_precision: effectiveLocationPrecision,
      latitude: effectiveLatitude ?? null,
      longitude: effectiveLongitude ?? null,
      location_name: effectiveLocationName || null,
      location_address: effectiveLocationAddress || null,
      tags: tags || [],
      // New fields
      post_as: postAs || 'personal',
      audience: requestedAudience,
      target_place_id: targetPlaceId || null,
      // Only a venue's key: an address tag's would name the address, and a town's is no place to be tagged at.
      place_ref: (postAs !== 'home' && !skyVenue?.atHome
        && taggedPlaceKind(req.body.placeRef || req.body.place_ref || geocodePlaceId, geocodeAccuracy) === 'venue')
        ? placeRefs.namedPlaceRef(req.body.placeRef || req.body.place_ref || geocodePlaceId)
        : null,
      business_id: businessId || null,
      business_author_id: (postAs === 'business' && businessId) ? businessId : null,
      // Stories are Moments now (routes/moments.js, with their own rules and map); a post made here is never one.
      // isStory stays accepted so an older web build that sends it still posts.
      is_story: false,
      story_expires_at: null,
      // Event fields
      event_date: eventDate || null,
      event_end_date: eventEndDate || null,
      event_venue: eventVenue || null,
      // Safety Alert fields
      safety_alert_kind: toDbSafetyKind(safetyAlertKind),
      safety_happened_at: safetyHappenedAt || null,
      safety_happened_end: safetyHappenedEnd || null,
      safety_behavior_description: safetyBehaviorDescription || null,
      // Deal fields
      deal_expires_at: dealExpiresAt || null,
      deal_business_name: dealBusinessName || null,
      // Lost & Found
      lost_found_type: lostFoundType || null,
      lost_found_contact_pref: lostFoundContactPref || null,
      // Services
      service_category: serviceCategory || null,
      // Cross-surface
      ref_listing_id: refListingId || null,
      ref_task_id: refTaskId || null,
      // "Repost with your words"
      quoted_post_id: quotedPost?.id || null,
      // Radius
      radius_miles: radiusMiles || null,
      // v1.1: GPS timestamp for Place eligibility
      gps_timestamp: gpsTimestamp || null,
      // v1.2: Social layer fields
      purpose: purpose || derivePurposeFromPostType(postType),
      profile_visibility_scope: profileVisibilityScope || 'public',
      show_on_profile: showOnProfile !== false,
      is_visitor_post: false,
      // All posts start as 'open'; only Ask posts can be transitioned to 'solved'.
      // DB CHECK constraint requires state IN ('open', 'solved') — null is not allowed.
      state: 'open',
      // Sports topic lane (Phase 1)
      topic: topic || null,
      sports_scope: sportsScope || null,
      // A source link comes only from sourceUrl on an Official or curator notice (below), a Pulse
      // post's named place only from Pulse mode, the plan mark only from Plans (planActions.js),
      // since the apps read a plan's event times as real moments, and a photo's place only from the check above.
      post_metadata: Object.fromEntries(Object.entries(postMetadata || {})
        .filter(([key]) => !['source_url', 'pulse_about', 'plan', 'location_basis', 'photo_taken_at', 'mentioned_business_ids'].includes(key))),
      origin,
    };
    if (postType === 'alert' && sourceUrl && SOURCED_ALERT_ACCOUNT_TYPES.includes(req.user.accountType)) {
      postData.post_metadata = { ...postData.post_metadata, source_url: sourceUrl };
    }
    if (photoPlace) {
      postData.post_metadata = {
        ...postData.post_metadata,
        location_basis: 'photo',
        ...(photoPlace.takenAt ? { photo_taken_at: photoPlace.takenAt } : {}),
      };
    }

    // The businesses its words mention (@username): they find the post in their inbox and may reply to it.
    const mentionedBusinesses = await businessPulseReplies.mentionedBusinessIds(title, content);
    if (mentionedBusinesses.length) {
      postData.post_metadata = { ...postData.post_metadata, mentioned_business_ids: mentionedBusinesses };
    }

    // v1.1: Compute distribution_targets from audience + cross-post toggles
    if (distributionTargets && distributionTargets.length > 0 && !connectionsOnly) {
      // Explicit distribution_targets from client takes precedence
      postData.distribution_targets = distributionTargets;
    } else {
      // Auto-compute from audience
      const targets = [];
      const placeAudiences = ['nearby', 'neighborhood', 'saved_place', 'target_area'];
      if (postAs === 'persona') {
        if (requestedAudience === 'followers') targets.push('persona_followers');
        if (requestedAudience === 'public') targets.push('public');
      } else {
	        if (placeAudiences.includes(requestedAudience)) targets.push('place');
	        if (requestedAudience === 'connections') targets.push('connections');
	        if (requestedAudience === 'network') targets.push('connections');
	      }
      // National audience is country-scoped so the model stays correct when
      // Pantopus adds more countries. Do NOT use a bare 'national' marker.
      if (requestedAudience === 'national') targets.push('country:US');

      // Cross-post toggle (only when primary is place)
      if (targets.includes('place')) {
        if (crossPostToConnections && !targets.includes('connections')) targets.push('connections');
      }

      postData.distribution_targets = targets;
    }

    // Safety net: if a client/seeder supplies audience='national' with an
    // explicit distributionTargets that omits the country scope, stamp it.
    if (requestedAudience === 'national'
        && Array.isArray(postData.distribution_targets)
        && !postData.distribution_targets.includes('country:US')) {
      postData.distribution_targets = Array.from(new Set([
        ...postData.distribution_targets,
        'country:US',
      ]));
    }

    // v1.2: Auto-detect visitor post (user's home is far from posting location), started with the checks above
    if (visitorRead) {
      try {
        postData.is_visitor_post = await visitorRead;
      } catch (visitorErr) {
        logger.warn('Visitor detection failed', { error: visitorErr.message, userId });
        // Non-blocking — default to false
      }
    }

    // Geocode provenance (when coordinates are provided)
    if (effectiveLatitude != null && effectiveLongitude != null) {
      // A venue from the picker's OpenStreetMap index is OpenStreetMap's, whichever provider the app names.
      postData.geocode_provider = String(geocodePlaceId || '').startsWith('osm:') ? 'osm' : (geocodeProvider || 'mapbox');
      postData.geocode_mode = 'temporary';
      postData.geocode_accuracy = geocodeAccuracy || null;
      postData.geocode_place_id = geocodePlaceId || null;
      postData.geocode_source_flow = 'post_create';
      postData.geocode_created_at = new Date().toISOString();
    }

    // Denormalize effective location for spatial feed queries
    if (effectiveLatitude != null && effectiveLongitude != null) {
      postData.effective_latitude = parseFloat(effectiveLatitude);
      postData.effective_longitude = parseFloat(effectiveLongitude);
    } else if (homeId && postAs !== 'persona') {
      try {
        const { data: home } = await supabaseAdmin
          .from('Home')
          .select('location')
          .eq('id', homeId)
          .maybeSingle();
        const coords = resolveHomeCoordinates(home);
        if (coords.latitude != null && coords.longitude != null) {
          postData.effective_latitude = coords.latitude;
          postData.effective_longitude = coords.longitude;
        }
      } catch (locErr) {
        logger.warn('Failed to resolve home location for effective coords', { error: locErr.message, homeId });
      }
    }

    if (postAs === 'persona') {
      // An explicitly picked venue (geocodePlaceId present) is intentional
      // public disclosure, like an Instagram place tag — keep it. But
      // auto-attached GPS/home context is ALWAYS stripped so a Beacon post
      // can never leak the author's home or live GPS fix.
      const hasExplicitPlaceTag = !!(geocodePlaceId && effectiveLocationName
        && effectiveLatitude != null && effectiveLongitude != null);
      // Identity-linking fields are ALWAYS stripped for Beacon posts.
      Object.assign(postData, {
        home_id: null,
        target_place_id: null,
        radius_miles: null,
        gps_timestamp: null,
        gps_latitude: null,
        gps_longitude: null,
      });
      if (!hasExplicitPlaceTag) {
        Object.assign(postData, {
          latitude: null,
          longitude: null,
          effective_latitude: null,
          effective_longitude: null,
          location_name: null,
          location_address: null,
          geocode_provider: null,
          geocode_mode: null,
          geocode_accuracy: null,
          geocode_place_id: null,
          geocode_source_flow: null,
          geocode_created_at: null,
          place_ref: null,
        });
      }
    }

    // The Sky: a floating post keeps its area's point and nothing finer, and the label others read (a venue's or a town's
    // name, the home's city; never a street line, else the area's town). An address tag's id would name the address.
    if (sky && !skyPin) {
      const base = postData.effective_latitude != null && postData.effective_longitude != null
        ? [postData.effective_latitude, postData.effective_longitude] : [postData.latitude, postData.longitude];
      const floating = base[0] != null && base[1] != null ? await skyPlaces.floatingFields(base[0], base[1]) : null;
      if (floating) {
        Object.assign(postData, floating.fields);
        postData.post_metadata = { ...postData.post_metadata, ...floating.metadata };
        // At home a venue's name would point at the home: the town only.
        postData.location_name = (!skyVenue?.atHome
          && feedService.placeLabelForOthers({ ...postData, home: homeContext?.home || null }))
          || await require('../services/moments/momentPlace').townAt(floating.area.latitude, floating.area.longitude);
        if (tagKind === 'address') postData.geocode_place_id = null;
      }
    }

    // ── A made-up name: the place, the crowd, the words, and the row itself ──
    if (underPenName) {
      // It reaches people nearby from a place that is an area (or a public venue where its own photo was taken),
      // never a point that could be the writer's home.
      const placed = isPlacePost && postData.latitude != null && postData.longitude != null
        && (skyPin || postData.post_metadata?.area);
      const refusal = !placed
        ? { status: 400, code: 'PEN_NAME_NEEDS_PLACE', message: 'A post under a made-up name needs a place, so it reaches people nearby.' }
        : await penName.gate.crowdRefusal(postData.latitude, postData.longitude)
          || await penName.gate.wordsRefusal([postData.title, postData.content,
            ...(studioParsed ? require('../services/pulse/play').wordsOf(studioParsed.play) : []),
            ...(studioParsed ? require('../services/pulse/play').wordsOfDots(studioParsed.dots) : [])]);
      if (refusal) return res.status(refusal.status).json({ error: refusal.message, code: refusal.code });
      Object.assign(postData, penName.write.postFields(pen));
    }

    // A Pulse post's place, audience, window and hold come from the server (pulse/compose.js),
    // never from device coordinates or the client's audience fields.
    if (pulse) {
      Object.assign(postData, pulse.fields);
      postData.post_metadata = { ...postData.post_metadata, ...pulse.metadata };
      // The venue's key stays only with the place the author named on the card ("About"); the app's own place
      // fields are dropped above, and the key goes with them.
      if (!pulse.metadata?.pulse_about) postData.place_ref = null;
    }

    // Compute initial utility_score so the post ranks properly before the background job runs
    postData.utility_score = computeUtilityScore(postData);

    // GPS is refreshed at submit time; it is authorization evidence, not a new draft.
    const requestBody = { ...req.body };
    for (const key of ['clientRequestId', 'gpsTimestamp', 'gpsLatitude', 'gpsLongitude']) delete requestBody[key];
    // The Studio's own evidence is the same: the phone's fix, "taken here just now" and the height reading change
    // between a post and its retry (a newer fix, the minutes after a shot running out). Kept in the fingerprint, the
    // retry that adds a photo whose upload failed was refused as a different post. The copy is changed, never the body.
    if (requestBody.studio) {
      const { fix: _fix, taken_here: _takenHere, elevation: _elevation, ...studioDraft } = requestBody.studio;
      requestBody.studio = studioDraft;
    }
    // Key the stored fingerprint with the client's secret command id: viewers read
    // post_metadata, so an unkeyed digest would confirm guesses of hidden place fields.
    const requestHash = commandId ? createHmac('sha256', `pantopus:post-create-request:v1:${commandId.toLowerCase()}`)
      .update(JSON.stringify(requestBody, (_key, value) =>
        value && typeof value === 'object' && !Array.isArray(value)
          ? Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]])) : value
      )).digest('hex') : null;
    const acknowledgeRetry = async (saved) => {
      const existing = await penName.present.asWriter(saved, userId, 'post');
      if (existing.user_id !== userId || existing.post_metadata?._create_request_hash !== requestHash) {
        return res.status(409).json({ error: 'This post was already saved. Restore the original draft to retry photos, or edit the saved post.' });
      }
      return res.status(201).json({ message: 'Post created successfully', post: await serializePostForViewer({
        ...saved,
        media_urls: normalizeMediaUrls(existing.media_urls),
        media_thumbnails: normalizeAlignedMediaUrls(existing.media_thumbnails),
        media_live_urls: normalizeAlignedMediaUrls(existing.media_live_urls),
      }, userId), ...(existing.read_scope ? { pulse: await pulseCard(existing.id, userId) } : {}) });
    };
    if (postId) {
      const existing = await retryRead;
      if (existing) return await acknowledgeRetry(existing);
      postData.id = postId;
      postData.post_metadata = { ...postData.post_metadata, _create_request_hash: requestHash };
    }
    // The Studio's part, worked out from the row about to be written and kept beside it once the post exists (6d).
    const studioRow = studioParsed
      ? await require('../services/pulse/postStudio').studioFor({ userId, row: postData, parsed: studioParsed, underPenName })
      : null;
    const insertPost = () => (postId
      ? supabaseAdmin.from('Post').upsert(postData, { onConflict: 'id', ignoreDuplicates: true })
      : supabaseAdmin.from('Post').insert(postData)).select(selection).maybeSingle();
    // Under a made-up name the writer is recorded first; the database refuses the row otherwise (penName/write.js).
    const { data: post, error } = !underPenName ? await insertPost()
      : await penName.write.sealed({ kind: 'post', id: postId, userId, pen }, async (id) => {
        postData.id = id;
        const result = await insertPost();
        return { ...result, saved: !result.error };
      });
    if (!error && !post && postId) {
      const existing = await readRetry();
      if (existing) return await acknowledgeRetry(existing);
    }

    if (error || !post) {
      logger.error('Error creating post', { error: error?.message || 'No receipt', userId });
      return res.status(500).json({ error: 'Failed to create post' });
    }
    // The Studio's part (6d), kept beside the post: a failure leaves the post without its stamps, never unposted.
    if (studioRow) {
      try {
        await require('../services/pulse/postStudio').save(post.id, studioRow);
      } catch (studioError) {
        logger.warn('posts.studio_save_failed', { postId: post.id, error: studioError.message });
      }
    }
    // Two posts that passed a Pulse limit at once: the later one is undone (contract §2.5).
    if (pulse && !pulseRetry) {
      const over = await pulseCompose.recheckLimits(userId, pulse.plan, post.id);
      if (over) return res.status(over.status).json(over.body);
    }

    logger.info('Post created', {
      postId: post.id,
      // A made-up-name post is never logged with its account.
      ...(underPenName ? { underPenName: true } : { userId }),
      postType,
      postAs,
      audience: requestedAudience,
      hasLocation: effectiveLatitude != null && effectiveLongitude != null,
    });

    // Fire-and-forget: queue organic business matching if post has a service category + location
    // A made-up-name post never counts for or against a business's record.
    if (!underPenName && serviceCategory && effectiveLatitude != null && effectiveLongitude != null) {
      setImmediate(() => {
        matchBusinessesForPost(post.id).catch((err) => {
          logger.warn('[organicMatch] Inline match failed (will retry via cron)', { postId: post.id, error: err.message });
        });
      });
    }

    // A held post notifies no one until it is live (contract §5). A made-up-name post tells nobody that someone they
    // know posted: it goes to people nearby, who find it in the feed.
    if (!pulse?.plan.held && !underPenName) {
      runPostCreatedHooks({
        post,
        userId,
        personaContext,
        targets: postData.distribution_targets || [],
      });
      if (quotedPost) notifyQuote(quotedPost, post, userId);
    }

    const serializedPost = await serializePostForViewer({
      ...post,
      media_urls: normalizeMediaUrls(post.media_urls),
      media_thumbnails: normalizeAlignedMediaUrls(post.media_thumbnails),
      media_live_urls: normalizeAlignedMediaUrls(post.media_live_urls),
    }, userId);
    // "Repost with your words": the reply carries the card the lists will draw.
    const responsePost = quotedPost ? (await feedService.attachQuotedPosts([serializedPost], userId))[0] : serializedPost;

    // "Set your Home once" (2026-11-30): a Studio post at its exact point, by someone with no home they live at, near
    // where they posted before (services/pulse/homePrompt).
    const exactHere = studioRow && studioRow.guard.placed && !studioRow.guard.at_home && !underPenName
      && postData.location_precision === 'exact_place' && postData.latitude != null && postData.longitude != null;
    const homePrompt = exactHere
      ? await require('../services/pulse/homePrompt').offerHome(userId, {
        postId: post.id, latitude: Number(postData.latitude), longitude: Number(postData.longitude),
      })
      : false;
    res.status(201).json({
      message: 'Post created successfully',
      post: responsePost,
      ...(pulse ? { pulse: await pulseCard(post.id, userId) } : {}),
      ...(homePrompt ? { home_prompt: true } : {}),
    });
  } catch (err) {
    logger.error('Post creation error', { error: err.message, userId: req.user.id });
    res.status(500).json({ error: 'Failed to create post' });
  }
});

// ============ v1.1 CURSOR-BASED SURFACE FEED ============

// A list feed's cursor as the apps send it back: the created_at string the server gave (an ISO time, often with
// microseconds and a "+00:00" offset) and the post's id. A "+" a client didn't encode arrives as a space and is put
// back. Returns null when there is no cursor and false when it is malformed; the string is passed on unchanged
// otherwise, so its microseconds still separate posts written in the same millisecond.
const FEED_CURSOR_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}(?::?\d{2})?)?$/i;
const FEED_CURSOR_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function parseFeedCursor({ cursorCreatedAt, cursorId, cursorRankBucket }) {
  if (cursorCreatedAt == null && cursorId == null) return null;
  if (typeof cursorCreatedAt !== 'string' || typeof cursorId !== 'string') return false;
  const createdAt = cursorCreatedAt.trim().replace(/ (\d{2}(?::?\d{2})?)$/, '+$1');
  if (!FEED_CURSOR_TIME.test(createdAt) || Number.isNaN(Date.parse(createdAt)) || !FEED_CURSOR_ID.test(cursorId)) {
    return false;
  }
  const rankBucket = typeof cursorRankBucket === 'string' && /^\d$/.test(cursorRankBucket) ? Number(cursorRankBucket) : null;
  return { createdAt, id: cursorId, rankBucket };
}


/**
 * GET /api/posts/feed — v1.1 Surface-aware feed with cursor pagination
 *
 * Query params:
 *   - surface                — 'place' | 'connections' | 'personas'
 *   - cursorCreatedAt, cursorId — cursor for keyset pagination
 *   - limit                  — items per page (default 20)
 *   - postType               — filter by post type
 *   - latitude, longitude    — for Place surface (viewing location)
 *   - radiusMiles            — proximity radius (default and at most 100, feedService.placeRadiusMeters)
 *   - tags                   — comma-separated tag filter
 *
 * Returns: { posts, pagination: { nextCursor: { createdAt, id } | null, hasMore } }
 */
router.get('/feed', verifyToken, async (req, res) => {
  try {
    const userId = req.user.id;
    const {
      surface,
      limit = 20,
      cursorCreatedAt,
      cursorId,
      cursorRankBucket,
      postType,
      latitude,
      longitude,
      radiusMiles,
      tags,
      topic,
      sportsMode,
      eventKey,
    } = req.query;

    if (!surface || !FEED_SURFACES.includes(surface)) {
      return res.status(400).json({
        error: 'Missing or invalid surface parameter',
        validSurfaces: FEED_SURFACES,
      });
    }
    if (surface === 'personas' && !isPersonaEnabled()) {
      return res.status(404).json({ error: 'Not found' });
    }

    // Validate topic / sportsMode when present — prevents unknown values
    // from silently falling through to generic branches.
    if (topic && !TOPIC_VALUES.includes(topic)) {
      return res.status(400).json({ error: `Invalid topic: ${topic}` });
    }
    if (topic && surface !== 'place') {
      return res.status(400).json({ error: 'Topic lanes are only supported on the Place surface.' });
    }
    const SPORTS_MODES = ['for_you', 'local', 'event', 'watch'];
    if (sportsMode && !SPORTS_MODES.includes(sportsMode)) {
      return res.status(400).json({ error: `Invalid sportsMode: ${sportsMode}` });
    }
    const cursor = parseFeedCursor({ cursorCreatedAt, cursorId, cursorRankBucket });
    if (cursor === false) {
      return res.status(400).json({ error: 'Invalid cursor' });
    }

    const radiusMeters = radiusMiles ? Math.round(parseFloat(radiusMiles) * 1609.34) : 160934;

    let feedLatitude = Number.isFinite(parseFloat(latitude)) ? parseFloat(latitude) : null;
    let feedLongitude = Number.isFinite(parseFloat(longitude)) ? parseFloat(longitude) : null;
    let fallbackArea = null;
    let scopeAccessRead = null;
    // Place needs a location. With no area chosen and no device location, it looks around the
    // person's own place, as Today does: their home first, then a saved place.
    if (surface === 'place' && (feedLatitude == null || feedLongitude == null)) {
      // Which Pulse areas the reader may read doesn't depend on their place, so it's read alongside it. A read that
      // isn't used waits (the catch only marks it handled).
      scopeAccessRead = postScopeAccess(userId);
      scopeAccessRead.catch(() => {});
      const ownPlace = await resolveLocation(userId);
      if (ownPlace.latitude == null || ownPlace.longitude == null) {
        return res.json({
          posts: [],
          pagination: { nextCursor: null, hasMore: false },
          requiresViewingLocation: true,
          message: 'Set an area to see local posts.',
        });
      }
      feedLatitude = ownPlace.latitude;
      feedLongitude = ownPlace.longitude;
      // The apps label the area with this ("Near Camas, WA"), so nobody reads posts under "Set an area".
      fallbackArea = { label: ownPlace.label, source: ownPlace.source };
    }

    // The neighborhood cards below can appear only on the first page of the place surface. There, which cards the
    // reader dismissed is read alongside the feed (one small read, unused once the area has more than 8 posts),
    // and so are the cards themselves (a few reads of public area data, unused once the area has 5 posts): an area
    // with few posts shows them without waiting for the feed first. A read that isn't used waits (the catch only
    // marks it handled).
    const isColdStart = surface === 'place' && !topic && !cursor && !postType
      && feedLatitude != null && feedLongitude != null;
    const dismissedRead = isColdStart ? loadDismissedSeededFactIds(userId) : null;
    const factsRead = isColdStart ? generateNeighborhoodFacts(_encodeGeohash6(feedLatitude, feedLongitude)) : null;
    if (factsRead) factsRead.catch(() => {});
    const result = await feedService.getListFeed({
      userId,
      surface,
      latitude: feedLatitude,
      longitude: feedLongitude,
      radiusMeters,
      postType: postType || null,
      cursorCreatedAt: cursor?.createdAt || null,
      cursorId: cursor?.id || null,
      cursorRankBucket: cursor?.rankBucket ?? null,
      limit: Math.min(Math.max(parseInt(limit, 10) || 20, 1), 50),
      tags: tags || null,
      topic: topic || null,
      sportsMode: sportsMode || null,
      eventKey: eventKey || null,
      scopeAccessRead,
    });

    // Cold-start seeding: inject neighborhood facts when real posts are sparse.
    // Only on the first page of the place surface, when the area's whole feed is fewer than 5 posts: a first page
    // that came back short with more to read (every post above was muted, hidden or filtered out) is a busy area,
    // not a quiet one. Global pins aren't neighbors' posts and don't count.
    const realPostCount = result.posts.filter((post) => !post.is_global_pin).length;
    const areaFeedEnded = !result.pagination?.hasMore;

    if (isColdStart && areaFeedEnded && realPostCount < 5) {
      try {
        // The facts and the user's dismissed fact IDs, both read alongside the feed.
        const [facts, dismissedIds] = await Promise.all([factsRead, dismissedRead]);

        // Filter out dismissed facts
        const eligibleFacts = facts.filter((f) => !dismissedIds.has(f.id));

        // Build beginning-of-month timestamp so seeded items sort below real posts
        const now = new Date();
        const monthStart = new Date(now.getFullYear(), now.getMonth(), 1).toISOString();

        const SYSTEM_AUTHOR = {
          id: null,
          name: 'Pantopus',
          username: 'pantopus',
          first_name: 'Pantopus',
          last_name: null,
          profile_picture_url: null,
        };

        // Take at most 3 seeded facts
        const maxSeeded = 3;
        const seededItems = eligibleFacts.slice(0, maxSeeded).map((fact) => _buildSeededItem(fact, monthStart, SYSTEM_AUTHOR));

        // Interleave: real posts first, then insert 1 seeded per 2-3 real posts
        const realPosts = result.posts;
        const merged = [];
        let seededIdx = 0;
        for (let i = 0; i < realPosts.length; i++) {
          merged.push(realPosts[i]);
          // After every 2 real posts, inject a seeded fact
          if ((i + 1) % 2 === 0 && seededIdx < seededItems.length) {
            merged.push(seededItems[seededIdx++]);
          }
        }
        // Append remaining seeded items after all real posts
        while (seededIdx < seededItems.length) {
          merged.push(seededItems[seededIdx++]);
        }

        result.posts = merged;
      } catch (seedErr) {
        logger.warn('Cold-start seeding failed, returning real posts only', { error: seedErr.message });
      }
    }

    // Transition celebration card: when a neighborhood just crossed from cold-start
    // (< 5 posts) to active (5+ posts), inject a one-time congratulatory card
    if (isColdStart && areaFeedEnded && realPostCount >= 5 && realPostCount <= 8) {
      try {
        const geohash = _encodeGeohash6(feedLatitude, feedLongitude);
        const transitionId = `transition_${geohash}`;

        // The user's dismissed list, read alongside the feed
        const dismissed = await dismissedRead;
        if (!dismissed.has(transitionId)) {
          const now = new Date();
          const transitionCard = _buildSeededItem(
            {
              id: transitionId,
              type: 'transition',
              title: 'People near you are posting',
              body: `${realPostCount} people near you posted lately. Say hello, or ask something.`,
              source: 'Community',
              post_type: 'neighborhood_win',
              cta: 'Say hello to people near you',
            },
            now.toISOString(),
            {
              id: null,
              name: 'Pantopus',
              username: 'pantopus',
              first_name: 'Pantopus',
              last_name: null,
              profile_picture_url: null,
            },
          );

          // Insert at position 2 (after first 2 real posts)
          const insertAt = Math.min(2, result.posts.length);
          result.posts.splice(insertAt, 0, transitionCard);
        }
      } catch (transErr) {
        logger.warn('Transition card injection failed', { error: transErr.message });
      }
    }

    return res.json(fallbackArea ? { ...result, fallbackArea } : result);
  } catch (err) {
    logger.error('Feed fetch error', { error: err.message, userId: req.user?.id });
    res.status(500).json({ error: 'Failed to fetch feed' });
  }
});

// The person looked at the Nearby feed: its "since you last looked" marker moves to now
// (AI assistant phase 2 contract §6.1). The apps call it when the feed appears, at most once
// every 5 minutes. It is the marker the paused Pulse redesign keeps (services/pulse/seen.js),
// which only ever moves forward.
router.post('/feed/seen', verifyToken, async (req, res) => {
  try {
    res.json(await require('../services/pulse/seen').advance(req.user.id, 'nearby', new Date().toISOString()));
  } catch (err) {
    logger.error('Feed seen error', { error: err.message, userId: req.user?.id });
    res.status(500).json({ error: "Couldn't save where you left off." });
  }
});

// "Before you ask" (AI assistant phase 2 contract §6.5): while someone writes a question, the
// composers show up to 3 earlier questions and recommendations nearby that match its words, each
// with its best reply. A plain search through the Nearby feed's own checks, with no model call,
// around the point the question is going to (else the person's own place).
router.get('/before-you-ask', verifyToken, async (req, res) => {
  try {
    const query = typeof req.query.q === 'string' ? req.query.q.slice(0, 500) : '';
    const latitude = parseFloat(req.query.latitude);
    const longitude = parseFloat(req.query.longitude);
    const point = Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180 ? { latitude, longitude } : {};
    const { earlierAnswers } = require('../services/ai/readToolsNearby');
    res.json(await earlierAnswers({ query, ...point }, { userId: req.user.id }));
  } catch (err) {
    logger.error('Before you ask error', { error: err.message, userId: req.user?.id });
    res.status(500).json({ error: "Couldn't look for earlier answers." });
  }
});



router.get('/map', verifyToken, async (req, res) => {
  const startTime = process.hrtime.bigint();
  try {
    const userId = req.user.id;
    const { south, west, north, east, postType, limit = 50, layers: layersParam, surface } = req.query;

    if (!south || !west || !north || !east) {
      return res.status(400).json({ error: 'Bounding box required: south, west, north, east' });
    }

    const s = parseFloat(south);
    const w = parseFloat(west);
    const n = parseFloat(north);
    const e = parseFloat(east);
    // Markers per layer: the apps ask for 200, and no request reads more.
    const lim = Math.min(Math.max(parseInt(limit, 10) || 50, 1), 200);

    const boundsArea = Math.abs((n - s) * (e - w));
    const zoomLevel = req.query.zoom ? parseFloat(req.query.zoom) : null;
    logger.info('viewport_request', {
      endpoint: '/api/posts/map',
      bounds_area_sq_deg: Math.round(boundsArea * 10000) / 10000,
      zoom_level: zoomLevel,
      layers: layersParam || 'posts',
    });
    const enabledLayers = layersParam
      ? String(layersParam).split(',').map(l => l.trim().toLowerCase())
      : ['posts'];

    const results = [];
    const postMarker = (post) => ({
      layer_type: 'post',
      id: post.id,
      latitude: post.latitude,
      longitude: post.longitude,
      title: post.title || null,
      post_type: post.post_type,
      post_as: post.post_as || 'personal',
      audience: post.audience || 'nearby',
      content: post.content,
      location_name: post.location_name,
      location_basis: post.location_basis || null,
      photo_taken_at: post.photo_taken_at || null,
      area: post.area || null,
      home_address: post.home?.address || null,
      like_count: post.like_count || 0,
      comment_count: post.comment_count || 0,
      userHasLiked: !!post.userHasLiked,
      userHasSaved: !!post.userHasSaved,
      created_at: post.created_at,
      creator: post.creator,
    });
    // Connections' posts with no place: the Connections list holds them, so its map lists them beside the pins
    // (feedService.getUnplacedConnectionPosts), whatever area the map shows.
    let unplaced = null;

    // ── Posts layer ──
    if (enabledLayers.includes('posts')) {
      try {
        const query = { userId, surface: surface || 'place', postType: postType || null };
        const [mapPosts, unplacedPosts] = await Promise.all([
          feedService.getMapFeed({ ...query, south: s, west: w, north: n, east: e, limit: lim }),
          query.surface === 'connections' ? feedService.getUnplacedConnectionPosts(query) : null,
        ]);
        mapPosts.forEach((post) => results.push(postMarker(post)));
        unplaced = unplacedPosts;
      } catch (error) {
        logger.error('Error fetching map posts', { error: error.message, userId, surface });
        if (enabledLayers.filter(Boolean).every(layer => layer === 'posts')) throw error;
      }
    }

    // ── Businesses layer ──
    if (enabledLayers.includes('businesses')) {
      const { data: biz, error: bizErr } = await supabaseAdmin
        .from('BusinessProfile')
        .select('id, business_name, category, latitude, longitude, address, logo_url, is_verified')
        .gte('latitude', s).lte('latitude', n)
        .gte('longitude', w).lte('longitude', e)
        .limit(lim);
      if (bizErr) {
        logger.error('Error fetching map businesses', { error: bizErr.message });
      } else {
        (biz || []).forEach(b => results.push({
          layer_type: 'business',
          id: b.id,
          latitude: b.latitude,
          longitude: b.longitude,
          business_name: b.business_name,
          category: b.category,
          address: b.address,
          logo_url: b.logo_url,
          is_verified: b.is_verified,
        }));
      }
    }

    // ── Homes layer ──
    // Home table stores coordinates as geography(Point,4326), not separate lat/lon columns.
    // Fetch homes with location and apply bounding box filter in JS.
    // Privacy (docs/location-privacy-matrix.md, "Home Pin Rules"): home pins are only
    // for the viewer's own household. Another Home's coordinates or street are never
    // returned, whatever its visibility. The household is the one shared rule
    // (householdHomeIds: trusted occupancies only, never a pending claim that any
    // signed-in caller can file on any Home; fails closed).
    if (enabledLayers.includes('homes')) {
      const { householdHomeIds } = require('../utils/homeMailAccess');
      const ownHomeIds = await householdHomeIds(userId);
      const { data: homes, error: homeErr } = await supabaseAdmin
        .from('Home')
        .select('id, address, city, state, location, home_type')
        .not('location', 'is', null)
        .or([
          `owner_id.eq.${userId}`,
          ownHomeIds.length ? `id.in.(${ownHomeIds.join(',')})` : null,
        ].filter(Boolean).join(','))
        .limit(lim * 3);
      if (homeErr) {
        logger.error('Error fetching map homes', { error: homeErr.message });
      } else {
        let homeCount = 0;
        for (const h of (homes || [])) {
          if (homeCount >= lim) break;
          const { latitude: lat, longitude: lon } = resolveHomeCoordinates(h);
          if (lat != null && lon != null && lat >= s && lat <= n && lon >= w && lon <= e) {
            results.push({
              layer_type: 'home',
              id: h.id,
              latitude: lat,
              longitude: lon,
              address: h.address,
              city: h.city,
              state: h.state,
              home_type: h.home_type,
            });
            homeCount++;
          }
        }
      }
    }

    // ── Plans layer (Nearby Plans) ──
    // Only while the `plans` flag is on for this viewer; the area point for everyone,
    // the exact place for the host and people who are in (services/plans/planMap.js).
    if (enabledLayers.includes('plans')) {
      try {
        const { planPins } = require('../services/plans/planMap');
        results.push(...await planPins(req.user, { south: s, west: w, north: n, east: e }, req.query));
      } catch (error) {
        logger.error('Error fetching map plans', { error: error.message, userId });
        if (enabledLayers.filter(Boolean).every(layer => layer === 'plans')) throw error;
      }
    }

    // When the viewport is empty, point to the nearest post this viewer's map would
    // show, at the point it would show it (docs/location-privacy-matrix.md), never a
    // stored point or a post they can't see.
    let nearest_activity_center = null;
    if (results.length === 0 && enabledLayers.includes('posts')) {
      try {
        nearest_activity_center = await feedService.findNearestMapPost({
          userId,
          surface: surface || 'place',
          postType: postType || null,
          latitude: (s + n) / 2,
          longitude: (w + e) / 2,
        });
      } catch (error) {
        logger.warn('Nearest map post lookup failed', { error: error.message, userId });
      }
    }

    const elapsed = Number(process.hrtime.bigint() - startTime) / 1e6;
    logger.info('viewport_response', {
      endpoint: '/api/posts/map',
      status: 200,
      result_count: results.length,
      response_time_ms: Math.round(elapsed * 100) / 100,
      bounds_area_sq_deg: Math.round(boundsArea * 10000) / 10000,
      zoom_level: zoomLevel,
    });

    res.json({
      markers: results,
      nearest_activity_center,
      ...(unplaced ? {
        unplaced_posts: unplaced.posts.map((post) => ({ ...postMarker(post), latitude: null, longitude: null })),
        unplaced_more: unplaced.hasMore,
      } : {}),
    });
  } catch (err) {
    const elapsed = Number(process.hrtime.bigint() - startTime) / 1e6;
    logger.error('Map fetch error', {
      error: err.message,
      userId: req.user.id,
      response_time_ms: Math.round(elapsed * 100) / 100,
    });
    res.status(500).json({ error: 'Failed to fetch map data' });
  }
});

/**
 * GET /api/posts/saved — saved/bookmarked posts
 * MUST be before /:id route to avoid matching "saved" as an ID
 */
router.get('/saved', verifyToken, async (req, res) => {
  try {
    const userId = req.user.id;
    const { limit = 50, offset = 0 } = req.query;
    const scopeAccess = await postScopeAccess(userId);
    const { data: saves, error } = await scopeAccess.query(supabaseAdmin
      .from('PostSave')
      .select(`
        id, created_at,
        post:post_id!inner (
          *, creator:user_id (${SAFE_CREATOR_SELECT}), home:home_id (id, address, city)
        )
      `), 'post')
      .eq('user_id', userId)
      .order('created_at', { ascending: false })
      .range(parseInt(offset), parseInt(offset) + parseInt(limit) - 1);

    if (error) {
      logger.error('Error fetching saved posts', { error: error.message, userId });
      return res.status(500).json({ error: 'Failed to fetch saved posts' });
    }

    // Only posts the viewer can still open: the post page's canViewPost (blocks, audience,
    // connections) and never an archived post (hidden by its author, expired or removed by
    // moderation). A failed check leaves the post out.
    const withPost = (saves || []).filter(s => s.post);
    const viewable = await Promise.all(withPost.map((s) => (
      s.post.archived_at ? false : canViewPost(s.post, userId).catch(() => false)
    )));
    const validSaves = withPost.filter((_, i) => viewable[i] === true);
    // The viewer's like/save/repost state, as every feed lane returns it (the cards draw it).
    // Enrichment also applies location privacy, once, so pins match the post page.
    const serializedPosts = await enrichFeedPosts(
      // The fields every list sends, never the stored row; the address only on the viewer's own.
      validSaves.map(s => ({
        ...normalizeFeedPostRow(s.post, new Set(), new Set()),
        ...(s.post.user_id === userId && s.post.location_address ? { location_address: s.post.location_address } : {}),
        savedAt: s.created_at,
      })),
      userId
    );

    // Offsets count saves, not the posts left after the visibility check, so a short page isn't the end.
    const savesRead = (saves || []).length;
    res.json({
      posts: serializedPosts,
      pagination: {
        limit: parseInt(limit),
        offset: parseInt(offset),
        nextOffset: parseInt(offset) + savesRead,
        hasMore: savesRead === parseInt(limit),
      },
    });
  } catch (err) {
    logger.error('Saved posts fetch error', { error: err.message });
    res.status(500).json({ error: 'Failed to fetch saved posts' });
  }
});

/**
 * GET /api/posts/reposts — the posts this person reposted, newest repost first (My posts' Reposts tab).
 * Paged like /saved: offsets count reposts, not the posts left after the visibility check.
 * MUST be before /:id route to avoid matching "reposts" as an ID
 */
router.get('/reposts', verifyToken, async (req, res) => {
  try {
    const userId = req.user.id;
    const limit = Math.min(Math.max(parseInt(req.query.limit) || 50, 1), 100);
    const offset = Math.max(parseInt(req.query.offset) || 0, 0);
    const scopeAccess = await postScopeAccess(userId);
    const { data: shares, error } = await scopeAccess.query(supabaseAdmin
      .from('PostShare')
      .select(`
        id, created_at,
        post:post_id!inner (
          *, creator:user_id (${SAFE_CREATOR_SELECT}), home:home_id (id, address, city)
        )
      `), 'post')
      .eq('user_id', userId)
      .eq('share_type', 'repost')
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .range(offset, offset + limit - 1);

    if (error) {
      logger.error('Error fetching reposts', { error: error.message, userId });
      return res.status(500).json({ error: 'Failed to fetch reposts' });
    }

    // Only posts the viewer can still open, as on /saved: never an archived post, a Moment, or one its page refuses.
    const withPost = (shares || []).filter(s => s.post);
    const viewable = await Promise.all(withPost.map((s) => (
      s.post.archived_at || s.post.is_story === true ? false : canViewPost(s.post, userId).catch(() => false)
    )));
    const valid = withPost.filter((_, i) => viewable[i] === true);
    const repostedAt = new Map(valid.map(s => [s.post.id, s.created_at]));
    const serialized = await enrichFeedPosts(valid.map(s => normalizeFeedPostRow(s.post, new Set(), new Set())), userId);
    const repostedBy = { names: [feedService.VIEWER_REPOST_NAME], count: 1, viewer: true };

    const read = (shares || []).length;
    res.json({
      posts: serialized.map(post => ({ ...post, reposted_by: repostedBy, reposted_at: repostedAt.get(post.id) })),
      pagination: { limit, offset, nextOffset: offset + read, hasMore: read === limit },
    });
  } catch (err) {
    logger.error('Reposts fetch error', { error: err.message });
    res.status(500).json({ error: 'Failed to fetch reposts' });
  }
});

// ============ POSTING IDENTITIES ============

/**
 * GET /api/posts/identities — Get available posting identities for the composer
 */
/**
 * GET /api/posts/place-eligibility — Check if user can post to Place feed
 * Query: latitude, longitude, gpsTimestamp, gpsLatitude, gpsLongitude, postType, and the draft's attachment taken
 * nearest the place (mediaLatitude, mediaLongitude, mediaCapturedAt). `basis` says which way in counted:
 * resident, business, gps or photo. With homeId the answer is for a post as that Home (canHomePostToPlace), so a fix
 * or a photo that would count for the person doesn't change it.
 */
// The Sky (phase A, `sky_places` on for the caller): the area a composer's point floats over, for its "Floating over
// Camas, WA" line: { sky: true, area: { label, latitude, longitude, radius_m } }. The label is the town at the area's
// own point. Empty with the switch off, so the answer is today's.
async function skyAreaFor(user, latitude, longitude) {
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude) || !(await skyPlaces.skyOn(user))) return {};
  const floating = await skyPlaces.floatingFields(latitude, longitude);
  if (!floating) return {};
  const { area } = floating;
  const label = await require('../services/moments/momentPlace').townAt(area.latitude, area.longitude);
  return { sky: true, area: { label, latitude: area.latitude, longitude: area.longitude, radius_m: area.radius_m } };
}

router.get('/place-eligibility', verifyToken, async (req, res) => {
  try {
    const userId = req.user.id;
    const {
      latitude, longitude, gpsTimestamp, gpsLatitude, gpsLongitude,
      mediaLatitude, mediaLongitude, mediaCapturedAt, postType, homeId,
    } = req.query;

    if (latitude == null || longitude == null) {
      return res.json({ eligible: false, readOnly: true, reason: 'Location required to check Place eligibility.' });
    }

    if (homeId) {
      // The same access POST / asks for. Without it the answer can't depend on the Home: it would say how far any Home
      // is from any point.
      const { hasAccess } = typeof homeId === 'string' && UUID_RE.test(homeId)
        ? await checkHomePermission(homeId, userId, 'home.view') : { hasAccess: false };
      if (!hasAccess) {
        return res.json({
          eligible: false, readOnly: true, reason: 'You do not have access to post from this home', basis: null, trustLevel: 'remote_viewer',
        });
      }
      const [homeCheck, sky] = await Promise.all([
        homePlaceCheck(homeId, parseFloat(latitude), parseFloat(longitude)),
        skyAreaFor(req.user, parseFloat(latitude), parseFloat(longitude)),
      ]);
      return res.json({
        eligible: homeCheck.eligible,
        readOnly: homeCheck.readOnly,
        reason: homeCheck.reason || null,
        basis: homeCheck.basis || null,
        trustLevel: homeCheck.eligible ? 'verified_resident' : 'remote_viewer',
        ...sky,
      });
    }

    const trustState = await computeTrustState(userId, parseFloat(latitude), parseFloat(longitude));
    const eligibility = canPostToPlace({
      trustLevel: trustState.level,
      gpsTimestamp: gpsTimestamp || null,
      gpsLatitude: gpsLatitude != null ? parseFloat(gpsLatitude) : null,
      gpsLongitude: gpsLongitude != null ? parseFloat(gpsLongitude) : null,
      targetLatitude: parseFloat(latitude),
      targetLongitude: parseFloat(longitude),
      mediaLocations: mediaLatitude != null && mediaLongitude != null
        ? [{ latitude: parseFloat(mediaLatitude), longitude: parseFloat(mediaLongitude), capturedAt: mediaCapturedAt || null }]
        : null,
      postType: typeof postType === 'string' ? postType : null,
    });

    res.json({
      eligible: eligibility.eligible,
      readOnly: eligibility.readOnly,
      reason: eligibility.reason || null,
      basis: eligibility.basis || null,
      trustLevel: trustState.level,
      ...(await skyAreaFor(req.user, parseFloat(latitude), parseFloat(longitude))),
    });
  } catch (err) {
    logger.error('Place eligibility check error', { error: err.message, userId: req.user.id });
    res.status(500).json({ error: 'Failed to check eligibility' });
  }
});

router.get('/identities', verifyToken, async (req, res) => {
  try {
    const all = await getPostingIdentities(req.user.id);
    // P2.4 / unified-IA §4.1 — the personal-zone composer never offers
    // persona. Strip it server-side so the picker can't even render the
    // option. The audience composer (P2.5) reads persona separately
    // from /api/personas/me, not this endpoint.
    const identities = (all || []).filter((i) => i && i.type !== 'persona');
    res.json({ identities });
  } catch (err) {
    logger.error('Identities fetch error', { error: err.message });
    res.status(500).json({ error: 'Failed to fetch identities' });
  }
});

// ============ SCOPED FEED ROUTES ============


/**
 * GET /api/posts/feed/home — Home feed (household private or neighborhood public)
 */
router.get('/feed/home', verifyToken, async (req, res) => {
  try {
    const userId = req.user.id;
    const { homeId, subTab = 'household', limit = 20, offset = 0, postType } = req.query;

    if (!homeId) {
      return res.status(400).json({ error: 'homeId is required' });
    }

    // Verify user has access to this home
    const { hasAccess } = await checkHomePermission(homeId, userId);
    if (!hasAccess) {
      return res.status(403).json({ error: 'You do not have access to this home' });
    }

    const audienceFilter = subTab === 'neighborhood' ? 'neighborhood' : 'household';
    const scopeAccess = await postScopeAccess(userId);
    let query = scopeAccess.query(supabaseAdmin
      .from('Post')
      .select(FEED_POST_SELECT))
      .eq('home_id', homeId)
      .eq('audience', audienceFilter)
      .is('archived_at', null)
      // Held and removed posts stay out of every feed (contract §5).
      .eq('moderation_state', 'live')
      .order('created_at', { ascending: false })
      .range(parseInt(offset), parseInt(offset) + parseInt(limit) - 1);

    if (postType) query = query.eq('post_type', postType);

    const { data: posts, error } = await query;
    if (error) {
      logger.error('Home feed error', { error: error.message, userId, homeId });
      return res.status(500).json({ error: 'Failed to fetch home feed' });
    }

    const serialized = await enrichFeedPosts(
      (posts || []).map(r => normalizeFeedPostRow(r, new Set(), new Set())),
      userId
    );

    res.json({
      posts: serialized,
      pagination: { limit: parseInt(limit), offset: parseInt(offset), hasMore: (posts || []).length >= parseInt(limit) },
    });
  } catch (err) {
    logger.error('Home feed error', { error: err.message, userId: req.user.id });
    res.status(500).json({ error: 'Failed to fetch home feed' });
  }
});

/**
 * GET /api/posts/feed/saved-place/:placeId — Nearby feed for a saved place
 * Delegates to feedService.getListFeed with the saved place's coordinates.
 */
router.get('/feed/saved-place/:placeId', verifyToken, async (req, res) => {
  try {
    const userId = req.user.id;
    const { placeId } = req.params;
    const { limit = 20, postType, radiusMiles } = req.query;

    // Verify saved place belongs to user
    const { data: place } = await supabaseAdmin
      .from('SavedPlace')
      .select('id, latitude, longitude, label')
      .eq('id', placeId)
      .eq('user_id', userId)
      .single();

    if (!place) {
      return res.status(404).json({ error: 'Saved place not found' });
    }

    const radiusMeters = radiusMiles
      ? Math.round(parseFloat(radiusMiles) * 1609.34)
      : 160934; // default ~100 miles

    const result = await feedService.getListFeed({
      userId,
      surface: 'place',
      latitude: place.latitude,
      longitude: place.longitude,
      radiusMeters,
      limit: Math.min(parseInt(limit) || 20, 50),
      postType: postType || null,
    });

    res.json({
      posts: result.posts,
      pagination: result.pagination,
    });
  } catch (err) {
    logger.error('Saved place feed error', { error: err.message, userId: req.user.id });
    res.status(500).json({ error: 'Failed to fetch saved place feed' });
  }
});

// ============ HIDE / MUTE / RESOLVE ============

/**
 * POST /api/posts/:id/hide — Hide a post for the current user
 */
router.post('/hide/:id', verifyToken, async (req, res) => {
  try {
    const { id: postId } = req.params;
    const userId = req.user.id;

    const { data: post, error: postError } = await supabaseAdmin.from('Post').select('id').eq('id', postId).maybeSingle();
    if (postError) throw postError;
    if (!post) return res.status(404).json({ error: 'Post not found' });

    const { error: hideError } = await supabaseAdmin
      .from('PostHide')
      .upsert({ user_id: userId, post_id: postId }, { onConflict: 'user_id,post_id', ignoreDuplicates: true });
    if (hideError) throw hideError;

    feedService.invalidateFilterCache(userId);
    res.json({ message: 'Post hidden' });
  } catch (err) {
    logger.error('Hide post error', { error: err.message });
    res.status(500).json({ error: 'Failed to hide post' });
  }
});

/**
 * DELETE /api/posts/hide/:id — Show a post this person hid again (the Undo on "Post hidden"). Repeating it changes nothing.
 */
router.delete('/hide/:id', verifyToken, async (req, res) => {
  try {
    const { id: postId } = req.params;
    const userId = req.user.id;
    if (!UUID_RE.test(String(postId))) return res.status(404).json({ error: 'Post not found' });

    const { error } = await supabaseAdmin.from('PostHide').delete().eq('user_id', userId).eq('post_id', postId);
    if (error) throw error;

    feedService.invalidateFilterCache(userId);
    res.json({ message: 'Post unhidden' });
  } catch (err) {
    logger.error('Unhide post error', { error: err.message });
    res.status(500).json({ error: 'Failed to unhide post' });
  }
});

/**
 * POST /api/posts/mute — Mute a user, business, or persona
 */
router.post('/mute', verifyToken, async (req, res) => {
  try {
    const { entityType, entityId } = req.body;
    const userId = req.user.id;

    if (!entityType || !entityId) {
      return res.status(400).json({ error: 'entityType and entityId are required' });
    }
    if (!['user', 'business', 'persona'].includes(entityType)) {
      return res.status(400).json({ error: 'entityType must be "user", "business", or "persona"' });
    }
    // A business post carries the business's id for everyone but its writer, and the web mutes a post's author as a
    // "user": muting a business account mutes the business (its posts), never the person who wrote one.
    // A made-up name's id rides where an account's would (the apps mute a post's author as a "user"): muting it hides
    // everything that account writes under any made-up name, and says nothing about their named posts.
    if (entityType === 'user' && await penName.present.isPenNameId(entityId)) {
      try {
        await penName.present.hide(userId, entityId);
      } catch (hideError) {
        if (!hideError.code) throw hideError;
        return res.status(hideError.status).json({ error: hideError.message, code: hideError.code });
      }
      feedService.invalidateFilterCache(userId);
      return res.json({ message: 'user muted successfully' });
    }
    let mutedType = entityType;
    if (entityType === 'user') {
      const { data: account } = await supabaseAdmin.from('User').select('account_type').eq('id', entityId).maybeSingle();
      if (account?.account_type === 'business') mutedType = 'business';
    }

    await ensurePostMute({
      userId,
      entityType: mutedType,
      entityId,
      surface: null,
    });

    feedService.invalidateFilterCache(userId);
    marketplaceService.invalidateFilterCache(userId);
    res.json({ message: `${mutedType} muted successfully` });
  } catch (err) {
    logger.error('Mute error', { error: err.message });
    res.status(500).json({ error: 'Failed to mute' });
  }
});

/**
 * GET /api/posts/mute — The people and businesses this person muted (`muted`), and the Pulse topics
 * and kinds of post they muted (`topic_mutes`; a Pulse topic everywhere or in one area, a kind of
 * post once for all its feeds), so Settings can list them and undo a mute (DELETE below). Personas
 * (a launch cut) aren't listed.
 */
router.get('/mute', verifyToken, async (req, res) => {
  try {
    const userId = req.user.id;
    const { data: rows, error } = await supabaseAdmin
      .from('PostMute')
      .select('muted_entity_type, muted_entity_id, area_id, surface, created_at')
      .eq('user_id', userId)
      .in('muted_entity_type', ['user', 'business', 'topic'])
      .order('created_at', { ascending: false });
    if (error) throw error;

    // A topic muted once per surface by older apps is one topic mute to undo.
    const topicMutes = new Map();
    for (const row of rows || []) {
      // The shipping feed mutes post categories through this same endpoint.
      // Include them so preferences can undo those mutes with the redesign off.
      // Around you's topic mutes (surface 'around_you', its Topics sheet) are not Pulse's to list.
      if (row.muted_entity_type !== 'topic' || row.surface === 'around_you'
        || (!isPulseTopic(row.muted_entity_id) && !POST_TYPES.includes(row.muted_entity_id))) continue;
      const areaId = isPulseTopic(row.muted_entity_id) ? row.area_id || null : null;
      const key = `${row.muted_entity_id}|${areaId || ''}`;
      if (!topicMutes.has(key)) {
        topicMutes.set(key, { topic: row.muted_entity_id, area_id: areaId, muted_at: row.created_at });
      }
    }
    // A person muted in Moments only ("Mute this person's Moments") is listed with surface 'moments', so Settings can
    // undo it; muted everywhere as well, they're listed once, as a mute of everything (surface null).
    const mutesByAccount = new Map();
    for (const row of rows || []) {
      if (row.muted_entity_type === 'topic') continue;
      const key = `${row.muted_entity_type}:${row.muted_entity_id}`;
      const surface = row.surface === 'moments' ? 'moments' : null;
      const listed = mutesByAccount.get(key);
      if (!listed) mutesByAccount.set(key, { ...row, surface });
      else if (surface === null) listed.surface = null;
    }
    const mutes = [...mutesByAccount.values()];

    const ids = [...new Set((mutes || []).map((m) => m.muted_entity_id))];
    let accounts = new Map();
    if (ids.length > 0) {
      const [{ data: users, error: usersError }, people] = await Promise.all([
        supabaseAdmin
          .from('User')
          .select('id, username, name, first_name, last_name, profile_picture_url')
          .in('id', ids),
        loadChatPeople(ids),
      ]);
      if (usersError) throw usersError;
      // Muted people go by the name their posts and comments show: a person by their Local Profile's name, handle and
      // photo, a business (or anyone without a Local Profile) by the account. loadChatPeople leaves everyone out when
      // its read fails; the list fails then rather than show the accounts' names.
      if ((users || []).some((u) => !people.has(String(u.id)))) throw new Error('Muted people could not be named');
      accounts = new Map((users || []).map((u) => [u.id, chatPersonRow(u, people)]));
    }

    // A mute of a deleted account has no one to show and no effect, so it isn't listed.
    const muted = (mutes || [])
      .filter((m) => accounts.has(m.muted_entity_id))
      .map((m) => {
        const account = accounts.get(m.muted_entity_id);
        const fullName = [account.first_name, account.last_name].filter(Boolean).join(' ');
        return {
          entity_type: m.muted_entity_type,
          entity_id: m.muted_entity_id,
          name: account.name || fullName || chosenUsernameOrNull(account.username) || 'Pantopus member',
          username: chosenUsernameOrNull(account.username),
          avatar_url: account.profile_picture_url || null,
          muted_at: m.created_at,
          surface: m.surface,
        };
      });
    // Muted made-up names, listed as the people they stand in for so today's Settings can undo them.
    const mutedPenNames = (await penName.present.hiddenList(userId)).filter((row) => !row.blocked).map((row) => ({
      entity_type: 'user',
      entity_id: row.id,
      name: row.name,
      username: null,
      avatar_url: row.avatar_url,
      muted_at: row.created_at,
      surface: null,
      made_up_name: true,
    }));
    res.json({ muted: [...muted, ...mutedPenNames], topic_mutes: [...topicMutes.values()] });
  } catch (err) {
    logger.error('List mutes error', { error: err.message });
    res.status(500).json({ error: 'Failed to load muted accounts' });
  }
});

/**
 * DELETE /api/posts/mute — Unmute a user, business, or persona, or (entityType 'topic') a Pulse topic
 * in the area given by areaId, or everywhere without it. Body or query string.
 */
router.delete('/mute', verifyToken, async (req, res) => {
  try {
    const { entityType, entityId, areaId } = req.body && Object.keys(req.body).length ? req.body : req.query;
    const userId = req.user.id;
    if (!entityType || !entityId) {
      return res.status(400).json({ error: 'entityType and entityId are required' });
    }

    if (entityType === 'user' && await penName.present.isPenNameId(entityId)) {
      await penName.present.unhide(userId, entityId);
      feedService.invalidateFilterCache(userId);
      return res.json({ message: 'Unmuted successfully' });
    }
    let query = supabaseAdmin
      .from('PostMute')
      .delete()
      .eq('user_id', userId)
      .eq('muted_entity_type', entityType)
      .eq('muted_entity_id', entityId);
    if (entityType === 'topic' && isPulseTopic(entityId)) {
      if (areaId != null && !UUID_RE.test(String(areaId))) {
        return res.status(400).json({ error: 'That area could not be found.' });
      }
      query = areaId == null ? query.is('area_id', null) : query.eq('area_id', areaId);
    }
    const { error } = await query;
    if (error) throw error;

    feedService.invalidateFilterCache(userId);
    marketplaceService.invalidateFilterCache(userId);
    res.json({ message: 'Unmuted successfully' });
  } catch (err) {
    logger.error('Unmute error', { error: err.message });
    res.status(500).json({ error: 'Failed to unmute' });
  }
});

/**
 * PATCH /api/posts/resolve/:id — Mark a question post as resolved
 */
router.patch('/resolve/:id', verifyToken, async (req, res) => {
  try {
    const { id: postId } = req.params;
    const userId = req.user.id;

    const { data: post } = await supabaseAdmin
      .from('Post')
      .select('id, user_id, post_type, resolved_at')
      .eq('id', postId)
      .single();

    if (!post) return res.status(404).json({ error: 'Post not found' });
    if (!await isWriter(post, userId, 'post', postId)) return res.status(403).json({ error: 'Only the post author can mark it as resolved' });
    if (post.post_type !== 'ask_local') return res.status(400).json({ error: 'Only questions can be marked as resolved' });
    if (post.resolved_at) return res.status(400).json({ error: 'This question is already resolved' });

    const now = new Date().toISOString();
    const { data: updated, error } = await supabaseAdmin
      .from('Post')
      // A solved Ask is an answered one (contract §4.1: state and resolution stay in step).
      .update({ resolved_at: now, state: 'solved', solved_at: now, resolution: 'answered' })
      .eq('id', postId)
      .select(`*, creator:user_id (${SAFE_CREATOR_SELECT})`)
      .single();

    if (error) {
      logger.error('Error resolving post', { error: error.message, postId });
      return res.status(500).json({ error: 'Failed to resolve post' });
    }

    res.json({ message: 'Question marked as resolved', post: await serializePostForViewer(updated, userId) });
  } catch (err) {
    logger.error('Resolve post error', { error: err.message });
    res.status(500).json({ error: 'Failed to resolve post' });
  }
});

/**
 * PATCH /api/posts/global-pin/:id — Toggle global pin on a post.
 * Global-pinned posts appear at the top of every user's feed,
 * regardless of surface, location, or social graph.
 * Only the post author can toggle this.
 */
router.patch('/global-pin/:id', verifyToken, async (req, res) => {
  try {
    const { id: postId } = req.params;
    const userId = req.user.id;

    const { data: post } = await supabaseAdmin
      .from('Post')
      .select('id, user_id, is_global_pin')
      .eq('id', postId)
      .single();

    if (!post) return res.status(404).json({ error: 'Post not found' });

    // Only this specific platform account can toggle global pins
    const GLOBAL_PIN_ALLOWED = '65103e9d-67b6-4528-ab89-75b78e74b6fb';
    if (userId !== GLOBAL_PIN_ALLOWED) {
      return res.status(403).json({ error: 'You do not have permission to toggle global pin' });
    }

    const newValue = !post.is_global_pin;

    const { data: updated, error } = await supabaseAdmin
      .from('Post')
      .update({ is_global_pin: newValue, is_pinned: newValue })
      .eq('id', postId)
      .select(`*, creator:user_id (${SAFE_CREATOR_SELECT})`)
      .single();

    if (error) {
      logger.error('Error toggling global pin', { error: error.message, postId });
      return res.status(500).json({ error: 'Failed to toggle global pin' });
    }

    res.json({ message: newValue ? 'Post globally pinned' : 'Global pin removed', post: await serializePostForViewer(updated, userId) });
  } catch (err) {
    logger.error('Global pin error', { error: err.message });
    res.status(500).json({ error: 'Failed to toggle global pin' });
  }
});

// ============ v1.1 FEED PREFERENCES ============

/**
 * GET /api/posts/feed-preferences — Get user's feed preference toggles
 */
router.get('/feed-preferences', verifyToken, async (req, res) => {
  try {
    const userId = req.user.id;
    const { data } = await supabaseAdmin
      .from('UserFeedPreference')
      .select('*')
      .eq('user_id', userId)
      .single();

    res.json({
      preferences: data || {
        user_id: userId,
        sports: {},
        hide_deals_place: false,
        hide_alerts_place: false,
        show_politics_connections: false,
        show_politics_place: false,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      },
    });
  } catch (err) {
    logger.error('Feed preferences fetch error', { error: err.message, userId: req.user.id });
    res.status(500).json({ error: 'Failed to fetch feed preferences' });
  }
});

/**
 * PUT /api/posts/feed-preferences — Update user's feed preference toggles
 */
router.put('/feed-preferences', verifyToken, async (req, res) => {
  try {
    const userId = req.user.id;
    if (req.body.expected_user_id && req.body.expected_user_id !== userId) {
      return res.status(409).json({ error: 'This card belongs to another signed-in account.' });
    }
    const {
      hideDealsPlace, hideAlertsPlace,
      showPoliticsConnections, showPoliticsPlace,
    } = req.body;

    // Only include fields that were explicitly provided to avoid
    // overwriting existing preferences with false defaults.
    const upsertData = {
      user_id: userId,
      updated_at: new Date().toISOString(),
    };
    if (hideDealsPlace !== undefined) upsertData.hide_deals_place = !!hideDealsPlace;
    if (hideAlertsPlace !== undefined) upsertData.hide_alerts_place = !!hideAlertsPlace;
    if (showPoliticsConnections !== undefined) upsertData.show_politics_connections = !!showPoliticsConnections;
    if (showPoliticsPlace !== undefined) upsertData.show_politics_place = !!showPoliticsPlace;

    let data, error;
    if (req.body.sports !== undefined) {
      const { isFeatureEnabled } = require('../services/featureFlagService');
      if (!await isFeatureEnabled('plans_sports', req.user)) return res.status(404).json({ error: 'Sports preferences are not available.' });
      const { mergeSports } = require('../services/plans/planTeams');
      // Compare-and-swap the JSON value. Concurrent partial saves must merge with
      // the latest choices, rather than overwrite a successful unrelated change.
      for (let attempt = 0; attempt < 5; attempt += 1) {
        const { data: existing, error: readError } = await supabaseAdmin.from('UserFeedPreference')
          .select('sports').eq('user_id', userId).maybeSingle();
        if (readError) throw new Error('Could not read sports preferences.');
        const current = existing?.sports || {};
        if (req.body.expected_sports !== undefined
          && !require('node:util').isDeepStrictEqual(current, req.body.expected_sports)) {
          return res.status(409).json({ error: 'Your teams changed. Reopen your teams or request a new card before saving.' });
        }
        try { upsertData.sports = mergeSports(current, req.body.sports); }
        catch (err) { return res.status(400).json({ error: err.message }); }
        const result = existing
          ? await supabaseAdmin.from('UserFeedPreference').update(upsertData)
            .eq('user_id', userId).eq('sports', JSON.stringify(current)).select().maybeSingle()
          : await supabaseAdmin.from('UserFeedPreference').insert(upsertData).select().single();
        // A competing first save created the row; read it and merge on the next attempt.
        if (!existing && result.error?.code === '23505') continue;
        ({ data, error } = result);
        if (data || error) break;
      }
      if (!data && !error) return res.status(409).json({ error: 'Your teams changed while saving. Try again.' });
    } else {
      ({ data, error } = await supabaseAdmin.from('UserFeedPreference')
        .upsert(upsertData, { onConflict: 'user_id' }).select().single());
    }

    if (error) {
      logger.error('Feed preferences update error', { error: error.message, userId });
      return res.status(500).json({ error: 'Failed to update feed preferences' });
    }

    // Invalidate cached filters so the feed immediately reflects the change
    feedService.invalidateFilterCache(userId);
    res.json({ message: 'Feed preferences updated', preferences: data });
  } catch (err) {
    logger.error('Feed preferences error', { error: err.message, userId: req.user.id });
    res.status(500).json({ error: 'Failed to update feed preferences' });
  }
});

/**
 * POST /api/posts/mute/topic — `{ topic, areaId? }` mutes a Pulse topic in one area, or everywhere
 * without areaId (contract §2.9). The older `{ postType, surface? }` mutes a kind of post, as before.
 */
router.post('/mute/topic', verifyToken, async (req, res) => {
  try {
    const userId = req.user.id;
    const { postType, surface, topic, areaId } = req.body;

    if (topic != null) {
      if (!isPulseTopic(topic)) return res.status(400).json({ error: 'Choose one of the Pulse topics to mute.' });
      if (areaId != null && !UUID_RE.test(String(areaId))) {
        return res.status(400).json({ error: 'That area could not be found.' });
      }
      await ensurePostMute({ userId, entityType: 'topic', entityId: topic, areaId: areaId || null });
      feedService.invalidateFilterCache(userId);
      return res.json({
        message: `${PULSE_TOPIC_NAMES[topic]} muted`,
        mute: { topic, area_id: areaId || null },
      });
    }

    if (!postType) return res.status(400).json({ error: 'postType is required' });
    if (surface != null && !FEED_SURFACES.includes(surface)) {
      return res.status(400).json({ error: 'surface must be one of place, connections, or personas' });
    }

    await ensurePostMute({
      userId,
      entityType: 'topic',
      entityId: postType,
      surface: surface || null,
      areaId: null,
    });

    feedService.invalidateFilterCache(userId);
    res.json({ message: `Muted ${postType}${surface ? ` on ${surface}` : ''}` });
  } catch (err) {
    if (err.code === '23503' && err.message?.includes('PostMute_area_id_fkey')) {
      return res.status(400).json({ error: 'That area could not be found.' });
    }
    logger.error('Topic mute error', { error: err.message, userId: req.user.id });
    res.status(500).json({ error: 'Failed to mute topic' });
  }
});

// ============ SINGLE POST + DETAILS ============

router.get('/:id', optionalAuth, async (req, res) => {
  try {
    const { id } = req.params;
    const userId = req.user?.id || null;

    // A signed-in reader gets more of the post than anyone else (READER_POST_FIELDS, and its author the whole row;
    // SIGNED_OUT_POST_FIELDS otherwise). A rejected token (expired, invalid or revoked) or the web's session flag
    // without its access cookie gets a 401, as verifyToken would, so the client refreshes and asks again instead of
    // showing them the signed-out view; a sign-in that couldn't be checked gets a retry.
    const staleWebSession = req.cookies?.pantopus_session === '1'
      && !req.cookies?.pantopus_access && !req.headers.authorization;
    if (!userId && (req.authRejected || staleWebSession)) {
      return res.status(401).json({ error: 'Invalid or expired token', code: 'SESSION_REFRESH_REQUIRED' });
    }
    if (!userId && req.authUnavailable) {
      return res.status(503).json({ error: 'Could not check your sign-in right now. Please try again.' });
    }

    // The reader's block list doesn't depend on the post, so it's read alongside it; the access check and the replies
    // use it. Until one does, a failed read waits (the catch only marks it handled), so a post that's missing or
    // hidden by moderation still answers 404 or 403. Signed out, there's nothing to read.
    const blocked = blockService.blockedUserIds(userId);
    blocked.catch(() => {});
    const { data: post, error } = await supabaseAdmin
      .from('Post')
      .select(`*, creator:user_id (${SAFE_CREATOR_SELECT}), home:home_id (id, address, city, state)`)
      .eq('id', id).single();

    // No row, or an id that isn't a UUID, is "not found"; a failed read is not.
    if (error && !['PGRST116', '22P02'].includes(error.code)) {
      logger.warn('Post read failed', { postId: id, errorCode: error.code });
      return res.status(503).json({ error: 'This post could not be loaded. Please try again.' });
    }
    if (!post) return res.status(404).json({ error: 'Post not found' });

    // A Moment for everyone nearby opens from its link too (founder, 2026-11-29), by the Moments rules
    // (momentStore.openMomentSignedOut), in this page's signed-out shape. Signed in, it opens in Moments.
    if (!userId && post.is_story === true) {
      const moment = await require('../services/moments/momentStore').openMomentSignedOut(id);
      if (!moment) return res.status(404).json({ error: 'Post not found' });
      return res.json({ post: signedOutMomentView(moment) });
    }

    const hasAccess = await canViewPost(post, userId, undefined, blocked);
    if (!hasAccess) return res.status(403).json({ error: 'You do not have access to this post' });

    // A made-up-name post stays inside the app: it has no public page.
    if (!userId && penName.isPenNameRow(post)) return res.status(404).json({ error: 'Post not found' });
    if (!userId) {
      await feedService.refreshSkyEverywhere();
      applyPostLocationPrivacy(post, null);
      return res.json({
        post: signedOutPostView(await serializePostForViewer({
          ...post,
          media_urls: normalizeMediaUrls(post.media_urls),
          media_live_urls: normalizeAlignedMediaUrls(post.media_live_urls),
        }, null)),
      });
    }

    // Now that the reader may see the post: the replies, their reaction, save and repost, each reaction emoji's count,
    // the matched businesses' state and the author's names don't depend on each other, so they're read together.
    const blockedIds = await blocked;
    const [commentRows, viewerRows, authorRows, reactionSummaries, , signalSummaries] = await Promise.all([
      readWholeThread(post, userId, blockedIds),
      Promise.all([
        supabaseAdmin.from('PostLike').select('id, reaction').eq('post_id', id).eq('user_id', userId).single(),
        supabaseAdmin.from('PostSave').select('id').eq('post_id', id).eq('user_id', userId).single(),
        supabaseAdmin.from('PostShare').select('id').eq('post_id', id).eq('user_id', userId).eq('share_type', 'repost').maybeSingle(),
      ]),
      loadIdentityAuthorRows([post]),
      loadReactionSummaries([post]),
      dropUnpublishedMatches([post]),
      // The five signals (Pulse, reinvented), only for a reader with the switch on.
      reinventedFor(userId).then((on) => (on ? loadSignalSummaries([post]) : null)),
    ]);
    const [{ data: userLike }, { data: userSave }, { data: userRepost }] = viewerRows;

    // Record unique authenticated views without letting repeated refreshes inflate counts.
    const userAgent = req.get('user-agent') || '';
    const isBot = BOT_UA_PATTERN.test(userAgent);
    const isOwner = !!userId && String(post.user_id) === String(userId);
    if (userId && !isOwner && !isBot) {
      supabaseAdmin
        .rpc('record_post_unique_view', { p_post_id: id, p_user_id: userId })
        .then(async ({ error: viewError }) => {
          if (viewError) {
            if (/function.*does not exist|relation.*does not exist|PostView/i.test(String(viewError.message || ''))) {
              logger.warn('PostView migration missing, falling back to simple increment');
              await supabaseAdmin.from('Post').update({ view_count: (post.view_count || 0) + 1 }).eq('id', id);
              return;
            }
            logger.warn('Post unique view tracking error', { error: viewError.message, postId: id, userId });
          }
        })
        .catch(err => logger.warn('post.view_count.error', { error: err.message, postId: id, userId }));
    }

    await feedService.refreshSkyEverywhere();
    applyPostLocationPrivacy(post, userId);
    const responsePost = await serializePostForViewer({
      ...post,
      // Whether its link opens for anyone (services/pulse/readAccess.js isPubliclyShareable), for the Share buttons.
      allow_external_share: isPubliclyShareable(post),
      ...photoBasisFields(post),
      media_urls: normalizeMediaUrls(post.media_urls),
      media_thumbnails: normalizeAlignedMediaUrls(post.media_thumbnails),
      media_live_urls: normalizeAlignedMediaUrls(post.media_live_urls),
      userHasLiked: !!userLike,
      userReaction: userLike ? shownReaction(userLike.reaction) : null,
      reactions: reactionSummaries.get(post.id) || [],
      userHasSaved: !!userSave,
      userHasReposted: !!userRepost,
      comments: commentRows,
      ...(signalSummaries ? {
        userSignal: userLike ? shownSignal(userLike.reaction) : null,
        signals: signalSummaries.get(post.id) || [],
      } : {}),
    }, userId, authorRows);

    // "Repost with your words": the post this one is about, as its card.
    const shownPost = post.quoted_post_id
      ? (await feedService.attachQuotedPosts([responsePost], userId))[0]
      : responsePost;
    res.json({
      // The author's menu offers Pin to profile / Unpin from profile (PRF SRV-3).
      post: isOwner ? { ...shownPost, profile_pinned: Boolean(post.profile_pinned_at) } : readerPostView(shownPost),
    });
  } catch (err) {
    logger.error('Post fetch error', { error: err.message, postId: req.params.id });
    res.status(500).json({ error: 'Failed to fetch post' });
  }
});

// A plan lives on its post (Plan.post_id cascades from Post), and only planActions.createPlan marks one, so the
// generic routes leave it alone: a delete would take the plan and every ask and invitation with it, unannounced;
// an edit would skip the plan's own change (the zone-correct times, "Still coming?", the notices); an archive
// would drop it from the Plans map. The plan's Change and Cancel (/api/plans/:id) tell everyone.
const isPlanPost = (post) => post?.post_metadata?.plan === true;
const PLAN_POST_REFUSAL = { error: "This is your plan's post. Open the plan to change or cancel it.", code: 'PLAN_POST' };

// A Moment (routes/moments.js) is nobody's to change and its author's to end only through DELETE /api/moments/:id: an
// edit here could move its pin or rename its place, and a delete here would leave its private files behind and skip a
// review's hold. The edit, delete, archive and restore routes answer its author as the read routes answer everyone
// (canReadPost).
const isMomentPost = (post) => post?.is_story === true;
const MOMENT_POST_REFUSAL = { error: 'You do not have access to this post' };

// True when an edit keeps at least one photo or video: the kept media (mediaUrls) by the types the edit sends, or by
// the post's own types for the media it keeps.
function keepsPhotoOrVideo(existing, updates) {
  const kept = updates.media_urls || [];
  const storedUrls = normalizeMediaUrls(existing.media_urls);
  const storedTypes = Array.isArray(existing.media_types) ? existing.media_types : [];
  return kept.some((url, index) => {
    const type = Array.isArray(updates.media_types) ? updates.media_types[index] : storedTypes[storedUrls.indexOf(url)];
    return ['image', 'video', 'live_photo'].includes(type);
  });
}

router.patch('/:id', verifyToken, validate(updatePostSchema), async (req, res) => {
  try {
    const { id } = req.params;
    const userId = req.user.id;

    const { data: existing } = await supabaseAdmin.from('Post')
      .select(`user_id, media_urls, media_types, media_thumbnails, media_live_urls, safety_alert_kind, post_metadata,
        post_type, title, content, topic, area_id, read_scope, latitude, longitude, location_precision,
        visibility, visibility_scope, radius_miles, event_date, event_end_date, audience, distribution_targets, post_as, home_id,
        is_story`)
      .eq('id', id).single();
    if (!existing) return res.status(404).json({ error: 'Post not found' });
    if (!await isWriter(existing, userId, 'post', id)) return res.status(403).json({ error: 'You can only edit your own posts' });
    // Under a made-up name only the words change (an edit form from before made-up names sends the whole post back:
    // its other fields are left as they are, so nothing can move the post to a home, a profile or another audience),
    // and the new words are read as the first ones were.
    if (existing.user_id === penName.SYSTEM_ACCOUNT_ID) {
      req.body = Object.fromEntries(Object.entries(req.body).filter(([key]) => ['content', 'title', 'tags'].includes(key)));
      const refusal = await penName.gate.wordsRefusal([req.body.title, req.body.content]);
      if (refusal) return res.status(refusal.status).json({ error: refusal.message, code: refusal.code });
    }
    if (isMomentPost(existing)) return res.status(403).json(MOMENT_POST_REFUSAL);
    if (isPlanPost(existing)) return res.status(409).json(PLAN_POST_REFUSAL);
    if (req.body.eventDate !== undefined || req.body.eventEndDate !== undefined) {
      const dateError = eventRangeError(
        req.body.eventDate !== undefined ? req.body.eventDate : existing.event_date,
        req.body.eventEndDate !== undefined ? req.body.eventEndDate : existing.event_end_date
      );
      if (dateError) return res.status(400).json({ error: dateError, code: 'INVALID_EVENT_DATES' });
    }
    // Only Pulse creates Share and Offer posts; an older post can't become one.
    if (!existing.read_scope && PULSE_ONLY_TYPES.includes(req.body.postType) && req.body.postType !== existing.post_type) {
      return res.status(400).json({ error: "A post's type can't be changed to this one.", code: 'PULSE_FIELD_LOCKED' });
    }
    if (req.user.accountType !== 'curator' && hasOutsideMedia(req.body, [normalizeMediaUrls(existing.media_urls),
      normalizeAlignedMediaUrls(existing.media_thumbnails), normalizeAlignedMediaUrls(existing.media_live_urls)])) {
      return res.status(400).json({ error: OUTSIDE_MEDIA_ERROR });
    }
    // A new Heads-up kind must be one this author may create. The edit forms send the posted
    // kind back, sometimes under its stored name; an unchanged kind is always fine.
    const kind = req.body.safetyAlertKind;
    if (kind && ![kind, toDbSafetyKind(kind)].includes(existing.safety_alert_kind)) {
      const refusal = alertKindRefusal(kind, req.user.accountType, existing.post_metadata?.source_url);
      if (refusal) return res.status(400).json({ error: refusal, code: 'ALERT_KIND_NOT_ALLOWED' });
    }

    const fieldMap = {
      content: 'content', title: 'title',
      mediaUrls: 'media_urls', mediaTypes: 'media_types', mediaThumbnails: 'media_thumbnails', mediaLiveUrls: 'media_live_urls',
      postType: 'post_type', postFormat: 'post_format',
      visibility: 'visibility', visibilityScope: 'visibility_scope',
      locationPrecision: 'location_precision',
      latitude: 'latitude', longitude: 'longitude',
      locationName: 'location_name', locationAddress: 'location_address',
      tags: 'tags',
      eventDate: 'event_date', eventEndDate: 'event_end_date', eventVenue: 'event_venue',
      safetyAlertKind: 'safety_alert_kind', safetyHappenedAt: 'safety_happened_at',
      safetyHappenedEnd: 'safety_happened_end', safetyBehaviorDescription: 'safety_behavior_description',
      dealExpiresAt: 'deal_expires_at', dealBusinessName: 'deal_business_name',
      lostFoundType: 'lost_found_type', lostFoundContactPref: 'lost_found_contact_pref',
      serviceCategory: 'service_category', radiusMiles: 'radius_miles',
    };
    const updates = { is_edited: true, edited_at: new Date().toISOString(), updated_at: new Date().toISOString() };
    for (const [camel, snake] of Object.entries(fieldMap)) {
      if (req.body[camel] !== undefined) updates[snake] = req.body[camel];
    }
    // Map frontend safety kinds to valid DB enum values
    if (updates.safety_alert_kind) {
      updates.safety_alert_kind = toDbSafetyKind(updates.safety_alert_kind);
    }
    // An edit carries no GPS fix and no photo places, so a Place post moved to a new point needs its author to live or
    // work there. A photo-placed post (location_basis) that moves, or keeps no photo or video, loses its exact pin and
    // its "Photo taken here": nothing says where it was taken any more. Only a photo's place makes a post exact.
    const isPlaceFeedPost = !existing.read_scope && (LOCAL_AUDIENCES.includes(existing.audience)
      || (Array.isArray(existing.distribution_targets) && existing.distribution_targets.includes('place')));
    const movedTo = ['latitude', 'longitude'].some((field) => updates[field] !== undefined
      && Number(updates[field]) !== Number(existing[field]))
      ? { latitude: updates.latitude !== undefined ? updates.latitude : existing.latitude,
        longitude: updates.longitude !== undefined ? updates.longitude : existing.longitude }
      : null;
    if (movedTo && isPlaceFeedPost && req.user.accountType !== 'curator') {
      if (movedTo.latitude == null || movedTo.longitude == null) {
        return res.status(400).json({ error: 'Place posts require a target location or a verified home address.' });
      }
      // A Home post stays in its Home's area, even where its author also lives or works.
      if (existing.post_as === 'home' && existing.home_id) {
        const homeCheck = await homePlaceCheck(existing.home_id, Number(movedTo.latitude), Number(movedTo.longitude));
        if (!homeCheck.eligible) return res.status(403).json({ error: homeCheck.reason });
      }
      const trust = await computeTrustState(userId, Number(movedTo.latitude), Number(movedTo.longitude));
      const eligibility = canPostToPlace({
        trustLevel: trust.level, targetLatitude: Number(movedTo.latitude), targetLongitude: Number(movedTo.longitude),
      });
      if (!eligibility.eligible) return res.status(403).json({ error: eligibility.reason });
    }
    if (updates.location_precision === 'exact_place' && existing.location_precision !== 'exact_place'
      && req.user.accountType !== 'curator') {
      delete updates.location_precision;
    }
    if (existing.post_metadata?.location_basis === 'photo'
      && (movedTo || (Array.isArray(updates.media_urls) && !keepsPhotoOrVideo(existing, updates)))) {
      const { location_basis: _basis, photo_taken_at: _takenAt, ...metadata } = existing.post_metadata;
      updates.post_metadata = metadata;
      if ((updates.location_precision ?? existing.location_precision) === 'exact_place') {
        updates.location_precision = 'approx_area';
      }
    }
    // The Sky (phase A, `sky_places` on for the author): a moved personal or Home place post follows the new-post rules
    // at its new place. An edit carries no photo places, so it can't keep an exact pin: it floats over the new point's
    // area and keeps only that area's point.
    const keptPrecision = updates.location_precision ?? existing.location_precision;
    if (movedTo && isPlaceFeedPost && req.user.accountType !== 'curator'
      && ['personal', 'home'].includes(existing.post_as || 'personal')
      && !['neighborhood_only', 'none'].includes(keptPrecision) && await skyPlaces.skyOn(req.user)) {
      const floating = await skyPlaces.floatingFields(Number(movedTo.latitude), Number(movedTo.longitude));
      if (floating) {
        Object.assign(updates, floating.fields);
        updates.post_metadata = { ...(updates.post_metadata || existing.post_metadata || {}), ...floating.metadata };
        if (updates.location_name !== undefined) {
          const label = feedService.placeLabelForOthers({ post_as: existing.post_as, location_name: updates.location_name });
          updates.location_name = label
            || await require('../services/moments/momentPlace').townAt(floating.area.latitude, floating.area.longitude);
        }
      }
    }
    // A Pulse post keeps its type, place, audience and window; new text is checked again.
    if (existing.read_scope) {
      const edit = await pulseCompose.prepareEdit({ userId, existing, body: req.body, updates });
      if (edit.refusal) return res.status(edit.refusal.status).json(edit.refusal.body);
    }
    // New words mention who they mention now.
    if (updates.content !== undefined || updates.title !== undefined) {
      const mentionedBusinesses = await businessPulseReplies.mentionedBusinessIds(
        updates.title !== undefined ? updates.title : existing.title,
        updates.content !== undefined ? updates.content : existing.content,
      );
      const { mentioned_business_ids: before = [], ...metadata } = updates.post_metadata || existing.post_metadata || {};
      if (mentionedBusinesses.length || before.length) {
        updates.post_metadata = { ...metadata, ...(mentionedBusinesses.length ? { mentioned_business_ids: mentionedBusinesses } : {}) };
      }
    }

    const { data: post, error } = await supabaseAdmin
      .from('Post').update(updates).eq('id', id)
      .select(`*, creator:user_id (${SAFE_CREATOR_SELECT}), home:home_id (id, address, city)`).single();

    if (error) { logger.error('Error updating post', { error: error.message, postId: id }); return res.status(500).json({ error: 'Failed to update post' }); }
    // A Studio post's kept part follows the edit: its home rule when the post moved, its dots and cards when the
    // picture they were on is gone. The edit stands if this fails.
    // eslint-disable-next-line global-require
    await require('../services/pulse/postStudio').afterEdit({ userId: existing.user_id, before: existing, post })
      .catch((studioError) => logger.warn('posts.studio_after_edit_failed', { postId: id, error: studioError.message }));
    const responsePost = await serializePostForViewer({
      ...post,
      media_urls: normalizeMediaUrls(post.media_urls),
      media_thumbnails: normalizeAlignedMediaUrls(post.media_thumbnails),
      media_live_urls: normalizeAlignedMediaUrls(post.media_live_urls),
    }, userId);
    res.json({
      message: 'Post updated successfully',
      post: responsePost,
    });
  } catch (err) {
    logger.error('Post update error', { error: err.message, postId: req.params.id });
    res.status(500).json({ error: 'Failed to update post' });
  }
});

router.delete('/:id', verifyToken, async (req, res) => {
  try {
    const { id } = req.params;
    const userId = req.user.id;
    const { data: existing, error: lookupError } = await supabaseAdmin.from('Post')
      .select('user_id, media_urls, media_thumbnails, media_live_urls, post_metadata, is_story').eq('id', id).maybeSingle();
    if (lookupError) return res.status(500).json({ error: 'Failed to delete post' });
    // A lost successful reply must not make the desired absence unrecoverable.
    if (!existing) return res.json({ message: 'Post deleted successfully' });
    if (!await isWriter(existing, userId, 'post', id)) return res.status(403).json({ error: 'You can only delete your own posts' });
    if (isMomentPost(existing)) return res.status(403).json(MOMENT_POST_REFUSAL);
    if (isPlanPost(existing)) return res.status(409).json(PLAN_POST_REFUSAL);

    const keys = new Set();
    // This post's own uploads (POST /api/upload/post-media) sit in posts/<post>/, or in posts/<post>/<writer>/ when
    // uploaded before their keys stopped naming the writer.
    const folders = [`posts/${id}/${existing.user_id}/`, `posts/${id}/`];
    const ownFolder = (key) => folders.find((folder) => key.startsWith(folder) && !key.slice(folder.length).includes('/'));
    const storage = s3.getPublicUrl('');
    for (const urls of [existing.media_urls, existing.media_thumbnails, existing.media_live_urls]) {
      if (urls != null && !Array.isArray(urls)) {
        return res.status(503).json({ error: 'Post media could not be checked. Please retry.' });
      }
      for (const url of urls || []) {
        // External/shared references do not authorize deleting another object's bytes.
        const folder = typeof url === 'string' && url.startsWith(storage) ? ownFolder(url.slice(storage.length)) : null;
        if (!folder) continue;
        const name = url.slice(storage.length + folder.length);
        // A Live Photo's clip is media_<hash>_live.<ext>.
        if (!/^(?:\d+_[a-f0-9]{16}|media_[a-f0-9]{64})(?:_(?:thumb|card|detail|full|live))?\.[a-z0-9]+$/.test(name)) {
          return res.status(503).json({ error: 'Post media storage could not be verified. Please retry.' });
        }
        const key = folder + name;
        keys.add(key);
        // Photos, a Live Photo's still among them, have resized copies; PDFs and videos never do. Tell them apart by
        // the key's extension: a post edit can rewrite media_types.
        if (!/_(?:thumb|card|detail|full|live)\.[a-z0-9]+$/.test(name) && !/\.(?:pdf|mp4|mov|avi|webm)$/.test(name)) {
          for (const variant of require('../services/marketplace/imageResizeService').getImageVariantKeys(key)) {
            keys.add(variant);
          }
        }
      }
    }
    // Post deletion also cascades comment attachments; retain their keys first.
    for (let offset = 0; ; offset += 1000) {
      const { data: files, error: fileError } = await supabaseAdmin.from('File')
        .select('id, comment_id, user_id, file_path').eq('post_id', id).order('id').range(offset, offset + 999);
      if (fileError || !Array.isArray(files)) {
        return res.status(503).json({ error: 'Post attachments could not be checked. Please retry.' });
      }
      for (const file of files) {
        const filePrefix = file.comment_id ? `comments/${file.comment_id}/${file.user_id}/`
          : typeof file.file_path === 'string' && ownFolder(file.file_path);
        if (typeof file.file_path !== 'string' || !filePrefix || !file.file_path.startsWith(filePrefix)
          || file.file_path.slice(filePrefix.length).includes('/') || file.file_path.includes('..')) {
          return res.status(503).json({ error: 'Post attachment storage could not be verified. Please retry.' });
        }
        keys.add(file.file_path);
      }
      if (files.length < 1000) break;
    }
    for (const key of keys) {
      if (!await s3.deleteFromS3(key)) {
        return res.status(503).json({ error: 'Post media could not be removed. Please retry.' });
      }
    }
    // Whoever saved it keeps a line that it isn't available any more; its writer doesn't need one.
    await supabaseAdmin.from('PostSave').delete().eq('post_id', id).eq('user_id', userId);
    const { error } = await supabaseAdmin.from('Post').delete().eq('id', id).eq('user_id', existing.user_id);
    if (error) { logger.error('Error deleting post', { error: error.message, postId: id }); return res.status(500).json({ error: 'Failed to delete post' }); }
    // The record of who wrote a made-up-name post goes with it.
    if (existing.user_id === penName.SYSTEM_ACCOUNT_ID) await penName.owner.unseal({ kind: 'post', contentId: id, ownerId: userId });
    res.json({ message: 'Post deleted successfully' });
  } catch (err) {
    logger.error('Post delete error', { error: err.message, postId: req.params.id });
    res.status(500).json({ error: 'Failed to delete post' });
  }
});

router.post('/:id/archive', verifyToken, async (req, res) => {
  try {
    const { id } = req.params;
    const userId = req.user.id;
    const { data: existing } = await supabaseAdmin.from('Post').select('user_id, post_metadata, is_story').eq('id', id).single();
    if (!existing) return res.status(404).json({ error: 'Post not found' });
    if (!await isWriter(existing, userId, 'post', id)) return res.status(403).json({ error: 'You can only archive your own posts' });
    if (isMomentPost(existing)) return res.status(403).json(MOMENT_POST_REFUSAL);
    if (isPlanPost(existing)) return res.status(409).json(PLAN_POST_REFUSAL);

    const archivedAt = new Date().toISOString();
    const { error } = await supabaseAdmin
      .from('Post')
      .update({ archived_at: archivedAt, updated_at: archivedAt })
      .eq('id', id);
    if (error) {
      logger.error('Error archiving post', { error: error.message, postId: id });
      return res.status(500).json({ error: 'Failed to archive post' });
    }
    res.json({ archived: true, archived_at: archivedAt });
  } catch (err) {
    logger.error('Post archive error', { error: err.message, postId: req.params.id });
    res.status(500).json({ error: 'Failed to archive post' });
  }
});

router.post('/:id/unarchive', verifyToken, async (req, res) => {
  try {
    const { id } = req.params;
    const userId = req.user.id;
    const { data: existing } = await supabaseAdmin
      .from('Post').select('user_id, archive_reason, post_type, resolution, is_story').eq('id', id).single();
    if (!existing) return res.status(404).json({ error: 'Post not found' });
    if (!await isWriter(existing, userId, 'post', id)) return res.status(403).json({ error: 'You can only restore your own posts' });
    if (isMomentPost(existing)) return res.status(403).json(MOMENT_POST_REFUSAL);
    if (existing.archive_reason === 'moderation') {
      return res.status(403).json({ error: 'This post was removed for breaking the community guidelines.', code: 'POST_REMOVED' });
    }

    const updatedAt = new Date().toISOString();
    const restored = { archived_at: null, updated_at: updatedAt };
    if (['expired', 'resolved'].includes(existing.archive_reason)) {
      // A post that ended by time, or an Ask its author closed, comes back for one more of its type's
      // windows from now, open again unless it ended its own way (contract §5); otherwise the next
      // job run would end it. A kind that stays comes back with no end time and stays.
      restored.is_archived = false;
      if (pulseLifecycle.staysUp(existing.post_type)) {
        restored.expires_at = null;
      } else {
        const days = await pulseLifecycle.windowDays(existing.post_type);
        restored.expires_at = new Date(Date.now() + days * pulseLifecycle.DAY_MS).toISOString();
      }
      if (pulseLifecycle.TIMED_OUT_RESOLUTIONS.includes(existing.resolution)) {
        Object.assign(restored, { state: 'open', resolution: null });
      }
    }
    const { error } = await supabaseAdmin
      .from('Post')
      .update(restored)
      .eq('id', id);
    if (error) {
      logger.error('Error unarchiving post', { error: error.message, postId: id });
      return res.status(500).json({ error: 'Failed to restore post' });
    }
    res.json({ archived: false, archived_at: null });
  } catch (err) {
    logger.error('Post unarchive error', { error: err.message, postId: req.params.id });
    res.status(500).json({ error: 'Failed to restore post' });
  }
});

// ============ PROFILE PINS (PRF CONTRACT.md SRV-3) ============
// A person pins up to three of their own posts to the top of their profile (GET /user/:userId/pinned shows them).
// Post.profile_pinned_at, never is_pinned, which is the platform's feed-wide pin (PATCH /global-pin/:id).

const PROFILE_PIN_LIMIT = 3;
const PROFILE_PIN_LIMIT_REPLY = { error: 'You can pin up to 3 posts. Unpin one first.', code: 'PROFILE_PIN_LIMIT' };
const PROFILE_PIN_POST_SELECT = 'id, user_id, archived_at, archive_reason, moderation_state, show_on_profile, profile_visibility_scope, post_as, profile_pinned_at, is_story';

// The post when it's the viewer's own, or the reply that refuses it.
async function ownPostForProfilePin(postId, userId) {
  if (!UUID_RE.test(String(postId))) return { reply: [404, { error: 'Post not found' }] };
  const { data: post, error } = await supabaseAdmin.from('Post').select(PROFILE_PIN_POST_SELECT).eq('id', postId).maybeSingle();
  if (error) throw error;
  if (!post) return { reply: [404, { error: 'Post not found' }] };
  if (post.user_id !== userId) {
    return { reply: [403, { error: 'You can only pin your own posts.', code: 'PROFILE_PIN_NOT_YOURS' }] };
  }
  if (isMomentPost(post)) return { reply: [403, MOMENT_POST_REFUSAL] };
  return { post };
}

// Your pins on posts that still show (archived ones drop off the profile and free their place), oldest first.
async function profilePins(userId) {
  const { data, error } = await supabaseAdmin.from('Post').select('id, profile_pinned_at')
    .eq('user_id', userId).not('profile_pinned_at', 'is', null).is('archived_at', null)
    .order('profile_pinned_at', { ascending: true }).order('id', { ascending: true });
  if (error) throw error;
  return data || [];
}

router.post('/:id/profile-pin', verifyToken, async (req, res) => {
  try {
    const userId = req.user.id;
    const { post, reply } = await ownPostForProfilePin(req.params.id, userId);
    if (reply) return res.status(reply[0]).json(reply[1]);
    // Only a post the profile shows: not archived or removed, not hidden from the profile, not written for a business.
    if (post.archived_at || post.archive_reason === 'moderation' || post.moderation_state === 'removed'
        || post.show_on_profile === false || post.profile_visibility_scope === 'hidden' || post.post_as === 'business') {
      return res.status(409).json({ error: 'This post isn\'t on your profile, so it can\'t be pinned there.', code: 'PROFILE_PIN_NOT_ON_PROFILE' });
    }
    if (post.profile_pinned_at) return res.json({ post_id: post.id, profile_pinned: true, profile_pinned_at: post.profile_pinned_at });
    if ((await profilePins(userId)).length >= PROFILE_PIN_LIMIT) return res.status(409).json(PROFILE_PIN_LIMIT_REPLY);

    const pinnedAt = new Date().toISOString();
    const { error } = await supabaseAdmin.from('Post').update({ profile_pinned_at: pinnedAt })
      .eq('id', post.id).eq('user_id', userId).is('profile_pinned_at', null);
    if (error) throw error;
    // Two pins at once can pass the check above together: the three earliest stay, and a later one is taken back.
    const pins = await profilePins(userId);
    if (!pins.slice(0, PROFILE_PIN_LIMIT).some((pin) => pin.id === post.id)) {
      await supabaseAdmin.from('Post').update({ profile_pinned_at: null }).eq('id', post.id).eq('profile_pinned_at', pinnedAt);
      return res.status(409).json(PROFILE_PIN_LIMIT_REPLY);
    }
    const mine = pins.find((pin) => pin.id === post.id);
    res.json({ post_id: post.id, profile_pinned: true, profile_pinned_at: mine?.profile_pinned_at || pinnedAt });
  } catch (err) {
    logger.error('Profile pin error', { error: err.message, postId: req.params.id });
    res.status(500).json({ error: 'Failed to pin the post' });
  }
});

router.delete('/:id/profile-pin', verifyToken, async (req, res) => {
  try {
    const userId = req.user.id;
    const { post, reply } = await ownPostForProfilePin(req.params.id, userId);
    if (reply) return res.status(reply[0]).json(reply[1]);
    if (post.profile_pinned_at) {
      const { error } = await supabaseAdmin.from('Post').update({ profile_pinned_at: null }).eq('id', post.id).eq('user_id', userId);
      if (error) throw error;
    }
    res.json({ post_id: post.id, profile_pinned: false });
  } catch (err) {
    logger.error('Profile unpin error', { error: err.message, postId: req.params.id });
    res.status(500).json({ error: 'Failed to unpin the post' });
  }
});

// ============ MATCHED BUSINESSES (ORGANIC) ============

router.get('/:id/matched-businesses', verifyToken, async (req, res) => {
  try {
    const { id: postId } = req.params;

    // 1. Fetch post to get matched_business_ids + service_category (only a post this viewer can see)
    const post = await requireVisiblePost({
      postId,
      userId: req.user.id,
      res,
      select: `${POST_VISIBILITY_SELECT},service_category,matched_business_ids,matched_businesses_cache,created_at`,
    });
    if (!post) return;
    await dropUnpublishedMatches([post]);

    // No service_category → no matches possible
    if (!post.service_category) {
      return res.json({ businesses: [], cached: false });
    }

    // Suppress for posts older than 30 days
    const postAgeDays = (Date.now() - new Date(post.created_at).getTime()) / (1000 * 60 * 60 * 24);
    if (postAgeDays > 30) {
      return res.json({ businesses: [], cached: false, expired: true });
    }

    const ids = post.matched_business_ids || [];
    if (ids.length === 0) {
      return res.json({ businesses: [], cached: false });
    }

    // 2. Check if caller wants fast cached response
    const useCached = req.query.cached === 'true';
    if (useCached && post.matched_businesses_cache && post.matched_businesses_cache.length > 0) {
      // Only the author keeps the snapshot's distances (measured from the stored point).
      await feedService.refreshSkyEverywhere();
      applyPostLocationPrivacy(post, req.user.id);
      return res.json({ businesses: post.matched_businesses_cache, cached: true });
    }

    // 3. Hydrate live data for matched IDs: published BusinessProfile rows
    // (keyed by business_user_id) plus the business account's public fields.
    // Rating, review and completed-gig counts live on the User row. The
    // service client is needed to read those User fields, as the public
    // business page does; only published profiles are returned.
    const { data: profiles, error: profileErr } = await supabaseAdmin
      .from('BusinessProfile')
      .select(`
        business_user_id,
        categories,
        is_published,
        user:business_user_id (
          id, username, name, first_name, last_name,
          profile_picture_url, average_rating, review_count, gigs_completed
        )
      `)
      .in('business_user_id', ids)
      .eq('is_published', true);

    if (profileErr) {
      logger.error('Error fetching matched businesses', { error: profileErr.message, postId });
      return res.status(500).json({ error: 'Failed to fetch matched businesses' });
    }

    // 4. Keep profiles whose business account still exists
    const validProfiles = (profiles || []).filter((p) => p.user);

    // 5. Build response preserving ranked order from matched_business_ids
    const profileMap = {};
    validProfiles.forEach((p) => { profileMap[p.business_user_id] = p; });

    const businesses = ids
      .filter((uid) => profileMap[uid])
      .slice(0, 5)
      .map((uid) => {
        const p = profileMap[uid];
        const u = p.user;
        return {
          business_user_id: uid,
          username: u.username,
          name: u.name || [u.first_name, u.last_name].filter(Boolean).join(' ') || u.username,
          profile_picture_url: u.profile_picture_url || null,
          categories: p.categories || [],
          average_rating: u.average_rating != null ? parseFloat(u.average_rating) : null,
          review_count: parseInt(u.review_count, 10) || 0,
          completed_gigs: parseInt(u.gigs_completed, 10) || 0,
          is_open_now: null, // Would require business_hours parsing; cache has this
        };
      });

    // The ranked IDs follow distance from the stored point, so only the author gets that order.
    res.json({
      businesses: post.user_id === req.user.id ? businesses : sortMatchedBusinessesByRating(businesses),
      cached: false,
    });
  } catch (err) {
    logger.error('Matched businesses fetch error', { error: err.message, postId: req.params.id });
    res.status(500).json({ error: 'Failed to fetch matched businesses' });
  }
});

router.post('/:id/like', verifyToken, async (req, res) => {
  try {
    const { id } = req.params;
    const userId = req.user.id;
    // `reaction` sets the viewer's emoji (utils/postReaction.js) or, as null, takes it away. An emoji the apps don't
    // offer is refused before anything is read. `signal` (Pulse, reinvented: one of the five signals, or null) does the
    // same for a viewer with the switch on; with it off, the Studio-only answer (403 PULSE_REINVENTED_OFF), so the app
    // goes back to today's screens. Today's apps never send it.
    const sentSignal = Boolean(req.body) && Object.prototype.hasOwnProperty.call(req.body, 'signal');
    const bySignal = sentSignal && await reinventedFor(userId);
    if (sentSignal && !bySignal) {
      const { REINVENTED_OFF } = require('../services/moments/momentStore');
      return res.status(REINVENTED_OFF.status).json({ error: REINVENTED_OFF.message, code: REINVENTED_OFF.code });
    }
    const setsReaction = bySignal || (Boolean(req.body) && Object.prototype.hasOwnProperty.call(req.body, 'reaction'));
    const sent = bySignal ? req.body.signal : req.body?.reaction;
    const reaction = setsReaction && sent !== null ? (bySignal ? normalizePostSignal(sent) : normalizePostReaction(sent)) : null;
    if (setsReaction && sent !== null && !reaction) {
      return res.status(400).json({ error: bySignal ? 'Choose one of the signals offered.' : 'Choose one of the reactions offered.', code: 'INVALID_REACTION' });
    }
    const post = await requireVisiblePost({ postId: id, userId, res, select: `${POST_REFS_SELECT},post_type` });
    if (!post) return;

    // A client that sends the state it wants gets that state, so a request re-sent after its reply was lost changes
    // nothing instead of flipping the like back. Without it the legacy toggle runs (older app installs); a like from
    // either has no emoji and shows as 👍.
    const wantsLiked = typeof req.body?.liked === 'boolean' ? req.body.liked : null;
    const { data, error } = setsReaction
      ? await supabaseAdmin.rpc('set_post_reaction', { p_post_id: id, p_user_id: userId, p_reaction: reaction })
      : wantsLiked === null
        ? await supabaseAdmin.rpc('toggle_post_like', { p_post_id: id, p_user_id: userId })
        : await supabaseAdmin.rpc('set_post_like', { p_post_id: id, p_user_id: userId, p_liked: wantsLiked });
    if (error) { logger.error('Error toggling like', { error: error.message, postId: id }); return res.status(500).json({ error: 'Failed to toggle like' }); }

    // Notify post owner when someone starts reacting (not on taking it away or switching emoji, not on own post, not
    // on a repeated request), in the words the apps use ("Ben reacted ❤️ to your post", "Ben is going to your event").
    const started = setsReaction ? data.added === true : data.liked && data.changed !== false;
    if (started && post.user_id !== userId) {
      // An author whose switch is off sees emoji on the post, so the notice says the emoji too.
      Promise.all([getUserDisplayName(userId, post.user_id), reinventedFor(post.user_id).catch(() => false)]).then(([name, signals]) => {
        const { link, extraMeta } = postEngagementNotificationLink(post, id);
        const { title, icon } = reactionNotice(post.post_type, name, reaction, { signals });
        notificationService.createNotification({
          userId: post.user_id,
          type: 'post_liked',
          title,
          icon,
          link,
          metadata: { post_id: id, user_id: userId, ...extraMeta },
          // Once per person per post: unliking and liking again doesn't notify the owner again.
          idempotencyKey: `post-liked:${id}:${userId}`,
        });
      }).catch(err => {
        logger.warn('Like notification failed (non-blocking)', { error: err.message, postId: id });
      });
    }

    if (!setsReaction) {
      return res.json({ message: data.liked ? 'Post liked' : 'Post unliked', liked: data.liked, likeCount: data.likeCount });
    }
    // Each emoji's count after this change, so the apps show it at once. A failed read leaves `reactions` out and the
    // apps keep what they showed; the next read of the post has it.
    const summaries = await loadReactionSummaries([{ id, like_count: data.likeCount }]);
    // With the new Pulse on for this person the answer says the signal and the signals' counts too, whichever way the
    // reaction was sent (as a Moment's reaction answers): sent as an emoji, it left them out, and the app's signal
    // counts stayed as they were until the post was read again.
    if (bySignal || await reinventedFor(userId)) {
      // `reaction` and `reactions` stay emoji, as every other answer says them; `signal` and `signals` beside them.
      const signalCounts = await loadSignalSummaries([{ id, like_count: data.likeCount }]);
      return res.json({
        message: reaction ? 'Reaction saved' : 'Reaction removed',
        liked: Boolean(reaction),
        likeCount: data.likeCount,
        reaction: reaction && shownReaction(reaction),
        ...(summaries.has(id) || data.likeCount === 0 ? { reactions: summaries.get(id) || [] } : {}),
        signal: reaction && shownSignal(reaction),
        ...(signalCounts.has(id) || data.likeCount === 0 ? { signals: signalCounts.get(id) || [] } : {}),
      });
    }
    res.json({
      message: reaction ? 'Reaction saved' : 'Reaction removed',
      liked: Boolean(reaction),
      likeCount: data.likeCount,
      reaction,
      ...(summaries.has(id) || data.likeCount === 0 ? { reactions: summaries.get(id) || [] } : {}),
    });
  } catch (err) {
    logger.error('Like toggle error', { error: err.message, postId: req.params.id });
    res.status(500).json({ error: 'Failed to toggle like' });
  }
});

router.get('/:id/likes', verifyToken, async (req, res) => {
  try {
    const { id } = req.params;
    const userId = req.user.id;
    const { limit = 50, offset = 0 } = req.query;
    const post = await requireVisiblePost({ postId: id, userId, res });
    if (!post) return;

    // Blocks hide people from each other in both directions, as they do for posts and messages.
    const blocked = [...await blockService.blockedUserIds(userId)];
    let likesQuery = supabaseAdmin.from('PostLike')
      .select(`id, created_at, user:user_id (${SAFE_CREATOR_SELECT})`)
      .eq('post_id', id);
    if (blocked.length) likesQuery = likesQuery.not('user_id', 'in', `(${blocked.join(',')})`);
    const { data: likes, error } = await likesQuery.order('created_at', { ascending: false })
      .range(parseInt(offset), parseInt(offset) + parseInt(limit) - 1);
    if (error) { logger.error('Error fetching likes', { error: error.message, postId: id }); return res.status(500).json({ error: 'Failed to fetch likes' }); }
    // SAFE_CREATOR_SELECT carries no name: on a neighbor's post, likers show the name they show neighbors (a made-up
    // username never stands in). A persona post's likers keep the audience-side firewall.
    const names = post.identity_context_type === 'persona' ? new Map()
      : await localDisplayNames((likes || []).map((like) => like.user?.id)).catch(() => new Map());
    const named = (likes || []).map((like) => (like.user && names.has(String(like.user.id))
      ? { ...like, user: { ...like.user, display_name: names.get(String(like.user.id)) } } : like));
    res.json({ likes: named.map(serializeLikeForViewer), pagination: { limit: parseInt(limit), offset: parseInt(offset) } });
  } catch (err) {
    logger.error('Likes fetch error', { error: err.message, postId: req.params.id });
    res.status(500).json({ error: 'Failed to fetch likes' });
  }
});

// ============ COMMENTS ============

router.get('/:id/business-reply-options', verifyToken, async (req, res) => {
  try {
    const { id: postId } = req.params;
    const userId = req.user.id;
    const post = await requireVisiblePost({
      postId,
      userId,
      res,
      select: POST_BUSINESS_REPLY_SELECT,
    });
    if (!post) return;
    const options = await businessPulseReplies.getEligibleBusinessesForPost(post, userId);
    res.json({ options });
  } catch (err) {
    logger.error('Business reply options error', { error: err.message, postId: req.params.id });
    res.status(500).json({ error: 'Failed to load business reply options' });
  }
});

router.post('/:id/comments', verifyToken, validate(createCommentSchema), async (req, res) => {
  try {
    const { id: postId } = req.params;
    const { comment, parentCommentId, clientRequestId, postAs, businessId, attachment } = req.body;
    const userId = req.user.id;
    const isBusinessReply = postAs === 'business';
    const post = await requireVisiblePost({
      postId,
      userId,
      res,
      select: isBusinessReply ? POST_BUSINESS_REPLY_SELECT : POST_REFS_SELECT,
    });
    if (!post) return;

    if (isBusinessReply) {
      if (!businessId) {
        return res.status(400).json({ error: 'Choose which business is replying.', code: 'BUSINESS_ID_REQUIRED' });
      }
      let parent = null;
      if (parentCommentId) {
        ({ data: parent } = await supabaseAdmin.from('PostComment')
          .select('id, post_id, user_id, moderation_state, identity_context_type')
          .eq('id', parentCommentId).eq('is_deleted', false).maybeSingle());
        if (!parent || parent.post_id !== postId || !canReadReply(parent, userId)) {
          return res.status(400).json({ error: 'Invalid parent comment' });
        }
      }

      const result = await businessPulseReplies.createBusinessReply({
        post,
        parentComment: parent,
        actorUserId: userId,
        businessId,
        comment,
        attachment: attachment || null,
        clientRequestId: clientRequestId || null,
      });

      if (!result.ok) {
        return res.status(result.status).json({
          error: result.error,
          code: result.code,
          ...(result.used !== undefined ? { used: result.used, limit: result.limit } : {}),
          ...(result.resets_at !== undefined ? { resets_at: result.resets_at } : {}),
        });
      }

      const newComment = result.comment;
      const businessName = result.business.name || 'A local business';
      const normalizedComment = newComment.comment || '';
      const previewBody = normalizedComment.length > 100 ? `${normalizedComment.substring(0, 100)}…` : normalizedComment;

      if (!result.idempotent) {
        const aroundYouThread = require('../services/aroundYou/threadNotices');
        const aroundYouStory = aroundYouThread.isAroundYouPost(post);
        if (aroundYouStory) {
          aroundYouThread.replyCreated({
            post, reply: newComment, replierName: businessName, skipUserIds: [parent?.user_id],
          }).catch(err => {
            logger.warn('Around you thread notice failed (non-blocking)', { error: err.message, postId });
          });
        }

        if (post.user_id !== businessId && !aroundYouStory) {
          blockService.isBlocked(businessId, post.user_id).then((blocked) => (blocked ? null : notificationService.createNotification({
            userId: post.user_id,
            type: 'post_commented',
            title: `${businessName} replied to your post`,
            body: previewBody,
            icon: '💬',
            link: `/posts/${postId}`,
            metadata: {
              post_id: postId,
              comment_id: newComment.id,
              business_user_id: businessId,
            },
          }))).catch(err => {
            logger.warn('Business comment notification failed (non-blocking)', { error: err.message, postId });
          });
        }

        if (parent && parent.user_id !== businessId && (penName.isPenNameRow(parent) || parent.user_id !== post.user_id)) {
          if (businessPulseReplies.isBusinessCommentRow(parent)) {
            notifyBusinessTeam(parent.user_id, {
              permissions: ['pulse.reply'],
              excludeUserId: userId,
              type: 'comment_replied',
              title: (business) => `${businessName} replied to ${business}`,
              body: previewBody,
              icon: '💬',
              link: `/posts/${postId}`,
              metadata: { post_id: postId, comment_id: newComment.id, parent_comment_id: parentCommentId, replying_business_user_id: businessId },
              idempotencyKeyPrefix: `biz-comment-reply:${newComment.id}`,
            }).catch(err => {
              logger.warn('Business team reply notification failed (non-blocking)', { error: err.message, postId });
            });
          } else {
            notificationService.createNotification({
              userId: parent.user_id,
              type: 'comment_replied',
              title: `${businessName} replied to your comment`,
              body: previewBody,
              icon: '💬',
              link: `/posts/${postId}`,
              metadata: { post_id: postId, comment_id: newComment.id, parent_comment_id: parentCommentId, business_user_id: businessId },
            }).catch(err => {
              logger.warn('Business reply notification failed (non-blocking)', { error: err.message, postId });
            });
          }
        }

        require('../services/pulse/followAlerts').replyCreated({
          postId, reply: newComment, skipUserIds: [post.user_id, parent?.user_id, businessId, userId],
        }).catch(err => {
          logger.warn('Follow alerts failed (non-blocking)', { error: err.message, postId });
        });
      }

      return res.status(201).json({
        message: 'Comment added successfully',
        comment: await require('../services/pulse/conversation').addCreatedReplyFields(
          (await serializeCommentsForViewer([{ ...newComment, attachments: [] }], post, userId, null))[0], post, userId),
      });
    }
    // One voice per conversation (services/penName): which name this person already has here. Read while the checks
    // below run; it is needed only just before the reply is saved.
    const voiceRead = penName.owner.voiceIn(userId, postId).then((voice) => ({ voice }), () => ({ failed: true }));
    // Whether the post's writer blocked this person's made-up name (then this account reaches them under no name).
    // Asked now, beside the reads below, so it never adds a wait of its own; never asked of a made-up-name post, where
    // nothing is refused because of a block (a refusal there would say who is behind the name).
    const postReachRead = penName.isPenNameRow(post) ? Promise.resolve(false)
      : penName.present.reachRefused(userId, post.user_id);

    let parent = null;
    if (parentCommentId) {
      ({ data: parent } = await supabaseAdmin.from('PostComment')
        .select('id, post_id, user_id, moderation_state, identity_context_type')
        .eq('id', parentCommentId).eq('is_deleted', false).maybeSingle());
      // A held or removed reply is missing for everyone but its author, so nobody else can answer it.
      if (!parent || parent.post_id !== postId || !canReadReply(parent, userId)) {
        return res.status(400).json({ error: 'Invalid parent comment' });
      }
      // Blocks hide people from each other in both directions, so nobody replies to someone across one
      // (their comment list already hides that reply, and the reply notification would reach them).
      // A reply under a made-up name is stored under the system account, so this never refuses a reply to one: a
      // refusal there would say who is behind the name. Someone who blocked this person's made-up name is reached
      // under no name.
      const [acrossBlock, nameBlocked] = await Promise.all([
        blockService.isBlocked(userId, parent.user_id),
        penName.isPenNameRow(parent) || parent.user_id === post.user_id ? false
          : penName.present.reachRefused(userId, parent.user_id),
      ]);
      if (acrossBlock || nameBlocked) {
        return res.status(403).json({ error: "You can't reply to this comment." });
      }
    }
    if (await postReachRead) {
      return res.status(403).json({ error: "You can't reply to this post." });
    }

    const normalizedComment = typeof comment === 'string' ? comment.trim() : '';

    // ── Under a made-up name? ──
    // Where this person is already in the conversation under their made-up name, the reply carries it whatever the
    // app sent (an app from before made-up names sends nothing): it never falls back to their own name. Where they are
    // here under their own name, a made-up name is refused.
    const { voice = null, failed: voiceUnknown = false } = await voiceRead;
    // Not knowing matters only where a made-up name is in play: there the reply waits, so a writer's own reply in
    // their made-up-name conversation can never go out under their own name by default.
    if (voiceUnknown && (penName.isPenNameRow(post) || penName.isPenNameRow(parent) || req.body.postAs === 'pen_name')) {
      return res.status(503).json({ error: "That didn't go through. Please try again.", code: 'PEN_NAME_VOICE_UNAVAILABLE' });
    }
    const underPenName = voice === 'pen_name' || req.body.postAs === 'pen_name';
    let pen = null;
    if (underPenName) {
      const refusal = voice === 'named'
        ? { status: 409, code: 'PEN_NAME_ONE_VOICE', message: "You're in this conversation under your own name, so your replies here use it too." }
        // Where the person is already here under their made-up name, the conversation is theirs to go on with; a
        // first reply under it is only for a post people nearby read.
        : (voice === 'pen_name' ? null : penName.gate.replyRefusal(post))
          || await penName.gate.accountRefusal(userId)
          || await penName.gate.limitRefusal(userId, 'comment')
          || await penName.gate.wordsRefusal([normalizedComment]);
      if (refusal) return res.status(refusal.status).json({ error: refusal.message, code: refusal.code });
      try {
        pen = await penName.write.requireName(userId);
      } catch (nameError) {
        if (!nameError.code) throw nameError;
        return res.status(nameError.status).json({ error: nameError.message, code: nameError.code });
      }
    }
    const audienceAuthors = await loadPersonaCommentAuthors(post, [userId]);
    const commentSelection = '*, author:user_id (id, username, name, first_name, last_name, profile_picture_url)';
    // A draft keeps its command ID through uncertain replies. Scope it to the
    // authenticated author and post, using the existing primary key for races.
    const commentId = clientRequestId ? createHash('sha256')
      .update(`pantopus:post-comment:v1:${postId.toLowerCase()}:${userId.toLowerCase()}:${clientRequestId.toLowerCase()}`)
      .digest('hex').slice(0, 32) : null;
    const readRetry = async () => {
      const { data, error } = await supabaseAdmin.from('PostComment')
        .select(commentSelection).eq('id', commentId).maybeSingle();
      if (error) throw error;
      return data;
    };
    const acknowledgeRetry = async (saved) => {
      const existing = await penName.present.asWriter(saved, userId, 'comment');
      if (existing.post_id !== post.id || existing.user_id !== userId ||
          existing.comment !== normalizedComment || existing.parent_comment_id !== (parentCommentId || null)) {
        return res.status(409).json({ error: 'This comment request was already used for a different comment.' });
      }
      return res.status(201).json({
        message: 'Comment added successfully',
        comment: await require('../services/pulse/conversation').addCreatedReplyFields(
          (await serializeCommentsForViewer([{ ...saved, attachments: [] }], post, userId, audienceAuthors))[0], post, userId),
      });
    };
    if (commentId) {
      const existing = await readRetry();
      if (existing) return await acknowledgeRetry(existing);
    }

    // Rate limit: max 5 comments per user per post within 60 seconds
    const rateLimitWindow = new Date(Date.now() - 60 * 1000).toISOString();
    // (A reply under a made-up name is counted by that name, in the database: enforce_post_comment_rate_limit.)
    const { count: recentCount, error: rlErr } = pen ? { count: 0, error: null } : await supabaseAdmin
      .from('PostComment')
      .select('id', { count: 'exact', head: true })
      .eq('post_id', postId)
      .eq('user_id', userId)
      .gte('created_at', rateLimitWindow);
    if (!rlErr && recentCount !== null && recentCount >= 5) {
      return res.status(429).json({ error: 'You are commenting too quickly. Please wait a moment before posting again.' });
    }

    const commenterName = (reader) => pen ? Promise.resolve(pen.name) : audienceAuthors
      ? Promise.resolve(audienceAuthors.get(userId)?.displayName || 'Fan')
      : getUserDisplayName(userId, reader);
    // What a notice says about who replied: the made-up name's id, never the account, when the reply carries one.
    const actorMetadata = pen ? { pen_name_id: pen.id }
      : audienceAuthors ? { persona_id: post.identity_context_id } : { user_id: userId };

    // comment_count auto-incremented by DB trigger
    const mentionedBusinesses = await businessPulseReplies.mentionedBusinessIds(normalizedComment);
    const row = { post_id: postId, user_id: userId, comment: normalizedComment, parent_comment_id: parentCommentId || null,
      ...(mentionedBusinesses.length ? { mentioned_business_ids: mentionedBusinesses } : {}),
      ...(pen ? penName.write.identityFields(pen, 'comment') : {}) };
    const insertComment = (id) => (id
      ? supabaseAdmin.from('PostComment').upsert({ ...row, id }, { onConflict: 'id', ignoreDuplicates: true })
      : supabaseAdmin.from('PostComment').insert(row)).select(commentSelection).maybeSingle();
    // Under a made-up name the writer is recorded first; the database refuses the row otherwise (penName/write.js).
    const { data: newComment, error } = !pen ? await insertComment(commentId)
      : await penName.write.sealed({ kind: 'comment', id: commentId, userId, pen }, async (id) => {
        const result = await insertComment(id);
        return { ...result, saved: !result.error };
      });

    if (error?.message?.includes('POST_COMMENT_RATE_LIMIT')) {
      return res.status(429).json({ error: 'You are commenting too quickly. Please wait a moment before posting again.' });
    }
    if (error) { logger.error('Error creating comment', { error: error.message, postId }); return res.status(500).json({ error: 'Failed to create comment' }); }
    if (!newComment && commentId) {
      const existing = await readRetry();
      if (existing) return await acknowledgeRetry(existing);
    }
    if (!newComment) throw new Error('Comment insert returned no row');

    // An Around you story is posted by the curator account, which nobody reads: instead of its "commented on your
    // post" notice, the people already in the story's thread hear that someone else replied
    // (services/aroundYou/threadNotices.js). The parent reply's author gets the direct notice below.
    const aroundYouThread = require('../services/aroundYou/threadNotices');
    const aroundYouStory = aroundYouThread.isAroundYouPost(post);
    if (aroundYouStory) {
      aroundYouThread.replyCreated({
        post, reply: newComment, replierName: commenterName, skipUserIds: [parent?.user_id],
      }).catch(err => {
        logger.warn('Around you thread notice failed (non-blocking)', { error: err.message, postId });
      });
    }

    // Notify post owner of new comment (not on own post, and never across a block). A made-up-name post's notice is
    // addressed to the system account it is stored under; notificationService sends it to its writer, or to nobody
    // (services/penName/notices.js), which is why the acting account rides in the metadata below for that case only.
    if (post.user_id !== userId && !aroundYouStory) {
      blockService.isBlocked(userId, post.user_id).then(blocked => blocked ? null : commenterName(post.user_id).then(name => {
        notificationService.createNotification({
          userId: post.user_id,
          type: 'post_commented',
          title: `${name} commented on your post`,
          body: normalizedComment.length > 100 ? normalizedComment.substring(0, 100) + '…' : normalizedComment,
          icon: '💬',
          ...(audienceAuthors ? { context: 'audience' } : {}),
          link: `/posts/${postId}`,
          metadata: {
            post_id: postId,
            comment_id: newComment.id,
            ...actorMetadata,
          },
        });
      })).catch(err => {
        logger.warn('Comment notification failed (non-blocking)', { error: err.message, postId });
      });
    }

    // Notify parent comment author of reply (if different from commenter and post owner)
    // (Every made-up-name row is stored under one account, so two of them never tell their writers apart here: the
    // notice goes out and penName/notices.js drops it when the post's notice above already reaches the same person.)
    if (parent && parent.user_id !== userId && (penName.isPenNameRow(parent) || parent.user_id !== post.user_id)) {
      commenterName(parent.user_id).then(name => {
        const previewBody = normalizedComment.length > 100 ? normalizedComment.substring(0, 100) + '…' : normalizedComment;
        if (businessPulseReplies.isBusinessCommentRow(parent)) {
          return notifyBusinessTeam(parent.user_id, {
            permissions: ['pulse.reply'],
            excludeUserId: userId,
            type: 'comment_replied',
            title: (business) => `${name} replied to ${business}`,
            body: previewBody,
            icon: '💬',
            link: `/posts/${postId}`,
            metadata: { post_id: postId, comment_id: newComment.id, parent_comment_id: parentCommentId, ...actorMetadata },
            idempotencyKeyPrefix: `biz-comment-reply:${newComment.id}`,
          });
        }
        return notificationService.createNotification({
          userId: parent.user_id,
          type: 'comment_replied',
          title: `${name} replied to your comment`,
          body: previewBody,
          icon: '💬',
          ...(audienceAuthors ? { context: 'audience' } : {}),
          link: `/posts/${postId}`,
          metadata: { post_id: postId, comment_id: newComment.id, parent_comment_id: parentCommentId, ...actorMetadata },
        });
      }).catch(err => {
        logger.warn('Reply notification failed (non-blocking)', { error: err.message, postId });
      });
    }

    // Followers who asked for each update get an in-app follow alert (contract §6); the
    // post's author and the parent's author already have their direct notice above.
    require('../services/pulse/followAlerts').replyCreated({
      postId, reply: newComment, skipUserIds: [post.user_id, parent?.user_id],
    }).catch(err => {
      logger.warn('Follow alerts failed (non-blocking)', { error: err.message, postId });
    });

    res.status(201).json({
      message: 'Comment added successfully',
      comment: await require('../services/pulse/conversation').addCreatedReplyFields(
        (await serializeCommentsForViewer([{ ...newComment, attachments: [] }], post, userId, audienceAuthors))[0], post, userId),
    });
  } catch (err) {
    logger.error('Comment creation error', { error: err.message, postId: req.params.id });
    res.status(500).json({ error: 'Failed to create comment' });
  }
});

router.get('/:id/comments', verifyToken, async (req, res) => {
  try {
    const { id: postId } = req.params;
    const userId = req.user.id;
    const limit = Number(req.query.limit ?? 50);
    const offset = Number(req.query.offset ?? 0);
    if (!Number.isInteger(limit) || limit < 1 || limit > 100 || !Number.isSafeInteger(offset) || offset < 0) {
      return res.status(400).json({ error: 'Choose a comment page size from 1 to 100 and a nonnegative offset.' });
    }
    // The reader's block list is read alongside the post, as on GET /:id.
    const blocked = blockService.blockedUserIds(userId);
    blocked.catch(() => {});
    const post = await requireVisiblePost({ postId, userId, res, blocked });
    if (!post) return;
    const page = await readCommentPage(post, userId, await blocked, limit, offset);
    res.json({ comments: page.comments, pagination: { limit, offset, nextOffset: offset + page.readCount, hasMore: page.readCount === limit } });
  } catch (err) {
    logger.error('Comments fetch error', { error: err.message, postId: req.params.id });
    res.status(500).json({ error: 'Failed to fetch comments' });
  }
});

// "Repost with your words": the original's author hears about the new post, when they may read it (a post for the
// writer's connections reaches only those).
function notifyQuote(original, quote, userId) {
  if (original.user_id === userId) return;
  Promise.all([getUserDisplayName(userId, original.user_id), canViewPost(quote, original.user_id)]).then(([name, readable]) => {
    if (!readable) return null;
    return notificationService.createNotification({
      userId: original.user_id,
      type: 'post_reposted',
      title: `${name} reposted your post with their words`,
      body: quote.content.length > 100 ? `${quote.content.substring(0, 100)}…` : quote.content,
      icon: '🔁',
      link: `/posts/${quote.id}`,
      metadata: { post_id: quote.id, quoted_post_id: original.id, user_id: userId },
      idempotencyKey: `post-quoted:${quote.id}`,
    });
  }).catch(err => {
    logger.warn('Quote notification failed (non-blocking)', { error: err.message, postId: quote.id });
  });
}

function notifyRepost(post, postId, userId) {
  getUserDisplayName(userId, post.user_id).then(name => {
    const { link, extraMeta } = postEngagementNotificationLink(post, postId);
    notificationService.createNotification({
      userId: post.user_id,
      type: 'post_reposted',
      title: `${name} shared your post`,
      icon: '🔁',
      link,
      metadata: { post_id: postId, user_id: userId, ...extraMeta },
      // Once per person per post: undoing a share and sharing again doesn't notify the owner again.
      idempotencyKey: `post-reposted:${postId}:${userId}`,
    });
  }).catch(err => {
    logger.warn('Repost notification failed (non-blocking)', { error: err.message, postId });
  });
}

router.post('/:id/share', verifyToken, validate(sharePostSchema), async (req, res) => {
  try {
    const { id: postId } = req.params;
    const userId = req.user.id;
    const { shareType = 'external' } = req.body || {};
    const post = await requireVisiblePost({ postId, userId, res, select: POST_REFS_SELECT });
    if (!post) return;

    // Only a post anyone may read from its link (isPubliclyShareable: everything but what its author kept to
    // themselves, their household or their connections) has a link that works outside the app. Reposting stays open
    // to anyone who can see the post, but an external share never lets everyone else read it.
    if (shareType === 'external' && (!isPubliclyShareable(post) || !(await canViewPost(post, null)))) {
      return res.status(403).json({
        error: "Only the people its author chose can read this post, so it can't be shared outside Pantopus.",
        code: 'SHARE_NOT_ALLOWED',
      });
    }

    // Check current access before opening an external share sheet. A cancelled sheet
    // must not increment the count, so the client records the share separately.
    if (shareType === 'external' && req.body.checkOnly) {
      return res.json({ canShare: true });
    }

    if (shareType === 'repost' && typeof req.body.reposted === 'boolean') {
      const refused = req.body.reposted ? await penName.gate.repostRefusal(userId, post, postId) : null;
      if (refused) return res.status(refused.status).json({ error: refused.message, code: refused.code });
      // The repost state the client wants: a repeated request changes nothing and notifies no one.
      const { data, error } = await supabaseAdmin.rpc('set_post_repost', {
        p_post_id: postId, p_user_id: userId, p_reposted: req.body.reposted,
      });
      if (error) {
        logger.error('Repost set error', { error: error.message, postId, userId });
        return res.status(500).json({ error: 'Failed to repost post' });
      }
      if (data.changed && data.reposted && post.user_id !== userId) notifyRepost(post, postId, userId);
      return res.json({ reposted: data.reposted, shareCount: data.shareCount });
    }

    if (shareType === 'repost') {
      const { data: existing, error: existingErr } = await supabaseAdmin
        .from('PostShare')
        .select('id')
        .eq('post_id', postId)
        .eq('user_id', userId)
        .eq('share_type', 'repost')
        .maybeSingle();

      if (existingErr) {
        logger.error('Repost lookup error', { error: existingErr.message, postId, userId });
        return res.status(500).json({ error: 'Failed to repost post' });
      }

      if (existing) {
        const { error: deleteErr } = await supabaseAdmin
          .from('PostShare')
          .delete()
          .eq('id', existing.id);

        if (deleteErr) {
          logger.error('Repost delete error', { error: deleteErr.message, postId, userId });
          return res.status(500).json({ error: 'Failed to remove repost' });
        }
      } else {
        const refused = await penName.gate.repostRefusal(userId, post, postId);
        if (refused) return res.status(refused.status).json({ error: refused.message, code: refused.code });
        const { error: insertErr } = await supabaseAdmin
          .from('PostShare')
          .insert({ post_id: postId, user_id: userId, share_type: 'repost' });

        if (insertErr) {
          logger.error('Repost insert error', { error: insertErr.message, postId, userId });
          return res.status(500).json({ error: 'Failed to repost post' });
        }

        // Notify post owner of repost (not on own post)
        if (post.user_id !== userId) notifyRepost(post, postId, userId);
      }

      const { data: updatedPost } = await supabaseAdmin
        .from('Post')
        .select('share_count')
        .eq('id', postId)
        .single();

      return res.json({
        reposted: !existing,
        shareCount: updatedPost?.share_count || 0,
      });
    }

    // One external share per person, post and 10 minutes, so a retry or a double tap doesn't
    // inflate the share count.
    const { data: share, error: shareErr } = await supabaseAdmin.rpc('record_post_share', {
      p_post_id: postId, p_user_id: userId,
    });

    if (shareErr) {
      logger.error('External share insert error', { error: shareErr.message, postId, userId });
      return res.status(500).json({ error: 'Failed to record share' });
    }

    res.json({
      shared: true,
      shareCount: share?.shareCount || 0,
    });
  } catch (err) {
    logger.error('Post share error', { error: err.message, postId: req.params.id, userId: req.user?.id });
    res.status(500).json({ error: 'Failed to share post' });
  }
});

router.patch('/:postId/comments/:commentId', verifyToken, validate(updateCommentSchema), async (req, res) => {
  try {
    const { postId, commentId } = req.params;
    const { comment } = req.body;
    const userId = req.user.id;
    const { data: existing, error: existingErr } = await supabaseAdmin
      .from('PostComment')
      .select('id, user_id, post_id')
      .eq('id', commentId)
      .eq('post_id', postId)
      .maybeSingle();
    if (existingErr) {
      logger.error('Comment lookup error', { error: existingErr.message, commentId, postId });
      return res.status(500).json({ error: 'Failed to update comment' });
    }
    if (!existing) return res.status(404).json({ error: 'Comment not found' });
    if (!await isWriter(existing, userId, 'comment', commentId)) return res.status(403).json({ error: 'You can only edit your own comments' });
    // A reply under a made-up name: the new words are read as the first ones were.
    if (existing.user_id === penName.SYSTEM_ACCOUNT_ID) {
      const refusal = await penName.gate.wordsRefusal([comment]);
      if (refusal) return res.status(refusal.status).json({ error: refusal.message, code: refusal.code });
    }
    const { data: parentPost, error: postError } = await supabaseAdmin.from('Post')
      .select('user_id, identity_context_type, identity_context_id').eq('id', postId).single();
    if (postError || !parentPost) return res.status(500).json({ error: 'Failed to load comment context' });
    const audienceAuthors = await loadPersonaCommentAuthors(parentPost, [userId]);
    const { data: updated, error } = await supabaseAdmin.from('PostComment')
      .update({
        comment, is_edited: true, edited_at: new Date().toISOString(),
        mentioned_business_ids: await businessPulseReplies.mentionedBusinessIds(comment),
      })
      .eq('id', commentId)
      .select(`*, author:user_id (id, username, name, first_name, last_name, profile_picture_url)`).single();
    if (error) { logger.error('Error updating comment', { error: error.message, commentId }); return res.status(500).json({ error: 'Failed to update comment' }); }
    res.json({ message: 'Comment updated successfully', comment: (await serializeCommentsForViewer([updated], parentPost, userId, audienceAuthors))[0] });
  } catch (err) {
    logger.error('Comment update error', { error: err.message });
    res.status(500).json({ error: 'Failed to update comment' });
  }
});

router.delete('/:postId/comments/:commentId', verifyToken, async (req, res) => {
  try {
    const { postId, commentId } = req.params;
    const userId = req.user.id;
    const { data: existing, error: existingErr } = await supabaseAdmin
      .from('PostComment')
      .select('id, user_id, post_id, identity_context_type, identity_context_id')
      .eq('id', commentId)
      .eq('post_id', postId)
      .maybeSingle();
    if (existingErr) {
      logger.error('Comment lookup error', { error: existingErr.message, commentId, postId });
      return res.status(500).json({ error: 'Failed to delete comment' });
    }
    // An already absent target is the desired result of a retried delete.
    if (!existing) return res.json({ message: 'Comment deleted successfully' });
    const isBusinessDelete = businessPulseReplies.isBusinessCommentRow(existing);
    const canDelete = isBusinessDelete
      ? await businessPulseReplies.canDeleteBusinessComment(existing, userId)
      : await isWriter(existing, userId, 'comment', commentId);
    if (!canDelete) return res.status(403).json({ error: 'You can only delete your own comments' });
    // The database cascades descendant comments and File rows, but cannot
    // delete their object bytes. Discover the same subtree before that cascade.
    const subtree = new Set([existing.id]);
    let frontier = [existing.id];
    while (frontier.length > 0) {
      const next = [];
      for (let start = 0; start < frontier.length; start += 100) {
        for (let offset = 0; ; offset += 1000) {
          const { data: children, error: childErr } = await supabaseAdmin.from('PostComment')
            .select('id').eq('post_id', postId)
            .in('parent_comment_id', frontier.slice(start, start + 100))
            .order('id').range(offset, offset + 999);
          if (childErr || !Array.isArray(children)) {
            return res.status(503).json({ error: 'Comment replies could not be checked. Please retry.' });
          }
          for (const child of children) {
            if (!subtree.has(child.id)) { subtree.add(child.id); next.push(child.id); }
          }
          if (children.length < 1000) break;
        }
      }
      frontier = next;
    }
    const ids = [...subtree];
    const files = [];
    for (let start = 0; start < ids.length; start += 100) {
      for (let offset = 0; ; offset += 1000) {
        const { data: page, error: fileErr } = await supabaseAdmin.from('File')
          .select('id, comment_id, user_id, file_path').eq('post_id', postId)
          .in('comment_id', ids.slice(start, start + 100)).order('id').range(offset, offset + 999);
        if (fileErr || !Array.isArray(page)) {
          return res.status(503).json({ error: 'Comment images could not be checked. Please retry.' });
        }
        files.push(...page);
        if (page.length < 1000) break;
      }
    }
    if (files.some((file) => typeof file.file_path !== 'string'
      || !file.file_path.startsWith(`comments/${file.comment_id}/${file.user_id}/`))) {
      return res.status(503).json({ error: 'Comment image storage could not be verified. Please retry.' });
    }
    for (const file of files) {
      // Object deletion is itself safe to repeat if its earlier reply was lost.
      if (!await s3.deleteFromS3(file.file_path)) {
        return res.status(503).json({ error: 'Comment images could not be removed. Please retry.' });
      }
    }
    // comment_count auto-decremented by DB trigger
    const { error } = await supabaseAdmin.from('PostComment').delete().eq('id', commentId).eq('post_id', postId);
    if (error) { logger.error('Error deleting comment', { error: error.message, commentId }); return res.status(500).json({ error: 'Failed to delete comment' }); }
    // The record of who wrote a made-up-name reply goes with it.
    if (existing.user_id === penName.SYSTEM_ACCOUNT_ID) await penName.owner.unseal({ kind: 'comment', contentId: commentId, ownerId: userId });
    if (isBusinessDelete) {
      await auditBusiness({
        businessUserId: existing.user_id,
        actorUserId: userId,
        action: 'pulse.reply_deleted',
        targetType: 'PostComment',
        targetId: commentId,
        metadata: { post_id: postId },
      });
    }
    res.json({ message: 'Comment deleted successfully' });
  } catch (err) {
    logger.error('Comment delete error', { error: err.message });
    res.status(500).json({ error: 'Failed to delete comment' });
  }
});

// ============ COMMENT LIKES ============

router.post('/:postId/comments/:commentId/like', verifyToken, async (req, res) => {
  try {
    const { postId, commentId } = req.params;
    const userId = req.user.id;

    // Verify post is visible to user
    const post = await requireVisiblePost({ postId, userId, res });
    if (!post) return;

    // Verify comment exists and belongs to this post
    const { data: comment, error: commentErr } = await supabaseAdmin
      .from('PostComment')
      .select('id, post_id, user_id, like_count, moderation_state')
      .eq('id', commentId)
      .eq('post_id', postId)
      .eq('is_deleted', false)
      .maybeSingle();

    if (commentErr) {
      logger.error('Comment like lookup error', { error: commentErr.message, commentId, postId });
      return res.status(500).json({ error: 'Failed to toggle comment like' });
    }
    if (!comment || !canReadReply(comment, userId)
      || await blockService.isBlocked(userId, comment.user_id)) {
      return res.status(404).json({ error: 'Comment not found' });
    }

    // The like state the client wants: a repeated request changes nothing. Without it, the toggle below.
    if (typeof req.body?.liked === 'boolean') {
      const { data, error } = await supabaseAdmin.rpc('set_comment_like', {
        p_comment_id: commentId, p_user_id: userId, p_liked: req.body.liked,
      });
      if (error) {
        logger.error('Error setting comment like', { error: error.message, commentId });
        return res.status(500).json({ error: 'Failed to toggle comment like' });
      }
      return res.json({ liked: data.liked, likeCount: data.likeCount });
    }

    // Check if user already liked this comment
    const { data: existingLike } = await supabaseAdmin
      .from('CommentLike')
      .select('id')
      .eq('comment_id', commentId)
      .eq('user_id', userId)
      .maybeSingle();

    let liked;
    if (existingLike) {
      // Unlike
      const { error: delErr } = await supabaseAdmin
        .from('CommentLike')
        .delete()
        .eq('comment_id', commentId)
        .eq('user_id', userId);
      if (delErr) {
        logger.error('Error removing comment like', { error: delErr.message, commentId });
        return res.status(500).json({ error: 'Failed to toggle comment like' });
      }
      await supabaseAdmin
        .from('PostComment')
        .update({ like_count: Math.max(0, (comment.like_count || 1) - 1) })
        .eq('id', commentId);
      liked = false;
    } else {
      // Like
      const { error: insErr } = await supabaseAdmin
        .from('CommentLike')
        .insert({ comment_id: commentId, user_id: userId });
      if (insErr) {
        logger.error('Error inserting comment like', { error: insErr.message, commentId });
        return res.status(500).json({ error: 'Failed to toggle comment like' });
      }
      await supabaseAdmin
        .from('PostComment')
        .update({ like_count: (comment.like_count || 0) + 1 })
        .eq('id', commentId);
      liked = true;
    }

    // Fetch updated count
    const { data: updated } = await supabaseAdmin
      .from('PostComment')
      .select('like_count')
      .eq('id', commentId)
      .single();

    res.json({ liked, likeCount: updated?.like_count || 0 });
  } catch (err) {
    logger.error('Comment like toggle error', { error: err.message, commentId: req.params.commentId });
    res.status(500).json({ error: 'Failed to toggle comment like' });
  }
});

// ============ USER POSTS ============

// GET /user/:userId and /user/:userId/pinned: a person's posts as this viewer may see them on the person's profile (or,
// for the owner's `?as=`, as that audience would). `pinned`: only the posts they pinned to their profile (PRF SRV-3),
// newest pin first, never archived ones.
async function sendProfilePosts(req, res, { pinned = false } = {}) {
  try {
    const { userId } = req.params;
    const requestingUserId = req.user.id;
    const { limit = 20, include_archived: includeArchived } = req.query;
    if (!UUID_RE.test(String(userId))) return res.status(404).json({ error: 'User not found' });
    const cursor = parseFeedCursor(req.query);
    if (cursor === false) return res.status(400).json({ error: 'Invalid cursor' });
    const cursorCreatedAt = cursor?.createdAt || null;
    const cursorId = cursor?.id || null;
    const parsedLimit = pinned ? PROFILE_PIN_LIMIT : parseInt(limit);
    const page = (rows) => (pinned ? {} : { pagination: buildCursorPagination(rows, parsedLimit) });

    // Preview as (utils/profilePreview.js): the owner reads their posts the way one audience would.
    const preview = previewAudience(req, userId);
    if (preview.refusal) return res.status(preview.refusal.status).json(preview.refusal.body);
    const audience = preview.audience;
    if (audience === 'anyone') {
      // Signed-out visitors can't read anyone's posts.
      return res.json({ posts: [], ...page([]), sign_in_required: true, preview_as: audience });
    }

    // v1.1: Determine viewer relationship to filter visible surfaces
    const isOwn = !audience && userId === requestingUserId;
    // A previewed `connections` audience counts as connected, `neighbors` doesn't (and neither has a block to check).
    let connection = audience === 'connections' ? { previewed: true } : null;

    if (!isOwn && !audience) {
      // Check if there's an accepted relationship (connection), and whether either person blocked
      // the other: profile blocks (UserBlock) hide posts in both directions, as canViewPost does, and so does
      // Block in the app (a blocked Relationship), as on the profile itself and in the feeds.
      const [blocked, { data: relationship, error: relationshipError }] = await Promise.all([
        blockService.isBlocked(userId, requestingUserId),
        supabaseAdmin
          .from('Relationship')
          .select('id, status')
          .in('status', ['accepted', 'blocked'])
          .or(`and(requester_id.eq.${requestingUserId},addressee_id.eq.${userId}),and(requester_id.eq.${userId},addressee_id.eq.${requestingUserId})`)
          .maybeSingle(),
      ]);
      if (relationshipError) throw relationshipError;
      if (blocked || relationship?.status === 'blocked') {
        return res.json({ posts: [], ...page([]) });
      }
      connection = relationship?.status === 'accepted' ? relationship : null;
    }

    // Profile previews honor both:
    //   - profile_visibility_scope: explicit profile-page visibility
    //   - distribution_targets / audience: whether a network-only post is actually
    //     meant for the current viewer
    //
    // This prevents public viewers from seeing brief previews for followers-only or
    // connections-only posts on someone else's profile while still allowing mixed
    // targets (for example place + followers cross-posts) to appear when the profile
    // scope allows them.

    // A previewed audience is verified in no Pulse area, so it reads only posts without a verified-neighbors wall.
    const scopeAccess = audience ? scopeAccessForHomes(null) : await postScopeAccess(requestingUserId);
    const PROFILE_POST_SELECT = `*, creator:user_id (${SAFE_CREATOR_SELECT}), home:home_id (id, address, city)`;
    // The posts this person wrote that this viewer's list may hold (the checks further down still apply).
    // Moments never show on a profile, their author's own included (they live on the Moments map).
    const writtenPosts = (columns = PROFILE_POST_SELECT) => {
      let written = scopeAccess.query(supabaseAdmin.from('Post')
        .select(columns)
        .eq('user_id', userId)
        .not('is_story', 'is', true));
      // Archived posts are left out of every list except the owner's own My posts,
      // which asks for them to fill its Archived tab (and to restore them).
      if (pinned || !(isOwn && includeArchived === 'true')) written = written.is('archived_at', null);
      // Own profile: see everything (no filters on visibility), the posts written for a business too, so the
      // writer can still edit or delete them.
      if (isOwn) return written;
      return written
        // Non-own profiles: only show posts marked for profile display
        .eq('show_on_profile', true)
        // Exclude posts explicitly hidden from profiles
        .neq('profile_visibility_scope', 'hidden')
        // A post written for a business is the business's (its page lists it), never its writer's. Both ways of
        // writing one (POST /api/posts as the business, the retired POST /api/businesses/:id/posts) store post_as.
        .or('post_as.is.null,post_as.neq.business');
    };

    // Reposts (include_reposts=true, the profile's own list): the posts this person reposted, each at the time they
    // reposted it, merged newest first with the posts they wrote. A repost is seen by the person who made it and their
    // connections, so nobody else gets them, and nobody gets one of a post they can't read.
    const withReposts = !pinned && req.query.include_reposts === 'true' && (isOwn || !!connection);
    let posts;
    let repostedAt = new Map();
    let pagination = null;
    if (withReposts) {
      const REPOSTS = ', connection_reposts:PostShare(user_id, created_at)';
      const { rows, floor } = await feedService.reachedRows({
        written: () => feedService.withConnectionReposts(writtenPosts(PROFILE_POST_SELECT + REPOSTS), [userId]),
        reposted: (ids) => feedService.withConnectionReposts(scopeAccess.query(feedService.onlyShownPosts(
          supabaseAdmin.from('Post').select(PROFILE_POST_SELECT + REPOSTS).is('archived_at', null))), [userId])
          .neq('user_id', userId)
          .in('id', ids),
        sharerIds: [userId],
        // Their own posts stay at the time they wrote them.
        reachedOf: (row) => (row.user_id === userId
          ? feedService.reachedAt({ created_at: row.created_at }, true)
          : feedService.reachedAt(row, false)),
        upper: cursorCreatedAt && cursorId ? { at: cursorCreatedAt, id: cursorId } : null,
        // Read past the page, as the feeds do: a read exactly one page long could stop at its own last row.
        batch: parsedLimit + 20,
      });
      const listed = rows.slice(0, parsedLimit);
      posts = listed.map(({ row }) => row);
      repostedAt = new Map(listed.filter(({ row }) => row.user_id !== userId).map(({ row, reached }) => [row.id, reached.at]));
      const last = listed[listed.length - 1];
      // A page cut at the limit continues after its last post; one that listed every row above the time its reads
      // reached continues below that time.
      pagination = {
        nextCursor: rows.length > parsedLimit ? { createdAt: last.reached.at, id: last.row.id }
          : floor ? { createdAt: floor, id: feedService.CURSOR_MAX_ID } : null,
        hasMore: rows.length > parsedLimit || !!floor,
      };
    } else {
      let query = writtenPosts();
      query = pinned
        ? query.not('profile_pinned_at', 'is', null).order('profile_pinned_at', { ascending: false })
        : query.order('created_at', { ascending: false });
      query = query.order('id', { ascending: false }).limit(parsedLimit);
      if (!pinned) query = applyCursorCondition(query, cursorCreatedAt, cursorId);
      const { data, error } = await query;
      if (error) {
        logger.error('Error fetching user posts', { error: error.message, userId });
        return res.status(500).json({ error: 'Failed to fetch posts' });
      }
      posts = data;
    }

    // The reposts of the page: only what this viewer may read, and nothing they hid or whose author they muted or
    // blocked. The posts this person wrote go through the profile's own checks below.
    let filtered = (posts || []).filter((post) => !repostedAt.has(post.id));
    let reposts = (posts || []).filter((post) => repostedAt.has(post.id));
    if (reposts.length) {
      if (audience) {
        reposts = reposts.filter((post) => audienceCanReadPost(post, audience));
      } else {
        const [readable, filters] = await Promise.all([
          readablePosts(reposts, requestingUserId),
          feedService.getMuteAndHideFilters(requestingUserId),
        ]);
        reposts = feedService.applyMuteHideFilters(readable, filters, 'profile', requestingUserId);
      }
    }

    // Non-own profiles: enforce relationship-scoped profile visibility
    if (!isOwn) {
      const isConnection = !!connection;
      // Legacy 'followers' scope/target is treated as 'connections' after peer-follow removal.
      const NETWORK_TARGETS = ['followers', 'connections'];
      filtered = filtered.filter(post => {
        const scope = post.profile_visibility_scope;
        if (scope === 'followers' && !isConnection) return false;
        if (scope === 'connections' && !isConnection) return false;

        const targets = Array.isArray(post.distribution_targets)
          ? post.distribution_targets.filter(Boolean)
          : [];

        if (targets.length > 0) {
          const networkOnly = targets.every((target) => NETWORK_TARGETS.includes(target));
          if (networkOnly) return isConnection;
        } else {
          if ((post.visibility === 'followers' || post.audience === 'followers') && !isConnection) return false;
          if ((post.visibility === 'connections' || post.audience === 'connections') && !isConnection) return false;
        }

        // 'public' and 'local_context' are visible when the viewer also satisfies
        // any network-only targeting rules above.
        return true;
      });
      // And never a post its own page would refuse this viewer (household, private, a Beacon tier).
      filtered = audience
        ? filtered.filter((post) => audienceCanReadPost(post, audience))
        : await readablePosts(filtered, requestingUserId);
    }

    // In the order read: written and reposted posts together, newest first.
    const kept = new Set([...filtered, ...reposts].map((post) => post.id));
    const normalized = (posts || []).filter((post) => kept.has(post.id))
      .map(r => normalizeFeedPostRow(r, new Set(), new Set()));
    // A preview is serialized for a visitor: their location precision, and nothing marked as liked or saved.
    let serialized = await enrichFeedPosts(normalized, audience ? PREVIEW_VIEWER_ID : requestingUserId);
    if (reposts.length) {
      // "You reposted" on your own profile, the person's name on theirs.
      const name = isOwn ? feedService.VIEWER_REPOST_NAME
        : (await localDisplayNames([userId]).catch(() => new Map())).get(String(userId)) || 'Pantopus member';
      const repostedBy = { names: [name], count: 1, ...(isOwn ? { viewer: true } : {}) };
      serialized = serialized.map((post) => (repostedAt.has(post.id)
        ? { ...post, reposted_by: repostedBy, reposted_at: repostedAt.get(post.id) }
        : post));
    }

    // Pages follow the rows read, not the posts left after the checks, so a short page isn't the end.
    res.json({
      posts: serialized,
      ...(pagination ? { pagination } : page(posts || [])),
      ...(audience ? { preview_as: audience } : {}),
    });
  } catch (err) {
    logger.error('User posts fetch error', { error: err.message, pinned });
    res.status(500).json({ error: 'Failed to fetch user posts' });
  }
}

router.get('/user/:userId', verifyToken, namesAsPreviewed, (req, res) => sendProfilePosts(req, res));
router.get('/user/:userId/pinned', verifyToken, namesAsPreviewed, (req, res) => sendProfilePosts(req, res, { pinned: true }));

// ============ REPORT ============

router.post('/:id/report', verifyToken, validate(reportPostSchema), async (req, res) => {
  try {
    const { id: postId } = req.params;
    const { reason, details } = req.body;
    const userId = req.user.id;
    const post = await requireVisiblePost({ postId, userId, res });
    if (!post) return;
    // Preserve reports written with the old random IDs, including their review state. A report on one of the post's
    // replies (comment_id) is not a report on the post.
    const { data: existing, error: readError } = await supabaseAdmin.from('PostReport')
      .select('id').eq('post_id', post.id).eq('reported_by', userId).is('comment_id', null).limit(1);
    if (readError) throw readError;
    if (existing?.length) {
      return res.status(200).json({ message: 'Post reported successfully. We will review it shortly.' });
    }
    // The existing UUID primary key makes simultaneous/restarted retries atomic.
    // PostgreSQL accepts the 32-hex UUID form; never overwrite the first report.
    const reportId = createHash('sha256')
      .update(`pantopus:post-report:v1:${post.id.toLowerCase()}:${userId.toLowerCase()}`)
      .digest('hex').slice(0, 32);
    const { data: inserted, error } = await supabaseAdmin.from('PostReport').upsert({
      id: reportId, post_id: post.id, reported_by: userId, reason, details: details || null,
    }, { onConflict: 'id', ignoreDuplicates: true }).select('id');
    if (error) { logger.error('Error reporting post', { error: error.message, postId, userId }); return res.status(500).json({ error: 'Failed to report post' }); }
    // A simultaneous second submit is ignored by the upsert; only the request that wrote the row alerts.
    if (inserted?.length) require('../services/adminAlerts').notifyReportToReview({ kind: 'post', reason, reportId }).catch(() => {});
    // A made-up-name post that two different people reported is hidden until someone has looked (penName/standing.js).
    if (inserted?.length) await penName.standing.holdIfReported(post);
    res.status(200).json({ message: 'Post reported successfully. We will review it shortly.' });
  } catch (err) {
    logger.error('Report error', { error: err.message });
    res.status(500).json({ error: 'Failed to report post' });
  }
});

// A reply is reported with a post's reasons and lands in the same admin queue (PostReport with its comment_id): one
// report per person per reply, a retry answers the same (services/postReportService.js). Nobody reports their own
// reply, including one written under their made-up name.
router.post('/:postId/comments/:commentId/report', verifyToken, validate(reportPostSchema), async (req, res) => {
  try {
    const { postId, commentId } = req.params;
    const { reason, details } = req.body;
    const userId = req.user.id;
    const reported = { message: 'Reply reported successfully. We will review it shortly.' };
    if (!UUID_RE.test(String(commentId))) return res.status(404).json({ error: 'Comment not found' });
    const post = await requireVisiblePost({ postId, userId, res });
    if (!post) return;
    const { data: reply, error: replyError } = await supabaseAdmin.from('PostComment')
      .select('id, post_id, user_id, moderation_state, identity_context_type, identity_context_id')
      .eq('id', commentId).eq('post_id', post.id).eq('is_deleted', false).maybeSingle();
    if (replyError) throw replyError;
    if (!reply || !canReadReply(reply, userId) || (reply.user_id && await blockService.isBlocked(userId, reply.user_id))) {
      // Two reports can hide a reply; a retry from someone who reported it still gets its answer.
      if (reply && await postReportService.hasReportedReply({ commentId: reply.id, userId })) return res.status(200).json(reported);
      return res.status(404).json({ error: 'Comment not found' });
    }
    if (await isWriter(reply, userId, 'comment')) return res.status(400).json({ error: "You can't report your own reply." });
    await postReportService.fileReplyReport({ reply, userId, reason, details: details || null });
    res.status(200).json(reported);
  } catch (err) {
    logger.error('Reply report error', { error: err.message });
    res.status(500).json({ error: 'Failed to report reply' });
  }
});

// ============ NOT HELPFUL FLAG ============

/**
 * POST /api/posts/:id/not-helpful
 * Community signal: "this isn't helpful for this area"
 * Affects ranking (downweight) but does not remove the post.
 */
router.post('/:id/not-helpful', verifyToken, async (req, res) => {
  try {
    const { id: postId } = req.params;
    const userId = req.user.id;

    const post = await requireVisiblePost({
      postId,
      userId,
      res,
      select: POST_VISIBILITY_SELECT,
    });
    if (!post) return;

    // Prevent flagging own posts
    if (await isWriter(post, userId, 'post', postId)) return res.status(400).json({ error: 'Cannot flag your own post' });

    const { error } = await supabaseAdmin
      .from('PostNotHelpful')
      .upsert({ post_id: postId, user_id: userId, surface: normalizeSurface(req.body.surface) },
               { onConflict: 'post_id,user_id', ignoreDuplicates: true });

    if (error) {
      logger.error('Not helpful flag error', { error: error.message });
      return res.status(500).json({ error: 'Failed to flag post' });
    }

    // Check threshold: if ≥5 flags within 2 hours from different users, downrank
    const { count } = await supabaseAdmin
      .from('PostNotHelpful')
      .select('*', { count: 'exact', head: true })
      .eq('post_id', postId)
      .gte('created_at', new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString());

    if (count >= 5) {
      // Soft nudge: downrank the post (do not remove)
      await supabaseAdmin
        .from('Post')
        .update({ utility_score: 0 })
        .eq('id', postId);
    }

    // The person who said so stops seeing the post (the lists read newest first, so the flag alone changed nothing
    // for them); DELETE /api/posts/hide/:id shows it again. A failed hide leaves the flag recorded.
    const { error: hideError } = await supabaseAdmin
      .from('PostHide')
      .upsert({ user_id: userId, post_id: postId }, { onConflict: 'user_id,post_id', ignoreDuplicates: true });
    if (hideError) logger.warn('Not helpful: hide failed', { error: hideError.message, postId });
    else feedService.invalidateFilterCache(userId);

    res.json({ flagged: true, hidden: !hideError });
  } catch (err) {
    logger.error('Not helpful error', { error: err.message });
    res.status(500).json({ error: 'Failed to flag post' });
  }
});

// ============ SOLVE (MARK AS SOLVED) ============

/**
 * PATCH /api/posts/:id/solve
 * Mark an Ask post as solved. Only the original author can do this.
 */
router.patch('/:id/solve', verifyToken, async (req, res) => {
  try {
    const { id: postId } = req.params;
    const userId = req.user.id;

    const { data: post } = await supabaseAdmin
      .from('Post').select('user_id, post_type, state, purpose').eq('id', postId).single();

    if (!post) return res.status(404).json({ error: 'Post not found' });
    if (!await isWriter(post, userId, 'post', postId)) return res.status(403).json({ error: 'Only the author can mark a post as solved' });
    if (post.post_type !== 'ask_local') {
      return res.status(400).json({ error: 'Only Ask posts can be marked as solved' });
    }

    const { data: updated, error } = await supabaseAdmin
      .from('Post')
      // A solved Ask is an answered one (contract §4.1: state and resolution stay in step).
      .update({ state: 'solved', solved_at: new Date().toISOString(), resolution: 'answered' })
      .eq('id', postId)
      .select('id, state, solved_at, resolution')
      .single();

    if (error) return res.status(500).json({ error: 'Failed to update post state' });

    res.json({ message: 'Post marked as solved', post: updated });
  } catch (err) {
    logger.error('Solve post error', { error: err.message });
    res.status(500).json({ error: 'Failed to mark post as solved' });
  }
});

// ============ SAVE / BOOKMARK ============

router.post('/:id/save', verifyToken, async (req, res) => {
  try {
    const { id } = req.params;
    const userId = req.user.id;
    const post = await requireVisiblePost({ postId: id, userId, res });
    if (!post) return;

    // The save state the client wants (a repeated request changes nothing), or the legacy toggle.
    const wantsSaved = typeof req.body?.saved === 'boolean' ? req.body.saved : null;
    let saved;
    let error;
    if (wantsSaved === null) {
      ({ data: saved, error } = await supabaseAdmin.rpc('toggle_post_save', {
        p_post_id: id,
        p_user_id: userId,
      }));
    } else {
      ({ error } = wantsSaved
        ? await supabaseAdmin.from('PostSave')
          .upsert({ post_id: id, user_id: userId }, { onConflict: 'post_id,user_id', ignoreDuplicates: true })
        : await supabaseAdmin.from('PostSave').delete().eq('post_id', id).eq('user_id', userId));
      saved = wantsSaved;
    }

    if (error) {
      logger.error('Error toggling post save', { error: error.message, postId: id });
      return res.status(500).json({ error: 'Failed to toggle save' });
    }

    res.json({ message: saved ? 'Post saved' : 'Post unsaved', saved });
  } catch (err) {
    logger.error('Post save toggle error', { error: err.message, postId: req.params.id });
    res.status(500).json({ error: 'Failed to toggle save' });
  }
});

// ============ SEEDED FACT DISMISSAL ============

/**
 * POST /api/posts/seeded/:factId/dismiss
 * Dismiss a seeded neighborhood fact so it no longer appears in the feed.
 * Stores the fact ID in the user's dismissed_seeded_facts JSONB array.
 * Rolling cap of 50 items (oldest removed first).
 */
router.post('/seeded/:factId/dismiss', verifyToken, async (req, res) => {
  try {
    const userId = req.user.id;
    const { factId } = req.params;

    if (!factId || typeof factId !== 'string' || factId.length > 64) {
      return res.status(400).json({ error: 'Invalid factId' });
    }

    // Read-then-write: low race risk since dismissals are sequential user taps.
    // If two concurrent requests race, worst case is one dismissal is lost.
    const { data: user, error: readErr } = await supabaseAdmin
      .from('User')
      .select('dismissed_seeded_facts')
      .eq('id', userId)
      .maybeSingle();

    if (readErr) {
      logger.warn('Dismiss seeded fact: read error', { error: readErr.message, userId });
      return res.status(500).json({ error: 'Failed to dismiss fact' });
    }

    let dismissed = Array.isArray(user?.dismissed_seeded_facts) ? [...user.dismissed_seeded_facts] : [];

    // Don't add duplicates
    if (!dismissed.includes(factId)) {
      dismissed.push(factId);
      // Rolling cap — remove oldest entries beyond the cap
      if (dismissed.length > DISMISSED_FACTS_CAP) {
        dismissed = dismissed.slice(dismissed.length - DISMISSED_FACTS_CAP);
      }

      const { error: writeErr } = await supabaseAdmin
        .from('User')
        .update({ dismissed_seeded_facts: dismissed })
        .eq('id', userId);

      if (writeErr) {
        logger.warn('Dismiss seeded fact: write error', { error: writeErr.message, userId });
        return res.status(500).json({ error: 'Failed to dismiss fact' });
      }
    }

    return res.json({ dismissed: true, factId });
  } catch (err) {
    logger.error('Dismiss seeded fact error', { error: err.message, userId: req.user?.id });
    return res.status(500).json({ error: 'Failed to dismiss fact' });
  }
});

module.exports = router;
// The business post route (businesses.js) gives the same answer.
module.exports.BUSINESS_CANNOT_POST_ERROR = BUSINESS_CANNOT_POST_ERROR;
// scripts/seedmap.js knows a post it made again by the id its retry key gives.
module.exports.commandPostId = commandPostId;
