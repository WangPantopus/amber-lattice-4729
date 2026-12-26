'use client';

// A discussion where it is read: on a page of its own, or beside the bids. What it says before it is there, and when it can't be.

import { useEffect, useRef } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { getAuthToken } from '@pantopus/api';
import AgeLine from '@/components/takenCareOf/AgeLine';
import Link from '@/components/takenCareOf/OnlineLink';
import { CouldNotLoad, PageFrame, RowsWaiting, TEXT_BUTTON } from '@/components/takenCareOf/parts';
import { useHydrated } from '@/hooks/useHydrated';
import { InfoCard } from './parts';
import { bidsPath } from './paths';
import TalkView from './TalkView';
import { useTalk } from './useTalk';
import { NOT_LOADED, isRefusal, reasonOf, statusOf } from './words';

const taskPath = (gigId: string) => `/app/gigs/${encodeURIComponent(gigId)}`;

export function TalkPane({ gigId, talkId, scoped }: { gigId: string; talkId: string; /** Compare bids is there to go back to. */ scoped: boolean }) {
  const read = useTalk(gigId, talkId);
  const talk = read.data;
  // The keyboard goes to the person's name once, when it opens.
  const named = useRef<string | null>(null);
  useEffect(() => {
    if (!talk || named.current === talk.id) return;
    named.current = talk.id;
    document.getElementById('talk-name')?.focus({ preventScroll: true });
  }, [talk]);
  if (!talk) {
    if (!read.isError && read.fetchStatus !== 'paused') return <RowsWaiting rows={3} label="Loading" />;
    if (isRefusal(read.error)) return <InfoCard tone="plain" title={statusOf(read.error) === 404 ? 'This isn’t here any more.' : reasonOf(read.error)} line={statusOf(read.error) === 404 ? 'It has ended, or it’s between other people.' : undefined} testId="talk.gone"><Link href={taskPath(gigId)} className={TEXT_BUTTON}>See the task</Link></InfoCard>;
    return <CouldNotLoad title={NOT_LOADED} body="It may be your connection, or it may be us." trying={read.isFetching} onRetry={() => { void read.refetch(); }} testId="talk.error" />;
  }
  // Once it is booked, the task itself says what comes next.
  const back = talk.you === 'poster' && scoped && talk.state !== 'committed' ? { href: bidsPath(gigId), label: 'Compare bids' } : { href: taskPath(gigId), label: 'See the task' };
  return <><AgeLine readAt={read.dataUpdatedAt} updating={read.isFetching} /><TalkView key={talk.id} talk={talk} back={back} /></>;
}

/** On a page of its own: a phone, and a helper's on any width. It opens for its two people whatever the switch says. */
export default function TalkPage({ gigId, talkId, scoped }: { gigId: string; talkId: string; scoped: boolean }) {
  const router = useRouter();
  const pathname = usePathname();
  const hydrated = useHydrated();
  const signedIn = hydrated && !!getAuthToken();
  useEffect(() => { if (hydrated && !signedIn) router.replace(`/login?redirectTo=${encodeURIComponent(pathname)}`); }, [hydrated, signedIn, router, pathname]);
  const talk = useTalk(gigId, talkId, signedIn).data;
  // What draws this is the layout, so the browser doesn't go to the top by itself.
  useEffect(() => { window.scrollTo(0, 0); }, [talkId]);
  return (
    <PageFrame title={talk?.title ?? 'For discussion'} back={talk?.you === 'poster' && scoped ? bidsPath(gigId) : taskPath(gigId)} testId="talk.screen">
      {signedIn ? <TalkPane gigId={gigId} talkId={talkId} scoped={scoped} /> : <RowsWaiting rows={3} label="Loading" />}
    </PageFrame>
  );
}
