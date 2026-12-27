'use client';

import { useSyncExternalStore } from 'react';
import { Clock } from 'lucide-react';
import type { ai } from '@pantopus/api';

const everyMinute = (listener: () => void) => { const timer = setInterval(listener, 5000); return () => clearInterval(timer); };
const minute = () => Math.floor(Date.now() / 60_000);

/** "7:02 AM at home", running, and whose times the page tells. Only where this device tells another time than home. */
export default function HomeClock({ clock }: { clock: NonNullable<ai.NeedsYouToday['home_clock']> }) {
  const now = useSyncExternalStore(everyMinute, minute, minute) * 60_000;
  let time: string;
  try {
    time = new Date(now).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: clock.time_zone });
  } catch {
    return null;
  }
  return (
    <p className="flex items-start gap-2 px-1 pb-1 text-[14px] leading-5 text-app-text-secondary" data-testid="today.homeClock">
      <Clock aria-hidden className="mt-0.5 h-4 w-4 shrink-0" />
      <span><span className="font-semibold tabular-nums text-app-text">{time} {clock.label}.</span> {clock.times_line}</span>
    </p>
  );
}
