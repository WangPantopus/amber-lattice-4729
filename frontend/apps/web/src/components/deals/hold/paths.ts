import { dealPath } from '../paths';

/** "Reserve one match for me", and the hold apart from it, for one search. */
export const allowPath = (dealId: string): string => `${dealPath(dealId)}/allow`;
/** The hours of what they allowed, on the same page. */
export const hoursPath = (dealId: string): string => `${allowPath(dealId)}?change=hours`;
/** An offer names the search by the server's own address. */
export function hoursPathOf(address: string): string | null {
  const id = address.match(/\/deals\/([^/?]+)\/hold-permission\/hours/)?.[1];
  return id ? hoursPath(decodeURIComponent(id)) : null;
}
/** "See permission and receipt", of one purchase. */
export const receiptPath = (offerId: string): string => `/app/hold-receipts/${encodeURIComponent(offerId)}`;
