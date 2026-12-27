import { dealPath } from '../paths';

/** "Reserve one match for me", and the hold apart from it, for one search. */
export const allowPath = (dealId: string): string => `${dealPath(dealId)}/allow`;
/** The hours of what they allowed, on the same page. `back`: opened from a page of ours, which it goes back to. */
export const hoursPath = (dealId: string, back = false): string => `${allowPath(dealId)}?change=hours${back ? '&back=1' : ''}`;
/** "See permission and receipt", of one purchase. */
export const receiptPath = (offerId: string): string => `/app/hold-receipts/${encodeURIComponent(offerId)}`;
