import { useRef, useState } from 'react';
import { plans } from '@pantopus/api';
import { fieldClass, secondaryClass } from './PlansWorkspace';

export function localInput(iso?: string | null) {
  if (!iso) return '';
  const d = new Date(iso);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}
export function readTimes(data: FormData): plans.TimeOption[] {
  const durations = data.getAll('duration');
  return data.getAll('start').map((raw, index) => {
    const start = new Date(String(raw));
    return {
      starts_at: start.toISOString(),
      ends_at: new Date(start.getTime() + Number(durations[index]) * 60_000).toISOString(),
    };
  });
}
const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
/** "Every Sunday, 4 dates in all", for the host's preview. */
export function repeatWords(rule: plans.RepeatRule): string {
  const days = (rule.weekdays ?? []).map((n) => DAYS[n - 1]);
  const named = days.length > 1 ? `${days.slice(0, -1).join(', ')} and ${days[days.length - 1]}` : days[0];
  const first = rule.month_days?.[0];
  const how = rule.freq === 'monthly'
    ? `Every month${first && !('week' in first) ? ` on day ${first.day}` : ''}`
    : `Every ${rule.freq === 'biweekly' ? 'other ' : ''}${named ?? 'week'}`;
  return rule.count ? `${how}, ${rule.count} dates in all` : how;
}
export function readRepeat(data: FormData): plans.RepeatRule | null | undefined {
  const freq = data.get('repeat');
  if (!freq || freq === 'keep') return undefined;
  if (freq === 'once') return null;
  const pattern =
    freq === 'monthly'
      ? { month_days: [{ day: Number(data.get('monthDay')) }] }
      : { weekdays: data.getAll('weekday').map(Number) };
  return { freq: freq as plans.RepeatRule['freq'], ...pattern, count: Number(data.get('repeatCount')) };
}
export default function PlanScheduleFields({
  initial,
  asked,
  suggested,
  poll,
  canRepeat,
  onTimesChange,
}: {
  initial?: plans.Detail;
  /** Another time for this plan, filled in for its host to look at and save. */
  asked?: plans.TimeOption | null;
  suggested?: plans.TimeOption;
  poll: boolean;
  canRepeat: boolean;
  onTimesChange: () => void;
}) {
  const offered = [...(initial?.dates?.options || [])].sort((a, b) => a.starts_at.localeCompare(b.starts_at));
  const [rows, setRows] = useState(() =>
    offered.length
      ? offered.map((o, i) => ({ key: i, start: o.starts_at, end: o.ends_at }))
      : [
          {
            key: 0,
            start: asked?.starts_at || initial?.starts_at || suggested?.starts_at,
            end: asked?.ends_at || initial?.ends_at || suggested?.ends_at,
          },
          { key: 1, start: null, end: null },
        ],
  );
  const next = useRef(rows.length);
  const [repeat, setRepeat] = useState(initial?.repeat ? 'keep' : 'once');
  // The plan's own day, ticked until the host ticks days themselves.
  const [first, setFirst] = useState(() => localInput(rows[0].start));
  const [ticked, setTicked] = useState<number[] | null>(null);
  const firstDay = first ? new Date(first) : null;
  const days = ticked ?? (firstDay && !Number.isNaN(firstDay.getTime()) ? [((firstDay.getDay() + 6) % 7) + 1] : []);
  return (
    <fieldset className="space-y-3 border-t border-app pt-4">
      <legend className="font-semibold">{poll ? 'Dates to offer' : 'Schedule'}</legend>
      <p className="text-sm text-app-muted">Times in {Intl.DateTimeFormat().resolvedOptions().timeZone}</p>
      {asked && <p role="status" className="text-sm font-medium">The new time is filled in. Nothing changes until you save.</p>}
      {(poll ? rows : rows.slice(0, 1)).map((row, i) => (
        <div
          key={row.key}
          onChange={(e) => {
            onTimesChange();
            const field = e.target as HTMLInputElement;
            if (i === 0 && field.name === 'start') setFirst(field.value);
          }}
          className="grid gap-2 sm:grid-cols-2"
        >
          <label className="block text-sm font-medium">
            {poll ? 'Option ' + (i + 1) + ' starts' : 'Starts'}
            <input
              className={fieldClass}
              type="datetime-local"
              name="start"
              defaultValue={localInput(row.start)}
              required
            />
          </label>
          <label className="block text-sm font-medium">
            Duration (minutes)
            <input
              className={fieldClass}
              name="duration"
              type="number"
              min="15"
              max="480"
              defaultValue={
                row.start && row.end ? (Date.parse(row.end) - Date.parse(row.start)) / 60_000 : 60
              }
              required
            />
          </label>
          {poll && rows.length > 2 && (
            <button
              type="button"
              className={secondaryClass}
              onClick={() => {
                onTimesChange();
                setRows(rows.filter((r) => r.key !== row.key));
              }}
            >
              Remove option {i + 1}
            </button>
          )}
        </div>
      ))}
      {poll && rows.length < 5 && (
        <button
          type="button"
          className={secondaryClass}
          onClick={() => {
            onTimesChange();
            setRows([...rows, { key: next.current++, start: null, end: null }]);
          }}
        >
          Add another time
        </button>
      )}
      {!poll && (canRepeat || initial?.repeat) && (
        <>
          <label className="block text-sm font-medium">
            Repeats
            <select
              className={fieldClass}
              name="repeat"
              value={repeat}
              onChange={(e) => setRepeat(e.target.value)}
            >
              {initial?.repeat && <option value="keep">Keep current schedule · {initial.repeat.text}</option>}
              <option value="once">{initial?.repeat ? 'Stop after this date' : 'Does not repeat'}</option>
              {canRepeat && (
                <>
                  <option value="weekly">Every week</option>
                  <option value="biweekly">Every other week</option>
                  <option value="monthly">Every month</option>
                </>
              )}
            </select>
          </label>
          {repeat !== 'once' && repeat !== 'keep' && (
            <>
              {repeat === 'monthly' ? (
                <label className="block text-sm">
                  Day of the month
                  <input
                    key={first.slice(8, 10)}
                    className={fieldClass}
                    name="monthDay"
                    type="number"
                    defaultValue={Number(first.slice(8, 10)) || undefined}
                    min="1"
                    max="31"
                    required
                  />
                </label>
              ) : (
                <fieldset>
                  <legend>Days of the week</legend>
                  <div className="flex flex-wrap gap-3">
                    {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((day, i) => (
                      <label key={day}>
                        <input
                          type="checkbox"
                          name="weekday"
                          value={i + 1}
                          checked={days.includes(i + 1)}
                          onChange={(e) => setTicked(e.target.checked ? [...days, i + 1].sort() : days.filter((d) => d !== i + 1))}
                        />{' '}
                        {day}
                      </label>
                    ))}
                  </div>
                </fieldset>
              )}
              <label className="block text-sm">
                Number of dates, including this one
                <input
                  className={fieldClass}
                  name="repeatCount"
                  type="number"
                  defaultValue={4}
                  min="2"
                  max="100"
                  required
                />
              </label>
            </>
          )}
        </>
      )}
    </fieldset>
  );
}
