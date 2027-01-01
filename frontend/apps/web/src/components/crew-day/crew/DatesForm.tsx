'use client';

import { useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import type { crewDays } from '@pantopus/api';
import { Busy, Field, Problem, TextArea, TextInput, crewButton, secondaryButton } from '../parts';
import { dayFromNow } from './DayForm';

/** New dates to offer: two or three for a whole day, one to three for one home. Each home answers for itself. */
export default function DatesForm({ min, start, end, first = null, hint = null, note: words, submitLabel, busy, problem, onSubmit }: {
  min: 1 | 2; start: string; end: string; /** Which days and hours can be offered. */ hint?: string | null; /** The rain date chosen when the day was made. */ first?: { date: string; window_start: string; window_end: string } | null; note: string; submitLabel: string; busy: boolean; problem: string; onSubmit: (data: crewDays.CrewDayDatesInput) => void;
}) {
  const [dates, setDates] = useState(() => (first ? [{ date: first.date, window_start: first.window_start, window_end: first.window_end }] : Array.from({ length: min }, () => ({ date: '', window_start: start, window_end: end }))));
  const [note, setNote] = useState(words);
  const set = (i: number, change: Partial<(typeof dates)[number]>) => setDates(dates.map((d, j) => (j === i ? { ...d, ...change } : d)));
  return (
    <form className="space-y-4 pb-4" onSubmit={(e) => { e.preventDefault(); onSubmit({ dates, ...(note.trim() ? { note: note.trim() } : {}) }); }}>
      {hint && <p className="text-sm leading-5 text-app-text-strong">{hint}</p>}
      {dates.map((d, i) => (
        <div key={i} className="grid grid-cols-2 items-end gap-3 rounded-xl border border-app-border p-3 sm:grid-cols-[1.4fr_1fr_1fr_auto]">
          <div className="col-span-2 sm:col-span-1"><Field label={`Date ${i + 1}`}>{(p) => <TextInput {...p} type="date" required min={dayFromNow(1)} max={first && first.date > dayFromNow(21) ? first.date : dayFromNow(21)} value={d.date} onChange={(e) => set(i, { date: e.target.value })} />}</Field></div>
          <Field label="From">{(p) => <TextInput {...p} type="time" step={900} required value={d.window_start} onChange={(e) => set(i, { window_start: e.target.value })} />}</Field>
          <Field label="Until">{(p) => <TextInput {...p} type="time" step={900} required value={d.window_end} onChange={(e) => set(i, { window_end: e.target.value })} />}</Field>
          {dates.length > (first ? 1 : min) && <button type="button" aria-label={`Remove date ${i + 1}`} className="grid h-12 w-12 place-items-center rounded-xl border border-app-border-strong text-app-text-secondary" onClick={() => setDates(dates.filter((_, j) => j !== i))}><Trash2 className="h-4 w-4" aria-hidden /></button>}
        </div>
      ))}
      {dates.length < 3 && <button type="button" className={`${secondaryButton} !w-auto`} onClick={() => setDates([...dates, { date: '', window_start: start, window_end: end }])}><Plus className="h-4 w-4" aria-hidden />Add a date</button>}
      <Field label="A short note (optional)">{(p) => <TextArea {...p} rows={2} maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} />}</Field>
      <Problem>{problem}</Problem>
      <button type="submit" className={crewButton} disabled={busy || dates.some((d) => !d.date)}><Busy on={busy}>{submitLabel}</Busy></button>
    </form>
  );
}
