'use client';

// A story's public page (Around you Magazine, founder 2026-12-02): pantopus.com/news/<state>/<city>/<slug>, and
// /posts/<id> for the story's post. The app's Story Reader for anyone, signed in or not: the same article on the same
// paper (Light, Warm Sepia or Dark Ink, and the text size, from the Aa band), drawn on the server for search engines,
// under the breadcrumb of its place. Under the article, the reactions' counts and a way into Pantopus, where the
// replies are: no reply thread here. Times that depend on the clock appear once the page is in the browser.
import dynamic from 'next/dynamic';
import Image from 'next/image';
import Link from 'next/link';
import { useRef, useState } from 'react';
import { Share2 } from 'lucide-react';
import type { StoryBrief, StoryCard, StorySource, StoryTimelineEntry } from '@pantopus/api';
import { postReactionName, shownPostReactions } from '@pantopus/ui-utils';
import { PantopusMark } from '@/components/brand/PantopusMark';
import JustInstalledHint from '@/components/public-share/JustInstalledHint';
import OpenInAppButton from '@/components/public-share/OpenInAppButton';
import StoreLink from '@/components/public-share/StoreLink';
import { toast } from '@/components/ui/toast-store';
import { useHydrated } from '@/hooks/useHydrated';
import StoryArticle from './StoryArticle';
import { useReaderSettings } from './readerSettings';
import './aroundYou.css';

// The Aa band is the app reader's own. It loads with its first use, so this page carries none of the reader's
// conversation code until then.
const loadReader = () => import('./StoryReader');
const ReaderControls = dynamic(() => loadReader().then((reader) => reader.ReaderControls), { ssr: false, loading: () => null });

/** The article's column (68ch of body text, with the page's side padding), which the top bar lines up with. */
const COLUMN = 'mx-auto max-w-[calc(68ch+2.5rem)] px-5 sm:max-w-[calc(68ch+4rem)] sm:px-8';

/** A breadcrumb step; `path` is null for a place without its own page yet. */
export interface PublicStoryCrumb {
  name: string;
  path: string | null;
}

export interface PublicStoryReaderProps {
  /** The story from the public answer (its post carries counts only), with its brief, timeline and sources. */
  story: StoryCard;
  brief: StoryBrief;
  timeline: StoryTimelineEntry[];
  sources: StorySource[];
  /** Home › News › <State> › <Town>. */
  crumbs: PublicStoryCrumb[];
  /** The story's canonical page, which Share hands out. */
  canonicalUrl: string;
  /** The in-app Story Reader's path (/app/today/around/<id>): "Open in Pantopus" on a computer opens it on the web. */
  appPath: string;
  /**
   * The story's post (/posts/<id>), its app link and its shared link: on a phone "Open in Pantopus" opens the post by
   * the link the store apps already claim (an older app shows the post, a newer one the Story Reader).
   */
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

export default function PublicStoryReader({
  story, brief, timeline, sources, crumbs, canonicalUrl, appPath, postPath, postAppUrl, postShareUrl, appStoreUrl, playStoreUrl,
}: PublicStoryReaderProps) {
  const { paper, attribute, size } = useReaderSettings();
  const hydrated = useHydrated();
  const now = hydrated ? Date.now() : null;
  const phone = hydrated ? phoneOf() : null;
  const [controlsOpen, setControlsOpen] = useState(false);
  const aaRef = useRef<HTMLButtonElement>(null);

  const town = story.place_label.split(',')[0].trim() || story.place_label;
  const post = story.post;
  const replies = Math.max(0, post?.comment_count ?? 0);
  const palette = story.reaction_palette.length ? story.reaction_palette : [{ emoji: '👍', label: 'Helpful' }];
  // The public answer's post carries counts only. Each emoji's count shows when it says them (`reactions`); otherwise
  // only how many reacted in all, never put on one emoji.
  const perEmoji = Array.isArray(post?.reactions);
  const counts = new Map(post && perEmoji ? shownPostReactions(post).map((entry) => [entry.reaction, entry.count]) : []);
  const total = perEmoji ? 0 : Math.max(0, post?.like_count ?? 0);
  // Other emoji people picked on the post in Pulse show with their counts after the palette; a sensitive story shows
  // only its own quieter set, as in the app.
  const others = story.is_sensitive ? [] : [...counts.entries()].filter(([emoji]) => !palette.some((entry) => entry.emoji === emoji));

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

  const openClass = 'inline-flex h-10 flex-shrink-0 items-center justify-center rounded-xl bg-[var(--p-primary-fill)] px-4 text-sm font-bold text-white transition hover:opacity-90 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--p-primary)]';
  const badge = (name: 'appstore' | 'playstore') => `/landing/badge-${name}${paper === 'dark' ? '-dark' : ''}.svg`;

  return (
    <div className="aym-paper aym-reader min-h-screen" data-paper={attribute} data-layout="public" data-testid="publicStoryReader">
      <header className="sticky top-0 z-30 bg-[var(--p-surface)]">
        <div className="border-b border-[var(--p-border)]">
          <div className={`${COLUMN} flex items-center justify-between gap-2 py-2.5`}>
            <Link prefetch={false}
              href="/news"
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
            </div>
          </div>
        </div>
        {controlsOpen ? (
          // The app's band, centred over the article on a wide window: its own colour runs the full width.
          <div className="border-b border-[var(--p-border)] bg-[var(--p-surface-raised)]">
            <div className={`${COLUMN} [&>div]:border-b-0 [&>div]:px-0`}>
              <ReaderControls onClose={() => setControlsOpen(false)} trigger={aaRef} />
            </div>
          </div>
        ) : null}
      </header>

      <main className="px-5 pb-12 pt-5 sm:px-8">
        <nav aria-label="Breadcrumb" className="mx-auto mb-5 max-w-[68ch] border-b border-[var(--p-border-subtle)] pb-3">
          <ol className="m-0 flex list-none flex-wrap items-center gap-x-1.5 gap-y-1 p-0 text-xs text-[var(--p-ink-muted)]">
            {crumbs.map((crumb, i) => {
              const last = i === crumbs.length - 1;
              return (
                <li key={`${crumb.name}-${i}`} className="flex items-center gap-1.5">
                  {i > 0 ? <span aria-hidden="true">›</span> : null}
                  {crumb.path ? (
                    <Link prefetch={false}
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
          photoFromTablet
          thumbnailsNearScreen
        />

        <section
          className="mx-auto mt-6 max-w-[68ch] space-y-4 border-t border-[var(--p-border)] pt-4"
          aria-labelledby={`aym-public-locals-${story.id}`}
          data-testid="publicStoryLocals"
        >
          <div>
            <h2 id={`aym-public-locals-${story.id}`} className="m-0 text-sm font-bold text-[var(--p-ink)]">Locals talking ({replies})</h2>
            {story.is_sensitive ? <p className="m-0 text-[11px] text-[var(--p-ink-muted)]">Quieter reactions for sensitive local news</p> : null}
          </div>

          <ul className="m-0 flex list-none flex-wrap gap-2 p-0" aria-label="Reactions" data-testid="publicStoryReactions">
            {palette.map((entry) => {
              const count = counts.get(entry.emoji) ?? 0;
              return (
                <li
                  key={entry.emoji}
                  className="flex h-9 items-center gap-1.5 rounded-full border border-[var(--p-border)] bg-[var(--p-surface-raised)] px-3 text-xs font-semibold text-[var(--p-ink-strong)]"
                >
                  <span aria-hidden="true">{entry.emoji}</span>
                  <span>{entry.label}</span>
                  {count ? <span className="font-bold">{count}</span> : null}
                </li>
              );
            })}
            {others.map(([emoji, count]) => (
              <li
                key={emoji}
                className="flex h-9 items-center gap-1.5 rounded-full border border-[var(--p-border)] bg-[var(--p-surface-raised)] px-3 text-xs font-semibold text-[var(--p-ink-strong)]"
              >
                <span aria-hidden="true">{emoji}</span>
                <span className="sr-only">{postReactionName(emoji)}</span>
                <span className="font-bold">{count}</span>
              </li>
            ))}
            {total > 0 ? (
              <li className="flex h-9 items-center px-1 text-xs font-semibold text-[var(--p-ink-sec)]">
                {total} {total === 1 ? 'reaction' : 'reactions'}
              </li>
            ) : null}
          </ul>

          <div
            className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[var(--p-brief-border)] bg-[var(--p-primary-tint)] p-4"
            data-testid="publicStoryJoin"
          >
            <div className="min-w-[12rem] flex-1">
              <p className="m-0 text-sm font-bold text-[var(--p-ink)]">
                {replies > 0
                  ? `Join ${replies} ${replies === 1 ? 'local' : 'locals'} discussing this in ${town}`
                  : `Be the first local to talk about this in ${town}`}
              </p>
              <p className="m-0 mt-0.5 text-xs leading-relaxed text-[var(--p-ink-sec)]">
                See replies from people nearby, save local updates, and mute topics in Pantopus.
              </p>
            </div>
            {phone ? (
              // On a phone: the app opens at the story, or the store does after a moment, carrying the story.
              <OpenInAppButton
                appUrl={postAppUrl}
                linkHref={postShareUrl}
                fallbackUrl={phone === 'ios' ? appStoreUrl : playStoreUrl}
                copyPath={phone === 'ios' ? postPath : null}
                className={openClass}
              >
                Open in Pantopus
              </OpenInAppButton>
            ) : (
              // On a computer: the story in Pantopus on the web (signing in first when needed).
              <a href={appPath} rel="nofollow" className={openClass} data-testid="publicStoryOpen">
                Open in Pantopus
              </a>
            )}
          </div>

          {appStoreUrl || playStoreUrl ? (
            <div className="flex flex-wrap items-center gap-3">
              <span className="basis-full text-xs font-semibold text-[var(--p-ink-sec)] sm:basis-auto">Free on iPhone and Android:</span>
              {appStoreUrl ? (
                <StoreLink href={appStoreUrl} copyPath={phone === 'ios' ? postPath : null} className="inline-flex rounded-lg focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--p-primary)]">
                  <Image src={badge('appstore')} alt="Download on the App Store" width={120} height={40} />
                </StoreLink>
              ) : null}
              {playStoreUrl ? (
                <StoreLink href={playStoreUrl} className="inline-flex rounded-lg focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--p-primary)]">
                  <Image src={badge('playstore')} alt="Get it on Google Play" width={126} height={40} />
                </StoreLink>
              ) : null}
            </div>
          ) : null}
          {phone ? <div className="[&>p]:text-left"><JustInstalledHint what="this story" platform={phone} /></div> : null}
        </section>
      </main>
    </div>
  );
}
