// What a Moment says of the piece it belongs to: a Retake (coord/CONTRACT.md §8e), a convergence (§8h) or a pinboard
// (§8i). In a file of their own so the Pulse page can read them without loading the three views (RetakeView, Convergence,
// Pinboard), which it opens on demand: read from the views' own files, all three were in the page's script anyway.

import type { Moment } from '@pantopus/api/endpoints/moments';

type Person = Moment['author'];

/** A Moment's Retake as the server answers it (switch on), or null. */
export interface RetakeInfo {
  start_id: string;
  title: string;
  started_by: Person;
  started_at: string;
  frames: number;
  people: number;
  is_start: boolean;
}
export function retakeOf(m: Moment | null | undefined): RetakeInfo | null {
  const r = (m as (Moment & { retake?: RetakeInfo | null }) | null | undefined)?.retake;
  return r && typeof r.start_id === 'string' ? r : null;
}

export interface ConvergenceInfo {
  id: string;
  kind: 'sunset' | 'first_snow';
  title?: string;
  open?: boolean;
}
export function convergenceOf(m: Moment | null | undefined): ConvergenceInfo | null {
  const c = (m as (Moment & { convergence?: ConvergenceInfo | null }) | null | undefined)?.convergence;
  return c && typeof c.id === 'string' ? c : null;
}
export const convergenceTitle = (c: ConvergenceInfo) => c.title || (c.kind === 'first_snow' ? 'First snow' : 'Tonight’s sky');

export interface PinboardInfo {
  start_id: string;
  prompt: string;
  pieces: number;
  open: boolean;
  is_start: boolean;
}
export function pinboardOf(m: Moment | null | undefined): PinboardInfo | null {
  const p = (m as (Moment & { pinboard?: PinboardInfo | null }) | null | undefined)?.pinboard;
  return p && typeof p.start_id === 'string' ? p : null;
}
