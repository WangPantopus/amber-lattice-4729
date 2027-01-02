'use client';

import { useState, useCallback, useEffect, useMemo, useRef } from 'react';
import {
  useInfiniteQuery,
  useMutation,
  useQueryClient,
  type InfiniteData,
  type QueryClient,
  type QueryKey,
} from '@tanstack/react-query';
import * as api from '@pantopus/api';
import { getPostTypeConfig } from '@pantopus/ui-utils';
import { getAuthToken } from '@pantopus/api';
import type { FeedSurface, Post, PostType } from '@pantopus/api';
import type { AudienceProfile, User } from '@pantopus/types';
import type { PostComposerSubmitData } from '@/components/feed/PostComposer';
import { queryKeys } from '@/lib/query-keys';
import { FEED_PAGE_SIZE, buildFeedKey, feedLocationKey } from '@/lib/feedKeys';
import { useFirstPageRefresh } from '@/lib/firstPageRefresh';
import { withFreshFix } from '@/lib/freshPostFix';
import { reactedPostPatch, reactionFieldsOf, serverReactionPatch } from '@/components/feed/PostReactions';
import { mergePostPatch, useRepostToggle } from '@/components/feed/repost';
import {
  HIDDEN_TOAST, NOT_HELPFUL_HIDDEN_TOAST, NOT_HELPFUL_KEPT_TOAST, SAVED_TOAST, UNDO_FAILED_TOAST, UNSAVED_TOAST,
  type ShowFeedToast,
} from '@/components/feed/feedToasts';
import type { SportsMode, TopicKey } from '@/constants/feedTopics';
import { fetchMe } from '@/lib/me';

export type FilterType = PostType | 'all';

/** Where each feed surface's posts are distributed. */
const SURFACE_TARGETS: Record<FeedSurface, string[]> = {
  place: ['place', 'public'],
  connections: ['connections'],
  personas: ['persona_followers'],
};

function postTargets(post: Post): string[] {
  return post.distribution_targets ?? [post.visibility === 'connections' ? 'connections' : 'place'];
}

/** Whether a just-created post belongs in the feed list for this surface and post-type filter. The Connections feed
 * lists your connections' posts, never your own, so yours doesn't go on top of it to vanish at the next read. */
function postBelongsToList(post: Post, surface: FeedSurface, filter: FilterType): boolean {
  if (surface === 'connections') return false;
  if (!postTargets(post).some((target) => SURFACE_TARGETS[surface].includes(target))) return false;
  return filter === 'all' || post.post_type === filter;
}

interface UseFeedDataOptions {
  initialSurface?: FeedSurface;
  viewingLat: number | null;
  viewingLng: number | null;
  userLat: number | null;
  userLng: number | null;
  gpsTimestamp: string | null;
  radiusMiles: number | null;
  /** False while the viewing area is still being read: the Place feed waits for it instead of
   * first asking without coordinates. */
  areaReady?: boolean;
  /** The feed's toasts; a save, a hide and "Not helpful here" come with an action ("View", "Undo"). */
  showToast: ShowFeedToast;
  /** "View" on the "Saved." toast: My posts on its Saved tab. */
  onViewSaved?: () => void;
}

type FeedPage = Awaited<ReturnType<typeof api.posts.getFeedV2>>;
const FEED_FRESH_MS = 30_000;
// Sports lane returns a richer cursor tuple: (rankBucket, createdAt, id).
type FeedCursor = { createdAt: string; id: string; rankBucket?: number } | null;
const sameCursor = (a: FeedCursor, b: FeedCursor) => !!a && !!b
  && a.createdAt === b.createdAt && a.id === b.id && (a.rankBucket ?? null) === (b.rankBucket ?? null);

/**
 * Patch one post in every cached feed list. A save or like made on the post's own page or
 * in My pulse then shows on its feed card when you come back; a stale card's next click would undo it.
 */
export function patchPostInFeedCaches(queryClient: QueryClient, postId: string, patch: Partial<Post>) {
  // A repost's change also puts "You" on each list's own "reposted" line (mergePostPatch).
  // The post's own kept copy (usePostDetail) takes the change too.
  queryClient.setQueryData<{ post: Post | null; complete: boolean }>(queryKeys.postDetail(postId), (old) =>
    old?.post ? { ...old, post: mergePostPatch(old.post, patch) } : old);
  queryClient.setQueriesData<InfiniteData<FeedPage>>({ queryKey: ['feed'] }, (old) => {
    if (!old) return old;
    return {
      ...old,
      pages: old.pages.map((page) => ({
        ...page,
        posts: (page.posts || []).map((post) => (post.id === postId ? mergePostPatch(post, patch) : post)),
      })),
    };
  });
  // The new Pulse's lists hold the post too, and count as fresh for a while: an answer written on the post's page left its
  // card saying "no answers yet" on the way Back.
  type Listed = { type?: string; post?: Post };
  type ListedPage = { items?: Listed[]; picked?: Listed[] | null; followed?: Listed[] | null };
  const patched = <T extends Listed[] | null | undefined>(items: T) =>
    items?.map((it) => (it.type === 'post' && it.post?.id === postId ? { ...it, post: mergePostPatch(it.post, patch) } : it)) as T;
  for (const queryKey of [['reinvented', 'list'], ['reinvented', 'explore']]) {
    queryClient.setQueriesData<{ pages: ListedPage[] }>({ queryKey }, (old) => old?.pages && {
      ...old,
      pages: old.pages.map((page) => ({
        ...page,
        items: patched(page.items),
        ...(page.picked ? { picked: patched(page.picked) } : {}),
        ...(page.followed ? { followed: patched(page.followed) } : {}),
      })),
    });
  }
}

/** Where a hidden post was in each cached feed list, to put it back there on Undo. */
type FeedSpot = { queryKey: QueryKey; pageIndex: number; index: number; post: Post };

/**
 * Takes a post out of every cached feed list (a hide applies to every feed) and says where it was in each, so Undo
 * can put the card back where it was.
 */
function takePostOutOfFeedCaches(queryClient: QueryClient, postId: string): FeedSpot[] {
  const spots: FeedSpot[] = [];
  for (const [queryKey, data] of queryClient.getQueriesData<InfiniteData<FeedPage>>({ queryKey: ['feed'] })) {
    data?.pages?.forEach((page, pageIndex) => {
      const index = (page?.posts || []).findIndex((post) => post.id === postId);
      if (index >= 0) spots.push({ queryKey, pageIndex, index, post: page.posts[index] });
    });
  }
  removePostFromFeedCaches(queryClient, postId);
  return spots;
}

/** Undo of a hide: each list that had the post gets it back in its old place (a list that has it again keeps it). */
function putPostBackInFeedCaches(queryClient: QueryClient, spots: FeedSpot[]) {
  for (const spot of spots) {
    queryClient.setQueryData<InfiniteData<FeedPage>>(spot.queryKey, (old) => {
      if (!old?.pages?.length) return old;
      if (old.pages.some((page) => (page?.posts || []).some((post) => post.id === spot.post.id))) return old;
      const pageIndex = Math.min(spot.pageIndex, old.pages.length - 1);
      return {
        ...old,
        pages: old.pages.map((page, i) => {
          if (i !== pageIndex) return page;
          const posts = [...(page?.posts || [])];
          posts.splice(Math.min(spot.index, posts.length), 0, spot.post);
          return { ...page, posts };
        }),
      };
    });
  }
}

// When each account last moved its Nearby marker, this page load.
const nearbySeenAt = new Map<string, number>();
const NEARBY_SEEN_INTERVAL_MS = 5 * 60 * 1000;

/**
 * Nearby's posts are on screen: POST /api/posts/feed/seen moves the account's "since you last looked" marker, which the
 * assistant's "What did I miss?" and the morning brief catch up from (as on iOS and Android). At most once every
 * 5 minutes per account; a missed mark only makes the next catch-up a little longer.
 */
export function markNearbyFeedSeen(userId: string) {
  const now = Date.now();
  const last = nearbySeenAt.get(userId);
  if (last != null && now - last < NEARBY_SEEN_INTERVAL_MS) return;
  nearbySeenAt.set(userId, now);
  api.posts.markFeedSeen().catch(() => {});
}

/** Take one post out of every cached feed list, so a post deleted on its own page or in My pulse isn't listed when you come back. */
export function removePostFromFeedCaches(queryClient: QueryClient, postId: string) {
  queryClient.setQueriesData<InfiniteData<FeedPage>>({ queryKey: ['feed'] }, (old) => {
    if (!old) return old;
    return {
      ...old,
      pages: old.pages.map((page) => ({
        ...page,
        posts: (page.posts || []).filter((post) => post.id !== postId),
      })),
    };
  });
}

/**
 * Take a person's posts out of every cached feed list, as muting them does (handleMute), so a person blocked on their
 * profile isn't listed when you go back to the feed, or in another filter or area for the next 30 s.
 */
export async function removeUserFromFeedCaches(queryClient: QueryClient, userId: string) {
  // A page still on its way can't bring their posts back.
  await queryClient.cancelQueries({ queryKey: ['feed'] });
  queryClient.setQueriesData<InfiniteData<FeedPage>>({ queryKey: ['feed'] }, (old) => {
    if (!old) return old;
    return {
      ...old,
      pages: old.pages.map((page) => ({
        ...page,
        // The author's user id, as PostCard reads it: post.creator.id is their public profile id.
        posts: (page.posts || []).filter((post) => (post.author_user_id || post.user_id) !== userId),
      })),
    };
  });
  // A repost names its reposters but carries no ids. Re-read Connections to remove posts that reached this viewer
  // only through this person.
  await queryClient.resetQueries({ queryKey: ['feed', 'connections'] });
}

export function useFeedData({
  initialSurface = 'place',
  viewingLat,
  viewingLng,
  userLat,
  userLng,
  gpsTimestamp,
  radiusMiles,
  areaReady = true,
  showToast,
  onViewSaved,
}: UseFeedDataOptions) {
  const queryClient = useQueryClient();

  const [user, setUser] = useState<User | null>(null);
  const [surface, setSurface] = useState<FeedSurface>(initialSurface);
  const [filter, setFilter] = useState<FilterType>('all');
  const [topic, setTopicState] = useState<TopicKey | null>(null);
  const [sportsMode, setSportsMode] = useState<SportsMode>('for_you');
  const [eventKey, setEventKey] = useState<string | null>(null);
  const [isPosting, setIsPosting] = useState(false);
  const [likingIds, setLikingIds] = useState<Set<string>>(new Set());

  useEffect(() => {
    setSurface(initialSurface);
    setFilter('all');
    if (initialSurface !== 'place') setTopicState(null);
  }, [initialSurface]);

  // Place eligibility
  // The last answer for this area shows at once (the composer doesn't flicker); the check runs again.
  const [keptEligibility] = useState(() => queryClient.getQueryData<{ eligible: boolean; reason: string | null }>(
    ['posts', 'place-eligibility', viewingLat, viewingLng]));
  const [placeEligible, setPlaceEligible] = useState(keptEligibility?.eligible ?? true);
  const [eligibilityReason, setEligibilityReason] = useState<string | null>(keptEligibility?.reason ?? null);

  const sentinelRef = useRef<HTMLDivElement>(null);

  // Stable location key — only meaningful for `place` surface.
  const locationKey = useMemo(
    () => feedLocationKey(surface, viewingLat, viewingLng, radiusMiles),
    [surface, viewingLat, viewingLng, radiusMiles],
  );

  const currentKey = useMemo(
    () => buildFeedKey(surface, filter, locationKey, topic, sportsMode, eventKey),
    [surface, filter, locationKey, topic, sportsMode, eventKey],
  );

  // Load user
  useEffect(() => {
    (async () => {
      try {
        const token = getAuthToken();
        if (!token) return;
        const u = await fetchMe();
        setUser(u);
      } catch {}
    })();
  }, []);

  // Place eligibility check
  useEffect(() => {
    if (surface !== 'place' || viewingLat == null || viewingLng == null) return;
    // Only the latest check decides: the load-time answer (no GPS yet) can land after the
    // "Use my location" answer and would otherwise hide the composer from an eligible viewer.
    let latest = true;
    api.posts
      .checkPlaceEligibility({
        latitude: viewingLat,
        longitude: viewingLng,
        gpsTimestamp: gpsTimestamp || undefined,
        gpsLatitude: userLat == null ? undefined : userLat,
        gpsLongitude: userLng == null ? undefined : userLng,
      })
      .then((r) => {
        if (!latest) return;
        setPlaceEligible(r.eligible);
        setEligibilityReason(r.reason || null);
        queryClient.setQueryData(['posts', 'place-eligibility', viewingLat, viewingLng], { eligible: r.eligible, reason: r.reason || null });
      })
      .catch(() => {
        if (latest) setPlaceEligible(true);
      });
    return () => {
      latest = false;
    };
  }, [surface, viewingLat, viewingLng, gpsTimestamp, userLat, userLng, queryClient]);

  // ── Feed data ──────────────────────────────────────────────
  // Back after the fresh window, the feed refreshes its first page, not every page it had.
  useFirstPageRefresh(currentKey, FEED_FRESH_MS);
  const feedQuery = useInfiniteQuery<FeedPage, Error, InfiniteData<FeedPage>, typeof currentKey, FeedCursor>({
    queryKey: currentKey,
    initialPageParam: null,
    queryFn: async ({ pageParam }) => {
      const params: Parameters<typeof api.posts.getFeedV2>[0] = {
        surface,
        limit: FEED_PAGE_SIZE,
      };

      // The Sports topic lane swaps the post-type chip row for a mode row
      // (For You / Local / Event / Watch). Don't send postType in that case —
      // the sports lane API ignores it and the chip filter state carries
      // sportsMode instead.
      const isSportsLane = surface === 'place' && topic === 'sports';

      if (filter !== 'all' && !isSportsLane) {
        params.postType = filter as PostType;
      }

      if (isSportsLane) {
        params.topic = 'sports';
        params.sportsMode = sportsMode;
        if (eventKey) params.eventKey = eventKey;
      }

      if (surface === 'place' && viewingLat != null && viewingLng != null) {
        params.latitude = viewingLat;
        params.longitude = viewingLng;
        params.radiusMiles = radiusMiles ?? 100;
      }

      if (pageParam) {
        params.cursorCreatedAt = pageParam.createdAt;
        params.cursorId = pageParam.id;
        if (pageParam.rankBucket != null) {
          params.cursorRankBucket = pageParam.rankBucket;
        }
      }

      return api.posts.getFeedV2(params);
    },
    getNextPageParam: (lastPage, _pages, _lastPageParam, pageParams) => {
      const next = lastPage.pagination.hasMore ? lastPage.pagination.nextCursor : null;
      // A cursor the list has already asked for would read the same pages again and again: the list ends there.
      if (!next || pageParams.some((asked) => sameCursor(asked, next))) return undefined;
      return next;
    },
    staleTime: FEED_FRESH_MS,
    enabled: surface !== 'place' || areaReady,
  });

  // Flatten pages into a single deduped array for consumers
  const posts = useMemo<Post[]>(() => {
    const pages = feedQuery.data?.pages ?? [];
    const seen = new Set<string>();
    const out: Post[] = [];
    for (const page of pages) {
      for (const p of page.posts || []) {
        if (seen.has(p.id)) continue;
        seen.add(p.id);
        out.push(p);
      }
    }
    return out;
  }, [feedQuery.data]);
  // The click handlers read the current state through a ref, so they keep a stable identity for memoized cards.
  const postsRef = useRef(posts);
  postsRef.current = posts;

  const hasMore = feedQuery.hasNextPage ?? false;
  // A page can come back empty with more to read: the server stops at its row limit while it skips a long run of
  // muted, hidden or politics posts. The next page is asked at once (up to a bounded streak), and the list keeps
  // showing it's loading until a post comes or the list ends.
  const MAX_EMPTY_PAGE_SKIPS = 5;
  const pages = feedQuery.data?.pages ?? [];
  let trailingEmptyPages = 0;
  for (let i = pages.length - 1; i >= 0; i -= 1) {
    if ((pages[i]?.posts?.length ?? 0) === 0) trailingEmptyPages += 1;
    else break;
  }
  const lastPage = pages.at(-1);
  const skippingEmptyPage =
    !!lastPage &&
    !lastPage.posts?.length &&
    hasMore &&
    !feedQuery.isError &&
    trailingEmptyPages < MAX_EMPTY_PAGE_SKIPS;
  const {
    isFetching,
    isFetchingNextPage,
    isFetchNextPageError,
    isError: isFeedError,
    fetchNextPage,
    refetch,
  } = feedQuery;
  useEffect(() => {
    if (skippingEmptyPage && !isFetching) void fetchNextPage();
  }, [skippingEmptyPage, isFetching, fetchNextPage]);
  const loading = feedQuery.isPending || (skippingEmptyPage && posts.length === 0);
  const loadingMore = isFetchingNextPage || skippingEmptyPage;

  const retryFeed = useCallback(async () => {
    if (isFetchNextPageError) {
      await fetchNextPage({ cancelRefetch: false });
    } else {
      await refetch({ cancelRefetch: false });
    }
  }, [isFetchNextPageError, fetchNextPage, refetch]);

  // Load feed — preserves external signature: loadFeed(reset?: boolean)
  const loadFeed = useCallback(
    async (reset = false) => {
      if (reset) {
        await queryClient.resetQueries({ queryKey: currentKey, exact: true });
      } else if (hasMore && !isFetchingNextPage && !isFeedError) {
        await fetchNextPage();
      }
    },
    [queryClient, currentKey, hasMore, isFetchingNextPage, isFeedError, fetchNextPage],
  );

  // Infinite scroll — keep sentinel observer for back-compat (P1.5 primary path
  // is virtualizer-driven; this is a fallback).
  useEffect(() => {
    if (!sentinelRef.current || !hasMore || isFeedError) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0].isIntersecting && !loading && !loadingMore && hasMore) {
          void fetchNextPage();
        }
      },
      { rootMargin: '200px' }
    );
    observer.observe(sentinelRef.current);
    return () => observer.disconnect();
  }, [fetchNextPage, isFeedError, loading, loadingMore, hasMore]);

  // ── Cache mutation helpers ─────────────────────────────────
  const updatePostsInCacheForKey = useCallback(
    (targetKey: QueryKey, updater: (post: Post) => Post) => {
      queryClient.setQueryData<InfiniteData<FeedPage>>(targetKey, (old) => {
        if (!old) return old;
        return {
          ...old,
          pages: old.pages.map((page) => ({
            ...page,
            posts: (page.posts || []).map(updater),
          })),
        };
      });
    },
    [queryClient],
  );

  const updatePostsInCache = useCallback(
    (updater: (post: Post) => Post) => updatePostsInCacheForKey(currentKey, updater),
    [updatePostsInCacheForKey, currentKey],
  );

  const removePostsFromCache = useCallback(
    (predicate: (post: Post) => boolean, allFeeds = false) => {
      queryClient.setQueriesData<InfiniteData<FeedPage>>({
        queryKey: allFeeds ? ['feed'] : currentKey,
        exact: !allFeeds,
      }, (old) => {
        if (!old) return old;
        return {
          ...old,
          pages: old.pages.map((page) => ({
            ...page,
            posts: (page.posts || []).filter((p) => !predicate(p)),
          })),
        };
      });
    },
    [queryClient, currentKey],
  );

  const prependPostToCache = useCallback(
    (post: Post) => {
      queryClient.setQueryData<InfiniteData<FeedPage>>(currentKey, (old) => {
        if (!old) return old;
        const [firstPage, ...rest] = old.pages;
        if (!firstPage) return old;
        return {
          ...old,
          pages: [
            { ...firstPage, posts: [post, ...(firstPage.posts || [])] },
            ...rest,
          ],
        };
      });
    },
    [queryClient, currentKey],
  );

  // Surface change handler — leaving Place clears the active topic (topics
  // are Place-only in Phase 1 since the union needs a viewing location).
  const handleSurfaceChange = useCallback((newSurface: FeedSurface) => {
    if (newSurface === surface) return;
    setSurface(newSurface);
    setFilter('all');
    if (newSurface !== 'place') setTopicState(null);
  }, [surface]);

  // Topic toggle — entering a topic resets the post-type filter and sports
  // mode; leaving returns to the default "All" chip.
  const setTopic = useCallback((next: TopicKey | null) => {
    setTopicState(next);
    setFilter('all');
    if (next != null) setSportsMode('for_you');
  }, []);

  // Post actions
  const creatingPost = useRef(false);
  const handleCreatePost = useCallback(async (data: PostComposerSubmitData) => {
    if (creatingPost.current) return false;
    creatingPost.current = true;
    setIsPosting(true);
    try {
      const { mediaFiles, ...composerData } = data;
      const postData = { ...composerData } as Parameters<typeof api.posts.createPost>[0];
      if (surface === 'connections') {
        if (postData.audience == null) postData.audience = 'connections';
        if (postData.visibility == null) postData.visibility = 'connections';
      }
      if (surface === 'place') {
        if (postData.latitude == null && viewingLat != null) postData.latitude = viewingLat;
        if (postData.longitude == null && viewingLng != null) postData.longitude = viewingLng;
      }
      // The newest fix is the evidence: the place picker's can be fresher than this screen's.
      if (gpsTimestamp && (!postData.gpsTimestamp || gpsTimestamp > postData.gpsTimestamp)) {
        postData.gpsTimestamp = gpsTimestamp;
        if (userLat != null) postData.gpsLatitude = userLat;
        if (userLng != null) postData.gpsLongitude = userLng;
      }
      const res = await api.posts.createPost(await withFreshFix(postData));
      const newPost = res.post;
      if (typeof newPost?.id !== 'string' || !newPost.id.trim()) {
        throw new Error('Post could not be confirmed. Try again.');
      }
      void queryClient.invalidateQueries({ queryKey: ['posts', 'mine'], refetchType: 'none' });

      const files = Array.isArray(mediaFiles) ? mediaFiles as File[] : [];
      if (files.length > 0) {
        try {
          const uploadResult = await api.upload.uploadPostMedia(newPost.id, files);
          if (!Array.isArray(uploadResult?.media_urls) || uploadResult.media_urls.length === 0 ||
              !uploadResult.media_urls.every((url) => typeof url === 'string' && url.length > 0) ||
              !Array.isArray(uploadResult.media_types) ||
              uploadResult.media_types.length !== uploadResult.media_urls.length) {
            throw new Error('Photos could not be confirmed.');
          }
          newPost.media_urls = uploadResult.media_urls;
          newPost.media_types = uploadResult.media_types;
          newPost.media_thumbnails = uploadResult.media_thumbnails;
          newPost.media_live_urls = uploadResult.media_live_urls;
        } catch {
          showToast('Post saved. Photos could not be confirmed. Try again.');
          return false;
        }
      }

      // On top of the list on screen only if it belongs there: a Connections post made from the Place feed
      // isn't in the Place feed. Every cached list re-reads on its next view.
      if (postBelongsToList(newPost, surface, filter)) prependPostToCache(newPost);
      void queryClient.invalidateQueries({ queryKey: ['feed'], refetchType: 'none' });
      // A connections-only post isn't in Place (nor, being yours, in the Connections feed): say where it went.
      const targets = postTargets(newPost);
      const connectionsOnly = targets.length > 0 && targets.every((target) => target === 'connections');
      showToast(connectionsOnly ? 'Posted to your connections' : 'Posted!');
      return true;
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Failed to post');
      return false;
    } finally {
      creatingPost.current = false;
      setIsPosting(false);
    }
  }, [surface, filter, viewingLat, viewingLng, gpsTimestamp, userLat, userLng, showToast, prependPostToCache, queryClient]);

  const likingRef = useRef<Set<string>>(new Set());

  // ── Like mutation (optimistic with automatic rollback) ──
  const likeMutation = useMutation({
    // The state the person chose goes with the request, so a re-send can't flip it back.
    mutationFn: ({ postId, liked }: { postId: string; liked: boolean }) => api.posts.toggleLike(postId, liked),
    onMutate: ({ postId, liked }: { postId: string; liked: boolean }) => {
      const targetKey = currentKey;
      const before = postsRef.current.find((p) => p.id === postId);
      const previous = before ? { userHasLiked: before.userHasLiked, like_count: before.like_count } : null;
      updatePostsInCacheForKey(targetKey, (p) =>
        p.id === postId
          ? {
              ...p,
              userHasLiked: liked,
              like_count: liked ? p.like_count + (p.userHasLiked ? 0 : 1) : Math.max(0, p.like_count - (p.userHasLiked ? 1 : 0)),
            }
          : p,
      );
      return { targetKey, postId, previous };
    },
    onSuccess: (res, { postId }) => {
      // The server's answer wins, as for saves: a card that was stale when clicked shows what the toggle did.
      // Every cached list takes it: another filter's stale card would undo the like on its next click.
      patchPostInFeedCaches(queryClient, postId, { userHasLiked: res.liked, like_count: res.likeCount });
    },
    onError: (_err, _vars, context) => {
      if (context?.previous) {
        // A refused like restores the exact snapshot on the originating cache key.
        updatePostsInCacheForKey(context.targetKey, (p) => (p.id === context.postId ? { ...p, ...context.previous } : p));
      }
      showToast("Couldn't update your reaction. Try again.");
    },
    onSettled: (_data, _err, { postId }) => {
      likingRef.current.delete(postId);
      setLikingIds(new Set(likingRef.current));
    },
  });

  const handleLike = useCallback((postId: string) => {
    if (likingRef.current.has(postId)) return;
    likingRef.current.add(postId);
    setLikingIds(new Set(likingRef.current));
    likeMutation.mutate({ postId, liked: !(postsRef.current.find((p) => p.id === postId)?.userHasLiked ?? false) });
  }, [likeMutation]);

  // ── Reaction mutation (optimistic with automatic rollback) ──
  // The viewer's emoji on any post but an event (whose Going is the like above), or null to take it away.
  const reactMutation = useMutation({
    mutationFn: ({ postId, reaction }: { postId: string; reaction: string | null }) => api.posts.setReaction(postId, reaction),
    onMutate: ({ postId, reaction }: { postId: string; reaction: string | null }) => {
      const targetKey = currentKey;
      const before = postsRef.current.find((p) => p.id === postId);
      if (!before) return undefined;
      updatePostsInCacheForKey(targetKey, (p) => (p.id === postId ? { ...p, ...reactedPostPatch(p, reaction) } : p));
      return { targetKey, previous: reactionFieldsOf(before) };
    },
    onSuccess: (res, { postId }) => {
      // The server's answer wins in every cached list, as for likes; counts it couldn't read keep the ones shown.
      patchPostInFeedCaches(queryClient, postId, serverReactionPatch(res, postsRef.current.find((p) => p.id === postId)?.reactions));
    },
    onError: (_err, { postId }, context) => {
      if (context) updatePostsInCacheForKey(context.targetKey, (p) => (p.id === postId ? { ...p, ...context.previous } : p));
      showToast("Couldn't update your reaction. Try again.");
    },
    onSettled: (_data, _err, { postId }) => {
      likingRef.current.delete(postId);
      setLikingIds(new Set(likingRef.current));
    },
  });

  const handleReact = useCallback((postId: string, reaction: string | null) => {
    if (likingRef.current.has(postId)) return;
    likingRef.current.add(postId);
    setLikingIds(new Set(likingRef.current));
    reactMutation.mutate({ postId, reaction });
  }, [reactMutation]);

  // ── Save mutation (optimistic with automatic rollback) ──
  const saveMutation = useMutation({
    // The state the person chose goes with the request, so a re-send can't flip it back.
    mutationFn: ({ postId, saved }: { postId: string; saved: boolean }) => api.posts.toggleSave(postId, saved),
    onMutate: ({ postId, saved }: { postId: string; saved: boolean }) => {
      const targetKey = currentKey;
      const previousSaved = postsRef.current.find((p) => p.id === postId)?.userHasSaved ?? false;
      updatePostsInCacheForKey(targetKey, (p) => (p.id === postId ? { ...p, userHasSaved: saved } : p));
      return { targetKey, postId, previousSaved };
    },
    onSuccess: (res, { postId }) => {
      patchPostInFeedCaches(queryClient, postId, { userHasSaved: res.saved });
      // Say where it went: "View" opens My posts on its Saved tab.
      if (res.saved) showToast(SAVED_TOAST, onViewSaved ? { label: 'View', onClick: onViewSaved } : undefined);
      else showToast(UNSAVED_TOAST);
    },
    onError: (_err, _vars, context) => {
      if (!context) return;
      updatePostsInCacheForKey(context.targetKey, (p) => (p.id === context.postId ? { ...p, userHasSaved: context.previousSaved } : p));
      showToast('Failed to update save');
    },
  });

  // One toggle per post at a time: a second click while the first is in flight would undo it.
  // The card shows the save as pending until the server confirms it.
  const savingRef = useRef<Set<string>>(new Set());
  const [savingIds, setSavingIds] = useState<Set<string>>(new Set());
  const handleSave = useCallback((postId: string) => {
    if (savingRef.current.has(postId)) return;
    savingRef.current.add(postId);
    setSavingIds(new Set(savingRef.current));
    saveMutation.mutate({ postId, saved: !(postsRef.current.find((p) => p.id === postId)?.userHasSaved ?? false) }, {
      onSettled: () => {
        savingRef.current.delete(postId);
        setSavingIds(new Set(savingRef.current));
      },
    });
  }, [saveMutation]);

  // Confirmed changes from the post panel reach every cached list, like the feed's own toggles.
  const patchPost = useCallback((postId: string, patch: Partial<Post>) => {
    patchPostInFeedCaches(queryClient, postId, patch);
  }, [queryClient]);

  const handleDelete = useCallback(async (postId: string) => {
    try {
      await api.posts.deletePost(postId);
      // Every cached list, not just this filter's: another filter shown within 30 s would still list it.
      removePostsFromCache((p) => p.id === postId, true);
      showToast('Post deleted');
    } catch {
      showToast('Failed to delete post');
    }
  }, [showToast, removePostsFromCache]);

  // Undo of a hide (or of "Not helpful here", whose flag stays): DELETE /api/posts/hide/:id, then the card goes back
  // where it was. An older server answers 404, which says it couldn't, with Undo to try again.
  const undoHide = useCallback(async function undo(postId: string, spots: FeedSpot[]) {
    try {
      await api.posts.unhidePost(postId);
      putPostBackInFeedCaches(queryClient, spots);
    } catch {
      showToast(UNDO_FAILED_TOAST, { label: 'Undo', onClick: () => { void undo(postId, spots); } });
    }
  }, [queryClient, showToast]);

  const handleHide = useCallback(async (postId: string) => {
    try {
      await api.posts.hidePost(postId);
      // A hide applies to every feed (the server filters it everywhere), so every cached list drops it.
      const spots = takePostOutOfFeedCaches(queryClient, postId);
      showToast(HIDDEN_TOAST, { label: 'Undo', onClick: () => { void undoHide(postId, spots); } });
    } catch {
      showToast('Failed to hide post');
    }
  }, [showToast, queryClient, undoHide]);

  const handleDismissSeeded = useCallback(async (factId: string) => {
    try {
      await api.posts.dismissSeededFact(factId);
      removePostsFromCache((p) => p.id === factId);
    } catch {
      showToast("Couldn't dismiss this tip");
    }
  }, [showToast, removePostsFromCache]);

  const handleReport = useCallback(async (
    postId: string,
    reason: Parameters<typeof api.posts.reportPost>[1]['reason'],
    details?: string,
  ) => {
    try {
      await api.posts.reportPost(postId, { reason, details });
      showToast("Post reported — we'll review it");
    } catch (err) {
      showToast('Failed to report post');
      throw err;
    }
  }, [showToast]);

  const handleMute = useCallback(async (target: Parameters<typeof api.posts.muteEntity>[0]) => {
    try {
      await api.posts.muteEntity(target);
      // A page still on its way can't bring their posts back.
      await queryClient.cancelQueries({ queryKey: ['feed'] });
      // Out of every cached list, not just this one: another filter or area shown within 30 s would still list them.
      removePostsFromCache((p) => target.entityType === 'persona'
        ? p.identity_context_type === 'persona' && p.identity_context_id === target.entityId
          && !(p.author as AudienceProfile | null)?.viewer?.isOwner
        // The author's user id, as PostCard reads it: post.creator.id is their public profile id.
        : (p.author_user_id || p.user_id) === target.entityId, true);
      if (target.entityType === 'user') {
        // A repost names its reposters but carries no ids. Re-read Connections to remove
        // posts that reached this viewer only through the person they just muted.
        await queryClient.resetQueries({ queryKey: ['feed', 'connections'] });
      }
      showToast(`${target.entityType === 'persona' ? 'Profile' : 'User'} muted — their posts are hidden from your feed`);
    } catch {
      showToast(`Failed to mute ${target.entityType === 'persona' ? 'profile' : 'user'}`);
    }
  }, [showToast, removePostsFromCache, queryClient]);

  const handleMuteTopic = useCallback(async (postType: string) => {
    try {
      await api.posts.muteTopicOnSurface({ postType, surface });
      setFilter('all');
      await queryClient.resetQueries({ queryKey: ['feed', surface] });
      showToast(`${getPostTypeConfig(postType).label} posts muted in this feed`);
    } catch {
      showToast('Failed to mute topic');
    }
  }, [showToast, surface, queryClient]);

  // "Not helpful here" (Nearby): the server flags the post and hides it for this person; the card goes as a hide's
  // does, with Undo. An older server only flags it: the card stays.
  const notHelpfulPending = useRef(new Set<string>());
  const handleNotHelpful = useCallback(async (id: string) => {
    if (notHelpfulPending.current.has(id)) return;
    notHelpfulPending.current.add(id);
    try {
      const res = await api.posts.markNotHelpful(id, surface === 'place' ? 'nearby' : surface);
      if (res?.hidden === true) {
        const spots = takePostOutOfFeedCaches(queryClient, id);
        showToast(NOT_HELPFUL_HIDDEN_TOAST, { label: 'Undo', onClick: () => { void undoHide(id, spots); } });
      } else {
        showToast(NOT_HELPFUL_KEPT_TOAST);
      }
    } catch {
      // As before: a flag that didn't reach the server changes nothing on screen.
    } finally {
      notHelpfulPending.current.delete(id);
    }
  }, [surface, queryClient, showToast, undoHide]);

  // ── Repost (optimistic, put back if refused): the card changes in place and keeps its spot ──
  const { toggleRepost: handleRepost, repostingIds } = useRepostToggle({
    findPost: (postId) => postsRef.current.find((p) => p.id === postId),
    applyPatch: (postId, patch) => updatePostsInCache((p) => (p.id === postId ? mergePostPatch(p, patch) : p)),
    // Every cached list takes the server's answer, as for likes and saves.
    onConfirmed: (postId, patch) => patchPostInFeedCaches(queryClient, postId, patch),
    showToast,
  });

  const handleSolved = useCallback((id: string) => {
    patchPostInFeedCaches(queryClient, id, { state: 'solved' });
  }, [queryClient]);

  /** Drops a post that no longer exists (deleted elsewhere) from the loaded feed, without an API call. */
  const forgetPost = useCallback((id: string) => {
    removePostsFromCache((p) => p.id === id, true);
  }, [removePostsFromCache]);

  return {
    user,
    posts,
    /** The list shown (its cache key): surface, post-type filter, area and topic lane. */
    listKey: currentKey,
    surface,
    filter,
    setFilter,
    loading,
    loadingMore,
    error: feedQuery.isError,
    /** The next page failed (the pages already read are still listed); retryFeed asks for it again. */
    loadMoreError: feedQuery.isFetchNextPageError,
    retrying: feedQuery.isFetching,
    retryFeed,
    hasMore,
    isPosting,
    likingIds,
    savingIds,
    repostingIds,
    placeEligible,
    eligibilityReason,
    sentinelRef,
    loadFeed,
    handleSurfaceChange,
    handleCreatePost,
    handleLike,
    handleReact,
    handleSave,
    handleDelete,
    handleHide,
    handleRepost,
    handleDismissSeeded,
    handleReport,
    handleMute,
    handleMuteTopic,
    handleNotHelpful,
    handleSolved,
    patchPost,
    forgetPost,
    // Sports topic lane
    topic,
    setTopic,
    sportsMode,
    setSportsMode,
    eventKey,
    setEventKey,
  };
}
