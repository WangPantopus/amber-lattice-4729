// The shape of styles.json (photo-styles contract, section 1): the decorated photo-card styles as every app draws them.
// The file is generated from the design board by the web session and bundled, byte-identical, by the web, iPhone and
// Android apps. Units: the face is 100 wide and 120 high (1 = 1% of its width), as PhotoCardFront lays out a card.

import type { CardFrame } from '@pantopus/api';

export type StyleShape = 'portrait' | 'square' | 'landscape';
export type StyleFont = 'script' | 'serif' | 'pen';
type Box = { x: number; y: number; w: number; h: number };
type Shadow = { kind: 'text' | 'drop'; x: number; y: number; blur: number; color: string };
type Stop = [offset: number, color: string, opacity?: number];

/** Part of a line in another letter (an ampersand): only what differs from the line. */
export type StyleRun = {
  text: string;
  font?: StyleFont;
  weight?: number;
  italic?: boolean;
  uppercase?: boolean;
  letterSpacing?: number;
  color?: string;
  /** × the line's size. */
  sizeScale?: number;
  /** em, positive down. */
  baselineShift?: number;
  /** em, either side. */
  padding?: number;
  lineHeight?: number;
};

export type StyleLine = {
  /** family: holds {family}; year: only the year; verse: a block of lines; ring: words on a circle; words: the rest. */
  role: 'family' | 'year' | 'verse' | 'ring' | 'words';
  text: string;
  runs?: StyleRun[];
  font: StyleFont;
  weight: number;
  italic: boolean;
  uppercase: boolean;
  size: number;
  /** em, after every letter (CSS). */
  letterSpacing?: number;
  /** The ring's spacing, in face units. */
  letterSpacingUnits?: number;
  fill: { color: string } | { foil: 'dark' | 'light' } | { gradient: string };
  shadows?: Shadow[];
  lineHeight?: number;
  /** The top of the line box. */
  top?: number;
  /** Where the glyphs sit (Chrome, these fonts). */
  baseline?: number;
  align?: 'center' | 'left';
  box?: { x: number; w: number };
  measured?: { x: number; w: number };
  /** A verse's lines, exactly as broken. */
  lines?: string[];
  /** The plaid tag's turn: degrees about origin. */
  rotate?: { angle: number; origin: [number, number] };
  /** The family line: shrink to width, never below min × size. */
  fit?: { width: number; min: number };
  /** What a line that also prints the year says without a family line. */
  withoutFamily?: string;
  path?: { cx: number; cy: number; r: number; start: 'top'; clockwise: boolean; textLength: number; lengthAdjust: string };
};

type Timing = { duration: number; delay: number };
export type StyleEffect =
  | { type: 'snow'; flakes: { left: number; size: number; opacity: number; kind: 'dot' | 'flake1' | 'flake2' | 'flake3'; fall: Timing; sway: Timing }[] }
  | ({ type: 'twinkle' | 'glow' | 'starTwinkle'; shape: 'circle'; cx: number; cy: number; rx: number; ry: number; gradient?: string; color?: string; opacity?: number } & Timing)
  | ({ type: 'windowGlow'; shape: 'rect'; color: string; rx: number; ry: number } & Box & Timing)
  | ({ type: 'ring'; cx: number; cy: number; r: number; stroke: string; width: number; dash: number[]; lineCap: string } & Timing)
  | ({ type: 'candle'; sprite: 'rays' | 'warm'; blend: 'normal' | 'softLight' } & Timing)
  | { type: 'foil' };

export type PhotoStyle = {
  id: string;
  name: string;
  family: string;
  /** The frame a build that doesn't know this style draws (and the server stores in `front.frame`). */
  fallback: CardFrame;
  mood: 'nostalgia' | 'reverence';
  /** Gilded Word: one tile in the studio, its word picked under the preview. */
  group?: 'gilded';
  groupName?: string;
  word?: string;
  /** The file stem its layers share (Joy, Noel and Peace share one drawing). */
  art: string;
  shape: StyleShape | 'any';
  fit: 'contain' | 'cover';
  /** The plain colour drawn until the back layer arrives. */
  stock: string;
  spoken: string;
  window: { area: Box; mask: 'rect' | 'arch' | 'round'; boxes: Partial<Record<StyleShape, Box>>; focus?: [number, number] };
  /** File stems by the photo's shape. */
  layers: Partial<Record<StyleShape, { back: string | null; over: string | null }>>;
  words: StyleLine[];
  effects: StyleEffect[];
  /** The paper grain's opacity (0: none). */
  grain: number;
};

export type PhotoStylesFile = {
  version: number;
  face: { width: number; height: number; corner: number };
  files: { base: string; name: string; sizes: number[] };
  gradients: Record<string, { kind: 'radial' | 'linear'; stops: Stop[]; from?: [number, number]; to?: [number, number] }>;
  foil: { dark: { angle: number; stops: [number, string][] }; light: { angle: number; stops: [number, string][] }; still: number; drift: { duration: number } };
  keyframes: Record<string, unknown>;
  snow: Record<string, unknown>;
  families: string[];
  photoOnly: CardFrame[];
  styles: PhotoStyle[];
};
