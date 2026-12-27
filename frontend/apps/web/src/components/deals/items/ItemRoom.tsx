'use client';

// One item's offers and its discussions, from the address. With room for both, its seller reads a discussion beside the list of
// offers, which stays where it was; on a phone, and for a buyer, a discussion is a page of its own.

import { usePathname } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import { useBeside } from '@/components/takenCareOf/useTwoColumns';
import { useDealItems } from '@/lib/takenCareOf';
import InboxPage from './InboxPage';
import ItemTalkPage, { ItemTalkPane } from './ItemTalkView';
import { itemTalkPath } from './paths';
import { INBOX_KEY } from './useItems';
import { useItemTalk } from './useItemTalk';

export default function ItemRoom({ listingId }: { listingId: string }) {
  const pathname = usePathname();
  const client = useQueryClient();
  const wide = useBeside();
  const itemsOn = useDealItems().on;
  const talks = itemTalkPath(listingId, '');
  const talkId = pathname.startsWith(talks) ? decodeURIComponent(pathname.slice(talks.length).replace(/\/$/, '')) || null : null;
  const talk = useItemTalk(listingId, talkId).data;
  // Whoever has the offers on this page already is the one who sells it.
  const seller = talk ? talk.you === 'seller' : !!client.getQueryData([...INBOX_KEY, listingId]);
  if (!talkId) return <InboxPage listingId={listingId} />;
  if (!(wide && itemsOn && seller)) return <ItemTalkPage listingId={listingId} talkId={talkId} />;
  return <InboxPage listingId={listingId} beside={{ row: `talk:${talkId}`, body: <ItemTalkPane key={talkId} listingId={listingId} talkId={talkId} /> }} />;
}
