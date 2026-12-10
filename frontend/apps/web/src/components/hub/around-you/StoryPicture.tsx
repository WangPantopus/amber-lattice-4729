'use client';

// Outlet pictures on Around you's rows, shelves, lead card and briefing rows (CONTRACT §7b; founder, 2026-12-03: "they
// need to come back all of them everywhere"). A picture is always shown from the outlet's own https address, never
// copied, resized or re-hosted (founder, 2026-11-15), and nothing else is sent with it (no referrer, as the outlets'
// own previews). Its box has its size before the picture arrives, so nothing moves; its credit ("Photo: <Outlet>") is
// read by screen readers; and a picture that can't load gives way to a tile in the same box, never a broken picture.
// Web, iOS and Android draw the same slots (agreed 2026-12-03).
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import {
  Briefcase, CalendarDays, Construction, GraduationCap, Landmark, Newspaper, ShieldAlert, Trophy, type LucideIcon,
} from 'lucide-react';
import type { StoryCard } from '@pantopus/api';
import type { StoryThumbnail } from '@pantopus/types';
import { safeHttpUrl } from '@/lib/safeHttpUrl';

/** A row's tile (64 px) and a shelf card's or briefing row's smaller one (56 px): the magazine tile's corners. */
export const TILE = 'h-16 w-16 rounded-xl border border-app';
export const SMALL_TILE = 'h-14 w-14 rounded-xl border border-app';

const TOPIC_GLYPHS: Record<string, LucideIcon> = {
  events: CalendarDays,
  roads: Construction,
  politics: Landmark,
  government: Landmark,
  kids: GraduationCap,
  business: Briefcase,
  crime: ShieldAlert,
  safety: ShieldAlert,
  sports: Trophy,
};

// The server's topic words ("Roads & weather", "Kids & schools"), for rows that carry only a label (Today's briefs).
const LABEL_TOPICS: [RegExp, string][] = [
  [/^events?\b/i, 'events'],
  [/^roads?\b/i, 'roads'],
  [/^(politics|government)\b/i, 'politics'],
  [/^kids\b/i, 'kids'],
  [/^business\b/i, 'business'],
  [/^(crime|safety)\b/i, 'crime'],
  [/^sports?\b/i, 'sports'],
];

/** A topic's glyph, by its id or else its words; local news and any topic the page doesn't know get the paper. */
export function topicGlyph(topic?: string | null, label?: string | null): LucideIcon {
  const byId = topic ? TOPIC_GLYPHS[topic] : undefined;
  if (byId) return byId;
  const fromLabel = label ? LABEL_TOPICS.find(([words]) => words.test(label.trim()))?.[1] : undefined;
  return (fromLabel && TOPIC_GLYPHS[fromLabel]) || Newspaper;
}

/**
 * A story's picture for its cards: the server's `thumbnail`, else (a server before it) the first picture of a photo
 * hero. Null when there is none at an http(s) address.
 */
export function storyPicture(card: Pick<StoryCard, 'thumbnail' | 'hero'>): StoryThumbnail | null {
  const url = safeHttpUrl(card.thumbnail?.url);
  if (url) return { url, credit: card.thumbnail?.credit ?? '' };
  if (card.hero.kind !== 'licensed_media') return null;
  for (const item of card.hero.items) {
    const itemUrl = safeHttpUrl(item.url);
    if (itemUrl) return { url: itemUrl, credit: item.credit };
  }
  return null;
}

/**
 * Whether an <img> already tried and failed: finished, with no size. Seen when the page comes alive, it catches an
 * error the page missed (a picture that failed before React listened, as on a page drawn on the server); a picture
 * that hasn't been asked for yet (lazy, off screen) has no `currentSrc` and isn't counted.
 */
export function pictureBroke(img: HTMLImageElement): boolean {
  return img.complete && img.naturalWidth === 0 && Boolean(img.currentSrc);
}

/** Whether the picture at `src` couldn't load: its error event, or an error it had before the page listened. */
export function usePictureFailed(src: string | null) {
  const [failed, setFailed] = useState<string | null>(null);
  const onError = useCallback(() => setFailed(src), [src]);
  const ref = useCallback((img: HTMLImageElement | null) => {
    if (img && pictureBroke(img)) setFailed(src);
  }, [src]);
  return { failed: src !== null && failed === src, onError, ref };
}

/** A tile with a glyph in place of a picture that couldn't load: the same box, so nothing moves. */
export function GlyphTile({ glyph: Glyph, box }: { glyph: LucideIcon; box: string }) {
  return (
    <span className={`flex flex-shrink-0 items-center justify-center bg-surface-muted text-app-text-muted ${box}`} aria-hidden="true" data-testid="storyGlyphTile">
      <Glyph className="h-5 w-5" aria-hidden="true" />
    </span>
  );
}

/**
 * Whether a box is on the screen or within 300 px of it, from then on. The outlets' files are never made smaller, so a
 * phone would otherwise fetch every list picture its browser's own lazy loading reaches (well over a screen ahead):
 * 899 KB on a place's news page (2026-12-03) for 64 px tiles nobody scrolled to.
 */
function useNearScreen(watching: boolean) {
  const [box, setBox] = useState<HTMLElement | null>(null);
  const [near, setNear] = useState(!watching);
  useEffect(() => {
    if (near || !box) return undefined;
    if (typeof IntersectionObserver === 'undefined') {
      setNear(true);
      return undefined;
    }
    const watch = new IntersectionObserver((entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return;
      setNear(true);
      watch.disconnect();
    }, { rootMargin: '300px' });
    watch.observe(box);
    return () => watch.disconnect();
  }, [near, box]);
  return { near, ref: setBox };
}

/**
 * The picture cropped to its box (`box`: size, corners, border), its credit for screen readers, else `fallback`.
 * Asked for once the box nears the screen (`eager`: at once); until then the box shows its plain surface.
 */
export function PictureBox({ src, credit, box, fallback, eager = false }: {
  src: string | null | undefined;
  credit?: string | null;
  box: string;
  fallback: ReactNode;
  /** The picture is at the top of the page: asked for at once. */
  eager?: boolean;
}) {
  const url = safeHttpUrl(src);
  const { failed, onError, ref } = usePictureFailed(url);
  const screen = useNearScreen(!eager);
  if (!url || failed) return <>{fallback}</>;
  return (
    <span ref={screen.ref} className={`relative block flex-shrink-0 overflow-hidden bg-surface-muted ${box}`} data-testid="storyPicture">
      {screen.near ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          ref={ref}
          src={url}
          alt=""
          className="h-full w-full object-cover"
          loading={eager ? 'eager' : 'lazy'}
          decoding="async"
          referrerPolicy="no-referrer"
          onError={onError}
        />
      ) : null}
      {credit ? <span className="sr-only">{credit}</span> : null}
    </span>
  );
}

/**
 * A shelf card's, briefing row's or place page's picture tile: on failure the story's topic glyph (the calendar for a
 * Coming up card) keeps its place. Plain props only, so a page drawn on the server can use it too.
 */
export function PictureTile({ src, credit, box, topic, topicLabel, calendar = false, eager = false }: {
  src: string | null | undefined;
  credit?: string | null;
  box: string;
  topic?: string | null;
  topicLabel?: string | null;
  calendar?: boolean;
  eager?: boolean;
}) {
  const glyph = calendar ? CalendarDays : topicGlyph(topic, topicLabel);
  return <PictureBox src={src} credit={credit} box={box} eager={eager} fallback={<GlyphTile glyph={glyph} box={box} />} />;
}
