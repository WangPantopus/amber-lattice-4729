'use client';

// My Atlas → Posts (the original Pulse beside Moments): the posts this person published and the posts they saved, as
// short rows that open the post. Nothing new is read for it: Published is My posts' read (GET /api/posts/user/:userId)
// and Saved is its Saved tab's (GET /api/posts/saved). ☰ → My posts stays as it is.

import { useEffect, useRef, useState } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';
import { posts as postsApi } from '@pantopus/api';
import type { Post } from '@pantopus/api';
import { statusLine } from './PostRow';

const PAGE = 20;
type Shelf = 'published' | 'saved';

/** The words for a kind the status line has none for. */
const KIND_WORDS: Record<string, string> = {
  general: 'Post',
  local_update: 'Local update',
  deal: 'Deal',
  service_offer: 'Offer',
  announcement: 'Announcement',
  visitor_guide: 'Visitor guide',
  neighborhood_win: 'Local win',
  personal_update: 'Update',
  question: 'Question',
};

const dateWords = (iso: string) =>
  new Date(iso).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: new Date(iso).getFullYear() === new Date().getFullYear() ? undefined : 'numeric',
  });

/** The row's title: the post's own, or its first line. */
function titleOf(post: Post) {
  const title = (post.title || '').trim();
  if (title) return title;
  const line = (post.content || '').trim().split('\n')[0];
  return line || 'A post without words';
}

/** The first picture of a post, or a video's poster; null when it has none. */
function pictureOf(post: Post): string | null {
  const urls = post.media_urls || [];
  for (let i = 0; i < urls.length; i += 1) {
    const thumb = post.media_thumbnails?.[i];
    if (thumb) return thumb;
    if (!String(post.media_types?.[i] || 'image').startsWith('video')) return urls[i];
  }
  return null;
}

function kindWords(post: Post) {
  return statusLine(post)?.words || KIND_WORDS[String(post.post_type)] || 'Post';
}

function authorOf(post: Post): string | null {
  const who = (post.author || post.creator || null) as { displayName?: string | null; name?: string | null; handle?: string | null } | null;
  return who?.displayName || who?.name || who?.handle || null;
}

export default function AtlasPosts({ account, onPost }: { account: string; onPost(id: string): void }) {
  const [shelf, setShelf] = useState<Shelf>('published');
  const published = useInfiniteQuery({
    queryKey: ['reinvented', 'atlas-posts', 'published', account],
    queryFn: ({ pageParam }) =>
      postsApi.getUserPosts(account, {
        limit: PAGE,
        ...(pageParam ? { cursorCreatedAt: pageParam.createdAt, cursorId: pageParam.id } : {}),
      }),
    initialPageParam: null as { createdAt: string; id: string } | null,
    getNextPageParam: (last) => (last?.pagination?.hasMore && last.pagination.nextCursor ? last.pagination.nextCursor : undefined),
    staleTime: 30_000,
    enabled: shelf === 'published',
  });
  const saved = useInfiniteQuery({
    queryKey: ['reinvented', 'atlas-posts', 'saved', account],
    queryFn: ({ pageParam }) => postsApi.getSavedPosts({ limit: PAGE, offset: pageParam }),
    initialPageParam: 0,
    getNextPageParam: (last) => (last?.pagination?.hasMore ? last.pagination.nextOffset : undefined),
    // Posts saved elsewhere since show up on every visit to the shelf.
    staleTime: 0,
    enabled: shelf === 'saved',
  });
  const read = shelf === 'published' ? published : saved;
  const seen = new Set<string>();
  const posts = (read.data?.pages ?? [])
    .flatMap((page) => page?.posts ?? [])
    .filter((post) => (seen.has(post.id) ? false : (seen.add(post.id), true)));

  const sentinel = useRef<HTMLDivElement>(null);
  const { hasNextPage, isFetchingNextPage, fetchNextPage } = read;
  useEffect(() => {
    const el = sentinel.current;
    if (!el || !hasNextPage) return undefined;
    const watch = new IntersectionObserver((e) => e.some((x) => x.isIntersecting) && !isFetchingNextPage && void fetchNextPage(), {
      rootMargin: '400px 0px',
    });
    watch.observe(el);
    return () => watch.disconnect();
  }, [hasNextPage, isFetchingNextPage, fetchNextPage, posts.length, shelf]);

  return (
    <div className="rp-atlas-posts">
      <div className="rp-atlas-shelves" role="group" aria-label="Which posts">
        <button type="button" aria-pressed={shelf === 'published'} onClick={() => setShelf('published')}>
          Published
        </button>
        <button type="button" aria-pressed={shelf === 'saved'} onClick={() => setShelf('saved')}>
          Saved
        </button>
      </div>
      {read.isPending ? (
        <div className="rp-skeleton" role="status" aria-label="Loading your posts">
          <span />
        </div>
      ) : read.isError && !posts.length ? (
        <div className="rp-empty">
          <p>{shelf === 'published' ? 'Your posts couldn’t load.' : 'Your saved posts couldn’t load.'}</p>
          <button type="button" className="rp-button" onClick={() => void read.refetch()}>
            Try again
          </button>
        </div>
      ) : !posts.length ? (
        <p className="rp-empty">
          {shelf === 'published'
            ? 'Nothing here yet. The posts you publish stay on Pulse, and are listed here.'
            : 'Nothing saved yet. Save a post from its card, and it is kept here.'}
        </p>
      ) : (
        <ul className="rp-atlas-post-list">
          {posts.map((post) => {
            const picture = pictureOf(post);
            const count = post.media_urls?.length || 0;
            const author = shelf === 'saved' ? authorOf(post) : null;
            return (
              <li key={post.id}>
                <button type="button" className="rp-atlas-post" onClick={() => onPost(post.id)}>
                  {picture ? (
                    <span className="rp-atlas-post-picture">
                      <img src={picture} alt="" loading="lazy" />
                      {count > 1 && <small>{count}</small>}
                    </span>
                  ) : (
                    <span className="rp-atlas-post-picture" data-kind="">
                      {(KIND_WORDS[String(post.post_type)] || kindWords(post)).split(' ')[0]}
                    </span>
                  )}
                  <span className="rp-atlas-post-words">
                    <strong>{titleOf(post)}</strong>
                    <span>{[author, kindWords(post), dateWords(post.created_at)].filter(Boolean).join(' · ')}</span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <div ref={sentinel} className="rp-sentinel" />
      {isFetchingNextPage && <p className="rp-muted rp-center">Loading more…</p>}
    </div>
  );
}
