'use client';

// An offer about an item for discussion (drawing 34; contract 07, section 9): the same fields as an offer that is sent, without
// a note and without "open until", then what it says and comes to in the server's words. It is never kept to send later.

import { useEffect, useState } from 'react';
import { dealItems } from '@pantopus/api';
import DecisionSheet from '@/components/decision/DecisionSheet';
import { useOnlineStatus } from '@/components/map/OfflineIndicator';
import Link from '@/components/takenCareOf/OnlineLink';
import { FILLED_BUTTON, TEXT_BUTTON } from '@/components/takenCareOf/parts';
import ClockNote from '../ClockNote';
import { InfoCard, Lines, Note, SheetButtons } from '../parts';
import TalkMoney from '../TalkMoney';
import { useHeld } from '../useHeld';
import type { WentOf } from '../useTalk';
import { NOT_CONFIRMED, OFFLINE_NOT_SENT, codeOf, isRefusal, reasonOf, statusOf } from '../words';
import ItemOfferCard from './ItemOfferCard';
import { termsDraft, termsOf, termsProblem, type TermsDraft } from './terms';
import TermsFields from './TermsFields';

export interface TermsStart {
  form: dealItems.ItemTalkForm;
  /** The discussion it goes on in, the offer it answers, or (a buyer's first) neither. */
  about: { talk_id?: string; offer_id?: string };
  title: string;
  table?: { label: string; value: string } | null;
  buyer: boolean;
}
export type ItemWent = WentOf<dealItems.ItemTalk>;

export default function ItemTermsSheet({ listingId, start, onClose, onSend, onStale }: {
  listingId: string; start: TermsStart | null; onClose: () => void; onSend: (terms: dealItems.ItemTalkForm['terms']) => Promise<ItemWent>;
  /** The page behind it has moved on: it closes, and the words are said there. */
  onStale: (words: string) => void;
}) {
  const offline = !useOnlineStatus().isOnline;
  const [draft, setDraft] = useState<TermsDraft | null>(null);
  const [seen, setSeen] = useState<{ terms: dealItems.ItemTalkForm['terms']; preview: dealItems.ItemTalkPreview } | null>(null);
  const [problem, setProblem] = useState<{ words: string; home?: boolean } | null>(null);
  const [working, setWorking] = useState(false);
  const form = start?.form ?? null;
  const held = useHeld(seen ? 'preview' : 'form');
  useEffect(() => { if (form) { setDraft(termsDraft(form, form.terms)); setSeen(null); setProblem(null); setWorking(false); } }, [form]);
  const change = (part: Partial<TermsDraft>) => { setProblem(null); setDraft((now) => (now ? { ...now, ...part } : now)); };
  const refused = (error: unknown) => setProblem({ words: isRefusal(error) || (statusOf(error) ?? 0) >= 500 ? (error as Error).message : 'We couldn’t check this. Try again.', home: codeOf(error) === 'HOME_NEEDED' });
  const look = async () => {
    if (!start || !draft || working || held) return;
    const wrong = termsProblem(start.form, draft, { free: false, anyTime: false });
    if (wrong) { setProblem({ words: wrong }); return; }
    const { expires_at: _none, ...terms } = termsOf(start.form, start.form.terms.facts_version, draft, { free: false });
    setWorking(true); setProblem(null);
    try { setSeen({ terms, preview: await dealItems.previewItemTalk(listingId, start.about, terms) }); } catch (error) {
      if (statusOf(error) === 409 && !['OUT_OF_REACH', 'NO_PICKUP', 'NO_DELIVERY'].includes(codeOf(error) ?? '')) onStale(reasonOf(error)); else refused(error);
    } finally { setWorking(false); }
  };
  const send = async () => {
    if (!seen || working || held) return;
    setWorking(true); setProblem(null);
    const went = await onSend(seen.terms).catch(() => ({ talk: null, words: NOT_CONFIRMED, stale: false }) as ItemWent);
    setWorking(false);
    if (!went.words) return;
    if (went.stale) { onStale(went.words); return; }
    setProblem({ words: went.words, home: codeOf(went.error) === 'HOME_NEEDED' });
    // What was refused is changed in the form; what may only have got lost is sent again from here.
    if (isRefusal(went.error)) setSeen(null);
  };
  const said = problem ? <InfoCard tone="warn" title={problem.words} status testId="itemTerms.problem">{problem.home ? <Link href="/app/homes/new" className={TEXT_BUTTON}>Add your home</Link> : null}</InfoCard> : null;
  const away = offline ? <InfoCard tone="warn" title={OFFLINE_NOT_SENT} status /> : null;
  return (
    <DecisionSheet onClose={() => { if (!working) onClose(); }} opened={!start || !draft ? null : {
      kind: 'other', name: `item-terms:${seen ? 'preview' : 'form'}`, body: (id) => (seen ? (
        <div className="space-y-3.5" data-testid="itemTerms.preview">
          <h2 id={id} tabIndex={-1} className="break-words pr-10 text-[21px] font-bold leading-7 text-app-text outline-none">{seen.preview.title}</h2>
          <ItemOfferCard by="You, for discussion" offer={seen.preview.offer} testId="itemTerms.card" />
          <ClockNote zone={start.form.time_zone} where="where it is" />
          <TalkMoney money={seen.preview.money} />
          <Note testId="itemTerms.turns">{seen.preview.turns_line}</Note>
          <Note>{seen.preview.note}</Note>
          <SheetButtons>
            {said}{away}
            <button type="button" onClick={() => { void send(); }} disabled={working || offline || held} className={`min-h-[52px] w-full text-[17px] ${FILLED_BUTTON}`} data-testid="itemTerms.send">{working ? 'Sending…' : seen.preview.button}</button>
            <button type="button" onClick={() => { setProblem(null); setSeen(null); }} disabled={working} className={`w-full justify-center ${TEXT_BUTTON}`} data-testid="itemTerms.edit">Edit offer</button>
          </SheetButtons>
        </div>
      ) : (
        <form className="space-y-3.5" data-testid="itemTerms" onSubmit={(event) => { event.preventDefault(); event.stopPropagation(); void look(); }}>
          <h2 id={id} tabIndex={-1} className="break-words pr-10 text-[21px] font-bold leading-7 text-app-text outline-none">{start.title}</h2>
          {start.table ? <Lines rows={[start.table]} testId="itemTerms.table" /> : null}
          <Note>This is for discussion. Nothing is sold.</Note>
          <TermsFields choices={start.form} draft={draft} onChange={change} free={false} anyTime={false} buyer={start.buyer} testId="itemTerms" />
          <SheetButtons>
            {said}{away}
            <button type="submit" disabled={working || offline || held} className={`min-h-[52px] w-full text-[17px] ${FILLED_BUTTON}`} data-testid="itemTerms.look">{working ? 'Checking…' : 'See what changes'}</button>
            <button type="button" onClick={onClose} disabled={working} className={`w-full justify-center ${TEXT_BUTTON}`}>Not now</button>
          </SheetButtons>
        </form>
      )),
    }} />
  );
}
