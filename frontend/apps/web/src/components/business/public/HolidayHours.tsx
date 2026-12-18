// A business's holidays and other special days in the next 30 days, as the server sends them (soonest first): closed,
// open other hours, or only a named day, when the weekly hours stand.

import { formatHoursInterval } from './hoursText';

export interface SpecialDay {
  id?: string;
  location_id?: string;
  date: string;
  label?: string | null;
  open_time?: string | null;
  close_time?: string | null;
  is_closed?: boolean;
}

/** "Thu, Dec 24". The date is the business's own calendar day: it never moves with the reader's time zone. */
function dayOf(date: string): string {
  const day = new Date(`${date.slice(0, 10)}T00:00:00Z`);
  return Number.isNaN(day.getTime()) ? date
    : day.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
}

const hoursOf = (day: SpecialDay) => (day.is_closed ? 'Closed'
  : day.open_time && day.close_time ? formatHoursInterval(day.open_time, day.close_time) : 'Usual hours');

/** The days, one a line. Nothing when there are none. `places` names each day's location where there is more than one. */
export function HolidayHoursList({ days, places }: { days: SpecialDay[]; places?: Map<string, string> }) {
  return (
    <ul className="space-y-1.5" data-testid="holiday-hours">
      {days.map((day) => (
        <li key={day.id || `${day.location_id}-${day.date}`} className="flex justify-between gap-3 text-sm">
          <span className="min-w-0 font-medium text-app-text-strong">
            {dayOf(day.date)}
            {day.label && <span className="font-normal text-app-text-secondary"> · {day.label}</span>}
            {places && places.size > 1 && day.location_id && places.get(day.location_id) && (
              <span className="font-normal text-app-text-secondary"> · {places.get(day.location_id)}</span>
            )}
          </span>
          <span className={`flex-shrink-0 ${day.is_closed ? 'text-red-500' : 'text-app-text-secondary'}`}>{hoursOf(day)}</span>
        </li>
      ))}
    </ul>
  );
}

/** Under a location's weekly hours. */
export default function HolidayHours({ days }: { days: SpecialDay[] }) {
  if (days.length === 0) return null;
  return (
    <div className="mt-4 border-t border-app-border-subtle pt-4">
      <h4 className="mb-2 text-xs font-semibold uppercase tracking-wider text-app-text-secondary">Holiday hours</h4>
      <HolidayHoursList days={days} />
    </div>
  );
}
