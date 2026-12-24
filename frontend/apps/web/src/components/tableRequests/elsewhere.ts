// "Ask somewhere else" (contract 15, 6.3 and 6.5): the next café is found where businesses are found, and what was wanted waits in
// this open page alone until its "Ask for a table" is pressed. Nothing of it is in an address or kept in the browser.

import { doorwayListHref } from '@/lib/doorway';

export interface WantedTable { at: string; people: number; planId: string | null }
let wanted: WantedTable | null = null;

export function remember(action: { at?: string; people?: number; plan_id?: string | null }): void {
  wanted = action.at && action.people ? { at: action.at, people: action.people, planId: action.plan_id ?? null } : null;
}
/** What to fill in, while its time is still ahead. */
export const wantedTable = (): WantedTable | null => (wanted && Date.parse(wanted.at) > Date.now() ? wanted : null);
export const forgetWanted = () => { wanted = null; };

/** Order, book & shop, looking for cafés: it is there for everybody, with a home here or not. */
export const ELSEWHERE = doorwayListHref('café');
