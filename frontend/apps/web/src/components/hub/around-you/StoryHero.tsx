'use client';

// The picture at the top of a story (Around you Magazine, 2026-12-02): a local map with how far it is, a civic figure,
// the outlets' own photos with their credit (CONTRACT §7b: a picture wins over a map or a figure), or a typographic
// masthead. Never a grey box: a map whose tiles can't load draws its own plain map, and a photo that can't load gives
// way to the story's masthead. Drawn on the reader's paper (`--p-*` tokens); magazine cards use the app's look.
import dynamic from 'next/dynamic';
import { useCallback, useState } from 'react';
import { ChevronLeft, ChevronRight, ExternalLink, Navigation, ZoomIn, ZoomOut } from 'lucide-react';
import type { StoryHero as Hero, StoryCard, StorySource } from '@pantopus/api';
import { MAP_PUBLIC_TOKEN } from '@/components/map/constants';
import { safeHttpUrl } from '@/lib/safeHttpUrl';
import { GlyphTile, PictureBox, TILE, pictureBroke, storyPicture, topicGlyph } from './StoryPicture';
import type { Paper } from './readerSettings';

const StoryMap = dynamic(() => import('./StoryMap'), { ssr: false, loading: () => null });

const TONE = { primary: '#0369A1', amber: '#B45309', red: '#B91C1C' } as const;

export type Masthead = Extract<Hero, { kind: 'typography' }>;

// A photo hero's box: the lead card's, and the reader's (the masthead that replaces a photo that can't load keeps it).
const CARD_PHOTO = 'h-40';
const READER_PHOTO = 'h-56 md:h-72';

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

function MediaHero({ hero, compact, masthead, headline }: {
  hero: Extract<Hero, { kind: 'licensed_media' }>;
  compact: boolean;
  /** What shows, in the same box, when none of the pictures can load. */
  masthead: Masthead | null;
  headline?: string;
}) {
  const [index, setIndex] = useState(0);
  // The pictures that couldn't load leave the carousel; when none is left the story's masthead takes the box.
  const [failed, setFailed] = useState<ReadonlySet<string>>(() => new Set());
  const drop = useCallback((url: string) => setFailed((prev) => (prev.has(url) ? prev : new Set(prev).add(url))), []);
  // A picture that failed before the page came alive (a page drawn on the server): finished, with no size.
  const seen = useCallback((img: HTMLImageElement | null) => {
    if (img && pictureBroke(img)) drop(img.getAttribute('src') ?? '');
  }, [drop]);
  // Pictures load only from http(s) addresses (the server already strips others; this is the page's own check), and
  // an article's link opens only at one.
  const items = hero.items.flatMap((item) => {
    const url = safeHttpUrl(item.url);
    return url && !failed.has(url) ? [{ ...item, url, link: safeHttpUrl(item.link) }] : [];
  });
  const box = compact ? CARD_PHOTO : READER_PHOTO;
  if (!items.length) {
    return masthead ? (
      <div className={box} data-testid="storyHeroMediaMasthead">
        <TypographyHero hero={masthead} headline={headline} fill />
      </div>
    ) : null;
  }
  const at = Math.min(index, items.length - 1);
  const item = items[at];
  // The first picture is the page's largest thing: asked for at once and first (the public page also preloads it);
  // both layers are the same address, so one request serves them. Like the outlets' own previews, no referrer goes.
  const first = item === items[0];
  const load = first ? { loading: 'eager' as const, fetchPriority: 'high' as const } : { loading: 'lazy' as const };
  const credit = `${item.credit}${item.license ? ` · ${item.license}` : ''}`;
  return (
    <figure className="m-0" data-testid="storyHeroMedia">
      <div className={`relative overflow-hidden rounded-2xl border border-[var(--p-border)] bg-[var(--p-surface-sunken)] ${box}`}>
        {/* The outlet's own picture, shown from its own address. An official source's picture is often a flyer with
            words on it, so the whole picture shows, over a soft blur of itself. */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img key={`${item.url}-back`} src={item.url} alt="" aria-hidden="true" className="absolute inset-0 h-full w-full scale-110 object-cover opacity-60 blur-2xl" decoding="async" referrerPolicy="no-referrer" {...load} />
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          key={item.url}
          ref={seen}
          src={item.url}
          alt={item.alt}
          className="relative h-full w-full object-contain"
          decoding="async"
          referrerPolicy="no-referrer"
          onError={() => drop(item.url)}
          {...load}
        />
        {/* A click on the reader's photo opens the article it came from, outside, as a source link does; the credit
            line below is the same link for the keyboard and screen readers, so this one stays out of their way. */}
        {!compact && item.link ? (
          <a
            href={item.link}
            target="_blank"
            rel="noopener noreferrer"
            tabIndex={-1}
            aria-hidden="true"
            className="absolute inset-0 z-[1]"
            data-testid="storyHeroMediaLink"
          />
        ) : null}
        {/* A card shows the first picture only, with its credit: the card itself opens the story. */}
        {compact && item.credit ? (
          <span className="absolute bottom-2 left-2 max-w-[calc(100%-1rem)] truncate rounded-md bg-slate-900/75 px-1.5 py-0.5 text-[10px] font-semibold text-white" data-testid="storyHeroMediaChip">
            {item.credit}
          </span>
        ) : null}
        {items.length > 1 && !compact ? (
          <>
            <button
              type="button"
              onClick={() => setIndex((was) => (Math.min(was, items.length - 1) - 1 + items.length) % items.length)}
              className="absolute left-2 top-1/2 z-[2] flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full bg-slate-900/60 text-white hover:bg-slate-900/80"
              aria-label="Previous photo"
            >
              <ChevronLeft className="h-5 w-5" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => setIndex((was) => (Math.min(was, items.length - 1) + 1) % items.length)}
              className="absolute right-2 top-1/2 z-[2] flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full bg-slate-900/60 text-white hover:bg-slate-900/80"
              aria-label="Next photo"
            >
              <ChevronRight className="h-5 w-5" aria-hidden="true" />
            </button>
            <span className="pointer-events-none absolute bottom-2 right-2 z-[2] rounded-full bg-slate-900/70 px-2 py-0.5 text-[10px] font-semibold text-white" aria-live="polite">
              {at + 1} / {items.length}
            </span>
          </>
        ) : null}
      </div>
      {!compact ? (
        <figcaption className="mt-1.5 text-[11px] text-[var(--p-ink-muted)]" data-testid="storyHeroMediaCredit">
          {item.link ? (
            <a
              href={item.link}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 rounded-sm underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--p-primary)]"
            >
              {credit}
              <ExternalLink className="h-3 w-3 flex-shrink-0" aria-hidden="true" />
              <span className="sr-only">, opens the article in a new tab</span>
            </a>
          ) : credit}
        </figcaption>
      ) : null}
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

function TypographyHero({ hero, headline, fill = false }: {
  hero: Masthead;
  headline?: string;
  /** Fill a photo's box (in place of a photo that couldn't load), so nothing below moves. */
  fill?: boolean;
}) {
  // A callout that only repeats the headline leaves a slim masthead: the eyebrow and the caption.
  const callout = headline && sameWords(hero.callout, headline) ? null : hero.callout;
  const size = !callout ? '' : callout.length > 60 ? 'text-xl' : callout.length > 28 ? 'text-2xl' : 'text-3xl';
  return (
    <div
      className={`relative overflow-hidden rounded-2xl border border-white/10 text-white ${callout ? 'p-5' : 'px-5 py-4'} ${
        fill ? 'flex h-full flex-col justify-center' : ''
      }`}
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
 * The typographic masthead that stands in for a story's photos when none of them can load (the box keeps its size).
 * Worded as the server words a story's own masthead: topic and place, and who reported it (its sources when the page
 * has them, else the card's first three).
 */
export function storyMasthead(story: StoryCard, sources?: StorySource[] | null): Masthead {
  const place = (story.place_label || '').split(',')[0].trim();
  const names = sources?.length ? sources.map((source) => source.outlet_name) : story.sources_preview.map((source) => source.outlet_name);
  const outlets = [...new Set(names.filter(Boolean))].slice(0, 3);
  const reported = outlets.length > 1 ? `${outlets.slice(0, -1).join(', ')} & ${outlets[outlets.length - 1]}` : outlets[0];
  return {
    kind: 'typography',
    eyebrow: `${story.topic_label}${place ? ` · ${place}` : ''}`.toUpperCase(),
    callout: story.headline,
    caption: reported ? `Reported by ${reported}` : story.rights_badge,
  };
}

/** The story's hero. `compact` is the magazine's lead card (no buttons; the card opens the story). */
export default function StoryHero({ hero, compact = false, paper, distanceLabel = null, headline, masthead = null }: {
  hero: Hero;
  compact?: boolean;
  paper: Paper;
  /** The distance from the card the story was opened from (the story's own read leaves it out). */
  distanceLabel?: string | null;
  /** The story's headline, so a masthead doesn't say it twice. */
  headline?: string;
  /** What a photo hero shows, in the same box, when none of its pictures can load (`storyMasthead`). */
  masthead?: Masthead | null;
}) {
  switch (hero.kind) {
    case 'map': return <MapHero hero={hero} compact={compact} paper={paper} distanceLabel={distanceLabel} />;
    case 'stat': return <StatHero hero={hero} />;
    case 'licensed_media':
      // Another story's photos start again at the first (the reader keeps this component from story to story).
      return <MediaHero key={hero.items.map((item) => item.url).join(' ')} hero={hero} compact={compact} masthead={masthead} headline={headline} />;
    case 'typography': return <TypographyHero hero={hero} headline={headline} />;
    default: return null;
  }
}

/** A row's tile without a picture: how far (a map story) or the figure (a stat story); other stories have none. */
function PlainTile({ hero, distanceLabel }: { hero: Hero; distanceLabel?: string | null }) {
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
  return null;
}

/**
 * The 64 px tile beside a magazine row: the story's picture (CONTRACT §7b), else how far (a map story) or the figure (a
 * stat story). A picture that can't load gives way to that tile, or to the topic's tile for a photo story.
 */
export function StoryTile({ card, distanceLabel }: {
  card: Pick<StoryCard, 'hero' | 'thumbnail' | 'topic' | 'topic_label'>;
  distanceLabel?: string | null;
}) {
  const plain = <PlainTile hero={card.hero} distanceLabel={distanceLabel} />;
  const picture = storyPicture(card);
  if (!picture) return plain;
  const fallback = card.hero.kind === 'map' || card.hero.kind === 'stat'
    ? plain
    : <GlyphTile glyph={topicGlyph(card.topic, card.topic_label)} box={TILE} />;
  return <PictureBox src={picture.url} credit={picture.credit} box={TILE} fallback={fallback} />;
}
