'use client';

// "Coming up at home" on the simpler Today, under the home's dates: its tasks from tomorrow on, as the phones list them.
// What is due today, or was due, is in Needs you.

import { useQuery } from '@tanstack/react-query';
import { ListChecks } from 'lucide-react';
import { homeProfile } from '@pantopus/api';
import type { HomeTask } from '@/components/home/tasks/homeTaskModel';
import { NEEDS_YOU_KEY } from './keys';
import { Row, RowList, type Look } from './parts';

/** The card above it shows two weeks. */
const DAYS = 14;
const MOST = 6;
/** A task with a day and no time is kept as 9:00 AM. */
const DAY_ONLY = '09:00';
const LOOK: Look = { icon: ListChecks, tile: 'bg-app-home-bg text-app-home' };

const inZone = (at: Date, timeZone: string | undefined, options: Intl.DateTimeFormatOptions, locale = 'en-US') => {
  try { return new Intl.DateTimeFormat(locale, { ...options, timeZone }).format(at); } catch { return new Intl.DateTimeFormat(locale, options).format(at); }
};
const dayOf = (at: Date, zone: string | undefined) => inZone(at, zone, { year: 'numeric', month: '2-digit', day: '2-digit' }, 'en-CA');
const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / 86_400_000);

export interface ComingTask { id: string; title: string; line: string }

/** The tasks to list, soonest first. `above`: those Needs you has already. */
export function comingTasks(tasks: HomeTask[], { zone, me, above, now = new Date() }: { zone: string | undefined; me: string | null; above: ReadonlySet<string>; now?: Date }): ComingTask[] {
  const today = dayOf(now, zone);
  return tasks.flatMap((task) => {
    const due = new Date(task.due_at ?? '');
    if (!['open', 'in_progress'].includes(task.status) || Number.isNaN(due.getTime()) || above.has(task.id)) return [];
    const away = daysBetween(today, dayOf(due, zone));
    if (away < 1 || away >= DAYS) return [];
    const day = away === 1 ? 'Tomorrow' : inZone(due, zone, away < 7 ? { weekday: 'long' } : { weekday: 'long', month: 'long', day: 'numeric' });
    const time = inZone(due, zone, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }) === DAY_ONLY ? null : `by ${inZone(due, zone, { hour: 'numeric', minute: '2-digit' })}`;
    const whose = !task.assigned_to ? 'For anyone at home' : task.assigned_to === me ? 'For you' : 'For someone else at home';
    return [{ id: task.id, title: task.title, line: `${[day, time].filter(Boolean).join(' ')} · ${whose}`, at: due.getTime() }];
  }).sort((a, b) => a.at - b.at).map(({ id, title, line }) => ({ id, title, line }));
}

export function useComingTasks({ homeId, zone, me, above }: { homeId: string | null; zone: string | undefined; me: string | null; above: ReadonlySet<string> }): ComingTask[] {
  const read = useQuery({
    // Read again whenever Needs you is: a task that was done or given to someone changes both.
    queryKey: [...NEEDS_YOU_KEY, 'coming-tasks', homeId],
    queryFn: () => homeProfile.getHomeTasks(homeId as string),
    enabled: !!homeId,
    staleTime: 0,
    refetchOnWindowFocus: true,
    // Someone who may not see the household's tasks is refused: then there are none.
    retry: false,
  });
  return homeId && read.data ? comingTasks(read.data.tasks as HomeTask[], { zone, me, above }) : [];
}

export default function ComingTasks({ homeId, tasks }: { homeId: string; tasks: ComingTask[] }) {
  if (!tasks.length) return null;
  const all = `/app/homes/${homeId}/tasks`;
  return (
    <div className="mt-3" data-testid="today.comingTasks">
      <RowList>
        {tasks.slice(0, MOST).map((task) => <Row key={task.id} look={LOOK} title={task.title} line={task.line} href={`${all}/${task.id}`} testId="today.comingTask" />)}
        {tasks.length > MOST ? <Row title={`${tasks.length - MOST} more`} href={all} /> : null}
      </RowList>
    </div>
  );
}
