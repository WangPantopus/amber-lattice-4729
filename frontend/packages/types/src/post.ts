// ============================================================
// POST / FEED TYPES
// Shared between web, mobile, and API packages
// ============================================================

import type { PublicAuthorIdentity } from './identity';

export type PostType =
  // Place types
  | 'ask_local' | 'recommendation' | 'event' | 'lost_found'
  | 'alert' | 'deal' | 'local_update' | 'neighborhood_win' | 'visitor_guide'
  // Non-Place types
  | 'general' | 'personal_update' | 'announcement' | 'service_offer'
  | 'resources_howto' | 'progress_wins';

export type PostVisibility = 'public' | 'neighborhood' | 'followers' | 'private' | 'connections';
export type PostFormat = 'standard' | 'quick_pulse' | 'deep_dive' | 'shout_out' | 'show_and_tell';
export type LocationPrecision = 'exact_place' | 'approx_area' | 'neighborhood_only' | 'none';
export type VisibilityScope = 'neighborhood' | 'city' | 'radius' | 'global';
export type SafetyAlertKind =
  | 'theft' | 'vandalism' | 'suspicious' | 'hazard' | 'scam' | 'other'
  // v1.1 alert template kinds
  | 'road_hazard' | 'power_outage' | 'weather_damage' | 'missing_pet' | 'official_notice'
  | 'traffic' | 'infra_outage' | 'weather_env' | 'crime_incident' | 'public_safety';

// v1.1 Feed surfaces
export type FeedSurface = 'place' | 'connections' | 'personas';

// v1.1 Distribution targets
export type DistributionTarget = 'place' | 'connections' | 'persona_followers' | 'public';

export type PostAs = 'personal' | 'business' | 'home' | 'persona';
/**
 * Personal-zone composer postAs values. Per unified-IA §4.1, the
 * Personal-zone composer NEVER offers 'persona' as a posting-as option —
 * persona-context posts go through the audience-zone composer (P2.5)
 * which targets persona-specific routes.
 */
export type PersonalPostAs = Exclude<PostAs, 'persona'>;
export type PersonaPostAudience = 'followers' | 'public';
export type Audience = 'connections' | 'network' | 'nearby' | 'saved_place' | 'household' | 'neighborhood' | 'target_area' | 'public';
export type FeedScope = 'nearby' | 'connections' | 'home' | 'saved-place';
export type TrustLevel = 'verified_resident' | 'verified_business' | 'visitor' | 'incoming_resident' | 'remote_viewer';
export type MapLayerType = 'post' | 'business' | 'home';

export interface PostCreator extends Partial<Omit<PublicAuthorIdentity, 'id'>> {
  id: string;
  username?: string;
  name?: string;
  first_name?: string;
  last_name?: string;
  profile_picture_url?: string;
  city?: string;
  state?: string;
  locality?: {
    city?: string | null;
    state?: string | null;
    neighborhood?: string | null;
    precision?: string | null;
  };
}

export interface PostCommentAttachment {
  id: string;
  comment_id?: string | null;
  file_url: string;
  original_filename: string;
  mime_type: string;
  file_size: number;
  file_type?: string;
  created_at?: string;
}

export interface PostCommentBusinessAttachment {
  type: 'business_page' | 'catalog_item' | 'booking_link' | 'plan' | 'message_quote';
  id?: string | null;
  plan_id?: string | null;
  event_type_id?: string | null;
  business_id?: string | null;
  label: string;
  sublabel?: string | null;
  status: 'active' | 'ended' | 'sold_out';
  href?: string | null;
}

export interface PostComment {
  id: string;
  post_id: string;
  user_id: string;
  comment: string;
  parent_comment_id?: string | null;
  like_count: number;
  is_edited: boolean;
  is_deleted: boolean;
  created_at: string;
  author?: PostCreator & {
    kind?: 'person' | 'business' | 'pantopus';
    name?: string;
    username?: string | null;
    avatar_url?: string | null;
    verified?: boolean;
    href?: string | null;
  };
  attachments?: PostCommentAttachment[];
  /** Wave B1: optional hydrated single business action chip. */
  attachment?: PostCommentBusinessAttachment | null;
  identity_context_type?: string | null;
  reply_basis?: 'mention' | 'place_tag' | 'organic_match' | 'thread_followup' | null;
  can_delete?: boolean;
  userHasLiked?: boolean;
  /** Written under a made-up name. */
  made_up_name?: boolean;
  /** Only the person who wrote it under a made-up name gets this (true); `user_id` is then their own id. */
  viewer_is_author?: boolean;
}

export interface PostingIdentity {
  type: 'personal' | 'business' | 'home' | 'persona';
  id: string;
  name: string;
  role?: string;
  profile_picture_url?: string;
  imageUrl?: string | null;
}

/** The original a quote post quotes: a full feed post for this viewer (never with its own `quoted_post`), or unavailable. */
export type QuotedPost =
  | { available: true; post: Post }
  | { available: false; post?: undefined };

/** A post's reply preview: the latest repliers (newest first, at most three) and the latest reply, cut short. */
export interface PostConversation {
  people: { id: string; name: string; avatar_url: string | null }[];
  latest: { id: string; user_id: string; name: string; text: string; created_at: string };
}

export interface Post {
  id: string;
  user_id: string;
  home_id?: string | null;
  title?: string | null;
  content: string;
  media_urls: string[];
  media_types: string[];
  media_thumbnails?: string[];
  media_live_urls?: string[];
  post_type: PostType;
  post_format?: PostFormat;
  visibility: PostVisibility;
  location_precision?: LocationPrecision;
  visibility_scope?: VisibilityScope;
  tags?: string[];
  like_count: number;
  comment_count: number;
  share_count: number;
  save_count?: number;
  is_pinned: boolean;
  is_global_pin?: boolean;
  /**
   * Pinned to its author's profile (SRV-3), on your own posts only; missing when the server couldn't tell. Not
   * `is_pinned`, the feed-wide pin.
   */
  profile_pinned?: boolean;
  profile_pinned_at?: string | null;
  is_edited: boolean;
  is_archived: boolean;
  created_at: string;
  updated_at: string;
  // Feed redesign fields
  post_as?: PostAs;
  audience?: Audience | PersonaPostAudience;
  author_user_id?: string | null;
  identity_context_type?: 'local' | 'persona' | 'home' | 'business' | string | null;
  identity_context_id?: string | null;
  business_id?: string | null;
  business_author_id?: string | null;
  resolved_at?: string | null;
  archived_at?: string | null;
  archive_reason?: string | null;
  is_story?: boolean;
  story_expires_at?: string | null;
  deal_business_name?: string | null;
  // Location
  latitude?: number | null;
  longitude?: number | null;
  location_name?: string | null;
  location_address?: string | null;
  /** Whether the viewer has access to the exact location (always false for non-authors) */
  locationUnlocked?: boolean;
  distance_meters?: number | null;
  radius_miles?: number | null;
  // Event fields
  event_date?: string | null;
  event_end_date?: string | null;
  event_venue?: string | null;
  /**
   * Marks the server keeps on the post. `plan` is set by Plans on a plan's own post, whose event times are real
   * moments rather than the composer's wall clock labelled UTC.
   */
  post_metadata?: { plan?: boolean; [key: string]: unknown } | null;
  /**
   * Who replied and the latest reply, for a card that shows the conversation before it is opened. Only Today's
   * Around you sends it, and only on a post with replies (backend/services/aroundYou/lists.js).
   */
  conversation?: PostConversation | null;
  // Safety alert fields
  safety_alert_kind?: SafetyAlertKind | null;
  safety_happened_at?: string | null;
  safety_happened_end?: string | null;
  safety_behavior_description?: string | null;
  // Deal fields
  deal_expires_at?: string | null;
  // Lost & found fields
  lost_found_type?: 'lost' | 'found' | null;
  lost_found_contact_pref?: string | null;
  // Service offer fields
  service_category?: string | null;
  // Cross-surface references
  ref_listing_id?: string | null;
  ref_task_id?: string | null;
  // v1.1 distribution
  distribution_targets?: DistributionTarget[];
  broadcast_channel_id?: string | null;
  target_tier_rank?: number | null;
  delivered_count?: number;
  read_count?: number;
  gps_timestamp?: string | null;
  // v1.2 social layer fields
  purpose?: string | null;
  utility_score?: number;
  show_on_profile?: boolean;
  profile_visibility_scope?: 'public' | 'followers' | 'connections' | 'local_context' | 'hidden';
  is_visitor_post?: boolean;
  /** 'photo' when the author's own photo or video placed the post (backend feedService). */
  location_basis?: 'photo' | null;
  /** When that photo or video was taken (ISO 8601), when its metadata said. */
  photo_taken_at?: string | null;
  state?: 'open' | 'solved' | null;
  solved_at?: string | null;
  not_helpful_count?: number;
  // Relations
  creator?: PostCreator;
  author?: PublicAuthorIdentity | null;
  business_author?: PostCreator | null;
  /**
   * Written under a made-up name (docs/product/made-up-names/README.md): `author` is the made-up name and `user_id` is
   * its id, except for the writer, who gets their own id and `viewer_is_author: true`.
   */
  made_up_name?: boolean;
  viewer_is_author?: boolean;
  /** Whether a reply here may be written under a made-up name (the server's rule); missing from older servers. */
  takes_made_up_name_reply?: boolean;
  home?: { id: string; address?: string | null; city: string; state?: string } | null;
  userHasLiked?: boolean;
  /** Each reaction emoji's count, most used first (only emoji someone picked); missing from older servers. */
  reactions?: { reaction: string; count: number }[];
  /** The viewer's own reaction emoji, or null when they haven't reacted. */
  userReaction?: string | null;
  userHasSaved?: boolean;
  userHasReposted?: boolean;
  /**
   * On a list row: who reposted the post among the viewer and their connections, the latest first (at most two
   * names). When the viewer reposted it, `names[0]` is the literal "You" and `viewer` is true; `count` counts everyone.
   * Missing from older servers (which sent it on Connections rows only).
   */
  reposted_by?: { names: string[]; count: number; viewer?: boolean } | null;
  /** A reposted row (a profile's Posts or My posts → Reposts): when it was reposted. */
  reposted_at?: string | null;
  /**
   * A quote post ("repost with your words"): the post it quotes, or `available: false` when this viewer can't read it
   * (deleted, hidden, removed, blocked, not in its audience). Missing or null on an ordinary post.
   */
  quoted_post?: QuotedPost | null;
  comments?: PostComment[];
  // Organic match fields
  matched_business_ids?: string[] | null;
  matched_businesses_cache?: MatchedBusiness[] | null;
  // Cold-start seeded content
  is_seeded?: boolean;
  metadata?: {
    source?: string;
    cta?: string | null;
    fact_type?: string;
  } | null;
}

export interface MatchedBusiness {
  business_user_id: string;
  username: string;
  name: string;
  profile_picture_url?: string | null;
  categories: string[];
  average_rating: number | null;
  review_count: number;
  completed_gigs?: number;
  distance_miles?: number | null;
  neighbor_count?: number;
  is_new_business?: boolean;
  is_open_now?: boolean | null;
  cached_at?: string;
}
