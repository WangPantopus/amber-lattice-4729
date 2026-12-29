'use client';

import type { crewDays } from '@pantopus/api';
import { Picks } from './parts';

const STORIES: { value: 1 | 2 | 3 | null; label: string }[] = [{ value: 1, label: 'One' }, { value: 2, label: 'Two' }, { value: 3, label: 'Three or more' }, { value: null, label: 'Not sure' }];
const YES_NO: { value: boolean | null; label: string }[] = [{ value: false, label: 'No' }, { value: true, label: 'Yes' }, { value: null, label: 'Not sure' }];
const DAYS: { value: 'weekday' | 'weekend' | 'any'; label: string }[] = [{ value: 'weekday', label: 'Weekdays' }, { value: 'weekend', label: 'Weekends' }, { value: 'any', label: 'Either' }];
/** The work a home's height changes the price of. */
const HIGH = ['gutter_cleaning', 'roof_moss', 'window_washing', 'holiday_lights'];

/** The few things about a home that change a crew's price or day. Unanswered is not the same as "Not sure": it isn't sent. */
export default function HomeFit({ service, fit, onFit }: { service: string; fit: crewDays.CrewDayFit; onFit: (fit: crewDays.CrewDayFit) => void }) {
  return (
    <div className="space-y-5">
      {HIGH.includes(service) && <Picks legend="How many stories?" name="crew-day-stories" options={STORIES} value={fit.stories} onPick={(stories) => onFit({ ...fit, stories })} />}
      {service === 'gutter_cleaning' && <Picks legend="Gutter guards?" name="crew-day-guards" options={YES_NO} value={fit.guards} onPick={(guards) => onFit({ ...fit, guards })} />}
      <Picks legend="Which days?" name="crew-day-days" options={DAYS} value={fit.days ?? 'any'} onPick={(days) => onFit({ ...fit, days })} />
    </div>
  );
}

/** "Two stories, no gutter guards, weekends": what a home said, in a line. */
export function fitText(fit: crewDays.CrewDayFit = {}): string {
  return [fit.stories === 1 ? 'One story' : fit.stories === 2 ? 'Two stories' : fit.stories === 3 ? 'Three or more stories' : '',
    fit.guards === true ? 'gutter guards' : fit.guards === false ? 'no gutter guards' : '', fit.days === 'weekday' ? 'weekdays' : fit.days === 'weekend' ? 'weekends' : fit.days === 'any' ? 'any day' : ''].filter(Boolean).join(', ').replace(/^./, (c) => c.toUpperCase());
}
