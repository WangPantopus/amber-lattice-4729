'use client';

// A picture or video post's picture in its window on the map (PHASE-6 section 8 O, the web from 1,024 px): the post's own
// pictures, one at a time, whole on a soft backdrop of themselves at the window's 9:16, with previous and next where there
// are several; a video plays with its own controls. A post made in the Studio with something placed on it shows its Studio
// picture (stamps, playable items, dots where they were placed). Its words, reactions, Repost, Save, Pass it on and thread are
// the column beside it (PostPane, today's card without its media). Today's card and media helpers are used unedited.

import { useEffect, useRef, useState, type SyntheticEvent } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { Post } from '@pantopus/api';
import { resolvePostMediaSlots, useShownMedia } from '@/components/feed/PostMediaGrid';
import LivePhotoTile from '@/components/feed/LivePhotoTile';
import { studioPostPicture } from './StudioPostPicture';

/** A post with a picture or a video of its own (a plan keeps its own page): it opens as a picture with its column. */
export function postHasPicture(post: Post | null | undefined): boolean {
  if (!post || String(post.post_type) === 'event') return false;
  const slots = resolvePostMediaSlots(post.media_urls ?? [], post.media_types, post.media_live_urls);
  return slots.some((s) => s.kind !== 'document');
}

/** The post as today's card draws it in the column: without its media, since the picture is drawn beside it. */
export function withoutMedia(post: Post): Post {
  return { ...post, media_urls: [], media_types: [], media_thumbnails: [], media_live_urls: [] } as Post;
}

export default function PostPicture({ post }: { post: Post }) {
  const media = useShownMedia(post);
  const slots = resolvePostMediaSlots(post.media_urls ?? [], post.media_types, post.media_live_urls);
  const shown = media.shown.filter((i) => slots[i] && slots[i].kind !== 'document');
  const [at, setAt] = useState(0);
  // The time of the last press on the video (its picture or its own control bar).
  const pressedAt = useRef(0);
  // Pressed by the pointer, the video takes the focus after its play or pause has run: the focus goes back to the window
  // then, so Escape reaches it (the browser's own controls keep the keys while they have the focus; the last look: on the
  // control bar, Escape never reached the page). Keys reach the video as before when it is tabbed to.
  const giveBack = (e: SyntheticEvent<HTMLVideoElement>) => {
    if (Date.now() - pressedAt.current > 1500) return;
    const v = e.currentTarget;
    window.setTimeout(() => {
      if (document.activeElement === v) v.closest<HTMLElement>('.rp-postwin-pane')?.focus({ preventScroll: true });
    }, 0);
  };
  useEffect(() => setAt(0), [post.id]);
  const i = shown[Math.min(at, Math.max(0, shown.length - 1))];
  if (i === undefined) return null;
  const url = post.media_urls[i];
  const still = post.media_thumbnails?.[i] || url;
  const slot = slots[i];
  const studio = studioPostPicture(post, i);
  return (
    <div className="rp-postpic" aria-label={shown.length > 1 ? `Picture ${at + 1} of ${shown.length}` : 'Picture'} role="group">
      {slot.kind !== 'video' && (
        // eslint-disable-next-line @next/next/no-img-element -- the post's own signed picture, as a soft backdrop
        <img className="rp-postpic-back" src={still} alt="" aria-hidden onError={() => media.onUnavailable?.(url)} />
      )}
      {studio ? (
        <div className="rp-postpic-studio">{studio}</div>
      ) : slot.kind === 'video' ? (
        <video
          key={url}
          className="rp-postpic-media"
          src={url}
          poster={post.media_thumbnails?.[i] || undefined}
          controls
          playsInline
          preload="metadata"
          // Played or paused by the pointer, the focus goes back to the window, so Escape reaches it (the browser's own video
          // controls keep the keys while they have the focus: the last look's three Escapes did nothing). Keys keep the video.
          onPointerDown={() => (pressedAt.current = Date.now())}
          onFocus={giveBack}
          onPlay={giveBack}
          onPause={giveBack}
        />
      ) : slot.kind === 'live' ? (
        // A Live Photo plays its clip while held, or once from its LIVE pill: today's tile, as the full-screen viewer has it.
        <LivePhotoTile key={url} stillUrl={url} videoUrl={slot.liveUrl} fit="contain" showsDot={false} showsReplayPill className="rp-postpic-live" />
      ) : (
        // eslint-disable-next-line @next/next/no-img-element -- the post's own signed picture
        <img key={url} className="rp-postpic-media" src={url} alt={post.title || post.content?.slice(0, 80) || 'The post’s picture'} onError={() => media.onUnavailable?.(url)} />
      )}
      {shown.length > 1 && (
        <div className="rp-postpic-pager">
          <button type="button" aria-label="Previous picture" disabled={at <= 0} onClick={() => setAt((n) => Math.max(0, n - 1))}>
            <ChevronLeft size={18} aria-hidden />
          </button>
          <span aria-hidden>
            {at + 1} / {shown.length}
          </span>
          <button type="button" aria-label="Next picture" disabled={at >= shown.length - 1} onClick={() => setAt((n) => Math.min(shown.length - 1, n + 1))}>
            <ChevronRight size={18} aria-hidden />
          </button>
        </div>
      )}
    </div>
  );
}
