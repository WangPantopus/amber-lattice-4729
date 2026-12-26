// "Review offer" on a private match opens the thing's own page with its offer form (contract 08, section 3). The time is handed over in memory, never in
// the address, and only to the page the press leads to: a later visit starts empty.

import type { privateItems } from '@pantopus/api';

let handed: { id: string; start: privateItems.PrivateOfferStart; at: number } | null = null;
export const handOffer = (id: string, start: privateItems.PrivateOfferStart) => { handed = { id, start, at: Date.now() }; };
export function takeOffer(id: string): privateItems.PrivateOfferStart | null {
  const mine = handed && handed.id === id && Date.now() - handed.at < 15_000 ? handed.start : null;
  if (mine) handed = null;
  return mine;
}
/** A private thing's own page, the one it has today. */
export const privatePath = (id: string): string => `/app/dispatch/${encodeURIComponent(id)}`;
