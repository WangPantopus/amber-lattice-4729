'use client';

// A task's bids and its offers for discussion, from the address. With room for both, a poster reads either beside the list,
// which stays where it was; on a phone, and for a helper, a discussion is a page of its own.

import { usePathname } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import { useBeside } from '@/components/takenCareOf/useTwoColumns';
import { useGigScope } from '@/lib/takenCareOf';
import CompareBids from './CompareBids';
import { COMPARE_KEY } from './keys';
import { talkPath } from './paths';
import TalkPage from './TalkPane';
import { useGigRoom, useTalk } from './useTalk';

export default function DealRoom({ gigId }: { gigId: string }) {
  useGigRoom(gigId);
  const pathname = usePathname();
  const client = useQueryClient();
  const wide = useBeside();
  const scope = useGigScope().on;
  const talks = talkPath(gigId, '');
  const talkId = pathname.startsWith(talks) ? decodeURIComponent(pathname.slice(talks.length).replace(/\/$/, '')) || null : null;
  const talk = useTalk(gigId, talkId).data;
  // Whoever has the bids on this page already is the one who posted the task.
  const poster = talk ? talk.you === 'poster' : !!client.getQueryData([...COMPARE_KEY, gigId]);
  if (talkId && !(wide && scope && poster)) return <TalkPage gigId={gigId} talkId={talkId} scoped={scope} />;
  return <CompareBids gigId={gigId} talkId={talkId} />;
}
