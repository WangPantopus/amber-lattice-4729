// Around you: Today's second half (founder decision 2026-11-14). Local headlines for the place Today shows, each the
// outlet's own headline with a link to the story at the outlet. The server answers `available: false` while the
// feature is off or the area has nothing, and Today then shows no switch.
import type { InfiniteData, QueryClient, QueryKey } from '@tanstack/react-query';
import * as api from '@pantopus/api';
import type {
  AroundYou, AroundYouListPage, AroundYouMagazine, StoryActionItem, StoryCard, StoryDetail,
} from '@pantopus/api';
import type { HubTodayLocalBrief, Post } from '@pantopus/types';
import { mergePostPatch } from '@/components/feed/repost';
import { queryKeys } from '@/lib/query-keys';

/** Which half of Today shows. */
export type TodayHalf = 'home' | 'around';

/**
 * Around you for the hub's place, or for the kept area's city when Today shows one. `account` keeps one person's
 * answer from the next on a shared browser.
 */
export function aroundYouQuery(account: string | null, area: { latitude: number; longitude: number } | null) {
  return {
    queryKey: queryKeys.aroundYou(account, area?.latitude ?? null, area?.longitude ?? null),
    queryFn: (): Promise<AroundYou> => (area
      ? api.savedPlaces.getAreaAround({ latitude: area.latitude, longitude: area.longitude })
      : api.hub.getHubAround()),
    // The fetcher adds stories every two hours; the server keeps its answer five minutes.
    staleTime: 300_000,
    retry: 1,
  };
}

/** The list every Around you page opens on: its sections, then every earlier story. */
export const AROUND_ALL = 'all';

/**
 * One of Around you's lists behind the first page (a topic, "Talked about", or under 'all' the earlier stories), read
 * a page at a time for as long as there are any. `pageKey` is the first page's key (aroundYouQuery), which names the
 * account and the area; the list's own key sits under it, so one change reaches the page and its lists.
 */
export function aroundYouListQuery(pageKey: QueryKey, list: string) {
  const [, , , latitude, longitude] = pageKey as ReturnType<typeof queryKeys.aroundYou>;
  return {
    queryKey: [...pageKey, 'list', list] as const,
    queryFn: ({ pageParam }: { pageParam: string | null }): Promise<AroundYouListPage> => (
      latitude !== null && longitude !== null
        ? api.savedPlaces.getAreaAroundList({ latitude, longitude }, { list, before: pageParam })
        : api.hub.getHubAroundList({ list, before: pageParam })),
    initialPageParam: null as string | null,
    getNextPageParam: (last: AroundYouListPage) => last.next,
    staleTime: 300_000,
    retry: 1,
  };
}

/** A list's posts, each once (a story that arrives between two reads can come back on the next page). */
export function listPosts(data: InfiniteData<AroundYouListPage> | undefined, skip?: ReadonlySet<string>): Post[] {
  const seen = new Set<string>(skip);
  const posts: Post[] = [];
  for (const page of data?.pages ?? []) {
    for (const post of page.posts) {
      if (seen.has(post.id)) continue;
      seen.add(post.id);
      posts.push(post);
    }
  }
  return posts;
}

/** A kept list with one of its posts changed. */
export function patchAroundYouList(
  data: InfiniteData<AroundYouListPage>, postId: string, changes: Partial<Post>,
): InfiniteData<AroundYouListPage> {
  return {
    ...data,
    pages: data.pages.map((page) => ({
      ...page, posts: page.posts.map((post) => (post.id === postId ? { ...post, ...changes } : post)),
    })),
  };
}

/** Whether a kept answer under the page's key is a list's pages (not the first page itself). */
export function isAroundYouListData(data: unknown): data is InfiniteData<AroundYouListPage> {
  return Boolean(data) && Array.isArray((data as { pages?: unknown }).pages);
}

/** "Today", "Yesterday", "Sunday, Nov 22": the day a story was first seen, for the lists' day headings. */
export function dayLabel(iso: string, now: number): string {
  const day = new Date(iso);
  if (Number.isNaN(day.getTime())) return '';
  const start = (value: Date) => new Date(value.getFullYear(), value.getMonth(), value.getDate()).getTime();
  const days = Math.round((start(new Date(now)) - start(day)) / 86_400_000);
  if (days <= 0) return 'Today';
  if (days === 1) return 'Yesterday';
  return day.toLocaleDateString(undefined, {
    weekday: 'long', month: 'short', day: 'numeric',
    ...(day.getFullYear() === new Date(now).getFullYear() ? {} : { year: 'numeric' }),
  });
}

/** The page with one of its posts changed (a reaction, a save, a reply count from the post panel). */
export function patchAroundYouPost(page: AroundYou, postId: string, changes: Partial<Post>): AroundYou {
  return {
    ...page,
    sections: page.sections.map((section) => (section.posts
      ? { ...section, posts: section.posts.map((post) => (post.id === postId ? { ...post, ...changes } : post)) }
      : section)),
  };
}

/** Whether the server sent the items as posts (servers before the posts send only the rows). */
export function hasAroundYouPosts(page: AroundYou): boolean {
  return page.sections.some((section) => Array.isArray(section.posts));
}

/** "3 hr ago", "Yesterday", "2 days ago": how long since Pantopus first saw the story. */
export function seenAgo(iso: string, now: number): string {
  const minutes = Math.max(0, Math.round((now - Date.parse(iso)) / 60_000));
  if (!Number.isFinite(minutes)) return '';
  if (minutes < 60) return minutes < 2 ? 'Just now' : `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} hr ago`;
  const days = Math.round(hours / 24);
  return days === 1 ? 'Yesterday' : `${days} days ago`;
}

// ── Around you Magazine and Story Reader (2026-12-02) ─────────────────────────────────────────────────────────────
// The first page carries `magazine` (lead story, stories, shelves) and each list `stories`, both StoryCards whose
// `post` is the story's post as the feed sends it; a story's brief and sources come from GET
// /api/around-you/stories/:key. Reactions, replies, saves and reposts change the post, so every kept copy of that post
// under Around you's keys takes the change (patchAroundYouPostEverywhere).

/** The kept story (its brief, timeline and sources) for one account. */
export function aroundStoryKey(account: string | null, storyId: string) {
  return ['hub', 'around-story', account, storyId] as const;
}

/**
 * A story as the reader opens it: the brief may still be pending (`wait` asks the server to hold until it's written).
 * Read again each time the reader opens or switches to it (2026-12-03): the kept copy is drawn at once, with no
 * spinner, and the fresh one replaces it. Its thread follows the post's own rule in usePostDetail (read again once
 * its copy is over a minute old).
 */
export function aroundStoryQuery(account: string | null, storyId: string) {
  return {
    queryKey: aroundStoryKey(account, storyId),
    queryFn: (): Promise<StoryDetail> => api.aroundYou.getStory(storyId),
    staleTime: 0,
    retry: 1,
  };
}

/** The person's muted topics and which topics may be muted. */
export function aroundPreferencesQuery(account: string | null) {
  return {
    queryKey: ['hub', 'around-prefs', account] as const,
    queryFn: () => api.aroundYou.getPreferences(),
    staleTime: 300_000,
    retry: 1,
  };
}

/** A story card with its post changed (a reaction, a save, a reply count). */
export function patchStoryCardPost(card: StoryCard, postId: string, changes: Partial<Post>): StoryCard {
  return card.post && card.post.id === postId ? { ...card, post: mergePostPatch(card.post, changes) } : card;
}

function patchMagazine(magazine: AroundYouMagazine, postId: string, changes: Partial<Post>): AroundYouMagazine {
  return {
    ...magazine,
    lead: magazine.lead ? patchStoryCardPost(magazine.lead, postId, changes) : null,
    stories: magazine.stories.map((card) => patchStoryCardPost(card, postId, changes)),
    across_state: magazine.across_state.map((card) => patchStoryCardPost(card, postId, changes)),
  };
}

/** Every kept copy of a story's post under Around you (the first page, its lists, the kept stories) takes a change. */
export function patchAroundYouPostEverywhere(queryClient: QueryClient, postId: string, changes: Partial<Post>) {
  queryClient.setQueriesData<unknown>({ queryKey: ['hub', 'around'] }, (prev: unknown) => {
    if (!prev) return prev;
    if (isAroundYouListData(prev)) {
      return {
        ...prev,
        pages: prev.pages.map((page) => ({
          ...page,
          posts: page.posts.map((post) => (post.id === postId ? mergePostPatch(post, changes) : post)),
          ...(page.stories ? { stories: page.stories.map((card) => patchStoryCardPost(card, postId, changes)) } : {}),
        })),
      };
    }
    const page = patchAroundYouPost(prev as AroundYou, postId, changes);
    return page.magazine ? { ...page, magazine: patchMagazine(page.magazine, postId, changes) } : page;
  });
  queryClient.setQueriesData<StoryDetail>({ queryKey: ['hub', 'around-story'] }, (prev) => (
    prev?.story ? { ...prev, story: patchStoryCardPost(prev.story, postId, changes) } : prev
  ));
}

/** A story's own fields changed everywhere it is kept (its brief was written: status and reading time). */
export function patchAroundYouStoryEverywhere(queryClient: QueryClient, storyId: string, changes: Partial<StoryCard>) {
  const apply = (card: StoryCard) => (card.id === storyId ? { ...card, ...changes } : card);
  queryClient.setQueriesData<unknown>({ queryKey: ['hub', 'around'] }, (prev: unknown) => {
    if (!prev) return prev;
    if (isAroundYouListData(prev)) {
      return { ...prev, pages: prev.pages.map((page) => (page.stories ? { ...page, stories: page.stories.map(apply) } : page)) };
    }
    const page = prev as AroundYou;
    if (!page.magazine) return prev;
    const m = page.magazine;
    return {
      ...page,
      magazine: { ...m, lead: m.lead ? apply(m.lead) : null, stories: m.stories.map(apply), across_state: m.across_state.map(apply) },
    };
  });
}

/** A list's story cards, each once (a story can come back on the next page). */
export function listStories(data: InfiniteData<AroundYouListPage> | undefined, skip?: ReadonlySet<string>): StoryCard[] {
  const seen = new Set<string>(skip);
  const stories: StoryCard[] = [];
  for (const page of data?.pages ?? []) {
    for (const card of page.stories ?? []) {
      if (seen.has(card.id)) continue;
      seen.add(card.id);
      stories.push(card);
    }
  }
  return stories;
}

/** The story id in a Story Reader address (/app/today/around/<id>), or null. */
export function storyIdFromPath(pathname: string | null): string | null {
  const match = /^\/app\/today\/around\/([^/?#]+)/.exec(pathname ?? '');
  return match ? decodeURIComponent(match[1]) : null;
}

/** The Story Reader's address for a story. */
export function storyPath(storyId: string): string {
  return `/app/today/around/${encodeURIComponent(storyId)}`;
}

/**
 * At home's "Top local briefs around you" from an Around you edition: its lead and first row (muted topics are already
 * out). The server picks /api/hub/today's `local_briefs` the same way (magazine.js topLocal), and the apps draw the
 * rows from the shown edition (2026-12-03); the web uses it where Today's answer has none, the area view.
 */
export function briefsFromEdition(magazine: AroundYouMagazine | null | undefined): HubTodayLocalBrief[] {
  if (!magazine) return [];
  return [magazine.lead, ...magazine.stories]
    .filter((card): card is StoryCard => Boolean(card))
    .slice(0, 2)
    .map((card) => ({
      story_id: card.id,
      post_id: card.post_id,
      headline: card.headline,
      topic_label: card.topic_label,
      source_count: Math.max(card.source_count || 0, 1),
      link: storyPath(card.id),
      thumbnail: card.thumbnail ?? null,
    }));
}

/** Whether this history entry was added for a story (so leaving it goes back rather than adding an entry). */
function storyEntry(): boolean {
  return Boolean((window.history.state as { aymStory?: boolean } | null)?.aymStory);
}

// The story a person just asked for (a row, a brief, Prev / Next): its reader takes the focus to the headline once it
// shows it, so keyboard and screen reader users land on what they opened. A story reached by its address alone (a
// link, a reload) leaves the focus where the browser puts it.
let askedStory: string | null = null;

/** Whether `storyId` is the story just asked for; the answer is used once. */
export function takeAskedStory(storyId: string): boolean {
  if (askedStory !== storyId) return false;
  askedStory = null;
  return true;
}

/** Opens a story as a new history entry (Back closes it). */
export function pushStoryPath(storyId: string): void {
  askedStory = storyId;
  window.history.pushState({ aymStory: true }, '', storyPath(storyId));
}

/** Moves to another story in the same history entry (Prev / Next, another row in two panes). */
export function replaceStoryPath(storyId: string): void {
  askedStory = storyId;
  window.history.replaceState(storyEntry() ? { aymStory: true } : null, '', storyPath(storyId));
}

/** Leaves the story: back to the entry it was opened from, or (opened from a link) to `basePath` in place. */
export function leaveStory(basePath: string): void {
  if (storyEntry() && window.history.length > 1) window.history.back();
  else window.history.replaceState(null, '', basePath);
}

/** "Just now", "18m ago", "3h ago", "Yesterday", "Nov 30": how long ago, in a magazine's short words. */
export function shortAgo(iso: string, now: number): string {
  const at = Date.parse(iso);
  if (!Number.isFinite(at)) return '';
  const minutes = Math.max(0, Math.round((now - at) / 60_000));
  if (minutes < 2) return 'Just now';
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  if (dayLabel(iso, now) === 'Yesterday') return 'Yesterday';
  return new Date(at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

/** "Published 8:15 AM" today, "Published Yesterday", "Published Nov 30". */
export function publishedLabel(iso: string, now: number): string {
  const at = Date.parse(iso);
  if (!Number.isFinite(at)) return '';
  const day = dayLabel(iso, now);
  if (day === 'Today') return `Published ${new Date(at).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}`;
  if (day === 'Yesterday') return 'Published Yesterday';
  return `Published ${new Date(at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`;
}

/** "2 min brief" for a cited brief, "3 min read" for a full article. */
export function readTimeLabel(card: Pick<StoryCard, 'read_minutes' | 'rights_tier'>, minutes?: number | null): string | null {
  const value = minutes ?? card.read_minutes;
  if (!value) return null;
  return card.rights_tier === 'commercial_brief' ? `${value} min brief` : `${value} min read`;
}

/** A date's parts in a time zone: "THU" and "Dec 4". */
export function shelfDay(iso: string, timeZone: string): { day: string; date: string } {
  const at = new Date(iso);
  const zone = safeZone(timeZone);
  return {
    day: at.toLocaleDateString('en-US', { weekday: 'short', timeZone: zone }).toUpperCase(),
    date: at.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: zone }),
  };
}

/** A moment's calendar day in a time zone, as "2026-12-03" (sorts and compares as text). */
function calendarDay(at: Date, zone: string | undefined): string {
  const parts = new Intl.DateTimeFormat('en-US', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone: zone }).formatToParts(at);
  const part = (type: string) => parts.find((entry) => entry.type === type)?.value ?? '';
  return `${part('year')}-${part('month')}-${part('day')}`;
}

/**
 * A Coming up card's date line: "MON · Dec 7", or, for an event that began before today and is still on (CONTRACT §7b,
 * 2026-12-03: an under-way multi-day event), "Through Sun, Jan 4" from its last day (`ends_at` is that day's last
 * moment in the event's time zone). "+ Cal" keeps the event's own dates.
 */
export function shelfDateLabel(item: { starts_at: string; ends_at: string | null; timezone: string }, now: number): string {
  const zone = safeZone(item.timezone);
  const start = new Date(item.starts_at);
  const end = item.ends_at ? new Date(item.ends_at) : null;
  if (end && !Number.isNaN(end.getTime()) && !Number.isNaN(start.getTime())
    && calendarDay(start, zone) < calendarDay(new Date(now), zone)) {
    return `Through ${end.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: zone })}`;
  }
  const { day, date } = shelfDay(item.starts_at, item.timezone);
  return `${day} · ${date}`;
}

function safeZone(timeZone: string | null | undefined): string | undefined {
  if (!timeZone) return undefined;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone });
    return timeZone;
  } catch {
    return undefined;
  }
}

/** "Fri, Dec 18 · 5:00 PM PST", "Sat, Dec 20 · All day", "Tue, Dec 2, 9:00 PM – Fri, Dec 5, 5:00 AM PST". */
export function whenLabel(item: Pick<StoryActionItem, 'starts_at' | 'ends_at' | 'all_day' | 'timezone'>): string {
  const zone = safeZone(item.timezone);
  const start = new Date(item.starts_at);
  if (Number.isNaN(start.getTime())) return '';
  const dayOf = (at: Date) => at.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: zone });
  const timeOf = (at: Date, zoneName = false) => at.toLocaleTimeString('en-US', {
    hour: 'numeric', minute: '2-digit', timeZone: zone, ...(zoneName ? { timeZoneName: 'short' } : {}),
  });
  if (item.all_day) {
    const end = item.ends_at ? new Date(item.ends_at) : null;
    return end && dayOf(end) !== dayOf(start) ? `${dayOf(start)} – ${dayOf(end)} · All day` : `${dayOf(start)} · All day`;
  }
  const end = item.ends_at ? new Date(item.ends_at) : null;
  if (!end || Number.isNaN(end.getTime())) return `${dayOf(start)} · ${timeOf(start, true)}`;
  if (dayOf(end) === dayOf(start)) return `${dayOf(start)} · ${timeOf(start)} – ${timeOf(end, true)}`;
  return `${dayOf(start)}, ${timeOf(start)} – ${dayOf(end)}, ${timeOf(end, true)}`;
}
