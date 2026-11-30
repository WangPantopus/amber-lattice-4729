// The decorated photo-card styles, loaded lazily (index.ts): styles.json, the renderer and the studio's row.

import data from './styles.json';
import type { PhotoStyle, PhotoStylesFile, StyleShape } from './types';

export const STYLE_FILE = data as unknown as PhotoStylesFile;
const BY_ID = new Map<string, PhotoStyle>(STYLE_FILE.styles.map((s) => [s.id, s]));

/** The style an id names, or null for one this build doesn't know (it draws the front's fallback frame instead). */
export const styleOf = (id: string | null | undefined): PhotoStyle | null => (id ? BY_ID.get(id) ?? null : null);

/** The shape a style draws a photo of this width / height at: its own, or the nearest of the three. */
export function shapeOf(style: PhotoStyle, aspect: number | null | undefined): StyleShape {
  if (style.shape !== 'any') return style.shape;
  const ratio = aspect && aspect > 0 ? aspect : 4 / 5;
  const near = ([['portrait', 4 / 5], ['square', 1], ['landscape', 4 / 3]] as const)
    .reduce((best, s) => (Math.abs(Math.log(ratio / s[1])) < Math.abs(Math.log(ratio / best[1])) ? s : best));
  return near[0];
}

/** "A photo card, Red Linen: Merry Christmas, The Huber Family" (contract section 4). */
export function spokenFront(style: PhotoStyle, caption: string | null | undefined): string {
  const family = (caption || '').trim();
  return `A photo card, ${style.spoken}${family ? `, ${family}` : ''}`;
}

export { default as StyleFace } from './StyleFace';
export { default as StyleRow } from './StyleRow';
