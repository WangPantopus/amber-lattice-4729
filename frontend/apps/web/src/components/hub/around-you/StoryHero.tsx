'use client';

// The picture at the top of a story (Around you Magazine, 2026-12-02): a local map with how far it is, a civic figure,
// licensed or public-domain photos with their credit, or a typographic masthead. Never a grey box: a map whose tiles
// can't load draws its own plain map. Drawn on the reader's paper (`--p-*` tokens); magazine cards use the app's look.
import dynamic from 'next/dynamic';
import { useState } from 'react';
import { ChevronLeft, ChevronRight, Navigation, ZoomIn, ZoomOut } from 'lucide-react';
import type { StoryHero as Hero, StoryCard, StorySource } from '@pantopus/api';
import { MAP_PUBLIC_TOKEN } from '@/components/map/constants';
import { safeHttpUrl } from '@/lib/safeHttpUrl';
import type { Paper } from './readerSettings';

const StoryMap = dynamic(() => import('./StoryMap'), { ssr: false, loading: () => null });

const TONE = { primary: '#0369A1', amber: '#B45309', red: '#B91C1C' } as const;

type Masthead = Extract<Hero, { kind: 'typography' }>;

// Below the md breakpoint (768 px): the complement of Tailwind's `md:`, which every browser reads.
const PHONE = 'not all and (min-width: 768px)';
// A 1×1 clear GIF, written into the page: what a phone's <picture> picks instead of the photo, so nothing is fetched.
const NO_PICTURE = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';

const ACCENT: Record<string, { bg: string; fg: string; border: string }> = {
  amber: { bg: 'var(--p-amber-tint)', fg: 'var(--p-amber)', border: 'var(--p-amber-border)' },
  emerald: { bg: 'var(--p-emerald-tint)', fg: 'var(--p-emerald)', border: 'var(--p-border)' },
  primary: { bg: 'var(--p-primary-tint)', fg: 'var(--p-primary)', border: 'var(--p-brief-border)' },
  red: { bg: 'var(--p-red-tint)', fg: 'var(--p-red)', border: 'var(--p-red-border)' },
};

export function directionsUrl(lat: number, lng: number): string {
  return `https://www.google.com/maps/dir/?api=1&destination=${lat.toFixed(5)},${lng.toFixed(5)}`;
}

/**
 * A plain drawn map under the tiles, and in their place when they can't load (or there is no map key): a schematic
 * street grid with blocks and parks (never a real place's features), and the pin. The drawing is a picture, one per
 * paper (`--p-map-drawn` in aroundYou.css), so the hero is painted with the page: a phone's largest paint is then the
 * page's own rather than a map tile that arrives seconds later (2026-12-03). The pin sits on it in the same frame.
 */
function DrawnMap({ tone }: { tone: keyof typeof TONE }) {
  const pin = TONE[tone] ?? TONE.primary;
  return (
    <>
      <div className="aym-drawn-map absolute inset-0" aria-hidden="true" />
      <svg viewBox="0 0 400 190" preserveAspectRatio="xMidYMid slice" className="absolute inset-0 h-full w-full" aria-hidden="true">
        <circle cx="201" cy="93" r="30" fill={pin} opacity="0.12" />
        <circle cx="201" cy="93" r="30" fill="none" stroke={pin} strokeWidth="1.5" strokeDasharray="4 3" opacity="0.5" />
        <circle cx="201" cy="93" r="7" fill={pin} stroke="#FFFFFF" strokeWidth="2.5" />
      </svg>
    </>
  );
}

function Pill({ children, dot }: { children: React.ReactNode; dot?: string }) {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--p-border)] bg-[var(--p-surface)] px-2.5 py-1 text-[11px] font-bold text-[var(--p-ink)] shadow-sm">
      {dot ? <span className="inline-block h-2 w-2 rounded-full" style={{ background: dot }} aria-hidden="true" /> : null}
      {children}
    </span>
  );
}

function MapHero({ hero, compact, paper, distanceLabel }: {
  hero: Extract<Hero, { kind: 'map' }>;
  compact: boolean;
  paper: Paper;
  distanceLabel: string | null;
}) {
  const [zoomed, setZoomed] = useState(false);
  const [drawn, setDrawn] = useState(!MAP_PUBLIC_TOKEN);
  const tone = (hero.tone in TONE ? hero.tone : 'primary') as keyof typeof TONE;
  const distance = distanceLabel ?? hero.distance_label ?? null;
  const directions = directionsUrl(hero.lat, hero.lng);
  const map = (
    <>
      <DrawnMap tone={tone} />
      {!drawn ? (
        <StoryMap
          lat={hero.lat}
          lng={hero.lng}
          radius={hero.radius_m}
          tone={tone}
          paper={paper}
          zoomed={zoomed}
          onTilesFailed={() => setDrawn(true)}
          // The reader's map names the pin's source beside the tiles' credit; a card's tiles already credit OSM.
          credit={compact ? null : hero.attribution ?? null}
          decorative={compact}
        />
      ) : null}
    </>
  );
  return (
    <div
      // isolate: the map's own layers (Leaflet's 400s, the pills' 500) stay inside it, under the reader's sticky bar.
      className={`aym-map relative isolate overflow-hidden rounded-2xl border border-[var(--p-border)] ${compact ? 'h-40' : 'h-52 md:h-64'}`}
      data-paper={paper}
      data-testid="storyHeroMap"
    >
      {compact ? map : (
        // A click on the map asks for directions (the Directions button does the same from the keyboard); the map's
        // own credit links keep their own clicks.
        <div
          className="absolute inset-0 cursor-pointer"
          onClick={(event) => {
            if ((event.target as HTMLElement).closest('.leaflet-control')) return;
            window.open(directions, '_blank', 'noopener,noreferrer');
          }}
        >
          {map}
        </div>
      )}
      {drawn && hero.attribution ? (
        // No tiles, so no tile credit: the pin's own credit stands alone, where the tiles' would be.
        <span className="pointer-events-none absolute bottom-0 right-0 z-[500] rounded-tl-md bg-white/80 px-1.5 text-[9px] font-medium leading-[1.4] text-slate-700">
          {hero.attribution}
        </span>
      ) : null}
      <div className="pointer-events-none absolute left-3 top-3 z-[500] flex flex-wrap items-center gap-1.5">
        {distance ? <Pill dot={TONE[tone]}>{distance}</Pill> : null}
        {!compact && hero.corridor_label ? <Pill>{hero.corridor_label}</Pill> : null}
      </div>
      <div className={`pointer-events-none absolute left-3 z-[500] truncate rounded-lg bg-slate-900/80 px-2.5 py-1 text-[11px] font-semibold text-white ${
        compact ? 'bottom-6 max-w-[80%]' : 'aym-map-place bottom-6'
      }`}>
        {hero.label}
      </div>
      {!compact ? (
        <div className="absolute bottom-6 right-3 z-[500] flex items-center gap-1.5">
          {!drawn ? (
            <button
              type="button"
              onClick={() => setZoomed((value) => !value)}
              aria-pressed={zoomed}
              aria-label={zoomed ? 'Zoom out' : 'Zoom in'}
              className="inline-flex h-8 items-center gap-1 rounded-lg border border-[var(--p-border)] bg-[var(--p-surface)] px-2.5 text-[11px] font-semibold text-[var(--p-primary)] shadow-sm hover:bg-[var(--p-surface-raised)]"
            >
              {zoomed ? <ZoomOut className="h-3.5 w-3.5" aria-hidden="true" /> : <ZoomIn className="h-3.5 w-3.5" aria-hidden="true" />}
              {/* Under 520 px the buttons show their icons only (aroundYou.css), so the place's name keeps its room. */}
              <span className="aym-map-label">{zoomed ? 'Zoom out' : 'Zoom in'}</span>
            </button>
          ) : null}
          <a
            href={directions}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={`Directions to ${hero.label}, opens in a new tab`}
            className="inline-flex h-8 items-center gap-1 rounded-lg border border-[var(--p-border)] bg-[var(--p-surface)] px-2.5 text-[11px] font-semibold text-[var(--p-primary)] shadow-sm hover:bg-[var(--p-surface-raised)]"
          >
            <Navigation className="h-3.5 w-3.5" aria-hidden="true" /> <span className="aym-map-label">Directions</span>
          </a>
        </div>
      ) : null}
    </div>
  );
}

function StatHero({ hero }: { hero: Extract<Hero, { kind: 'stat' }> }) {
  const accent = ACCENT[hero.accent] ?? ACCENT.primary;
  return (
    <div className="rounded-2xl border p-5" style={{ background: accent.bg, borderColor: accent.border }} data-testid="storyHeroStat">
      <div className="mb-2 text-[11px] font-bold uppercase tracking-wider" style={{ color: accent.fg }}>{hero.eyebrow}</div>
      <div className="aym-serif mb-1.5 text-2xl font-bold leading-tight text-[var(--p-ink)] sm:text-3xl">{hero.value}</div>
      {hero.sub_value ? <div className="mb-3 text-xs font-medium text-[var(--p-ink-sec)]">{hero.sub_value}</div> : null}
      {hero.chips.length ? (
        <ul className="flex flex-wrap gap-1.5" aria-label="Key details">
          {hero.chips.map((chip) => (
            <li key={chip} className="rounded-full border border-[var(--p-border)] bg-[var(--p-surface)] px-2.5 py-1 text-[11px] font-semibold text-[var(--p-ink-strong)]">
              {chip}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

/**
 * A picture from 768 px up: below that the page draws a masthead instead, and the picture picks the blank above, so a
 * phone never asks for the outlet's file. (An <img> under `display: none` is still fetched; a <picture> source isn't.)
 */
export function FromTablet({ on, children }: { on: boolean; children: React.ReactElement }) {
  if (!on) return children;
  return (
    <picture className="contents">
      <source media={PHONE} srcSet={NO_PICTURE} />
      {children}
    </picture>
  );
}

function MediaHero({ hero, compact, fromTablet = false }: {
  hero: Extract<Hero, { kind: 'licensed_media' }>;
  compact: boolean;
  /** Only from 768 px (a public page, which draws a masthead on phones). */
  fromTablet?: boolean;
}) {
  const [index, setIndex] = useState(0);
  // Pictures load only from http(s) addresses (the server already strips others; this is the page's own check).
  const items = hero.items.flatMap((item) => {
    const url = safeHttpUrl(item.url);
    return url ? [{ ...item, url }] : [];
  });
  if (!items.length) return null;
  const item = items[Math.min(index, items.length - 1)];
  // The first picture is the page's largest thing: asked for at once and first (the public page also preloads it);
  // both layers are the same address, so one request serves them. Like the outlets' own previews, no referrer goes.
  const first = item === items[0];
  const load = first ? { loading: 'eager' as const, fetchPriority: 'high' as const } : { loading: 'lazy' as const };
  return (
    <figure className="m-0" data-testid="storyHeroMedia">
      <div className={`relative overflow-hidden rounded-2xl border border-[var(--p-border)] bg-[var(--p-surface-sunken)] ${compact ? 'h-40' : 'h-56 md:h-72'}`}>
        {/* Licensed or public-domain pictures from the story's own record (any host). An official source's picture is
            often a flyer with words on it, so the whole picture shows, over a soft blur of itself. */}
        <FromTablet on={fromTablet}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={item.url} alt="" aria-hidden="true" className="absolute inset-0 h-full w-full scale-110 object-cover opacity-60 blur-2xl" decoding="async" referrerPolicy="no-referrer" {...load} />
        </FromTablet>
        <FromTablet on={fromTablet}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={item.url} alt={item.alt} className="relative h-full w-full object-contain" decoding="async" referrerPolicy="no-referrer" {...load} />
        </FromTablet>
        {/* A card shows the first picture only: the card itself opens the story. */}
        {items.length > 1 && !compact ? (
          <>
            <button
              type="button"
              onClick={() => setIndex((at) => (at - 1 + items.length) % items.length)}
              className="absolute left-2 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full bg-slate-900/60 text-white hover:bg-slate-900/80"
              aria-label="Previous photo"
            >
              <ChevronLeft className="h-5 w-5" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => setIndex((at) => (at + 1) % items.length)}
              className="absolute right-2 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full bg-slate-900/60 text-white hover:bg-slate-900/80"
              aria-label="Next photo"
            >
              <ChevronRight className="h-5 w-5" aria-hidden="true" />
            </button>
            <span className="absolute bottom-2 right-2 rounded-full bg-slate-900/70 px-2 py-0.5 text-[10px] font-semibold text-white" aria-live="polite">
              {index + 1} / {items.length}
            </span>
          </>
        ) : null}
      </div>
      <figcaption className="mt-1.5 text-[11px] text-[var(--p-ink-muted)]">
        {item.credit}{item.license ? ` · ${item.license}` : ''}
      </figcaption>
    </figure>
  );
}

/** The same words, ignoring case, punctuation and a trailing ellipsis (a callout cut from the headline). */
function sameWords(a: string, b: string): boolean {
  const plain = (text: string) => text.toLowerCase().replace(/…$/, '').replace(/[^a-z0-9]+/g, ' ').trim();
  const x = plain(a);
  const y = plain(b);
  return Boolean(x) && (x === y || (x.length > 24 && y.startsWith(x)));
}

function TypographyHero({ hero, headline }: { hero: Masthead; headline?: string }) {
  // A callout that only repeats the headline leaves a slim masthead: the eyebrow and the caption.
  const callout = headline && sameWords(hero.callout, headline) ? null : hero.callout;
  const size = !callout ? '' : callout.length > 60 ? 'text-xl' : callout.length > 28 ? 'text-2xl' : 'text-3xl';
  return (
    <div
      className={`relative overflow-hidden rounded-2xl border border-white/10 text-white ${callout ? 'p-5' : 'px-5 py-4'}`}
      style={{ background: 'linear-gradient(135deg, #0C4A6E 0%, #0F2942 60%, #172554 100%)' }}
      data-testid="storyHeroTypography"
    >
      <div className={`${callout ? 'mb-3' : 'mb-1.5'} text-[11px] font-bold uppercase tracking-widest text-sky-300`}>{hero.eyebrow}</div>
      {callout ? <div className={`aym-serif mb-2 font-bold leading-tight tracking-tight ${size}`}>{callout}</div> : null}
      <p className="m-0 text-xs leading-relaxed text-slate-100/90">{hero.caption}</p>
    </div>
  );
}

/**
 * The typographic masthead a public page shows on a phone in place of a story's photo (coordinator, 2026-12-03): the
 * photo is the outlet's own file, never copied or resized (founder, 2026-11-15), so on a phone's connection it would be
 * the page's slowest part. Worded as the server words a story's own masthead: topic and place, and who reported it.
 */
export function photoMasthead(story: StoryCard, sources: StorySource[]): Masthead {
  const place = (story.place_label || '').split(',')[0].trim();
  const outlets = [...new Set(sources.map((source) => source.outlet_name).filter(Boolean))].slice(0, 3);
  const reported = outlets.length > 1 ? `${outlets.slice(0, -1).join(', ')} & ${outlets[outlets.length - 1]}` : outlets[0];
  return {
    kind: 'typography',
    eyebrow: `${story.topic_label}${place ? ` · ${place}` : ''}`.toUpperCase(),
    callout: story.headline,
    caption: reported ? `Reported by ${reported}` : story.rights_badge,
  };
}

/** The story's hero. `compact` is the magazine's lead card (no buttons; the card opens the story). */
export default function StoryHero({ hero, compact = false, paper, distanceLabel = null, headline, phoneMasthead = null }: {
  hero: Hero;
  compact?: boolean;
  paper: Paper;
  /** The distance from the card the story was opened from (the story's own read leaves it out). */
  distanceLabel?: string | null;
  /** The story's headline, so a masthead doesn't say it twice. */
  headline?: string;
  /** A public page: below 768 px this masthead stands in for a photo hero, and the photo shows from 768 px. */
  phoneMasthead?: Masthead | null;
}) {
  switch (hero.kind) {
    case 'map': return <MapHero hero={hero} compact={compact} paper={paper} distanceLabel={distanceLabel} />;
    case 'stat': return <StatHero hero={hero} />;
    case 'licensed_media':
      if (phoneMasthead && !compact) {
        return (
          <div>
            <div className="md:hidden" data-testid="storyHeroPhoneMasthead">
              <TypographyHero hero={phoneMasthead} headline={headline} />
            </div>
            <div className="hidden md:block">
              <MediaHero hero={hero} compact={compact} fromTablet />
            </div>
          </div>
        );
      }
      return <MediaHero hero={hero} compact={compact} />;
    case 'typography': return <TypographyHero hero={hero} headline={headline} />;
    default: return null;
  }
}

/** The 64 px tile beside a magazine row: how far (a map story), the figure (a stat story) or the licensed photo. */
export function StoryTile({ hero, distanceLabel }: { hero: Hero; distanceLabel?: string | null }) {
  const base = 'flex h-16 w-16 flex-shrink-0 flex-col items-center justify-center overflow-hidden rounded-xl border border-app bg-surface-muted p-1.5 text-center';
  if (hero.kind === 'map') {
    const label = (distanceLabel ?? hero.distance_label ?? '').replace(/\s*from your area$/i, '');
    const miles = label || (typeof hero.distance_miles === 'number' ? `${hero.distance_miles} mi` : '');
    return (
      <div className={base} aria-hidden="true">
        <span className="text-lg leading-none">📍</span>
        {miles ? <span className="mt-1 text-[10px] font-bold leading-tight text-app-text-secondary">{miles}</span> : null}
      </div>
    );
  }
  if (hero.kind === 'stat') {
    const tone = hero.accent === 'amber' ? 'text-amber-700' : hero.accent === 'red' ? 'text-red-700' : hero.accent === 'emerald' ? 'text-emerald-600' : 'text-primary-600';
    return (
      <div className={base} aria-hidden="true">
        <span className={`text-xs font-extrabold leading-tight ${tone}`}>{hero.tile_value}</span>
        <span className="mt-0.5 text-[10px] font-semibold leading-tight text-app-text-muted">{hero.tile_caption}</span>
      </div>
    );
  }
  const photo = hero.kind === 'licensed_media' ? safeHttpUrl(hero.items[0]?.url) : null;
  if (photo) {
    return (
      <div className={`${base} p-0`} aria-hidden="true">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={photo} alt="" className="h-full w-full object-cover" loading="lazy" decoding="async" referrerPolicy="no-referrer" />
      </div>
    );
  }
  return null;
}
