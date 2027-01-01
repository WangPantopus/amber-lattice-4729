'use client';

import { useEffect, useState } from 'react';
import { crewDays } from '@pantopus/api';

type Pilot = crewDays.CrewDayPilot;
type Day = crewDays.CrewDayPilotDate;

/** The limits, where this crew takes part in the first paid days. Anybody else only drafts and answers, and nothing is said of days and hours. */
/** Everything is there but payouts: enough to offer to a pool, where both sides read that booking isn't open yet. */
export const onlyPayouts = (readiness: crewDays.CrewDayList['readiness'] | null | undefined) => Boolean(readiness?.documents_verified && readiness.offer_missing?.length && readiness.offer_missing.every((one) => one === 'set_up_payouts'));

export const limitsOf = (pilot: Pilot | null | undefined): Pilot | null => (pilot?.on && pilot.takes_part ? pilot : null);

/** The limits for one day's own dates and hours: null on a day that was opened before them. */
export const boundBy = (pilot: Pilot | null | undefined): Pilot | null => (pilot?.on && pilot.binds_day !== false ? pilot : null);

/** What the server says of a picked date: which days, weeks and hours can be taken is known there alone. Null while it isn't known. */
export function usePilotDate(businessId: string, date: string, { on, day = null, rainFor = null }: { on: boolean; /** The day being edited. */ day?: string | null; /** The day's own date, for its rain date. */ rainFor?: string | null }): Day | null {
  const [said, setSaid] = useState<{ key: string; day: Day | null } | null>(null);
  const key = [businessId, date, day, rainFor].join('|');
  useEffect(() => {
    if (!on || !businessId || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return undefined;
    let live = true;
    // Without an answer nothing is said here: the server decides when the day opens.
    crewDays.crewJobs(businessId, date, { day, rainFor }).then((r) => { if (live) setSaid({ key, day: r.pilot_day ?? null }); }).catch(() => {});
    return () => { live = false; };
  }, [on, businessId, date, day, rainFor, key]);
  return on && said?.key === key ? said.day : null;
}

const within = (day: Day, from: string, to: string) => (!day.from || from.slice(0, 5) >= day.from) && (!day.to || to.slice(0, 5) <= day.to);

/** What a day doesn't keep to, by field, in words. The server has the last word when it opens. */
export function outside(pilot: Pilot | null, form: { service: string; window_start: string; window_end: string; radius_m: number; rain_date?: { window_start?: string | null; window_end?: string | null } | null }, day: Day | null, rainDay: Day | null) {
  if (!pilot) return {};
  const rain = form.rain_date;
  return {
    ...(pilot.services.length && !pilot.services.includes(form.service) ? { service: "This kind of work isn't part of the first paid days." } : {}),
    ...(day && !day.ok && day.why ? { service_date: day.why } : {}),
    ...(day?.ok && !within(day, form.window_start, form.window_end) ? { hours: `Keep it inside ${day.hours_text}.` } : {}),
    ...(form.radius_m > pilot.max_radius_m ? { radius_m: `${pilot.max_radius_m} meters at most for now.` } : {}),
    ...(rain && rainDay && !rainDay.ok && rainDay.why ? { rain_date: rainDay.why } : {}),
    ...(rain && rainDay?.ok && !within(rainDay, rain.window_start ?? form.window_start, rain.window_end ?? form.window_end) ? { rain_hours: `Keep it inside ${rainDay.hours_text}.` } : {}),
  } as Partial<Record<'service' | 'service_date' | 'hours' | 'radius_m' | 'rain_date' | 'rain_hours', string>>;
}

/** The first day to come back on which the household is asked at once; without any, the first there is. */
export const firstReturnDay = ({ first, dates }: NonNullable<crewDays.CrewDayCase['return_days']>) => dates?.find((one) => one.at_once)?.date ?? first;

/** One line for a form. */
export const limitsLine = (pilot: Pilot) => `For now, Crew Days run ${pilot.days_text}, ${pilot.hours_text}, up to ${pilot.max_radius_m} meters from the street.`;
