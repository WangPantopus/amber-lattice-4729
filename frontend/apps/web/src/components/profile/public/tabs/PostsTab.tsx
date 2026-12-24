'use client';

import { useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Hand, Lock, MessageSquare } from 'lucide-react';
import * as api from '@pantopus/api';
import type { Post } from '@pantopus/types';
import { PostCard, PostDetailPanel } from '@/components/feed';
import { patchPostInFeedCaches } from '@/hooks/useFeedData';
import { reactedPostPatch, reactionFieldsOf, serverReactionPatch } from '@/components/feed/PostReactions';
import { mergePostPatch, useRepostToggle } from '@/components/feed/repost';
import {
  FEED_TOAST_ACTION_MS, FEED_TOAST_ACTION_TEST_ID, SAVED_POSTS_PATH, SAVED_TOAST, UNSAVED_TOAST,
} from '@/components/feed/feedToasts';
import { useProfilePin } from '@/hooks/useProfilePin';
import ReportModal from '@/components/ui/ReportModal';
import { toast } from '@/components/ui/toast-store';

interface PostsTabProps {
  posts: Post[];
  /** Applies a change made here (a like, a save, a reply in the post panel) to the profile's list. */
  onPostsChange: (update: (posts: Post[]) => Post[]) => void;
  loading: boolean;
  failed?: boolean;
  onRetry?: () => void;
  /** The viewer blocked this person: a block hides both people's posts from each other. */
  blocked?: boolean;
  firstName?: string | null;
  currentUserId?: string;
  /**
   * Signed out (or your profile previewed as anyone with the link): posts are for signed-in neighbors
   * (GET /api/posts/user/:userId needs a session), so the tab says so instead of showing an empty list.
   */
  signedOut?: boolean;
  onSignIn?: () => void;
  /** Joined in the last 14 days: an empty list reads "<name> just joined". */
  justJoined?: boolean;
  /** Message the person from an empty list; left out where messaging isn't open. */
  onSayHi?: () => void;
  /** Your own profile: an empty list speaks to you, and your posts' ⋯ menus offer Pin to profile. */
  isOwner?: boolean;
  /** The person's account id: their initials on the cards use their own color, as in the header. */
  authorColorSeed?: string;
}

const emptyCard = 'rounded-2xl border border-app bg-surface px-5 py-6 flex flex-col items-center text-center';
const emptyIcon = 'w-12 h-12 rounded-full bg-app-surface-sunken text-app-secondary flex items-center justify-center';
const pillButton = 'mt-4 min-h-[2.75rem] px-5 rounded-full border border-app-strong bg-surface text-base font-semibold text-app inline-flex items-center gap-2 hover-bg-app';

/**
 * A person's posts on their profile, drawn with the feed's card (photos and video, link previews,
 * Helpful, comments, save, repost, share and report); a click opens the post panel, as in the feed and
 * My Pulse. The posts the person reposted are listed too, each as its own author's post with "<name> reposted".
 */
export default function PostsTab({
  posts,
  onPostsChange,
  loading,
  failed = false,
  onRetry,
  blocked = false,
  firstName = null,
  currentUserId,
  signedOut = false,
  onSignIn,
  justJoined = false,
  onSayHi,
  isOwner = false,
  authorColorSeed,
}: PostsTabProps) {
  const queryClient = useQueryClient();
  const router = useRouter();
  const [detailPostId, setDetailPostId] = useState<string | null>(null);
  const [reportPostId, setReportPostId] = useState<string | null>(null);
  const [likingIds, setLikingIds] = useState<Set<string>>(new Set());
  // One toggle per post at a time: a second click while the first is in flight would undo it.
  const savingIds = useRef<Set<string>>(new Set());

  const patch = (postId: string, changes: Partial<Post>) => {
    onPostsChange((prev) => prev.map((p) => (p.id === postId ? mergePostPatch(p, changes) : p)));
    patchPostInFeedCaches(queryClient, postId, changes);
  };

  // Repost or Undo repost from a card's chooser: shown at once, put back if refused; the feed takes the answer.
  const { toggleRepost, repostingIds } = useRepostToggle({
    findPost: (postId) => posts.find((p) => p.id === postId),
    applyPatch: (postId, changes) => onPostsChange((prev) => prev.map((p) => (p.id === postId ? mergePostPatch(p, changes) : p))),
    onConfirmed: (postId, changes) => patchPostInFeedCaches(queryClient, postId, changes),
    showToast: (message) => toast.info(message),
  });
  const handleRepost = (postId: string, reposted: boolean) => { void toggleRepost(postId, reposted); };

  const profilePin = useProfilePin();
  const handleProfilePin = async (post: Post, pin: boolean) => {
    if (await profilePin(post, pin)) onPostsChange((prev) => prev.map((p) => (p.id === post.id ? { ...p, profile_pinned: pin } : p)));
  };

  // The state the person chose goes with each request, so a re-send can't flip it back.
  const likeMutation = useMutation({
    mutationFn: ({ postId, liked }: { postId: string; liked: boolean }) => api.posts.toggleLike(postId, liked),
    onMutate: ({ postId }) => setLikingIds((prev) => new Set(prev).add(postId)),
    onSuccess: (res, { postId }) => patch(postId, { userHasLiked: res.liked, like_count: res.likeCount }),
    onError: () => toast.error("Couldn't update your reaction. Please try again."),
    onSettled: (_data, _err, { postId }) => {
      setLikingIds((prev) => {
        const next = new Set(prev);
        next.delete(postId);
        return next;
      });
    },
  });

  const saveMutation = useMutation({
    mutationFn: ({ postId, wantSaved }: { postId: string; wantSaved: boolean }) => api.posts.toggleSave(postId, wantSaved),
    onSuccess: (res, { postId }) => {
      patch(postId, { userHasSaved: res.saved });
      // Say where it went: "View" opens My posts on its Saved tab.
      if (res.saved) {
        toast.success(SAVED_TOAST, FEED_TOAST_ACTION_MS, {
          label: 'View', onClick: () => router.push(SAVED_POSTS_PATH), testId: FEED_TOAST_ACTION_TEST_ID,
        });
      } else {
        toast.info(UNSAVED_TOAST);
      }
    },
    onError: () => toast.error('Failed to save post'),
  });

  const handleLike = (postId: string) => {
    likeMutation.mutate({ postId, liked: !(posts.find((p) => p.id === postId)?.userHasLiked ?? false) });
  };

  // An emoji on any post but an event (whose Going is the like above): shown at once, put back if refused.
  const reactMutation = useMutation({
    mutationFn: ({ postId, reaction }: { postId: string; reaction: string | null }) => api.posts.setReaction(postId, reaction),
    onMutate: ({ postId, reaction }) => {
      setLikingIds((prev) => new Set(prev).add(postId));
      const before = posts.find((p) => p.id === postId);
      if (!before) return undefined;
      onPostsChange((prev) => prev.map((p) => (p.id === postId ? { ...p, ...reactedPostPatch(p, reaction) } : p)));
      return { previous: reactionFieldsOf(before) };
    },
    onSuccess: (res, { postId }) => patch(postId, serverReactionPatch(res, posts.find((p) => p.id === postId)?.reactions)),
    onError: (_err, { postId }, context) => {
      if (context) onPostsChange((prev) => prev.map((p) => (p.id === postId ? { ...p, ...context.previous } : p)));
      toast.error("Couldn't update your reaction. Please try again.");
    },
    onSettled: (_data, _err, { postId }) => {
      setLikingIds((prev) => {
        const next = new Set(prev);
        next.delete(postId);
        return next;
      });
    },
  });

  const handleReact = (postId: string, reaction: string | null) => {
    if (likingIds.has(postId)) return;
    reactMutation.mutate({ postId, reaction });
  };

  const handleSave = (postId: string) => {
    if (savingIds.current.has(postId)) return;
    savingIds.current.add(postId);
    saveMutation.mutate({ postId, wantSaved: !(posts.find((p) => p.id === postId)?.userHasSaved ?? false) }, {
      onSettled: () => {
        savingIds.current.delete(postId);
      },
    });
  };

  if (signedOut) {
    return (
      <div className={emptyCard}>
        <span aria-hidden="true" className={emptyIcon}><Lock className="w-[1.375rem] h-[1.375rem]" /></span>
        <h3 className="mt-3 text-[1.0625rem] leading-[1.375rem] font-semibold text-app">Posts are for people on Pantopus</h3>
        <p className="mt-1.5 max-w-[18rem] text-[0.9375rem] leading-5 text-app-muted">
          Sign in or join Pantopus to see {firstName ? `${firstName}'s` : 'their'} posts and pinned posts.
        </p>
        {onSignIn && <button type="button" onClick={onSignIn} className={pillButton}>Sign in</button>}
      </div>
    );
  }

  if (loading) {
    return (
      <div className="text-center py-12" role="status">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary-600 mx-auto" aria-hidden="true" />
        <p className="mt-4 text-app-secondary">Loading posts…</p>
      </div>
    );
  }

  if (blocked) {
    return (
      <div className={emptyCard}>
        <span aria-hidden="true" className={emptyIcon}><Lock className="w-[1.375rem] h-[1.375rem]" /></span>
        <h3 className="mt-3 text-[1.0625rem] leading-[1.375rem] font-semibold text-app">Posts hidden</h3>
        <p className="mt-1.5 max-w-[20rem] text-[0.9375rem] leading-5 text-app-muted">
          You blocked {firstName || 'this person'}. Neither of you sees the other&apos;s posts while the block is on.
        </p>
      </div>
    );
  }

  if (posts.length === 0 && failed) {
    return (
      <div className={emptyCard} role="alert">
        <h3 className="text-[1.0625rem] leading-[1.375rem] font-semibold text-app">Couldn&apos;t load posts</h3>
        <p className="mt-1.5 text-[0.9375rem] leading-5 text-app-muted">Check your connection and try again.</p>
        {onRetry && <button type="button" onClick={onRetry} className={pillButton}>Try again</button>}
      </div>
    );
  }

  if (posts.length === 0 && isOwner) {
    return (
      <div className={emptyCard}>
        <span aria-hidden="true" className={emptyIcon}><Hand className="w-[1.375rem] h-[1.375rem]" /></span>
        <h3 className="mt-3 text-[1.0625rem] leading-[1.375rem] font-semibold text-app">No posts yet</h3>
        <p className="mt-1.5 max-w-[17rem] text-[0.9375rem] leading-5 text-app-muted">
          When you post, others see it here too.
        </p>
      </div>
    );
  }

  if (posts.length === 0) {
    // A quiet profile still reads as intentional, with a way to say hi.
    return (
      <div className={emptyCard}>
        <span aria-hidden="true" className={emptyIcon}><Hand className="w-[1.375rem] h-[1.375rem]" /></span>
        <h3 className="mt-3 text-[1.0625rem] leading-[1.375rem] font-semibold text-app">
          {justJoined ? `${firstName || 'This person'} just joined` : 'No posts yet'}
        </h3>
        <p className="mt-1.5 max-w-[17rem] text-[0.9375rem] leading-5 text-app-muted">
          {justJoined && onSayHi ? 'No posts yet. A quick hello goes a long way.' : `When ${firstName || 'they'} post${firstName ? 's' : ''}, it shows up here.`}
        </p>
        {onSayHi && (
          <button type="button" onClick={onSayHi} className={pillButton}>
            <MessageSquare aria-hidden="true" className="w-4 h-4" strokeWidth={2.25} />
            Say hi
          </button>
        )}
      </div>
    );
  }

  return (
    <>
      <div className="space-y-3" data-testid="profile-posts">
        {posts.map((post) => (
          <PostCard
            // A post the person both wrote and reposted is listed twice: once at each time.
            key={`${post.id}:${post.reposted_at ?? ''}`}
            post={post}
            onLike={handleLike}
            onReact={handleReact}
            onComment={(id) => setDetailPostId(id)}
            onOpenDetail={(id) => setDetailPostId(id)}
            onSave={handleSave}
            onReport={(id) => setReportPostId(id)}
            onRepost={currentUserId ? handleRepost : undefined}
            isReposting={repostingIds.has(post.id)}
            // Owner actions follow the post's own author (PostCard), never "this is my profile": a repost is
            // someone else's post.
            onProfilePin={isOwner ? handleProfilePin : undefined}
            currentUserId={currentUserId}
            isLiking={likingIds.has(post.id)}
            showToast={(message) => toast.info(message)}
            // The person's own color is for their own posts' initials, not for the posts they reposted.
            authorColorSeed={authorColorSeed && (post.author_user_id || post.user_id) === authorColorSeed ? authorColorSeed : undefined}
          />
        ))}
      </div>

      {/* Likes, saves, comments and shares made in the panel show on the cards too, and in the feed. */}
      <PostDetailPanel
        postId={detailPostId}
        open={!!detailPostId}
        onClose={() => setDetailPostId(null)}
        onPostChange={(postId, changes) => patch(postId, changes)}
        currentUserId={currentUserId}
      />

      <ReportModal
        open={!!reportPostId}
        onClose={() => setReportPostId(null)}
        onSubmit={async (reason, details) => {
          if (!reportPostId) return;
          await api.posts.reportPost(reportPostId, {
            reason: reason as 'spam' | 'harassment' | 'inappropriate' | 'misinformation' | 'other',
            details,
          });
          toast.success('Report submitted');
          setReportPostId(null);
        }}
        entityType="post"
      />
    </>
  );
}
