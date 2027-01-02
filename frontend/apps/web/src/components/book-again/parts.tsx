'use client';

// What both pages of a private request are made of: who it is about, a card, its lines, and the time and length of a visit.

import type { ReactNode } from 'react';
import Image from 'next/image';
import { Check, type LucideIcon } from 'lucide-react';
import type { gigRequests } from '@pantopus/api';
import TaskAnswers from '@/components/gig-detail/TaskAnswers';
import { itemLines, lengthOf } from './words';

export const CARD = 'rounded-2xl border border-app-border bg-app-surface p-4 sm:p-5';
export const FIELD = 'mt-1.5 block min-h-[44px] w-full min-w-0 rounded-xl border border-app-border-strong bg-app-surface px-3 py-2 text-base text-app-text placeholder:text-app-text-muted focus:border-primary-500 focus:outline-none focus:ring-1 focus:ring-primary-500';
export const LABEL = 'block text-[15px] font-semibold text-app-text';

export function Person({ person, line }: { person: gigRequests.GigRequestPerson | null; line: ReactNode }) {
  const name = person?.name ?? 'Someone';
  const initials = name.split(/\s+/).map((word) => word[0]).join('').slice(0, 2).toUpperCase();
  return (
    <div className="flex min-w-0 items-center gap-3">
      <span aria-hidden className="relative flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-full bg-primary-100 text-[15px] font-bold text-primary-700 dark:bg-primary-950 dark:text-primary-200">
        {person?.photo_url ? <Image src={person.photo_url} alt="" fill sizes="48px" className="object-cover" unoptimized /> : initials}
      </span>
      <div className="min-w-0">
        <p className="break-words text-[17px] font-bold leading-6 text-app-text">{name}</p>
        <p className="break-words text-[14px] leading-5 text-app-text-secondary">{line}</p>
      </div>
    </div>
  );
}

/** "When … Sat, Jan 16, 9–11 AM": one line, or two when there is no room. */
export function Fact({ label, children }: { label: ReactNode; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 py-2">
      <dt className="text-[14px] text-app-text-secondary">{label}</dt>
      <dd className="min-w-0 break-words text-[15px] font-semibold text-app-text">{children}</dd>
    </div>
  );
}

export function Includes({ rows, mine }: { rows: gigRequests.GigRequest['includes']; /** The reader is the helper. */ mine: boolean }) {
  if (!rows?.length) return null;
  return (
    <ul className="mt-3 space-y-1.5">
      {rows.map((row) => (
        <li key={row.key} className="flex items-start gap-2 text-[14px] leading-5 text-app-text-strong">
          <Check aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-app-success" />
          <span className="min-w-0 break-words">{row.label}{row.by === 'poster' ? (mine ? ' (they have it)' : ' (you have it)') : ''}</span>
        </li>
      ))}
    </ul>
  );
}

/** The list of things that goes with the work: both read it before anybody says yes. Nothing where there is none. */
export function Items({ items, children }: { items: gigRequests.GigRequest['items']; children?: ReactNode }) {
  const lines = itemLines(items);
  if (!lines.length) return null;
  return (
    <div className="mt-3" data-testid="request-items">
      <h3 className="text-[14px] font-semibold text-app-text">Items</h3>
      <ul className="mt-1 list-disc space-y-1 pl-5 text-[14px] leading-5 text-app-text-strong">
        {lines.map((line, at) => <li key={at} className="break-words">{line}</li>)}
      </ul>
      {children}
    </div>
  );
}

/** The task page's "Good to know". The list of items stands by itself above it, and what only a booked helper reads is never in it. */
export function GoodToKnow({ answers }: { answers: gigRequests.GigRequest['answers'] }) {
  return <TaskAnswers answers={answers?.filter((one) => one.key !== 'items' && !one.helper_only)} showLocks={false} />;
}

const TONES = {
  good: 'border-green-200 bg-green-50 text-green-900 dark:border-green-900 dark:bg-green-950 dark:text-green-100',
  info: 'border-blue-200 bg-blue-50 text-blue-900 dark:border-blue-900 dark:bg-blue-950 dark:text-blue-100',
  warning: 'border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-100',
  plain: 'border-app-border bg-app-surface-sunken text-app-text',
} as const;

export function Said({ tone, icon: Icon, title, children, testId }: { tone: keyof typeof TONES; icon: LucideIcon; title: string; children?: ReactNode; testId?: string }) {
  return (
    <div role="status" className={`flex items-start gap-3 rounded-2xl border p-4 ${TONES[tone]}`} data-testid={testId}>
      <Icon aria-hidden className="mt-0.5 h-5 w-5 shrink-0" />
      <div className="min-w-0">
        <p className="break-words text-[16px] font-bold leading-6">{title}</p>
        {children ? <div className="mt-0.5 break-words text-[14px] leading-5">{children}</div> : null}
      </div>
    </div>
  );
}

export const Problem = ({ children }: { children: ReactNode }) => (
  <p role="alert" className="rounded-xl border border-red-200 bg-red-50 px-3 py-2.5 text-[14px] leading-5 text-red-800 dark:border-red-900 dark:bg-red-950 dark:text-red-200">{children}</p>
);

const LENGTHS = [30, 60, 90, 120, 180, 240, 300, 360, 480];
/** When it starts, on the clock of the place, and how long it takes. */
export function WhenFields({ start, minutes, zoneName, onStart, onMinutes, disabled }: {
  start: string; minutes: number; /** Where the clock of the place isn't this device's. */ zoneName: string | null;
  onStart: (value: string) => void; onMinutes: (value: number) => void; disabled?: boolean;
}) {
  const lengths = LENGTHS.includes(minutes) || !minutes ? LENGTHS : [...LENGTHS, minutes].sort((a, b) => a - b);
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <label className={LABEL}>
        Starts{zoneName ? ` (${zoneName})` : ''}
        <input type="datetime-local" value={start} onChange={(e) => onStart(e.target.value)} disabled={disabled} data-testid="again-start" className={FIELD} />
      </label>
      <label className={LABEL}>
        Takes about
        <select value={minutes || ''} onChange={(e) => onMinutes(Number(e.target.value))} disabled={disabled} data-testid="again-length" className={FIELD}>
          <option value="" disabled>Choose how long</option>
          {lengths.map((length) => <option key={length} value={length}>{lengthOf(length)}</option>)}
        </select>
      </label>
    </div>
  );
}
