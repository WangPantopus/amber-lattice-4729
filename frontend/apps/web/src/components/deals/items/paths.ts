/** One item's pages in the deal agent: its seller's offers in one list, one of them, a discussion, and what people want to know. */
const of = (listingId: string) => `/app/marketplace/${encodeURIComponent(listingId)}`;
export const listingPath = of;
export const offersPath = (listingId: string): string => `${of(listingId)}/offers`;
export const offerPath = (listingId: string, offerId: string): string => `${offersPath(listingId)}/${encodeURIComponent(offerId)}`;
export const itemTalkPath = (listingId: string, talkId: string): string => `${of(listingId)}/talks/${encodeURIComponent(talkId)}`;
export const askPath = (listingId: string, key?: string | null): string => `${of(listingId)}/ask${key ? `/${encodeURIComponent(key)}` : ''}`;
/** An item changing hands with a held card, for its buyer and its seller. */
export const handoverPath = (listingId: string, offerId: string): string => `${of(listingId)}/handover/${encodeURIComponent(offerId)}`;
