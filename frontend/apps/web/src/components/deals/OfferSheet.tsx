'use client';

// An offer for discussion (drawing 21; contract 05, sections 3 and 10): the total, the time, who does and brings what, and
// listed extras. Then what it says and comes to, in the server's words, before it is sent. It is never kept to send later.

import { useEffect, useState } from 'react';
import { deals } from '@pantopus/api';
import DecisionSheet from '@/components/decision/DecisionSheet';
import { useOnlineStatus } from '@/components/map/OfflineIndicator';
import { isPayoutError } from '@/components/gigs/priceWords';
import Link from '@/components/takenCareOf/OnlineLink';
import { FILLED_BUTTON, TEXT_BUTTON } from '@/components/takenCareOf/parts';
import ClockNote from './ClockNote';
import ExtrasBody from './ExtrasBody';
import { extrasOf } from './bid';
import { lengthChoices, offerDraft, offerGig, offerProblem, offerTerms, type OfferDraft } from './offer';
import OfferCard from './OfferCard';
import { Caption, FIELD, FIELDS, FieldRow, InfoCard, Lines, Note, OneOf, SheetButtons, centsOf, dollarsOf } from './parts';
import TalkMoney from './TalkMoney';
import TimeFields from './TimeFields';
import type { Went } from './useTalk';
import { NOT_CONFIRMED, OFFLINE_NOT_SENT, isRefusal, reasonOf, statusOf } from './words';

export interface OfferStart {
  form: deals.TalkForm;
  /** The discussion it goes on in, the bid it answers, or (a helper's first) neither. */
  about: { talk_id?: string; bid_id?: string };
  /** "Suggest a change to Alex" */
  title: string;
  /** What it answers: "$85 · 10–11 AM". */
  table?: { label: string; value: string } | null;
  poster: boolean;
}

export default function OfferSheet({ gigId, start, onClose, onSend, onStale }: {
  gigId: string; start: OfferStart | null; onClose: () => void;
  onSend: (terms: deals.TalkTerms) => Promise<Went>;
  /** The page behind it has moved on: it closes, and the words are said there. */
  onStale: (words: string) => void;
}) {
  const offline = !useOnlineStatus().isOnline;
  const [draft, setDraft] = useState<OfferDraft | null>(null);
  const [view, setView] = useState<'form' | 'extras' | 'preview'>('form');
  const [seen, setSeen] = useState<{ terms: deals.TalkTerms; preview: deals.TalkPreview } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  /** What stands in the way is how they get paid. */
  const [payout, setPayout] = useState(false);
  const [working, setWorking] = useState(false);
  const form = start?.form ?? null;
  useEffect(() => { if (form) { setDraft(offerDraft(form)); setView('form'); setSeen(null); setProblem(null); setWorking(false); } }, [form]);

  const change = (part: Partial<OfferDraft>) => { setProblem(null); setPayout(false); setDraft((now) => (now ? { ...now, ...part } : now)); };
  const said = problem ? <InfoCard tone="warn" title={problem} status testId="offer.problem">{payout ? <Link href="/app/settings/payments" className={TEXT_BUTTON}>Open payments</Link> : null}</InfoCard> : null;
  const look = async () => {
    if (!start || !draft || working) return;
    const wrong = offerProblem(start.form, draft);
    if (wrong) { setProblem(wrong); return; }
    const terms = offerTerms(start.form, draft);
    setWorking(true); setProblem(null);
    try {
      const preview = await deals.previewOffer(gigId, start.about, terms);
      setSeen({ terms, preview }); setView('preview');
    } catch (error) {
      if (statusOf(error) === 409) onStale(reasonOf(error)); else setProblem(isRefusal(error) || (statusOf(error) ?? 0) >= 500 ? (error as Error).message : 'We couldn’t check this. Try again.');
    } finally {
      setWorking(false);
    }
  };
  const send = async () => {
    if (!seen || working) return;
    setWorking(true); setProblem(null);
    const went = await onSend(seen.terms).catch(() => ({ talk: null, words: NOT_CONFIRMED, stale: false }) as Went);
    setWorking(false);
    if (!went.words) return;
    if (went.stale) { onStale(went.words); return; }
    setProblem(went.words); setPayout(isPayoutError(went.error));
    // What was refused is changed in the form; what may only have got lost is sent again from here.
    if (isRefusal(went.error)) setView('form');
  };

  const formBody = (id: string) => {
    if (!start || !draft) return null;
    const gig = offerGig(start.form);
    const total = centsOf(draft.total);
    const extras = extrasOf(draft);
    const hasTime = !!(draft.from || draft.to);
    return (
      <form className="space-y-3.5" data-testid="offer" onSubmit={(event) => { event.preventDefault(); event.stopPropagation(); void look(); }}>
        <h2 id={id} tabIndex={-1} className="break-words pr-10 text-[21px] font-bold leading-7 text-app-text outline-none">{start.title}</h2>
        {start.table ? <Lines rows={[start.table]} testId="offer.table" /> : null}
        <Caption>Your offer</Caption>
        <div className={FIELDS}>
          <FieldRow label="Total, with extras">
            {(field) => <span className="flex items-center gap-1.5"><span aria-hidden className="text-[16px] font-semibold text-app-text-secondary">$</span><input id={field} inputMode="decimal" autoComplete="off" value={draft.total} onChange={(event) => change({ total: event.target.value.replace(/[^\d.]/g, '').slice(0, 9) })} className={`w-28 min-w-0 text-right max-[260px]:w-20 max-[260px]:!px-2 ${FIELD}`} data-testid="offer.total" /></span>}
          </FieldRow>
        </div>
        <Note>This is for discussion. Nothing is booked.</Note>
        <Caption>When</Caption>
        <div className={FIELDS}>
          <TimeFields gig={gig} value={draft} onChange={change} label="Time" chose={start.poster ? 'You chose' : 'The poster chose'} testId="offer" />
          {hasTime ? null : (
            <FieldRow label="Or how long">
              {(field) => <select id={field} value={draft.length} onChange={(event) => change({ length: event.target.value })} className={FIELD} data-testid="offer.length"><option value="">Not said</option>{lengthChoices(draft.length).map((one) => <option key={one.value} value={one.value}>{one.label}</option>)}</select>}
            </FieldRow>
          )}
        </div>
        {start.form.rows.length ? (
          <>
            <Caption>What’s included</Caption>
            <div className={FIELDS}>
              {start.form.rows.map((row) => <OneOf key={row.key} label={row.label} options={row.choices.map((choice) => ({ value: choice.answer, label: choice.label }))} value={draft.answers[row.key] ?? null} onChange={(answer) => change({ answers: { ...draft.answers, [row.key]: answer } })} testId={`offer.row.${row.key}`} />)}
            </div>
          </>
        ) : null}
        {start.form.extras.length ? <Lines rows={[{ label: 'Extras', value: extras.length ? extras.map((item) => dollarsOf(item.amount_cents)).join(' + ') : 'None', onPress: () => setView('extras'), testId: 'offer.extras' }]} /> : null}
        <SheetButtons>
          {said}
          {offline ? <InfoCard tone="warn" title={OFFLINE_NOT_SENT} status /> : null}
          <button type="submit" disabled={working || offline || !total} className={`min-h-[52px] w-full text-[17px] ${FILLED_BUTTON}`} data-testid="offer.look">{working ? 'Checking…' : 'See what changes'}</button>
          <button type="button" onClick={onClose} disabled={working} className={`w-full justify-center ${TEXT_BUTTON}`}>Not now</button>
        </SheetButtons>
      </form>
    );
  };
  const previewBody = (id: string) => (!seen ? null : (
    <div className="space-y-3.5" data-testid="offer.preview">
      <h2 id={id} tabIndex={-1} className="break-words pr-10 text-[21px] font-bold leading-7 text-app-text outline-none">{seen.preview.title}</h2>
      <OfferCard by="You, for discussion" offer={seen.preview.offer} testId="offer.card" />
      <ClockNote zone={start?.form.time_zone} />
      <TalkMoney money={seen.preview.money} />
      <Note testId="offer.turns">{seen.preview.turns_line}</Note>
      <Note>{seen.preview.note}</Note>
      <SheetButtons>
        {said}
        {offline ? <InfoCard tone="warn" title={OFFLINE_NOT_SENT} status /> : null}
        <button type="button" onClick={() => { void send(); }} disabled={working || offline} className={`min-h-[52px] w-full text-[17px] ${FILLED_BUTTON}`} data-testid="offer.send">{working ? 'Sending…' : seen.preview.button}</button>
        <button type="button" onClick={() => { setProblem(null); setView('form'); }} disabled={working} className={`w-full justify-center ${TEXT_BUTTON}`} data-testid="offer.edit">Edit offer</button>
      </SheetButtons>
    </div>
  ));
  return (
    <DecisionSheet onClose={() => { if (!working) onClose(); }} opened={!start || !draft ? null : {
      kind: 'other', name: `offer:${view}`, body: (id) => (view === 'preview' ? previewBody(id)
        : view === 'extras' ? <ExtrasBody id={id} list={start.form.extras} value={draft.extras} total={centsOf(draft.total)} poster={start.poster} onSave={(extras) => { change({ extras }); setView('form'); }} onBack={() => setView('form')} />
          : formBody(id)),
    }} />
  );
}
