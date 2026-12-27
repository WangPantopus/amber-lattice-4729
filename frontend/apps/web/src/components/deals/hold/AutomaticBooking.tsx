'use client';

// Somebody whom Pantopus booked by itself, as each of the task's two people reads it (21-hiring-hold-contract.md, sections 7 and 12): on the task and, for its poster, on Compare
// bids. Every sentence is the server's. Once the poster's card really stands in front of them the server is told, because only from then on can their silence count as a yes.

import { useEffect, useRef, useState, type RefObject } from 'react';
import { useRouter } from 'next/navigation';
import { deals } from '@pantopus/api';
import GigStopDialog from '@/components/gig-detail/GigStopDialog';
import Link from '@/components/takenCareOf/OnlineLink';
import { QUIET_BUTTON, TEXT_BUTTON } from '@/components/takenCareOf/parts';
import Badge from '../Badge';
import { InfoCard, Lines, Note } from '../parts';
import { WhyThisOne } from '../ResultCard';
import { hoursPath, receiptPath } from './paths';

const LOOK_MS = 250;
/**
 * What it says stood in front of them: the title and the line, whole, or, at very large text, the card filling the window; the page in front, and nothing over it. The same on every
 * app, and stricter than half a card, because from then on their silence can lead to a charge.
 */
function inSight(card: HTMLElement): boolean {
  if (document.visibilityState !== 'visible') return false;
  /** Whether nothing lies over it there: the header at the top, a sheet, a notice. */
  const free = (x: number, y: number) => card.contains(document.elementFromPoint(x, y));
  const whole = [...card.querySelectorAll('[data-read]')].every((words) => {
    const { top, bottom, left, right, width } = words.getBoundingClientRect();
    return width > 0 && top >= 0 && bottom <= window.innerHeight && left >= -1 && right <= window.innerWidth + 1
      && free(left + width / 2, top + 2) && free(left + width / 2, (top + bottom) / 2) && free(left + width / 2, bottom - 2);
  });
  if (whole) return true;
  const { top, bottom, left, width } = card.getBoundingClientRect();
  const under = document.querySelector('header')?.getBoundingClientRect().bottom ?? 0;
  return top <= Math.max(under, 0) && bottom >= window.innerHeight && [0.25, 0.5, 0.75].every((part) => free(left + width / 2, Math.max(under, 0) + (window.innerHeight - Math.max(under, 0)) * part));
}
function useSeen(card: RefObject<HTMLElement | null>, gigId: string, unseen: boolean) {
  useEffect(() => {
    if (!unseen) return undefined;
    let [since, busy, done] = [0, false, false];
    const timer = setInterval(() => {
      if (busy || done || !card.current) return;
      if (!inSight(card.current)) { since = 0; return; }
      since ||= Date.now();
      if (Date.now() - since < 1000) return;
      busy = true;
      // Not said: it is tried again while it stands there.
      deals.saySeen(gigId).then(() => { done = true; clearInterval(timer); }, () => { since = Date.now() + 4000; busy = false; });
    }, LOOK_MS);
    return () => clearInterval(timer);
  }, [card, gigId, unseen]);
}

/** What stands on it changes with the clock: the free time, the address, the start. It is read again when one of them has come. */
function useTurns(booking: deals.AutomaticBooking, again: () => void) {
  const latest = useRef(again);
  useEffect(() => { latest.current = again; });
  const next = [booking.free_until, booking.address_from, booking.start_from].map((at) => Date.parse(at ?? '')).filter((at) => at > Date.now());
  const at = next.length ? Math.min(...next) : null;
  useEffect(() => {
    if (!at) return undefined;
    const timer = setTimeout(() => latest.current(), Math.min(at - Date.now() + 1000, 2 ** 31 - 1));
    return () => clearTimeout(timer);
  }, [at]);
}

export default function AutomaticBooking({ gigId, booking, badge = null, isPoster, actorId, onChanged }: { gigId: string; booking: deals.AutomaticBooking; badge?: deals.Badge | null; isPoster: boolean; actorId: string | null | undefined; onChanged: () => void }) {
  const card = useRef<HTMLElement>(null);
  const [stopping, setStopping] = useState(false);
  useSeen(card, gigId, isPoster && booking.seen === false);
  useTurns(booking, onChanged);
  const { cancel, receipt } = booking;
  // The receipt's address names the offer it is of.
  const offerId = receipt?.path.split('/').pop();
  return (
    <section ref={card} aria-labelledby="automatic-booking" className="space-y-3 rounded-2xl border-2 border-primary-600 bg-app-surface p-4" data-testid="automaticBooking">
      <Badge badge={badge} />
      <h2 id="automatic-booking" data-read className="text-[21px] font-bold leading-7 text-app-text [overflow-wrap:anywhere]">{booking.title}</h2>
      <p data-read className="text-[16px] leading-6 text-app-text" data-testid="automaticBooking.line">{booking.line}</p>
      {booking.seen_line ? <InfoCard tone="plain" title={booking.seen_line} testId="automaticBooking.seen" /> : null}
      {booking.start_line ? <Note testId="automaticBooking.start">{booking.start_line}</Note> : null}
      {booking.free_line ? <Note testId="automaticBooking.free">{booking.free_line}</Note> : null}
      {booking.why ? <WhyThisOne testId="automaticBooking.why"><p>{booking.why}</p></WhyThisOne> : null}
      {receipt?.month ? <Lines rows={[{ label: receipt.month.line, value: receipt.month.text }]} testId="automaticBooking.month" /> : null}
      {receipt && offerId ? <Link href={receiptPath(decodeURIComponent(offerId))} className={`-ml-2 ${TEXT_BUTTON}`} data-testid="automaticBooking.receipt">{receipt.label}<span aria-hidden className="ml-1">›</span></Link> : null}
      {cancel && actorId ? (
        <div className="space-y-2">
          {cancel.late_line ? <InfoCard tone="warn" title={cancel.late_line} testId="automaticBooking.late" /> : null}
          <button type="button" onClick={() => setStopping(true)} className={`w-full ${QUIET_BUTTON}`} data-testid="automaticBooking.cancel">{cancel.label}</button>
          {cancel.free_line ? <Note testId="automaticBooking.cancelLine">{cancel.free_line}</Note> : null}
        </div>
      ) : null}
      {stopping && cancel && actorId ? <GigStopDialog key={`${actorId}:${gigId}:${cancel.action}`} actorId={actorId} gigId={gigId} action={cancel.action} label={cancel.action === 'reopen_bidding' ? cancel.label : undefined} isOwner={isPoster} onClose={() => setStopping(false)} onCompleted={onChanged} /> : null}
    </section>
  );
}

/** While it may book and nobody is booked: when, or what it waits for, with "Change hours" where it waits for those. */
export function BeforeBooking({ dealId, waits }: { dealId: string; waits: deals.BeforeBooking }) {
  const router = useRouter();
  return (
    <div className="space-y-2" data-testid="beforeBooking">
      <InfoCard title={waits.line} status testId="beforeBooking.line" />
      {waits.change_hours ? <button type="button" onClick={() => router.push(hoursPath(dealId, true))} className={`w-full ${QUIET_BUTTON}`} data-testid="beforeBooking.hours">{waits.change_hours.label}</button> : null}
    </div>
  );
}
