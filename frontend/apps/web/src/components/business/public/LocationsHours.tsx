import type { BusinessHours, BusinessLocation } from '@pantopus/types';
import MapsButton from '@/components/map/MapsMenu';
import { streetLine } from '../shared/streetLine';
import HolidayHours, { type SpecialDay } from './HolidayHours';
import { compareHoursRows, formatHoursInterval } from './hoursText';

/** The public answer also says whether a place is somebody's home. */
type Place = BusinessLocation & { is_home_based?: boolean | null };

/** Each place with its address, Directions, phone, weekly and holiday hours: the page's own tab, and what "Walk in" opens for one service. */
export default function LocationsHours({ businessName, locations, hours, specialHours }: { businessName: string; locations: Place[]; hours: BusinessHours[]; specialHours: SpecialDay[] }) {
  const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

  const hoursByLocation: Record<string, BusinessHours[]> = {};
  for (const h of hours) {
    if (!hoursByLocation[h.location_id]) hoursByLocation[h.location_id] = [];
    hoursByLocation[h.location_id].push(h);
  }

  return (
    <div className="space-y-4">
      {locations.map((loc) => {
        const locHours = (hoursByLocation[loc.id] || []).sort(compareHoursRows);
        return (
          <div key={loc.id} className="rounded-xl border border-app-border bg-app-surface p-6">
            <div className="flex items-start justify-between gap-4 mb-4">
              <div>
                <div className="flex items-center gap-2">
                  <h3 className="text-lg font-semibold text-app-text">{loc.label}</h3>
                  {loc.is_primary && (
                    <span className="text-[10px] font-semibold text-violet-700 bg-violet-50 border border-violet-200 rounded-full px-2 py-0.5">
                      Primary
                    </span>
                  )}
                </div>
                <div className="text-sm text-app-text-secondary mt-0.5">{streetLine(loc)}</div>
                <div className="text-sm text-app-text-secondary">
                  {[loc.city, loc.state, loc.zipcode].filter(Boolean).join(', ')}
                </div>
                {loc.phone && (
                  <a href={`tel:${loc.phone}`} className="text-sm text-violet-600 hover:underline mt-1 inline-block">{loc.phone}</a>
                )}
              </div>
              {loc.location && !loc.is_home_based && (
                <MapsButton
                  place={{ latitude: loc.location.latitude, longitude: loc.location.longitude, name: businessName }}
                  className="px-3 py-1.5 rounded-lg border border-app-border text-xs font-medium text-app-text-secondary hover:bg-app-hover transition flex-shrink-0"
                >
                  Directions
                </MapsButton>
              )}
            </div>

            {locHours.length > 0 && (
              <div className="border-t border-app-border-subtle pt-4">
                <h4 className="text-xs font-semibold text-app-text-secondary uppercase tracking-wider mb-2">Hours</h4>
                <div className="space-y-1.5">
                  {locHours.map((h: BusinessHours) => (
                    <div key={h.id} className="flex justify-between text-sm">
                      <span className="text-app-text-strong font-medium">{DAY_NAMES[h.day_of_week]}</span>
                      <span className={h.is_closed ? 'text-red-500' : 'text-app-text-secondary'}>
                        {h.is_closed ? 'Closed' : formatHoursInterval(h.open_time, h.close_time)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
            <HolidayHours days={specialHours.filter((day) => day.location_id === loc.id)} />
          </div>
        );
      })}
    </div>
  );
}
