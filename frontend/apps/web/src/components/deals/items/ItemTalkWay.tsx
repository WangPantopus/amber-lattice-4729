'use client';

// A buyer's way into a discussion, on the listing (drawing 29A; contract 07, section 9): "Suggest terms first" beside today's
// offer, or the discussion there is.

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { dealItems } from '@pantopus/api';
import { QUIET_BUTTON } from '@/components/takenCareOf/parts';
import { toast } from '@/components/ui/toast-store';
import { TalkCard } from '../CompareBids';
import ItemTermsSheet, { type TermsStart } from './ItemTermsSheet';
import { itemTalkPath } from './paths';
import { useItemTalkStep, useItemTalks } from './useItemTalk';

export default function ItemTalkWay({ listingId, className = '' }: { listingId: string; className?: string }) {
  const router = useRouter();
  const read = useItemTalks(listingId, true);
  const step = useItemTalkStep(listingId);
  const [start, setStart] = useState<TermsStart | null>(null);
  const list = read.data;
  const talk = list?.talks[0] ?? null;
  const way = list?.start ?? null;
  if (!talk && !way && !start) return null;
  return (
    <div className={className} data-testid="item.talkWay">
      {talk ? <TalkCard href={itemTalkPath(listingId, talk.id)} state={talk.state} line={<><span className="font-semibold text-app-text">{talk.line}</span> · {talk.status_line}</>} testId="item.talk" />
        : way ? (
          <>
            <button type="button" onClick={() => setStart({ form: way.form, about: {}, title: 'Suggest terms', buyer: true })} className={`w-full ${QUIET_BUTTON}`} data-testid="item.suggest">{way.label}</button>
            <p className="mt-1.5 px-1 text-center text-[14px] leading-5 text-app-text-secondary">{way.line}</p>
          </>
        ) : null}
      <ItemTermsSheet listingId={listingId} start={start} onClose={() => setStart(null)} onStale={(words) => { setStart(null); toast.error(words); void read.refetch(); }} onSend={async (terms) => {
        const went = await step({
          what: ['begin', terms], send: (request_id) => dealItems.beginItemTalk(listingId, { request_id, terms }),
          lookUp: async () => { const now = (await dealItems.getItemTalks(listingId)).talks[0]; return now ? dealItems.getItemTalk(listingId, now.id) : null; },
        });
        const opens = went.words ? went.other : went.talk?.id;
        if (opens) { setStart(null); if (went.words) toast.info(went.words); else toast.success('Sent.'); router.push(itemTalkPath(listingId, opens)); }
        return went;
      }} />
    </div>
  );
}
