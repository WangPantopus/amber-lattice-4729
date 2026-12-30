// ============================================================
// POSTS / FEED ENDPOINTS
// Scoped feeds, posts, comments, likes, follows, hide/mute
// ============================================================

import { get, post, put, del, patch } from '../client';

// ============ TYPES — re-exported from @pantopus/types ============

export type {
  PostType, PostVisibility, PostFormat, LocationPrecision, VisibilityScope,
  SafetyAlertKind, FeedSurface, DistributionTarget, PostAs, PersonalPostAs, PersonaPostAudience, Audience,
  FeedScope, TrustLevel, MapLayerType, PostCreator, PostComment,
  PostingIdentity, Post, QuotedPost, MatchedBusiness,
} from '@pantopus/types/post';

import type {
  Audience,
  DistributionTarget,
  FeedScope,
  FeedSurface,
  LocationPrecision,
  MapLayerType,
  MatchedBusiness,
  PersonaPostAudience,
  Post,
  PostAs,
  PostComment,
  PostFormat,
  PostingIdentity,
  PostType,
  PostVisibility,
  SafetyAlertKind,
  VisibilityScope,
} from '@pantopus/types/post';

export async function getMatchedBusinesses(
  postId: string,
  params?: { cached?: boolean },
): Promise<{ businesses: MatchedBusiness[]; cached: boolean; expired?: boolean }> {
  return get(`/api/posts/${postId}/matched-businesses`, params);
}

// ============ v1.1 CURSOR-PAGINATED FEEDS ============

export interface CursorPagination {
  nextCursor: { createdAt: string; id: string; rankBucket?: number } | null;
  hasMore: boolean;
}

export interface FeedResponseV2 {
  posts: Post[];
  pagination: CursorPagination;
  emptyGraph?: boolean;
  requiresViewingLocation?: boolean;
  message?: string;
  activeEventKey?: string | null;
  noActiveEvent?: boolean;
}

export type FeedTopic = 'sports';
export type SportsMode = 'for_you' | 'local' | 'event' | 'watch';

export async function getFeedV2(params: {
  surface: FeedSurface;
  limit?: number;
  cursorCreatedAt?: string;
  cursorId?: string;
  cursorRankBucket?: number;
  postType?: PostType;
  latitude?: number;
  longitude?: number;
  radiusMiles?: number;
  tags?: string;
  topic?: FeedTopic;
  sportsMode?: SportsMode;
  eventKey?: string;
}): Promise<FeedResponseV2> {
  return get('/api/posts/feed', params);
}

// ============ SPORTS TOPIC LANE ============

export interface ActiveSportsEvent {
  event_key: string;
  display_name: string;
  short_label: string;
  league: string;
  country: string;
  starts_at: string;
  ends_at: string;
  priority: number;
  cadence?: Record<string, unknown>;
}

export interface ActiveSportsEventsResponse {
  primaryEvent: ActiveSportsEvent | null;
  events: ActiveSportsEvent[];
}

export async function getActiveSportsEvents(): Promise<ActiveSportsEventsResponse> {
  return get('/api/sports/active-events');
}

// ============ PLACE ELIGIBILITY ============

export interface PlaceEligibility {
  eligible: boolean;
  readOnly: boolean;
  reason?: string | null;
  /** Which way in counted: `resident`, `business`, `gps` or `photo`. */
  basis?: string | null;
  trustLevel?: string;
  /** The Sky (phase A): there only while the server's `sky_places` switch is on for you. */
  sky?: boolean;
  /** The Sky: the area a post here floats over, its town, point and disc radius in metres. */
  area?: { label: string | null; latitude: number; longitude: number; radius_m: number } | null;
}

export async function checkPlaceEligibility(params: {
  latitude: number;
  longitude: number;
  gpsTimestamp?: string;
  gpsLatitude?: number;
  gpsLongitude?: number;
  /** The draft's attachment taken nearest the place. */
  mediaLatitude?: number;
  mediaLongitude?: number;
  mediaCapturedAt?: string;
  /** Alerts and Lost & Found count only an attachment from the last 48 hours. */
  postType?: PostType;
}): Promise<PlaceEligibility> {
  return get('/api/posts/place-eligibility', params);
}

// ============ POSTING IDENTITIES ============

export async function getPostingIdentities(): Promise<{ identities: PostingIdentity[] }> {
  return get('/api/posts/identities');
}

// ============ MAP ============

export interface MapMarker {
  layer_type: MapLayerType;
  id: string;
  latitude: number;
  longitude: number;
  // Post fields
  title?: string;
  post_type?: PostType;
  post_as?: PostAs;
  audience?: Audience | PersonaPostAudience;
  content?: string;
  location_name?: string;
  home_address?: string;
  like_count?: number;
  comment_count?: number;
  userHasLiked?: boolean;
  userHasSaved?: boolean;
  created_at?: string;
  // The map serves the author as the public identity (displayName, handle); older shapes carry name and username.
  creator?: { id: string; username?: string; name?: string; displayName?: string; handle?: string; profile_picture_url?: string };
  // Business fields
  business_name?: string;
  category?: string;
  logo_url?: string;
  is_verified?: boolean;
  address?: string;
  // Home fields
  city?: string;
  state?: string;
  home_type?: string;
}

/** @deprecated Use getMapMarkers instead */
export interface MapPost {
  id: string;
  latitude: number;
  longitude: number;
  post_type: PostType;
  content: string;
  location_name?: string;
  home_address?: string;
  like_count: number;
  comment_count: number;
  created_at: string;
  creator: { id: string; username: string; name?: string; profile_picture_url?: string };
}

export async function getMapMarkers(params: {
  south: number;
  west: number;
  north: number;
  east: number;
  surface?: FeedSurface;
  postType?: PostType;
  limit?: number;
  layers?: string; // comma-separated: posts,businesses,homes,plans
}): Promise<{
  markers: MapMarker[];
  nearest_activity_center?: { latitude: number; longitude: number } | null;
  /** Connections only: the posts its list holds that show no point (their latitude and longitude are null), newest first. */
  unplaced_posts?: MapMarker[];
  /** More posts with no place than `unplaced_posts` holds. */
  unplaced_more?: boolean;
}> {
  return get('/api/posts/map', params);
}

/** @deprecated Use getMapMarkers instead */
export async function getMapPosts(params: {
  south: number;
  west: number;
  north: number;
  east: number;
  surface?: FeedSurface;
  postType?: PostType;
  limit?: number;
}): Promise<{ posts: MapPost[] }> {
  const result = await getMapMarkers(params);
  return {
    posts: (result.markers || []).filter((marker) => marker.layer_type === 'post') as MapPost[],
  };
}

// ============ POSTS CRUD ============

export async function createPost(data: {
  clientRequestId?: string;
  content: string;
  title?: string;
  mediaUrls?: string[];
  mediaTypes?: string[];
  mediaThumbnails?: string[];
  mediaLiveUrls?: string[];
  postType?: PostType;
  postFormat?: PostFormat;
  visibility?: PostVisibility;
  locationPrecision?: LocationPrecision;
  visibilityScope?: VisibilityScope;
  homeId?: string;
  latitude?: number;
  longitude?: number;
  locationName?: string;
  locationAddress?: string;
  // The place picker's row: its id (`osm:…` records the post as OpenStreetMap's) and its kind.
  geocodePlaceId?: string;
  geocodeAccuracy?: string;
  radiusMiles?: number;
  tags?: string[];
  // Feed redesign fields. 'pen_name': under the person's made-up name (penNames; words only, people nearby).
  postAs?: PostAs | 'pen_name';
  identityContextId?: string;
  audience?: Audience;
  targetPlaceId?: string;
  businessId?: string;
  isStory?: boolean;
  // Event fields
  eventDate?: string;
  eventEndDate?: string;
  eventVenue?: string;
  // Safety alert fields
  safetyAlertKind?: SafetyAlertKind;
  safetyHappenedAt?: string;
  safetyHappenedEnd?: string;
  behaviorDescription?: string;
  // Deals fields
  dealExpiresAt?: string;
  businessName?: string;
  // Lost & found
  lostFoundType?: 'lost' | 'found';
  contactPref?: string;
  contactPhone?: string;
  // Service offer
  serviceCategory?: string;
  // Cross-surface references
  refListingId?: string;
  refTaskId?: string;
  // v1.1: Distribution targets & cross-post
  distributionTargets?: DistributionTarget[];
  crossPostToConnections?: boolean;
  gpsTimestamp?: string;
  gpsLatitude?: number;
  gpsLongitude?: number;
  // Where the attachments were taken: evidence for the Place check, like the GPS fix.
  mediaLocations?: Array<{ latitude: number; longitude: number; capturedAt?: string | null }>;
  // v1.2: Social layer fields
  purpose?: string;
  profileVisibilityScope?: 'public' | 'connections' | 'local_context' | 'hidden';
  showOnProfile?: boolean;
  /** "Repost with your words": the post this one quotes (refused with QUOTED_POST_UNAVAILABLE or QUOTED_POST_NOT_ALLOWED). */
  quotedPostId?: string;
}): Promise<{ message: string; post: Post }> {
  return post('/api/posts', data);
}

export async function getPost(postId: string): Promise<{ post: Post }> {
  return get(`/api/posts/${postId}`);
}

export async function updatePost(postId: string, data: {
  content?: string;
  title?: string | null;
  mediaUrls?: string[];
  mediaTypes?: string[];
  mediaThumbnails?: string[];
  postType?: PostType;
  visibility?: PostVisibility;
  tags?: string[];
  eventDate?: string | null;
  eventEndDate?: string | null;
  eventVenue?: string | null;
  safetyBehaviorDescription?: string | null;
  dealExpiresAt?: string | null;
  dealBusinessName?: string | null;
  lostFoundType?: 'lost' | 'found' | null;
  serviceCategory?: string | null;
}): Promise<{ message: string; post: Post }> {
  return patch(`/api/posts/${postId}`, data);
}

export async function deletePost(postId: string): Promise<{ message: string }> {
  return del(`/api/posts/${postId}`);
}

// ============ HIDE / MUTE / RESOLVE ============

export async function hidePost(postId: string): Promise<{ message: string }> {
  return post(`/api/posts/hide/${postId}`);
}

/** Undoes a hide (also fine when the post wasn't hidden). An older server answers 404. */
export async function unhidePost(postId: string): Promise<{ message: string }> {
  return del(`/api/posts/hide/${postId}`);
}

export async function muteEntity(data: {
  entityType: 'user' | 'business' | 'persona';
  entityId: string;
}): Promise<{ message: string }> {
  return post('/api/posts/mute', data);
}

/** People and businesses this person muted (GET /api/posts/mute), for Settings to list and undo. */
export async function getMutedEntities(): Promise<{
  muted: Array<{
    entity_type: 'user' | 'business';
    entity_id: string;
    name: string;
    username: string | null;
    avatar_url: string | null;
    muted_at: string;
    surface?: 'moments' | null;
  }>;
  topic_mutes?: Array<{ topic: string; area_id: string | null; muted_at: string }>;
}> {
  return get('/api/posts/mute');
}

export async function unmuteEntity(params: {
  entityType: 'user' | 'business' | 'persona' | 'topic';
  entityId: string;
  /** A Pulse topic muted in one area only: that area. */
  areaId?: string | null;
}): Promise<{ message: string }> {
  return del('/api/posts/mute', params);
}

export async function resolveQuestion(postId: string): Promise<{ message: string }> {
  return patch(`/api/posts/resolve/${postId}`);
}

export async function toggleGlobalPin(postId: string): Promise<{ message: string; post: any }> {
  return patch(`/api/posts/global-pin/${postId}`);
}

// ============ v1.2 SOCIAL LAYER ============

export interface PrecheckResult {
  ok: boolean;
  canPost: boolean;
  cooldown?: { restriction_level: string; expires_at: string; reason: string } | null;
  flags: Array<{ type: string; level?: string; message: string; suggestedAction?: string; expiresAt?: string }>;
  suggestions: Array<{ type: string; message: string; suggestedAction?: string; suggestedIntents?: string[] }>;
  isVisitor: boolean;
}

export async function precheckPost(data: {
  content: string;
  postType?: string;
  purpose?: string;
  surface?: string;
  latitude?: number;
  longitude?: number;
}): Promise<PrecheckResult> {
  return post('/api/posts/precheck', data);
}

/** Flags a post as not helpful here; `hidden: true` when the server also hid it for you (missing from older servers). */
export async function markNotHelpful(postId: string, surface = 'nearby'): Promise<{ flagged: boolean; hidden?: boolean }> {
  return post(`/api/posts/${postId}/not-helpful`, { surface });
}

export async function solvePost(postId: string): Promise<{ message: string; post: { id: string; state: string; solved_at: string } }> {
  return patch(`/api/posts/${postId}/solve`);
}

// ============ SEEDED FACT DISMISSAL ============

export async function dismissSeededFact(factId: string): Promise<{ dismissed: boolean; factId: string }> {
  return post(`/api/posts/seeded/${factId}/dismiss`);
}

// ============ LIKES ============

/**
 * Like or unlike a post. Pass `liked` (the state the person chose) so a request re-sent after
 * its reply was lost sets the same state instead of flipping it back; without it the server toggles.
 */
export async function toggleLike(postId: string, liked?: boolean): Promise<{ liked: boolean; likeCount: number }> {
  return post(`/api/posts/${postId}/like`, liked === undefined ? undefined : { liked });
}

/**
 * Set the viewer's emoji reaction on a post (one of POST_REACTION_EMOJIS in @pantopus/ui-utils), or take it away with
 * null. A repeat sets the same reaction again. `reactions` is each emoji's count afterwards; it's missing when the
 * server couldn't read them, and then what's on screen stays.
 */
export async function setReaction(postId: string, reaction: string | null): Promise<{
  liked: boolean;
  likeCount: number;
  reaction: string | null;
  reactions?: { reaction: string; count: number }[];
}> {
  return post(`/api/posts/${postId}/like`, { reaction });
}

export async function getLikes(postId: string, params?: {
  limit?: number;
  offset?: number;
}): Promise<{ likes: any[] }> {
  return get(`/api/posts/${postId}/likes`, params);
}

// ============ COMMENTS ============

const MAX_COMMENT_PAGES = 20;

export async function getComments(
  postId: string,
  params?: {
    limit?: number;
    offset?: number;
  },
  options?: { signal?: AbortSignal },
): Promise<{ comments: PostComment[] }> {
  const config = options?.signal ? { signal: options.signal } : undefined;
  if (params) return get(`/api/posts/${postId}/comments`, params, config);

  // Detail views render the whole thread and have no server-page control.
  // Keep explicitly paged reads unchanged, but finish pages with an AbortSignal and a safety cap.
  const comments: PostComment[] = [];
  const limit = 50;
  for (let pageIndex = 0; pageIndex < MAX_COMMENT_PAGES; pageIndex += 1) {
    if (options?.signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    const offset = pageIndex * limit;
    const page = await get<{ comments: PostComment[] }>(`/api/posts/${postId}/comments`, { limit, offset }, config);
    if (!Array.isArray(page?.comments)) throw new Error('Could not load comments');
    comments.push(...page.comments);
    if (page.comments.length < limit) return { comments };
  }
  return { comments };
}

export interface BusinessReplyAttachmentInput {
  type: 'business_page' | 'catalog_item' | 'booking_link' | 'plan' | 'message_quote';
  id?: string;
  plan_id?: string;
  event_type_id?: string;
}

export interface BusinessReplyAttachmentChoices {
  catalog_items: { id: string; name: string; kind: string; price_cents: number | null; label: string }[];
  plans: { plan_id: string; title: string; event_date: string | null }[];
  booking_links: { event_type_id: string; name: string; default_duration: number; price_cents: number }[];
}

export interface BusinessReplyQuota {
  used: number;
  limit: number;
  remaining: number;
  resets_at: string | null;
}

export interface BusinessReplyOption {
  business_id: string;
  name: string;
  username: string | null;
  avatar_url: string | null;
  verified: boolean;
  reply_basis: 'mention' | 'place_tag' | 'organic_match' | 'thread_followup';
  already_replied: boolean;
  total_replies_on_post: number;
  can_reply: boolean;
  can_reply_followup: boolean;
  weekly_replies: BusinessReplyQuota;
  attachment_choices: BusinessReplyAttachmentChoices;
}

export async function getBusinessReplyOptions(postId: string): Promise<{ options: BusinessReplyOption[] }> {
  return get(`/api/posts/${encodeURIComponent(postId)}/business-reply-options`);
}

export async function addComment(postId: string, data: {
  comment: string;
  parentCommentId?: string;
  clientRequestId?: string;
  /** Under the person's made-up name, or as a Pantopus-verified business on eligible Pulse posts. */
  postAs?: 'pen_name' | 'business';
  businessId?: string;
  attachment?: BusinessReplyAttachmentInput | null;
}): Promise<{ message: string; comment: PostComment }> {
  return post(`/api/posts/${postId}/comments`, data);
}

export async function deleteComment(postId: string, commentId: string): Promise<{ message: string }> {
  return del(`/api/posts/${postId}/comments/${commentId}`);
}

/** Like or unlike a comment; `liked` is the state the person chose (see toggleLike). */
export async function toggleCommentLike(postId: string, commentId: string, liked?: boolean): Promise<{ liked: boolean; likeCount: number }> {
  return post(`/api/posts/${postId}/comments/${commentId}/like`, liked === undefined ? undefined : { liked });
}

// ============ USER POSTS ============

export async function getUserPosts(userId: string, params?: {
  limit?: number;
  offset?: number;
  cursorCreatedAt?: string;
  cursorId?: string;
  /** Your own posts as that audience sees them (owner only); `anyone` answers `sign_in_required`. */
  as?: 'anyone' | 'neighbors' | 'connections';
  /**
   * A profile's Posts: also the posts this person reposted, each at the time they reposted it (the owner and their
   * connections only). Never sent from My posts. An older server ignores it.
   */
  include_reposts?: boolean;
}): Promise<{ posts: Post[]; pagination: CursorPagination; sign_in_required?: boolean; preview_as?: string }> {
  return get(`/api/posts/user/${userId}`, params);
}

/**
 * Up to 3 posts this person pinned to their profile, newest pin first, filtered as their posts are for you (signed in
 * only). `as` previews your own as that audience; `anyone` answers `sign_in_required`.
 */
export async function getUserPinnedPosts(userId: string, params?: {
  as?: 'anyone' | 'neighbors' | 'connections';
}): Promise<{ posts: Post[]; sign_in_required?: boolean; preview_as?: string }> {
  return get(`/api/posts/user/${userId}/pinned`, params);
}

/** Pins one of your own posts to your profile; a 4th answers 409 PROFILE_PIN_LIMIT with a sentence to show. */
export async function pinPostToProfile(postId: string): Promise<{ post_id: string; profile_pinned: true; profile_pinned_at: string }> {
  return post(`/api/posts/${postId}/profile-pin`);
}

/** Takes one of your posts off your profile's Pinned row (also fine when it wasn't pinned). */
export async function unpinPostFromProfile(postId: string): Promise<{ post_id: string; profile_pinned: false }> {
  return del(`/api/posts/${postId}/profile-pin`);
}

// ============ REPORTS ============

export async function reportPost(postId: string, data: {
  reason: 'spam' | 'harassment' | 'inappropriate' | 'misinformation' | 'safety' | 'other';
  details?: string;
}): Promise<{ message: string }> {
  return post(`/api/posts/${postId}/report`, data);
}

/** Report someone else's reply, with a post's reasons: one report per person per reply, a retry answers the same. */
export async function reportComment(postId: string, commentId: string, data: {
  reason: 'spam' | 'harassment' | 'inappropriate' | 'misinformation' | 'safety' | 'other';
  details?: string;
}): Promise<{ message: string }> {
  return post(`/api/posts/${postId}/comments/${commentId}/report`, data);
}

/** Repost or undo a repost; `reposted` is the state the person chose (see toggleLike). */
export async function repostPost(postId: string, reposted?: boolean): Promise<{ reposted: boolean; shareCount: number }> {
  return post(`/api/posts/${postId}/share`, reposted === undefined ? { shareType: 'repost' } : { shareType: 'repost', reposted });
}

export async function sharePost(postId: string): Promise<{ shared: boolean; shareCount: number }> {
  return post(`/api/posts/${postId}/share`, { shareType: 'external' });
}

export async function checkPostSharePermission(postId: string): Promise<{ canShare: boolean }> {
  return post(`/api/posts/${postId}/share`, { shareType: 'external', checkOnly: true });
}

// ============ v1.1 FEED PREFERENCES ============

export interface SportsPreferences {
  watch?: 'on' | 'off' | null; teams?: string[]; hidden?: string[]; leagues?: string[];
}
export interface FeedPreferences {
  sports?: SportsPreferences;
  user_id: string;
  hide_deals_place: boolean;
  hide_alerts_place: boolean;
  show_politics_connections?: boolean;
  show_politics_place?: boolean;
}

export async function getFeedPreferences(): Promise<{ preferences: FeedPreferences }> {
  return get('/api/posts/feed-preferences');
}

export async function updateFeedPreferences(data: {
  sports?: SportsPreferences; expected_sports?: SportsPreferences;
  hideDealsPlace?: boolean;
  hideAlertsPlace?: boolean;
  showPoliticsConnections?: boolean;
  showPoliticsPlace?: boolean;
}): Promise<{ message: string; preferences: FeedPreferences }> {
  return put('/api/posts/feed-preferences', data);
}

/** The Nearby feed was seen: the account's "since you last looked" marker moves to now (POST /api/posts/feed/seen). */
export async function markFeedSeen(): Promise<{ ok: boolean; through: string | null }> {
  return post('/api/posts/feed/seen');
}

export async function muteTopicOnSurface(data: {
  postType: string;
  surface?: FeedSurface;
}): Promise<{ message: string }> {
  return post('/api/posts/mute/topic', data);
}

// ============ SAVES / BOOKMARKS ============

/** Save or unsave a post; `saved` is the state the person chose (see toggleLike). */
export async function toggleSave(postId: string, saved?: boolean): Promise<{ saved: boolean; message: string }> {
  return post(`/api/posts/${postId}/save`, saved === undefined ? undefined : { saved });
}

export async function getSavedPosts(params?: {
  limit?: number;
  offset?: number;
}): Promise<{ posts: Post[]; pagination?: { limit: number; offset: number; nextOffset: number; hasMore: boolean } }> {
  return get('/api/posts/saved', params);
}

/** The posts you reposted, newest repost first, each with `reposted_at` (GET /api/posts/reposts; 404 on older servers). */
export async function getRepostedPosts(params?: {
  limit?: number;
  offset?: number;
}): Promise<{ posts: Post[]; pagination?: { limit: number; offset: number; nextOffset: number; hasMore: boolean } }> {
  return get('/api/posts/reposts', params);
}
