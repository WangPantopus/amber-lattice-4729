'use client';

import { X } from 'lucide-react';
import type { SuggestedHour } from './claimApi';
import { Notice, TextButton } from './parts';

// K4's weekly hours. A day can have two ranges (lunch and dinner), saved the way the Locations & Hours editor saves
// split days: one row per range. A week holds at most seven rows, so a busier week is folded before saving (see
// rowsToSave), and the owner is told how before they publish.

export const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

export type Range = { day_of_week: number; open_time: string; close_time: string; is_closed: boolean };
export type SavedRow = Range & { notes?: string };

const MAX_ROWS = 7;
const MAX_RANGES_A_DAY = 2;

/** The suggested week as ranges: each day its open ranges (earliest first), or one closed row. */
export function rangesFromSuggestion(suggested: SuggestedHour[]): Range[] {
  return DAY_NAMES.flatMap((_, day) => {
    const open = suggested
      .filter((h) => h.day_of_week === day && !h.is_closed && h.open_time && h.close_time)
      .map((h) => ({ day_of_week: day, open_time: String(h.open_time).slice(0, 5), close_time: String(h.close_time).slice(0, 5), is_closed: false }))
      .sort((a, b) => a.open_time.localeCompare(b.open_time))
      .slice(0, MAX_RANGES_A_DAY);
    return open.length ? open : [{ day_of_week: day, open_time: '', close_time: '', is_closed: true }];
  });
}

export function usualWeek(): Range[] {
  return DAY_NAMES.map((_, i) => ({
    day_of_week: i,
    open_time: i >= 1 && i <= 5 ? '09:00' : '',
    close_time: i >= 1 && i <= 5 ? '17:00' : '',
    is_closed: i === 0 || i === 6,
  }));
}

const filled = (r: Range) => !r.is_closed && !!r.open_time && !!r.close_time;

const minutes = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
/** When a range closes, in minutes from the day's start: a close at or before its opening is after midnight. */
const closesAt = (r: Range) => minutes(r.close_time) + (minutes(r.close_time) <= minutes(r.open_time) ? 24 * 60 : 0);

/**
 * The rows to save (at most seven). One row per range, closed days as closed rows. If that's more than seven, closed
 * days are left unset; if still more, a day with two ranges becomes one row from its earliest opening to its latest
 * closing (a range past midnight closes latest), with both ranges in the row's note.
 */
export function rowsToSave(ranges: Range[]): { rows: SavedRow[]; folded: boolean; closedLeftOut: boolean } {
  const days = DAY_NAMES.map((_, day) => {
    const mine = ranges.filter((r) => r.day_of_week === day);
    const open = mine.filter(filled);
    return { day, closed: open.length === 0, open };
  });
  const full: SavedRow[] = days.flatMap((d) => (d.closed ? [{ day_of_week: d.day, open_time: '', close_time: '', is_closed: true }] : d.open));
  if (full.length <= MAX_ROWS) return { rows: full, folded: false, closedLeftOut: false };
  const openOnly = full.filter((r) => !r.is_closed);
  if (openOnly.length <= MAX_ROWS) return { rows: openOnly, folded: false, closedLeftOut: true };
  const folded: SavedRow[] = days.filter((d) => !d.closed).map((d) => {
    if (d.open.length === 1) return d.open[0];
    const byOpening = [...d.open].sort((a, b) => minutes(a.open_time) - minutes(b.open_time));
    const lastToClose = d.open.reduce((latest, r) => (closesAt(r) > closesAt(latest) ? r : latest));
    return {
      day_of_week: d.day,
      open_time: byOpening[0].open_time,
      close_time: lastToClose.close_time,
      is_closed: false,
      notes: `Open ${byOpening.map((r) => `${r.open_time}–${r.close_time}`).join(' and ')}`,
    };
  });
  return { rows: folded, folded: true, closedLeftOut: true };
}

export default function WeekHours({ ranges, onChange }: { ranges: Range[]; onChange: (next: Range[]) => void }) {
  const update = (idx: number, patch: Partial<Range>) => onChange(ranges.map((r, i) => (i === idx ? { ...r, ...patch } : r)));
  const setClosed = (day: number, closed: boolean) => {
    const others = ranges.filter((r) => r.day_of_week !== day);
    const first = ranges.find((r) => r.day_of_week === day);
    const one: Range = closed
      ? { day_of_week: day, open_time: '', close_time: '', is_closed: true }
      : { day_of_week: day, open_time: first?.open_time || '09:00', close_time: first?.close_time || '17:00', is_closed: false };
    onChange([...others, one].sort(byDayThenOpen));
  };
  const addRange = (day: number) => onChange([...ranges, { day_of_week: day, open_time: '17:00', close_time: '21:00', is_closed: false }].sort(byDayThenOpen));
  const removeRange = (idx: number) => onChange(ranges.filter((_, i) => i !== idx));
  const { folded, closedLeftOut } = rowsToSave(ranges);

  return (
    <div className="space-y-2" data-testid="claim-week-hours">
      {DAY_NAMES.map((name, day) => {
        const mine = ranges.map((r, idx) => ({ r, idx })).filter(({ r }) => r.day_of_week === day);
        const closed = mine.every(({ r }) => r.is_closed);
        return (
          <div key={name} className="grid grid-cols-12 items-start gap-2">
            <div className="col-span-2 pt-1 text-sm text-app-text-strong">{name}</div>
            <label className="col-span-3 inline-flex items-center gap-2 pt-1 text-sm">
              <input type="checkbox" checked={closed} onChange={(e) => setClosed(day, e.target.checked)} />
              Closed
            </label>
            <div className="col-span-7 space-y-1.5">
              {!closed && mine.map(({ r, idx }, n) => (
                <div key={idx} className="flex items-center gap-2">
                  <input type="time" aria-label={`${name} opening time${n ? ' (second range)' : ''}`} value={r.open_time}
                    onChange={(e) => update(idx, { open_time: e.target.value })}
                    className="min-w-0 flex-1 rounded border border-app-border px-2 py-1 text-sm" />
                  <input type="time" aria-label={`${name} closing time${n ? ' (second range)' : ''}`} value={r.close_time}
                    onChange={(e) => update(idx, { close_time: e.target.value })}
                    className="min-w-0 flex-1 rounded border border-app-border px-2 py-1 text-sm" />
                  {n > 0 ? (
                    <button type="button" onClick={() => removeRange(idx)} aria-label={`Remove ${name}'s second range`} className="shrink-0 rounded p-1 text-app-text-secondary hover:bg-app-hover">
                      <X className="h-4 w-4" aria-hidden="true" />
                    </button>
                  ) : <span className="w-6 shrink-0" aria-hidden="true" />}
                </div>
              ))}
              {!closed && mine.length < MAX_RANGES_A_DAY && (
                <TextButton onClick={() => addRange(day)} testId={`claim-hours-split-${day}`}>Add a second time</TextButton>
              )}
            </div>
          </div>
        );
      })}
      {folded ? (
        <Notice tone="info" testId="claim-hours-folded">
          That&apos;s more than seven time ranges, the most a week holds. Each day with two ranges is saved as one span from its earliest opening to its latest closing, with both ranges in that day&apos;s note, and closed days are left unset. You can change them later in Locations &amp; Hours.
        </Notice>
      ) : closedLeftOut ? (
        <p className="text-xs text-app-text-secondary" data-testid="claim-hours-closed-left-out">Closed days are left unset so the open times fit in a week&apos;s seven rows.</p>
      ) : null}
    </div>
  );
}

function byDayThenOpen(a: Range, b: Range): number {
  return a.day_of_week - b.day_of_week || a.open_time.localeCompare(b.open_time);
}
