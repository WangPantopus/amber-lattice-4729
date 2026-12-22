'use client';

// A post that stays, in the one Pulse list (phase 1): today's Pulse card under one line that says what it is and how it
// stands ("Question · 3 answers", "Lost · claimed", "Spot · 8 want to go": kindNames.ts); the list's band lines already say
// how far it is. The line says the kind, so the card leaves its own chip out (Pulse step 1, December 21, 2026).

import type { ComponentProps } from 'react';
import { Camera, MapPin } from 'lucide-react';
import type { Post } from '@pantopus/api';
import PostCard from '@/components/feed/PostCard';
import { studioCoverMark, studioPostPicture } from './StudioPostPicture';
import { kindLine } from './kindNames';
import type { Point } from './listApi';
import { PassItOn, travelLine } from '../passon/PassOn';

type CardProps = Omit<ComponentProps<typeof PostCard>, 'post'>;

export default function PostRow({
  post,
  point,
  onPlace,
  card,
  onAnswer,
}: {
  post: Post;
  point: Point | null;
  onPlace(point: Point): void;
  card: CardProps;
  /** An open Eyes-on Ask: answer it with a Live photo from the place (CONTRACT 8f). */
  onAnswer?(ask: { id: string; question: string }): void;
}) {
  const status = kindLine(post);
  // Who carried it, who it came from, or an Eyes-on Ask's window (CONTRACT 8f).
  const travel = travelLine(post);
  return (
    <div className="rp-post">
      <div className="rp-post-status">
        <span className="rp-status" data-tone={status.tone}>
          {status.words}
        </span>
        {travel && <span className="po-travel">{travel}</span>}
        {point && (
          <button type="button" className="rp-place-button" onClick={() => onPlace(point)} aria-label="Show this post’s place on the map">
            <MapPin size={15} aria-hidden />
            On the map
          </button>
        )}
      </div>
      {/* Today's card, one size step smaller in the new Pulse only (PHASE-6 C), drawn from this wrapper so its own file is
          untouched (pulse.css, .rp-post-card). */}
      <div className="rp-post-card">
        <PostCard post={post} {...card} kindSaid overMedia={studioPostPicture} coverMark={studioCoverMark} />
      </div>
      <PassItOn post={post} />
      {onAnswer && (post as Post & { eyes_on?: { open: boolean } | null }).eyes_on?.open && (
        <button
          type="button"
          className="rp-place-button"
          onClick={() => onAnswer({ id: post.id, question: (post.title || post.content || '').slice(0, 80) })}
        >
          <Camera size={15} aria-hidden />
          Answer with a Live photo
        </button>
      )}
    </div>
  );
}
