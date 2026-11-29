'use client';

// A Pulse post made in the Studio, in the new Pulse (coord/CONTRACT.md §6d, §7b, §7c): its one picture drawn whole, at
// its own shape up to 4:5 tall, with the stamps, playable items and dots its author placed on it, where they were placed.
// Given to today's PostCard through its optional `overMedia` (LEAD-3's yes, QUESTIONS 04:21); a post with nothing placed
// on it keeps today's picture. A tap anywhere but on an item opens the post, as today.
//
// A post with several pictures (the Post composer's Stamp, Play and Illuminate; founder, 2026-11-29): what was placed
// belongs to the FIRST picture, when that is a photo. The grid's tiles are cut square, so the grid keeps today's
// pictures and the first tile carries a small mark (`studioCoverMark`); the layers are drawn where that picture is
// shown whole (the post's window, the post page's full-size viewer), and on no other picture of the post.

import { useState } from 'react';
import { Sparkles } from 'lucide-react';
import type { Post } from '@pantopus/api';
import type { Moment } from '@pantopus/api/endpoints/moments';
import StampLayer from '../stamps/StampLayer';
import type { ShownStamp, StampKind } from '../stamps/stampTypes';
import PlayLayer from '../play/PlayLayer';
import BeforeAfter, { beforeAfterOf } from '../play/BeforeAfter';
import type { PlayItem } from '../play/playTypes';
import DotLayer from '../dots/DotLayer';
import './pulse.css';

type StudioPost = Post & { stamps?: ShownStamp[]; play?: unknown[]; dots?: unknown[]; user_id?: string };

const TALLEST = 4 / 5;

function placed(post: StudioPost) {
  return (post.stamps?.length || 0) + (post.play?.length || 0) + (post.dots?.length || 0) > 0;
}

/** `fit`: sized by the window (the full-size viewer), as large as the picture's shape allows, instead of by its column. */
function Picture({ post, url, fit = false }: { post: StudioPost; url: string; fit?: boolean }) {
  const [ratio, setRatio] = useState<number | null>(null);
  const stamps = post.stamps || [];
  const values = new Map<StampKind, unknown>(stamps.map((s) => [s.kind, s.value]));
  // The layers' own shape: Play and dots read the post as they read a Moment (its id, its author, its items).
  const shim = { id: post.id, author: { id: post.user_id ?? (post as { creator?: { id?: string } }).creator?.id }, play: post.play, dots: post.dots } as unknown as Moment;
  // A before and after: the picture is the two photos side by side; the frame is one of them, with the curtain.
  const pair = beforeAfterOf(post.play as PlayItem[] | undefined);
  const shape = (ratio ?? 1) / (pair ? 2 : 1);
  // Taller than 4:5: the frame stops at 4:5 and the whole picture sits in its middle; the layers follow the picture.
  const width = shape >= TALLEST ? 100 : (shape / TALLEST) * 100;
  return (
    <div
      className="rp-studio-pic"
      style={{
        aspectRatio: String(Math.max(shape, TALLEST)),
        ...(fit ? { width: `min(96vw, 1920px, calc(min(92vh, 1080px) * ${Math.max(shape, TALLEST)}))` } : {}),
      }}
    >
      {/* eslint-disable-next-line @next/next/no-img-element -- the post's own signed picture */}
      <img
        src={url}
        alt=""
        style={pair ? { visibility: 'hidden' } : undefined}
        onLoad={(e) => setRatio(e.currentTarget.naturalWidth / e.currentTarget.naturalHeight || 1)}
      />
      {ratio && (
        <div className="rp-studio-layers" style={{ width: `${width}%`, left: `${(100 - width) / 2}%` }}>
          {pair && <BeforeAfter src={url} item={pair} />}
          {stamps.length > 0 && <StampLayer stamps={stamps} valueOf={(k) => values.get(k) ?? null} ink="dry" />}
          <PlayLayer moment={shim} post />
          <DotLayer moment={shim} post />
        </div>
      )}
    </div>
  );
}

/** What the author placed belongs to the post's first picture, and only a photo carries it. */
function carries(post: Post, mediaIndex: number) {
  return mediaIndex === 0 && !!post.media_urls?.[0] && !String(post.media_types?.[0] || 'image').startsWith('video')
    && String(post.media_types?.[0] || 'image') !== 'document';
}

/**
 * For PostCard's `overMedia`, the post's window and the full-size viewer: the Studio picture for the post's first
 * picture when something is placed on it, else today's (null). `fit`: sized by the window, for the full-size viewer.
 */
export function studioPostPicture(post: Post, mediaIndex: number, fit = false) {
  const p = post as StudioPost;
  if (!placed(p) || !carries(post, mediaIndex)) return null;
  return <Picture post={p} url={post.media_urls[0]} fit={fit} />;
}

/**
 * For PostCard's `coverMark`: on a post with several pictures, the small mark on the first tile that says something
 * is placed on that photo (it shows whole, with what was placed, once the post is opened). Null for every other post.
 */
export function studioCoverMark(post: Post) {
  if ((post.media_urls?.length || 0) < 2 || !placed(post as StudioPost) || !carries(post, 0)) return null;
  return (
    <span className="rp-cover-mark" role="img" aria-label="Something is placed on this photo. Open the post to see it." title="Something is placed on this photo">
      <Sparkles size={14} aria-hidden />
    </span>
  );
}
