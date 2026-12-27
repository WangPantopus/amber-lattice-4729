import { dealPath } from '../paths';

/** "Reserve one match for me", and the hold apart from it, for one search. */
export const allowPath = (dealId: string): string => `${dealPath(dealId)}/allow`;
/** "See permission and receipt", of one purchase. */
export const receiptPath = (offerId: string): string => `/app/hold-receipts/${encodeURIComponent(offerId)}`;
