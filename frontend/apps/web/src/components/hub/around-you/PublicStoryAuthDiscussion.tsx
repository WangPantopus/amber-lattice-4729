'use client';

// Signed-in discussion block for public Around you story pages: loaded on demand only once the visitor
// has an active session (or finishes inline sign-in). Auto-commits any Draft-First / Tap-First pending
// action (reply, reaction, or helpful upvote) right in place, renders live StoryLocals, and offers a
// calm post-engagement "+ Follow <Town>" card.
import { useEffect, useRef, useState } from 'react';
import { BellPlus, Check, ExternalLink } from 'lucide-react';
import * as api from '@pantopus/api';
import type { StoryCard } from '@pantopus/api';
import { toast } from '@/components/ui/toast-store';
import { usePostDetail } from '@/hooks/usePostDetail';
import StoryLocals, { usePatchStoryPost } from './StoryLocals';
import { takePendingPublicAction, type PendingPublicAction } from './publicStoryPending';

function makeRequestId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  return `pub-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export default function PublicStoryAuthDiscussion({
  story,
  town,
  stateCode,
  appPath,
  currentUserId,
  handoffAction,
  onClearHandoff,
  onClearDraft,
  engaged,
  onEngaged,
}: {
  story: StoryCard;
  town: string;
  stateCode: string | null;
  appPath: string;
  currentUserId: string;
  /** Pending action passed directly from inline sign-in (or null when returning from OAuth). */
  handoffAction: PendingPublicAction | null;
  onClearHandoff: () => void;
  onClearDraft: () => void;
  engaged: boolean;
  onEngaged: () => void;
}) {
  const postId = story.post_id || null;
  const conversation = usePostDetail(postId, { enabled: Boolean(postId), seed: story.post ?? null });
  const patchPost = usePatchStoryPost();
  const post = conversation.post ?? story.post ?? null;

  const [committing, setCommitting] = useState(false);
  const [following, setFollowing] = useState(false);
  const [followed, setFollowed] = useState(false);
  const committedKeys = useRef<Set<string>>(new Set());
  // One request id per pending reply, so "Try again" after a lost answer is the same reply to the server, never a second.
  const requestIds = useRef<Map<string, string>>(new Map());
  const [heldReply, setHeldReply] = useState<{
    pending: Extract<PendingPublicAction, { kind: 'reply' }>;
    reason: string;
    /** The reply asked for a made-up name this account can't use: only the person may choose their own name. */
    needsOwnName: boolean;
    asMyself?: boolean;
  } | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  const mapCoords = story.hero.kind === 'map'
    ? { lat: story.hero.lat, lng: story.hero.lng }
    : story.context_hero?.kind === 'map'
      ? { lat: story.context_hero.lat, lng: story.context_hero.lng }
      : null;

  // Commits one pending action. A reply that could not be posted is never dropped: it stays on the page (`heldReply`)
  // with what went wrong, and the person decides what happens to it. `asMyself` posts a reply that asked for a made-up
  // name under the person's own name, and only ever runs from their own tap.
  const commit = async (pending: PendingPublicAction, { asMyself = false }: { asMyself?: boolean } = {}) => {
    if (!postId) return;
    setCommitting(true);
    setHeldReply(null);
    try {
      if (pending.kind === 'reply') {
        let postAs: 'pen_name' | undefined;
        if (pending.usePenName && !asMyself) {
          // The reply was written to go out under a made-up name. If this account can't use one (no verified home
          // yet, a new account, names paused) or the name can't be set up, the reply is not posted under the
          // person's own name behind their back.
          let refusal: string | null = null;
          try {
            const pen = await api.penNames.getMine();
            if (!pen.pen_name) {
              if (pen.allowed) await api.penNames.takeName({});
              else refusal = pen.refusal?.message || 'A made-up name isn’t available for this account yet.';
            }
          } catch (err) {
            refusal = err instanceof Error && err.message ? err.message : 'Couldn’t set up a made-up name right now.';
          }
          if (refusal) {
            if (mountedRef.current) setHeldReply({ pending, reason: refusal, needsOwnName: true });
            return;
          }
          postAs = 'pen_name';
        }
        // The same reply sent again is the same request; the same words under the other name is a new one.
        const requestKey = `${pending.at}:${postAs ?? 'own'}`;
        let requestId = requestIds.current.get(requestKey);
        if (!requestId) {
          requestId = makeRequestId();
          requestIds.current.set(requestKey, requestId);
        }
        try {
          const res = await api.posts.addComment(postId, {
            comment: pending.text,
            parentCommentId: pending.parentId ?? undefined,
            clientRequestId: requestId,
            ...(postAs ? { postAs } : {}),
          });
          if (mountedRef.current) {
            onClearDraft();
            const fresh = res.comment;
            conversation.setComments((prev) => (prev.some((c) => c.id === fresh.id) ? prev : [...prev, fresh]));
            await Promise.all([conversation.postQuery.refetch(), conversation.commentsQuery.refetch()]);
            toast.success(postAs === 'pen_name' ? 'Reply posted under your made-up name' : 'Reply posted');
            onEngaged();
          }
        } catch (err) {
          if (mountedRef.current) {
            // The server refused the made-up name for this reply (the person already replied here under their own
            // name, a daily limit, words a made-up name may not carry): "Try again" would be refused the same way, so
            // the choice offered is their own name.
            const code = (err as { code?: unknown } | null)?.code;
            const penRefused = postAs === 'pen_name' && typeof code === 'string' && code.startsWith('PEN_NAME_');
            setHeldReply({
              pending,
              reason: err instanceof Error && err.message ? err.message : 'Couldn’t post your reply right now.',
              needsOwnName: penRefused,
              asMyself,
            });
          }
        }
      } else if (pending.kind === 'reaction') {
        const res = await api.posts.setReaction(postId, pending.emoji);
        if (mountedRef.current) {
          if (typeof res.likeCount === 'number') {
            patchPost(postId, { like_count: res.likeCount, userHasLiked: res.liked, userReaction: res.reaction ?? pending.emoji });
          }
          await conversation.postQuery.refetch();
          toast.success(`Saved ${pending.emoji} ${pending.label}`);
          onEngaged();
        }
      } else if (pending.kind === 'upvote') {
        const commentId = pending.commentId;
        const res = await api.posts.toggleCommentLike(postId, commentId, true);
        if (mountedRef.current) {
          conversation.setComments((prev) =>
            prev.map((entry) =>
              entry.id === commentId ? { ...entry, userHasLiked: res.liked, like_count: res.likeCount } : entry,
            ),
          );
          toast.success('Marked reply helpful');
          onEngaged();
        }
      }
    } catch (err) {
      if (mountedRef.current) {
        toast.error(err instanceof Error ? err.message : 'Couldn’t finish that right away. Please try again.');
      }
    } finally {
      if (mountedRef.current) setCommitting(false);
    }
  };

  useEffect(() => {
    if (!postId) return;
    // Prefer direct handoff from inline auth; otherwise consume any pending action saved before OAuth redirect.
    const stored = takePendingPublicAction(postId);
    const pending = handoffAction && handoffAction.postId === postId ? handoffAction : stored;
    if (!pending) return;

    const dedupeKey = `${pending.kind}:${pending.at}`;
    if (committedKeys.current.has(dedupeKey)) return;
    committedKeys.current.add(dedupeKey);
    if (handoffAction) onClearHandoff();

    void commit(pending);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [postId, handoffAction]);

  // "Follow <Town>" keeps one saved place per town: a town already among the person's saved places is followed
  // (after a reload too), and a second story from the same town adds nothing.
  const followCity = town.trim().toLowerCase();
  const followState = (stateCode || '').trim().toLowerCase();
  const hasTownPoint = Boolean(mapCoords);
  useEffect(() => {
    if (!engaged || !hasTownPoint || !followCity) return undefined;
    let active = true;
    api.savedPlaces.getSavedPlaces()
      .then((res) => {
        if (!active) return;
        const has = (res.savedPlaces || []).some((place) =>
          (place.city || '').trim().toLowerCase() === followCity
          && (!followState || (place.state || '').trim().toLowerCase() === followState));
        if (has) setFollowed(true);
      })
      .catch(() => { /* The button still works; the server keeps one place per point. */ });
    return () => { active = false; };
  }, [engaged, followCity, followState, hasTownPoint]);

  const handleFollowTown = async () => {
    if (!mapCoords || following || followed) return;
    setFollowing(true);
    try {
      await api.savedPlaces.create({
        label: story.place_label || town,
        placeType: 'searched',
        // The town, not the story's own spot: the pin of a crash or a venue is not the person's place. Two decimals
        // is about a kilometre.
        latitude: Math.round(mapCoords.lat * 100) / 100,
        longitude: Math.round(mapCoords.lng * 100) / 100,
        city: town,
        state: stateCode,
        expectedUserId: currentUserId,
      });
      setFollowed(true);
      toast.success(`Following ${town} in Pantopus`);
    } catch {
      toast.error(`Couldn’t follow ${town} right now. You can add it in Pantopus.`);
    } finally {
      setFollowing(false);
    }
  };

  if (!post) return null;

  return (
    <div className="space-y-4" data-testid="publicStoryAuthDiscussion">
      {committing ? (
        <div
          role="status"
          aria-live="polite"
          className="flex items-center gap-2 rounded-xl border border-[var(--p-brief-border)] bg-[var(--p-primary-tint)] px-3.5 py-2.5 text-xs font-semibold text-[var(--p-primary)]"
        >
          <span className="inline-block h-2 w-2 animate-pulse rounded-full bg-[var(--p-primary)]" aria-hidden="true" />
          Posting your update to this story…
        </div>
      ) : null}

      {heldReply ? (
        <div
          role="alert"
          data-testid="publicStoryHeldReply"
          className="space-y-2.5 rounded-2xl border border-[var(--p-amber)] bg-[var(--p-surface-raised)] p-3.5"
        >
          <p className="m-0 text-sm font-bold text-[var(--p-ink)]">Your reply wasn’t posted</p>
          <p className="m-0 text-xs leading-relaxed text-[var(--p-ink-sec)]">{heldReply.reason}</p>
          <p className="m-0 whitespace-pre-wrap break-words rounded-xl border border-[var(--p-border-subtle)] bg-[var(--p-surface)] px-3 py-2 text-sm leading-relaxed text-[var(--p-ink)]">
            {heldReply.pending.text}
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={committing}
              onClick={() => { void commit(heldReply.pending, { asMyself: heldReply.needsOwnName || heldReply.asMyself }); }}
              data-testid="publicStoryHeldReplyPost"
              className="inline-flex h-9 items-center rounded-xl bg-[var(--p-primary-fill)] px-3.5 text-xs font-bold text-white transition hover:opacity-90 disabled:opacity-50"
            >
              {heldReply.needsOwnName ? 'Post under my own name' : 'Try again'}
            </button>
            <button
              type="button"
              disabled={committing}
              onClick={() => { setHeldReply(null); onClearDraft(); }}
              data-testid="publicStoryHeldReplyDiscard"
              className="inline-flex h-9 items-center rounded-xl border border-[var(--p-border)] bg-[var(--p-surface)] px-3.5 text-xs font-bold text-[var(--p-ink)] hover:bg-[var(--p-surface-raised)] disabled:opacity-50"
            >
              Discard
            </button>
          </div>
        </div>
      ) : null}

      <StoryLocals
        story={story}
        post={post}
        comments={conversation.comments}
        commentsFailed={conversation.commentsFailed}
        setComments={conversation.setComments}
        refresh={async () => {
          const [fresh] = await Promise.all([conversation.postQuery.refetch(), conversation.commentsQuery.refetch()]);
          const count = fresh.data?.post?.comment_count;
          return typeof count === 'number' ? count : null;
        }}
        currentUserId={currentUserId}
        allowQuote={false}
        onEngaged={onEngaged}
      />

      {engaged && mapCoords ? (
        <aside
          className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[var(--p-brief-border)] bg-[var(--p-brief-box)] p-4"
          data-testid="publicStoryFollowTown"
        >
          <div className="min-w-[12rem] flex-1">
            <p className="m-0 text-sm font-bold text-[var(--p-ink)]">
              Want daily local briefs for {town}?
            </p>
            <p className="m-0 mt-0.5 text-xs leading-relaxed text-[var(--p-ink-sec)]">
              Follow {town} to see local updates, alerts, and community discussions in Today → Around you.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => { void handleFollowTown(); }}
              disabled={following || followed}
              data-testid="publicStoryFollowButton"
              className={`inline-flex h-9 items-center gap-1.5 rounded-xl px-3.5 text-xs font-bold transition ${
                followed
                  ? 'border border-[var(--p-emerald)] bg-[var(--p-emerald-tint)] text-[var(--p-emerald)]'
                  : 'bg-[var(--p-primary-fill)] text-white hover:opacity-90'
              }`}
            >
              {followed ? <Check className="h-3.5 w-3.5" aria-hidden="true" /> : <BellPlus className="h-3.5 w-3.5" aria-hidden="true" />}
              {followed ? `Following ${town}` : following ? 'Saving…' : `Follow ${town}`}
            </button>
            <a
              href={appPath}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-[var(--p-border)] bg-[var(--p-surface)] px-3.5 text-xs font-bold text-[var(--p-ink)] hover:bg-[var(--p-surface-raised)]"
            >
              Open in Pantopus <ExternalLink className="h-3 w-3" aria-hidden="true" />
            </a>
          </div>
        </aside>
      ) : null}
    </div>
  );
}
