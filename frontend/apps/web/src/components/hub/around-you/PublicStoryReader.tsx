'use client';

// A story's unified public page (pantopus.com/news/<state>/<city>/<slug>, and /posts/<id> for the story's post):
// - Same editorial Story Reader as the app (Light, Warm Sepia, Dark Ink + Aa text sizes, Photos | Map | Video
//   hero switcher, inline mid-article photo, full-screen Lightbox Gallery, In 15 Seconds, Key Facts, Living
//   Timeline, Sources & Further Reading).
// - Desktop 2-column layout (editorial article + live local discussion on the left, sticky "More around <Town>"
//   rail + 1 quiet Pantopus card on the right). Mobile full-bleed layout + sticky bottom reply bar.
// - Effortless Draft-First / Tap-First discussion: logged-out visitors see public-safe replies immediately, tap
//   reactions or type a full reply (with optional "Made-up name"), and sign in via a lightweight 1-tap inline
//   sheet without leaving the story — auto-posting their draft right in place.
import dynamic from 'next/dynamic';
import Image from 'next/image';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowRight, Play, Send, Share2 } from 'lucide-react';
import * as api from '@pantopus/api';
import type { PublicStoryComment, StoryBrief, StoryCard, StorySource, StoryTimelineEntry } from '@pantopus/api';
import type { User } from '@pantopus/types';
import { PantopusMark } from '@/components/brand/PantopusMark';
import JustInstalledHint from '@/components/public-share/JustInstalledHint';
import OpenInAppButton from '@/components/public-share/OpenInAppButton';
import StoreLink from '@/components/public-share/StoreLink';
import { toast } from '@/components/ui/toast-store';
import { useHydrated } from '@/hooks/useHydrated';
import { shortAgo } from '@/lib/aroundYou';
import { ME_FRESH_MS } from '@/lib/me';
import { announceSignedIn, forgetPendingSignIn, listenForEmailConfirmed, pendingSignInFor } from '@/lib/pending-sign-in';
import { queryKeys } from '@/lib/query-keys';
import StoryArticle from './StoryArticle';
import { PictureTile, SMALL_TILE, storyPicture } from './StoryPicture';
import PublicStoryDiscussion from './PublicStoryDiscussion';
import {
  holdPendingPublicAction, peekPendingPublicAction, savePendingPublicAction, type PendingPublicAction,
} from './publicStoryPending';
import { useReaderSettings } from './readerSettings';
import './aroundYou.css';

// Lazy-loaded interactive overlays so first paint stays fast for crawlers & visitors.
const loadReader = () => import('./StoryReader');
const ReaderControls = dynamic(() => loadReader().then((reader) => reader.ReaderControls), { ssr: false, loading: () => null });
const PublicInlineAuthSheet = dynamic(() => import('./PublicInlineAuthSheet'), { ssr: false, loading: () => null });

/** Wide container matching the desktop 2-column grid (68ch editorial column + 300px right rail). */
const SHELL = 'mx-auto max-w-[1060px] px-5 sm:px-8';

/** A breadcrumb step; `path` is null for a place without its own page yet. */
export interface PublicStoryCrumb {
  name: string;
  path: string | null;
}

export interface PublicStoryReaderProps {
  /** The story from the public answer (with public counts + per-emoji reactions), brief, timeline and sources. */
  story: StoryCard;
  brief: StoryBrief;
  timeline: StoryTimelineEntry[];
  sources: StorySource[];
  /** Public-safe live local replies for this curator story. */
  comments?: PublicStoryComment[];
  /** Sibling written stories from the same town/state for the "More around <Town>" rail. */
  relatedStories?: StoryCard[];
  /** 1-tap conversation starters for the Draft-First reply composer. */
  conversationStarters?: string[];
  /** Home › News › <State> › <Town>. */
  crumbs: PublicStoryCrumb[];
  /** The story's canonical page, which Share hands out. */
  canonicalUrl: string;
  /** The canonical path (/news/<state>/<city>/<slug>) used as OAuth return destination. */
  canonicalPath?: string;
  /** Two-letter state code ("WA") for Follow Town. */
  stateCode?: string | null;
  /** Town news hub path (/news/<state>/<city>) when it has a hub page. */
  hubPath?: string | null;
  /** The in-app Story Reader's path (/app/today/around/<id>). */
  appPath: string;
  /** The story's post (/posts/<id>), its app link and its shared link. */
  postPath: string;
  postAppUrl: string;
  postShareUrl: string;
  appStoreUrl: string | null;
  /** Google Play, carrying the story through the install. */
  playStoreUrl: string | null;
}

/** The phone a visitor is on, read in the browser (an iPad that calls itself a Mac counts as an iPhone). */
function phoneOf(): 'ios' | 'android' | null {
  const agent = navigator.userAgent.toLowerCase();
  if (/iphone|ipad|ipod/.test(agent) || (/macintosh/.test(agent) && navigator.maxTouchPoints > 1)) return 'ios';
  return /android/.test(agent) ? 'android' : null;
}

function hasSessionFlagCookie(): boolean {
  if (typeof document === 'undefined') return false;
  return /(?:^|;\s*)pantopus_session=1(?:;|$)/.test(document.cookie);
}

function relatedHrefOf(card: StoryCard): string | null {
  if (!card.share_url) return null;
  try {
    const parsed = new URL(card.share_url, 'https://pantopus.com');
    return parsed.pathname.startsWith('/news/') ? parsed.pathname : null;
  } catch {
    return null;
  }
}

function ChromeButton({ children, className = '', ...props }: React.ComponentProps<'button'>) {
  return (
    <button
      type="button"
      {...props}
      className={`inline-flex h-8 items-center gap-1 rounded-lg border border-[var(--p-border)] px-2.5 text-xs font-semibold text-[var(--p-ink-sec)] transition hover:bg-[var(--p-surface-raised)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--p-primary)] ${className}`}
    >
      {children}
    </button>
  );
}

function RelatedStoriesCard({
  town,
  stories,
  hubPath,
  now,
  compact = false,
}: {
  town: string;
  stories: StoryCard[];
  hubPath: string | null;
  now: number | null;
  compact?: boolean;
}) {
  const links = stories
    .map((card) => ({ card, href: relatedHrefOf(card) }))
    .filter((entry): entry is { card: StoryCard; href: string } => Boolean(entry.href));
  if (!links.length) return null;

  return (
    <section
      aria-labelledby={compact ? 'aym-more-mobile' : 'aym-more-rail'}
      data-testid={compact ? 'publicStoryMoreMobile' : 'publicStoryRightRailMore'}
      className="rounded-2xl border border-[var(--p-border)] bg-[var(--p-surface-raised)] p-4"
    >
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2
          id={compact ? 'aym-more-mobile' : 'aym-more-rail'}
          className="m-0 text-xs font-extrabold uppercase tracking-wider text-[var(--p-ink-sec)]"
        >
          More around {town}
        </h2>
      </div>
      <ul className="m-0 list-none divide-y divide-[var(--p-border-subtle)] p-0">
        {links.map(({ card, href }) => {
          const pic = storyPicture(card);
          const hasVideo = Boolean(card.videos?.length);
          const updated = now !== null ? shortAgo(card.updated_at, now) : null;
          return (
            <li key={card.id} className="py-3 first:pt-0 last:pb-0">
              <Link
                prefetch={false}
                href={href}
                className="group flex items-start justify-between gap-3 rounded-lg focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--p-primary)]"
              >
                <div className="min-w-0 flex-1">
                  <div className="mb-1 flex flex-wrap items-center gap-1.5 text-[10px] font-bold">
                    <span className={card.is_sensitive ? 'text-[var(--p-amber)]' : 'text-[var(--p-primary)]'}>
                      {card.topic_label}
                    </span>
                    <span className="text-[var(--p-ink-muted)]" aria-hidden="true">·</span>
                    <span className="font-semibold text-[var(--p-ink-muted)]">
                      {card.source_count} {card.source_count === 1 ? 'source' : 'sources'}
                    </span>
                    {updated ? (
                      <>
                        <span className="text-[var(--p-ink-muted)]" aria-hidden="true">·</span>
                        <span className="font-normal text-[var(--p-ink-muted)]">{updated}</span>
                      </>
                    ) : null}
                  </div>
                  <h3 className="aym-serif m-0 line-clamp-2 text-sm font-bold leading-snug text-[var(--p-ink)] group-hover:text-[var(--p-primary)]">
                    {card.headline}
                  </h3>
                </div>
                <span className="relative inline-flex flex-shrink-0">
                  <PictureTile
                    src={pic?.url}
                    credit={pic?.credit}
                    box={SMALL_TILE}
                    topic={card.topic}
                    topicLabel={card.topic_label}
                  />
                  {hasVideo ? (
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute bottom-1 right-1 inline-flex h-4 w-4 items-center justify-center rounded-full bg-slate-900/80 text-white"
                    >
                      <Play className="ml-0.5 h-2 w-2 fill-current" />
                    </span>
                  ) : null}
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
      <div className="mt-3 border-t border-[var(--p-border-subtle)] pt-3">
        <Link
          prefetch={false}
          href={hubPath ?? '/news'}
          className="inline-flex items-center gap-1 text-xs font-bold text-[var(--p-primary)] hover:underline"
        >
          <span>{hubPath ? `See all ${town} news` : 'Browse Pantopus News'}</span>
          <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
        </Link>
      </div>
    </section>
  );
}

export default function PublicStoryReader({
  story,
  brief,
  timeline,
  sources,
  comments = [],
  relatedStories = [],
  conversationStarters = [],
  crumbs,
  canonicalUrl,
  canonicalPath,
  stateCode = null,
  hubPath = null,
  appPath,
  postPath,
  postAppUrl,
  postShareUrl,
  appStoreUrl,
  playStoreUrl,
}: PublicStoryReaderProps) {
  const queryClient = useQueryClient();
  const { paper, attribute, size } = useReaderSettings();
  const hydrated = useHydrated();
  const now = hydrated ? Date.now() : null;
  const phone = hydrated ? phoneOf() : null;
  const [controlsOpen, setControlsOpen] = useState(false);
  const aaRef = useRef<HTMLButtonElement>(null);
  const composerRef = useRef<HTMLTextAreaElement>(null);

  // Draft-First / Tap-First state shared between the inline composer, mobile sticky bar, and inline auth sheet.
  const [draft, setDraft] = useState('');
  const [usePenName, setUsePenName] = useState(false);
  const [replyTarget, setReplyTarget] = useState<{ id: string; authorName: string } | null>(null);
  const [authSheetOpen, setAuthSheetOpen] = useState(false);
  const [pendingAction, setPendingAction] = useState<PendingPublicAction | null>(null);
  const [handoffAction, setHandoffAction] = useState<PendingPublicAction | null>(null);
  const [inlineUser, setInlineUser] = useState<User | null>(null);
  const [engaged, setEngaged] = useState(false);

  // Non-blocking session check: only queries /api/users/profile if the browser carries `pantopus_session=1`. A public
  // page never sends its reader to the sign-in page: when that session has ended, the reader is simply signed out here
  // (`stayOnUnauthorized`), where the app's own screens would leave for /login.
  const hasCookie = hydrated && hasSessionFlagCookie();
  const me = useQuery({
    queryKey: queryKeys.me(),
    queryFn: () => api.users.getMyProfile({ stayOnUnauthorized: true }),
    staleTime: ME_FRESH_MS,
    retry: false,
    enabled: hasCookie && !inlineUser,
  });
  // A new account waiting for its email to be confirmed (the address), so this tab can sign itself in when it is.
  const [awaitingEmail, setAwaitingEmail] = useState<string | null>(null);

  const activeUserId = inlineUser?.id ?? me.data?.id ?? null;

  // Restore any saved draft from sessionStorage (e.g. if a visitor backed out of OAuth or reloaded).
  useEffect(() => {
    if (!hydrated || !story.post_id || activeUserId) return;
    const saved = peekPendingPublicAction(story.post_id);
    if (saved?.kind === 'reply' && !draft) {
      setDraft(saved.text);
      setUsePenName(saved.usePenName);
      if (saved.parentId && saved.replyToName) {
        setReplyTarget({ id: saved.parentId, authorName: saved.replyToName });
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hydrated, story.post_id]);

  const town = story.place_label.split(',')[0].trim() || story.place_label;
  const returnPath = canonicalPath || (() => {
    try {
      return new URL(canonicalUrl).pathname;
    } catch {
      return '/news';
    }
  })();

  const handleRequireAuth = (action: PendingPublicAction) => {
    savePendingPublicAction(action);
    setPendingAction(action);
    setAuthSheetOpen(true);
  };

  const handleOpenSignIn = () => {
    // Plain sign-in commits nothing: an action the visitor backed out of earlier must not post once they are in.
    holdPendingPublicAction();
    setPendingAction(null);
    setAuthSheetOpen(true);
  };

  const handleAuthenticated = (user: User, action: PendingPublicAction | null) => {
    setInlineUser(user);
    setHandoffAction(action);
    setAuthSheetOpen(false);
    setPendingAction(null);
    setAwaitingEmail(null);
    void queryClient.invalidateQueries({ queryKey: queryKeys.me() });
  };

  // The sheet said "check your email": the confirmation link usually opens in another tab, which tells this one. This
  // tab then signs itself in with the password typed a moment ago (kept in memory only) and commits what was saved,
  // as /verify-email-sent does for the sign-up page.
  const signingIn = useRef(false);
  const authenticatedRef = useRef(handleAuthenticated);
  authenticatedRef.current = handleAuthenticated;
  useEffect(() => {
    if (!awaitingEmail) return undefined;
    let active = true;
    const trySignIn = async () => {
      const pending = pendingSignInFor(awaitingEmail);
      if (!pending || signingIn.current) return;
      signingIn.current = true;
      try {
        const response = await api.auth.login({ email: pending.email, password: pending.password });
        if (!active || response.requiresEmailVerification) return;
        forgetPendingSignIn();
        announceSignedIn(awaitingEmail);
        // The saved action is read from this tab's store by the signed-in thread.
        authenticatedRef.current(response.user, null);
      } catch {
        // Not confirmed yet, or offline: the next return to this tab tries again.
      } finally {
        signingIn.current = false;
      }
    };
    const onReturn = () => {
      if (document.visibilityState === 'visible') void trySignIn();
    };
    document.addEventListener('visibilitychange', onReturn);
    window.addEventListener('focus', onReturn);
    const stopListening = listenForEmailConfirmed(awaitingEmail, () => void trySignIn());
    return () => {
      active = false;
      document.removeEventListener('visibilitychange', onReturn);
      window.removeEventListener('focus', onReturn);
      stopListening();
    };
  }, [awaitingEmail]);

  const handleMobileBarSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    const text = draft.trim();
    if (!text) {
      composerRef.current?.focus({ preventScroll: false });
      composerRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }
    if (!story.post_id) return;
    handleRequireAuth({
      kind: 'reply',
      postId: story.post_id,
      storyId: story.id,
      text,
      parentId: replyTarget?.id ?? null,
      replyToName: replyTarget?.authorName ?? null,
      usePenName,
      at: Date.now(),
    });
  };

  const share = async () => {
    try {
      if (navigator.share) {
        try {
          await navigator.share({ title: story.headline, text: story.dek ?? undefined, url: canonicalUrl });
          return;
        } catch (error) {
          if ((error as { name?: string } | null)?.name === 'AbortError') return;
        }
      }
      await navigator.clipboard.writeText(canonicalUrl);
      toast.success('Link copied');
    } catch {
      toast.error('Couldn’t copy the link. Please try again.');
    }
  };

  const openClass = 'inline-flex h-10 w-full items-center justify-center rounded-xl bg-[var(--p-primary-fill)] px-4 text-sm font-bold text-white transition hover:opacity-90 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--p-primary)]';
  const badge = (name: 'appstore' | 'playstore') => `/landing/badge-${name}${paper === 'dark' ? '-dark' : ''}.svg`;

  const pantopusCard = (
    <aside
      className="rounded-2xl border border-[var(--p-brief-border)] bg-[var(--p-brief-box)] p-4"
      data-testid="publicStoryJoin"
    >
      <div className="mb-2 flex items-center gap-2">
        <PantopusMark size={20} className="flex-shrink-0" />
        <span className="text-xs font-extrabold uppercase tracking-wider text-[var(--p-primary)]">Pantopus</span>
      </div>
      <p className="m-0 text-sm font-bold leading-snug text-[var(--p-ink)]">
        {activeUserId
          ? `Follow ${town} in Today → Around you`
          : `Daily local briefs for ${town}`}
      </p>
      <p className="m-0 mt-1 text-xs leading-relaxed text-[var(--p-ink-sec)]">
        {activeUserId
          ? 'Save stories, mute topics you don’t need, and catch morning local briefings.'
          : 'Short, factual updates from local sources plus real discussions nearby — free.'}
      </p>
      <div className="mt-3.5">
        {phone ? (
          <OpenInAppButton
            appUrl={postAppUrl}
            linkHref={postShareUrl}
            fallbackUrl={phone === 'ios' ? appStoreUrl : playStoreUrl}
            copyPath={phone === 'ios' ? postPath : null}
            className={openClass}
          >
            Open in Pantopus
          </OpenInAppButton>
        ) : activeUserId ? (
          <a href={appPath} className={openClass} data-testid="publicStoryOpen">
            Open in Pantopus
          </a>
        ) : (
          <button
            type="button"
            onClick={handleOpenSignIn}
            className={openClass}
            data-testid="publicStoryOpen"
          >
            Join free · 1 tap
          </button>
        )}
      </div>
      {appStoreUrl || playStoreUrl ? (
        <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-[var(--p-border-subtle)] pt-3">
          {appStoreUrl ? (
            <StoreLink
              href={appStoreUrl}
              copyPath={phone === 'ios' ? postPath : null}
              className="inline-flex rounded-lg focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--p-primary)]"
            >
              <Image src={badge('appstore')} alt="Download on the App Store" width={112} height={37} />
            </StoreLink>
          ) : null}
          {playStoreUrl ? (
            <StoreLink
              href={playStoreUrl}
              className="inline-flex rounded-lg focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--p-primary)]"
            >
              <Image src={badge('playstore')} alt="Get it on Google Play" width={118} height={37} />
            </StoreLink>
          ) : null}
        </div>
      ) : null}
      {phone ? <div className="mt-2 [&>p]:text-left"><JustInstalledHint what="this story" platform={phone} /></div> : null}
    </aside>
  );

  return (
    <div className="aym-paper aym-reader min-h-screen" data-paper={attribute} data-layout="public" data-testid="publicStoryReader">
      <header className="sticky top-0 z-30 bg-[var(--p-surface)]/95 backdrop-blur-md">
        <div className="border-b border-[var(--p-border)]">
          <div className={`${SHELL} flex items-center justify-between gap-2 py-2.5`}>
            <Link
              prefetch={false}
              href={hubPath ?? '/news'}
              className="flex min-w-0 items-center gap-2 rounded-lg text-xs font-bold text-[var(--p-ink)] hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--p-primary)]"
            >
              <PantopusMark size={20} className="flex-shrink-0" />
              <span className="truncate">Pantopus News · {story.place_label}</span>
            </Link>
            <div className="flex flex-shrink-0 items-center gap-1.5">
              <ChromeButton
                ref={aaRef}
                onClick={() => setControlsOpen((value) => !value)}
                onPointerEnter={() => { void loadReader(); }}
                onFocus={() => { void loadReader(); }}
                aria-expanded={controlsOpen}
                aria-label="Reading settings"
                data-testid="publicStoryAa"
                className={controlsOpen ? 'border-[var(--p-primary-fill)] bg-[var(--p-primary-tint)] font-bold text-[var(--p-ink)]' : 'font-bold text-[var(--p-ink)]'}
              >
                Aa
              </ChromeButton>
              <ChromeButton onClick={() => { void share(); }} aria-label="Share this story" data-testid="publicStoryShare">
                <Share2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span className="hidden sm:inline">Share</span>
              </ChromeButton>
              {!activeUserId ? (
                <ChromeButton
                  onClick={handleOpenSignIn}
                  data-testid="publicStorySignIn"
                  className="font-bold text-[var(--p-ink)]"
                >
                  Sign in
                </ChromeButton>
              ) : null}
              {phone ? (
                <OpenInAppButton
                  appUrl={postAppUrl}
                  linkHref={postShareUrl}
                  fallbackUrl={phone === 'ios' ? appStoreUrl : playStoreUrl}
                  copyPath={phone === 'ios' ? postPath : null}
                  className="inline-flex h-8 items-center rounded-lg bg-[var(--p-primary-fill)] px-3 text-xs font-bold text-white transition hover:opacity-90"
                >
                  Open App
                </OpenInAppButton>
              ) : (
                <a
                  href={appPath}
                  rel="nofollow"
                  className="hidden h-8 items-center rounded-lg bg-[var(--p-primary-fill)] px-3 text-xs font-bold text-white transition hover:opacity-90 sm:inline-flex"
                >
                  Open App
                </a>
              )}
            </div>
          </div>
        </div>
        {controlsOpen ? (
          <div className="border-b border-[var(--p-border)] bg-[var(--p-surface-raised)]">
            <div className={`${SHELL} [&>div]:border-b-0 [&>div]:px-0`}>
              <ReaderControls onClose={() => setControlsOpen(false)} trigger={aaRef} />
            </div>
          </div>
        ) : null}
      </header>

      <main className={`${SHELL} pb-24 pt-5 lg:pb-14`}>
        <div className="lg:grid lg:grid-cols-[minmax(0,68ch)_300px] lg:justify-between lg:gap-10">
          {/* Main editorial story + live discussion column */}
          <div className="mx-auto w-full max-w-[68ch] lg:mx-0">
            <nav aria-label="Breadcrumb" className="mb-5 border-b border-[var(--p-border-subtle)] pb-3">
              <ol className="m-0 flex list-none flex-wrap items-center gap-x-1.5 gap-y-1 p-0 text-xs text-[var(--p-ink-muted)]">
                {crumbs.map((crumb, i) => {
                  const last = i === crumbs.length - 1;
                  return (
                    <li key={`${crumb.name}-${i}`} className="flex items-center gap-1.5">
                      {i > 0 ? <span aria-hidden="true">›</span> : null}
                      {crumb.path ? (
                        <Link
                          prefetch={false}
                          href={crumb.path}
                          className={`underline-offset-2 hover:underline ${last ? 'font-semibold text-[var(--p-primary)]' : 'text-[var(--p-ink-muted)]'}`}
                        >
                          {crumb.name}
                        </Link>
                      ) : (
                        <span className={last ? 'font-semibold text-[var(--p-ink-sec)]' : undefined}>{crumb.name}</span>
                      )}
                    </li>
                  );
                })}
              </ol>
            </nav>

            <StoryArticle
              story={story}
              brief={brief}
              timeline={timeline}
              sources={sources}
              writing={false}
              failed={false}
              paper={paper}
              size={hydrated ? size : undefined}
              now={now}
              headingLevel={1}
              thumbnailsNearScreen
            />

            <PublicStoryDiscussion
              story={story}
              initialComments={comments}
              conversationStarters={conversationStarters}
              town={town}
              stateCode={stateCode}
              now={now}
              appPath={appPath}
              authenticatedUserId={activeUserId}
              handoffAction={handoffAction}
              onClearHandoff={() => setHandoffAction(null)}
              onRequireAuth={handleRequireAuth}
              composerRef={composerRef}
              draft={draft}
              setDraft={setDraft}
              usePenName={usePenName}
              setUsePenName={setUsePenName}
              replyTarget={replyTarget}
              setReplyTarget={setReplyTarget}
              engaged={engaged}
              onEngaged={() => setEngaged(true)}
            />

            {/* Mobile-only related stories & quiet Pantopus card */}
            <div className="mt-8 space-y-5 lg:hidden">
              <RelatedStoriesCard town={town} stories={relatedStories} hubPath={hubPath} now={now} compact />
              {pantopusCard}
            </div>
          </div>

          {/* Desktop sticky editorial right rail */}
          <aside className="hidden lg:block" aria-label="More local news">
            <div className="sticky top-16 space-y-5">
              <RelatedStoriesCard town={town} stories={relatedStories} hubPath={hubPath} now={now} />
              {pantopusCard}
            </div>
          </aside>
        </div>
      </main>

      {/* Mobile sticky bottom reply bar (logged-out visitors only) */}
      {!activeUserId && story.post_id ? (
        <div
          className="fixed inset-x-0 bottom-0 z-30 border-t border-[var(--p-border)] bg-[var(--p-surface)]/95 px-4 py-2.5 shadow-lg backdrop-blur-md lg:hidden"
          data-testid="publicMobileReplyBar"
        >
          <form onSubmit={handleMobileBarSubmit} className="mx-auto flex max-w-[68ch] items-center gap-2">
            <label htmlFor={`mobile-reply-${story.id}`} className="sr-only">
              Reply to {town} locals
            </label>
            <input
              id={`mobile-reply-${story.id}`}
              type="text"
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              placeholder={`Reply to ${town} locals…`}
              className="h-10 min-w-0 flex-1 rounded-full border border-[var(--p-border)] bg-[var(--p-surface-raised)] px-3.5 text-sm text-[var(--p-ink)] placeholder:text-[var(--p-ink-muted)] focus:border-[var(--p-primary)] focus:outline-none"
            />
            <button
              type="submit"
              aria-label="Post reply"
              className="inline-flex h-10 flex-shrink-0 items-center gap-1.5 rounded-full bg-[var(--p-primary-fill)] px-4 text-xs font-bold text-white transition hover:opacity-90"
            >
              <Send className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Post</span>
            </button>
          </form>
        </div>
      ) : null}

      {/* Lightweight 1-tap inline auth sheet */}
      {authSheetOpen ? (
        <PublicInlineAuthSheet
          open={authSheetOpen}
          town={town}
          returnPath={returnPath}
          pendingAction={pendingAction}
          onUpdatePendingAction={setPendingAction}
          onClose={() => setAuthSheetOpen(false)}
          onAuthenticated={handleAuthenticated}
          onVerificationSent={setAwaitingEmail}
        />
      ) : null}
    </div>
  );
}
