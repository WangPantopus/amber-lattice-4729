'use client';

import InboxPage from './InboxPage';

/** One item's offers, from the address. */
export default function ItemRoom({ listingId }: { listingId: string }) {
  return <InboxPage listingId={listingId} />;
}
