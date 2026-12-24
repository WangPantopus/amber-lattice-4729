// "Ask somewhere else" (contract 15, 6.3 and 6.5): the next café is found where cafés are found, and what was wanted waits in
// this open page alone until its "Ask for a table" is pressed. Nothing of it is in an address or kept in the browser.

import { useFindingThings } from '@/lib/takenCareOf';

export interface WantedTable { at: string; people: number; planId: string | null }
let wanted: WantedTable | null = null;

export function remember(action: { at?: string; people?: number; plan_id?: string | null }): void {
  wanted = action.at && action.people ? { at: action.at, people: action.people, planId: action.plan_id ?? null } : null;
}
/** What to fill in, while its time is still ahead. */
export const wantedTable = (): WantedTable | null => (wanted && Date.parse(wanted.at) > Date.now() ? wanted : null);
export const forgetWanted = () => { wanted = null; };

export const elsewherePath = (finding: boolean) => (finding ? '/app/today?find=eat' : '/app/discover');
export const useElsewhere = () => elsewherePath(useFindingThings().on);
