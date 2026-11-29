// What the Post composer keeps of its Stamp, Play and Illuminate bar (Pulse, reinvented; founder, 2026-11-29). A Post
// made in today's composer may carry up to 9 photos and videos; what its author places with the Studio's tools belongs
// to the FIRST one, a photo (the cover). Types only: the composer imports this file without the Studio's code or styles,
// and opens the editor (PostLayersEditor) only when the bar is used.

import type { PlacedStamp } from '../stamps/stampTypes';
import type { PlayItem } from '../play/playTypes';
import type { DotDraft } from '../dots/DotEdit';

export type PostLayersTool = 'stamp' | 'play' | 'dots';

export interface PostLayersDraft {
  /** The photo they were placed on: the composer's first attachment. Another first attachment drops the draft. */
  cover: File;
  stamps: PlacedStamp[];
  play: PlayItem[];
  dots: DotDraft[];
  /**
   * The post body's `studio` (CONTRACT 6d, 7b, 7c), as the Studio's own post sends it: `stamps`, and `play`, `dots`,
   * `taken_at` when there are any. Null when nothing finished is placed, so nothing is sent.
   */
  studio: Record<string, unknown> | null;
  counts: { stamps: number; play: number; dots: number };
}

/** A photo the tools can go on: never a video or a PDF, and one this browser can draw. */
export function canCarryLayers(file: File | undefined): boolean {
  return !!file && file.type.startsWith('image/') && !/hei[cf]/i.test(file.type);
}

/** "1 stamp", "2 dots": what the bar's buttons say once something is placed. */
export function countWords(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}
