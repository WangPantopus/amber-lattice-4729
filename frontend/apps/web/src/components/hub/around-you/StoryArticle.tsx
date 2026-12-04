'use client';

// A story's page in the Story Reader (Around you Magazine, 2026-12-02), on the reader's paper: hero, topic and times,
// headline, dek and rights badge, then the Pantopus Brief (In 15 Seconds, key facts, the living timeline, the body
// with its [n] citations, the action card) and always the sources. A brief still being written shows a shimmer while
// the sources can already be opened; one that failed says so and leaves the original reporting. Shared by the app's
// reader and the public /news page.
import dynamic from 'next/dynamic';
import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { CalendarPlus, Check, ExternalLink, MapPin, Maximize2, MoreHorizontal, Navigation } from 'lucide-react';
import type {
  SourceFeedbackReason, StoryActionItem, StoryBrief, StoryCard, StorySource, StoryTimelineEntry,
} from '@pantopus/api';
import { dayLabel, publishedLabel, readTimeLabel, shortAgo, whenLabel } from '@/lib/aroundYou';
import ProfileMenu from '@/components/profile/public/ProfileMenu';
import { safeHttpUrl } from '@/lib/safeHttpUrl';
import StoryHero, { directionsUrl, storyMasthead, type HeroView } from './StoryHero';
import type { LightboxPhoto } from './StoryLightbox';
import { usePictureFailed } from './StoryPicture';
import { addedToCalendar, downloadIcs, rememberAdded } from './calendar';
import type { Paper } from './readerSettings';

const StoryLightbox = dynamic(() => import('./StoryLightbox'), { ssr: false, loading: () => null });

const ACCESS: Record<string, { label: string; className: string }> = {
  official: { label: 'Official · Free', className: 'bg-[var(--p-emerald-tint)] text-[var(--p-emerald)] font-bold' },
  free: { label: 'Free', className: 'bg-[var(--p-primary-tint)] text-[var(--p-primary)] font-bold' },
  subscription: { label: 'Subscription', className: 'bg-[var(--p-surface-sunken)] text-[var(--p-ink-sec)] font-semibold' },
};

export function AccessBadge({ access }: { access: string }) {
  const badge = ACCESS[access] ?? ACCESS.free;
  return <span className={`rounded-full px-2 py-0.5 text-[10px] ${badge.className}`}>{badge.label}</span>;
}

/** The id of a source card, for its [n] to find it. */
export const sourceAnchor = (storyId: string, index: number) => `aym-src-${storyId}-${index}`;

/** A paragraph with its [n] citations as buttons that bring the source card into view and flash it. */
function Cited({ text, storyId, sources }: { text: string; storyId: string; sources: StorySource[] }) {
  const parts: ReactNode[] = [];
  const pattern = /\[(\d+)\]/g;
  let last = 0;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text))) {
    if (match.index > last) parts.push(text.slice(last, match.index));
    const n = Number(match[1]);
    const source = sources.find((entry) => entry.citation_index === n);
    parts.push(source ? (
      <button
        key={`${match.index}-${n}`}
        type="button"
        onClick={() => {
          const card = document.getElementById(sourceAnchor(storyId, n));
          if (!card) return;
          const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
          card.scrollIntoView({ behavior: still ? 'auto' : 'smooth', block: 'center' });
          card.classList.remove('aym-cite-flash');
          // Restart the flash when the same source is cited twice in a row.
          void card.offsetWidth;
          card.classList.add('aym-cite-flash');
          window.setTimeout(() => card.classList.remove('aym-cite-flash'), 2400);
          card.querySelector<HTMLElement>('a')?.focus({ preventScroll: true });
        }}
        aria-label={`Source ${n}: ${source.outlet_name}`}
        className="mx-0.5 inline-flex -translate-y-[0.35em] items-center rounded bg-[var(--p-primary-tint-strong)] px-1 align-baseline text-[0.62em] font-bold leading-[1.5] text-[var(--p-primary)] hover:underline"
      >
        [{n}]
      </button>
    ) : match[0]);
    last = match.index + match[0].length;
  }
  if (last < text.length) parts.push(text.slice(last));
  return <>{parts}</>;
}

/**
 * A date the server can draw exactly as the browser will before the page knows its clock ("Dec 2", in UTC), so a page
 * drawn on the server (the public /news pages) hydrates as drawn; the reader's own time follows once it does.
 */
const fixedDay = (at: Date) => at.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });

/** "Today, 8:15 AM", "Yesterday", "Nov 18": a timeline step's time. */
function stepTime(iso: string, now: number | null): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return '';
  if (now === null) return fixedDay(at);
  const day = dayLabel(iso, now);
  if (day === 'Today') return `Today, ${at.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}`;
  if (day === 'Yesterday') return 'Yesterday';
  return at.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

function Timeline({ entries, now, storyId, sources }: {
  entries: StoryTimelineEntry[];
  now: number | null;
  storyId: string;
  sources: StorySource[];
}) {
  const [open, setOpen] = useState(true);
  return (
    <section className="rounded-2xl border border-[var(--p-border)] bg-[var(--p-surface-raised)] p-4" aria-label="Living timeline">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        className="flex w-full items-center justify-between text-left"
      >
        <span className="flex items-center gap-2">
          <span className="h-2 w-2 rounded-full bg-[var(--p-primary)]" aria-hidden="true" />
          <span className="text-xs font-bold uppercase tracking-wider text-[var(--p-ink)]">Living Timeline · {entries.length} updates</span>
        </span>
        <span className="text-xs font-semibold text-[var(--p-primary)]">{open ? 'Hide' : 'Show'}</span>
      </button>
      {open ? (
        <ol className="mt-3 space-y-3 border-l-2 border-[var(--p-primary-tint-strong)] pl-3">
          {entries.map((entry, index) => {
            const latest = index === entries.length - 1;
            return (
              <li key={`${entry.at}-${index}`} className="relative">
                <span
                  className="absolute -left-[19px] top-1 h-2.5 w-2.5 rounded-full border-2 border-[var(--p-surface-raised)]"
                  style={{ background: latest ? 'var(--p-primary-fill)' : 'var(--p-border)' }}
                  aria-hidden="true"
                />
                <div className={`text-[11px] font-bold ${latest ? 'text-[var(--p-primary)]' : 'text-[var(--p-ink-muted)]'}`}>
                  {stepTime(entry.at, now)} · {entry.label}
                </div>
                <div className="mt-0.5 text-xs leading-relaxed text-[var(--p-ink-sec)]">
                  <Cited text={entry.summary} storyId={storyId} sources={sources} />
                </div>
              </li>
            );
          })}
        </ol>
      ) : null}
    </section>
  );
}

function ActionCard({ item, uid }: { item: StoryActionItem; uid: string }) {
  const [added, setAdded] = useState(false);
  // Links open only as http(s) web addresses (the server already strips others; this is the page's own check).
  const official = safeHttpUrl(item.url);
  useEffect(() => { setAdded(addedToCalendar().has(uid)); }, [uid]);
  const eyebrow = item.kind === 'hearing' ? 'Public hearing' : item.kind === 'deadline' ? 'Deadline' : item.kind === 'closure' ? 'Closure' : 'Upcoming event';
  return (
    <section
      className="aym-action rounded-2xl border border-[var(--p-border)] bg-[var(--p-emerald-tint)] p-4"
      aria-label={eyebrow}
    >
      <div className="min-w-0 flex-1">
        <div className="text-[11px] font-extrabold uppercase tracking-wider text-[var(--p-emerald)]">{eyebrow}</div>
        <div className="mt-0.5 text-sm font-bold text-[var(--p-ink)]">{item.title}</div>
        <div className="mt-0.5 text-xs text-[var(--p-ink-sec)]">
          {[whenLabel(item), item.place_label, item.detail].filter(Boolean).join(' · ')}
        </div>
      </div>
      <div className="flex flex-shrink-0 flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => { downloadIcs(item, uid); rememberAdded(uid); setAdded(true); }}
          className={`inline-flex h-9 items-center gap-1.5 rounded-xl px-3 text-xs font-bold transition ${
            added ? 'border border-[var(--p-emerald)] bg-[var(--p-surface)] text-[var(--p-emerald)]' : 'bg-[var(--p-emerald-fill)] text-white hover:opacity-90'
          }`}
          data-testid="storyAddToCalendar"
        >
          {added ? <Check className="h-3.5 w-3.5" aria-hidden="true" /> : <CalendarPlus className="h-3.5 w-3.5" aria-hidden="true" />}
          {added ? 'Added to Calendar' : 'Add to Calendar'}
        </button>
        {official ? (
          <a
            href={official}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex h-9 items-center gap-1 rounded-xl border border-[var(--p-border)] bg-[var(--p-surface)] px-3 text-xs font-bold text-[var(--p-ink)] hover:bg-[var(--p-surface-raised)]"
          >
            Official site <ExternalLink className="h-3 w-3" aria-hidden="true" />
          </a>
        ) : null}
      </div>
    </section>
  );
}

const FEEDBACK: { reason: SourceFeedbackReason; label: string }[] = [
  { reason: 'not_local', label: 'Not local' },
  { reason: 'low_quality', label: 'Low quality' },
  { reason: 'broken_link', label: 'Broken link' },
];

function SourceMenu({ source, onFeedback }: {
  source: StorySource;
  onFeedback: (source: StorySource, reason: SourceFeedbackReason) => Promise<boolean>;
}) {
  const [sent, setSent] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  // The app's small menu (arrow keys; Escape, Tab, a choice or a click elsewhere close it and give the focus back to ⋯).
  // Once a reason is sent the button rests (✓); the focus moves to the source's own link rather than being lost.
  const send = (reason: SourceFeedbackReason) => {
    void onFeedback(source, reason).then((ok) => {
      if (!ok) return;
      if (ref.current?.contains(document.activeElement)) {
        ref.current.closest('li')?.querySelector<HTMLElement>('a[href]')?.focus({ preventScroll: true });
      }
      setSent(true);
    });
  };
  return (
    <div ref={ref} className="flex-shrink-0">
      <ProfileMenu
        ariaLabel={sent ? `Thanks, ${source.outlet_name} was reported` : `More about ${source.outlet_name}`}
        menuLabel="Tell us about this source"
        disabled={sent}
        trigger={sent ? <Check className="h-4 w-4" aria-hidden="true" /> : <MoreHorizontal className="h-4 w-4" aria-hidden="true" />}
        triggerClassName="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--p-ink-muted)] hover:bg-[var(--p-surface-sunken)] disabled:opacity-50"
        items={FEEDBACK.map((item) => ({ key: item.reason, label: item.label, onSelect: () => send(item.reason) }))}
      />
    </div>
  );
}

/**
 * A source card's thumbnail: the outlet's own preview, from the outlet's own address (never a copy). One that can't
 * load leaves its place empty, so the card keeps its size and shows no broken picture.
 */
function SourceThumb({ src, eager = false }: { src: string; eager?: boolean }) {
  const { failed, onError, ref } = usePictureFailed(src);
  if (failed) return <span className="block h-11 w-11 flex-shrink-0" aria-hidden="true" data-testid="sourceThumbGone" />;
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      ref={ref}
      src={src}
      alt=""
      className="h-11 w-11 flex-shrink-0 rounded-lg object-cover"
      loading={eager ? 'eager' : 'lazy'}
      decoding="async"
      referrerPolicy="no-referrer"
      onError={onError}
    />
  );
}

/**
 * A source card's thumbnail on a public page: asked for only when the card comes near the screen, so a phone doesn't
 * spend its data on an outlet's full-size picture for a 44 px box nobody scrolled to (2026-12-03). Until then the box
 * keeps its place.
 */
function NearScreenThumb({ src }: { src: string }) {
  const box = useRef<HTMLSpanElement>(null);
  const [near, setNear] = useState(false);
  useEffect(() => {
    const element = box.current;
    if (near || !element) return undefined;
    if (typeof IntersectionObserver === 'undefined') {
      setNear(true);
      return undefined;
    }
    const watch = new IntersectionObserver((entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return;
      setNear(true);
      watch.disconnect();
    }, { rootMargin: '200px 0px' });
    watch.observe(element);
    return () => watch.disconnect();
  }, [near]);
  if (!near) return <span ref={box} className="block h-11 w-11 flex-shrink-0 rounded-lg" aria-hidden="true" />;
  // Near the screen it is asked for at once (its own lazy margin would hold it back again).
  return <SourceThumb src={src} eager />;
}

function Sources({ storyId, sources, now, onFeedback, thumbnailsNearScreen = false }: {
  storyId: string;
  sources: StorySource[];
  now: number | null;
  onFeedback?: (source: StorySource, reason: SourceFeedbackReason) => Promise<boolean>;
  /** A public page: thumbnails load only when their card nears the screen. */
  thumbnailsNearScreen?: boolean;
}) {
  return (
    <section className="border-t border-[var(--p-border)] pt-4" aria-labelledby={`aym-sources-${storyId}`}>
      <div className="aym-split-head mb-2.5">
        <h2 id={`aym-sources-${storyId}`} className="m-0 text-xs font-extrabold uppercase tracking-wider text-[var(--p-ink-sec)]">
          Sources &amp; Further Reading ({sources.length})
        </h2>
        <span className="text-[11px] text-[var(--p-ink-muted)]">Opens the original reporting</span>
      </div>
      <ul className="space-y-2">
        {sources.map((source) => {
          // Only an http(s) address opens or loads; without one the card stays, as text, with no picture.
          const href = safeHttpUrl(source.original_url);
          const thumb = safeHttpUrl(source.thumbnail_url);
          const time = source.published_at
            ? (now !== null ? shortAgo(source.published_at, now) : fixedDay(new Date(source.published_at)))
            : null;
          return (
            <li
              key={source.id}
              id={sourceAnchor(storyId, source.citation_index)}
              className="flex items-center gap-2 rounded-xl border border-[var(--p-border)] bg-[var(--p-surface-raised)] p-3 transition"
            >
              <a
                href={href ?? undefined}
                target="_blank"
                rel="noopener noreferrer"
                className="flex min-w-0 flex-1 items-center gap-3 rounded-lg focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--p-primary)]"
                aria-label={`${source.outlet_name}: ${source.original_title}. Opens at ${source.outlet_domain ?? source.outlet_name} in a new tab`}
              >
                <span className="flex h-6 w-7 flex-shrink-0 items-center justify-center rounded-lg bg-[var(--p-primary-tint-strong)] text-[11px] font-bold text-[var(--p-primary)]">
                  [{source.citation_index}]
                </span>
                <span className="min-w-0 flex-1">
                  <span className="mb-0.5 flex flex-wrap items-center gap-1.5">
                    <span className="text-xs font-bold text-[var(--p-ink)]">{source.outlet_name}</span>
                    <AccessBadge access={source.access} />
                    {time ? <span className="text-[11px] text-[var(--p-ink-muted)]">· {time}</span> : null}
                  </span>
                  <span className="block truncate text-xs text-[var(--p-ink-sec)]">{source.original_title}</span>
                </span>
                {thumb && thumbnailsNearScreen ? <NearScreenThumb src={thumb} /> : thumb ? <SourceThumb src={thumb} /> : null}
                <ExternalLink className="h-3.5 w-3.5 flex-shrink-0 text-[var(--p-primary)]" aria-hidden="true" />
              </a>
              {onFeedback ? <SourceMenu source={source} onFeedback={onFeedback} /> : null}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** The headline's size: the design's 24–30 px, smaller for the long headlines some sources write. */
function headlineSize(headline: string): string {
  if (headline.length > 110) return 'text-xl sm:text-2xl';
  if (headline.length > 70) return 'text-2xl sm:text-[26px]';
  return 'text-2xl sm:text-[30px]';
}

export interface StoryArticleProps {
  story: StoryCard;
  brief: StoryBrief | null;
  timeline: StoryTimelineEntry[];
  sources: StorySource[];
  /** The brief is being written (pending, generating, or read again while waiting). */
  writing: boolean;
  /** The brief could not be written: the sources stand alone. */
  failed: boolean;
  paper: Paper;
  /**
   * The body text's size (the Aa setting). Left out on a page drawn on the server until it loads: the page's early
   * script has already set the size this browser kept, so nothing moves when the page comes alive.
   */
  size?: number;
  now: number | null;
  /** How far, from the card it was opened from. */
  distanceLabel?: string | null;
  /** Under the rights badge (a sensitive story's "Mute Crime & safety"). */
  badgeAction?: ReactNode;
  onSourceFeedback?: (source: StorySource, reason: SourceFeedbackReason) => Promise<boolean>;
  /** Shown while waiting longer than the server holds, with a way to ask again. */
  onRetryBrief?: () => void;
  /** The heading level of the headline (1 on its own page). */
  headingLevel?: 1 | 2;
  /** A public page: source thumbnails load only when their card nears the screen. */
  thumbnailsNearScreen?: boolean;
}

/** Mid-article editorial photo figure (photo #2 when a story carries multiple outlet photos). */
function InlinePhotoFigure({
  item,
  onOpen,
}: {
  item: LightboxPhoto;
  onOpen: () => void;
}) {
  const { failed, onError, ref } = usePictureFailed(item.url);
  if (failed) return null;
  const href = safeHttpUrl(item.link);
  const credit = `${item.credit}${item.license ? ` · ${item.license}` : ''}`;
  return (
    <figure className="m-0 overflow-hidden rounded-2xl border border-[var(--p-border)] bg-[var(--p-surface-raised)]" data-testid="storyInlineFigure">
      <button
        type="button"
        onClick={onOpen}
        aria-label="Expand story photo"
        className="group relative block h-52 w-full cursor-zoom-in overflow-hidden bg-[var(--p-surface-sunken)] focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--p-primary)] sm:h-64"
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={item.url}
          alt=""
          aria-hidden="true"
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          className="absolute inset-0 h-full w-full scale-110 object-cover opacity-50 blur-2xl"
        />
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          ref={ref}
          src={item.url}
          alt={item.alt}
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          onError={onError}
          className="relative h-full w-full object-contain"
        />
        <span className="pointer-events-none absolute right-2.5 top-2.5 inline-flex items-center gap-1 rounded-full bg-slate-900/70 px-2.5 py-1 text-[10px] font-semibold text-white opacity-85 backdrop-blur-sm transition group-hover:opacity-100">
          <Maximize2 className="h-3 w-3" aria-hidden="true" />
          <span className="hidden sm:inline">Expand</span>
        </span>
      </button>
      <figcaption className="border-t border-[var(--p-border-subtle)] px-3.5 py-2.5 text-[11px] leading-relaxed text-[var(--p-ink-sec)]">
        {item.alt ? <div className="font-medium text-[var(--p-ink)]">{item.alt}</div> : null}
        <div className="mt-0.5 text-[var(--p-ink-muted)]">
          {href ? (
            <a
              href={href}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 underline-offset-2 hover:underline"
            >
              {credit}
              <ExternalLink className="h-3 w-3 flex-shrink-0" aria-hidden="true" />
            </a>
          ) : credit}
        </div>
      </figcaption>
    </figure>
  );
}

/** Compact inline location strip when a mapped story leads with outlet photography. */
function InlineLocationStrip({
  mapHero,
  distanceLabel,
  onShowMap,
}: {
  mapHero: Extract<StoryCard['hero'], { kind: 'map' }>;
  distanceLabel: string | null;
  onShowMap: () => void;
}) {
  const distance = distanceLabel ?? mapHero.distance_label ?? null;
  const sub = [mapHero.corridor_label, distance].filter(Boolean).join(' · ');
  const directions = directionsUrl(mapHero.lat, mapHero.lng);
  return (
    <div
      className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-[var(--p-border)] bg-[var(--p-surface-raised)] px-3.5 py-2.5"
      data-testid="storyInlineLocation"
    >
      <div className="flex min-w-0 items-center gap-2.5">
        <span className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-lg bg-[var(--p-primary-tint)] text-[var(--p-primary)]" aria-hidden="true">
          <MapPin className="h-4 w-4" />
        </span>
        <div className="min-w-0">
          <div className="truncate text-xs font-bold text-[var(--p-ink)]">{mapHero.label}</div>
          {sub ? <div className="truncate text-[11px] text-[var(--p-ink-muted)]">{sub}</div> : null}
        </div>
      </div>
      <div className="flex flex-shrink-0 items-center gap-1.5">
        <button
          type="button"
          onClick={onShowMap}
          className="inline-flex h-8 items-center gap-1 rounded-lg border border-[var(--p-border)] bg-[var(--p-surface)] px-2.5 text-[11px] font-bold text-[var(--p-primary)] transition hover:bg-[var(--p-primary-tint)]"
        >
          View map
        </button>
        <a
          href={directions}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={`Directions to ${mapHero.label}, opens in a new tab`}
          className="inline-flex h-8 items-center gap-1 rounded-lg border border-[var(--p-border)] bg-[var(--p-surface)] px-2.5 text-[11px] font-semibold text-[var(--p-ink-sec)] transition hover:bg-[var(--p-surface-sunken)]"
        >
          <Navigation className="h-3 w-3" aria-hidden="true" /> Directions
        </a>
      </div>
    </div>
  );
}

export default function StoryArticle({
  story, brief, timeline, sources, writing, failed, paper, size, now, distanceLabel = null, badgeAction,
  onSourceFeedback, onRetryBrief, headingLevel = 1, thumbnailsNearScreen = false,
}: StoryArticleProps) {
  const Heading = headingLevel === 1 ? 'h1' : 'h2';
  const heroWrapRef = useRef<HTMLDivElement>(null);
  const [heroView, setHeroView] = useState<HeroView>(story.hero.kind === 'licensed_media' ? 'photos' : 'context');
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);

  useEffect(() => {
    setHeroView(story.hero.kind === 'licensed_media' ? 'photos' : 'context');
    setLightboxIndex(null);
  }, [story.id, story.hero.kind]);

  const galleryPhotos = useMemo<LightboxPhoto[]>(() => {
    if (story.hero.kind !== 'licensed_media') return [];
    return story.hero.items.flatMap((item) => {
      const url = safeHttpUrl(item.url);
      return url ? [{ url, alt: item.alt, credit: item.credit, license: item.license, link: safeHttpUrl(item.link) }] : [];
    });
  }, [story.hero]);

  // The hero counts its photos in the story's own list; the gallery leaves out any whose address isn't a web address.
  // The tapped photo is found by its address, so the gallery opens on that photo, not on its neighbour.
  const openHeroPhoto = (heroIndex: number) => {
    const tapped = story.hero.kind === 'licensed_media' ? safeHttpUrl(story.hero.items[heroIndex]?.url) : null;
    const at = tapped ? galleryPhotos.findIndex((photo) => photo.url === tapped) : -1;
    setLightboxIndex(at >= 0 ? at : 0);
  };

  const inlinePhoto = galleryPhotos.length >= 2 ? galleryPhotos[1] : null;
  const mapContext = story.hero.kind === 'licensed_media' && story.context_hero?.kind === 'map'
    ? story.context_hero
    : null;

  const readTime = readTimeLabel(story, brief?.read_minutes ?? null);
  // Before the page knows its clock (a page drawn on the server), the days are fixed ("Dec 2", UTC), so the server's
  // HTML carries the dates and hydrates as drawn; then they read in the reader's own time ("3:48 PM", "18m ago").
  const validDate = (iso: string) => Number.isFinite(Date.parse(iso));
  const published = validDate(story.published_at)
    ? (now !== null ? publishedLabel(story.published_at, now) : `Published ${fixedDay(new Date(story.published_at))}`)
    : null;
  const updatedMs = Date.parse(story.updated_at) - Date.parse(story.published_at);
  const updated = updatedMs > 5 * 60_000
    ? `Updated ${now !== null ? shortAgo(story.updated_at, now) : fixedDay(new Date(story.updated_at))}`
    : null;
  const sensitive = story.is_sensitive;
  const action = brief?.action_item ?? story.action_item;

  const jumpToMap = () => {
    setHeroView('context');
    const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    heroWrapRef.current?.scrollIntoView({ behavior: still ? 'auto' : 'smooth', block: 'nearest' });
  };

  return (
    // The article lays out by its own width (CSS container queries in aroundYou.css), so a page drawn on the server is
    // already laid out as the browser will keep it.
    <div
      className="aym-article mx-auto max-w-[68ch] space-y-5"
      style={size ? ({ '--aym-size': `${size}px` } as React.CSSProperties) : undefined}
      data-testid="storyArticle"
    >
      <div ref={heroWrapRef}>
        <StoryHero
          hero={story.hero}
          contextHero={story.context_hero ?? null}
          videos={story.videos ?? []}
          paper={paper}
          distanceLabel={distanceLabel}
          headline={story.headline}
          masthead={story.hero.kind === 'licensed_media' ? storyMasthead(story, sources) : null}
          activeView={heroView}
          onActiveViewChange={setHeroView}
          onOpenLightbox={galleryPhotos.length ? openHeroPhoto : undefined}
        />
      </div>

      <header>
        <div className="mb-2 flex flex-wrap items-center gap-2 text-xs font-semibold">
          <span className={`rounded-full px-2.5 py-0.5 ${
            sensitive ? 'bg-[var(--p-amber-tint)] text-[var(--p-amber)]' : 'bg-[var(--p-primary-tint)] text-[var(--p-primary)]'
          }`}>
            {story.topic_label}
          </span>
          {readTime ? <span className="text-[var(--p-ink-muted)]">{readTime}</span> : null}
          {published ? (
            <>
              <span className="text-[var(--p-ink-muted)]" aria-hidden="true">·</span>
              <time dateTime={story.published_at} className="text-[var(--p-ink-sec)]">{published}</time>
            </>
          ) : null}
          {updated ? (
            <>
              <span className="text-[var(--p-ink-muted)]" aria-hidden="true">·</span>
              <time dateTime={story.updated_at} className="text-[var(--p-primary)]">{updated}</time>
            </>
          ) : null}
        </div>
        {/* tabIndex -1: the reader moves the focus here when it changes story, so a screen reader reads the new one. */}
        <Heading
          id={`aym-headline-${story.id}`}
          tabIndex={-1}
          className={`aym-serif m-0 mb-2.5 font-bold leading-tight text-[var(--p-ink)] outline-none ${headlineSize(story.headline)}`}
        >
          {story.headline}
        </Heading>
        {story.dek ? <p className="m-0 mb-3 text-[15px] leading-relaxed text-[var(--p-ink-sec)]">{story.dek}</p> : null}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--p-border-subtle)] pt-2.5 text-xs text-[var(--p-ink-muted)]">
          <span data-testid="storyRightsBadge">{story.rights_badge}</span>
          {badgeAction}
        </div>
      </header>

      {mapContext && heroView !== 'context' ? (
        <InlineLocationStrip mapHero={mapContext} distanceLabel={distanceLabel} onShowMap={jumpToMap} />
      ) : null}

      {writing ? (
        <section className="space-y-3 rounded-2xl border border-[var(--p-brief-border)] bg-[var(--p-brief-box)] p-4" role="status" aria-live="polite" data-testid="storyBriefPending">
          <div className="flex items-center gap-2 text-xs font-bold text-[var(--p-primary)]">
            <span className="inline-block h-2 w-2 animate-pulse rounded-full bg-[var(--p-primary)]" aria-hidden="true" />
            Compiling Pantopus Brief from {story.source_count} local {story.source_count === 1 ? 'source' : 'sources'}…
          </div>
          <div className="aym-shimmer h-3.5 w-11/12 rounded" aria-hidden="true" />
          <div className="aym-shimmer h-3.5 w-9/12 rounded" aria-hidden="true" />
          <div className="aym-shimmer h-3.5 w-10/12 rounded" aria-hidden="true" />
          <p className="m-0 text-[11px] text-[var(--p-ink-sec)]">The source links below are ready to open now.</p>
        </section>
      ) : null}

      {failed ? (
        <section className="rounded-2xl border border-[var(--p-border)] bg-[var(--p-surface-raised)] p-4 text-sm text-[var(--p-ink-sec)]" role="status" data-testid="storyBriefFailed">
          This brief isn’t ready. The original reporting is below.
          {onRetryBrief ? (
            <button type="button" onClick={onRetryBrief} className="ml-1 font-semibold text-[var(--p-primary)] hover:underline">
              Try again
            </button>
          ) : null}
        </section>
      ) : null}

      {brief ? (
        <>
          {brief.in_15_seconds.length ? (
            <section className="rounded-2xl border border-[var(--p-brief-border)] bg-[var(--p-brief-box)] p-4" aria-labelledby={`aym-15-${story.id}`}>
              <h2 id={`aym-15-${story.id}`} className="m-0 mb-2.5 text-[11px] font-extrabold uppercase tracking-widest text-[var(--p-primary)]">In 15 Seconds</h2>
              <ul className="aym-15-text m-0 list-disc space-y-2 pl-4 leading-relaxed text-[var(--p-ink-strong)]">
                {brief.in_15_seconds.map((line) => <li key={line}><Cited text={line} storyId={story.id} sources={sources} /></li>)}
              </ul>
            </section>
          ) : null}

          {brief.key_facts.length ? (
            <section aria-label="Key facts">
              <dl
                className="aym-facts m-0"
                style={{
                  '--aym-facts-narrow': Math.min(2, brief.key_facts.length),
                  '--aym-facts-wide': Math.min(4, brief.key_facts.length),
                } as React.CSSProperties}
              >
                {brief.key_facts.map((fact) => (
                  <div key={fact.label} className="rounded-xl border border-[var(--p-border)] bg-[var(--p-surface-raised)] p-2.5">
                    <dt className="mb-0.5 text-[10px] font-bold uppercase tracking-wider text-[var(--p-ink-muted)]">{fact.label}</dt>
                    <dd className="m-0 text-xs font-bold text-[var(--p-ink)]">{fact.value}</dd>
                  </div>
                ))}
              </dl>
            </section>
          ) : null}

          {timeline.length >= 2 ? <Timeline entries={timeline} now={now} storyId={story.id} sources={sources} /> : null}

          <div className="space-y-5">
            {brief.sections.map((section, index) => (
              <Fragment key={`${section.heading}-${index}`}>
                <section className="space-y-3">
                  <h2 className="aym-serif m-0 text-lg font-bold text-[var(--p-ink)]">{section.heading}</h2>
                  {section.paragraphs.map((paragraph, at) => (
                    <p key={at} className="aym-body-text m-0 leading-[1.7] text-[var(--p-ink-strong)]">
                      <Cited text={paragraph} storyId={story.id} sources={sources} />
                    </p>
                  ))}
                </section>
                {index === 0 && inlinePhoto && brief.sections.length >= 2 ? (
                  <InlinePhotoFigure item={inlinePhoto} onOpen={() => setLightboxIndex(1)} />
                ) : null}
              </Fragment>
            ))}
          </div>
        </>
      ) : null}

      {action ? <ActionCard item={action} uid={`${story.id}-action`} /> : null}

      {sources.length ? (
        <Sources
          storyId={story.id}
          sources={sources}
          now={now}
          onFeedback={onSourceFeedback}
          thumbnailsNearScreen={thumbnailsNearScreen}
        />
      ) : null}

      {lightboxIndex !== null && galleryPhotos.length > 0 ? (
        <StoryLightbox
          items={galleryPhotos}
          initialIndex={lightboxIndex}
          onClose={() => setLightboxIndex(null)}
        />
      ) : null}
    </div>
  );
}
