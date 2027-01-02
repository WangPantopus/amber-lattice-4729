'use client';

import { useEffect, useState, useCallback, useRef, type CSSProperties } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import * as api from '@pantopus/api';
import { getAuthToken } from '@pantopus/api';
import type { Post, MatchedBusiness } from '@pantopus/api';
import type { User } from '@pantopus/types';
import {
  MessageCircle, Star, CalendarDays, Search as SearchIcon, Megaphone, AlertTriangle,
  Pencil, Siren, Tag, Wrench, Newspaper, Trophy, Compass, User as UserIcon, ShieldAlert, Pin, PinOff, CalendarCheck,
  Bookmark, Repeat2, Share2,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { CommentThread, EditPostDialog } from '@/components/feed';
import InsightsLink from '@/components/insights/InsightsLink';
import UserAvatarLink from '@/components/user/UserAvatarLink';
import UserIdentityLink from '@/components/user/UserIdentityLink';
import { PostMediaPreview, resolvePostMediaSlots, useShownMedia } from '@/components/feed/PostMediaGrid';
import PostMediaLightbox from '@/components/feed/PostMediaLightbox';
import { PostLinkContent } from '@/components/feed/LinkPreviewCard';
import {
  formatDistance, formatTimeAgo as timeAgo, getPostTypeConfig, POST_TYPE_ICONS_LUCIDE, postReaction,
} from '@pantopus/ui-utils';
import { PostReactionBar, reactedPostPatch, reactionFieldsOf, serverReactionPatch } from '@/components/feed/PostReactions';
import { hasSignals, PostSignalBar } from '@/components/reinvented/signals/PostSignals';
import { usePostPageCover, usePostPagePicture } from '@/components/reinvented/pulse/PostPageLayers';
import { headsUpLine, kindOf } from '@/components/reinvented/pulse/kindNames';
import { useReinventedOn } from '@/components/reinvented/pulse/useReinventedOn';
import { getErrorMessage, chosenUsername } from '@pantopus/utils';
import Image from 'next/image';
import Link from 'next/link';
import { confirmStore } from '@/components/ui/confirm-store';
import ReportModal from '@/components/ui/ReportModal';
import { MadeUpAuthorName, MadeUpAuthorPicture, MadeUpNameMarks, OnlyYouLine } from '@/components/penName/MadeUpName';
import { isMadeUp, isMadeUpByMe, penNameIdOf } from '@/components/penName/penName';
import ErrorState from '@/components/ui/ErrorState';
import PostMetadata from '@/components/feed/PostMetadata';
import { canSendPost, sharePost } from '@/components/feed/sharePostLink';
import RepostChooser from '@/components/feed/RepostChooser';
import QuotedPostCard from '@/components/feed/QuotedPostCard';
import { mergePostPatch, readQuotedPost, useRepostToggle } from '@/components/feed/repost';
import {
  FEED_TOAST_ACTION_MS, FEED_TOAST_ACTION_TEST_ID, SAVED_POSTS_PATH, SAVED_TOAST, UNSAVED_TOAST, type FeedToastAction,
} from '@/components/feed/feedToasts';
import { openQuoteComposer } from '@/lib/feedComposerEvents';
import { patchPostInFeedCaches, removePostFromFeedCaches } from '@/hooks/useFeedData';
import { canOfferProfilePin, useProfilePin } from '@/hooks/useProfilePin';
import { launchFeatures } from '@/lib/featureFlags';
import { fetchMe } from '@/lib/me';
import { usePostDetail } from '@/hooks/usePostDetail';

// ─── Icon lookup (data from shared config, React icons stay local) ──
const LUCIDE_MAP: Record<string, LucideIcon> = {
  MessageCircle, Star, CalendarDays, Search: SearchIcon, Megaphone, AlertTriangle,
  Pencil, Siren, Tag, Wrench, Newspaper, Trophy, Compass, User: UserIcon,
};
function getTypeIcon(type: string): LucideIcon {
  const name = POST_TYPE_ICONS_LUCIDE[type] || 'Pencil';
  return LUCIDE_MAP[name] || Pencil;
}

// The type band and its chip follow the theme, like PostCard's labels (inline colors can't reach `dark:`):
// light keeps the palette's tint and `textColor`; dark uses the type colour at 10% over the card and `darkTextColor`.
const POST_TYPE_THEMED_BAND = 'bg-[color:var(--post-type-band)] dark:bg-[color:var(--post-type-band-dark)]';
const POST_TYPE_THEMED_TEXT = 'text-[color:var(--post-type-text)] dark:text-[color:var(--post-type-text-dark)]';

// ═══════════════════════════════════════════════════════════════
// POST DETAIL PAGE
// ═══════════════════════════════════════════════════════════════

export default function PostDetailPage() {
  const params = useParams();
  const router = useRouter();
  const postId = params.id as string;

  const queryClient = useQueryClient();
  // Pin to profile / Unpin from profile for your own post (the kept copy updates with the server's answer).
  const profilePin = useProfilePin();
  const [user, setUser] = useState<User | null>(null);
  const [commentPosting, setCommentPosting] = useState(false);
  const [toast, setToast] = useState<{ message: string; action?: FeedToastAction } | null>(null);
  const [repostChooserOpen, setRepostChooserOpen] = useState(false);
  const repostButtonRef = useRef<HTMLButtonElement>(null);

  // Matched businesses
  const [matchedBusinesses, setMatchedBusinesses] = useState<MatchedBusiness[]>([]);
  const [loadingBusinesses, setLoadingBusinesses] = useState(false);

  // Report flow
  const [showReportModal, setShowReportModal] = useState(false);
  const [editing, setEditing] = useState(false);

  // Lightbox
  const [lightboxIdx, setLightboxIdx] = useState<number | null>(null);
  // ─── Load user ─────────────────────────────────────────────
  useEffect(() => {
    (async () => {
      try {
        const token = getAuthToken();
        if (!token) return;
        const u = await fetchMe();
        setUser(u);
      } catch {}
    })();
  }, []);

  // ─── Post + comments (cached; shown at once from a feed list or a visit) ──
  // Loaded independently: a failed comments call must not hide a post that
  // loaded, and only a missing or hidden post (404/403) reads "not found".
  const { post, comments, postQuery, commentsQuery, setPost, setComments, loading, unavailable, commentsFailed } = usePostDetail(postId);
  // An outside source's pictures that couldn't load are left out (`useShownMedia`); everyone else's keep every slot.
  const media = useShownMedia(post);
  // Pulse, reinvented: a Studio post's one picture with its layers while the switch is on; null keeps today's grid.
  const studioPicture = usePostPagePicture(post, media.shown, setLightboxIdx);
  // Several pictures: a mark on the first tile, and what was placed on that photo in the full-size viewer.
  const studioCover = usePostPageCover(post, media.shown);
  // A failed load that isn't "this post is gone" (network, 5xx): retryable.
  const loadError = !post && postQuery.isError && !unavailable
    ? getErrorMessage(postQuery.error, "We couldn't load this post. Please try again.")
    : null;

  useEffect(() => {
    if (unavailable) removePostFromFeedCaches(queryClient, postId);
  }, [unavailable, queryClient, postId]);

  const refetchComments = commentsQuery.refetch;
  const retryComments = useCallback(async () => {
    const result = await refetchComments();
    if (result.error) console.error('Failed to load comments', result.error);
  }, [refetchComments]);

  // ─── Load matched businesses ───────────────────────────────
  const postType = post?.post_type;
  useEffect(() => {
    if (!postType) return;
    // Only load for ask_local/recommendation types
    const matchTypes = ['ask_local', 'recommendation', 'service_offer', 'lost_found'];
    if (!matchTypes.includes(postType)) return;

    setLoadingBusinesses(true);
    api.posts
      .getMatchedBusinesses(postId, { cached: true })
      .then((res) => setMatchedBusinesses(res.businesses || []))
      .catch(() => {})
      .finally(() => setLoadingBusinesses(false));
  }, [postType, postId]);

  // ─── Actions ───────────────────────────────────────────────

  // A comment added or deleted here shows in the feed card's count when you go back.
  const commentCount = post?.comment_count;
  useEffect(() => {
    if (postId && commentCount != null) patchPostInFeedCaches(queryClient, postId, { comment_count: commentCount });
  }, [queryClient, postId, commentCount]);

  // Each request carries the state the person chose, so a re-send can't flip it back.
  const likeInFlight = useRef(false);
  const reactInFlight = useRef(false);
  const commentPostingRef = useRef(false);
  const commentDeletingRef = useRef(new Set<string>());
  const commentLikingRef = useRef(new Set<string>());
  const deleteInFlight = useRef(false);
  const resolveInFlight = useRef(false);

  const likeMutation = useMutation({
    mutationFn: ({ postId, liked }: { postId: string; liked: boolean }) => api.posts.toggleLike(postId, liked),
    onMutate: ({ liked }) => {
      const previous = post ? { userHasLiked: post.userHasLiked, like_count: post.like_count } : null;
      setPost((p: Post | null) =>
        p
          ? {
              ...p,
              userHasLiked: liked,
              like_count: liked ? p.like_count + (p.userHasLiked ? 0 : 1) : Math.max(0, p.like_count - (p.userHasLiked ? 1 : 0)),
            }
          : p
      );
      return { previous };
    },
    onSuccess: (res, { postId }) => {
      setPost((p: Post | null) => (p ? { ...p, userHasLiked: res.liked, like_count: res.likeCount } : p));
      patchPostInFeedCaches(queryClient, postId, { userHasLiked: res.liked, like_count: res.likeCount });
    },
    onError: (_err, _vars, context) => {
      // Revert to exact snapshot, and say so — a silent revert looks like the tap did nothing.
      showToast("Couldn't update your reaction. Please try again.");
      if (context?.previous) setPost((p) => (p ? { ...p, ...context.previous } : p));
    },
  });

  const handleLike = useCallback(() => {
    if (!post || likeInFlight.current) return;
    likeInFlight.current = true;
    likeMutation.mutate({ postId: post.id, liked: !post.userHasLiked }, {
      onSettled: () => {
        likeInFlight.current = false;
      },
    });
  }, [post, likeMutation]);

  // An emoji on any kind but an event (whose Going is the like above): shown at once, put back if refused.
  const reactMutation = useMutation({
    mutationFn: ({ postId, reaction }: { postId: string; reaction: string | null }) => api.posts.setReaction(postId, reaction),
    onMutate: ({ reaction }) => {
      const previous = post ? reactionFieldsOf(post) : null;
      setPost((p: Post | null) => (p ? { ...p, ...reactedPostPatch(p, reaction) } : p));
      return { previous };
    },
    onSuccess: (res, { postId }) => {
      setPost((p: Post | null) => (p ? { ...p, ...serverReactionPatch(res, p.reactions) } : p));
      patchPostInFeedCaches(queryClient, postId, serverReactionPatch(res, post?.reactions));
    },
    onError: (_err, _vars, context) => {
      showToast("Couldn't update your reaction. Please try again.");
      const previous = context?.previous;
      if (previous) setPost((p: Post | null) => (p ? { ...p, ...previous } : p));
    },
  });

  const handleReact = useCallback((reaction: string | null) => {
    if (!post || reactInFlight.current || reactMutation.isPending) return;
    reactInFlight.current = true;
    reactMutation.mutate({ postId: post.id, reaction }, {
      onSettled: () => {
        reactInFlight.current = false;
      },
    });
  }, [post, reactMutation]);

  const saveMutation = useMutation({
    mutationFn: ({ postId, saved }: { postId: string; saved: boolean }) => api.posts.toggleSave(postId, saved),
    onMutate: () => {
      const prevSaved = post?.userHasSaved ?? false;
      setPost((p: Post | null) => (p ? { ...p, userHasSaved: !prevSaved } : p));
      return { prevSaved };
    },
    onSuccess: (res, { postId }) => {
      setPost((p: Post | null) => (p ? { ...p, userHasSaved: res.saved } : p));
      patchPostInFeedCaches(queryClient, postId, { userHasSaved: res.saved });
      // Say where it went: "View" opens My posts on its Saved tab.
      if (res.saved) showToast(SAVED_TOAST, { label: 'View', onClick: () => router.push(SAVED_POSTS_PATH) });
      else showToast(UNSAVED_TOAST);
    },
    onError: (_err, _vars, context) => {
      if (!context) return;
      setPost((p: Post | null) => (p ? { ...p, userHasSaved: context.prevSaved } : p));
      showToast('Failed to update save');
    },
  });

  // One toggle at a time: a second click while the first is in flight would undo it.
  const saveInFlight = useRef(false);
  const handleSave = useCallback(() => {
    if (!post || saveInFlight.current) return;
    saveInFlight.current = true;
    saveMutation.mutate({ postId: post.id, saved: !post.userHasSaved }, {
      onSettled: () => {
        saveInFlight.current = false;
      },
    });
  }, [post, saveMutation]);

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
        } catch {
          uploadFailed = true;
        }
      }

      const alreadyAdded = comments.some((comment) => comment.id === nextComment.id);
      setComments((prev) => prev.some((comment) => comment.id === nextComment.id)
        ? prev.map((comment) => comment.id === nextComment.id ? nextComment : comment)
        : [...prev, nextComment]);
      if (!alreadyAdded) {
        setPost((p: Post | null) => (p ? { ...p, comment_count: (p.comment_count || 0) + 1 } : p));
      }
      void postQuery.refetch();
      showToast(uploadFailed ? 'Comment posted; images not confirmed. Send to retry or Clear to discard draft.' : 'Comment posted');
      return !uploadFailed;
    } catch (err) {
      // A refusal says why (a made-up name's are { error, code }): shown as it is.
      showToast(err instanceof Error && err.message ? err.message : 'Failed to add comment');
      return false;
    } finally {
      commentPostingRef.current = false;
      setCommentPosting(false);
    }
  };

  const handleDeleteComment = async (commentId: string, deletedIds: ReadonlySet<string>) => {
    if (!postId || commentDeletingRef.current.has(commentId)) return;
    commentDeletingRef.current.add(commentId);
    try {
      await api.posts.deleteComment(postId, commentId);
      setComments((prev) => prev.filter((c) => !deletedIds.has(c.id)));
      setPost((p: Post | null) => (p ? { ...p, comment_count: Math.max(0, (p.comment_count || deletedIds.size) - deletedIds.size) } : p));
      // Cascading replies may include comments this viewer cannot see.
      void postQuery.refetch();
      void commentsQuery.refetch();
      showToast('Comment deleted');
    } catch {
      showToast('Failed to delete comment');
    } finally {
      commentDeletingRef.current.delete(commentId);
    }
  };

  const handleCommentLike = async (commentId: string) => {
    if (!postId || commentLikingRef.current.has(commentId)) return;
    commentLikingRef.current.add(commentId);
    try {
      const comment = comments.find((c) => c.id === commentId);
      const res = await api.posts.toggleCommentLike(postId, commentId, !(comment?.userHasLiked ?? false));
      setComments((prev) =>
        prev.map((c) =>
          c.id === commentId ? { ...c, userHasLiked: res.liked, like_count: res.likeCount } : c
        )
      );
    } catch {
      console.warn('Failed to toggle comment like');
      showToast("Couldn't update your like. Please try again.");
    } finally {
      commentLikingRef.current.delete(commentId);
    }
  };

  // Repost or Undo repost from the chooser: shown at once, put back if refused; the feed's cards take the answer.
  const { toggleRepost, repostingIds } = useRepostToggle({
    findPost: (id) => (post?.id === id ? post : undefined),
    applyPatch: (_id, patch) => setPost((p: Post | null) => (p ? mergePostPatch(p, patch) : p)),
    onConfirmed: (id, patch) => patchPostInFeedCaches(queryClient, id, patch),
    showToast: (message) => showToast(message),
  });

  const handleDelete = async () => {
    if (!post || deleteInFlight.current) return;
    const yes = await confirmStore.open({ title: 'Delete this post?', description: 'This cannot be undone.', confirmLabel: 'Delete', variant: 'destructive' });
    if (!yes || deleteInFlight.current) return;
    deleteInFlight.current = true;
    try {
      await api.posts.deletePost(post.id);
      removePostFromFeedCaches(queryClient, post.id);
      router.push('/app/feed');
    } catch {
      showToast('Failed to delete post');
    } finally {
      deleteInFlight.current = false;
    }
  };

  const handleResolve = async () => {
    if (!post || resolveInFlight.current) return;
    resolveInFlight.current = true;
    try {
      await api.posts.solvePost(post.id);
      const now = new Date().toISOString();
      setPost((p: Post | null) => (p ? { ...p, state: 'solved', solved_at: now, resolved_at: now } : p));
      patchPostInFeedCaches(queryClient, post.id, { state: 'solved', solved_at: now, resolved_at: now });
      showToast('Marked as solved');
    } catch {
      showToast('Failed to resolve');
    } finally {
      resolveInFlight.current = false;
    }
  };

  const handleReport = async (reason: string, details?: string) => {
    if (!post) return;
    try {
      await api.posts.reportPost(post.id, { reason: reason as 'spam' | 'harassment' | 'inappropriate' | 'misinformation' | 'other', details });
      showToast("Post reported — we'll review it");
    } catch (err) {
      showToast('Failed to report post');
      throw err;
    }
  };

  const handleShare = () => {
    if (!post) return;
    sharePost(post, () => {
      api.posts.sharePost(post.id).then((res) => setPost((p: Post | null) => (p ? { ...p, share_count: res.shareCount } : p))).catch(() => {});
    });
  };

  // A message with a button ("View") stays longer, so there's time to reach it.
  const toastShown = useRef(0);
  const showToast = (msg: string, action?: FeedToastAction) => {
    const shown = ++toastShown.current;
    setToast({ message: msg, action });
    setTimeout(() => { if (shown === toastShown.current) setToast(null); }, action ? FEED_TOAST_ACTION_MS : 3000);
  };

  // ─── Derived ───────────────────────────────────────────────
  const config = getPostTypeConfig(post?.post_type || 'general');
  const TypeIcon = getTypeIcon(post?.post_type || 'general');
  // The new Pulse's one name for each kind while the switch is on for the reader; off, today's. (This page is signed in
  // only: a signed-out visitor gets the public page, proxy.ts.)
  const newNames = useReinventedOn(false);
  const isEvent = postReaction(post?.post_type) === 'going';
  const quoted = readQuotedPost(post?.quoted_post);
  const isOwn = post?.user_id === user?.id;
  // A plan's own post is changed or cancelled from the plan, which tells everyone (the server refuses it here).
  const isPlanPost = post?.post_metadata?.plan === true;
  // A moderator removed it: only its author still sees it, so nothing offers to spread it or reply.
  const isRemovedByModerator = post?.archive_reason === 'moderation';
  // P0.4 audit follow-up: prefer post.author (typed identity).
  const publicAuthor = post?.author || null;
  const creatorName =
    publicAuthor?.displayName ||
    chosenUsername(publicAuthor?.handle) ||
    post?.creator?.name ||
    chosenUsername(post?.creator?.username) ||
    'Someone nearby';
  const creatorAvatarUrl =
    publicAuthor?.avatarUrl ||
    post?.creator?.profile_picture_url ||
    null;
  const creatorHandle =
    publicAuthor?.handle ||
    post?.creator?.username ||
    null;
  // The hover card follows and connects by account id: a person's creator.id is their Local Profile id. A business
  // keeps its own id, which its writer's copy of the post doesn't carry in user_id.
  const creatorUserId = publicAuthor?.type === 'local'
    ? post?.author_user_id || post?.user_id
    : post?.creator?.id || post?.user_id;
  const creatorInitial = (creatorName || '?')[0]?.toUpperCase() || '?';
  // Under a made-up name: the small card instead of a profile, "(you)" for its writer, no distance from its writer.
  const madeUp = isMadeUp(post);
  const madeUpByMe = madeUp && (isOwn || isMadeUpByMe(post));
  const penNameId = penNameIdOf(post);
  const locationText = '';
  const homeLabel = post?.home?.address || post?.home?.city || null;

  // ═══════════════════════════════════════════════════════════
  // RENDER
  // ═══════════════════════════════════════════════════════════

  if (loading) {
    return (
      <div className="min-h-screen bg-app">
        <div className="max-w-2xl mx-auto px-4 py-6">
          {/* Back button skeleton */}
          <div className="mb-4 w-20 h-8 rounded-lg bg-surface-muted animate-pulse" />
          {/* Post skeleton */}
          <div className="bg-surface rounded-2xl shadow-sm border border-app p-6 animate-pulse">
            <div className="flex items-center gap-3 mb-4">
              <div className="w-12 h-12 rounded-full bg-surface-muted" />
              <div>
                <div className="w-28 h-4 rounded bg-surface-muted mb-2" />
                <div className="w-20 h-3 rounded bg-surface-muted" />
              </div>
            </div>
            <div className="space-y-2 mb-4">
              <div className="w-full h-4 rounded bg-surface-muted" />
              <div className="w-4/5 h-4 rounded bg-surface-muted" />
              <div className="w-3/5 h-4 rounded bg-surface-muted" />
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (!post && loadError) {
    return (
      <div className="min-h-screen bg-app flex flex-col items-center justify-center">
        <ErrorState message={loadError} onRetry={() => { void postQuery.refetch(); }} />
        <button
          onClick={() => router.push('/app/feed')}
          className="px-4 py-2 text-sm font-medium text-app-muted hover:text-app transition"
        >
          Back to Feed
        </button>
      </div>
    );
  }

  if (!post) {
    return (
      <div className="min-h-screen bg-app flex flex-col items-center justify-center">
        <div className="text-5xl mb-4">🔍</div>
        <h2 className="text-lg font-semibold text-app mb-1">Post not found</h2>
        <p className="text-sm text-app-muted mb-6">This post may have been deleted or is no longer available.</p>
        <button
          onClick={() => router.push('/app/feed')}
          className="px-4 py-2 bg-primary-600 text-white text-sm font-medium rounded-xl hover:bg-primary-700 transition"
        >
          Back to Feed
        </button>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-app">
      <div className="max-w-2xl mx-auto px-4 py-6 space-y-4">

        {/* ─── Back navigation ──────────────────────────────── */}
        <button
          onClick={() => router.back()}
          className="flex items-center gap-2 text-sm text-app-muted hover:text-app transition"
        >
          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M15 19l-7-7 7-7" />
          </svg>
          Back
        </button>

        {/* ─── Main post card ───────────────────────────────── */}
        <article
          className="bg-surface rounded-2xl shadow-sm border border-app overflow-hidden"
          style={{ borderColor: config.borderColor }}
        >
          {/* Type indicator */}
          <div
            className={`flex items-center gap-2 px-5 py-3 ${POST_TYPE_THEMED_BAND}`}
            style={{ '--post-type-band': config.bgLight, '--post-type-band-dark': `${config.color}1A` } as CSSProperties}
          >
            {/* A Heads-up's band below says it, once. */}
            {!(newNames && post.post_type === 'alert') && (
              <span
                className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider ${POST_TYPE_THEMED_TEXT}`}
                style={{
                  background: `${config.color}15`,
                  '--post-type-text': config.textColor,
                  '--post-type-text-dark': config.darkTextColor,
                } as CSSProperties}
              >
                <TypeIcon className="w-3.5 h-3.5" />
                {newNames ? kindOf(post) : config.label}
              </span>
            )}
            <span className="text-[10px] text-app-muted">{timeAgo(post.created_at)}</span>
            {post.is_edited && (
              <span className="text-[10px] text-app-muted italic">edited</span>
            )}
            {post.state === 'solved' && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-green-100 text-green-700">
                Solved
              </span>
            )}
          </div>

          {/* Safety alert banner */}
          {post.post_type === 'alert' && (
            <div className="flex items-center gap-2 px-5 py-2.5 bg-red-50 border-b border-red-100">
              <Siren className="h-3.5 w-3.5 shrink-0 text-red-700" aria-hidden="true" />
              <span className="text-xs font-bold text-red-700 uppercase tracking-wide">
                {newNames ? headsUpLine(post.safety_alert_kind) : `Safety Alert${post.safety_alert_kind ? ` · ${post.safety_alert_kind}` : ''}`}
              </span>
            </div>
          )}

          {isRemovedByModerator && (
            <div className="mx-5 mt-4 flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50 p-3" data-testid="post-removed-notice">
              <ShieldAlert className="w-5 h-5 text-amber-600 flex-shrink-0 mt-0.5" aria-hidden="true" />
              <div>
                <p className="text-sm font-medium text-amber-900">Removed by a moderator</p>
                <p className="text-sm text-amber-800">Only you can see this post. Others can&apos;t see it or reply.</p>
              </div>
            </div>
          )}

          {/* Author row: on a phone the owner's actions wrap below the name instead of squeezing it */}
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-5 py-4">
            {/* The photo opens the page the name links to. */}
            {madeUp ? (
              <MadeUpAuthorPicture penNameId={penNameId} name={creatorName} url={creatorAvatarUrl} size={44}
                onReport={madeUpByMe ? undefined : () => setShowReportModal(true)} />
            ) : (
            <UserAvatarLink
              href={publicAuthor?.type === 'persona' ? publicAuthor.href || null : creatorHandle ? `/${creatorHandle}` : null}
            >
              {creatorAvatarUrl ? (
                <Image
                  src={creatorAvatarUrl}
                  alt={creatorName || ''}
                  width={44}
                  height={44}
                  sizes="44px"
                  quality={75}
                  className="w-11 h-11 rounded-full object-cover ring-2 ring-app"
                />
              ) : (
                <div
                  className="w-11 h-11 rounded-full flex items-center justify-center text-white text-sm font-semibold ring-2"
                  style={{ background: config.color }}
                >
                  {creatorInitial}
                </div>
              )}
            </UserAvatarLink>
            )}
            <div className="flex-1 min-w-[9rem]">
              <div className="flex flex-wrap items-center gap-1.5">
                {madeUp ? (
                  <>
                    <MadeUpAuthorName penNameId={penNameId} name={creatorName} isYou={madeUpByMe}
                      onReport={madeUpByMe ? undefined : () => setShowReportModal(true)} />
                    <MadeUpNameMarks badges={publicAuthor?.badges} />
                  </>
                ) : publicAuthor?.type === 'persona' ? (
                  publicAuthor.href ? (
                    <a href={publicAuthor.href} className="text-sm font-semibold text-app hover:underline">
                      {creatorName}
                    </a>
                  ) : <span className="text-sm font-semibold text-app">{creatorName}</span>
                ) : creatorHandle ? (
                  <UserIdentityLink
                    userId={creatorUserId}
                    username={creatorHandle}
                    displayName={creatorName || 'Someone nearby'}
                    avatarUrl={creatorAvatarUrl}
                    city={null}
                    state={null}
                    textClassName="text-sm font-semibold text-app hover:underline"
                  />
                ) : (
                  <span className="text-sm font-semibold text-app">{creatorName}</span>
                )}
              </div>
              <div className="text-[11px] text-app-muted">
                {locationText && <span>{locationText}</span>}
                {homeLabel && <span> · from {homeLabel}</span>}
              </div>
              {madeUpByMe && <OnlyYouLine />}
            </div>

            {/* Owner / non-owner actions */}
            <div className="flex flex-wrap items-center justify-end gap-1 ml-auto">
              {madeUpByMe || isOwn ? (
                <InsightsLink path={`${isPlanPost ? 'plan' : 'post'}/${post.id}`}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-app hover-bg-app rounded-lg transition" />
              ) : null}
              {isOwn && post.post_type === 'ask_local' && post.state !== 'solved' && (
                <button
                  onClick={handleResolve}
                  className="px-3 py-1.5 text-xs font-medium text-green-700 bg-green-50 hover:bg-green-100 rounded-lg transition"
                >
                  Mark Resolved
                </button>
              )}
              {isOwn && isPlanPost && (
                <Link
                  href={`/app/plans/${post.id}`}
                  className="px-3 py-1.5 text-xs font-medium text-app-muted hover-bg-app rounded-lg transition"
                >
                  Open plan
                </Link>
              )}
              {isOwn && !isPlanPost && (
                <button
                  onClick={() => setEditing(true)}
                  className="p-2 text-app-text-muted hover:text-app hover-bg-app rounded-lg transition"
                  title="Edit post"
                  aria-label="Edit post"
                >
                  <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2} aria-hidden="true">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M15.232 5.232l3.536 3.536m-2.036-5.036a2.5 2.5 0 113.536 3.536L6.5 21.036H3v-3.572L16.732 3.732z" />
                  </svg>
                </button>
              )}
              {isOwn && canOfferProfilePin(post) && (
                <button
                  onClick={() => { void profilePin(post, !post.profile_pinned); }}
                  className="p-2 text-app-text-muted hover:text-app hover-bg-app rounded-lg transition"
                  title={post.profile_pinned ? 'Unpin from profile' : 'Pin to profile'}
                  aria-label={post.profile_pinned ? 'Unpin from profile' : 'Pin to profile'}
                >
                  {post.profile_pinned
                    ? <PinOff className="w-4 h-4" aria-hidden="true" />
                    : <Pin className="w-4 h-4" aria-hidden="true" />}
                </button>
              )}
              {isOwn && !isPlanPost && (
                <button
                  onClick={handleDelete}
                  className="p-2 text-app-text-muted hover:text-red-500 hover:bg-red-50 rounded-lg transition"
                  title="Delete post"
                  aria-label="Delete post"
                >
                  <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2} aria-hidden="true">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                  </svg>
                </button>
              )}
              {!isOwn && (
                <button
                  onClick={() => setShowReportModal(true)}
                  className="p-2 text-app-muted hover:text-orange-500 hover:bg-orange-500/10 rounded-lg transition"
                  title="Report post"
                  aria-label="Report post"
                >
                  <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2} aria-hidden="true">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M3 21v-4m0 0V5a2 2 0 012-2h6.5l1 1H21l-3 6 3 6h-8.5l-1-1H5a2 2 0 00-2 2z" />
                  </svg>
                </button>
              )}
            </div>
          </div>

          {/* Location tag */}
          {(post.location_name || post.latitude) && (
            <div className="px-5 pb-2">
              <span className="inline-flex items-center gap-1.5 text-xs text-app-muted bg-surface-muted border border-app rounded-full px-3 py-1">
                <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M17.657 16.657L13.414 20.9a1.998 1.998 0 01-2.827 0l-4.244-4.243a8 8 0 1111.314 0z" />
                  <path strokeLinecap="round" strokeLinejoin="round" d="M15 11a3 3 0 11-6 0 3 3 0 016 0z" />
                </svg>
                {post.location_name || post.location_address || 'Pinned location'}
                {!madeUp && post.distance_meters != null && post.distance_meters > 0 && (
                  <span className="text-app-muted">
                    · {formatDistance(post.distance_meters) === 'nearby' ? 'nearby' : `${formatDistance(post.distance_meters)} away`}
                  </span>
                )}
              </span>
            </div>
          )}

          {/* Title */}
          {post.title && (
            <h1 className="px-5 pb-1 text-lg font-bold text-app break-words">{post.title}</h1>
          )}

          {/* Full content (no truncation) */}
          <div className="px-5 pb-4">
            <p className="text-sm text-app leading-relaxed whitespace-pre-wrap">
              <PostLinkContent content={post.content} />
            </p>
          </div>

          <PostMetadata post={post} spacing="mx-5 mb-3" />

          {/* Cross-surface reference links */}
          {/* Launch cuts #3 (listings) and #4 (open tasks): their links are hidden. */}
          {launchFeatures.marketplace && post.ref_listing_id && (
            <div className="mx-5 mb-3">
              <a href={`/app/marketplace/${post.ref_listing_id}`} className="flex items-center gap-2 px-3 py-2 bg-sky-50 rounded-xl text-xs text-sky-700 font-medium hover:bg-sky-100 transition">
                <span>🏪</span><span>View linked listing</span><span className="ml-auto">→</span>
              </a>
            </div>
          )}
          {launchFeatures.openGigs && post.ref_task_id && (
            <div className="mx-5 mb-3">
              <a href={`/app/gigs/${post.ref_task_id}`} className="flex items-center gap-2 px-3 py-2 bg-sky-50 rounded-xl text-xs text-sky-700 font-medium hover:bg-sky-100 transition">
                <span>🔨</span><span>View linked task</span><span className="ml-auto">→</span>
              </a>
            </div>
          )}

          {/* Tags */}
          {post.tags && post.tags.length > 0 && (
            <div className="flex flex-wrap gap-1.5 px-5 pb-3">
              {[...new Set(post.tags)].map((tag: string) => (
                <span key={tag} className="px-2 py-0.5 bg-sky-50 text-sky-700 text-[11px] font-medium rounded-full">#{tag}</span>
              ))}
            </div>
          )}

          {/* Media grid with lightbox */}
          {studioPicture}
          {!studioPicture && media.shown.length > 0 && (
            <div
              className={`px-5 pb-4 grid gap-1.5 ${
                media.shown.length === 1
                  ? 'grid-cols-1'
                  : 'grid-cols-2'
              }`}
            >
              {media.shown.map((idx: number, pos: number) => {
                const slot = resolvePostMediaSlots(post.media_urls, post.media_types, post.media_live_urls)[idx];
                return (
                  <div
                    key={idx}
                    role={slot.kind === 'live' ? undefined : 'button'}
                    tabIndex={slot.kind === 'live' ? undefined : 0}
                    aria-label={slot.kind === 'live' ? undefined : `View attachment ${pos + 1} full size`}
                    className={`relative overflow-hidden rounded-xl bg-surface-muted cursor-pointer hover:opacity-90 transition ${
                      media.shown.length === 1 ? 'aspect-video' : media.shown.length === 3 && pos === 0 ? 'row-span-2' : 'aspect-square'
                    }`}
                    onClick={() => setLightboxIdx(idx)}
                    onKeyDown={(event) => {
                      if (event.target !== event.currentTarget || slot.kind === 'live') return;
                      if (event.key === 'Enter' || event.key === ' ') {
                        event.preventDefault();
                        setLightboxIdx(idx);
                      }
                    }}
                  >
                    {/* Three pictures: the first fills both rows beside the other two, whatever its own shape. */}
                    <PostMediaPreview url={post.media_urls[idx]} thumbnailUrl={post.media_thumbnails?.[idx]} slot={slot}
                      onPress={() => setLightboxIdx(idx)} onUnavailable={media.onUnavailable}
                      imageClassName={media.shown.length === 3 && pos === 0 ? 'absolute inset-0 h-full w-full object-cover' : undefined} />
                    {pos === 0 && idx === 0 && studioCover.mark}
                  </div>
                );
              })}
            </div>
          )}

          {/* The post it quotes: opens the original's own page */}
          {quoted && (
            <div className="px-5 pb-4">
              <QuotedPostCard state={quoted} testId={`pulseQuotedPost_${post.id}`} />
            </div>
          )}

          {/* Each emoji's count and the button for the picker; an event's Going is in the bar below */}
          {!isEvent && hasSignals(post) && <PostSignalBar post={post} className="px-4 pb-3" />}
          {!isEvent && !hasSignals(post) && (
            <PostReactionBar post={post} pending={reactMutation.isPending} onReact={handleReact} className="px-4 pb-3" />
          )}

          {/* Action bar: on a phone, icons and counts as on the feed cards; the words show from sm up
              and are always read to screen readers. */}
          <div className="flex items-center gap-1 px-4 py-3 border-t border-app whitespace-nowrap">
            {/* Going on an event, as on its card */}
            {isEvent && (
              <button
                onClick={handleLike}
                aria-pressed={!!post.userHasLiked}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-all duration-200 ${
                  post.userHasLiked
                    ? 'text-sky-600 bg-sky-50 hover:bg-sky-100 dark:bg-sky-900/30 dark:text-sky-300'
                    : 'text-app-muted hover-bg-app'
                }`}
              >
                <CalendarCheck className="w-4 h-4" aria-hidden="true" />
                <span>Going</span>
                {post.like_count > 0 && <span>{post.like_count}</span>}
              </button>
            )}

            {/* Comment count */}
            <span className="flex items-center gap-1.5 px-3 py-1.5 text-xs text-app-muted">
              <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2} aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" d="M8 12h.01M12 12h.01M16 12h.01M21 12c0 4.418-4.03 8-9 8a9.863 9.863 0 01-4.255-.949L3 20l1.395-3.72C3.512 15.042 3 13.574 3 12c0-4.418 4.03-8 9-8s9 3.582 9 8z" />
              </svg>
              <span>{comments.length}<span className="sr-only sm:not-sr-only"> {comments.length === 1 ? 'comment' : 'comments'}</span></span>
            </span>

            {/* Bookmark */}
            <button
              onClick={handleSave}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-all duration-200 ${
                post.userHasSaved ? 'text-sky-600 bg-sky-50 hover:bg-sky-100' : 'text-app-muted hover-bg-app'
              }`}
            >
              <Bookmark className="h-4 w-4" aria-hidden="true" fill={post.userHasSaved ? 'currentColor' : 'none'} />
              <span className="sr-only sm:not-sr-only">{post.userHasSaved ? 'Saved' : 'Save'}</span>
            </button>

            {/* Repost opens the chooser: Repost or Undo repost, Repost with your words */}
            {!isRemovedByModerator && (!madeUpByMe || post.userHasReposted) && (
              <div className="relative">
                <button
                  ref={repostButtonRef}
                  type="button"
                  onClick={() => setRepostChooserOpen((shown) => !shown)}
                  disabled={repostingIds.has(post.id)}
                  aria-busy={repostingIds.has(post.id) || undefined}
                  aria-haspopup="menu"
                  aria-expanded={repostChooserOpen}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-all duration-200 ${
                    repostingIds.has(post.id) ? 'opacity-60 ' : ''
                  }${
                    post.userHasReposted ? 'text-green-700 bg-green-50 hover:bg-green-100 dark:bg-green-900/30 dark:text-green-300' : 'text-app-muted hover-bg-app'
                  }`}
                >
                  <Repeat2 className="h-4 w-4" aria-hidden="true" />
                  <span className="sr-only sm:not-sr-only">{post.userHasReposted ? 'Reposted' : 'Repost'}</span>
                </button>
                {repostChooserOpen && (
                  <RepostChooser
                    reposted={Boolean(post.userHasReposted)}
                    onRepost={() => { void toggleRepost(post.id, !post.userHasReposted); }}
                    onQuote={() => openQuoteComposer(post)}
                    onClose={() => setRepostChooserOpen(false)}
                    triggerRef={repostButtonRef}
                    // Above the button, centred on it (the card clips what leaves it).
                    positionClassName="left-1/2 -translate-x-1/2 bottom-full mb-1"
                  />
                )}
              </div>
            )}

            <div className="flex-1" />

            {/* Share */}
            {!isRemovedByModerator && canSendPost(post) && (
              <button
                onClick={handleShare}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium text-app-muted hover-bg-app transition"
              >
                <Share2 className="h-4 w-4" aria-hidden="true" />
                <span><span className="sr-only sm:not-sr-only">Share · </span>{post.share_count || 0}</span>
              </button>
            )}
          </div>
        </article>

        {/* ─── Matched Businesses ────────────────────────────── */}
        {matchedBusinesses.length > 0 && (
          <div className="bg-surface rounded-2xl shadow-sm border border-app overflow-hidden">
            <div className="px-5 py-3 border-b border-app">
              <h3 className="text-sm font-semibold text-app flex items-center gap-2">
                <span>🏪</span>
                Matched Businesses
                <span className="text-[10px] text-app-muted font-normal">({matchedBusinesses.length})</span>
              </h3>
            </div>
            <div className="divide-y divide-app">
              {matchedBusinesses.map((biz) => (
                <a
                  key={biz.business_user_id}
                  href={`/b/${biz.username}`}
                  className="flex items-center gap-3 px-5 py-3 hover-bg-app transition"
                >
                  {biz.profile_picture_url ? (
                    <Image src={biz.profile_picture_url} alt={biz.name} width={36} height={36} sizes="36px" quality={75} className="w-9 h-9 rounded-full object-cover" />
                  ) : (
                    <div className="w-9 h-9 rounded-full bg-primary-100 text-primary-600 flex items-center justify-center text-sm font-semibold">
                      {biz.name[0]?.toUpperCase() || '?'}
                    </div>
                  )}
                  <div className="flex-1 min-w-0">
                    <div className="text-sm font-medium text-app truncate">{biz.name}</div>
                    <div className="flex items-center gap-2 text-[11px] text-app-muted">
                      {biz.categories.length > 0 && <span>{biz.categories.slice(0, 2).join(', ')}</span>}
                      {biz.average_rating != null && (
                        <span className="flex items-center gap-0.5">
                          ⭐ {biz.average_rating.toFixed(1)}
                          <span className="text-app-muted">({biz.review_count})</span>
                        </span>
                      )}
                      {biz.distance_miles != null && (
                        <span>{biz.distance_miles.toFixed(1)} mi</span>
                      )}
                    </div>
                  </div>
                  <svg className="w-4 h-4 text-app-muted" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" />
                  </svg>
                </a>
              ))}
            </div>
          </div>
        )}

        {loadingBusinesses && (
          <div className="bg-surface rounded-2xl shadow-sm border border-app p-4 animate-pulse">
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 rounded-full bg-app-surface-sunken" />
              <div>
                <div className="w-24 h-3 rounded bg-app-surface-sunken mb-1.5" />
                <div className="w-16 h-2.5 rounded bg-app-surface-sunken" />
              </div>
            </div>
          </div>
        )}

        {/* ─── Comments section ──────────────────────────────── */}
        <div className="bg-app-surface rounded-2xl shadow-sm border border-app-border-subtle overflow-hidden">
          <div className="px-5 py-3 border-b border-gray-50">
            <h3 className="text-sm font-semibold text-app-text-strong flex items-center gap-2">
              <svg className="w-4 h-4 text-app-text-muted" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M8 12h.01M12 12h.01M16 12h.01M21 12c0 4.418-4.03 8-9 8a9.863 9.863 0 01-4.255-.949L3 20l1.395-3.72C3.512 15.042 3 13.574 3 12c0-4.418 4.03-8 9-8s9 3.582 9 8z" />
              </svg>
              Comments
            </h3>
          </div>
          {commentsFailed && (
            <div className="flex items-center justify-between gap-3 px-5 py-3 text-sm text-app-muted border-b border-gray-50">
              <span>Couldn&apos;t load comments.</span>
              <button onClick={retryComments} className="font-medium text-primary-600 hover:text-primary-700">
                Try again
              </button>
            </div>
          )}
          <div className="px-2">
            <CommentThread
              comments={comments}
              onAddComment={handleAddComment}
              onDeleteComment={handleDeleteComment}
              onLikeComment={handleCommentLike}
              currentUserId={user?.id}
              isPosting={commentPosting}
              post={post}
              canCompose={!isRemovedByModerator}
              composeDisabledMessage="Replies are off for this post."
              // While the comments load, say nothing rather than "no comments".
              emptyText={commentsFailed || isRemovedByModerator || commentsQuery.isPending ? null : undefined}
            />
          </div>
        </div>
      </div>

      {/* ─── Media Lightbox ───────────────────────────────── */}
      {post.media_urls && (
        <PostMediaLightbox urls={post.media_urls} mediaTypes={post.media_types} liveUrls={post.media_live_urls}
          index={lightboxIdx} onIndexChange={setLightboxIdx} onClose={() => setLightboxIdx(null)} shown={media.shown}
          over={studioCover.whole} />
      )}

      {/* ─── Report Modal ─────────────────────────────────── */}
      {editing && post && (
        <EditPostDialog
          post={post}
          user={user}
          onClose={() => setEditing(false)}
          onSaved={(savedId, changes) => {
            setPost((p: Post | null) => (p ? { ...p, ...changes } : p));
            patchPostInFeedCaches(queryClient, savedId, changes);
            setEditing(false);
            showToast('Post updated');
          }}
          onGone={(goneId) => {
            // Deleted elsewhere while it was open: show the page's "Post not found" state.
            removePostFromFeedCaches(queryClient, goneId);
            setEditing(false);
            setPost(null);
          }}
        />
      )}

      <ReportModal
        open={showReportModal}
        onClose={() => setShowReportModal(false)}
        onSubmit={handleReport}
        entityType="post"
      />

      {/* ─── Toast (the live region stays mounted so screen readers announce each message). --fab-lift lifts it above
          the phone tab bar: inside <main>'s stacking context, z-index can't. ─── */}
      <div role="status" aria-live="polite">
        {toast && (
          <div className={`fixed bottom-[calc(1.5rem+var(--fab-lift,0px))] left-1/2 -translate-x-1/2 z-[100] w-max max-w-[calc(100vw-2rem)] bg-gray-900 text-white text-sm font-medium px-5 py-2.5 rounded-xl shadow-2xl${
            toast.action ? ' flex items-center gap-4' : ''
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
    </div>
  );
}
