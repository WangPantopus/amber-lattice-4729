'use client';

// A helper's way to discuss a task before they bid (drawing 26B; contract 05, section 6): "Suggest terms first" beside the
// bid, or the discussion there is, above it. By hand, without any AI.

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { deals } from '@pantopus/api';
import { QUIET_BUTTON } from '@/components/takenCareOf/parts';
import { toast } from '@/components/ui/toast-store';
import { TalkCard } from './CompareBids';
import OfferSheet, { type OfferStart } from './OfferSheet';
import { Note } from './parts';
import { talkPath } from './paths';
import { useTalkStep } from './useTalk';

const LIVE = ['open', 'agreed'];
export const isLiveTalk = (talk: deals.TalkItem | null | undefined): boolean => !!talk && LIVE.includes(talk.state);

/** The discussion there is: "$85 on the table. Waiting for Maya." */
export function MyTalk({ talk }: { talk: deals.TalkItem }) {
  return <TalkCard href={talkPath(talk.gig_id, talk.id)} line={isLiveTalk(talk) ? <><span className="font-semibold text-app-text">{talk.line}</span> · {talk.status_line}</> : talk.status_line} state={talk.state} badge={talk.badge} testId="bid.talk" />;
}

/** The second button, under "Send a bid". */
export function SuggestTerms({ gigId, start }: { gigId: string; start: NonNullable<deals.TalkList['start']> }) {
  const router = useRouter();
  const step = useTalkStep(gigId);
  const [open, setOpen] = useState<OfferStart | null>(null);
  const send = async (terms: deals.TalkTerms) => {
    const went = await step({
      what: terms, send: (request_id) => deals.beginTalk(gigId, { request_id, terms }),
      lookUp: async () => { const mine = (await deals.getTalks(gigId)).talks[0]; return mine ? deals.getTalk(gigId, mine.id) : null; },
    });
    const opens = went.words ? went.other : went.talk?.id;
    if (opens) {
      setOpen(null);
      if (went.words) toast.info(went.words); else toast.success('Sent. Nothing is booked.');
      router.push(talkPath(gigId, opens));
    }
    return went;
  };
  return (
    <div className="space-y-1.5" data-testid="bid.suggestTerms">
      <button type="button" onClick={() => setOpen({ form: start.form, about: {}, title: start.label, poster: false })} className={`w-full ${QUIET_BUTTON}`} data-testid="bid.suggestTerms.open">{start.label}</button>
      <Note>{start.line}</Note>
      <OfferSheet gigId={gigId} start={open} onClose={() => setOpen(null)} onStale={(words) => { setOpen(null); toast.error(words); }} onSend={send} />
    </div>
  );
}
