/** Compare bids, and one bid's page: only for whoever posted the task. */
export const bidsPath = (gigId: string): string => `/app/gigs/${encodeURIComponent(gigId)}/bids`;
export const bidPath = (gigId: string, bidId: string): string => `${bidsPath(gigId)}/${encodeURIComponent(bidId)}`;
export const FIND_WORK_PATH = '/app/deals/find-work';
export const dealPath = (id: string): string => `/app/deals/${encodeURIComponent(id)}`;
