'use client';

// "What I'd offer" (drawing 25A; contract 05, section 7.3): for a poster who lets Pantopus only compare, what it would have
// sent, which it didn't. "Look at it" fills the sheet in; the poster changes it and sends it themself.

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { deals } from '@pantopus/api';
import { TEXT_BUTTON } from '@/components/takenCareOf/parts';
import { toast } from '@/components/ui/toast-store';
import { useDealsChanged } from './DealControls';
import OfferSheet, { type OfferStart } from './OfferSheet';
import { Caption, Note } from './parts';
import { talkPath } from './paths';
import { AskSheet } from './QuestionSheets';
import { useTalkStep } from './useTalk';

type Item = NonNullable<deals.Deal['would_offer']>[number];
const ABOUT: Record<string, string> = { time: 'What time it would be', duration: 'How long it takes' };

export default function WouldOffer({ gigId, items }: { gigId: string; items: Item[] }) {
  const router = useRouter();
  const changed = useDealsChanged();
  const step = useTalkStep(gigId);
  const [open, setOpen] = useState<{ item: Item; offer?: OfferStart; ask?: deals.AskItem[] } | null>(null);
  const [opening, setOpening] = useState<string | null>(null);
  const look = async (item: Item) => {
    if (item.form) { setOpen({ item, offer: { form: item.form, about: { bid_id: item.bid_id }, title: `Suggest a change to ${item.name}`, poster: true } }); return; }
    if (!item.about?.length) return;
    // The names of what is asked are the task's own.
    setOpening(item.bid_id);
    const bid = await deals.compareBids(gigId).then((page) => page.bids.find((one) => one.id === item.bid_id), () => undefined);
    setOpening(null);
    const names = new Map((bid?.propose?.can_ask ?? []).map((one) => [one.id, one.label]));
    const rows = new Map((bid?.rows ?? []).map((row) => [row.key, row.text.replace(/: not said$/, '')]));
    setOpen({ item, ask: item.about.map((id) => ({ id, label: names.get(id) ?? rows.get(id) ?? ABOUT[id] ?? id })) });
  };
  const begin = async (body: { terms: deals.TalkTerms } | { about: string[] }) => {
    const bidId = String(open?.item.bid_id);
    const went = await step({
      what: [bidId, body], send: (request_id) => deals.beginTalk(gigId, { request_id, bid_id: bidId, ...body }),
      lookUp: async () => { const talk = (await deals.compareBids(gigId)).bids.find((bid) => bid.id === bidId)?.talk; return talk ? deals.getTalk(gigId, talk.id) : null; },
    });
    const opens = went.words ? went.other : went.talk?.id;
    if (opens) {
      setOpen(null);
      if (went.words) toast.info(went.words); else toast.success(`Sent to ${open?.item.name}.`);
      router.push(talkPath(gigId, opens));
    }
    return went;
  };
  const stale = (words: string) => { setOpen(null); toast.error(words); changed(); };
  return (
    <section aria-label="What I’d offer" className="space-y-2.5" data-testid="deal.wouldOffer">
      <Caption>What I’d offer</Caption>
      <ul className="space-y-2.5">
        {items.map((item) => (
          <li key={item.bid_id} className="rounded-xl border border-app-border bg-app-surface px-3.5 py-2.5">
            <p className="text-[15px] font-bold leading-6 text-app-text">{item.name}</p>
            <p className="break-words text-[14px] leading-5 text-app-text-secondary">{item.line}</p>
            <button type="button" onClick={() => { void look(item); }} disabled={opening !== null} className={`-ml-2 ${TEXT_BUTTON}`} data-testid="deal.wouldOffer.look">{opening === item.bid_id ? 'Opening…' : 'Look at it'}<span className="sr-only">: {item.name}</span></button>
          </li>
        ))}
      </ul>
      <Note>I sent nothing. You can change it before you send it yourself.</Note>
      <OfferSheet gigId={gigId} start={open?.offer ?? null} onClose={() => setOpen(null)} onStale={stale} onSend={(terms) => begin({ terms })} />
      <AskSheet name={open?.item.name ?? ''} line={`${open?.item.name ?? ''}’s bid doesn’t say ${open?.ask?.length === 1 ? 'this' : 'these'} yet.`} items={open?.ask ?? []} open={!!open?.ask} onClose={() => setOpen(null)} onStale={stale} onSend={(about) => begin({ about })} />
    </section>
  );
}
