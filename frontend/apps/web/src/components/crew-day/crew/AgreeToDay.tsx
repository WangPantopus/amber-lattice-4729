'use client';

import { useState } from 'react';
import type { crewDays } from '@pantopus/api';
import { Busy, Choice, Field, Problem, TextArea, TextInput, crewButton } from '../parts';
import { dayFromNow } from './DayForm';

type Named = NonNullable<crewDays.CrewDayAsk['dates']>[number];
/** Two hours to begin with, in the part of the day they named. */
const HOURS: Record<Named['part'], [string, string]> = { morning: ['09:00', '11:00'], afternoon: ['13:00', '15:00'], any: ['09:00', '11:00'] };
const inPart = (part: Named['part'], from: string) => part === 'any' || (part === 'morning' ? from < '12:00' : from >= '12:00');

/** A day a home named, with the crew's own hours. Another day, or other hours than it named, is a question back to the home. */
export default function AgreeToDay({ ask, busy, problem, onAgree }: { ask: crewDays.CrewDayAsk; busy: boolean; problem: string; onAgree: (to: { date: string; window_start: string; window_end: string; note?: string }) => void }) {
  const named = ask.dates ?? [];
  const [picked, setPicked] = useState(named[0]?.date ?? '');
  const [own, setOwn] = useState('');
  const [[from, until], setHours] = useState<[string, string]>(HOURS[named[0]?.part ?? 'any']);
  const [note, setNote] = useState('');
  const [missing, setMissing] = useState('');
  const day = named.find((d) => d.date === picked);
  const date = day ? day.date : own;
  const asksThem = !day || !inPart(day.part, from);
  const send = () => {
    if (!date) { setMissing('Pick the day.'); return; }
    if (until <= from) { setMissing('The visit has to end after it starts.'); return; }
    onAgree({ date, window_start: from, window_end: until, ...(note.trim() ? { note: note.trim() } : {}) });
  };
  return (
    <div className="space-y-4">
      <fieldset className="space-y-2"><legend className="mb-1.5 text-sm font-semibold text-app-text">Which day?</legend>
        {named.map((d) => <Choice key={d.date} crew name="crew-day-agree" checked={picked === d.date} onChange={() => { setMissing(''); setPicked(d.date); setHours(HOURS[d.part]); }} title={d.date_text} detail={`They said ${d.part_text}`} />)}
        <Choice crew name="crew-day-agree" checked={!day} onChange={() => { setMissing(''); setPicked(''); }} title="Another day" detail="They have to say yes to it first." /></fieldset>
      {!day && <Field label="Day">{(p) => <TextInput {...p} type="date" min={dayFromNow(1)} max={dayFromNow(21)} value={own} onChange={(e) => { setMissing(''); setOwn(e.target.value); }} />}</Field>}
      <div className="grid grid-cols-2 gap-4"><Field label="From">{(p) => <TextInput {...p} type="time" step={900} value={from} onChange={(e) => { setMissing(''); setHours([e.target.value, until]); }} />}</Field><Field label="Until">{(p) => <TextInput {...p} type="time" step={900} value={until} onChange={(e) => { setMissing(''); setHours([from, e.target.value]); }} />}</Field></div>
      <Field label="A short note (optional)">{(p) => <TextArea {...p} rows={2} maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} />}</Field>
      <p className="text-sm leading-5 text-app-text-strong">{asksThem ? "They didn't name this time, so they decide. Until then the visit stays as it is." : 'The visit moves to this time. In some cases they have to say yes once more; you see it here then.'}</p>
      <Problem>{missing || problem}</Problem>
      <button type="button" className={crewButton} disabled={busy} onClick={send}><Busy on={busy}>{asksThem ? 'Offer them this time' : 'Agree and move the visit'}</Busy></button>
    </div>
  );
}
