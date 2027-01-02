// Which parts of the deal agent anybody can use now (GET /api/public/deals-in-use), for the privacy page alone: it speaks of each one only while its
// switch is on, and the server has the switches. Asked on every visit, at most once in half a minute: a page kept from yesterday would promise something
// that isn't so any more.
import { API_BASE_URL } from '@pantopus/utils';

export interface DealsInUse {
  /** "Handle everything" on a helper's search: Pantopus says yes to jobs, and sends a bid that was settled. */
  says_yes_to_jobs: boolean;
  reserves_tasks: boolean;
  reserves_items: boolean;
  private_matches: boolean;
  shared_searches: boolean;
  /** Pantopus agrees on an item and holds a card by itself, once somebody allowed it for a search. */
  holds_items_by_itself: boolean;
  /** Pantopus books a helper and holds a card for it by itself, once somebody allowed it for a task. */
  books_helpers_by_itself: boolean;
  /** Both people need a verified identity before Pantopus books, or says yes to a job, by itself. */
  checks_identity: boolean;
}

const NONE: DealsInUse = { says_yes_to_jobs: false, reserves_tasks: false, reserves_items: false, private_matches: false, shared_searches: false, holds_items_by_itself: false, books_helpers_by_itself: false, checks_identity: false };
const ALL: DealsInUse = { says_yes_to_jobs: true, reserves_tasks: true, reserves_items: true, private_matches: true, shared_searches: true, holds_items_by_itself: true, books_helpers_by_itself: true, checks_identity: true };
const KEEP_MS = 30_000;

let kept: { at: number; value: DealsInUse } | null = null;

/**
 * A server from before this address has none of it, and one that doesn't name a part doesn't have that part. When the server can't be asked, the page says all of it: each paragraph says "where this is
 * available", and too much is better here than a missing word.
 */
export async function dealsInUse(): Promise<DealsInUse> {
  if (kept && Date.now() - kept.at < KEEP_MS) return kept.value;
  try {
    const response = await fetch(`${API_BASE_URL.replace(/\/+$/, '')}/api/public/deals-in-use`, { cache: 'no-store', signal: AbortSignal.timeout(2500), headers: { Accept: 'application/json' } });
    if (response.status === 404) return NONE;
    if (!response.ok) return ALL;
    const said = (await response.json()) as Partial<DealsInUse>;
    const value = Object.fromEntries(Object.keys(NONE).map((key) => [key, key in said && said[key as keyof DealsInUse] !== false])) as unknown as DealsInUse;
    kept = { at: Date.now(), value };
    return value;
  } catch {
    return ALL;
  }
}
