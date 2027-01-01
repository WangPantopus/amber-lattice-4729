/** Pages whose answers stand at the right edge, where the round buttons would cover them. Chat stays in the bar at the top. */
export const isDealRoom = (pathname: string): boolean => /^\/app\/(?:deals|home-searches|gigs\/[^/]+\/(?:bids|talks)|marketplace\/(?:selling|[^/]+\/(?:offers|talks|ask|handover)))(?:\/|$)/.test(pathname);
/** Compare bids, and one bid's page: only for whoever posted the task. */
export const bidsPath = (gigId: string): string => `/app/gigs/${encodeURIComponent(gigId)}/bids`;
export const bidPath = (gigId: string, bidId: string): string => `${bidsPath(gigId)}/${encodeURIComponent(bidId)}`;
/** One offer for discussion: only for its two people. */
export const talkPath = (gigId: string, talkId: string): string => `/app/gigs/${encodeURIComponent(gigId)}/talks/${encodeURIComponent(talkId)}`;
export const FIND_WORK_PATH = '/app/deals/find-work';
export const dealPath = (id: string): string => `/app/deals/${encodeURIComponent(id)}`;
/** "Find it for me": one item to look for. `?search=` starts from a saved search. */
export const FIND_ITEM_PATH = '/app/deals/find-item';
export const findFromSearch = (searchId: string): string => `${FIND_ITEM_PATH}?search=${encodeURIComponent(searchId)}`;
/** A search of the home, for somebody who joined it. */
export const homeSearchPath = (id: string): string => `/app/home-searches/${encodeURIComponent(id)}`;
