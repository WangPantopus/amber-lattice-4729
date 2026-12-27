import type { Post } from '@pantopus/types';
import type { Making } from '@/lib/pulseCounts';

export const FEED_COMPOSER_OPEN_EVENT = 'pantopus:feed-composer-open';
export const FEED_POST_CREATED_EVENT = 'pantopus:feed-post-created';
export const MAGIC_TASK_OPEN_EVENT = 'pantopus:magic-task-open';

/** The new Pulse's "+" opens the Studio for a Moment (a Post's draft comes with it when one was being written). */
export const PULSE_STUDIO_OPEN_EVENT = 'pantopus:pulse-studio-open';

/**
 * A draft carried between the two things "+" makes on the new Pulse: a Moment (it fades in 24 h, made in the Studio)
 * and a Post (it stays, made in the Pulse composer). Switching from one to the other keeps the pictures, the words,
 * the picked place and who it is for.
 */
export interface FeedComposerDraft {
  content?: string;
  mediaFiles?: File[];
  location?: {
    latitude: number;
    longitude: number;
    locationName: string;
    source?: 'gps' | 'search';
    geocodePlaceId?: string;
  } | null;
  audience?: 'nearby' | 'connections';
  /** Written under the person's made-up name (words only). */
  penName?: boolean;
}

/** What the Pulse composer opens with: a post to quote ("Repost with your words"), or a new post. */
export interface FeedComposerOpenDetail {
  quotedPost?: Post | null;
  /** Opened from the new Pulse's Studio: what was being made there. */
  draft?: FeedComposerDraft | null;
  /** Opened from the new Pulse's "+": the composer shows "Post · stays | Moment · 24h" to go to the Studio. */
  momentSwitch?: boolean;
  /** Begun from the new Pulse's "+": what becomes of it is counted (lib/pulseCounts.ts). */
  making?: Making | null;
}

/** What the new Pulse's Studio opens with: a Post's draft when one was being written, and its count. */
export interface PulseStudioOpenDetail {
  draft: FeedComposerDraft | null;
  making: Making | null;
}

export function openFeedComposer(detail?: FeedComposerOpenDetail): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent<FeedComposerOpenDetail>(FEED_COMPOSER_OPEN_EVENT, { detail: detail ?? {} }));
}

/** "Repost with your words": the Pulse composer opens with this post shown under the text box (AppShell). */
export function openQuoteComposer(post: Post): void {
  openFeedComposer({ quotedPost: post });
}

/** "Moment · 24h" in the Pulse composer: the new Pulse opens its Studio, with the Post's draft when there was one. */
export function openPulseStudio(draft?: FeedComposerDraft | null, making?: Making | null): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(
    new CustomEvent<PulseStudioOpenDetail>(PULSE_STUDIO_OPEN_EVENT, { detail: { draft: draft ?? null, making: making ?? null } }),
  );
}

export function openMagicTaskComposer(): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent(MAGIC_TASK_OPEN_EVENT));
}

/**
 * A post just made, and which of the new Pulse's lists it is in: `close` (sent to connections only: Close circle),
 * `around` (sent to people nearby: Around me), or null for neither or not known.
 */
export interface FeedPostCreatedDetail {
  lists: 'close' | 'around' | null;
  /** The new post's id and displayed point (when it has a location), so the map can bring it into view and spotlight it. */
  postId?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  /** A post of the person's own (not one passed on): the new Pulse shows it first in its list and says so in a line. */
  own?: boolean;
}

/** Which of the new Pulse's lists a new post is in, from where the server sent it. */
export function pulseListOf(post: { distribution_targets?: readonly string[] | null; audience?: string | null } | null | undefined): FeedPostCreatedDetail['lists'] {
  const targets = post?.distribution_targets;
  if (Array.isArray(targets)) {
    if (targets.includes('place')) return 'around';
    if (targets.includes('connections')) return 'close';
    return null;
  }
  return post?.audience === 'connections' ? 'close' : null;
}

/** True when the screen that heard it (the new Pulse) says where the post went itself: no "Posted!" beside that. */
export function notifyFeedPostCreated(detail?: FeedPostCreatedDetail): boolean {
  if (typeof window === 'undefined') return false;
  return !window.dispatchEvent(
    new CustomEvent<FeedPostCreatedDetail>(FEED_POST_CREATED_EVENT, { detail: detail ?? { lists: null }, cancelable: true }),
  );
}
