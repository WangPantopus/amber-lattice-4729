'use client';

import { useId, useState, type ReactNode } from 'react';
import type { dealHolds } from '@pantopus/api';
import { FILLED_BUTTON, QUIET_BUTTON } from '@/components/takenCareOf/parts';
import { Choice, FIELD, InfoCard } from '../parts';

const DAY = 24 * 60;
const minutes = (time: string) => { const [hour, minute] = time.split(':').map(Number); return hour * 60 + minute; };
const timeOf = (at: number) => `${String(Math.floor(at / 60)).padStart(2, '0')}:${String(at % 60).padStart(2, '0')}`;
/** In the clocks: "12 AM", "7:30 PM". */
const clockText = (time: string): string => { const at = minutes(time); const hour = Math.floor(at / 60); return `${hour % 12 || 12}${at % 60 ? `:${String(at % 60).padStart(2, '0')}` : ''} ${hour < 12 ? 'AM' : 'PM'}`; };
/** In words, as everywhere: "midnight", "noon", "7:30 PM". */
const hourText = (time: string): string => (time === '00:00' ? 'midnight' : time === '12:00' ? 'noon' : clockText(time));
const isAny = (day: dealHolds.HoldDay): day is dealHolds.AnyTime => 'any' in day && day.any === true;
const dayText = (day: dealHolds.HoldDay): string => (isAny(day) ? 'Any time' : `${hourText(day.from)} to ${hourText(day.to)}`);
const sameDay = (a: dealHolds.HoldDay, b: dealHolds.HoldDay): boolean => (isAny(a) || isAny(b) ? isAny(a) && isAny(b) : a.from === b.from && a.to === b.to);
export const sameHours = (a: dealHolds.HoldHours, b: dealHolds.HoldHours): boolean => sameDay(a.week, b.week) && sameDay(a.weekend, b.weekend);
/** "8 AM to 9 PM", "8 AM to 9 PM, weekends any time" */
export const hoursText = ({ week, weekend }: dealHolds.HoldHours): string => (sameDay(week, weekend) ? dayText(week) : `${dayText(week)}, weekends ${isAny(weekend) ? 'any time' : dayText(weekend)}`);
/** What is sent: nothing but the choice itself. */
const bareDay = (day: dealHolds.HoldDay): dealHolds.HoldDay => (isAny(day) ? { any: true } : { from: day.from, to: day.to });
export const bareHours = ({ week, weekend }: dealHolds.HoldHours): dealHolds.HoldHours => ({ week: bareDay(week), weekend: bareDay(weekend) });
export const hasAnyTime = ({ week, weekend }: dealHolds.HoldHours): boolean => isAny(week) || isAny(weekend);
/** What the hours in the night mean, where they are among these: a task says it, a thing only of "Any time". */
export function nightLine(words: dealHolds.HoursSheet, hours: dealHolds.HoldHours): string | null {
  const { night } = words;
  if (!night) return null;
  const [from, to] = [minutes(night.from), minutes(night.to)];
  const isNight = (at: number) => (from > to ? at >= from || at < to : at >= from && at < to);
  const reaches = (day: dealHolds.HoldDay) => {
    if (isAny(day)) return true;
    const start = minutes(day.from);
    const long = (minutes(day.to) - start + DAY) % DAY;
    for (let at = 0; at < long; at += 1) if (isNight((start + at) % DAY)) return true;
    return false;
  };
  return reaches(hours.week) || reaches(hours.weekend) ? night.line : null;
}
/** Counted past midnight. The same words as the server's (`HOURS_INVALID`). */
function wrongDay(day: dealHolds.HoldDay, least: number): string | null {
  if (isAny(day)) return null;
  const long = (minutes(day.to) - minutes(day.from) + DAY) % DAY;
  return long === 0 ? 'Choose two different times, or “Any time”.' : long < least ? 'Leave at least an hour.' : null;
}

const DAYS = [['week', 'Monday to Friday'], ['weekend', 'Saturday and Sunday']] as const;
/** Where the clocks begin when "Any time" goes off and nothing else is known. */
const USUAL: dealHolds.HoldRange = { from: '08:00', to: '21:00' };

/** "When Pantopus can purchase for me", apart for the week and the weekend: a range, also past midnight, or "Any time". */
export default function HoursFields({ words, value, refused, blocked = false, save = 'Save hours', busy = false, off = false, children, onChange, onSave, onBack }: {
  words: dealHolds.HoursSheet; value: dealHolds.HoldHours; /** What the server said about one of the two. */ refused?: { day: string; line: string } | null;
  /** They can be read and not changed: the reason stands among `children`. */ blocked?: boolean;
  save?: string; busy?: boolean; off?: boolean; children?: ReactNode; onChange?: () => void; onSave: (hours: dealHolds.HoldHours) => void; onBack: () => void;
}) {
  const id = useId();
  const [hours, setHours] = useState(value);
  // The clocks keep what they showed while "Any time" is on.
  const [clocks, setClocks] = useState({ week: isAny(value.week) ? USUAL : value.week, weekend: isAny(value.weekend) ? USUAL : value.weekend });
  const step = words.step_minutes ?? 15;
  const steps = Array.from({ length: DAY / step }, (_, n) => timeOf(n * step));
  const wrongOf = (key: 'week' | 'weekend') => wrongDay(hours[key], words.least_minutes ?? 60) ?? (refused?.day === key ? refused.line : null);
  const wrong = DAYS.some(([key]) => wrongDay(hours[key], words.least_minutes ?? 60));
  const set = (key: 'week' | 'weekend', day: dealHolds.HoldDay) => { onChange?.(); setHours({ ...hours, [key]: day }); if (!isAny(day)) setClocks({ ...clocks, [key]: day }); };
  // About the weekdays' range, or the weekend's where they are "Any time": the server's sentence until something is chosen, and then the same one with that.
  const range = isAny(hours.week) ? hours.weekend : hours.week;
  const every = words.waits_first ?? words.waits?.line.split(' With “')[0] ?? (words.night ? 'Every booking, with its first 30 minutes.' : 'Every hold, with all of its 30 minutes.');
  const night = nightLine(words, hours);
  const waits = isAny(range) ? null : sameHours(hours, words) && words.waits ? words.waits.line
    : `${every} With “until ${hourText(range.to)}” the last one is at ${hourText(timeOf((minutes(range.to) - 30 + DAY) % DAY))}.`;
  return (
    // What has the keyboard is never behind the buttons or the phone's tabs.
    <div className="space-y-4 [&_input]:scroll-mb-48 [&_select]:scroll-mb-36" data-testid="hold.hours">
      <h2 id="hold-hours" tabIndex={-1} className="px-1 text-[22px] font-bold leading-8 text-app-text outline-none [overflow-wrap:anywhere]">{words.title}</h2>
      {DAYS.map(([key, label]) => {
        const day = hours[key];
        const said = wrongOf(key);
        const note = said ?? (!isAny(day) && day.to < day.from && day.to !== '00:00' ? words.past_midnight : null) ?? null;
        return (
          <fieldset key={key} disabled={blocked || busy} className="min-w-0 space-y-2.5">
            <legend className="mb-2 px-1 text-[15px] font-semibold text-app-text">{label}</legend>
            {/* Over the clocks: it stays where it was pressed when they go away. */}
            {words.any ? <Choice on={isAny(day)} disabled={blocked} title={words.any.title} onChange={(on) => set(key, on ? { any: true } : clocks[key])} testId={`hold.hours.${key}.any`} /> : null}
            {isAny(day) ? null : (
              <div className="rounded-xl border border-app-border bg-app-surface px-3 py-2">
                {/* On one line where there is room, so that both "Any time" are in sight over the buttons. */}
                <div className="flex flex-wrap gap-x-1.5 gap-y-1 sm:gap-x-6">
                  {(['from', 'to'] as const).map((end) => (
                    <label key={end} className="flex min-h-[44px] items-center gap-1 text-[15px] text-app-text sm:gap-2">
                      <span className="min-w-9">{end === 'from' ? 'From' : 'Until'}</span>
                      <select value={day[end]} onChange={(event) => set(key, { ...day, [end]: event.target.value })} aria-describedby={note ? `${id}-${key}` : undefined} className={`${FIELD} !px-2`} data-testid={`hold.hours.${key}.${end}`}>{steps.map((time) => <option key={time} value={time}>{clockText(time)}</option>)}</select>
                    </label>
                  ))}
                </div>
                <p id={`${id}-${key}`} role="status" className={note ? `pt-1 text-[14px] leading-5 ${said ? 'text-app-warning' : 'text-app-text-secondary'}` : 'sr-only'}>{note}</p>
              </div>
            )}
          </fieldset>
        );
      })}
      {words.any && hasAnyTime(hours) ? <InfoCard tone="warn" title={words.any.title} line={words.any.line} status testId="hold.hours.anyLine" /> : null}
      {night && !(words.any && hasAnyTime(hours)) ? <InfoCard tone="warn" title={night} status testId="hold.hours.nightLine" /> : null}
      <InfoCard tone="plain" title={words.any_hour.title} line={words.any_hour.line} />
      {waits ? <InfoCard tone="plain" title={words.waits?.title ?? 'Waits for your hours'} line={waits} testId="hold.hours.waits" /> : null}
      {/* In sight at every size: nobody closes this and believes that the hours were changed. */}
      <div className="sticky bottom-[min(54px,var(--fab-lift,0px))] z-10 -mx-4 space-y-2.5 border-t border-app-border-subtle bg-app-surface px-4 py-3" data-testid="hold.hours.buttons">
        {children}
        <div className="flex flex-wrap gap-2.5">
          {blocked ? null : <button type="button" onClick={() => onSave(bareHours(hours))} disabled={wrong || off || busy} className={`grow-[2] basis-32 ${FILLED_BUTTON} !px-3`} data-testid="hold.hours.save">{busy ? 'One moment…' : save}</button>}
          <button type="button" onClick={onBack} disabled={busy} className={`grow basis-20 ${QUIET_BUTTON}`} data-testid="hold.hours.back">Back</button>
        </div>
      </div>
    </div>
  );
}
