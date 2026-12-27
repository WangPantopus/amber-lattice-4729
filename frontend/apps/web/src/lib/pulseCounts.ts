// What the new Pulse counts (Pulse step 1): how its list is opened, and what becomes of a Moment or a Post begun from its
// "+". Counts only: never a word, a place or an id. A composer or a Studio opened any other way ("Create or ask", a quote)
// has no Making, and every call here does nothing for it.

import { funnel } from '@pantopus/api';

type Meta = funnel.PulseEventMeta;
export type MakingKind = Meta['pulse_post_sent']['kind'];
export type Refusal = Meta['pulse_post_refused']['decision'];

/** A Moment or a Post begun from the new Pulse's "+", carried by the screen that makes it. */
export interface Making {
  /** The Studio makes a post too ("+ Ask / Kind"): what it is now. */
  kind: MakingKind;
  /** Where it is being made; `what_for` is the full form before a kind of post is picked. */
  at: Meta['pulse_post_left']['action'];
  /** Posted, or gone on to another screen: nothing more is counted for it. */
  over: boolean;
}

const madeIn = (m: Making) => (m.at === 'studio' ? 'studio' : 'form');

export function beginMaking(kind: MakingKind, trigger: Meta['pulse_post_started']['trigger']): Making {
  funnel.recordPulseEvent('pulse_post_started', { kind, trigger });
  return { kind, at: kind === 'moment' ? 'studio' : 'what_for', over: false };
}

/** Moment ⇄ Post: going from one to the other isn't leaving. */
export function switchMaking(from: Making | null | undefined, kind: MakingKind, trigger: 'switch' | 'several' = 'switch'): Making | null {
  if (!from) return null;
  from.over = true;
  return beginMaking(kind, trigger);
}

/** Post was pressed and something was missing, or the server said no. */
export function countRefused(m: Making | null | undefined, decision: Refusal): void {
  if (m && !m.over) funnel.recordPulseEvent('pulse_post_refused', { kind: m.kind, action: madeIn(m), decision });
}

export function countSent(m: Making | null | undefined): void {
  if (!m || m.over) return;
  m.over = true;
  funnel.recordPulseEvent('pulse_post_sent', { kind: m.kind, action: madeIn(m) });
}

/** Closed, however it was closed, with nothing posted. */
export function countLeft(m: Making | null | undefined): void {
  if (!m || m.over) return;
  m.over = true;
  funnel.recordPulseEvent('pulse_post_left', { kind: m.kind, action: m.at });
}

// ── A visit to Pulse: over once it has been away for 30 minutes. Each way of opening the list counts once in it. ──

type OpenedBy = Meta['pulse_list_opened']['trigger'];
const VISIT_KEY = 'pantopus.pulse.counted.';
const VISIT_MS = 30 * 60_000;

function visitOf(account: string): { at: number; opened: OpenedBy[] } {
  try {
    const was = JSON.parse(window.sessionStorage.getItem(VISIT_KEY + account) || 'null') as { at?: number; opened?: OpenedBy[] } | null;
    if (was && typeof was.at === 'number' && Date.now() - was.at < VISIT_MS && Array.isArray(was.opened)) return { at: was.at, opened: was.opened };
  } catch {
    /* storage blocked or unreadable: a new visit */
  }
  return { at: 0, opened: [] };
}
function keepVisit(account: string, opened: OpenedBy[]): boolean {
  try {
    window.sessionStorage.setItem(VISIT_KEY + account, JSON.stringify({ at: Date.now(), opened }));
    return true;
  } catch {
    return false;
  }
}

/** Pulse is on screen now: the visit goes on. */
export function touchVisit(account: string): void {
  keepVisit(account, visitOf(account).opened);
}

export function countListOpened(account: string, trigger: OpenedBy): void {
  const { opened } = visitOf(account);
  if (opened.includes(trigger)) return;
  // Nowhere to remember it was counted: not counted at all, rather than each time.
  if (keepVisit(account, [...opened, trigger])) funnel.recordPulseEvent('pulse_list_opened', { trigger });
}
