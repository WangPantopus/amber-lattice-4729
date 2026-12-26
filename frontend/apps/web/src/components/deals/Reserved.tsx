'use client';

// One helper kept for two hours before paying (drawings 54 to 56; contract 09, section 4). Every sentence and the end are the
// server's. "Pay and book" is today's payment step; nothing here books anyone.

import { useEffect, useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { deals } from '@pantopus/api';
import DecisionSheet from '@/components/decision/DecisionSheet';
import { gigBidCheckoutUrl } from '@/components/gig-detail/GigBidCheckout';
import { useOnlineStatus } from '@/components/map/OfflineIndicator';
import { needsYouChanged } from '@/components/takenCareOf/keys';
import Link from '@/components/takenCareOf/OnlineLink';
import { FILLED_BUTTON, QUIET_BUTTON, TEXT_BUTTON } from '@/components/takenCareOf/parts';
import { askFirst } from '@/components/takenCareOf/useSettling';
import { toast } from '@/components/ui/toast-store';
import { COMPARE_KEY } from './keys';
import { Caption, InfoCard, Lines, Note, SheetButtons } from './parts';
import { NOT_CONFIRMED, NOT_LOADED, OFFLINE_NOT_SENT, codeOf, isRefusal, reasonOf, statusOf } from './words';

const STATES: Record<string, { title: string; tone: 'plain' | 'good' | 'info' }> = { reserved: { title: 'Reserved', tone: 'info' }, paying: { title: 'Being paid', tone: 'info' }, booked: { title: 'Booked', tone: 'good' }, ended: { title: 'It ended', tone: 'plain' } };
export const nameOf = (title: string) => title.split(' · ')[0];

/** What was reserved, when, and what became of the money: the poster's alone, also once it is over. */
export function useReceipt(gigId: string, bidId: string | null, enabled = true) {
  return useQuery({ queryKey: [...COMPARE_KEY, gigId, 'receipt', bidId], queryFn: () => deals.getReservationReceipt(gigId, String(bidId)), enabled: enabled && !!bidId, staleTime: 0, retry: (count, error) => count < 1 && (statusOf(error) ?? 500) >= 500 });
}
function ReceiptSheet({ gigId, bidId, name, open, onClose }: { gigId: string; bidId: string; name: string; open: boolean; onClose: () => void }) {
  const read = useReceipt(gigId, bidId, open);
  const state = STATES[read.data?.state ?? ''];
  return (
    <DecisionSheet onClose={onClose} opened={!open ? null : {
      kind: 'other', name: read.data ? 'receipt' : 'loading', body: (id) => (
        <div className="space-y-3.5" data-testid="receipt" data-state={read.data?.state}>
          <h2 id={id} tabIndex={-1} className="break-words pr-10 text-[21px] font-bold leading-7 text-app-text outline-none">{name}, reservation</h2>
          {read.data ? <>{state ? <InfoCard tone={state.tone} title={state.title} /> : null}<Lines rows={read.data.rows} testId="receipt.rows" /><Note>Only you see this.</Note></>
            : read.isError ? <InfoCard tone="plain" title={isRefusal(read.error) ? reasonOf(read.error) : NOT_LOADED} status><button type="button" onClick={() => { void read.refetch(); }} className={TEXT_BUTTON}>Try again</button></InfoCard> : <p role="status" className="text-[15px] text-app-text-secondary">Loading…</p>}
          <SheetButtons><button type="button" onClick={onClose} className={`w-full justify-center ${TEXT_BUTTON}`}>Close</button></SheetButtons>
        </div>
      ),
    }} />
  );
}
export function ReceiptLink({ gigId, bidId, name }: { gigId: string; bidId: string; name: string }) {
  const [open, setOpen] = useState(false);
  return <><button type="button" onClick={() => setOpen(true)} className={TEXT_BUTTON} data-testid="reserved.receipt">See the receipt</button><ReceiptSheet gigId={gigId} bidId={bidId} name={name} open={open} onClose={() => setOpen(false)} /></>;
}

/** The whole of it, above the bids on a phone and beside them on a wide page. `bid`: as it was read, for the payment step. */
export function ReservedCard({ gigId, reservation, bid, held, onChanged }: { /** It has just come, or changed: no button answers a press that was meant for the one before. */ held: boolean; gigId: string; reservation: deals.Reservation; bid: Pick<deals.ComparedBid, 'id' | 'amount_cents' | 'updated_at'> | null; onChanged: () => Promise<deals.Compare | null> }) {
  const router = useRouter();
  const client = useQueryClient();
  const offline = !useOnlineStatus().isOnline;
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const name = nameOf(reservation.title);
  const paying = reservation.state === 'paying';
  const cancel = async () => {
    if (busy || held || !(await askFirst({ title: `Let ${name} go?`, description: 'Nothing is charged. You can still book them, but not reserve them a second time.', confirmLabel: reservation.cancel?.label ?? 'Cancel for free', cancelLabel: 'Keep it' }))) return;
    setBusy(true); setProblem(null);
    let words: string | null = null;
    try { await deals.cancelReservation(gigId, reservation.bid_id); } catch (error) { words = isRefusal(error) ? reasonOf(error) : NOT_CONFIRMED; }
    const now = await onChanged();
    // Only the answer may have got lost: the page as it is now says whether it went.
    if (words === NOT_CONFIRMED && now && !now.reservation) words = null;
    if (words) setProblem(words); else toast.success(`${name} is free again. Nothing was charged.`);
    void client.invalidateQueries({ queryKey: [...COMPARE_KEY, gigId, 'receipt'] });
    needsYouChanged(client);
    setBusy(false);
  };
  return (
    <section aria-labelledby="reserved" className="space-y-3 rounded-2xl border-2 border-primary-600 bg-app-surface p-4" data-testid="reserved" data-state={reservation.state}>
      <h2 id="reserved" tabIndex={-1} className="break-words text-[21px] font-bold leading-7 text-app-text outline-none">{reservation.title}</h2>
      <InfoCard tone={paying ? 'info' : 'good'} title={reservation.lead} line={reservation.line} testId="reserved.lead" />
      <Lines rows={reservation.rows} testId="reserved.rows" />
      <div><h3 className="text-[15px] font-bold leading-6 text-app-text">{reservation.what_happens.title}</h3><p className="text-[15px] leading-6 text-app-text-secondary">{reservation.what_happens.line}</p></div>
      {problem ? <InfoCard tone="warn" title={problem} status testId="reserved.problem" /> : null}
      {offline ? <Note>{OFFLINE_NOT_SENT}</Note> : null}
      <div className="space-y-2">
        <button type="button" onClick={() => router.push(gigBidCheckoutUrl(gigId, reservation.bid_id, bid ? { amount_cents: bid.amount_cents, updated_at: bid.updated_at } : undefined))} disabled={busy || offline || held} className={`min-h-[52px] w-full text-[17px] ${FILLED_BUTTON}`} data-testid="reserved.pay">{reservation.pay.label}</button>
        {paying ? <p className="px-1 text-[14px] leading-5 text-app-text-secondary">You can cancel the payment there, too.</p> : null}
        {reservation.cancel ? <button type="button" onClick={() => { void cancel(); }} disabled={busy || offline || held} className={`w-full ${QUIET_BUTTON}`} data-testid="reserved.cancel">{busy ? 'Saving…' : reservation.cancel.label}</button> : null}
      </div>
      <div><h3 className="text-[15px] font-bold leading-6 text-app-text">{reservation.others_see.title}</h3><p className="text-[15px] leading-6 text-app-text-secondary">{reservation.others_see.line}</p></div>
      <ReceiptLink gigId={gigId} bidId={reservation.bid_id} name={name} />
    </section>
  );
}

/** "Reserve" beside one bid: a quiet button with its sentence, which is read before it is pressed. */
export function ReserveButton({ gigId, bid, limitHref, onChanged }: { gigId: string; bid: deals.ComparedBid; /** Where their own limit is changed. */ limitHref: string | null; onChanged: () => Promise<deals.Compare | null> }) {
  const client = useQueryClient();
  const offline = !useOnlineStatus().isOnline;
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [overLimit, setOverLimit] = useState(false);
  const { reserve } = bid;
  const card = problem ? <InfoCard tone="warn" title={problem} status testId="reserve.problem">{overLimit && limitHref ? <Link href={limitHref} className={TEXT_BUTTON}>See your instructions</Link> : null}</InfoCard> : null;
  if (!reserve) return card;
  const press = async () => {
    if (busy) return;
    setBusy(true); setProblem(null); setOverLimit(false);
    let words: string | null = null;
    // One key for the press and its second try: it is one reservation, and its end doesn't move.
    const requestId = crypto.randomUUID();
    const send = () => deals.reserveBid(gigId, bid.id, { amount_cents: reserve.amount_cents, request_id: requestId });
    try { await send().catch((error) => { if (isRefusal(error)) throw error; return send(); }); } catch (error) { words = isRefusal(error) ? reasonOf(error) : NOT_CONFIRMED; setOverLimit(codeOf(error) === 'OVER_LIMIT'); }
    const now = await onChanged();
    if (words === NOT_CONFIRMED && now?.reservation?.bid_id === bid.id) words = null;
    if (words) setProblem(words); else {
      toast.success(`${bid.person.name.split(' ')[0]} is reserved. Nothing is held on your card.`);
      // Its button is gone: the keyboard goes to what came instead.
      let tries = 0;
      const there = () => { const card = document.getElementById('reserved'); if (card) { if (document.activeElement === document.body) card.focus({ preventScroll: true }); } else if (tries++ < 40) setTimeout(there, 50); };
      setTimeout(there, 50);
    }
    needsYouChanged(client);
    setBusy(false);
  };
  return (
    <div className="space-y-1.5">
      <button type="button" onClick={() => { void press(); }} disabled={busy || offline} aria-describedby={`reserve-${bid.id}`} className={`w-full ${QUIET_BUTTON}`} data-testid="compare.reserve">{busy ? 'Saving…' : reserve.label}</button>
      <p id={`reserve-${bid.id}`} className="px-1 text-[14px] leading-5 text-app-text-secondary">{reserve.line}</p>
      {card}
    </div>
  );
}

/** An offer that isn't in the list any more: booked, where it was reserved first; else as before. The page says nothing about reserving once a task is booked, so its receipt is asked. */
export function GoneBid({ gigId, bidId, children }: { gigId: string; bidId: string; children: ReactNode }) {
  const read = useReceipt(gigId, bidId);
  if (read.data?.state !== 'booked') return <>{children}</>;
  return <InfoCard tone="good" title="You booked this one" status testId="compare.booked"><span className="flex flex-wrap gap-x-3"><Link href={`/app/gigs/${encodeURIComponent(gigId)}`} className={TEXT_BUTTON}>See the task</Link><ReceiptLink gigId={gigId} bidId={bidId} name="Your booking" /></span></InfoCard>;
}

/** For whoever looks while it ends: the one that was reserved a moment ago, and what became of it. Kept by the page, which may draw another list by then. */
export function useEndedReservation(gigId: string, now: deals.Reservation | null) {
  const [was, setWas] = useState<deals.Reservation | null>(now);
  useEffect(() => { if (now) setWas(now); }, [now]);
  const gone = !now && was ? was : null;
  const read = useReceipt(gigId, gone?.bid_id ?? null);
  const state = read.data?.state;
  return gone && read.data && (state === 'ended' || state === 'booked') ? { gone, state, rows: read.data.rows } : null;
}
export function EndedReservation({ gigId, ended, stands = () => false }: { gigId: string; ended: ReturnType<typeof useEndedReservation>; /** Whether their offer can still be taken. */ stands?: (bidId: string) => boolean }) {
  if (!ended) return null;
  const { gone, state, rows } = ended;
  const name = nameOf(gone.title);
  if (state === 'booked') return <InfoCard tone="good" title={`You booked ${name}`} status testId="reserved.booked"><ReceiptLink gigId={gigId} bidId={gone.bid_id} name={name} /></InfoCard>;
  const nothing = rows.some((row) => row.value === 'Nothing');
  return <InfoCard tone="plain" title={Date.parse(gone.until) <= Date.now() ? `Your time for ${name} ran out` : `${name} isn’t reserved any more`} line={[nothing ? 'Nothing was charged.' : null, stands(gone.bid_id) ? 'Their offer is still open.' : null].filter(Boolean).join(' ') || undefined} status testId="reserved.ended"><ReceiptLink gigId={gigId} bidId={gone.bid_id} name={name} /></InfoCard>;
}

/** On a wide page the list says it in two lines, and opens it beside itself. */
export function ReservedLines({ reservation }: { reservation: deals.Reservation }) {
  return <><Caption>Reserved</Caption><span className="block break-words text-[16px] font-bold leading-6 text-app-text">{reservation.title}</span><span className="block text-[14px] font-semibold leading-5 text-app-success">{reservation.lead}</span></>;
}
