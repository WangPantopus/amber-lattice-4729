'use client';

// A buyer's offer on an item (drawing 30, then 05A; contract 07, section 5): the form, then the whole of it as the server reads
// it, then the send. Where the listing changed meanwhile, both are shown and nothing goes out. It is never kept to send later.

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { dealItems } from '@pantopus/api';
import DecisionSheet from '@/components/decision/DecisionSheet';
import { useOnlineStatus } from '@/components/map/OfflineIndicator';
import Link from '@/components/takenCareOf/OnlineLink';
import { FILLED_BUTTON, TEXT_BUTTON } from '@/components/takenCareOf/parts';
import { toast } from '@/components/ui/toast-store';
import ClockNote from '../ClockNote';
import { FIELD, FIELDS, FieldRow, InfoCard, Lines, Note, SheetButtons, dollarsOf } from '../parts';
import { fromField, momentText, toField, whenText } from '../times';
import { useHeld } from '../useHeld';
import { NOT_CONFIRMED, NOT_LOADED, NOT_SENT, OFFLINE_NOT_SENT, codeOf, isRefusal, reasonOf, statusOf, wordsIn } from '../words';
import TermsFields from './TermsFields';
import { termsDraft, termsOf, termsProblem, timesOf, wayOf, type TermsDraft } from './terms';

const HOUR_MS = 60 * 60 * 1000;
/** The listing isn't what it was, or takes no offer of theirs any more: the page behind is read again. */
const OVER = ['OFFER_EXISTS', 'LISTING_UNAVAILABLE', 'LISTING_ENDED', 'LISTING_WANTED', 'LISTING_NOT_FOUND', 'OWN_LISTING'];

interface Change { key: string; line: string; was: string | null }

export default function ItemOffer({ listingId, open, onClose, onSent, onGone, item = null, condition = null, known = {}, start = null, switcher = null, instead = null }: {
  listingId: string; open: boolean; onClose: () => void;
  /** It is there: the page behind it is read again. */
  onSent: () => void;
  /** No offer can be made on it now, with the words why. */
  onGone: (words: string) => void;
  /** The listing as they have read it: what a change is shown beside. */
  item?: dealItems.ItemBlock | null;
  /** "Good", as they have read it. */
  condition?: string | null;
  /** The same from a page that has no listing: what it said, by what it is about. */
  known?: Record<string, string>;
  /** Terms to begin with, as a match has them: they are reviewed at once. */
  start?: dealItems.ItemTerms | null;
  /** "Money" or "A trade", where the item is open to trades. */
  switcher?: ReactNode;
  /** Drawn in place of this form, in the same sheet: "A trade". */
  instead?: ((headingId: string) => ReactNode) | null;
}) {
  const offline = !useOnlineStatus().isOnline;
  const [form, setForm] = useState<dealItems.OfferForm | null>(null);
  const [draft, setDraft] = useState<TermsDraft | null>(null);
  const [note, setNote] = useState('');
  const [seen, setSeen] = useState<{ terms: dealItems.ItemTerms; review: dealItems.OfferReview } | null>(null);
  const [changes, setChanges] = useState<Change[] | null>(null);
  const [problem, setProblem] = useState<{ words: string; home?: boolean } | null>(null);
  const [lost, setLost] = useState<string | null>(null);
  const [working, setWorking] = useState(false);
  const [round, setRound] = useState(0);
  const held = useHeld(seen ? 'review' : 'form');
  const latest = useRef({ onGone, onClose });
  useEffect(() => { latest.current = { onGone, onClose }; });

  /** The review of these terms, or what stands in the way. */
  const look = async (terms: dealItems.ItemTerms, was: { form: dealItems.OfferForm; draft: TermsDraft | null }) => {
    setWorking(true); setProblem(null);
    try {
      setSeen({ terms, review: await dealItems.previewItemOffer(listingId, terms) });
    } catch (error) {
      const code = codeOf(error) ?? '';
      if (code === 'LISTING_CHANGED') await changed(error, was);
      else if (OVER.includes(code)) { latest.current.onClose(); latest.current.onGone(reasonOf(error)); } else setProblem({ words: isRefusal(error) || (statusOf(error) ?? 0) >= 500 ? wordsIn(error) : 'We couldn’t check this. Try again.', home: code === 'HOME_NEEDED' });
    } finally {
      setWorking(false);
    }
  };
  /** Both, side by side: what they had read or chosen, and what the seller says now. Then the form again, with their price kept. */
  const changed = async (error: unknown, was: { form: dealItems.OfferForm; draft: TermsDraft | null }) => {
    const said = (error as { data?: { changes?: dealItems.ItemChange[] } }).data?.changes ?? [];
    const next = await dealItems.getOfferForm(listingId).catch(() => null);
    if (!next) { setSeen(null); setProblem({ words: reasonOf(error) }); return; }
    const times = was.draft && timesOf(was.draft, was.form.time_zone);
    const [pickup, delivery] = [item?.handoff?.pickup?.line, item?.handoff?.delivery];
    const hours = [pickup, delivery && `${delivery.line}, ${delivery.when}`].filter(Boolean).join('; ');
    const before: Record<string, string | null> = {
      price: start ? null : was.form.asking_line, condition: condition ? `Condition: ${condition.toLowerCase()}` : null, handoff: hours || times ? [hours, times ? `You chose ${whenText(times.from, times.to, was.form.time_zone)}` : null].filter(Boolean).join('. ') : null,
      ...Object.fromEntries((item?.facts ?? []).map((fact) => [fact.key, fact.text])), ...known,
    };
    const fresh = termsDraft(next, next.terms);
    const kept = was.draft && wayOf(next, was.draft.way)?.enabled ? was.draft : null;
    const moved = said.some((one) => one.key === 'handoff');
    setChanges(said.map((one) => ({ ...one, was: before[one.key] ?? null })));
    setForm(next); setSeen(null);
    // What they chose stays theirs: the price, delivery or pickup while there still is one, who loads. Only a day out of
    // hours that aren't the seller's any more is chosen again.
    setDraft(!kept ? { ...fresh, price: was.draft?.price ?? fresh.price } : moved && kept.when !== 'any' ? { ...kept, when: null, day: '', from: '', to: '' } : { ...kept });
  };

  useEffect(() => {
    if (!open) return undefined;
    let current = true;
    setForm(null); setDraft(null); setSeen(null); setChanges(null); setProblem(null); setLost(null); setNote('');
    (async () => {
      const next = await dealItems.getOfferForm(listingId);
      if (!current) return;
      const terms = start ?? next.terms;
      const draftNow = termsDraft(next, terms);
      setForm(next); setDraft(draftNow);
      if (start) await look(start, { form: next, draft: draftNow });
    })().catch((error) => {
      if (!current) return;
      if (OVER.includes(codeOf(error) ?? '')) { latest.current.onClose(); latest.current.onGone(reasonOf(error)); } else setLost(isRefusal(error) ? reasonOf(error) : NOT_LOADED);
    });
    return () => { current = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, listingId, start, round]);

  const send = async () => {
    if (!seen || !form || working || held) return;
    setWorking(true); setProblem(null);
    const sentAt = Date.now();
    try {
      await dealItems.sendItemOffer(listingId, { terms: seen.terms, ...(note.trim() ? { message: note.trim() } : {}) });
      done();
    } catch (error) {
      const code = codeOf(error) ?? '';
      if (code === 'LISTING_CHANGED') await changed(error, { form, draft });
      else if (OVER.includes(code)) { onClose(); onGone(reasonOf(error)); } else if (isRefusal(error)) { setSeen(null); setProblem({ words: reasonOf(error), home: code === 'HOME_NEEDED' }); } else {
        // Only its answer may have got lost: their own offer says whether it is there.
        const mine = await dealItems.getSeenOffers(listingId).catch(() => null);
        if (mine?.offers.some((offer) => offer.status === 'pending' && offer.view?.total_cents === seen.review.total_cents && Date.parse(offer.created_at) > sentAt - HOUR_MS)) done();
        else setProblem({ words: mine ? NOT_SENT : NOT_CONFIRMED });
      }
    } finally {
      setWorking(false);
    }
  };
  const done = () => { toast.success(seen?.review.total_cents ? `Sent. Your ${dollarsOf(seen.review.total_cents)} offer is with the seller.` : 'Sent. The seller knows you’re interested.'); onClose(); onSent(); };

  const change = (part: Partial<TermsDraft>) => { setProblem(null); setDraft((now) => (now ? { ...now, ...part } : now)); };
  const free = !!form?.free;
  const wrong = form && draft ? termsProblem(form, draft, { free, anyTime: true }) : null;
  const until = draft?.until && form ? fromField(draft.until, form.time_zone) : null;
  const longest = form && draft ? new Date(Math.min(Date.now() + form.expires.most_hours * HOUR_MS, timesOf(draft, form.time_zone)?.from.getTime() ?? Infinity)) : null;
  const untilWrong = until && longest && (until > longest ? `Not later than ${momentText(longest, form?.time_zone).replace(' · ', ' at ')}.` : until.getTime() < Date.now() + 10 * 60_000 ? 'Give them a little longer to answer.' : null);
  const said = problem ? <InfoCard tone="warn" title={problem.words} status testId="offer.problem">{problem.home ? <Link href="/app/homes/new" className={TEXT_BUTTON}>Add your home</Link> : null}</InfoCard> : null;
  const away = offline ? <InfoCard tone="warn" title={OFFLINE_NOT_SENT} status /> : null;

  const formBody = (id: string) => (form && draft ? (
    <form className="space-y-3.5" data-testid="itemOffer" onSubmit={(event) => { event.preventDefault(); event.stopPropagation(); if (wrong || untilWrong) { setProblem({ words: wrong ?? String(untilWrong) }); return; } setChanges(null); void look({ ...termsOf(form, form.facts_version, draft, { free }), expires_at: until?.toISOString() ?? null }, { form, draft }); }}>
      <div>
        <p className="pr-10 text-[14px] font-semibold text-app-text-secondary">Your offer</p>
        <h2 id={id} tabIndex={-1} className="break-words pr-10 text-[21px] font-bold leading-7 text-app-text outline-none">{form.title}</h2>
      </div>
      {switcher}
      {changes ? (
        <div className="space-y-2" data-testid="itemOffer.changed">
          <InfoCard tone="warn" title="The listing changed. Look at it before you go on." line="Nothing was sent. Your price and note are still here." status />
          {changes.map((one) => (
            <div key={one.key} className={`grid gap-2 ${one.was ? 'min-[360px]:grid-cols-2' : ''}`}>
              {/* What they had read isn't always known here: then only what it says now. */}
              {one.was ? <p className="rounded-xl border border-app-border bg-app-surface px-3 py-2 text-[15px] leading-5 text-app-text"><span className="block text-[13px] text-app-text-secondary">Before</span>{one.was}</p> : null}
              <p className="rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-[15px] font-semibold leading-5 text-app-warning"><span className="block text-[13px] font-normal">The seller changed it</span>{one.line}</p>
            </div>
          ))}
        </div>
      ) : null}
      <TermsFields choices={form} draft={draft} onChange={change} free={free} asking={form.asking_line} anyTime buyer testId="itemOffer" />
      <div className={FIELDS}>
        <FieldRow label="Offer open until" note={`Empty: as long as it can be. ${form.expires.line}`} hint={untilWrong}>
          {(field) => <input id={field} type="datetime-local" value={draft.until} max={toField(longest, form.time_zone)} onChange={(event) => change({ until: event.target.value })} className={`max-w-full ${FIELD}`} data-testid="itemOffer.until" />}
        </FieldRow>
      </div>
      <label className="block text-[15px] text-app-text">Add a note (optional)
        <textarea value={note} onChange={(event) => setNote(event.target.value)} maxLength={500} rows={2} className={`mt-1.5 w-full resize-none !font-normal ${FIELD}`} data-testid="itemOffer.note" />
      </label>
      <SheetButtons>
        {said}{away}
        <button type="submit" disabled={working || offline || held} className={`min-h-[52px] w-full text-[17px] ${FILLED_BUTTON}`} data-testid="itemOffer.look">{working ? 'Checking…' : 'Review your offer'}</button>
        <button type="button" onClick={onClose} disabled={working} className={`w-full justify-center ${TEXT_BUTTON}`}>Not now</button>
      </SheetButtons>
    </form>
  ) : null);
  const reviewBody = (id: string) => (seen ? (
    <div className="space-y-3.5" data-testid="itemOffer.review">
      <div>
        <p className="pr-10 text-[14px] font-semibold text-app-text-secondary">Review your offer</p>
        <h2 id={id} tabIndex={-1} className="break-words pr-10 text-[21px] font-bold leading-7 text-app-text outline-none">{seen.review.title}</h2>
        <p className="text-[15px] leading-6 text-app-text-secondary">{form?.title}{form && !form.free ? `. ${form.asking_line}` : ''}</p>
      </div>
      <Lines rows={seen.review.rows} testId="itemOffer.rows" />
      <ClockNote zone={form?.time_zone} where="where it is" />
      {note.trim() ? <blockquote className="whitespace-pre-line break-words rounded-xl bg-app-surface-sunken p-3.5 text-[15px] leading-6 text-app-text dark:bg-app-surface-raised">{note.trim()}</blockquote> : null}
      {seen.review.warnings.map((warning) => <InfoCard key={warning.kind} tone={warning.kind === 'hours' ? 'warn' : 'info'} title={warning.title ?? warning.line} line={warning.title ? warning.line : undefined} testId={`itemOffer.warning.${warning.kind}`} />)}
      <Note testId="itemOffer.agree">{seen.review.note}</Note>
      <SheetButtons>
        {said}{away}
        <button type="button" onClick={() => { void send(); }} disabled={working || offline || held} className={`min-h-[52px] w-full text-[17px] ${FILLED_BUTTON}`} data-testid="itemOffer.send">{working ? 'Sending…' : seen.review.button}</button>
        <button type="button" onClick={() => { setProblem(null); setSeen(null); }} disabled={working} className={`w-full justify-center ${TEXT_BUTTON}`} data-testid="itemOffer.edit">Change terms</button>
      </SheetButtons>
    </div>
  ) : null);
  return (
    <DecisionSheet onClose={() => { if (!working) onClose(); }} className={instead ? 'md:max-w-3xl' : undefined} opened={!open ? null : instead ? { kind: 'other', name: 'item-offer:trade', body: instead } : {
      kind: 'other', name: seen ? 'item-offer:review' : form && !(start && working) ? 'item-offer:form' : 'loading', body: (id) => (seen ? reviewBody(id) : form && draft && !(start && working && !changes) ? formBody(id) : (
        <div className="space-y-4 py-2">
          <h2 id={id} tabIndex={-1} className="pr-10 text-[21px] font-bold leading-7 text-app-text outline-none">Your offer</h2>
          {lost ? <InfoCard tone="plain" title={lost} status><button type="button" onClick={() => setRound((n) => n + 1)} className={TEXT_BUTTON}>Try again</button></InfoCard> : <p role="status" className="text-[15px] text-app-text-secondary">Loading…</p>}
        </div>
      )),
    }} />
  );
}
