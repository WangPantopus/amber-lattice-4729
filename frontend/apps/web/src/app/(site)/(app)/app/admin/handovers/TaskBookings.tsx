'use client';

// A helper that Pantopus booked by itself and nobody had allowed, found once the work had begun (docs/product/deal-agent/21-hiring-hold-contract.md, section 11). Before the work it
// undoes that by itself; from then on a person looks. The helper keeps what they earned, and nothing is charged or paid from here.

import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import * as api from '@pantopus/api';
import { toast } from '@/components/ui/toast-store';

type Booking = api.admin.TaskBookingRow;
const statusOf = (err: unknown) => (err as { statusCode?: number } | null)?.statusCode;
const errorText = (err: unknown, fallback: string) => (err instanceof Error && err.message ? err.message : fallback);
const when = (at: string) => new Date(at).toLocaleString('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const dollars = (cents: number) => (cents / 100).toLocaleString('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: cents % 100 ? 2 : 0 });
const TASK: Record<string, string> = { assigned: 'Not begun', in_progress: 'Under way', completed: 'Marked done', cancelled: 'Canceled' };
const MONEY: Record<string, string> = { authorized: 'Held on the card', captured_hold: 'Charged', transfer_scheduled: 'Charged', transferred: 'Charged and paid out', canceled: 'Not held any more', refunded_full: 'Given back' };

function OneBooking({ booking, onChanged, onStale }: { booking: Booking; onChanged: (bookings: Booking[]) => void; onStale: () => void }) {
  const id = useId();
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [refused, setRefused] = useState('');
  const send = async (event: FormEvent) => {
    event.preventDefault();
    if (busy || !note.trim()) return;
    setBusy(true); setRefused('');
    try {
      const { bookings } = await api.admin.lookAtTaskBooking(booking.id, note.trim());
      toast.success('Saved. It’s off this list.');
      onChanged(bookings);
    } catch (err) {
      const status = statusOf(err);
      const words = status && status < 500 ? errorText(err, 'That wasn’t saved. Please try again.') : 'We couldn’t tell if that was saved. This is how it stands now.';
      setRefused(words);
      if (!status || status >= 500 || status === 404) { toast.info(words); onStale(); }
    } finally { setBusy(false); }
  };
  return (
    <li className="rounded-xl border border-app-border bg-app-surface p-4" data-testid="admin-booking">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h3 className="min-w-0 break-words text-base font-semibold text-app-text"><Link href={`/app/gigs/${encodeURIComponent(booking.gig_id)}`} className="hover:underline">{booking.title} · {dollars(booking.amount_cents)}</Link></h3>
        <p className="text-sm font-semibold text-app-warning">Found {when(booking.found_at)}</p>
      </div>
      <p className="mt-1 break-words text-sm text-app-text">Pantopus booked {booking.helper} for {booking.poster}, and this wasn’t as {booking.poster} had allowed it:</p>
      <ul className="mt-1 list-disc space-y-0.5 pl-5 text-sm text-app-text">{booking.why.map((line) => <li key={line} className="break-words">{line}</li>)}</ul>
      <dl className="mt-2 grid gap-x-6 gap-y-1 text-sm text-app-text sm:grid-cols-2">
        <div><dt className="inline text-app-text-secondary">Work: </dt><dd className="inline">{TASK[booking.task_status ?? ''] ?? booking.task_status ?? 'Not known'}</dd></div>
        <div><dt className="inline text-app-text-secondary">Money: </dt><dd className="inline">{MONEY[booking.payment_status ?? ''] ?? booking.payment_status ?? 'Not known'}</dd></div>
        {booking.hold_ends_at ? <div><dt className="inline text-app-text-secondary">The bank ends the hold: </dt><dd className="inline">{when(booking.hold_ends_at)}</dd></div> : null}
      </dl>
      <p className="mt-2 break-all text-xs text-app-text-secondary">Booking {booking.id}</p>
      <form className="mt-3 space-y-3" onSubmit={(event) => { void send(event); }}>
        <div>
          <label htmlFor={`${id}-note`} className="block text-sm font-semibold text-app-text">What did you decide?</label>
          <textarea id={`${id}-note`} rows={2} maxLength={500} value={note} onChange={(event) => { setNote(event.target.value); setRefused(''); }} className="mt-1.5 w-full rounded-lg border border-app-border bg-app-surface px-3 py-2 text-base text-app-text" data-testid="admin-booking-note" />
          <p className="mt-1 text-xs text-app-text-secondary">Only admins read this. It takes the booking off this list, and does nothing else: no money moves, and nobody is told.</p>
        </div>
        <button type="submit" disabled={busy || !note.trim()} className="min-h-[44px] rounded-lg bg-violet-600 px-4 text-sm font-semibold text-white transition hover:bg-violet-700 disabled:opacity-50" data-testid="admin-booking-send">{busy ? 'Saving…' : 'I’ve looked at it'}</button>
      </form>
      {refused ? <p role="alert" className="mt-2 text-sm text-red-600">{refused}</p> : null}
    </li>
  );
}

export default function TaskBookings() {
  const [bookings, setBookings] = useState<Booking[] | null>(null);
  const [failed, setFailed] = useState('');
  const reads = useRef(0);
  const load = useCallback(async () => {
    const read = ++reads.current;
    setFailed('');
    try {
      const found = await api.admin.getTaskBookings();
      if (read === reads.current) setBookings(found.bookings);
    } catch (err) {
      // An older server has no such list, and the page above says who may read it.
      if (read === reads.current) { if ([403, 404].includes(statusOf(err) ?? 0)) setBookings([]); else setFailed(errorText(err, 'We couldn’t read these. Please try again.')); }
    }
  }, []);
  useEffect(() => { void load(); }, [load]);
  if (!failed && !bookings?.length) return null;
  return (
    <section aria-labelledby="task-bookings" className="space-y-4" data-testid="admin-bookings">
      <h2 id="task-bookings" className="pt-2 text-lg font-bold text-app-text">Bookings</h2>
      <p className="text-sm text-app-text-secondary">Our own mistakes: a helper was booked in a way that nobody had allowed, and the work has begun. The helper keeps what they earned. Talk to both, then write down what you decided.</p>
      {failed ? <div role="alert" className="rounded-xl border border-app-border p-4 text-sm text-app-text">{failed} <button type="button" onClick={() => void load()} className="font-semibold text-violet-700 hover:underline">Try again</button></div> : null}
      {bookings?.length ? <ul className="space-y-4">{bookings.map((one) => <OneBooking key={one.id} booking={one} onChanged={setBookings} onStale={() => void load()} />)}</ul> : null}
    </section>
  );
}
