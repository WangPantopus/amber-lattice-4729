'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { House } from 'lucide-react';
import { crewDays } from '@pantopus/api';
import { apiError } from '@/components/money/money';
import { Busy, Card, Choice, Problem, Rows, dollars, secondaryButton } from './parts';

/** What is left of a preview for somebody who may not save: the reason, and nobody's name, work or price. */
const refused = (error: unknown): crewDays.CrewDayHomeSave => ({ can_save: false, saved: false, why: apiError(error).message, why_key: (error as { data?: { why_key?: string | null } })?.data?.why_key ?? null, entry: null, price_cents: null, readers_text: null });

/** Another visit is another card: nothing of the one before stays, and an answer that comes late for it finds nobody. */
export default function HomeSave({ bookingId }: { bookingId: string }) {
  return <SaveCard key={bookingId} bookingId={bookingId} />;
}

/** A paid visit kept in the home's own record, once its household says so and has read who can see it. Nothing is kept by itself. */
function SaveCard({ bookingId }: { bookingId: string }) {
  const [now, setNow] = useState<crewDays.CrewDayHomeSave | null>(null);
  const [open, setOpen] = useState(false);
  const [price, setPrice] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const body = useRef<HTMLDivElement>(null);
  const follow = () => setTimeout(() => body.current?.focus(), 0);
  const gone = useRef(false);
  useEffect(() => { gone.current = false; return () => { gone.current = true; }; }, []);
  /** A refusal counts whenever it arrives, also when something newer was asked since: names, work and price go at once. */
  const notTheirs = useCallback((error: unknown) => {
    if (gone.current || ![401, 403, 404, 410].includes(apiError(error).status ?? 0)) return;
    setNow(refused(error)); setPrice(false); setOpen(false); setProblem('');
  }, []);
  // A server from before this has nothing to save to: the card stays away.
  useEffect(() => { crewDays.homeSave(bookingId).then(setNow).catch(() => {}); }, [bookingId]);
  // Back on the page: who lives in this home, and who may read its record, can be another by now. Nothing is looked up while a save is on its way.
  const there = Boolean(now);
  const shown = now?.shown;
  useEffect(() => {
    if (!there || busy) return;
    let live = true;
    const back = () => {
      if (document.visibilityState !== 'visible') return;
      crewDays.homeSave(bookingId).then((next) => {
        if (!live) return;
        // The yes to the price was given to what stood there.
        if (next.shown !== shown) setPrice(false);
        setNow(next);
        if (!next.can_save) { setOpen(false); setProblem(''); }
      }).catch(notTheirs);
    };
    // Opened just now: what is about to be read is looked up once more.
    if (open) back();
    document.addEventListener('visibilitychange', back);
    return () => { live = false; document.removeEventListener('visibilitychange', back); };
  }, [bookingId, there, shown, busy, open, notTheirs]);
  if (!now || (!now.can_save && !now.saved && !now.why)) return null;
  const save = async () => {
    setBusy(true);
    setProblem('');
    try { setNow(await crewDays.saveToHome(bookingId, price, now.shown)); setOpen(false); follow(); } catch (error) {
      // Not allowed any more: who can read it, the work and the price go at once, whatever the next look says or whether it comes at all.
      const no = apiError(error).code === 'NOT_ALLOWED' || [401, 403, 404, 410].includes(apiError(error).status ?? 0);
      if (no) { setNow(refused(error)); setPrice(false); setOpen(false); follow(); } else setProblem(apiError(error).message);
      // Somebody else can read it by now, or the price changed: what stands there is new, and so is the yes to it.
      const next = (error as { data?: { preview?: crewDays.CrewDayHomeSave } })?.data?.preview;
      if (apiError(error).code === 'CHANGED' && next) { setNow(next); setPrice(false); follow(); }
      if (no) await crewDays.homeSave(bookingId).then(setNow).catch(() => {});
    }
    setBusy(false);
  };
  return (
    <Card title={<span className="flex items-center gap-2"><House className="h-5 w-5 flex-none text-app-text-secondary" aria-hidden />Save to my home</span>}>
      <div ref={body} tabIndex={-1} className="outline-none">{now.saved ? <p role="status" className="text-sm leading-5 text-app-text-strong">Saved in your home&apos;s record. {now.home_id ? <Link href={`/app/homes/${now.home_id}/dashboard?tab=issues&view=history`} className="font-semibold text-app-link hover:underline">See it there</Link> : 'In your home, open Maintenance, then History.'}</p> : !now.can_save ? <><p className="text-sm leading-5 text-app-text-secondary">{now.why}</p>{now.why_key === 'age' && <Link href="/app/profile/edit#profile-date-of-birth" className={`${secondaryButton} mt-3`}>Add my date of birth</Link>}</> : !open ? (
        <><p className="mb-3 text-sm leading-5 text-app-text-secondary">Off until you say so. You see who can read it first.</p><button type="button" className={secondaryButton} onClick={() => { setOpen(true); follow(); }}>See what would be saved</button></>
      ) : (
        <div className="space-y-3">
          {now.entry && <Rows rows={[{ label: 'Work', value: now.entry.title }, { label: 'Date', value: now.entry.date_text }, ...(now.entry.scope ? [{ label: 'What was done', value: now.entry.scope }] : []), ...(now.entry.crew ? [{ label: 'Crew', value: now.entry.crew }] : [])]} />}
          {now.price_cents !== null && <Choice type="checkbox" checked={price} onChange={() => setPrice(!price)} title={`Also save the price, ${dollars(now.price_cents)}`} detail="Left out unless you tick it." />}
          <p className="text-sm font-medium leading-5 text-app-text">{now.readers_text}</p>
          <p className="text-[0.8125rem] leading-5 text-app-text-secondary">Photos, messages and reports are never saved.</p>
          <Problem>{problem}</Problem>
          <button type="button" className={secondaryButton} disabled={busy} onClick={() => void save()}><Busy on={busy}>Save to my home</Busy></button>
        </div>
      )}</div>
    </Card>
  );
}
