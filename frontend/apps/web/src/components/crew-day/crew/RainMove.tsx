'use client';

import { useState } from 'react';
import type { crewDays } from '@pantopus/api';
import { Busy, Field, Problem, TextArea, When, crewButton, secondaryButton } from '../parts';

/** Rain, while a day moves only to the rain date it had from the start: nothing to choose, one line to add. Without one, what can be done instead. */
export default function RainMove({ day, busy, problem, onSubmit, onCancel }: { day: crewDays.CrewDayDetail; busy: boolean; problem: string; onSubmit: (data: crewDays.CrewDayDatesInput) => void; onCancel: () => void }) {
  const [note, setNote] = useState('Rain is in the forecast.');
  const rain = day.rain_date;
  if (!rain) {
    return (
      <div className="space-y-4 pb-4">
        <p className="text-sm leading-5 text-app-text-strong">This day was opened without a rain date, so it can&apos;t move as a whole. Open a home on this page to offer it another day, one at a time. Or call off the day: every home hears at once, and nobody pays.</p>
        {day.can.cancel && <button type="button" className={secondaryButton} onClick={onCancel}>Call off this day</button>}
      </div>
    );
  }
  return (
    <form className="space-y-4 pb-4" onSubmit={(e) => { e.preventDefault(); onSubmit({ dates: [{ date: rain.date, window_start: rain.window_start, window_end: rain.window_end }], ...(note.trim() ? { note: note.trim() } : {}) }); }}>
      <When>{rain.date_text}, {rain.window_text}</When>
      <p className="text-sm leading-5 text-app-text-strong">Each home says yes to this date by itself, or cancels free. Whoever doesn&apos;t answer isn&apos;t moved and owes nothing.</p>
      {day.rain_check && !day.rain_check.free && <p className="rounded-xl bg-app-warning-bg p-3 text-sm font-medium leading-5 text-app-text">{day.rain_check.text}</p>}
      <Field label="A short note (optional)">{(p) => <TextArea {...p} rows={2} maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} />}</Field>
      <Problem>{problem}</Problem>
      <button type="submit" className={crewButton} disabled={busy}><Busy on={busy}>Ask every home</Busy></button>
    </form>
  );
}
