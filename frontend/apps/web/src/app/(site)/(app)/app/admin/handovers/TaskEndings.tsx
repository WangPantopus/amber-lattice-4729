'use client';

// Tasks that wait for a decision (backend/services/gigEnding.js): the two don't agree on ending work that has started, nobody answered within a day, or
// the poster reported a problem with finished work, or nobody has confirmed it on the last day of its hold. Nothing is charged while one is here. What each answer does is said before it is given.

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

const INPUT = 'mt-1.5 w-full rounded-lg border border-app-border bg-app-surface px-3 py-2 text-base text-app-text';
type What = 'end' | 'confirm' | 'go_on';

function OneTask({ task, onDone }: { task: Task; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const [refused, setRefused] = useState('');
  const { poster, helper } = task;
  const by = task.suggested_by === 'owner' ? poster.name : helper.name;
  const held = !task.price_text || task.held;
  const words: Record<What, { label: string; title: string; body: string; yes: string; done: string; later?: string }> = {
    confirm: {
      label: task.price_text ? `The work counts as confirmed, charge ${task.price_text}` : 'The work counts as confirmed',
      title: task.price_text ? `Charge ${task.price_text}?` : 'Count it as confirmed?', yes: task.price_text ? 'Charge it' : 'It counts', done: 'It’s confirmed. Both are told.', later: 'Saved. The charge isn’t through yet and is tried again; both are told once it is.',
      body: `${task.price_text ? `${poster.name}’s card is charged ${task.price_text} now, and ${helper.name} is paid after the usual 48 hours.` : `The task is closed as done by ${helper.name}.`} It can’t be undone here.`,
    },
    end: {
      label: 'End it, money goes back', title: 'End this task?', yes: 'End it', done: 'The task has ended. Both are told.', later: 'Saved. The card isn’t through yet; both are told once it is.',
      body: `${task.price_text ? `The ${task.price_text} hold on ${poster.name}’s card is released, and ${helper.name} isn’t paid. Nobody pays a fee.` : 'The task is over.'} It can’t be undone.`,
    },
    go_on: {
      label: task.done_at ? 'The work stands' : 'It goes on', title: 'Let it go on?', yes: 'It goes on', done: 'Both are told that it goes on.',
      body: task.done_at ? `The hold has ended, so nothing can be charged now. ${poster.name} is asked to hold ${task.price_text} again; then it counts as confirmed after three days.` : 'The task goes on as before, and both are told.',
    },
  };
  // Finished work whose money is held counts as confirmed; without a hold its poster is asked to hold it again.
  const steps: What[] = [task.done_at && held ? 'confirm' : 'go_on', 'end'];
  const ready = note.trim().length >= 5;
  async function decide(what: What) {
    const step = words[what];
    if (busy || !ready || !(await confirmStore.open({ title: step.title, description: `${step.body} Both read: “${note.trim()}”`, confirmLabel: step.yes, cancelLabel: 'Not now' }))) return;
    setBusy(true); setRefused('');
    try {
      const { over } = await api.admin.decideTaskEnding(task.id, what, note.trim());
      toast.success(over || !step.later ? step.done : step.later);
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
        {task.suggested_by ? <div>{by} suggests ending it{task.said ? `: “${task.said}”` : '.'} {task.why === 'no_answer' ? 'Nobody answered within a day.' : task.why === 'again' ? 'They suggested it before and took it back.' : task.why === 'last_day' ? 'There’s no time to wait a day for an answer.' : 'The other one doesn’t agree.'}</div> : null}
        {task.why === 'not_opened' ? <div>Pantopus booked {helper.name} by itself, and {poster.name} never opened that booking, so their silence doesn’t count. Neither of the two can end it from there.</div>
          : task.why === 'no_time' ? <div>Pantopus booked {helper.name} by itself, and the hold ends too soon for {poster.name}’s silence to count. Neither of the two can end it from there.</div> : null}
        {task.problem_at ? <div>{poster.name} reported a problem {when(task.problem_at)}. What they wrote is in the support inbox, or in their support case.</div> : null}
        {task.last_day ? <div>{poster.name} hasn’t confirmed it, and it doesn’t count by itself: the hold {task.held ? 'ends' : 'ended'} too soon after the work was done. {poster.name} can still {task.held ? 'confirm it' : 'hold the amount again'}.</div> : null}
      </dl>
      <label htmlFor={`${task.id}-note`} className="mt-3 block text-sm font-semibold text-app-text">Why? Both read this sentence.</label>
      <textarea id={`${task.id}-note`} rows={2} maxLength={500} value={note} onChange={(event) => { setNote(event.target.value); setRefused(''); }} className={INPUT} />
      <div className="mt-3 flex flex-wrap gap-2">
        {steps.map((what) => <button key={what} type="button" disabled={busy || !ready} onClick={() => void decide(what)} className={BUTTON}>{words[what].label}</button>)}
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
      <p className="text-sm text-app-text-secondary">The two don’t agree on ending a task, something is wrong with finished work, or its hold ends before anybody confirmed it. Write to both, then say here what happens. Nothing is charged before you do, and nothing can be charged after its hold has ended: that one comes first.</p>
      {only ? <Link href={PATH} className="inline-block py-2 text-sm font-semibold text-violet-700 hover:underline">See all of them</Link> : null}
      {failed ? <div role="alert" className="rounded-xl border border-app-border p-4 text-sm text-app-text">We couldn’t read these. <button type="button" onClick={() => void load()} className="font-semibold text-violet-700 hover:underline">Try again</button></div> : null}
      {!tasks ? (failed ? null : <div role="status" aria-label="Loading" className="h-24 animate-pulse rounded-xl bg-app-surface-sunken motion-reduce:animate-none" />)
        : tasks.length === 0 ? <p className="text-sm text-app-text">{only ? 'This one isn’t waiting any more.' : 'No task waits for a decision.'}</p>
          : <ul className="space-y-4">{tasks.map((task) => <OneTask key={task.id} task={task} onDone={() => void load()} />)}</ul>}
    </section>
  );
}
