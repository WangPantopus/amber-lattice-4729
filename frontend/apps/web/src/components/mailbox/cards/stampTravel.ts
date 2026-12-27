/**
 * What someone taps on the sheet goes along to that card's page: a stamp to the corner, where a stamp goes on an envelope, and
 * a real card down onto the table. From where it was to where it is, once, and not at all for someone who asked for less
 * motion. Kept in memory between the two pages, never in the address.
 */
type What = 'stamp' | 'card';
type Leaving = { what: What; slug: string; at: number; left: number; top: number; width: number; height: number };
let leaving: Leaving | null = null;
/** Longer than this between the two pages and it only lies there. */
const SOON_MS = 6000;

/** From this link: its real card (`data-card`), or else its stamp. */
export function sendAlong(slug: string, link: HTMLElement): void {
  const card = link.querySelector<HTMLElement>('[data-card]');
  const box = (card ?? link.querySelector('img'))?.getBoundingClientRect();
  leaving = box ? { what: card ? 'card' : 'stamp', slug, at: Date.now(), left: box.left, top: box.top, width: box.width, height: box.height } : null;
}

/** Plays the way to where it lies on this page, when it was the one just tapped. */
export function landHere(what: What, slug: string, place: HTMLElement | null): void {
  const from = leaving;
  if (from?.what !== what) return;
  leaving = null;
  if (from.slug !== slug || !place?.animate || Date.now() - from.at > SOON_MS || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const to = place.getBoundingClientRect();
  if (!to.width) return;
  // Apart from the element's own transform, which leans it.
  const middle = (box: { left: number; top: number; width: number; height: number }) => [box.left + box.width / 2, box.top + box.height / 2];
  const [x, y] = middle(from);
  const [toX, toY] = middle(to);
  place.animate([{ translate: `${x - toX}px ${y - toY}px`, scale: `${from.width / to.width}` }, { translate: '0px 0px', scale: '1' }],
    { duration: 420, easing: 'cubic-bezier(0.3, 0.8, 0.3, 1)' });
}
