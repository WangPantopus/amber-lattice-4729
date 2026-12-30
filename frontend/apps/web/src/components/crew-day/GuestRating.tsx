'use client';

import { useEffect, useState } from 'react';
import { crewDays } from '@pantopus/api';
import { apiError } from '@/components/money/money';
import StarPicker from '@/components/reviews/StarPicker';
import { goneLink, type GoneLink } from './LinkAgain';
import { Busy, Field, Problem, TextArea, primaryButton, quietButton } from './parts';

type Rating = crewDays.CrewDayGuestRating;
const stars = (n: number) => `${n} ${n === 1 ? 'star' : 'stars'}`;

/**
 * How a guest found a paid visit, by its private link: stars and, if it likes, words, for the crew alone. Asked once and never pressed.
 * What is being typed is this component's own, so the page may read itself again meanwhile.
 */
export default function GuestRating({ visit, crewName, who, onVisit, onGone, onReport, className = '' }: {
  visit: Pick<crewDays.CrewDayVisit, 'id' | 'rating'>; crewName: string; who: crewDays.CrewDayHousehold; onVisit: (visit: crewDays.CrewDayVisit) => void; onGone?: (gone: GoneLink) => void; onReport: () => void; className?: string;
}) {
  const rating = visit.rating;
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState(0);
  const [words, setWords] = useState('');
  const [busy, setBusy] = useState('');
  const [problem, setProblem] = useState('');
  // Only right after a low one, and once.
  const [offer, setOffer] = useState(false);
  const mine = rating?.mine ?? null;
  // Not over what is being typed.
  useEffect(() => { if (!open) { setPicked(mine?.stars ?? 0); setWords(mine?.comment ?? ''); } }, [open, mine?.stars, mine?.comment]);
  if (!rating || (!rating.can && !mine)) return null;
  const run = async (key: string, step: () => Promise<{ booking: crewDays.CrewDayVisit }>, then?: (rating: Rating | null) => void) => {
    if (busy) return;
    setBusy(key);
    setProblem('');
    try { const { booking } = await step(); setOpen(false); then?.(booking.rating ?? null); onVisit(booking); } catch (error) {
      const gone = who ? goneLink(error) : null;
      if (gone && gone.why !== 'unknown') { onGone?.(gone); return; }
      setProblem(apiError(error).message);
    } finally { setBusy(''); }
  };
  return (
    <section className={className} aria-labelledby="guest-rating">
      <h3 id="guest-rating" className="text-sm font-semibold leading-5 text-app-text">{open ? (mine ? 'Change your rating' : `How was ${crewName}?`) : mine ? 'Your rating' : rating.ask ? `How was ${crewName}?` : 'Rate this visit'}</h3>
      {open ? (
        <form className="mt-2 space-y-3" noValidate onSubmit={(e) => { e.preventDefault(); if (!picked) { setProblem('Pick one to five stars.'); return; } void run('save', () => crewDays.rateVisit(visit.id, { stars: picked, comment: words.trim() || null }, who), (now) => setOffer(Boolean(now?.report))); }}>
          <StarPicker value={picked} size={30} label={`Stars for ${crewName}`} onChange={(n) => { setPicked(n); setProblem(''); }} />
          <Field label="Anything to add? (optional)" hint="The crew reads your words exactly as you write them. Leave out what shows that it was you, like your name, your address or your house.">{(p) => <TextArea {...p} rows={3} maxLength={1000} value={words} disabled={Boolean(busy)} onChange={(e) => setWords(e.target.value)} />}</Field>
          <p className="text-[0.8125rem] leading-5 text-app-text-secondary">{rating.text}</p>
          <Problem>{problem}</Problem>
          <button type="submit" className={primaryButton} disabled={Boolean(busy)}><Busy on={busy === 'save'}>{mine ? 'Save my rating' : 'Send my rating'}</Busy></button>
          <button type="button" className={`${quietButton} w-full`} disabled={Boolean(busy)} onClick={() => { setOpen(false); setProblem(''); }}>Cancel</button>
        </form>
      ) : mine ? (
        <div className="mt-1 space-y-1">
          <p className="text-[0.9375rem] leading-6 text-app-text"><span aria-hidden>{'★'.repeat(mine.stars)}{'☆'.repeat(5 - mine.stars)}</span><span className="sr-only">{stars(mine.stars)}</span>{mine.changed && <span className="ml-2 text-sm text-app-text-secondary">Changed later</span>}</p>
          {mine.comment && <p className="whitespace-pre-wrap break-words text-sm leading-5 text-app-text-strong">“{mine.comment}”</p>}
          <p className="text-[0.8125rem] leading-5 text-app-text-secondary">{rating.can ? `${rating.text} ${rating.until_text ?? ''}` : rating.why} {rating.back_text}</p>
          {offer && rating.report && <p role="status" className="text-sm leading-5 text-app-text-strong">Something not right? <button type="button" className="inline-flex min-h-11 items-center font-semibold text-app-link hover:underline" onClick={onReport}>Report a problem</button></p>}
          <Problem>{problem}</Problem>
          <div className="-ml-3 flex flex-wrap">{rating.can && <button type="button" className={quietButton} disabled={Boolean(busy)} onClick={() => setOpen(true)}>Change it</button>}<button type="button" className={quietButton} disabled={Boolean(busy)} onClick={() => void run('gone', () => crewDays.takeRatingBack(visit.id, who), () => setOffer(false))}><Busy on={busy === 'gone'}>Take it back</Busy></button></div>
        </div>
      ) : rating.ask ? (
        <div className="mt-1 space-y-1"><StarPicker value={0} size={26} label={`Stars for ${crewName}`} onChange={(n) => { setPicked(n); setOpen(true); }} />
          <p className="text-[0.8125rem] leading-5 text-app-text-secondary">{rating.text}</p><Problem>{problem}</Problem>
          <button type="button" className={`${quietButton} -ml-3`} disabled={Boolean(busy)} onClick={() => void run('later', () => crewDays.rateLater(visit.id, who))}><Busy on={busy === 'later'}>Not now</Busy></button></div>
      ) : <button type="button" className={`${quietButton} -ml-3`} onClick={() => setOpen(true)}>Rate {crewName}</button>}
    </section>
  );
}
