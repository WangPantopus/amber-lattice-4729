// "Ask somewhere else" (contract 15, 6.3 and 6.5): the next café is found where businesses are found, and what was wanted waits in
// this open page alone, for half an hour or until one is asked. Nothing of it is in an address or kept in the browser.

import { doorwayListHref } from '@/lib/doorway';

export interface WantedTable { at: string; people: number; planId: string | null }
let wanted: (WantedTable & { until: number }) | null = null;
/** Longer than this and it was another evening's plan. */
const KEPT_MS = 30 * 60_000;

export function remember(action: { at?: string; people?: number; plan_id?: string | null }): void {
  wanted = action.at && action.people ? { at: action.at, people: action.people, planId: action.plan_id ?? null, until: Date.now() + KEPT_MS } : null;
}
/** What to fill in at every café looked at next, until one is asked. */
export const wantedTable = (): WantedTable | null => (wanted && wanted.until > Date.now() && Date.parse(wanted.at) > Date.now() ? wanted : null);
export const forgetWanted = () => { wanted = null; };

/** Order, book & shop, looking for cafés: it is there for everybody, with a home here or not. */
export const ELSEWHERE = doorwayListHref('café');
