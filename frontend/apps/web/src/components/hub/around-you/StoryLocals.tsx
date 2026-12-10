'use client';

// "Locals talking" under a story (Around you Magazine, 2026-12-02): the story's post, as Pulse has it. Its reactions
// are the post's own emoji under the server's Around you words (`reaction_palette`; a sensitive story offers only its
// quieter set), Repost and Repost with your words go to Pulse, and the replies are the post's threads with the same
// reply box, made-up names, moderation and notifications as everywhere else. Every change shows at once here, on the
// magazine's cards, in the feed and on the post page.
import { useMemo, useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Repeat2 } from 'lucide-react';
import * as api from '@pantopus/api';
import type { StoryCard } from '@pantopus/api';
import type { Post, PostComment } from '@pantopus/types';
import { chosenUsername } from '@pantopus/utils';
import { postReactionName, shownPostReactions, viewerPostReaction } from '@pantopus/ui-utils';
import CommentThread from '@/components/feed/CommentThread';
import { reactedPostPatch, reactionFieldsOf, serverReactionPatch } from '@/components/feed/PostReactions';
import { useRepostToggle } from '@/components/feed/repost';
import { toast } from '@/components/ui/toast-store';
import { patchPostInFeedCaches } from '@/hooks/useFeedData';
import { openQuoteComposer } from '@/lib/feedComposerEvents';
import { patchAroundYouPostEverywhere } from '@/lib/aroundYou';

/** A change to the story's post, everywhere it is kept. */
export function usePatchStoryPost() {
  const queryClient = useQueryClient();
  return (postId: string, changes: Partial<Post>) => {
    patchPostInFeedCaches(queryClient, postId, changes);
    patchAroundYouPostEverywhere(queryClient, postId, changes);
  };
}

export default function StoryLocals({ story, post, comments, commentsFailed, setComments, refresh, currentUserId, focusReply, allowQuote = true, onEngaged }: {
  story: StoryCard;
  /** The post as kept (usePostDetail), with the card's copy until it's read. */
  post: Post;
  comments: PostComment[];
  commentsFailed: boolean;
  setComments: (next: (prev: PostComment[]) => PostComment[]) => void;
  /** Reads the post and its replies again (after a reply, for the counts). */
  refresh: () => Promise<number | null>;
  currentUserId?: string;
  focusReply?: boolean;
  /** Hide the in-app quote composer button on public pages where AppShell is not mounted. */
  allowQuote?: boolean;
  /** Called once the viewer reacts or posts a reply (used by public story pages to offer + Follow town). */
  onEngaged?: () => void;
}) {
  const patch = usePatchStoryPost();
  const postId = post.id;
  const [posting, setPosting] = useState(false);
  const busy = useRef(false);

  const palette = story.reaction_palette.length ? story.reaction_palette : [{ emoji: '👍', label: 'Helpful' }];
  const counts = useMemo(() => new Map(shownPostReactions(post).map((entry) => [entry.reaction, entry.count])), [post]);
  const mine = viewerPostReaction(post);
  // Other emoji people picked elsewhere (Pulse) show with their counts, after the palette; a sensitive story shows
  // only its own set.
  const others = story.is_sensitive ? [] : [...counts.entries()].filter(([emoji]) => !palette.some((entry) => entry.emoji === emoji));

  const reactMutation = useMutation({
    mutationFn: ({ reaction }: { reaction: string | null }) => api.posts.setReaction(postId, reaction),
    onMutate: ({ reaction }) => {
      busy.current = true;
      const previous = reactionFieldsOf(post);
      patch(postId, reactedPostPatch(post, reaction));
      return { previous };
    },
    onSuccess: (res) => {
      patch(postId, serverReactionPatch(res, post.reactions));
      if (res.liked) onEngaged?.();
    },
    onError: (_err, _vars, context) => {
      if (context) patch(postId, context.previous);
      toast.error('Couldn’t update your reaction. Please try again.');
    },
    onSettled: () => { busy.current = false; },
  });
  const react = (emoji: string) => {
    if (busy.current) return;
    reactMutation.mutate({ reaction: mine === emoji ? null : emoji });
  };

  const { toggleRepost, repostingIds } = useRepostToggle({
    findPost: (id) => (id === postId ? post : undefined),
    applyPatch: patch,
    showToast: (message) => toast.info(message),
  });
  const reposted = Boolean(post.userHasReposted);
  const canRepost = post.archive_reason !== 'moderation';

  const handleAddComment = async ({ text, parentId, files = [], clientRequestId, postAs, businessId, attachment }: {
    text: string;
    parentId?: string;
    files?: File[];
    clientRequestId: string;
    postAs?: 'pen_name' | 'business';
    businessId?: string;
    attachment?: api.posts.BusinessReplyAttachmentInput | null;
  }) => {
    setPosting(true);
    try {
      const res = await api.posts.addComment(postId, {
        comment: text,
        parentCommentId: parentId,
        clientRequestId,
        ...(postAs ? { postAs } : {}),
        ...(businessId ? { businessId } : {}),
        ...(attachment ? { attachment } : {}),
      });
      let next = res.comment;
      let uploadFailed = false;
      if (files.length > 0) {
        try {
          const uploaded = await api.upload.uploadCommentMedia(next.id, files);
          next = { ...next, attachments: uploaded.attachments || [] };
        } catch {
          uploadFailed = true;
        }
      }
      const already = comments.some((comment) => comment.id === next.id);
      const count = (post.comment_count ?? comments.length) + (already ? 0 : 1);
      setComments((prev) => (prev.some((comment) => comment.id === next.id)
        ? prev.map((comment) => (comment.id === next.id ? next : comment))
        : [...prev, next]));
      // The magazine's card shows who replied and the latest words, as Around you's cards always have.
      const replier = {
        id: next.user_id || currentUserId || '',
        name: next.author?.displayName || chosenUsername(next.author?.handle) || 'You',
        avatar_url: next.author?.avatarUrl ?? null,
      };
      const words = (next.comment || '').replace(/\s+/g, ' ').trim();
      patch(postId, {
        comment_count: count,
        ...(words ? {
          conversation: {
            people: [replier, ...(post.conversation?.people ?? []).filter((person) => person.id !== replier.id)].slice(0, 3),
            latest: {
              id: next.id, user_id: replier.id, name: replier.name,
              text: words.length > 140 ? `${words.slice(0, 139).trimEnd()}…` : words,
              created_at: next.created_at,
            },
          },
        } : {}),
      });
      void refresh().then((fresh) => { if (typeof fresh === 'number') patch(postId, { comment_count: fresh }); });
      toast.success(uploadFailed ? 'Reply posted; the photo didn’t upload.' : 'Reply posted');
      onEngaged?.();
      return !uploadFailed;
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Couldn’t post your reply. Please try again.');
      return false;
    } finally {
      setPosting(false);
    }
  };

  const handleDeleteComment = async (commentId: string, deletedIds: ReadonlySet<string>) => {
    try {
      await api.posts.deleteComment(postId, commentId);
      const count = Math.max(0, (post.comment_count ?? comments.length) - deletedIds.size);
      setComments((prev) => prev.filter((comment) => !deletedIds.has(comment.id)));
      patch(postId, { comment_count: count });
      void refresh().then((fresh) => { if (typeof fresh === 'number') patch(postId, { comment_count: fresh }); });
      toast.info('Reply deleted');
    } catch {
      toast.error('Couldn’t delete the reply. Please try again.');
    }
  };

  const handleCommentLike = async (commentId: string) => {
    try {
      const comment = comments.find((entry) => entry.id === commentId);
      const res = await api.posts.toggleCommentLike(postId, commentId, !(comment?.userHasLiked ?? false));
      setComments((prev) => prev.map((entry) => (entry.id === commentId ? { ...entry, userHasLiked: res.liked, like_count: res.likeCount } : entry)));
    } catch {
      toast.error('Couldn’t update that reply. Please try again.');
    }
  };

  const replyCount = post.comment_count ?? comments.length;
  const chip = (selected: boolean) => `flex h-9 items-center gap-1.5 rounded-full border px-3 text-xs font-semibold transition ${
    selected
      ? 'border-[var(--p-primary-fill)] bg-[var(--p-primary-tint-strong)] text-[var(--p-primary)]'
      : 'border-[var(--p-border)] bg-[var(--p-surface-raised)] text-[var(--p-ink-strong)] hover:bg-[var(--p-surface-sunken)]'
  }`;

  return (
    <section className="space-y-4 border-t border-[var(--p-border)] pt-4" aria-labelledby={`aym-locals-${story.id}`} data-testid="storyLocals">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 id={`aym-locals-${story.id}`} className="m-0 text-sm font-bold text-[var(--p-ink)]">Locals talking ({replyCount})</h2>
          {story.is_sensitive ? (
            <p className="m-0 text-[11px] text-[var(--p-ink-muted)]">Quieter reactions for sensitive local news</p>
          ) : null}
        </div>
        {canRepost ? (
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => { void toggleRepost(postId, !reposted); }}
              disabled={repostingIds.has(postId)}
              aria-pressed={reposted}
              data-testid="storyRepost"
              className={`inline-flex h-9 items-center gap-1.5 rounded-xl border px-3 text-xs font-semibold transition disabled:opacity-60 ${
                reposted
                  ? 'border-[var(--p-emerald)] text-[var(--p-emerald)]'
                  : 'border-[var(--p-border)] text-[var(--p-ink-strong)] hover:bg-[var(--p-surface-raised)]'
              }`}
            >
              <Repeat2 className="h-3.5 w-3.5" aria-hidden="true" />
              {reposted ? 'Reposted' : 'Repost'}
              {post.share_count > 0 ? <span className="font-bold">{post.share_count}</span> : null}
            </button>
            {allowQuote ? (
              <button
                type="button"
                onClick={() => openQuoteComposer(post)}
                data-testid="storyQuote"
                className="inline-flex h-9 items-center rounded-xl bg-[var(--p-primary-fill)] px-3 text-xs font-bold text-white hover:opacity-90"
              >
                Repost with your words
              </button>
            ) : null}
          </div>
        ) : null}
      </div>

      <div className="flex flex-wrap gap-2" role="group" aria-label="Reactions">
        {palette.map((entry) => {
          const count = counts.get(entry.emoji) ?? 0;
          const selected = mine === entry.emoji;
          return (
            <button
              key={entry.emoji}
              type="button"
              onClick={() => react(entry.emoji)}
              aria-pressed={selected}
              aria-label={`${entry.label}${count ? `, ${count}` : ''}`}
              data-testid={`storyReaction_${postReactionName(entry.emoji).toLowerCase()}`}
              className={chip(selected)}
            >
              <span aria-hidden="true">{entry.emoji}</span>
              <span>{entry.label}</span>
              {count ? <span className="font-bold">{count}</span> : null}
            </button>
          );
        })}
        {others.map(([emoji, count]) => (
          <button
            key={emoji}
            type="button"
            onClick={() => react(emoji)}
            aria-pressed={mine === emoji}
            aria-label={`${postReactionName(emoji)}, ${count}`}
            className={chip(mine === emoji)}
          >
            <span aria-hidden="true">{emoji}</span>
            <span className="font-bold">{count}</span>
          </button>
        ))}
      </div>

      <div className="aym-thread rounded-2xl border border-[var(--p-border)] bg-[var(--p-surface)] p-3 text-[var(--p-ink)]">
        <CommentThread
          comments={comments}
          onAddComment={handleAddComment}
          onDeleteComment={handleDeleteComment}
          onLikeComment={handleCommentLike}
          currentUserId={currentUserId}
          isPosting={posting}
          emptyText={commentsFailed ? null : 'No replies yet. Add a helpful local note.'}
          placeholder="Add a helpful local note or reply…"
          autoFocus={focusReply}
          post={post}
          postAsOnFocus
        />
      </div>
    </section>
  );
}
