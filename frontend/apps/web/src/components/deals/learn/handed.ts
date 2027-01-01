// "Repeat this" after something went well: its terms go to the sheet in memory, never in the address. A limit is in them.

const KEEP_MS = 15_000;
let kept: { role: string; terms: Record<string, unknown>; repeat: Record<string, unknown>; at: number } | null = null;

export function keepRepeat(role: string, terms: Record<string, unknown>, repeat: Record<string, unknown>): void { kept = { role, terms, repeat, at: Date.now() }; }
/** For a moment, not once: a page may be drawn twice before it stands. */
export function takeRepeat(role: string): { terms: Record<string, unknown>; repeat: Record<string, unknown> } | null {
  if (!kept || kept.role !== role || Date.now() - kept.at > KEEP_MS) return null;
  return { terms: kept.terms, repeat: kept.repeat };
}
