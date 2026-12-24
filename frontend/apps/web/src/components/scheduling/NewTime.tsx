'use client';

// A new time a business suggested for a booking (docs/product/autopilot-v2/14-ordering-contract.md, section 9), and the
// answer. A yes goes through only for the time that was on the screen; doing nothing keeps the booking as it is.

import { useRef, useState } from 'react';
import { CalendarClock, Info } from 'lucide-react';
import { scheduling } from '@pantopus/api';
import type { Booking } from '@pantopus/types';
import { Decision } from '@/components/decision/Decision';
import { useOnlineStatus } from '@/components/map/OfflineIndicator';
import { useSettling } from '@/components/takenCareOf/useSettling';
import { toast } from '@/components/ui/toast-store';

const LOOK = { icon: CalendarClock, tile: 'bg-primary-50 text-primary-700 dark:bg-primary-900/30 dark:text-primary-300' };

/** What became of the answer. `words`: why it didn't go through; "maybe": only its answer was lost, so it is looked up. */
export async function answerNewTime(bookingId: string, startAt: string, accept: boolean): Promise<{ done: boolean; words: string | null }> {
  try {
    await scheduling.answerNewTime(bookingId, startAt, accept);
    return { done: true, words: null };
  } catch (error) {
    const { statusCode: status, message } = (error ?? {}) as { statusCode?: number; message?: string };
    if (status && status >= 400 && status < 500 && status !== 408) return { done: false, words: message || 'That didn’t go through.' };
    return { done: false, words: 'We couldn’t tell if that went through. This is how it stands now.' };
  }
}

export default function NewTime({ booking, onAnswered }: { booking: Booking; onAnswered: () => void }) {
  const { isOnline } = useOnlineStatus();
  const [busy, setBusy] = useState<'yes' | 'no' | null>(null);
  const acted = useRef(false);
  const settling = useSettling(booking.new_time?.start_at ?? '', acted);
  const { new_time: time } = booking;
  if (!time) return null;
  const answer = async (accept: boolean) => {
    if (busy) return;
    acted.current = true;
    setBusy(accept ? 'yes' : 'no');
    const { done, words } = await answerNewTime(booking.id, time.start_at, accept);
    if (done) toast.success(accept ? `Changed to ${time.line}` : 'Your booking stays as it was'); else if (words) toast.info(words);
    setBusy(null);
    onAnswered();
  };
  return (
    <div {...settling} className="rounded-2xl border border-app-border bg-app-surface p-4 shadow-sm" data-testid="booking.newTime">
      <Decision view={{
        look: LOOK, title: time.title, line: time.line, facts: time.facts.map((title) => ({ icon: Info, title, quiet: true })),
        warning: isOnline ? undefined : 'You’re offline. Nothing changes.',
        yes: { label: time.yes ?? 'Take the new time', disabled: !isOnline || busy === 'no', working: busy === 'yes' ? 'Saving…' : undefined, onPress: () => { void answer(true); } },
        sideBySide: { label: time.no ?? 'Keep the old time', disabled: !isOnline || busy === 'yes', working: busy === 'no' ? 'Saving…' : undefined, onPress: () => { void answer(false); } },
        nothing: time.nothing_line ?? undefined,
      }} />
    </div>
  );
}
