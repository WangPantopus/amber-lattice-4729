'use client';

import Image from 'next/image';
import Link from 'next/link';
import React, { useRef, useState, type CSSProperties, type ReactNode } from 'react';
import {
  MessageCircle, Star, CalendarDays, Search, Megaphone,
  AlertTriangle, PenLine, Pencil, Siren, Tag, Wrench, Newspaper, X,
  Trophy, Compass, User, Bookmark, CalendarCheck, Smile,
  MapPin, Store, CheckCircle, Hammer, Plane, Bookmark as BookmarkIcon, Share, Repeat2, Camera,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import * as api from '@pantopus/api';
import InsightsLink from '@/components/insights/InsightsLink';
import UserAvatarLink from '@/components/user/UserAvatarLink';
import UserIdentityLink from '@/components/user/UserIdentityLink';
import { personColor, personInitials } from '@/lib/personColor';
import { PostMediaPreview, resolvePostMediaSlots, useShownMedia } from './PostMediaGrid';
import { PostLinkContent } from './LinkPreviewCard';
import LinkPreviewCard from './LinkPreviewCard';
import {
  formatDistance, formatTimeAgo as timeAgo, getPostTypeConfig, POST_TYPE_ICONS_LUCIDE, postReaction,
  type PostTypeConfig,
} from '@pantopus/ui-utils';
import { chosenUsername } from '@pantopus/utils';
import { confirmStore } from '@/components/ui/confirm-store';
import PostMetadata, { aroundStory } from './PostMetadata';
import { PostReactionPill } from './PostReactions';
import { hasSignals, PostSignalPill } from '@/components/reinvented/signals/PostSignals';
import { canSendPost, sharePost } from './sharePostLink';
import RepostChooser from './RepostChooser';
import QuotedPostCard from './QuotedPostCard';
import { readQuotedPost, repostedByText } from './repost';
import { openQuoteComposer } from '@/lib/feedComposerEvents';
import type { AudienceProfile, Post } from '@pantopus/types';
import { launchFeatures } from '@/lib/featureFlags';
import { canOfferProfilePin } from '@/hooks/useProfilePin';
import { useHydrated } from '@/hooks/useHydrated';
import { MadeUpAuthorName, MadeUpAuthorPicture, MadeUpNameMarks, OnlyYouLine } from '@/components/penName/MadeUpName';
import { isMadeUp, isMadeUpByMe, penNameIdOf } from '@/components/penName/penName';

// ─── Lucide icon lookup (platform-specific JSX — data from shared config) ──
const LUCIDE_MAP: Record<string, LucideIcon> = {
  MessageCircle, Star, CalendarDays, Search, Megaphone, AlertTriangle,
  Pencil, Siren, Tag, Wrench, Newspaper, Trophy, Compass, User,
};

// Text on the card's own surface follows the theme: the palette's `textColor`
// in light mode and `darkTextColor` in dark mode (inline colors can't reach `dark:`).
const POST_TYPE_THEMED_TEXT = 'text-[color:var(--post-type-text)] dark:text-[color:var(--post-type-text-dark)]';
const postTypeTextVars = (config: PostTypeConfig) =>
  ({ '--post-type-text': config.textColor, '--post-type-text-dark': config.darkTextColor }) as CSSProperties;

/** The post kind's icon (a pencil for kinds this build doesn't know); a profile's Pinned cards use it too. */
export function postTypeIcon(type: string): LucideIcon {
  const name = POST_TYPE_ICONS_LUCIDE[type] || 'Pencil';
  return LUCIDE_MAP[name] || PenLine;
}

function getTypeIcon(type: string): ReactNode {
  const Icon = postTypeIcon(type);
  return <Icon className="w-4 h-4" />;
}

/** The icon for a post's reactions: Going's calendar on an event, a smile for the emoji on every other kind. */
export function postReactionIcon(type: string | null | undefined): LucideIcon {
  return postReaction(type) === 'going' ? CalendarCheck : Smile;
}

function getTypeCtaIcon(type: string): ReactNode | null {
  const reply = <MessageCircle className="w-3.5 h-3.5" />;
  const map: Record<string, ReactNode> = {
    ask_local: reply,
    recommendation: <Bookmark className="w-3.5 h-3.5" />,
    event: reply,
    lost_found: <MapPin className="w-3.5 h-3.5" />,
    local_update: reply,
    announcement: reply,
    neighborhood_win: reply,
    progress_wins: reply,
    alert: <AlertTriangle className="w-3.5 h-3.5" />,
    deal: <Tag className="w-3.5 h-3.5" />,
    service_offer: reply,
  };
  return map[type] || null;
}

/**
 * "Photo taken here" for a post its author's own photo or video placed, with the day it was taken once that's more
 * than a week ago (as on iOS and Android). The day reads the clock, so it waits for hydration.
 */
function photoProvenanceLabel(post: Post, hydrated: boolean): string | null {
  if (post.location_basis !== 'photo') return null;
  const taken = post.photo_taken_at ? new Date(post.photo_taken_at) : null;
  if (!hydrated || !taken || Number.isNaN(taken.getTime()) || Date.now() - taken.getTime() < 7 * 86_400_000) {
    return 'Photo taken here';
  }
  const sameYear = taken.getFullYear() === new Date().getFullYear();
  const day = taken.toLocaleDateString(undefined, sameYear ? { month: 'short', day: 'numeric' } : { month: 'short', year: 'numeric' });
  return `Photo taken here ${sameYear ? 'on' : 'in'} ${day}`;
}

interface PostCardProps {
  post: Post;
  /** Going on an event (a like). */
  onLike: (postId: string) => void;
  /** The viewer's emoji on every other kind of post, or null to take it away. */
  onReact: (postId: string, reaction: string | null) => void;
  onComment: (postId: string) => void;
  onOpenDetail: (postId: string) => void;
  onReport?: (postId: string) => void;
  onSave?: (postId: string) => void;
  onDelete?: (postId: string) => void;
  /** Opens the edit form for one of the viewer's own posts. */
  onEdit?: (post: Post) => void;
  /**
   * Pin to profile / Unpin from profile for one of the viewer's own posts. Offered only when the post says whether it
   * is pinned (`profile_pinned`) and can show on the profile; hooks/useProfilePin.ts.
   */
  onProfilePin?: (post: Post, pin: boolean) => void;
  onHide?: (postId: string) => void;
  onMute?: (target: Parameters<typeof api.posts.muteEntity>[0]) => void;
  /** "Not helpful here" (Nearby only, not on your own posts): the host flags it, hides it and says so. */
  onNotHelpful?: (postId: string) => void;
  /**
   * Repost (true) or Undo repost (false), from Repost's chooser: ↻ on the card or Repost in its ⋯ menu. Without it the
   * card offers no repost. "Repost with your words" opens the Pulse composer (AppShell) on its own.
   */
  onRepost?: (postId: string, reposted: boolean) => void;
  /** A repost is waiting for the server: ↻ shows it as pending. */
  isReposting?: boolean;
  /** My posts → Reposts: "Undo repost" at the end of the card's "You reposted" line. */
  onUndoRepostRow?: (postId: string) => void;
  onSolved?: (postId: string) => void;
  /** Dismisses a cold-start tip (a seeded fact, not a post). */
  onDismissSeeded?: (factId: string) => void;
  currentUserId?: string;
  /** A reaction or save is waiting for the server: the button shows it as pending. */
  isLiking?: boolean;
  isSaving?: boolean;
  surface?: string;
  showToast?: (msg: string) => void;
  /**
   * On a person's own profile, their account id: the author's initials then sit on the person's own color, as in the
   * profile header (and on iOS and Android). The feed colors initials by post kind.
   */
  authorColorSeed?: string;
  /**
   * Pulse, reinvented: only its new Pulse passes this, while the switch is on. For a post with one picture it may draw
   * that picture whole with what was placed on it in the Studio; null keeps today's picture. Without it, today's card.
   */
  overMedia?: (post: Post, mediaIndex: number) => ReactNode;
  /**
   * Pulse, reinvented: only its new Pulse passes this, while the switch is on. On a post with several pictures it may
   * draw a small mark on the first tile (something is placed on that photo); null draws nothing. Without it, today's card.
   */
  coverMark?: (post: Post) => ReactNode;
  /**
   * Pulse, reinvented: only its new Pulse passes this, while the switch is on. The line over the card already says what
   * the post is, so the kind's chip, a Heads-up's red band and the LOST or FOUND in the details aren't drawn; the rest of
   * the strip (photo, Visitor, time, edited) is. Without it, today's card.
   */
  kindSaid?: boolean;
  /** What the new Pulse calls its kind (`kindOf`, `headsUpLine`), where the card stands outside it; without it, today's name. */
  kindName?: string;
}

function PostCard({
  post,
  onLike,
  onReact,
  onComment,
  onOpenDetail,
  onReport,
  onSave,
  onDelete,
  onEdit,
  onProfilePin,
  onHide,
  onMute,
  onNotHelpful,
  onRepost,
  isReposting,
  onUndoRepostRow,
  onSolved,
  onDismissSeeded,
  currentUserId,
  isLiking,
  isSaving,
  surface,
  showToast,
  authorColorSeed,
  overMedia,
  coverMark,
  kindSaid = false,
  kindName,
}: PostCardProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  // Repost's chooser, opened from ↻ in the action bar or from Repost in the ⋯ menu (it opens where the menu was).
  const [chooserFrom, setChooserFrom] = useState<'bar' | 'menu' | null>(null);
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const repostButtonRef = useRef<HTMLButtonElement>(null);
  const [solving, setSolving] = useState(false);
  const hydrated = useHydrated();
  const config = getPostTypeConfig(post.post_type || 'general');
  const typeIconNode = getTypeIcon(post.post_type || 'general');
  const ctaIconNode = getTypeCtaIcon(post.post_type || 'general');
  const isEvent = postReaction(post.post_type) === 'going';
  // A "Save" call to action saves the post, like the bookmark; the others open the replies.
  const ctaSaves = config.ctaIcon === 'bookmark' && Boolean(onSave);
  const authorUserId = post.author_user_id || post.user_id;
  const isOwn = authorUserId === currentUserId;
  // Under a made-up name: its drawn picture and name open the small card, never a profile; no distance from its writer.
  const madeUp = isMadeUp(post);
  const madeUpByMe = madeUp && (isOwn || isMadeUpByMe(post));
  const penNameId = penNameIdOf(post);
  const reportFromCard = onReport && !madeUpByMe ? () => onReport(post.id) : undefined;
  // A plan's own post (made by Plans) is changed or cancelled from the plan, which tells everyone; the server
  // refuses editing, deleting or archiving it as a post.
  const isPlanPost = post.post_metadata?.plan === true;
  const publicAuthor = post.author || null;
  const isOwnPersona = publicAuthor?.type === 'persona'
    && (publicAuthor as AudienceProfile).viewer?.isOwner === true;
  const muteTarget = isOwnPersona ? null : publicAuthor?.type === 'persona' && publicAuthor.id
    ? { entityType: 'persona' as const, entityId: publicAuthor.id }
    : post.identity_context_type === 'persona'
      ? null
      : authorUserId ? { entityType: 'user' as const, entityId: authorUserId } : null;

  // P0.4 audit follow-up: prefer the typed author shape (handle / displayName
  // / avatarUrl). The legacy post.creator slot still ships from the backend
  // via legacyCreatorFromAuthor, but new code reads from post.author so
  // retiring that bridge becomes safe.
  // A made-up username (user_…) is never shown as the author's name.
  const creatorName =
    publicAuthor?.displayName ||
    chosenUsername(publicAuthor?.handle) ||
    post.creator?.name ||
    chosenUsername(post.creator?.username) ||
    'Someone nearby';

  const creatorAvatar =
    publicAuthor?.avatarUrl ||
    post.creator?.profile_picture_url ||
    null;
  const creatorInitial = creatorName[0]?.toUpperCase() || '?';
  // The author's photo opens the page their name links to (launch cuts #1 + #2: a Beacon author's links to none).
  const hidesPersona = publicAuthor?.type === 'persona' && !(launchFeatures.beacon && launchFeatures.personas);
  const authorHandle = publicAuthor?.handle || post.creator?.username || '';
  const momentAuthorId = publicAuthor
    ? (publicAuthor.type === 'local' || publicAuthor.type === 'business' ? publicAuthor.id : null)
    : post.identity_context_type === 'persona' ? null : post.creator?.id;
  const authorHref = hidesPersona ? null : publicAuthor?.href || (authorHandle ? `/${authorHandle}` : null);
  // City / state never lived on the typed author shape; the legacy reads
  // were always a User-row leak, gone after P0.3 narrowed the SELECT.
  const locationText = '';
  const homeLabel = post.home?.address || post.home?.city || null;
  // A cold-start tip isn't a post: there's no page to open, nothing to react to, and its X dismisses it.
  const seeded = post.is_seeded === true;
  const tapClass = seeded ? '' : ' cursor-pointer';
  const openFullPost = () => { if (!seeded) onOpenDetail(post.id); };
  const repostedBy = repostedByText(post.reposted_by);
  // A moderator's removal leaves the post to its author alone: nothing offers to spread it (as on its page).
  // Their own post under a made-up name: a repost would put their real name on it. One made before can be undone.
  const canRepost = Boolean(onRepost) && !seeded && post.archive_reason !== 'moderation' && (!madeUpByMe || Boolean(post.userHasReposted));
  const reposted = Boolean(post.userHasReposted);
  const repostCount = post.share_count > 0 ? post.share_count : 0;
  const quoted = readQuotedPost(post.quoted_post);
  // A story Today's Around you posted for an outlet: the outlet is who published it, so the card names the outlet
  // where an author goes, its topic where the post kind goes, and sets the headline apart from the outlet's summary.
  const story = seeded ? null : aroundStory(post);
  // Who replied and the latest reply (Around you sends it on a post with replies): the conversation, before the tap.
  const talk = post.conversation?.latest ? post.conversation : null;
  // An outside source's pictures that couldn't load are left out (`useShownMedia`); everyone else's keep every slot.
  const media = useShownMedia(post);
  const studioPicture = overMedia && media.shown.length === 1 ? overMedia(post, media.shown[0]) : null;
  const repostChooser = (from: 'bar' | 'menu') => chooserFrom === from && (
    <RepostChooser
      reposted={reposted}
      onRepost={() => onRepost?.(post.id, !reposted)}
      onQuote={() => openQuoteComposer(post)}
      onClose={() => setChooserFrom(null)}
      triggerRef={from === 'bar' ? repostButtonRef : menuButtonRef}
      // Above ↻, centred on it (the card clips what leaves it); where the ⋯ menu opens.
      positionClassName={from === 'bar' ? 'left-1/2 -translate-x-1/2 bottom-full mb-1' : 'right-0 top-full mt-1'}
    />
  );

  return (
    <article
      // Its open menu reaches past a short card.
      className={`group bg-surface rounded-2xl shadow-sm border transition-all duration-200 hover:shadow-md ${menuOpen ? 'relative z-20 overflow-visible' : 'overflow-hidden'}`}
      style={{ borderColor: config.borderColor }}
    >
      {/* ─── Who reposted it: you and your connections (every list), or a profile's owner ── */}
      {repostedBy && (
        <div
          data-testid={`pulsePostRepostedBy_${post.id}`}
          className={`flex items-center gap-1.5 px-4 pt-3 text-[11px] font-medium text-app-muted${tapClass}`}
          onClick={openFullPost}
        >
          <Repeat2 className="w-3.5 h-3.5 flex-shrink-0" aria-hidden="true" />
          <span className="truncate">{repostedBy}</span>
          {onUndoRepostRow && (
            <button
              type="button"
              data-testid={`myPostsUndoRepost_${post.id}`}
              onClick={(e) => { e.stopPropagation(); onUndoRepostRow(post.id); }}
              disabled={isReposting}
              aria-busy={isReposting || undefined}
              className="ml-auto flex-shrink-0 px-2 py-0.5 rounded-lg text-[11px] font-semibold text-primary-600 hover:bg-primary-50 dark:text-primary-300 dark:hover:bg-primary-500/10 transition disabled:opacity-50"
            >
              Undo repost
            </button>
          )}
        </div>
      )}

      {/* ─── Type indicator strip ─────────────────────── */}
      <div className={`flex items-center gap-2 px-4 ${repostedBy ? 'pt-2' : 'pt-3'} pb-1${tapClass}`} onClick={openFullPost}>
        {/* A Heads-up's band below says it, once. */}
        {!kindSaid && !(kindName && post.post_type === 'alert') && (
          <span
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider"
            style={{ background: config.bgLight, color: config.textColor }}
          >
            <span className="flex-shrink-0">{typeIconNode}</span>
            {story?.topic ?? kindName ?? config.label}
          </span>
        )}
        {/* A post its author's own photo placed says so instead of Visitor. */}
        {post.location_basis === 'photo' ? (
          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-semibold bg-green-50 text-green-700">
            <Camera className="w-3 h-3" /> {photoProvenanceLabel(post, hydrated)}
          </span>
        ) : post.is_visitor_post && (
          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-semibold bg-green-50 text-green-700">
            <Plane className="w-3 h-3" /> Visitor
          </span>
        )}
        {/* "5m ago" follows the clock: shown once hydrated (hooks/useHydrated.ts). */}
        {hydrated ? (
          <>
            {(!kindSaid || post.location_basis === 'photo' || post.is_visitor_post) && <span className="text-[10px] text-app-muted">·</span>}
            <span className="text-[10px] text-app-muted">{timeAgo(post.created_at)}</span>
          </>
        ) : null}
        {post.is_edited && (
          <>
            <span className="text-[10px] text-app-muted">·</span>
            <span className="text-[10px] text-app-muted italic">edited</span>
          </>
        )}
      </div>

      {/* ─── Safety alert banner ─────────────────────── */}
      {post.post_type === 'alert' && !kindSaid && (
        <div className="flex items-center gap-2 px-4 py-2 bg-red-50 border-b border-red-100">
          <Siren className="w-3.5 h-3.5" />
          <span className="text-xs font-bold text-red-700 uppercase tracking-wide">
            {kindName ?? `Safety Alert${post.safety_alert_kind ? ` · ${post.safety_alert_kind.replace(/_/g, ' ')}` : ''}`}
          </span>
        </div>
      )}

      {/* ─── Author row ──────────────────────────────── */}
      <div className="flex items-center gap-3 px-4 py-2">
        {story?.outlet ? (
          <div
            className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-full bg-surface-muted text-app-muted ring-2 ring-app"
            aria-hidden="true"
          >
            <Newspaper className="h-4 w-4" />
          </div>
        ) : madeUp ? (
          <MadeUpAuthorPicture penNameId={penNameId} name={creatorName} url={creatorAvatar} onReport={reportFromCard} />
        ) : (
        <UserAvatarLink href={authorHref} momentUserId={authorHref ? momentAuthorId : null} name={creatorName}>
          {creatorAvatar ? (
            <Image
              src={creatorAvatar}
              alt={creatorName}
              className="w-9 h-9 rounded-full object-cover ring-2 ring-app"
              width={36}
              height={36}
              sizes="36px"
              quality={75}
            />
          ) : (
            <div
              className="w-9 h-9 rounded-full flex items-center justify-center text-white text-sm font-semibold ring-2"
              style={{ background: authorColorSeed ? personColor(authorColorSeed) : config.color }}
            >
              {authorColorSeed ? personInitials(creatorName) || creatorInitial : creatorInitial}
            </div>
          )}
        </UserAvatarLink>
        )}
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-1.5">
            {/* Launch cuts #1 + #2: a Beacon author's name does not link to the hidden persona page. */}
            {story?.outlet ? (
              <>
                <span className="text-sm font-semibold text-app truncate" data-testid="postStoryOutlet">{story.outlet}</span>
                <span className="flex-shrink-0 text-[10px] text-app-muted">via {creatorName}</span>
              </>
            ) : madeUp ? (
              <MadeUpAuthorName penNameId={penNameId} name={creatorName} isYou={madeUpByMe} onReport={reportFromCard} />
            ) : publicAuthor?.type === 'persona' && !(launchFeatures.beacon && launchFeatures.personas) ? (
              <span className="text-sm font-semibold text-app truncate">{creatorName}</span>
            ) : publicAuthor?.href ? (
              // In place, as the photo beside it: a plain <a> loaded a new document and dropped the kept screens.
              <Link href={publicAuthor.href} className="text-sm font-semibold text-app hover:underline truncate">
                {creatorName}
              </Link>
            ) : (publicAuthor?.handle || post.creator?.username) ? (
              <UserIdentityLink
                userId={authorUserId}
                username={publicAuthor?.handle || post.creator?.username || ''}
                displayName={creatorName}
                avatarUrl={creatorAvatar}
                city={null}
                state={null}
                textClassName="text-sm font-semibold text-app hover:underline truncate"
              />
            ) : (
              <span className="text-sm font-semibold text-app truncate">{creatorName}</span>
            )}
            {homeLabel && (
              <span className="text-[10px] text-app-muted bg-surface-muted px-1.5 py-0.5 rounded-full truncate max-w-[140px]">
                from {homeLabel}
              </span>
            )}
          </div>
          {locationText && (
            <span className="text-[11px] text-app-muted">{locationText}</span>
          )}
          {madeUp && (
            <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5">
              <MadeUpNameMarks badges={publicAuthor?.badges} />
              {madeUpByMe && <OnlyYouLine />}
            </div>
          )}
        </div>

        {/* ─── Overflow menu (a tip gets a dismiss X instead) ─── */}
        {seeded ? (
          onDismissSeeded && (
            <button
              onClick={() => onDismissSeeded(post.id)}
              aria-label="Dismiss this tip"
              className="p-1.5 rounded-lg hover-bg-app transition"
            >
              <X className="w-4 h-4 text-app-muted" />
            </button>
          )
        ) : (
        <div className="relative">
          <button
            ref={menuButtonRef}
            onClick={() => { setChooserFrom(null); setMenuOpen(!menuOpen); }}
            aria-label="More actions"
            aria-expanded={menuOpen}
            className="p-1.5 rounded-lg hover-bg-app transition sm:opacity-0 sm:group-hover:opacity-100 sm:focus-visible:opacity-100"
          >
            <svg className="w-4 h-4 text-app-muted" fill="currentColor" viewBox="0 0 20 20">
              <circle cx="10" cy="4" r="1.5" />
              <circle cx="10" cy="10" r="1.5" />
              <circle cx="10" cy="16" r="1.5" />
            </svg>
          </button>
          {menuOpen && (
            <div className="absolute right-0 top-full mt-1 w-40 bg-surface rounded-xl shadow-xl border border-app py-1 z-20">
              {(isOwn || madeUpByMe) && (
                <InsightsLink path={`${isPlanPost ? 'plan' : 'post'}/${post.id}`} icon={false} onClick={() => setMenuOpen(false)}
                  className="block w-full text-left px-3 py-2 text-xs font-semibold text-app hover-bg-app" />
              )}
              {isOwn && isPlanPost && (
                <Link
                  href={`/app/plans/${post.id}`}
                  onClick={() => setMenuOpen(false)}
                  className="block w-full text-left px-3 py-2 text-xs text-app-muted hover-bg-app"
                >
                  Open plan
                </Link>
              )}
              {canRepost && (
                <button
                  type="button"
                  data-testid="pulseFeedOverflowRepost"
                  aria-haspopup="menu"
                  onClick={() => { setMenuOpen(false); setChooserFrom('menu'); }}
                  className="w-full text-left px-3 py-2 text-xs text-app-muted hover-bg-app"
                >
                  {reposted ? 'Undo repost' : 'Repost'}
                </button>
              )}
              {isOwn && !isPlanPost && onEdit && (
                <button
                  onClick={() => { onEdit(post); setMenuOpen(false); }}
                  className="w-full text-left px-3 py-2 text-xs text-app-muted hover-bg-app"
                >
                  Edit Post
                </button>
              )}
              {isOwn && onProfilePin && canOfferProfilePin(post) && (
                <button
                  onClick={() => { onProfilePin(post, !post.profile_pinned); setMenuOpen(false); }}
                  className="w-full text-left px-3 py-2 text-xs text-app-muted hover-bg-app"
                >
                  {post.profile_pinned ? 'Unpin from profile' : 'Pin to profile'}
                </button>
              )}
              {isOwn && !isPlanPost && onDelete && (
                <button
                  onClick={async () => { const yes = await confirmStore.open({ title: 'Delete this post?', confirmLabel: 'Delete', variant: 'destructive' }); if (yes) { onDelete(post.id); setMenuOpen(false); } }}
                  className="w-full text-left px-3 py-2 text-xs text-red-500 hover:bg-red-50"
                >
                  Delete Post
                </button>
              )}
              {!isOwn && onReport && (
                <button
                  onClick={() => { onReport(post.id); setMenuOpen(false); }}
                  className="w-full text-left px-3 py-2 text-xs text-app-muted hover-bg-app"
                >
                  Report Post
                </button>
              )}
              {!isOwn && onHide && (
                <button
                  onClick={() => { onHide(post.id); setMenuOpen(false); }}
                  className="w-full text-left px-3 py-2 text-xs text-app-muted hover-bg-app"
                >
                  Hide Post
                </button>
              )}
              {!isOwn && onMute && muteTarget && (
                <button
                  onClick={async () => { const yes = await confirmStore.open({ title: muteTarget.entityType === 'persona' ? 'Mute this profile?' : 'Mute this user?', description: 'Their posts will be hidden from your Pulse. You can unmute them in Settings → Blocked Users.', confirmLabel: 'Mute', variant: 'destructive' }); if (yes) { onMute(muteTarget); setMenuOpen(false); } }}
                  className="w-full text-left px-3 py-2 text-xs text-app-muted hover-bg-app"
                >
                  {muteTarget.entityType === 'persona' ? 'Mute Profile' : 'Mute User'}
                </button>
              )}
            </div>
          )}
          {repostChooser('menu')}
        </div>
        )}
      </div>

      {/* ─── Location tag (if post has location) ────── */}
      {(post.location_name || post.latitude) && (
        <div className={`px-4 pb-1${tapClass}`} onClick={openFullPost}>
          <span className="inline-flex items-center gap-1 text-[11px] text-app-muted bg-surface-muted rounded-full px-2 py-0.5">
            <svg className="w-2.5 h-2.5" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2.5}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M17.657 16.657L13.414 20.9a1.998 1.998 0 01-2.827 0l-4.244-4.243a8 8 0 1111.314 0z" />
              <path strokeLinecap="round" strokeLinejoin="round" d="M15 11a3 3 0 11-6 0 3 3 0 016 0z" />
            </svg>
            {post.location_name || 'Pinned location'}
            {!madeUp && post.distance_meters != null && post.distance_meters > 0 && (
              <span className="text-app-muted">
                · {formatDistance(post.distance_meters) === 'nearby' ? 'nearby' : `${formatDistance(post.distance_meters)} away`}
              </span>
            )}
          </span>
        </div>
      )}

      {/* ─── Content ─────────────────────────────────── */}
      <div className={`px-4 pb-2${tapClass}`} onClick={openFullPost}>
        {post.title && <h3 className="mb-1 text-sm font-semibold text-app break-words">{post.title}</h3>}
        {story ? (
          <>
            <h3 className="text-[15px] font-semibold leading-snug text-app break-words" data-testid="postStoryHeadline">
              {story.headline}
            </h3>
            {story.summary ? (
              <p className="mt-1 text-sm leading-relaxed text-app-muted break-words">{story.summary}</p>
            ) : null}
          </>
        ) : (
        <p
          className="text-sm text-app leading-relaxed whitespace-pre-wrap break-words"
        >
          {post.content.length > 400 ? (
            <>
              <PostLinkContent content={post.content.slice(0, 400)} />
              <span className="text-app-link font-medium">… Read more</span>
            </>
          ) : (
            <PostLinkContent content={post.content} />
          )}
        </p>
        )}
      </div>

      {/* ─── Link preview ──────────────────────────────── */}
      {post.content && !story && <LinkPreviewCard content={post.content} />}

      <PostMetadata post={post} onClick={seeded ? undefined : openFullPost} kindSaid={kindSaid} />

      {/* ─── Cross-surface reference links ─────────── */}
      {/* Launch cuts #3 (listings) and #4 (open tasks): their links are hidden. */}
      {launchFeatures.marketplace && post.ref_listing_id && (
        <div className="mx-4 mb-2">
          <a href={`/app/marketplace/${post.ref_listing_id}`} className="flex items-center gap-2 px-3 py-2 bg-sky-50 rounded-xl text-xs text-sky-700 font-medium hover:bg-sky-100 transition">
            <Store className="w-3.5 h-3.5 flex-shrink-0" /><span>View linked listing</span><span className="ml-auto">&rarr;</span>
          </a>
        </div>
      )}
      {launchFeatures.openGigs && post.ref_task_id && (
        <div className="mx-4 mb-2">
          <a href={`/app/gigs/${post.ref_task_id}`} className="flex items-center gap-2 px-3 py-2 bg-sky-50 rounded-xl text-xs text-sky-700 font-medium hover:bg-sky-100 transition">
            <Hammer className="w-3.5 h-3.5 flex-shrink-0" /><span>View linked task</span><span className="ml-auto">&rarr;</span>
          </a>
        </div>
      )}

      {/* ─── Tags ──────────────────────────────────── */}
      {post.tags && post.tags.length > 0 && (
        <div className={`flex flex-wrap gap-1.5 px-4 pb-2${tapClass}`} onClick={openFullPost}>
          {[...new Set(post.tags)].slice(0, 5).map((tag: string) => (
            <span key={tag} className="px-2 py-0.5 bg-sky-50 text-sky-700 text-[11px] font-medium rounded-full">#{tag}</span>
          ))}
        </div>
      )}

      {/* ─── Media grid ──────────────────────────────── */}
      {studioPicture ? (
        <div className="px-4 pb-3 cursor-pointer" onClick={openFullPost}>
          {studioPicture}
        </div>
      ) : media.shown.length > 0 && (
        <div
          className={`px-4 pb-3 grid gap-1.5 ${
            media.shown.length === 1
              ? 'grid-cols-1'
              : media.shown.length === 2
              ? 'grid-cols-2'
              : 'grid-cols-2'
          } cursor-pointer`}
          onClick={openFullPost}
        >
          {media.shown.slice(0, 4).map((idx: number, pos: number) => (
            <div
              key={idx}
              className={`relative overflow-hidden rounded-xl bg-surface-muted ${
                media.shown.length === 1 ? 'aspect-video' : media.shown.length === 3 && pos === 0 ? 'row-span-2' : 'aspect-square'
              }`}
            >
              {/* Three pictures: the first fills both rows beside the other two, whatever its own shape. */}
              <PostMediaPreview url={post.media_urls[idx]} thumbnailUrl={post.media_thumbnails?.[idx]} slot={resolvePostMediaSlots(post.media_urls, post.media_types, post.media_live_urls)[idx]} onPress={openFullPost} onUnavailable={media.onUnavailable}
                imageClassName={media.shown.length === 3 && pos === 0 ? 'absolute inset-0 h-full w-full object-cover' : undefined} />


              {pos === 0 && idx === 0 && media.shown.length > 1 && coverMark?.(post)}
              {pos === 3 && media.shown.length > 4 && (
                <div className="absolute inset-0 bg-black/40 flex items-center justify-center">
                  <span className="text-white font-bold text-lg">+{media.shown.length - 4}</span>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {/* ─── The post it quotes ("Repost with your words"): its own tap opens the original ── */}
      {quoted && (
        <div className="px-4 pb-3">
          <QuotedPostCard state={quoted} testId={`pulseQuotedPost_${post.id}`} onOpen={seeded ? undefined : onOpenDetail} />
        </div>
      )}

      {/* ─── Action bar (none on a tip); on a narrow card its call to action moves to a second row ── */}
      {!seeded && (
      <div className="flex flex-wrap items-center gap-1 px-3 py-2 border-t border-app">
        {/* Going on an event; an emoji on every other kind */}
        {isEvent ? (
          <button
            onClick={() => onLike(post.id)}
            disabled={isLiking}
            aria-busy={isLiking || undefined}
            aria-pressed={Boolean(post.userHasLiked)}
            aria-label={post.like_count > 0 ? `Going, ${post.like_count}` : 'Going'}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-all duration-200 ${isLiking ? 'opacity-60 ' : ''}${
              post.userHasLiked
                ? 'text-sky-600 bg-sky-50 hover:bg-sky-100 dark:bg-sky-900/30 dark:text-sky-300'
                : 'text-app-muted hover-bg-app'
            }`}
          >
            <CalendarCheck className="w-4 h-4" aria-hidden="true" />
            <span>Going</span>
            {post.like_count > 0 && <span>{post.like_count}</span>}
          </button>
        ) : hasSignals(post) ? (
          <PostSignalPill post={post} />
        ) : (
          <PostReactionPill post={post} pending={isLiking} onReact={(reaction) => onReact(post.id, reaction)} />
        )}

        {/* Comment */}
        <button
          onClick={() => onComment(post.id)}
          aria-label="Comments"
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium text-app-muted hover-bg-app transition"
        >
          <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M8 12h.01M12 12h.01M16 12h.01M21 12c0 4.418-4.03 8-9 8a9.863 9.863 0 01-4.255-.949L3 20l1.395-3.72C3.512 15.042 3 13.574 3 12c0-4.418 4.03-8 9-8s9 3.582 9 8z" />
          </svg>
          {post.comment_count > 0 && <span>{post.comment_count}</span>}
        </button>

        {/* Save */}
        <button
          onClick={() => onSave?.(post.id)}
          disabled={isSaving}
          aria-busy={isSaving || undefined}
          aria-label={post.userHasSaved ? 'Remove from Saved' : 'Save post'}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-all duration-200 ${isSaving ? 'opacity-60 ' : ''}${
            post.userHasSaved ? 'text-sky-600 bg-sky-50 hover:bg-sky-100 dark:bg-sky-900/30 dark:text-sky-300' : 'text-app-muted hover-bg-app'
          }`}
        >
          <BookmarkIcon className={`w-4 h-4 ${post.userHasSaved ? 'fill-current' : ''}`} />
        </button>

        {/* Repost: opens the chooser (Repost or Undo repost, Repost with your words) */}
        {canRepost && (
          <div className="relative">
            <button
              ref={repostButtonRef}
              type="button"
              data-testid={`pulsePostRepost_${post.id}`}
              onClick={() => { setMenuOpen(false); setChooserFrom((from) => (from === 'bar' ? null : 'bar')); }}
              disabled={isReposting}
              aria-busy={isReposting || undefined}
              aria-haspopup="menu"
              aria-expanded={chooserFrom === 'bar'}
              aria-label={`${reposted ? 'Undo repost' : 'Repost'}${repostCount > 0 ? `, ${repostCount}` : ''}`}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-all duration-200 ${isReposting ? 'opacity-60 ' : ''}${
                reposted ? 'text-green-600 bg-green-50 hover:bg-green-100 dark:bg-green-900/30 dark:text-green-300' : 'text-app-muted hover-bg-app'
              }`}
            >
              <Repeat2 className="w-4 h-4" aria-hidden="true" />
              {repostCount > 0 && <span>{repostCount}</span>}
            </button>
            {repostChooser('bar')}
          </div>
        )}

        {/* Share */}
        {canSendPost(post) && (
          <button
            onClick={() => sharePost(post, () => { void api.posts.sharePost(post.id).catch(() => {}); })}
            aria-label="Share post"
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium text-app-muted hover-bg-app transition"
          >
            <Share className="w-4 h-4" />
          </button>
        )}

        {/* Not helpful here — only on Nearby, not own posts; the host flags and hides it */}
        {surface === 'place' && !isOwn && onNotHelpful && (
          <button
            type="button"
            onClick={() => onNotHelpful(post.id)}
            title="Not helpful here"
            aria-label="Not helpful here"
            className="p-1.5 rounded-lg text-app-muted hover:text-app hover-bg-app transition-colors"
          >
            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M10 15v4a3 3 0 003 3l4-9V2H5.72a2 2 0 00-2 1.7l-1.38 9a2 2 0 002 2.3zm7-13h2.67A2.31 2.31 0 0122 4v7a2.31 2.31 0 01-2.33 2H17" />
            </svg>
          </button>
        )}

        {/* Mark as Solved — only author, only Ask posts */}
        {post.post_type === 'ask_local' &&
          isOwn && post.state !== 'solved' && (
          <button
            onClick={async () => {
              if (solving) return;
              setSolving(true);
              try {
                await api.posts.solvePost(post.id);
                onSolved?.(post.id);
                showToast?.('Marked solved');
              } catch {
                showToast?.('Could not mark this question solved. Please try again.');
              } finally {
                setSolving(false);
              }
            }}
            disabled={solving}
            aria-busy={solving || undefined}
            className="flex items-center gap-1 px-2 py-1 text-xs font-semibold text-green-700 bg-green-50 hover:bg-green-100 rounded-lg transition-colors"
          >
            <CheckCircle className="w-3.5 h-3.5" /> {solving ? 'Saving…' : 'Mark Solved'}
          </button>
        )}

        {/* Solved badge */}
        {post.state === 'solved' && (
          <span className="flex items-center gap-1 px-2 py-1 text-xs font-semibold text-green-600 bg-green-50 rounded-lg">
            <CheckCircle className="w-3.5 h-3.5" /> Solved
          </span>
        )}

        {/* Spacer */}
        <div className="flex-1" />

        {/* Type-specific CTA */}
        {config.ctaLabel && (
          <button
            onClick={() => (ctaSaves ? onSave?.(post.id) : onComment(post.id))}
            disabled={ctaSaves && isSaving}
            aria-pressed={ctaSaves ? Boolean(post.userHasSaved) : undefined}
            aria-busy={(ctaSaves && isSaving) || undefined}
            className={`ml-auto flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-all duration-200 hover:shadow-sm active:scale-95 ${ctaSaves && isSaving ? 'opacity-60 ' : ''}${POST_TYPE_THEMED_TEXT}`}
            style={{
              background: `${config.color}10`,
              border: `1px solid ${config.color}25`,
              ...postTypeTextVars(config),
            }}
          >
            {ctaIconNode && <span className="flex-shrink-0">{ctaIconNode}</span>}
            {ctaSaves && post.userHasSaved ? 'Saved' : config.ctaLabel}
          </button>
        )}
      </div>
      )}

      {/* ─── The conversation so far: who replied and the latest reply; a click opens the thread ── */}
      {talk && !seeded ? (
        <button
          type="button"
          onClick={() => onComment(post.id)}
          data-testid={`postConversation_${post.id}`}
          className="flex w-full items-start gap-2.5 border-t border-app bg-surface-muted/60 px-4 py-2.5 text-left transition hover-bg-app"
        >
          <span className="flex flex-shrink-0 -space-x-1.5 pt-0.5" aria-hidden="true">
            {talk.people.slice(0, 3).map((person) => (person.avatar_url ? (
              <Image
                key={person.id}
                src={person.avatar_url}
                alt=""
                width={20}
                height={20}
                sizes="20px"
                className="h-5 w-5 rounded-full object-cover ring-2 ring-app"
              />
            ) : (
              <span
                key={person.id}
                className="flex h-5 w-5 items-center justify-center rounded-full text-[9px] font-semibold text-white ring-2 ring-app"
                style={{ background: personColor(person.id) }}
              >
                {personInitials(person.name) || person.name[0]?.toUpperCase() || '?'}
              </span>
            )))}
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-xs text-app">
              <span className="font-semibold">{talk.latest.name}</span>
              <span className="text-app-muted">
                {post.comment_count > 1 ? ` · ${post.comment_count} replies` : ' replied'}
              </span>
            </span>
            <span className="mt-0.5 block truncate text-xs text-app-muted">{talk.latest.text}</span>
          </span>
        </button>
      ) : null}
    </article>
  );
}

export default React.memo(PostCard, (prev, next) => {
  const prevPost = prev.post as Post & { userSignal?: string | null; signals?: unknown };
  const nextPost = next.post as Post & { userSignal?: string | null; signals?: unknown };
  return prev.post.id === next.post.id
    && prev.post.updated_at === next.post.updated_at
    && prev.post.state === next.post.state
    && prev.post.title === next.post.title
    && prev.post.is_edited === next.post.is_edited
    && prev.post.tags === next.post.tags
    && prev.post.media_urls === next.post.media_urls
    && prev.post.like_count === next.post.like_count
    && prev.post.userHasLiked === next.post.userHasLiked
    && prev.post.userReaction === next.post.userReaction
    && prev.post.reactions === next.post.reactions
    && prevPost.userSignal === nextPost.userSignal
    && prevPost.signals === nextPost.signals
    && prev.post.comment_count === next.post.comment_count
    && prev.post.userHasSaved === next.post.userHasSaved
    && prev.post.userHasReposted === next.post.userHasReposted
    && prev.post.share_count === next.post.share_count
    && prev.post.quoted_post === next.post.quoted_post
    && prev.post.conversation === next.post.conversation
    && prev.post.content === next.post.content
    && prev.post.post_metadata === next.post.post_metadata
    && prev.post.profile_pinned === next.post.profile_pinned
    && repostedByText(prev.post.reposted_by) === repostedByText(next.post.reposted_by)
    && prev.isLiking === next.isLiking
    && prev.isSaving === next.isSaving
    && prev.isReposting === next.isReposting
    && prev.currentUserId === next.currentUserId
    && prev.surface === next.surface
    && prev.kindSaid === next.kindSaid
    && prev.kindName === next.kindName
    && prev.overMedia === next.overMedia
    && prev.coverMark === next.coverMark
    && prev.onLike === next.onLike
    && prev.onReact === next.onReact
    && prev.onComment === next.onComment
    && prev.onOpenDetail === next.onOpenDetail
    && prev.onReport === next.onReport
    && prev.onSave === next.onSave
    && prev.onDelete === next.onDelete
    && prev.onEdit === next.onEdit
    && prev.onProfilePin === next.onProfilePin
    && prev.onHide === next.onHide
    && prev.onMute === next.onMute
    && prev.onNotHelpful === next.onNotHelpful
    && prev.onRepost === next.onRepost
    && prev.onUndoRepostRow === next.onUndoRepostRow
    && prev.onSolved === next.onSolved
    && prev.onDismissSeeded === next.onDismissSeeded;
});
