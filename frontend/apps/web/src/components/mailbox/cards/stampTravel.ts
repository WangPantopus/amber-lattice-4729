/**
 * The stamp someone taps on the sheet goes along to the corner of that card's page, where a stamp goes on an envelope:
 * from where it was to where it is, once, and not at all for someone who asked for less motion. Kept in memory between the
 * two pages, never in the address.
 */
type Leaving = { slug: string; at: number; left: number; top: number; width: number };
let leaving: Leaving | null = null;
/** Longer than this between the two pages and it only stands there. */
const SOON_MS = 6000;

export function sendStamp(slug: string, picture: HTMLImageElement | null): void {
  const box = picture?.getBoundingClientRect();
  leaving = box ? { slug, at: Date.now(), left: box.left, top: box.top, width: box.width } : null;
}

/** Plays the way to `corner`, when this card's stamp was the one just tapped. */
export function landStamp(slug: string, corner: HTMLElement | null): void {
  const from = leaving;
  leaving = null;
  if (!from || from.slug !== slug || !corner?.animate || Date.now() - from.at > SOON_MS || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const to = corner.getBoundingClientRect();
  if (!to.width) return;
  corner.animate([
    { transformOrigin: '0 0', transform: `translate(${from.left - to.left}px, ${from.top - to.top}px) scale(${from.width / to.width})` },
    { transformOrigin: '0 0', transform: 'none' },
  ], { duration: 420, easing: 'cubic-bezier(0.3, 0.8, 0.3, 1)' });
}
