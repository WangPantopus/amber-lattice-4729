// Around you Magazine and Story Reader (founder, 2026-12-02): Today → Around you is a local magazine whose stories are
// Pantopus Briefs built from one or more local sources, each read in the Story Reader. The four Around you routes
// (GET /api/hub/today/around, GET /api/saved-places/:id/around, POST /api/saved-places/area/around,
// GET /api/homes/:id/around) add `magazine` to their first page and `stories` to their lists (savedPlaces.ts); a
// story, its brief and its sources come from GET /api/around-you/stories/:key. Reactions, replies, saves and reposts
// go to the story's post (`post_id`) through the post endpoints, as on a Pulse card.
// Contract: ~/pantopus-around-you/magazine/CONTRACT.md §3 (snake_case, ISO-8601 UTC times).
import { get, put, post } from '../client';
import type { HubTodayLocalBrief, Post, StoryThumbnail } from '@pantopus/types';

/**
 * A story's topic. 'local' ("Local news") is a story's topic when none of the seven fits: never a chip, a list or a mute.
 * Ids are open strings (a newer server may send one this build doesn't know: it draws its `topic_label`). Older ids
 * still accepted in `?list=`: government → politics, safety → crime.
 */
export type StoryTopicId =
  | 'events' | 'roads' | 'politics' | 'kids' | 'business' | 'crime' | 'sports' | 'local'
  | (string & Record<never, never>);

/** A chip over the magazine: a topic, or the lists 'all' and 'talked' ("Talked about"). */
export type MagazineTopicId = StoryTopicId | 'all' | 'talked';

/** Which ring of coverage a story comes from: the town, its county, its metro area or its state. */
export type StoryGeoTier = 'place' | 'county' | 'metro' | 'state';

/** How much of a story Pantopus may show: a full civic or open-license article, or a cited brief. */
export type StoryRightsTier = 'civic_full' | 'open_license' | 'commercial_brief' | 'partner_full';

export type StoryBriefStatus = 'pending' | 'generating' | 'ready' | 'failed';

/** How a source may be read: an official site, a free outlet, or one behind a subscription. */
export type StorySourceAccess = 'official' | 'free' | 'subscription';

/** The picture at the top of a story: a map, a figure, licensed photos, or a typographic masthead. */
export type StoryHero =
  | {
    kind: 'map';
    lat: number;
    lng: number;
    /** "Columbia Way & Grant St" */
    label: string;
    corridor_label?: string;
    radius_m?: number;
    tone: 'primary' | 'amber' | 'red';
    /** From the viewer's area to the pin, on the magazine's cards only. */
    distance_miles?: number;
    /** "2.1 mi from your area" */
    distance_label?: string;
    /** Where the pin's place came from: 'osm' (a landmark) or 'mapbox' (an address, an intersection, part of town). */
    source?: 'osm' | 'mapbox' | (string & Record<never, never>);
    /** A credit the pin's place needs ("© OpenStreetMap contributors" for an OSM landmark), drawn with the map. */
    attribution?: string;
  }
  | {
    kind: 'stat';
    eyebrow: string;
    value: string;
    sub_value?: string;
    accent: 'amber' | 'emerald' | 'primary' | 'red';
    chips: string[];
    /** The 64 px tile on a magazine row: "SR-14" over "9P–5A". */
    tile_value: string;
    tile_caption: string;
  }
  | {
    kind: 'licensed_media';
    /**
     * One to four pictures, each shown from its outlet's own address (never copied or resized): `credit` "Photo:
     * <Outlet>", `license` "Shown from <domain>", and `link` the article it came from (CONTRACT §7b; absent before it).
     */
    items: { url: string; alt: string; credit: string; license: string; link?: string }[];
  }
  | { kind: 'typography'; eyebrow: string; callout: string; caption: string };

/** Future-ready validated outlet/civic video clip attached to a story. */
export interface StoryMediaVideo {
  url: string;
  poster_url: string | null;
  duration_sec: number | null;
  captions_url: string | null;
  title: string;
  credit: string;
  license: string;
  link?: string | null;
}

/** Something a story asks of the reader: an event, a hearing, a deadline or a closure, for the calendar. */
export interface StoryActionItem {
  kind: 'event' | 'hearing' | 'deadline' | 'closure';
  title: string;
  starts_at: string;
  ends_at: string | null;
  all_day: boolean;
  /** IANA time zone of the place. */
  timezone: string;
  place_label: string | null;
  detail: string | null;
  url: string | null;
}

/** One reaction a story offers, with its Around you words (the emoji are the post's own seven). */
export interface StoryReaction {
  emoji: string;
  label: string;
}

/** A story as the magazine lists it. */
export interface StoryCard {
  id: string;
  post_id: string;
  slug: string | null;
  /**
   * The public page: https://pantopus.com/news/<state>/<city>/<slug> (a state's own stories under the city slug
   * 'statewide'); null until it has one.
   */
  share_url: string | null;
  headline: string;
  dek: string | null;
  topic: StoryTopicId;
  /** "Politics & gov" */
  topic_label: string;
  topics: StoryTopicId[];
  geo_tier: StoryGeoTier;
  /** "Vancouver, WA" */
  place_label: string;
  rights_tier: StoryRightsTier;
  /** "Pantopus Local Brief · 3 sources", "Official Civic Brief · WSDOT & C-TRAN" */
  rights_badge: string;
  brief_status: StoryBriefStatus;
  is_sensitive: boolean;
  source_count: number;
  /** The first three sources, in citation order. */
  sources_preview: { outlet_name: string; access: StorySourceAccess }[];
  has_official: boolean;
  read_minutes: number | null;
  timeline_count: number;
  published_at: string;
  updated_at: string;
  hero: StoryHero;
  /** Map or stat context retained alongside a photo hero so the reader can switch between Photos and Map/Key figure. */
  context_hero?: Extract<StoryHero, { kind: 'map' | 'stat' }> | null;
  /** Future-ready outlet/civic video clips attached to this story (empty when none). */
  videos?: StoryMediaVideo[];
  action_item: StoryActionItem | null;
  /** The reactions to offer, in order (a sensitive story offers a quieter set). */
  reaction_palette: StoryReaction[];
  /** The story's post as the feed sends it (reactions, replies, saves, reposts); null when it could not be read. */
  post: Post | null;
  /**
   * The story's first picture, for row tiles, shelf cards, the lead card and briefing rows (CONTRACT §7b; the same
   * address as the hero's first picture). Null without one; absent from servers before it.
   */
  thumbnail?: StoryThumbnail | null;
}

/** A chip over the magazine. Muted topics are sent with `muted: true` and are not drawn. */
export interface MagazineTopic {
  id: MagazineTopicId;
  label: string;
  /** The person may mute it (from the Topics sheet). */
  mutable: boolean;
  muted: boolean;
}

/** The strip over the lead story for something happening now (roadwork tonight, a fire, a recall). */
export interface MagazineAlert {
  id: string;
  kind: 'roadwork' | 'wildfire' | 'fema' | 'recall' | 'weather';
  tone: 'amber' | 'red' | 'primary';
  /** "Roadwork tonight · 9 PM – 5 AM" */
  eyebrow: string;
  title: string;
  story_id: string | null;
  url: string | null;
}

/** One entry on the "Coming up around <Town>" shelf. */
export interface MagazineUpcoming {
  id: string;
  story_id: string | null;
  post_id: string | null;
  title: string;
  /** The venue as people say it ("Papa Pete's Pizza, Ridgefield"), for the card. */
  place_label: string | null;
  /** The calendar entry's whole LOCATION, for "+ Cal" (2026-12-03; servers before it leave it out). */
  location?: string | null;
  starts_at: string;
  ends_at: string | null;
  all_day: boolean;
  timezone: string;
  source_name: string;
  url: string | null;
  /** Its story's picture when it has a story (CONTRACT §7b); absent from servers before it. */
  thumbnail?: StoryThumbnail | null;
}

/** The magazine on Around you's first page. */
export interface AroundYouMagazine {
  /** "Vancouver, WA Edition" */
  edition_label: string;
  place_label: string;
  /** "Tue, Dec 2", in the region's time zone. */
  date_label: string;
  state_code: string | null;
  /** "Washington" */
  state_label: string | null;
  topics: MagazineTopic[];
  muted_topics: StoryTopicId[];
  alert: MagazineAlert | null;
  /** The top local story; never a muted topic. */
  lead: StoryCard | null;
  /** "Around <Town> & <County>": ranked, without the lead and the state's stories. */
  stories: StoryCard[];
  upcoming: MagazineUpcoming[];
  /** "Across <State>" */
  across_state: StoryCard[];
  /** The footer's "Edition sources active". */
  coverage: { tier: StoryGeoTier; label: string }[];
  /** Where "Earlier" (list 'all') continues; null when there is nothing earlier. */
  next: string | null;
}

/** A story's Pantopus Brief. Paragraphs cite sources as `[n]`, n a source's `citation_index`. */
export interface StoryBrief {
  in_15_seconds: string[];
  sections: { heading: string; paragraphs: string[] }[];
  key_facts: { label: string; value: string }[];
  action_item: StoryActionItem | null;
  read_minutes: number;
}

/** One step of a story that grew over days. */
export interface StoryTimelineEntry {
  at: string;
  label: string;
  summary: string;
  citation_indexes: number[];
}

/** One source of a story, as its Sources & Further Reading card shows it. */
export interface StorySource {
  id: string;
  citation_index: number;
  outlet_name: string;
  outlet_domain: string | null;
  access: StorySourceAccess;
  original_title: string;
  original_url: string;
  /** The outlet's own preview picture, shown only on this card. */
  thumbnail_url: string | null;
  published_at: string | null;
}

/** GET /api/around-you/stories/:key */
export interface StoryDetail {
  /** The story; `hero.distance_*` is left out here (the card it was opened from has it). */
  story: StoryCard;
  /** Null until the brief is ready. */
  brief: StoryBrief | null;
  timeline: StoryTimelineEntry[];
  sources: StorySource[];
  /** For a story opened from a link; from a list, the list's own order is used. */
  prev_story: { id: string; headline: string } | null;
  next_story: { id: string; headline: string } | null;
}

/** The person's Around you topics: which are muted, and which may be. Mutes also apply to the Briefings. */
export interface AroundYouPreferences {
  muted_topics: StoryTopicId[];
  topics: { id: StoryTopicId; label: string; mutable: boolean }[];
}

export type SourceFeedbackReason = 'not_local' | 'low_quality' | 'broken_link';

/** A top local brief inside Today's At home briefing card (GET /api/hub/today, GET /api/hub/briefings/:id). */
export type LocalBrief = HubTodayLocalBrief;

/** A story's picture, `{ url, credit }`, on its card, its upcoming entry and its briefing row (CONTRACT §7b). */
export type { StoryThumbnail };

/**
 * GET /api/around-you/stories/:key: a story, its brief, timeline and sources. `key` is the story's id, its post's id
 * or its slug. With `wait`, the server holds the answer up to 20 s while the brief is being written.
 */
export async function getStory(key: string, options: { wait?: boolean } = {}): Promise<StoryDetail> {
  return get<StoryDetail>(
    `/api/around-you/stories/${encodeURIComponent(key)}`,
    options.wait ? { wait: 1 } : undefined,
    options.wait ? { timeout: 28_000 } : undefined,
  );
}

/** GET /api/around-you/preferences */
export async function getPreferences(): Promise<AroundYouPreferences> {
  return get<AroundYouPreferences>('/api/around-you/preferences');
}

/** PUT /api/around-you/preferences: the whole list of muted topics. */
export async function updatePreferences(mutedTopics: StoryTopicId[]): Promise<AroundYouPreferences> {
  return put<AroundYouPreferences>('/api/around-you/preferences', { muted_topics: mutedTopics });
}

/** POST /api/around-you/sources/:storySourceId/feedback: a source that isn't local, is poor, or whose link is broken. */
export async function sendSourceFeedback(storySourceId: string, reason: SourceFeedbackReason): Promise<{ ok: boolean }> {
  return post<{ ok: boolean }>(`/api/around-you/sources/${encodeURIComponent(storySourceId)}/feedback`, { reason });
}

// ── Public news pages (no sign-in): read by the web's server for /news/… and /posts/<id> ──

/** Public-safe local comment shown on a public Around you story page (curator stories only). */
export interface PublicStoryComment {
  id: string;
  parent_comment_id: string | null;
  comment: string;
  created_at: string;
  like_count: number;
  author_name: string;
  author_avatar_url: string | null;
  is_pen_name: boolean;
}

/** GET /api/public/news/story/:state/:city/:slug — only a story whose brief is ready. */
export interface PublicNewsStory {
  /** Its post carries public counts and per-emoji reaction counts. */
  story: StoryCard;
  brief: StoryBrief;
  timeline: StoryTimelineEntry[];
  sources: StorySource[];
  /** Live-moderated public-safe comments on this curator story (absent on older servers). */
  comments?: PublicStoryComment[];
  /** Sibling written stories from the same town/state for the public right rail. */
  related_stories?: StoryCard[];
  /** Topic-aware 1-tap conversation starters for the public Draft-First reply composer. */
  conversation_starters?: string[];
  canonical_url: string;
  /** The server's structured data for the page (NewsArticle, or Event for an action item). */
  json_ld: Record<string, unknown> | null;
}

/** GET /api/public/news/:state/:city — 404 while the place has fewer than three ready briefs. */
export interface PublicNewsHub {
  place_label: string;
  stories: StoryCard[];
  next: string | null;
  indexable: boolean;
}

/** GET /api/public/news/sitemap */
export interface PublicNewsSitemapStory {
  path: string;
  updated_at: string;
  published_at?: string;
  headline?: string;
  dek?: string | null;
  place_label?: string | null;
  topic_label?: string | null;
}

export interface PublicNewsSitemapHub {
  path: string;
  updated_at: string;
  place_label?: string | null;
  /** True when the place has enough recent stories to be indexed by search engines (absent on older servers). */
  indexable?: boolean;
  story_count?: number;
}

export interface PublicNewsSitemap {
  stories: PublicNewsSitemapStory[];
  hubs: PublicNewsSitemapHub[];
}
