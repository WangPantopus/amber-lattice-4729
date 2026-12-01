'use client';

// The post page's Studio layers (Pulse, reinvented; coord/CONTRACT.md §7b, "stamps on the play read"; LEAD-3 04:21's
// conditions). A Pulse post made in the Studio with one picture shows on its own page as the new Pulse's list shows it:
// the whole picture at its own shape, up to 4:5, with the stamps, Play and dots its author placed on it. This applies
// only while the server says the switch is on for the reader (never a kept answer), and only for a post with one
// picture and something placed on it. Otherwise the hook answers null and the page keeps today's picture. The layers
// come from GET /api/reinvented/play/:id. A tap anywhere but on an item opens the picture full size, as today.
// A post with several pictures keeps today's grid: `usePostPageCover` marks its first tile and draws the layers on that
// picture in the full-size viewer.

import { useMemo, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { Post } from '@pantopus/api';
import { get } from '@pantopus/api/client';
import { usePulseReinvented } from '../usePulseReinvented';
import { useServerBehind } from '../serverBehind';
import { studioCoverMark, studioPostPicture } from './StudioPostPicture';

interface Layers {
  play?: unknown[];
  dots?: unknown[];
  stamps?: unknown[];
}

/** A picture that can carry what its author placed in the Studio: a photo, never a video or a document. */
function isPhoto(post: Post | null | undefined, index: number) {
  const type = String(post?.media_types?.[index] || 'image');
  return !!post && index >= 0 && !!post.media_urls?.[index] && !type.startsWith('video') && type !== 'document';
}

/** What was placed on the post, read only while the server says the switch is on and the post could carry it. */
function useLayers(post: Post | null | undefined, could: boolean) {
  // The switch is read only for a post that could have layers (LEAD-3 09:44).
  // And not while the server is older than this website: the layers' route isn't there.
  const behind = useServerBehind();
  const on = usePulseReinvented(could).data?.enabled === true && !behind;
  const layers = useQuery({
    queryKey: ['reinvented', 'post-layers', post?.id ?? null],
    enabled: on && could,
    retry: false,
    staleTime: 60_000,
    queryFn: ({ signal }) => get<Layers>(`/api/reinvented/play/${encodeURIComponent(post!.id)}`, {}, { signal }),
  });
  return on && could && post && layers.data ? layers.data : null;
}

/**
 * A post read by today's route (the new Pulse's window on a post its lists don't hold): the same post with what was placed
 * on its first photo, read as this page reads it. Today's read carries none of it, so that window drew the photo plain.
 * The post as it is when `wanted` is false, while nothing is read, and when nothing was placed.
 */
export function usePostWithLayers(post: Post | null, wanted: boolean): Post | null {
  const data = useLayers(post, wanted && isPhoto(post, 0));
  return useMemo(() => {
    if (!data || !post) return post;
    const { play = [], dots = [], stamps = [] } = data;
    return { ...post, play, dots, stamps } as Post;
  }, [data, post]);
}

/**
 * A post with several pictures (the Post composer's Stamp, Play and Illuminate): what was placed belongs to its first
 * picture, a photo. The page keeps today's grid; `mark` goes on the first tile, and `whole(index)` is for the full-size
 * viewer's `over`: the first picture whole with what was placed on it, null for every other picture. Both are null
 * while the switch is off, and for a post with one picture (`usePostPagePicture` draws that one in the page itself).
 */
export function usePostPageCover(post: Post | null | undefined, shown: readonly number[]): { mark: ReactNode; whole: ((index: number) => ReactNode) | undefined } {
  const could = shown.length > 1 && shown[0] === 0 && isPhoto(post, 0);
  const data = useLayers(post, could);
  if (!data || !post) return { mark: null, whole: undefined };
  const { play = [], dots = [], stamps = [] } = data;
  const layered = { ...post, play, dots, stamps } as Post;
  const mark = studioCoverMark(layered);
  if (!mark) return { mark: null, whole: undefined };
  return { mark, whole: (index) => studioPostPicture(layered, index, true) };
}

/** The post page's picture with its layers, or null for today's. `onOpen` opens a picture full size (today's lightbox). */
export function usePostPagePicture(post: Post | null | undefined, shown: readonly number[], onOpen: (index: number) => void): ReactNode {
  const index = shown.length === 1 ? shown[0] : -1;
  const picture = isPhoto(post, index);
  const data = useLayers(post, picture);
  if (!data || !post) return null;
  const { play = [], dots = [], stamps = [] } = data;
  const drawn = studioPostPicture({ ...post, play, dots, stamps } as Post, index);
  if (!drawn) return null;
  return (
    <div
      className="px-5 pb-4 cursor-pointer"
      role="button"
      tabIndex={0}
      aria-label="View attachment 1 full size"
      onClick={() => onOpen(index)}
      onKeyDown={(event) => {
        if (event.target !== event.currentTarget) return;
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          onOpen(index);
        }
      }}
    >
      {drawn}
    </div>
  );
}
