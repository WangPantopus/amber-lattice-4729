'use client';

import Image from 'next/image';
import { useState, useEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useRouter } from 'next/navigation';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  MessageCircle, Star, CalendarDays, Search, Megaphone,
  AlertTriangle, PenLine, Pencil, Siren, Tag, Wrench, Newspaper,
  Trophy, Compass, User as UserIcon,   Bookmark, Repeat2, Share2, X, CalendarCheck,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import * as api from '@pantopus/api';
import CommentThread from './CommentThread';
import UserAvatarLink from '@/components/user/UserAvatarLink';
import UserIdentityLink from '@/components/user/UserIdentityLink';
import { PostMediaPreview, resolvePostMediaSlots, useShownMedia } from './PostMediaGrid';
import PostMediaLightbox from './PostMediaLightbox';
import { PostLinkContent } from './LinkPreviewCard';
import LinkPreviewCard from './LinkPreviewCard';
import PostMetadata, { aroundStory } from './PostMetadata';
import { canSendPost, sharePost } from './sharePostLink';
import RepostChooser from './RepostChooser';
import QuotedPostCard from './QuotedPostCard';
import { readQuotedPost, useRepostToggle } from './repost';
import {
  FEED_TOAST_ACTION_MS, FEED_TOAST_ACTION_TEST_ID, SAVED_POSTS_PATH, SAVED_TOAST, UNSAVED_TOAST, type FeedToastAction,
} from './feedToasts';
import { openQuoteComposer } from '@/lib/feedComposerEvents';
import { formatTimeAgo as timeAgo, getPostTypeConfig, POST_TYPE_ICONS_LUCIDE, postReaction } from '@pantopus/ui-utils';
import { PostReactionBar, reactedPostPatch, reactionFieldsOf, serverReactionPatch } from './PostReactions';
import { hasSignals, PostSignalBar } from '@/components/reinvented/signals/PostSignals';
import { chosenUsername } from '@pantopus/utils';
import { patchPostInFeedCaches, removePostFromFeedCaches } from '@/hooks/useFeedData';
import { usePostDetail } from '@/hooks/usePostDetail';
import type { Post, PostComment as PostCommentType } from '@pantopus/types';
import { launchFeatures } from '@/lib/featureFlags';
import { MadeUpAuthorName, MadeUpAuthorPicture, MadeUpNameMarks, OnlyYouLine } from '@/components/penName/MadeUpName';
import { isMadeUp, isMadeUpByMe, penNameIdOf } from '@/components/penName/penName';

const LUCIDE_MAP: Record<string, LucideIcon> = {
  MessageCircle, Star, CalendarDays, Search, Megaphone, AlertTriangle,
  Pencil, Siren, Tag, Wrench, Newspaper, Trophy, Compass, User: UserIcon,
};

function typeIcon(type: string): ReactNode {
  const name = POST_TYPE_ICONS_LUCIDE[type] || 'Pencil';
  const Icon = LUCIDE_MAP[name] || PenLine;
  return <Icon className="w-4 h-4" />;
}

interface PostDetailPanelProps {
  postId: string | null;
  open: boolean;
  onClose: () => void;
  currentUserId?: string;
  initialPost?: Post | null;
  onPostChange?: (postId: string, patch: Partial<Post>) => void;
  canComment?: boolean;
  commentDisabledMessage?: string | null;
  /** Opened to reply (the card's Reply): the reply box is ready to type in once the post shows. */
  focusReply?: boolean;
}

export default function PostDetailPanel({
  postId,
  open,
  onClose,
  currentUserId,
  initialPost = null,
  onPostChange,
  canComment = true,
  commentDisabledMessage = null,
  focusReply = false,
}: PostDetailPanelProps) {
  const queryClient = useQueryClient();
  const router = useRouter();
  const [mounted, setMounted] = useState(false);
  useEffect(() => { setMounted(true); }, []);
  // The post and its comments come from the shared cache (hooks/usePostDetail):
  // the card's copy shows at once, a post opened before shows with its comments.
  const detail = usePostDetail(postId, { enabled: open, seed: initialPost });
  const post: Post | null = open ? detail.post : null;
  const comments: PostCommentType[] = open ? detail.comments : [];
  const { setPost, setComments, postQuery, commentsQuery, unavailable } = detail;
  const loading = open && postQuery.isFetching;
  const [commentPosting, setCommentPosting] = useState(false);
  const commentPostingRef = useRef(false);
  const commentDeletingRef = useRef(new Set<string>());
  const commentLikingRef = useRef(new Set<string>());
  const likeInFlight = useRef(false);
  const reactInFlight = useRef(false);
  const [toast, setToast] = useState<{ message: string; action?: FeedToastAction } | null>(null);
  const [repostChooserOpen, setRepostChooserOpen] = useState(false);
  const repostButtonRef = useRef<HTMLButtonElement>(null);
  /** Index into `post.media_urls` when viewing full-screen image; `null` = closed */
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  // An outside source's pictures that couldn't load are left out (`useShownMedia`); everyone else's keep every slot.
  const media = useShownMedia(post);
  const panelRef = useRef<HTMLDivElement>(null);
  const targetVersion = useRef(0);

  useEffect(() => {
    targetVersion.current += 1;
    setCommentPosting(false);
    setToast(null);
    setRepostChooserOpen(false);
    return () => { targetVersion.current += 1; };
  }, [postId, currentUserId, open]);

  // A message with a button ("View") stays longer, so there's time to reach it.
  const toastShown = useRef(0);
  const showToast = (message: string, action?: FeedToastAction) => {
    const target = targetVersion.current;
    const shown = ++toastShown.current;
    setToast({ message, action });
    window.setTimeout(() => {
      if (target === targetVersion.current && shown === toastShown.current) setToast(null);
    }, action ? FEED_TOAST_ACTION_MS : 2500);
  };

  const refreshCommentState = async () => {
    const [updated] = await Promise.all([postQuery.refetch(), commentsQuery.refetch()]);
    const count = updated.data?.post?.comment_count;
    if (postId && typeof count === 'number' && !updated.isError) {
      patchPostInFeedCaches(queryClient, postId, { comment_count: count });
      onPostChange?.(postId, { comment_count: count });
    }
  };

  // Deleted, or no longer visible to you: say so rather than showing the card's
  // copy as a live post, and stop the feed listing it.
  useEffect(() => {
    if (open && postId && unavailable) removePostFromFeedCaches(queryClient, postId);
  }, [open, postId, unavailable, queryClient]);

  // A refresh of the comments that failed keeps the ones shown and says so.
  const commentsRefreshFailed = open && !unavailable && commentsQuery.isError && commentsQuery.data !== undefined;
  useEffect(() => {
    if (commentsRefreshFailed) showToast('Could not refresh comments. Close and reopen this post to retry.');
  }, [commentsRefreshFailed, commentsQuery.errorUpdatedAt]);

  useEffect(() => {
    if (!open) {
      setLightboxIndex(null);
      return;
    }
    if (lightboxIndex !== null) return; // The media viewer owns its keyboard controls.
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', handler);
    return () => document.removeEventListener('keydown', handler);
  }, [open, onClose, lightboxIndex, post?.media_urls]);

  const handleAddComment = async ({ text, parentId, files = [], clientRequestId, postAs, businessId, attachment }: {
    text: string;
    parentId?: string;
    files?: File[];
    clientRequestId: string;
    postAs?: 'pen_name' | 'business';
    businessId?: string;
    attachment?: api.posts.BusinessReplyAttachmentInput | null;
  }) => {
    if (!postId || commentPostingRef.current) return false;
    const target = targetVersion.current;
    commentPostingRef.current = true;
    setCommentPosting(true);
    try {
      const res = await api.posts.addComment(postId, {
        comment: text,
        parentCommentId: parentId,
        clientRequestId,
        ...(postAs ? { postAs } : {}),
        ...(businessId ? { businessId } : {}),
        ...(attachment ? { attachment } : {}),
      });

      let nextComment = res.comment;
      let uploadFailed = false;
      if (files.length > 0) {
        try {
          const uploadRes = await api.upload.uploadCommentMedia(nextComment.id, files);
          nextComment = { ...nextComment, attachments: uploadRes.attachments || [] };
        } catch (err) {
          uploadFailed = true;
          console.warn('Failed to upload comment media', err);
        }
      }

      if (target !== targetVersion.current) return false;
      const alreadyAdded = comments.some((comment) => comment.id === nextComment.id);
      const nextCommentCount = (post?.comment_count ?? comments.length) + (alreadyAdded ? 0 : 1);
      setComments((prev) => prev.some((comment) => comment.id === nextComment.id)
        ? prev.map((comment) => comment.id === nextComment.id ? nextComment : comment)
        : [...prev, nextComment]);
      setPost((prev) => prev ? { ...prev, comment_count: nextCommentCount } : prev);
      // A card that shows the conversation (Today's Around you) shows this reply at once: its writer first among the
      // repliers, and its words as the latest.
      const replier = {
        id: nextComment.user_id || currentUserId || '',
        name: nextComment.author?.displayName || chosenUsername(nextComment.author?.handle) || 'You',
        avatar_url: nextComment.author?.avatarUrl ?? null,
      };
      const words = (nextComment.comment || '').replace(/\s+/g, ' ').trim();
      onPostChange?.(postId, {
        comment_count: nextCommentCount,
        ...(post?.post_metadata?.around_you && words ? {
          conversation: {
            people: [replier, ...(post.conversation?.people ?? []).filter((person) => person.id !== replier.id)].slice(0, 3),
            latest: {
              id: nextComment.id,
              user_id: replier.id,
              name: replier.name,
              text: words.length > 140 ? `${words.slice(0, 139).trimEnd()}…` : words,
              created_at: nextComment.created_at,
            },
          },
        } : {}),
      });
      void refreshCommentState();
      showToast(uploadFailed ? 'Comment posted; images not confirmed. Send to retry or Clear to discard draft.' : 'Comment posted');
      return !uploadFailed;
    } catch (err) {
      if (target !== targetVersion.current) return false;
      console.warn('Failed to add comment', err);
      showToast(err instanceof Error ? err.message : 'Failed to add comment');
      return false;
    } finally {
      commentPostingRef.current = false;
      if (target === targetVersion.current) setCommentPosting(false);
    }
  };

  const handleDeleteComment = async (commentId: string, deletedIds: ReadonlySet<string>) => {
    if (!postId || commentDeletingRef.current.has(commentId)) return;
    commentDeletingRef.current.add(commentId);
    const target = targetVersion.current;
    try {
      await api.posts.deleteComment(postId, commentId);
      if (target !== targetVersion.current) return;
      const nextCommentCount = Math.max(0, (post?.comment_count ?? comments.length) - deletedIds.size);
      setComments((prev) => prev.filter((comment) => !deletedIds.has(comment.id)));
      setPost((prev) => prev ? { ...prev, comment_count: nextCommentCount } : prev);
      onPostChange?.(postId, { comment_count: nextCommentCount });
      // A cascade can also remove replies hidden from this viewer.
      void refreshCommentState();
      showToast('Comment deleted');
    } catch (err) {
      if (target !== targetVersion.current) return;
      console.warn('Failed to delete comment', err);
      showToast('Failed to delete comment');
    } finally {
      commentDeletingRef.current.delete(commentId);
    }
  };

  // Each request carries the state the person chose, so a re-send can't flip it back.
  const likeMutation = useMutation({
    mutationFn: ({ postId, liked }: { postId: string; liked: boolean }) => api.posts.toggleLike(postId, liked),
    onMutate: () => ({ target: targetVersion.current }),
    onSuccess: (res, { postId }) => {
      patchPostInFeedCaches(queryClient, postId, { userHasLiked: res.liked, like_count: res.likeCount });
      onPostChange?.(postId, { userHasLiked: res.liked, like_count: res.likeCount });
    },
    onError: (err, _vars, context) => {
      console.warn('Failed to toggle like', err);
      if (context?.target === targetVersion.current) showToast("Couldn't update your reaction. Please try again.");
    },
  });

  const handleLike = () => {
    if (!post || likeInFlight.current) return;
    likeInFlight.current = true;
    likeMutation.mutate({ postId: post.id, liked: !post.userHasLiked }, {
      onSettled: () => {
        likeInFlight.current = false;
      },
    });
  };

  // An emoji on any kind but an event (whose Going is the like above): shown at once, put back if refused.
  const reactMutation = useMutation({
    mutationFn: ({ postId, reaction }: { postId: string; reaction: string | null }) => api.posts.setReaction(postId, reaction),
    onMutate: ({ postId, reaction }) => {
      const previous = post ? reactionFieldsOf(post) : null;
      if (post) patchPostInFeedCaches(queryClient, postId, reactedPostPatch(post, reaction));
      return { previous, target: targetVersion.current };
    },
    onSuccess: (res, { postId }) => {
      const patch = serverReactionPatch(res, post?.reactions);
      patchPostInFeedCaches(queryClient, postId, patch);
      onPostChange?.(postId, patch);
    },
    onError: (err, { postId }, context) => {
      console.warn('Failed to update reaction', err);
      if (context?.previous) patchPostInFeedCaches(queryClient, postId, context.previous);
      if (context?.target === targetVersion.current) showToast("Couldn't update your reaction. Please try again.");
    },
  });

  const handleReact = (reaction: string | null) => {
    if (!post || reactInFlight.current || reactMutation.isPending) return;
    reactInFlight.current = true;
    reactMutation.mutate({ postId: post.id, reaction }, {
      onSettled: () => {
        reactInFlight.current = false;
      },
    });
  };

  const handleCommentLike = async (commentId: string) => {
    if (!postId || commentLikingRef.current.has(commentId)) return;
    commentLikingRef.current.add(commentId);
    const target = targetVersion.current;
    try {
      const comment = comments.find((c) => c.id === commentId);
      const res = await api.posts.toggleCommentLike(postId, commentId, !(comment?.userHasLiked ?? false));
      setComments((prev) =>
        prev.map((c) =>
          c.id === commentId ? { ...c, userHasLiked: res.liked, like_count: res.likeCount } : c
        )
      );
    } catch (err) {
      console.warn('Failed to toggle comment like', err);
      if (target === targetVersion.current) showToast('Failed to update comment like. Please try again.');
    } finally {
      commentLikingRef.current.delete(commentId);
    }
  };

  const saveMutation = useMutation({
    mutationFn: ({ postId, saved }: { postId: string; saved: boolean }) => api.posts.toggleSave(postId, saved),
    onMutate: ({ postId, saved }) => {
      const prevSaved = post?.userHasSaved ?? false;
      patchPostInFeedCaches(queryClient, postId, { userHasSaved: saved });
      return { prevSaved, target: targetVersion.current };
    },
    onSuccess: (res, { postId }, context) => {
      patchPostInFeedCaches(queryClient, postId, { userHasSaved: res.saved });
      onPostChange?.(postId, { userHasSaved: res.saved });
      // Say where it went: "View" opens My posts on its Saved tab.
      if (context?.target === targetVersion.current) {
        if (res.saved) showToast(SAVED_TOAST, { label: 'View', onClick: () => { onClose(); router.push(SAVED_POSTS_PATH); } });
        else showToast(UNSAVED_TOAST);
      }
    },
    onError: (err, { postId }, context) => {
      if (context) patchPostInFeedCaches(queryClient, postId, { userHasSaved: context.prevSaved });
      console.warn('Failed to toggle save', err);
      if (context?.target === targetVersion.current) showToast('Failed to update save');
    },
  });

  // One toggle at a time: a second click while the first is in flight would undo it.
  const saveInFlight = useRef(false);
  const handleSave = () => {
    if (!post || saveInFlight.current) return;
    saveInFlight.current = true;
    saveMutation.mutate({ postId: post.id, saved: !post.userHasSaved }, {
      onSettled: () => {
        saveInFlight.current = false;
      },
    });
  };

  // Repost or Undo repost from the chooser: shown at once here, on the cards and in the feed, put back if refused.
  const repostTarget = useRef(0);
  const { toggleRepost, repostingIds } = useRepostToggle({
    findPost: (id) => (post?.id === id ? post : undefined),
    applyPatch: (id, patch) => {
      patchPostInFeedCaches(queryClient, id, patch);
      onPostChange?.(id, patch);
    },
    showToast: (message) => { if (repostTarget.current === targetVersion.current) showToast(message); },
  });
  const handleRepost = (reposted: boolean) => {
    if (!post) return;
    repostTarget.current = targetVersion.current;
    void toggleRepost(post.id, reposted);
  };

  const handleShare = () => {
    if (!post) return;
    sharePost(post, () => {
      api.posts.sharePost(post.id).then((res) => {
        patchPostInFeedCaches(queryClient, post.id, { share_count: res.shareCount });
        onPostChange?.(post.id, { share_count: res.shareCount });
      }).catch(() => {});
    });
  };

  const config = getPostTypeConfig(post?.post_type || 'general');
  const isEvent = postReaction(post?.post_type) === 'going';
  const quoted = readQuotedPost(post?.quoted_post);
  // A story Today's Around you posted for an outlet: named for the outlet, its headline apart from the summary.
  const story = post ? aroundStory(post) : null;
  // P0.4 audit follow-up: prefer post.author (typed identity) over the
  // legacy post.creator slot. Both are populated today; new code reads
  // the new shape so the legacy slot can retire.
  const publicAuthor = post?.author || null;
  const creatorAvatarUrl =
    publicAuthor?.avatarUrl ||
    post?.creator?.profile_picture_url ||
    null;
  const creatorHandle =
    publicAuthor?.handle ||
    post?.creator?.username ||
    null;
  const creatorName =
    publicAuthor?.displayName ||
    chosenUsername(publicAuthor?.handle) ||
    post?.creator?.name ||
    chosenUsername(post?.creator?.username) ||
    'Someone nearby';
  // The hover card follows and connects by account id: a person's creator.id is their Local Profile id. A business
  // keeps its own id, which its writer's copy of the post doesn't carry in user_id.
  const creatorUserId = publicAuthor?.type === 'local'
    ? post?.author_user_id || post?.user_id
    : post?.creator?.id || post?.user_id;
  // Under a made-up name: the small card instead of a profile, and "(you)" for its writer.
  const madeUp = isMadeUp(post);
  const madeUpByMe = madeUp && (post?.user_id === currentUserId || isMadeUpByMe(post));
  const penNameId = penNameIdOf(post);

  if (!mounted) return null;
  // Match SlidePanel: keep the existing overlay above the app shell's stacking context.
  return createPortal(
    <>
      <div
        className={`fixed inset-0 z-[60] bg-black/30 backdrop-blur-[2px] transition-opacity duration-200 ${
          open ? 'opacity-100' : 'opacity-0 pointer-events-none'
        }`}
        onClick={onClose}
      />

      <aside
        ref={panelRef}
        // Closed, the panel only slides off-screen; inert keeps its controls out of the tab order and screen readers.
        inert={!open}
        className={`fixed top-0 right-0 bottom-0 z-[61] w-full max-w-xl bg-surface border-l border-app shadow-2xl transform transition-transform duration-250 ease-out flex flex-col ${
          open ? 'translate-x-0' : 'translate-x-full'
        }`}
      >
        <div
          className="sticky top-0 z-10 border-b px-5 py-3"
          style={{ background: config.bgLight, borderColor: `${config.color}20` }}
        >
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span>{typeIcon(post?.post_type || 'general')}</span>
                <span className="text-sm font-semibold" style={{ color: config.textColor }}>
                  {config.label}
                </span>
                {post?.state === 'solved' && (
                  <span className="rounded-full bg-green-100 px-2 py-0.5 text-[10px] font-semibold text-green-700">
                    Solved
                  </span>
                )}
              </div>
              {post?.title && (
                <div className="mt-1 truncate text-sm font-semibold text-app">{post.title}</div>
              )}
            </div>

            <div className="flex items-center gap-1">
              <button
                onClick={onClose}
                aria-label="Close post"
                className="rounded-lg p-2 text-app-muted transition hover-bg-app hover:text-app"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto">
          {loading && !post ? (
            <div className="flex h-40 items-center justify-center">
              <div className="h-6 w-6 rounded-full border-2 border-app border-t-primary-500 animate-spin" />
            </div>
          ) : !post && postQuery.isError && !detail.unavailable ? (
            <div role="alert" className="flex h-40 flex-col items-center justify-center gap-3 px-5 text-sm text-app-muted">
              <span>Couldn&apos;t load this post. Please try again.</span>
              <button onClick={() => void postQuery.refetch()} className="font-medium text-primary-600 hover:text-primary-700">
                Try again
              </button>
            </div>
          ) : post ? (
            <div>
              <div className="flex items-center gap-3 px-5 py-4">
                {/* A story Around you posted for an outlet names the outlet, as its card does. */}
                {story?.outlet ? (
                  <div className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-full bg-surface-muted text-app-muted" aria-hidden="true">
                    <Newspaper className="h-4 w-4" />
                  </div>
                ) : madeUp ? (
                  <MadeUpAuthorPicture penNameId={penNameId} name={creatorName} url={creatorAvatarUrl} size={40} />
                ) : (
                /* The photo opens the page the name links to. */
                <UserAvatarLink
                  href={publicAuthor?.type === 'persona'
                    ? (publicAuthor.href && launchFeatures.beacon && launchFeatures.personas ? publicAuthor.href : null)
                    : creatorHandle ? `/${creatorHandle}` : null}
                >
                  {creatorAvatarUrl ? (
                    <Image
                      src={creatorAvatarUrl}
                      alt=""
                      className="h-10 w-10 rounded-full object-cover ring-2 ring-gray-100"
                      width={40}
                      height={40}
                      sizes="40px"
                      quality={75}
                    />
                  ) : (
                    <div
                      className="flex h-10 w-10 items-center justify-center rounded-full text-sm font-semibold text-white"
                      style={{ background: config.color }}
                    >
                      {creatorName[0]?.toUpperCase() || '?'}
                    </div>
                  )}
                </UserAvatarLink>
                )}
                <div className="min-w-0 flex-1">
                  {story?.outlet ? (
                    <div className="text-sm font-semibold text-app">
                      {story.outlet} <span className="text-[11px] font-normal text-app-muted">via {creatorName}</span>
                    </div>
                  ) : madeUp ? (
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                      <MadeUpAuthorName penNameId={penNameId} name={creatorName} isYou={madeUpByMe} />
                      <MadeUpNameMarks badges={publicAuthor?.badges} />
                    </div>
                  ) : publicAuthor?.type === 'persona' ? (
                  // Launch cuts #1 + #2: no link to the hidden persona page.
                  publicAuthor.href && launchFeatures.beacon && launchFeatures.personas ? (
                    <a href={publicAuthor.href} className="text-sm font-semibold text-app hover:underline">
                      {creatorName}
                    </a>
                  ) : <span className="text-sm font-semibold text-app">{creatorName}</span>
                ) : creatorHandle ? (
                    <UserIdentityLink
                      userId={creatorUserId}
                      username={creatorHandle}
                      displayName={creatorName}
                      avatarUrl={creatorAvatarUrl}
                      city={null}
                      state={null}
                      textClassName="text-sm font-semibold text-app hover:underline"
                    />
                  ) : (
                    <div className="text-sm font-semibold text-app">{creatorName}</div>
                  )}
                  <div className="text-[11px] text-app-muted">
                    {timeAgo(post.created_at)}
                    {post.is_edited && ' · edited'}
                  </div>
                  {madeUpByMe && <OnlyYouLine />}
                </div>
              </div>

              {(post.location_name || post.latitude) && (
                <div className="px-5 pb-2">
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-app bg-surface-muted px-3 py-1 text-xs text-app-muted">
                    <svg className="h-3 w-3" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}>
                      <path strokeLinecap="round" strokeLinejoin="round" d="M17.657 16.657L13.414 20.9a1.998 1.998 0 01-2.827 0l-4.244-4.243a8 8 0 1111.314 0z" />
                      <path strokeLinecap="round" strokeLinejoin="round" d="M15 11a3 3 0 11-6 0 3 3 0 016 0z" />
                    </svg>
                    {post.location_name || post.location_address || 'Pinned location'}
                  </span>
                </div>
              )}

              <div className="px-5 pb-4">
                {post.title && <h3 className="mb-2 text-base font-semibold text-app break-words">{post.title}</h3>}
                {story ? (
                  <>
                    <h3 className="break-words text-base font-semibold leading-snug text-app">{story.headline}</h3>
                    {story.summary ? (
                      <p className="mt-1.5 break-words text-sm leading-relaxed text-app-muted">{story.summary}</p>
                    ) : null}
                  </>
                ) : (
                <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-app">
                  <PostLinkContent content={post.content} />
                </p>
                )}
              </div>

              <PostMetadata post={post} spacing="mx-5 mb-3" />

              {post.tags && post.tags.length > 0 && (
                <div className="flex flex-wrap gap-1.5 px-5 pb-3">
                  {[...new Set(post.tags)].map((tag) => (
                    <span key={tag} className="rounded-full bg-sky-50 px-2 py-0.5 text-[11px] font-medium text-sky-700">
                      #{tag}
                    </span>
                  ))}
                </div>
              )}

              {post.content && !story && <LinkPreviewCard content={post.content} />}

              {media.shown.length > 0 && (
                <div className="space-y-2 px-5 pb-4">
                  {media.shown.map((idx, pos) => (
                    <div
                      key={idx}
                      role="button"
                      tabIndex={0}
                      onKeyDown={(e) => {
                        if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) {
                          e.preventDefault();
                          setLightboxIndex(idx);
                        }
                      }}
                      onClick={() => setLightboxIndex(idx)}
                      className={`relative ${(post.media_types?.[idx] ?? "image") !== "image" ? "h-80" : ""} block w-full cursor-zoom-in overflow-hidden rounded-xl border-0 bg-transparent p-0 text-left transition hover:opacity-95 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500`}
                      aria-label={`View attachment ${pos + 1} full size`}
                    >
                      <PostMediaPreview url={post.media_urls[idx]} thumbnailUrl={post.media_thumbnails?.[idx]}
                        slot={resolvePostMediaSlots(post.media_urls, post.media_types, post.media_live_urls)[idx]}
                        imageClassName="max-h-80 w-full rounded-xl object-cover" onPress={() => setLightboxIndex(idx)}
                        onUnavailable={media.onUnavailable} />

                    </div>

                  ))}
                </div>
              )}

              {/* The post it quotes: opens the original's own page */}
              {quoted && (
                <div className="px-5 pb-4">
                  <QuotedPostCard state={quoted} testId={`pulseQuotedPost_${post.id}`} />
                </div>
              )}

              {/* Each emoji's count and the button for the picker; an event's Going is in the bar below */}
              {!isEvent && hasSignals(post) && <PostSignalBar post={post} className="px-5 pb-3" />}
              {!isEvent && !hasSignals(post) && (
                <PostReactionBar post={post} pending={reactMutation.isPending} onReact={handleReact} className="px-5 pb-3" />
              )}

              <div className={`grid grid-cols-2 gap-2 border-y border-app px-5 py-3 ${
                ['sm:grid-cols-3', 'sm:grid-cols-4', 'sm:grid-cols-5'][(isEvent ? 1 : 0) + (canSendPost(post) ? 1 : 0)]
              }`}>
                {/* Going on an event, as on its card */}
                {isEvent && (
                  <button
                    type="button"
                    aria-pressed={!!post.userHasLiked}
                    onClick={handleLike}
                    className={`flex items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-xs font-medium transition ${
                      post.userHasLiked ? 'bg-sky-50 text-sky-600 hover:bg-sky-100 dark:bg-sky-900/30 dark:text-sky-300' : 'text-app-muted hover-bg-app'
                    }`}
                  >
                    <CalendarCheck className="h-4 w-4" aria-hidden="true" />
                    <span>Going</span>
                    {post.like_count > 0 && <span>{post.like_count}</span>}
                  </button>
                )}
                <div className="flex items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-xs font-medium text-app-muted">
                  <MessageCircle className="h-4 w-4" />
                  <span>{post.comment_count ?? comments.length}</span>
                </div>
                <button
                  onClick={handleSave}
                  className={`flex items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-xs font-medium transition ${
                    post.userHasSaved ? 'bg-sky-50 text-sky-700 hover:bg-sky-100' : 'text-app-muted hover-bg-app'
                  }`}
                >
                  <Bookmark className={`h-4 w-4 ${post.userHasSaved ? 'fill-current' : ''}`} />
                  <span>{post.userHasSaved ? 'Saved' : 'Save'}</span>
                </button>
                {/* Repost opens the chooser: Repost or Undo repost, Repost with your words */}
                <div className="relative" hidden={madeUpByMe && !post.userHasReposted}>
                  <button
                    ref={repostButtonRef}
                    type="button"
                    onClick={() => setRepostChooserOpen((shown) => !shown)}
                    disabled={repostingIds.has(post.id)}
                    aria-busy={repostingIds.has(post.id) || undefined}
                    aria-haspopup="menu"
                    aria-expanded={repostChooserOpen}
                    className={`flex w-full items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-xs font-medium transition ${
                      repostingIds.has(post.id) ? 'opacity-60 ' : ''
                    }${
                      post.userHasReposted ? 'bg-green-50 text-green-700 hover:bg-green-100 dark:bg-green-900/30 dark:text-green-300' : 'text-app-muted hover-bg-app'
                    }`}
                  >
                    <Repeat2 className="h-4 w-4" aria-hidden="true" />
                    <span>{post.userHasReposted ? 'Reposted' : 'Repost'}</span>
                  </button>
                  {repostChooserOpen && (
                    <RepostChooser
                      reposted={Boolean(post.userHasReposted)}
                      onRepost={() => handleRepost(!post.userHasReposted)}
                      onQuote={() => openQuoteComposer(post)}
                      onClose={() => setRepostChooserOpen(false)}
                      triggerRef={repostButtonRef}
                      // Over its own cell: the left column, or the right one when an event's Going leads the row.
                      positionClassName={isEvent ? 'right-0 bottom-full mb-1' : 'left-0 bottom-full mb-1'}
                    />
                  )}
                </div>
                {canSendPost(post) && (
                  <button
                    type="button"
                    aria-label="Share post"
                    onClick={handleShare}
                    className="flex items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-xs font-medium text-app-muted transition hover-bg-app"
                  >
                    <Share2 className="h-4 w-4" />
                    <span>{post.share_count || 0}</span>
                  </button>
                )}
              </div>

              <div className="px-2">
                {detail.commentsFailed && (
                  <div role="alert" className="flex items-center justify-between gap-3 px-3 py-3 text-sm text-app-muted">
                    <span>Couldn&apos;t load comments.</span>
                    <button onClick={() => void commentsQuery.refetch()} className="font-medium text-primary-600 hover:text-primary-700">
                      Try again
                    </button>
                  </div>
                )}
                <CommentThread
                  key={`${postId}:${currentUserId}`}
                  comments={comments}
                  onAddComment={handleAddComment}
                  onDeleteComment={handleDeleteComment}
                  onLikeComment={handleCommentLike}
                  currentUserId={currentUserId}
                  isPosting={commentPosting}
                  canCompose={canComment}
                  composeDisabledMessage={commentDisabledMessage}
                  emptyText={detail.commentsFailed || commentsQuery.isPending ? null
                    : story ? 'No replies yet. Say what you think; people around here will see it.' : undefined}
                  placeholder={story ? 'What do you think? People around here can read your reply…' : undefined}
                  autoFocus={focusReply}
                  post={post}
                />
              </div>
            </div>
          ) : (
            <div className="flex h-40 items-center justify-center text-sm text-app-muted">
              Post not found
            </div>
          )}
        </div>

        {/* The live region stays mounted so screen readers announce each message. */}
        <div role="status" aria-live="polite">
          {toast && (
            <div className={`absolute bottom-5 left-1/2 -translate-x-1/2 w-max max-w-[calc(100%-2rem)] rounded-xl bg-gray-900 px-4 py-2 text-sm font-medium text-white shadow-xl ${
              toast.action ? 'pointer-events-auto flex items-center gap-4' : 'pointer-events-none'
            }`}>
              <span>{toast.message}</span>
              {toast.action && (
                <button
                  type="button"
                  data-testid={FEED_TOAST_ACTION_TEST_ID}
                  onClick={() => {
                    const { action } = toast;
                    setToast(null);
                    action?.onClick();
                  }}
                  className="flex-shrink-0 rounded-lg px-2 py-0.5 -my-0.5 text-sm font-semibold text-sky-300 hover:text-sky-200 hover:bg-white/10 focus:outline-none focus-visible:ring-2 focus-visible:ring-white/70 transition"
                >
                  {toast.action.label}
                </button>
              )}
            </div>
          )}
        </div>
      </aside>

      {post?.media_urls && <PostMediaLightbox urls={post.media_urls} mediaTypes={post.media_types}
        liveUrls={post.media_live_urls} index={lightboxIndex} onIndexChange={setLightboxIndex} onClose={() => setLightboxIndex(null)}
        shown={media.shown} />}

    </>,
    document.body
  );
}
