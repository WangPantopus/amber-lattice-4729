'use client';

// Public discussion section on Around you shared story pages (/news/<state>/<city>/<slug> and /posts/<id>):
// - Logged-out visitors immediately read live-moderated public replies, tap reactions, tap Helpful on replies,
//   pick 1-tap conversation starters, or type their full reply (with an optional "Made-up name" switch).
//   Submitting preserves their intent and opens the lightweight 1-tap inline auth sheet right over the story.
// - Signed-in visitors upgrade seamlessly to the lazy-loaded live StoryLocals thread with auto-commit.
import dynamic from 'next/dynamic';
import { useMemo, type RefObject } from 'react';
import { CornerDownRight, MessageCircle, Send, Sparkles, ThumbsUp, X } from 'lucide-react';
import type { PublicStoryComment, StoryCard } from '@pantopus/api';
import { postReactionName, shownPostReactions } from '@pantopus/ui-utils';
import { shortAgo } from '@/lib/aroundYou';
import { safeHttpUrl } from '@/lib/safeHttpUrl';
import type { PendingPublicAction } from './publicStoryPending';

const PublicStoryAuthDiscussion = dynamic(() => import('./PublicStoryAuthDiscussion'), {
  ssr: false,
  loading: () => null,
});

const fixedDay = (iso: string) => {
  const at = new Date(iso);
  return Number.isNaN(at.getTime()) ? '' : at.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
};

function initialsOf(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (!words.length) return 'L';
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return `${words[0][0]}${words[words.length - 1][0]}`.toUpperCase();
}

function CommentAvatar({ name, avatarUrl, isPenName }: { name: string; avatarUrl: string | null; isPenName: boolean }) {
  const safeAvatar = safeHttpUrl(avatarUrl);
  if (safeAvatar) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={safeAvatar}
        alt=""
        loading="lazy"
        decoding="async"
        referrerPolicy="no-referrer"
        className="h-8 w-8 flex-shrink-0 rounded-full border border-[var(--p-border)] object-cover"
      />
    );
  }
  return (
    <span
      aria-hidden="true"
      className={`flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-full text-[11px] font-bold ${
        isPenName
          ? 'border border-[var(--p-brief-border)] bg-[var(--p-primary-tint)] text-[var(--p-primary)]'
          : 'border border-[var(--p-border)] bg-[var(--p-surface-sunken)] text-[var(--p-ink-sec)]'
      }`}
    >
      {initialsOf(name)}
    </span>
  );
}

function PublicCommentCard({
  comment,
  now,
  nested = false,
  onUpvote,
  onReply,
}: {
  comment: PublicStoryComment;
  now: number | null;
  nested?: boolean;
  onUpvote: (comment: PublicStoryComment) => void;
  onReply: (comment: PublicStoryComment) => void;
}) {
  const timeLabel = now !== null ? shortAgo(comment.created_at, now) : fixedDay(comment.created_at);
  return (
    <article
      className={nested
        ? 'mt-2.5 border-l-2 border-[var(--p-border)] pl-3.5'
        : 'rounded-2xl border border-[var(--p-border)] bg-[var(--p-surface-raised)] p-3.5'}
      data-testid={nested ? 'publicStoryReplyNested' : 'publicStoryReply'}
    >
      <div className="flex items-start gap-2.5">
        <CommentAvatar name={comment.author_name} avatarUrl={comment.author_avatar_url} isPenName={comment.is_pen_name} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
            <span className="font-bold text-[var(--p-ink)]">{comment.author_name}</span>
            {comment.is_pen_name ? (
              <span className="rounded-full bg-[var(--p-primary-tint)] px-2 py-0.5 text-[10px] font-semibold text-[var(--p-primary)]">
                Made-up name
              </span>
            ) : null}
            {timeLabel ? (
              <time dateTime={comment.created_at} className="text-[11px] text-[var(--p-ink-muted)]">
                {timeLabel}
              </time>
            ) : null}
          </div>
          <p className="m-0 mt-1.5 whitespace-pre-wrap break-words text-sm leading-relaxed text-[var(--p-ink-strong)]">
            {comment.comment}
          </p>
          <div className="mt-2 flex items-center gap-3">
            <button
              type="button"
              onClick={() => onUpvote(comment)}
              data-testid={`publicCommentUpvote_${comment.id}`}
              className="inline-flex h-7 items-center gap-1 rounded-lg px-2 text-[11px] font-semibold text-[var(--p-ink-sec)] transition hover:bg-[var(--p-surface-sunken)] hover:text-[var(--p-primary)]"
            >
              <ThumbsUp className="h-3 w-3" aria-hidden="true" />
              <span>Helpful</span>
              {comment.like_count > 0 ? <span className="font-bold">{comment.like_count}</span> : null}
            </button>
            {!nested ? (
              <button
                type="button"
                onClick={() => onReply(comment)}
                className="inline-flex h-7 items-center gap-1 rounded-lg px-2 text-[11px] font-semibold text-[var(--p-ink-sec)] transition hover:bg-[var(--p-surface-sunken)] hover:text-[var(--p-primary)]"
              >
                <CornerDownRight className="h-3 w-3" aria-hidden="true" />
                <span>Reply</span>
              </button>
            ) : null}
          </div>
        </div>
      </div>
    </article>
  );
}

export interface PublicStoryDiscussionProps {
  story: StoryCard;
  initialComments: PublicStoryComment[];
  conversationStarters: string[];
  town: string;
  stateCode: string | null;
  now: number | null;
  appPath: string;
  authenticatedUserId: string | null;
  handoffAction: PendingPublicAction | null;
  onClearHandoff: () => void;
  onRequireAuth: (action: PendingPublicAction) => void;
  composerRef: RefObject<HTMLTextAreaElement | null>;
  draft: string;
  setDraft: (next: string) => void;
  usePenName: boolean;
  setUsePenName: (next: boolean) => void;
  replyTarget: { id: string; authorName: string } | null;
  setReplyTarget: (next: { id: string; authorName: string } | null) => void;
  engaged: boolean;
  onEngaged: () => void;
}

export default function PublicStoryDiscussion({
  story,
  initialComments,
  conversationStarters,
  town,
  stateCode,
  now,
  appPath,
  authenticatedUserId,
  handoffAction,
  onClearHandoff,
  onRequireAuth,
  composerRef,
  draft,
  setDraft,
  usePenName,
  setUsePenName,
  replyTarget,
  setReplyTarget,
  engaged,
  onEngaged,
}: PublicStoryDiscussionProps) {
  const post = story.post;
  const postId = story.post_id || post?.id || '';
  const replies = Math.max(post?.comment_count ?? 0, initialComments.length);
  const palette = story.reaction_palette.length ? story.reaction_palette : [{ emoji: '👍', label: 'Helpful' }];
  const perEmoji = Array.isArray(post?.reactions);
  const counts = new Map(post && perEmoji ? shownPostReactions(post).map((entry) => [entry.reaction, entry.count]) : []);
  const totalFallback = perEmoji ? 0 : Math.max(0, post?.like_count ?? 0);
  const others = story.is_sensitive ? [] : [...counts.entries()].filter(([emoji]) => !palette.some((entry) => entry.emoji === emoji));

  const { roots, childrenByParent } = useMemo(() => {
    const byParent = new Map<string, PublicStoryComment[]>();
    const top: PublicStoryComment[] = [];
    for (const item of initialComments) {
      if (item.parent_comment_id) {
        const list = byParent.get(item.parent_comment_id) ?? [];
        list.push(item);
        byParent.set(item.parent_comment_id, list);
      } else {
        top.push(item);
      }
    }
    return { roots: top, childrenByParent: byParent };
  }, [initialComments]);

  // Once the visitor has an active Pantopus session, hand over to the live authenticated thread.
  if (authenticatedUserId && postId) {
    return (
      <section className="mt-6" aria-label="Local discussion" data-testid="publicStoryLocals">
        <PublicStoryAuthDiscussion
          story={story}
          town={town}
          stateCode={stateCode}
          appPath={appPath}
          currentUserId={authenticatedUserId}
          handoffAction={handoffAction}
          onClearHandoff={onClearHandoff}
          onClearDraft={() => {
            setDraft('');
            setReplyTarget(null);
          }}
          engaged={engaged}
          onEngaged={onEngaged}
        />
      </section>
    );
  }

  const submitDraft = (event: React.FormEvent) => {
    event.preventDefault();
    const text = draft.trim();
    if (!text || !postId) return;
    onRequireAuth({
      kind: 'reply',
      postId,
      storyId: story.id,
      text,
      parentId: replyTarget?.id ?? null,
      replyToName: replyTarget?.authorName ?? null,
      usePenName,
      at: Date.now(),
    });
  };

  const triggerReaction = (emoji: string, label: string) => {
    if (!postId) return;
    onRequireAuth({
      kind: 'reaction',
      postId,
      storyId: story.id,
      emoji,
      label,
      at: Date.now(),
    });
  };

  const triggerUpvote = (comment: PublicStoryComment) => {
    if (!postId) return;
    onRequireAuth({
      kind: 'upvote',
      postId,
      storyId: story.id,
      commentId: comment.id,
      authorName: comment.author_name,
      at: Date.now(),
    });
  };

  const pickStarter = (starter: string) => {
    setDraft(starter);
    composerRef.current?.focus({ preventScroll: false });
  };

  const startReplyTo = (comment: PublicStoryComment) => {
    setReplyTarget({ id: comment.id, authorName: comment.author_name });
    composerRef.current?.focus({ preventScroll: false });
    composerRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };

  return (
    <section
      id="discussion"
      className="mt-6 space-y-4 border-t border-[var(--p-border)] pt-5"
      aria-labelledby={`aym-public-locals-${story.id}`}
      data-testid="publicStoryLocals"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <h2 id={`aym-public-locals-${story.id}`} className="m-0 flex items-center gap-2 text-base font-bold text-[var(--p-ink)]">
            <MessageCircle className="h-4 w-4 text-[var(--p-primary)]" aria-hidden="true" />
            <span>Locals talking ({replies})</span>
          </h2>
          <p className="m-0 mt-0.5 text-xs text-[var(--p-ink-muted)]">
            {story.is_sensitive
              ? 'Quieter reactions for sensitive local news'
              : `Tap a reaction or write a reply below — no account needed to draft.`}
          </p>
        </div>
      </div>

      {/* Tap-First interactive reactions */}
      <div className="flex flex-wrap gap-2" role="group" aria-label="Reactions" data-testid="publicStoryReactions">
        {palette.map((entry) => {
          const count = counts.get(entry.emoji) ?? 0;
          return (
            <button
              key={entry.emoji}
              type="button"
              onClick={() => triggerReaction(entry.emoji, entry.label)}
              data-testid={`publicReaction_${postReactionName(entry.emoji).toLowerCase()}`}
              className="flex h-9 items-center gap-1.5 rounded-full border border-[var(--p-border)] bg-[var(--p-surface-raised)] px-3 text-xs font-semibold text-[var(--p-ink-strong)] transition hover:border-[var(--p-primary)] hover:bg-[var(--p-primary-tint)] hover:text-[var(--p-primary)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--p-primary)]"
            >
              <span aria-hidden="true">{entry.emoji}</span>
              <span>{entry.label}</span>
              {count > 0 ? <span className="font-bold">{count}</span> : null}
            </button>
          );
        })}
        {others.map(([emoji, count]) => (
          <button
            key={emoji}
            type="button"
            onClick={() => triggerReaction(emoji, postReactionName(emoji))}
            className="flex h-9 items-center gap-1.5 rounded-full border border-[var(--p-border)] bg-[var(--p-surface-raised)] px-3 text-xs font-semibold text-[var(--p-ink-strong)] transition hover:border-[var(--p-primary)] hover:bg-[var(--p-primary-tint)]"
          >
            <span aria-hidden="true">{emoji}</span>
            <span className="sr-only">{postReactionName(emoji)}</span>
            <span className="font-bold">{count}</span>
          </button>
        ))}
        {totalFallback > 0 ? (
          <span className="flex h-9 items-center px-1 text-xs font-semibold text-[var(--p-ink-sec)]">
            {totalFallback} {totalFallback === 1 ? 'reaction' : 'reactions'}
          </span>
        ) : null}
      </div>

      {/* Draft-First Reply Composer */}
      {postId ? (
        <form
          onSubmit={submitDraft}
          className="rounded-2xl border border-[var(--p-border)] bg-[var(--p-surface-raised)] p-3.5 shadow-sm transition focus-within:border-[var(--p-primary)]"
          data-testid="publicStoryComposer"
        >
          {conversationStarters.length > 0 && !draft && !replyTarget ? (
            <div className="mb-2.5 flex flex-wrap items-center gap-1.5" aria-label="Conversation starters">
              {conversationStarters.map((starter) => (
                <button
                  key={starter}
                  type="button"
                  onClick={() => pickStarter(starter)}
                  data-testid="publicStarterChip"
                  className="rounded-full border border-[var(--p-border)] bg-[var(--p-surface)] px-2.5 py-1 text-[11px] font-medium text-[var(--p-ink-sec)] transition hover:border-[var(--p-primary)] hover:bg-[var(--p-primary-tint)] hover:text-[var(--p-primary)]"
                >
                  {starter}
                </button>
              ))}
            </div>
          ) : null}

          {replyTarget ? (
            <div className="mb-2 inline-flex items-center gap-1.5 rounded-full bg-[var(--p-primary-tint)] px-2.5 py-1 text-[11px] font-semibold text-[var(--p-primary)]">
              <span>Replying to {replyTarget.authorName}</span>
              <button
                type="button"
                onClick={() => setReplyTarget(null)}
                aria-label="Cancel replying to comment"
                className="rounded-full p-0.5 hover:bg-[var(--p-primary-tint-strong)]"
              >
                <X className="h-3 w-3" aria-hidden="true" />
              </button>
            </div>
          ) : null}

          <label htmlFor={`public-reply-input-${story.id}`} className="sr-only">
            Write a local reply about {town}
          </label>
          <textarea
            ref={composerRef}
            id={`public-reply-input-${story.id}`}
            rows={3}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            placeholder={replyTarget ? `Write a reply to ${replyTarget.authorName}…` : `What do you think? Add a local note about ${town}…`}
            data-testid="publicStoryReplyInput"
            className="w-full resize-y rounded-xl border border-[var(--p-border-subtle)] bg-[var(--p-surface)] px-3 py-2.5 text-sm leading-relaxed text-[var(--p-ink)] placeholder:text-[var(--p-ink-muted)] focus:border-[var(--p-primary)] focus:outline-none"
          />

          <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              role="switch"
              aria-checked={usePenName}
              onClick={() => setUsePenName(!usePenName)}
              data-testid="publicComposerPenName"
              className={`inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-[11px] font-semibold transition ${
                usePenName
                  ? 'border-[var(--p-primary-fill)] bg-[var(--p-primary-tint-strong)] text-[var(--p-primary)]'
                  : 'border-[var(--p-border)] bg-[var(--p-surface)] text-[var(--p-ink-sec)] hover:bg-[var(--p-surface-sunken)]'
              }`}
            >
              <Sparkles className="h-3 w-3" aria-hidden="true" />
              <span>{usePenName ? 'Using a made-up name' : 'Reply with a made-up name'}</span>
            </button>

            <button
              type="submit"
              disabled={!draft.trim()}
              data-testid="publicStoryReplySubmit"
              className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[var(--p-primary-fill)] px-4 text-xs font-bold text-white transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45"
            >
              <Send className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Post reply</span>
            </button>
          </div>
        </form>
      ) : null}

      {/* Visible public-safe local replies */}
      {roots.length > 0 ? (
        <div className="space-y-3" data-testid="publicStoryCommentsList">
          {roots.map((comment) => {
            const nested = childrenByParent.get(comment.id) ?? [];
            return (
              <div key={comment.id}>
                <PublicCommentCard
                  comment={comment}
                  now={now}
                  onUpvote={triggerUpvote}
                  onReply={startReplyTo}
                />
                {nested.length > 0 ? (
                  <div className="ml-4 space-y-2 sm:ml-6">
                    {nested.map((child) => (
                      <PublicCommentCard
                        key={child.id}
                        comment={child}
                        now={now}
                        nested
                        onUpvote={triggerUpvote}
                        onReply={startReplyTo}
                      />
                    ))}
                  </div>
                ) : null}
              </div>
            );
          })}
          {replies > initialComments.length ? (
            <p className="m-0 text-center text-xs text-[var(--p-ink-muted)]">
              Showing {initialComments.length} of {replies} local replies ·{' '}
              <a href={appPath} rel="nofollow" className="font-semibold text-[var(--p-primary)] hover:underline">
                View full thread in Pantopus
              </a>
            </p>
          ) : null}
        </div>
      ) : (
        <div className="rounded-2xl border border-dashed border-[var(--p-border)] bg-[var(--p-surface-raised)] px-4 py-5 text-center">
          <p className="m-0 text-sm font-semibold text-[var(--p-ink)]">
            Be the first local to weigh in around {town}
          </p>
          <p className="m-0 mt-1 text-xs text-[var(--p-ink-muted)]">
            Pick a starter above or share helpful local context — you can post under a made-up name.
          </p>
        </div>
      )}
    </section>
  );
}
