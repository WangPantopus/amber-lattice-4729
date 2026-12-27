'use client';

import { useState } from 'react';
import type { dealHolds } from '@pantopus/api';
import { FILLED_BUTTON, QUIET_BUTTON } from '@/components/takenCareOf/parts';
import { FIELD, FIELDS, FieldRow, InfoCard, Note } from '../parts';

const minutes = (time: string) => { const [hour, minute] = time.split(':').map(Number); return hour * 60 + minute; };
const timeOf = (at: number) => `${String(Math.floor(at / 60)).padStart(2, '0')}:${String(at % 60).padStart(2, '0')}`;
/** "9 AM", "7:30 PM" */
export const hourText = (time: string): string => { const at = minutes(time); const hour = Math.floor(at / 60); return `${hour % 12 || 12}${at % 60 ? `:${String(at % 60).padStart(2, '0')}` : ''} ${hour < 12 ? 'AM' : 'PM'}`; };
export const rangeText = (range: dealHolds.HoldRange): string => `${hourText(range.from)}–${hourText(range.to)}`;
export const sameHours = (a: dealHolds.HoldRange, b: dealHolds.HoldRange): boolean => a.from === b.from && a.to === b.to;
const DAYS = [['week', 'Monday to Friday'], ['weekend', 'Saturday and Sunday']] as const;

/** "When Pantopus can purchase for me": narrower than the widest, apart for the week and the weekend, an hour at least. */
export default function HoursFields({ words, value, onSave, onBack }: { words: dealHolds.HoldSheet['hold']['hours']; value: dealHolds.HoldHours; onSave: (hours: dealHolds.HoldHours) => void; onBack: () => void }) {
  const [hours, setHours] = useState(value);
  const steps = Array.from({ length: (minutes(words.widest.to) - minutes(words.widest.from)) / 15 + 1 }, (_, n) => timeOf(minutes(words.widest.from) + n * 15));
  const short = (range: dealHolds.HoldRange) => minutes(range.to) - minutes(range.from) < 60;
  const wrong = DAYS.some(([key]) => short(hours[key]));
  // Its example names the hours as they were read.
  const example = sameHours(hours.week, words.week);
  return (
    <div className="space-y-4" data-testid="hold.hours">
      <h2 id="hold-hours" tabIndex={-1} className="px-1 text-[22px] font-bold leading-8 text-app-text outline-none [overflow-wrap:anywhere]">{words.title}</h2>
      {DAYS.map(([key, label]) => (
        <fieldset key={key} className="min-w-0">
          <legend className="mb-2 px-1 text-[15px] font-semibold text-app-text">{label}</legend>
          <div className={FIELDS}>
            {(['from', 'to'] as const).map((end) => (
              <FieldRow key={end} label={end === 'from' ? 'From' : 'Until'} hint={end === 'to' && short(hours[key]) ? 'Leave at least an hour.' : undefined}>
                {(id) => <select id={id} value={hours[key][end]} onChange={(event) => setHours({ ...hours, [key]: { ...hours[key], [end]: event.target.value } })} className={FIELD} data-testid={`hold.hours.${key}.${end}`}>{steps.map((time) => <option key={time} value={time}>{hourText(time)}</option>)}</select>}
              </FieldRow>
            ))}
          </div>
        </fieldset>
      ))}
      <InfoCard tone="plain" title={words.any_hour.title} line={words.any_hour.line} />
      <InfoCard tone="plain" title={words.waits.title} line={example ? words.waits.line : words.waits.line.split('. ')[0].replace(/\.?$/, '.')} />
      <Note>{words.line}</Note>
      <div className="flex flex-wrap gap-2.5">
        <button type="button" onClick={() => onSave(hours)} disabled={wrong} className={`flex-1 basis-40 ${FILLED_BUTTON}`} data-testid="hold.hours.save">Save hours</button>
        <button type="button" onClick={onBack} className={`flex-1 basis-32 ${QUIET_BUTTON}`}>Back</button>
      </div>
    </div>
  );
}
