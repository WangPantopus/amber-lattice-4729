'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Timer } from 'lucide-react';
import type { crewDays } from '@pantopus/api';
import { Card, Photos, Rows, StateCard, dollars } from './parts';

// When each answer of the server's arrived, by its own `server_now`: every clock that shows one proposal then shows the same time.
const arrived = new Map<string, number>();
const arrivedAt = (serverNow: string) => {
  const known = arrived.get(serverNow);
  if (known !== undefined) return known;
  if (arrived.size > 20) arrived.clear();
  arrived.set(serverNow, Date.now());
  return Date.now();
};

/** Milliseconds left by the server's clock: this device's own may be wrong, so only the time since the answer came is its. */
function useLeft(expiresAt: string | null | undefined, serverNow: string | undefined, onOver?: () => void): number | null {
  const [left, setLeft] = useState<number | null>(null);
  const over = useRef(onOver);
  useEffect(() => { over.current = onOver; }, [onOver]);
  useEffect(() => {
    if (!expiresAt || !serverNow) { setLeft(null); return undefined; }
    // Not performance.now(): it can stand still while a phone sleeps.
    const [total, since] = [Date.parse(expiresAt) - Date.parse(serverNow), arrivedAt(serverNow)];
    let told = false;
    const tick = () => {
      const now = Math.max(0, total - (Date.now() - since));
      setLeft(now);
      if (now === 0 && !told) { told = true; over.current?.(); }
    };
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [expiresAt, serverNow]);
  return left;
}

/** "7:20 left to answer". `onOver` once it has run out: the server says then what stands. */
export function TimeLeft({ expiresAt, serverNow, expiresText, onOver }: { expiresAt?: string | null; serverNow?: string; expiresText?: string | null; onOver?: () => void }) {
  const left = useLeft(expiresAt, serverNow, onOver);
  if (left === null) return null;
  const seconds = Math.ceil(left / 1000);
  return (
    <p className="flex flex-wrap items-center gap-x-2 text-sm font-semibold leading-5 text-app-text"><Timer className="h-4 w-4 flex-none text-app-warning" aria-hidden />
      <span role="timer" className="tabular-nums">{seconds > 0 ? `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')} left` : 'Time is up'}</span>
      {expiresText && <span className="font-normal text-app-text-secondary">{expiresText}</span>}</p>
  );
}

/** What the crew found and what a yes would change, each amount on its own line. */
export function ExtraAsked({ extra, agreed, onOver, children }: { extra: crewDays.CrewDayExtra; agreed: number; onOver: () => void; children?: ReactNode }) {
  const tax = extra.additional_tax_cents ?? 0;
  return (
    <>
      {extra.photos && extra.photos.length > 0 && <Card title="What they found"><Photos photos={extra.photos} label="Photo of the extra work" lead /></Card>}
      <Card title="What changes">
        <Rows rows={[{ label: 'Agreed total', value: dollars(agreed) },
          { label: <>{extra.description}{tax > 0 && <span className="block text-[0.8125rem]">Includes {dollars(tax)} sales tax</span>}</>, value: `+${dollars(extra.additional_cents ?? extra.amount_cents)}` },
          { label: 'New total', value: dollars(extra.total_cents), strong: true }, ...(extra.minutes ? [{ label: 'Extra time', value: `About ${extra.minutes} minutes` }] : [])]} />
        <div className="mt-3 space-y-2">
          <TimeLeft expiresAt={extra.expires_at} serverNow={extra.server_now} expiresText={extra.expires_text} onOver={onOver} />
          <p className="text-sm leading-5 text-app-text-secondary">If you don&apos;t answer, nothing is added and the crew goes on with the work you agreed.</p>
          {children}
        </div>
      </Card>
    </>
  );
}

const ENDED: Record<crewDays.CrewDayExtraLast['status'], [crewDays.Tone, string]> = { approved: ['good', 'Extra work added'], declined: ['neutral', 'Extra work not added'], withdrawn: ['neutral', 'Extra work taken back'], expired: ['neutral', 'Extra work not added'] };

/** How the last proposal ended, in the server's words. */
export function ExtraEnded({ last }: { last: crewDays.CrewDayExtraLast }) {
  const [tone, title] = ENDED[last.status] ?? ENDED.expired;
  return <StateCard tone={tone} title={title} body={last.text} />;
}
