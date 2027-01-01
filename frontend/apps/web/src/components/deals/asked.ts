// From "Ask Pantopus" to a sheet or the composer (drawing 85; 19-short-sheet-contract.md, section 3): what the card in the chat had, for the page the
// press leads to. In memory alone and for a moment: a limit may be in it, so it is never in an address and never stored.

import type { deals } from '@pantopus/api';

let sheet: { card: deals.CardBehind; at: number } | null = null;
let task: { task: deals.AskedTask; terms: Partial<deals.PosterTerms>; said: string[]; at: number } | null = null;
const FRESH_MS = 15_000;
const fresh = (at: number) => Date.now() - at < FRESH_MS;

export const keepAsked = (card: deals.CardBehind) => { sheet = { card, at: Date.now() }; };
/** For this role, and for this task or listing. A later visit starts empty. */
export const takeAsked = (role: string, subjectId: string | null = null): deals.CardBehind | null => (sheet && fresh(sheet.at) && sheet.card.role === role && (!subjectId || sheet.card.subject?.id === subjectId) ? sheet.card : null);
export const keepAskedTask = (asked: { task: deals.AskedTask; terms: Partial<deals.PosterTerms>; said: string[] }) => { task = { ...asked, at: Date.now() }; };
export const takeAskedTask = () => (task && fresh(task.at) ? task : null);
