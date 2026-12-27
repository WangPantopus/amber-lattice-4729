'use client';

// Days and hours that repeat: "Mon–Fri, 4 to 6 PM". The same fields for when a helper can work and for when an item can be
// picked up or brought.

import { Plus, Trash2 } from 'lucide-react';
import { FOCUS, TEXT_BUTTON } from '@/components/takenCareOf/parts';
import { FIELD } from './parts';

/** `days`: 1 is Monday. The times are on the clock at the place, "16:00". */
export interface DayWindow { days: number[]; from: string; to: string }
export const MOST_WINDOWS = 7;
/** Side by side, also on a narrow phone. */
const HOUR = `min-w-0 flex-1 basis-24 max-sm:!px-2 max-sm:[&::-webkit-calendar-picker-indicator]:hidden ${FIELD}`;
const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const DAY_NAMES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

/** What has to be right with them, or null. */
export function windowsProblem(windows: DayWindow[], none: string): string | null {
  if (!windows.length) return none;
  if (windows.some((one) => !one.days.length)) return 'Choose at least one day.';
  return windows.some((one) => !one.from || !one.to || one.from >= one.to) ? 'A day has to end after it starts. For a night, add two times.' : null;
}

const hour = (time: string) => { const [h, m] = time.split(':').map(Number); return `${h % 12 || 12}${m ? `:${String(m).padStart(2, '0')}` : ''}`; };
const half = (time: string) => (Number(time.slice(0, 2)) < 12 ? 'AM' : 'PM');
/** "Sat–Sun · 9–5", as the server says it. */
export function windowText({ days, from, to }: DayWindow): string {
  const sorted = [...days].sort((a, b) => a - b);
  const run = sorted.length > 1 && sorted.every((day, i) => !i || day === sorted[i - 1] + 1);
  const said = sorted.length === 7 ? 'Every day' : run ? `${DAYS[sorted[0] - 1]}–${DAYS[sorted[sorted.length - 1] - 1]}` : sorted.map((day) => DAYS[day - 1]).join(', ');
  const [a, b] = [Number(from.slice(0, 2)), Number(to.slice(0, 2))];
  const plain = from.endsWith(':00') && to.endsWith(':00') && a >= 6 && a < 12 && b > 12 && b <= 18;
  return `${said} · ${plain ? `${hour(from)}–${hour(to)}` : `${hour(from)}${half(from) === half(to) ? '' : ` ${half(from)}`}–${hour(to)} ${half(to)}`}`;
}

export default function WindowFields({ windows, onChange, added, testId }: { windows: DayWindow[]; onChange: (windows: DayWindow[]) => void; /** What another row starts with. */ added: DayWindow; testId: string }) {
  const change = (i: number, part: Partial<DayWindow>) => onChange(windows.map((one, at) => (at === i ? { ...one, ...part } : one)));
  return (
    <>
      {windows.map((one, i) => (
        <fieldset key={i} className="min-w-0 space-y-3 rounded-xl border border-app-border p-3" data-testid={`${testId}.window`}>
          <legend className="sr-only">{windows.length > 1 ? `Times ${i + 1}` : 'Times'}</legend>
          <div className="grid grid-cols-7 gap-1 max-[260px]:grid-cols-4">
            {DAYS.map((name, at) => {
              const on = one.days.includes(at + 1);
              return (
                <button key={name} type="button" aria-pressed={on} aria-label={DAY_NAMES[at]} onClick={() => change(i, { days: on ? one.days.filter((day) => day !== at + 1) : [...one.days, at + 1] })}
                  className={`min-h-[44px] min-w-0 rounded-lg text-[13px] font-semibold transition ${on ? 'bg-primary-600 text-white hover:bg-primary-700' : 'bg-app-surface-sunken text-app-text hover:bg-app-hover dark:bg-app-surface-raised'} ${FOCUS}`}>{name}</button>
              );
            })}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <input type="time" aria-label="From" value={one.from} onChange={(event) => change(i, { from: event.target.value })} className={HOUR} data-testid={`${testId}.from`} /><span aria-hidden>–</span>
            <input type="time" aria-label="Until" value={one.to} onChange={(event) => change(i, { to: event.target.value })} className={HOUR} data-testid={`${testId}.to`} />
            {windows.length > 1 ? <button type="button" aria-label="Remove these times" onClick={() => onChange(windows.filter((_, at) => at !== i))} className={`flex h-11 w-11 items-center justify-center rounded-lg text-app-text-secondary hover:bg-app-hover ${FOCUS}`}><Trash2 aria-hidden className="h-5 w-5" /></button> : null}
          </div>
        </fieldset>
      ))}
      {windows.length < MOST_WINDOWS ? <button type="button" onClick={() => onChange([...windows, added])} className={`gap-1.5 ${TEXT_BUTTON}`}><Plus aria-hidden className="h-4 w-4" />Add other times</button> : null}
    </>
  );
}
