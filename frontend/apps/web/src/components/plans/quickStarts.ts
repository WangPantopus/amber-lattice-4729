import type { plans } from '@pantopus/api';

/** A plan most people make, filled in: what it is, a title, the next time it usually happens, how long and how many. */
export interface QuickStart {
  label: string;
  kind: plans.Kind;
  title: string;
  details: plans.KindDetails;
  /** 0 Sunday to 6 Saturday, and the time of day. */
  weekday: number;
  hour: number;
  minute?: number;
  minutes: number;
  spots: number;
  /** Dinner and the game start among people the host invites; the others with people nearby. */
  audience: 'nearby' | 'invited';
}

export const QUICK_STARTS: QuickStart[] = [
  { label: 'Coffee walk', kind: 'walk_coffee', title: 'Coffee walk', details: { walk_kind: 'coffee', pace: 'easy' }, weekday: 6, hour: 10, minutes: 60, spots: 4, audience: 'nearby' },
  { label: 'Dinner', kind: 'food_drinks', title: 'Dinner', details: { food_kind: 'dinner' }, weekday: 5, hour: 18, minute: 30, minutes: 120, spots: 6, audience: 'invited' },
  { label: 'Watch the game', kind: 'watch_party', title: 'Watch the game', details: {}, weekday: 0, hour: 13, minutes: 180, spots: 6, audience: 'invited' },
  { label: 'Run', kind: 'outdoors', title: 'Easy run', details: { outdoor_kind: 'run', pace: 'easy' }, weekday: 6, hour: 8, minutes: 45, spots: 6, audience: 'nearby' },
  { label: 'Pickleball', kind: 'pickup_game', title: 'Pickleball doubles', details: { sport: 'pickleball', level: 'any' }, weekday: 6, hour: 9, minutes: 90, spots: 3, audience: 'nearby' },
];

const HALF_A_DAY = 12 * 60 * 60_000;

/** The next such day and time that is at least half a day away, so people can still answer. */
export function nextTime(weekday: number, hour: number, minute = 0, now = new Date()): Date {
  const at = new Date(now);
  at.setHours(hour, minute, 0, 0);
  at.setDate(at.getDate() + ((weekday - at.getDay() + 7) % 7));
  if (at.getTime() - now.getTime() < HALF_A_DAY) at.setDate(at.getDate() + 7);
  return at;
}

export function timesOf(start: Date, minutes: number): plans.TimeOption {
  return { starts_at: start.toISOString(), ends_at: new Date(start.getTime() + minutes * 60_000).toISOString() };
}
