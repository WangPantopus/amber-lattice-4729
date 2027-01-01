'use client';

import { useEffect, useRef, useState } from 'react';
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
  // A server from before this has nothing to save to: the card stays away.
  useEffect(() => { crewDays.homeSave(bookingId).then(setNow).catch(() => {}); }, [bookingId]);
  if (!now || (!now.can_save && !now.saved && !now.why)) return null;
  const save = async () => {
    setBusy(true);
    setProblem('');
    try { setNow(await crewDays.saveToHome(bookingId, price, now.shown)); setOpen(false); follow(); } catch (error) {
      // Not allowed any more: who can read it, the work and the price go at once, whatever the next look says or whether it comes at all.
      const no = apiError(error).code === 'NOT_ALLOWED';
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
