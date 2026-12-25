/** Pages whose answers stand at the right edge, where the round buttons would cover them. Chat stays in the bar at the top. */
export const isDealRoom = (pathname: string): boolean => /^\/app\/(?:deals|gigs\/[^/]+\/(?:bids|talks)|marketplace\/[^/]+\/(?:offers|talks|ask))(?:\/|$)/.test(pathname);
/** Compare bids, and one bid's page: only for whoever posted the task. */
export const bidsPath = (gigId: string): string => `/app/gigs/${encodeURIComponent(gigId)}/bids`;
export const bidPath = (gigId: string, bidId: string): string => `${bidsPath(gigId)}/${encodeURIComponent(bidId)}`;
/** One offer for discussion: only for its two people. */
export const talkPath = (gigId: string, talkId: string): string => `/app/gigs/${encodeURIComponent(gigId)}/talks/${encodeURIComponent(talkId)}`;
export const FIND_WORK_PATH = '/app/deals/find-work';
export const dealPath = (id: string): string => `/app/deals/${encodeURIComponent(id)}`;
