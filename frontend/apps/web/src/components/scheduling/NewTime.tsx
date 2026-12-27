'use client';

// A new time a business suggested for a booking (docs/product/autopilot-v2/14-ordering-contract.md, section 9), and the
// answer. A yes goes through only for the time that was on the screen; doing nothing keeps the booking as it is.

import { useEffect, useRef, useState } from 'react';
import { CalendarClock, Info } from 'lucide-react';
import { scheduling } from '@pantopus/api';
import type { Booking } from '@pantopus/types';
import { Decision } from '@/components/decision/Decision';
import { useOnlineStatus } from '@/components/map/OfflineIndicator';
import { useSettling } from '@/components/takenCareOf/useSettling';
import { toast } from '@/components/ui/toast-store';

const LOOK = { icon: CalendarClock, tile: 'bg-primary-50 text-primary-700 dark:bg-primary-900/30 dark:text-primary-300' };

/** What became of the answer. `words`: why it didn't go through; "maybe": only its answer was lost, so it is looked up. */
export async function answerNewTime(bookingId: string, startAt: string, accept: boolean,
  send: (startAt: string, accept: boolean) => Promise<unknown> = (at, yes) => scheduling.answerNewTime(bookingId, at, yes)): Promise<{ done: boolean; words: string | null; unsure?: boolean }> {
  try {
    await send(startAt, accept);
    return { done: true, words: null };
  } catch (error) {
    const { statusCode: status, message } = (error ?? {}) as { statusCode?: number; message?: string };
    if (status && status >= 400 && status < 500 && status !== 408) return { done: false, words: message || 'That didn’t go through.' };
    return { done: false, unsure: true, words: 'We couldn’t tell if that went through. This is how it stands now.' };
  }
}

/** `onAnswered` reads it again; false: that failed too. `send`: how the answer goes when nobody has to be signed in, on the page of the booking's own link. */
export default function NewTime({ booking, onAnswered, send }: { booking: Pick<Booking, 'id' | 'new_time'>; onAnswered: () => Promise<boolean | void>; send?: (startAt: string, accept: boolean) => Promise<unknown> }) {
  const { isOnline } = useOnlineStatus();
  const [busy, setBusy] = useState<'yes' | 'no' | null>(null);
  /** The time that was answered, until the list no longer has it: it isn't asked about twice, also when the list can't be read. */
  const [answered, setAnswered] = useState<string | null>(null);
  const acted = useRef(false);
  const settling = useSettling(booking.new_time?.start_at ?? '', acted);
  const { new_time: time } = booking;
  const shown = time?.start_at ?? null;
  useEffect(() => { if (answered && shown !== answered) setAnswered(null); }, [answered, shown]);
  const yes = time?.actions.find(({ kind }) => kind === 'booking_new_time_yes');
  const no = time?.actions.find(({ kind }) => kind === 'booking_new_time_no');
  if (!time || !yes || answered === shown) return null;
  const answer = async (accept: boolean) => {
    if (busy) return;
    acted.current = true;
    setBusy(accept ? 'yes' : 'no');
    const { done, words, unsure } = await answerNewTime(booking.id, time.start_at, accept, send);
    if (done) toast.success(accept ? `Changed to ${time.line}` : 'Your booking stays as it was'); else if (words && !unsure) toast.info(words);
    const seen = await onAnswered();
    if (unsure && words) toast.info(seen === false ? 'We couldn’t tell if that went through. Check your connection and try again.' : words);
    if (done) setAnswered(time.start_at);
    setBusy(null);
  };
  return (
    <div {...settling} role="group" aria-label={time.title} tabIndex={-1} className="rounded-2xl border border-app-border bg-app-surface p-4 shadow-sm outline-none" data-testid="booking.newTime">
      <Decision view={{
        look: LOOK, title: time.title, line: time.line, facts: time.facts.map((title) => ({ icon: Info, title, quiet: true })),
        warning: isOnline ? undefined : 'You’re offline. Nothing changes.',
        yes: { label: yes.label, disabled: !isOnline || busy === 'no', working: busy === 'yes' ? 'Saving…' : undefined, onPress: () => { void answer(true); } },
        sideBySide: no && { label: no.label, disabled: !isOnline || busy === 'yes', working: busy === 'no' ? 'Saving…' : undefined, onPress: () => { void answer(false); } },
        nothing: time.nothing_line ?? undefined,
      }} />
    </div>
  );
}
