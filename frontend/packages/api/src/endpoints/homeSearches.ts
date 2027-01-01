// ============================================================
// A SEARCH OF THE WHOLE HOME (docs/product/deal-agent/11-household-search-contract.md)
// "Just mine" or "Our home's", and the page of somebody who joined one (`deal_household`). Every sentence is the server's. That somebody
// at home has a search they didn't share is never in an answer; who joined is only in the answer to its owner.
// ============================================================

import { del, get, post, put } from '../client';

const QUIET = { suppressDevErrorOverlay: true };
const at = (id: string) => `/api/ai/home-searches/${encodeURIComponent(id)}`;

export type Whose = 'me' | 'home';
export interface WhoseOption { id: Whose; title: string; line: string; offered: boolean; why: string | null }
/** One at home that looks for the same thing already. `options` is empty for somebody who joined it. */
export interface ExistingSearch {
  id: string;
  joined: boolean;
  title: string;
  name: string;
  line: string;
  options: { id: string; title: string; line: string }[];
  open: { label: string; link: string } | null;
  note: string;
}
/** In the sheet of a buyer's search. It isn't there at all for somebody who lives alone. */
export interface HouseholdSheet { choice: Whose; options: WhoseOption[]; existing: ExistingSearch | null }
/** On the owner's own page. `joined`: first names, for the owner alone. */
export interface HouseholdShare { choice: Whose; options: WhoseOption[]; joined: string[]; joined_line: string | null }

export interface HomeSearchControl { kind: string; label: string; style: string; id: string | null; link: string | null; confirm: { title: string; body: string; yes: string; no: string } | null }
/** A search of the home as somebody who joined it reads it. */
export interface HomeSearch {
  id: string;
  title: string;
  /** "on", "paused" or "over". Over says nothing but that. */
  state: string;
  status_line: string;
  line: string;
  reserved: boolean;
  shared_line: string | null;
  looking_for: { label: string; value: string }[];
  /** Each with its own asking price, in the server's order. */
  found: { ref: { type: string; id: string }; audience: string; audience_line: string | null; title: string; price_line: string; condition: string | null; link: string }[];
  note: string | null;
  controls: HomeSearchControl[];
}

export async function getHomeSearch(id: string): Promise<HomeSearch> {
  return get<HomeSearch>(at(id), undefined, QUIET);
}
export async function joinHomeSearch(id: string): Promise<HomeSearch> {
  return post<HomeSearch>(`${at(id)}/join`, {}, QUIET);
}
export async function leaveHomeSearch(id: string): Promise<void> {
  await del(at(id), undefined, QUIET);
}
/** At once, and without changing the instructions. */
export async function shareAtHome(dealId: string, shared: boolean): Promise<{ household: HouseholdShare | null }> {
  return put<{ household: HouseholdShare | null }>(`/api/ai/deals/${encodeURIComponent(dealId)}/home`, { shared }, QUIET);
}
