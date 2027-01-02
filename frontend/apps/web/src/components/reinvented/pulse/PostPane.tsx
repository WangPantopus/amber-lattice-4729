'use client';

// A post opened on the map in its own window (PHASE-6 O, the web from 1,024 px), where a narrower screen opens the post's own
// page: today's post card (through the list's own PostRow, so its reactions, Repost, Send and More are the list's) and today's
// comment thread under it, read and written as the post's page does (today's usePostDetail and the same three calls). Today's
// files are used unedited; the post's own page stays for a link opened directly, and its "open" goes there.

import { useEffect, useRef, useState, type ComponentProps, type MutableRefObject } from 'react';
import { useRouter } from 'next/navigation';
import * as api from '@pantopus/api';
import type { Post } from '@pantopus/api';
import { CommentThread } from '@/components/feed';
import { usePostDetail } from '@/hooks/usePostDetail';
import PostRow from './PostRow';
import { itemPoint } from './PulseMap';
import { withoutMedia } from './PostPicture';
import { usePostWithLayers } from './PostPageLayers';
import type { Point } from './listApi';

type CardProps = ComponentProps<typeof PostRow>['card'];

/** The post a window read itself, and a way to patch that copy, as the page patches its lists' copies. */
export interface PaneRead {
  post: Post;
  patch(change: (p: Post) => Partial<Post>): void;
}

export default function PostPane({
  id,
  listed,
  shared,
  card,
  account,
  onPlace,
  showToast,
  bare = false,
  onGone,
  patchListed,
}: {
  id: string;
  /** Beside its picture (a picture post's window): today's card without its media, which is drawn beside it. */
  bare?: boolean;
  /** The post as the list holds it (its card's answers patch the list); the post's own read fills in the rest. */
  listed: Post | null;
  /** Filled with the window's own read while the list doesn't hold the post, so the card's answers act on that copy. */
  shared?: MutableRefObject<PaneRead | null>;
  card: CardProps;
  account: string | null;
  onPlace(p: Point): void;
  showToast(message: string): void;
  /** The server says the post is gone, or no longer this person's to read: the page takes its row out of its lists. */
  onGone?(id: string): void;
  /** Patches the lists' copies of a post (the page's own), for what the thread changes on a listed post's card. */
  patchListed?(id: string, patch: (p: Post) => Partial<Post>): void;
}) {
  const router = useRouter();
  const { post: read, comments, setPost, setComments, postQuery, commentsQuery, unavailable, commentsFailed } = usePostDetail(id, { seed: listed });
  // The window's own read comes without what the Studio placed on the post: read as the post's page reads it.
  const layered = usePostWithLayers(read, !listed);
  // Gone or refused (404, 403): the list's copy is not drawn in its place (it stayed, with a comment box that failed).
  const post = unavailable ? null : listed ?? layered;
  const gone = useRef(onGone);
  gone.current = onGone;
  useEffect(() => {
    if (unavailable) gone.current?.(id);
  }, [unavailable, id]);
  const [posting, setPosting] = useState(false);
  const postingRef = useRef(false);
  const deletingComments = useRef(new Set<string>());
  const likingComments = useRef(new Set<string>());
  const thread = useRef<HTMLDivElement>(null);
  // Not listed (a map mark in Close circle, My Atlas's Posts, "Curious things near you"): the heart, reactions, Save and
  // Repost found nothing to act on. The page gets this read and patches it (the post's kept copy, as its own page does).
  useEffect(() => {
    if (!shared || listed || !read) return undefined;
    shared.current = { post: read, patch: (change) => setPost((p: Post | null) => (p ? { ...p, ...change(p) } : p)) };
    return () => {
      shared.current = null;
    };
  }, [shared, listed, read, setPost]);

  // A read that failed for another reason (offline, the server): said, with a way to try again. It said "Opening the
  // post…" for good.
  if (!post && !unavailable && postQuery.isError)
    return (
      <div className="rp-empty">
        <p>The post couldn’t load.</p>
        <button type="button" className="rp-button" disabled={postQuery.isFetching} onClick={() => void postQuery.refetch()}>
          Try again
        </button>
      </div>
    );
  if (!post) return <p className="rp-postpane-note">{unavailable ? 'This post isn’t available.' : 'Opening the post…'}</p>;

  const add = async ({ text, parentId, files = [], clientRequestId, postAs, businessId, attachment }: {
    text: string;
    parentId?: string;
    files?: File[];
    clientRequestId: string;
    postAs?: 'pen_name' | 'business';
    businessId?: string;
    attachment?: api.posts.BusinessReplyAttachmentInput | null;
  }) => {
    if (postingRef.current) return false;
    postingRef.current = true;
    setPosting(true);
    try {
      const res = await api.posts.addComment(id, {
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
          const up = await api.upload.uploadCommentMedia(next.id, files);
          next = { ...next, attachments: up.attachments || [] };
        } catch {
          uploadFailed = true;
        }
      }
      const already = comments.some((c) => c.id === next.id);
      setComments((prev) => (prev.some((c) => c.id === next.id) ? prev.map((c) => (c.id === next.id ? next : c)) : [...prev, next]));
      if (!already) {
        setPost((p: Post | null) => (p ? { ...p, comment_count: (p.comment_count || 0) + 1 } : p));
        // A listed post's card is drawn from the list's copy: its count follows too (the card above the thread and the
        // row in the list kept the old one).
        if (listed) patchListed?.(id, (p) => ({ comment_count: (p.comment_count || 0) + 1 }));
      }
      void postQuery.refetch();
      showToast(uploadFailed ? 'Comment posted; images not confirmed. Send to retry or Clear to discard draft.' : 'Comment posted');
      return !uploadFailed;
    } catch (err) {
      showToast(err instanceof Error && err.message ? err.message : 'Failed to add comment');
      return false;
    } finally {
      postingRef.current = false;
      setPosting(false);
    }
  };
  const remove = async (commentId: string, deletedIds: ReadonlySet<string>) => {
    if (deletingComments.current.has(commentId)) return;
    deletingComments.current.add(commentId);
    try {
      await api.posts.deleteComment(id, commentId);
      setComments((prev) => prev.filter((c) => !deletedIds.has(c.id)));
      setPost((p: Post | null) => (p ? { ...p, comment_count: Math.max(0, (p.comment_count || deletedIds.size) - deletedIds.size) } : p));
      if (listed) patchListed?.(id, (p) => ({ comment_count: Math.max(0, (p.comment_count || deletedIds.size) - deletedIds.size) }));
      void postQuery.refetch();
      void commentsQuery.refetch();
      showToast('Comment deleted');
    } catch {
      showToast('Failed to delete comment');
    } finally {
      deletingComments.current.delete(commentId);
    }
  };
  const like = async (commentId: string) => {
    if (likingComments.current.has(commentId)) return;
    likingComments.current.add(commentId);
    try {
      const c = comments.find((x) => x.id === commentId);
      const res = await api.posts.toggleCommentLike(id, commentId, !(c?.userHasLiked ?? false));
      setComments((prev) => prev.map((x) => (x.id === commentId ? { ...x, userHasLiked: res.liked, like_count: res.likeCount } : x)));
    } catch {
      showToast('Couldn’t update your like. Please try again.');
    } finally {
      likingComments.current.delete(commentId);
    }
  };

  return (
    <div className="rp-postpane">
      <PostRow
        post={bare ? withoutMedia(post) : post}
        point={itemPoint({ type: 'post', id: post.id, band: null, post })}
        onPlace={onPlace}
        card={{
          ...card,
          // In the window the thread is right here; "open" goes to the post's own page.
          onComment: () => thread.current?.querySelector<HTMLElement>('textarea, [contenteditable="true"]')?.focus(),
          onOpenDetail: () => router.push(`/app/feed/post/${encodeURIComponent(post.id)}`),
        }}
      />
      <div ref={thread} className="rp-postpane-thread">
        {/* As on the post's page: a thread that couldn't be read says so (it was a blank thread). */}
        {commentsFailed && (
          <div className="flex items-center justify-between gap-3 px-4 py-3 text-sm text-app-muted">
            <span>Couldn’t load comments.</span>
            <button type="button" onClick={() => void commentsQuery.refetch()} className="font-medium text-primary-600 hover:text-primary-700">
              Try again
            </button>
          </div>
        )}
        <CommentThread
          comments={comments}
          onAddComment={add}
          onDeleteComment={remove}
          onLikeComment={like}
          currentUserId={account ?? undefined}
          isPosting={posting}
          post={post}
          emptyText={commentsFailed || commentsQuery.isPending ? null : undefined}
        />
      </div>
    </div>
  );
}
