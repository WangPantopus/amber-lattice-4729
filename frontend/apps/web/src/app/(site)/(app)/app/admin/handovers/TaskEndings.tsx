'use client';

// Tasks that wait for a decision (backend/services/gigEnding.js): the two don't agree on ending work that has started, nobody answered within a day, or
// the poster reported a problem with finished work. Nothing is charged while one is here. What each answer does is said before it is given.

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import * as api from '@pantopus/api';
import { confirmStore } from '@/components/ui/confirm-store';
import { toast } from '@/components/ui/toast-store';

type Task = api.admin.TaskEndingRow;
const PATH = '/app/admin/handovers';
const statusOf = (err: unknown) => (err as { statusCode?: number } | null)?.statusCode;
const when = (at: string) => new Date(at).toLocaleString('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const BUTTON = 'min-h-[44px] rounded-lg border border-app-border px-4 text-sm font-semibold text-app-text transition hover:bg-app-hover disabled:opacity-50';

function OneTask({ task, onDone }: { task: Task; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const [refused, setRefused] = useState('');
  const { poster, helper } = task;
  const by = task.suggested_by === 'owner' ? poster.name : helper.name;
  const ends = {
    title: 'End this task?', yes: 'End it', done: 'The task has ended. Both are told.',
    body: `${task.price_text ? `The ${task.price_text} hold on ${poster.name}’s card is released, and ${helper.name} isn’t paid. Nobody pays a fee.` : 'The task is over.'} It can’t be undone.`,
  };
  const goesOn = {
    title: 'Let it go on?', yes: 'It goes on', done: 'Both are told that it goes on.',
    body: !task.done_at ? 'The task goes on as before, and both are told.'
      : task.price_text ? `The work stands as done. ${task.held ? `${poster.name} has three days to confirm it, or less if the hold ends sooner; then ${task.price_text} is charged by itself.` : `The hold has ended, so ${poster.name} is asked to hold ${task.price_text} again.`}`
        : `The work stands as done, and counts as confirmed in three days.`,
  };
  async function decide(what: 'end' | 'go_on') {
    const words = what === 'end' ? ends : goesOn;
    if (busy || !(await confirmStore.open({ title: words.title, description: words.body, confirmLabel: words.yes, cancelLabel: 'Not now' }))) return;
    setBusy(true); setRefused('');
    try {
      const { over } = await api.admin.decideTaskEnding(task.id, what);
      toast.success(what === 'end' && !over ? 'Saved. The card isn’t through yet; both are told once it is.' : words.done);
      onDone();
    } catch (err) {
      setRefused(err instanceof Error && err.message ? err.message : 'That wasn’t saved. Please try again.');
      if (statusOf(err) === 409) onDone();
    } finally { setBusy(false); }
  }
  return (
    <li className="rounded-xl border border-app-border bg-app-surface p-4" data-testid="admin-task">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h3 className="min-w-0 break-words text-base font-semibold text-app-text">{task.title}{task.price_text ? ` · ${task.price_text}` : ' · free'}</h3>
        {task.price_text ? <p className="text-sm font-semibold text-app-warning">{task.held && task.hold_ends_at ? `The hold ends ${when(task.hold_ends_at)}` : 'Nothing is held any more'}</p> : null}
      </div>
      <dl className="mt-2 space-y-1 text-sm text-app-text">
        <div>{poster.name} posted it, {helper.name} {task.done_at ? `marked it done ${when(task.done_at)}` : 'is at work'}.{task.helper_note ? ` “${task.helper_note}”` : ''}</div>
        {task.suggested_by ? <div>{by} suggests ending it{task.said ? `: “${task.said}”` : '.'} {task.why === 'no_answer' ? 'Nobody answered within a day.' : 'The other one doesn’t agree.'}</div> : null}
        {task.problem_at ? <div>{poster.name} reported a problem {when(task.problem_at)}. Their message is in the support inbox.</div> : null}
      </dl>
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" disabled={busy} onClick={() => void decide('end')} className={BUTTON}>End it, money goes back</button>
        <button type="button" disabled={busy} onClick={() => void decide('go_on')} className={BUTTON}>{task.done_at ? 'The work stands' : 'It goes on'}</button>
      </div>
      {refused ? <p role="alert" className="mt-2 text-sm text-app-error">{refused}</p> : null}
    </li>
  );
}

export default function TaskEndings({ only }: { only: string | null }) {
  const [tasks, setTasks] = useState<Task[] | null>(null);
  const [failed, setFailed] = useState(false);
  const reads = useRef(0);
  const load = useCallback(async () => {
    const read = ++reads.current;
    setFailed(false);
    try {
      const found = await api.admin.getTaskEndings(only);
      if (read === reads.current) setTasks(found.tasks);
    } catch (err) { if (read === reads.current && statusOf(err) !== 403) setFailed(true); }
  }, [only]);
  useEffect(() => { setTasks(null); void load(); }, [load]);
  return (
    <section aria-labelledby="task-endings" className="space-y-4">
      <h2 id="task-endings" className="pt-2 text-lg font-bold text-app-text">Tasks</h2>
      <p className="text-sm text-app-text-secondary">The two don’t agree on ending a task, or something is wrong with finished work. Write to both, then say here what happens. Nothing is charged before you do.</p>
      {only ? <Link href={PATH} className="inline-block py-2 text-sm font-semibold text-violet-700 hover:underline">See all of them</Link> : null}
      {failed ? <div role="alert" className="rounded-xl border border-app-border p-4 text-sm text-app-text">We couldn’t read these. <button type="button" onClick={() => void load()} className="font-semibold text-violet-700 hover:underline">Try again</button></div> : null}
      {!tasks ? (failed ? null : <div role="status" aria-label="Loading" className="h-24 animate-pulse rounded-xl bg-app-surface-sunken motion-reduce:animate-none" />)
        : tasks.length === 0 ? <p className="text-sm text-app-text">{only ? 'This one isn’t waiting any more.' : 'No task waits for a decision.'}</p>
          : <ul className="space-y-4">{tasks.map((task) => <OneTask key={task.id} task={task} onDone={() => void load()} />)}</ul>}
    </section>
  );
}
