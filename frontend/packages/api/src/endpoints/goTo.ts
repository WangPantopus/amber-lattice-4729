import { get } from '../client';

// ============ GO TO ============
// The screens a search asks for: "my receipts", "when is garbage day?" (backend/services/goTo).

export interface GoToPlace {
  /** The screen, the same on the three apps. */
  key: string;
  icon: string;
  title: string;
  /** Where it is, or whose it is. */
  detail: string;
  /** Its address on the web. */
  path: string;
  home_id?: string;
  business_id?: string;
}

/** At most three, best first; none for words that ask for something else. */
export async function find(words: string): Promise<{ go_to: GoToPlace[] }> {
  return get<{ go_to: GoToPlace[] }>('/api/go-to', { q: words });
}
