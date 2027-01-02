'use client';

// Support cases of tasks and deliveries (backend/services/gigCases.js): one of the two says that something went wrong. Somebody here has each case, answers by a
// time, and says how it ended. Closing a case moves no money: the card says where that is decided.

import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import * as api from '@pantopus/api';
import { toast } from '@/components/ui/toast-store';

type Case = api.admin.TaskCaseRow;
type Step = Parameters<typeof api.admin.actOnTaskCase>[1];
const PATH = '/app/admin/handovers';
const statusOf = (err: unknown) => (err as { statusCode?: number } | null)?.statusCode;
const when = (at: string) => new Date(at).toLocaleString('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
/** A time as a datetime-local field takes it, by this person's own clock. */
const forField = (at: string) => { const d = new Date(at); return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16); };
const BUTTON = 'min-h-[44px] rounded-lg border border-app-border px-4 text-sm font-semibold text-app-text transition hover:bg-app-hover disabled:opacity-50';
const MAIN = 'min-h-[44px] rounded-lg bg-violet-600 px-4 text-sm font-semibold text-white transition hover:bg-violet-700 disabled:opacity-50';
const QUIET = 'min-h-[44px] rounded-lg px-4 text-sm font-medium text-app-text-secondary transition hover:bg-app-hover disabled:opacity-50';
const INPUT = 'mt-1.5 w-full rounded-lg border border-app-border bg-app-surface px-3 py-2 text-base text-app-text';
const LINK = 'font-semibold text-violet-700 hover:underline';

function Person({ name, email, what, caseNo }: { name: string; email: string | null; what: string; caseNo: string }) {
  return <div><dt className="inline text-app-text-secondary">{what}: </dt><dd className="inline break-words">{name}{email ? <> · <a href={`mailto:${email}?subject=${encodeURIComponent(`Case ${caseNo}`)}`} className={`break-all ${LINK}`}>{email}</a></> : null}</dd></div>;
}

function OneCase({ row, staff, onChanged, onStale }: { row: Case; staff: { id: string; name: string }[]; onChanged: (row: Case) => void; onStale: () => void }) {
  const id = useId();
  const [form, setForm] = useState<'hand_over' | 'deadline' | 'resolve' | null>(null);
  const [to, setTo] = useState('');
  const [due, setDue] = useState('');
  const [outcome, setOutcome] = useState('');
  const [words, setWords] = useState('');
  const [otherWords, setOtherWords] = useState('');
  const [busy, setBusy] = useState(false);
  const [refused, setRefused] = useState('');
  const heading = useRef<HTMLHeadingElement>(null);
  const open = row.state === 'open';
  const poster = (one: api.admin.TaskCasePerson) => (one.side === 'owner' ? 'poster' : 'helper');
  const others = staff.filter((one) => one.id !== row.owner?.id);

  async function send(step: Step, said: string) {
    if (busy) return;
    setBusy(true); setRefused('');
    try {
      const { case: next } = await api.admin.actOnTaskCase(row.id, step);
      setForm(null);
      onChanged(next);
      toast.success(said);
      setTimeout(() => heading.current?.focus(), 60);
    } catch (err) {
      const status = statusOf(err);
      setRefused(status && status < 500 && err instanceof Error && err.message ? err.message : 'We couldn’t tell if that was saved. This is how it stands now.');
      // Somebody was faster, or the answer was lost: the case is read again, and what was typed stays.
      if (!status || status >= 500 || status === 409) onStale();
    } finally { setBusy(false); }
  }
  const openForm = (which: typeof form) => { setRefused(''); setForm(which); if (which === 'deadline') setDue(row.due_at ? forField(row.due_at) : ''); };
  const long = (text: string) => text.trim().length >= 5;
  const ready = form === 'hand_over' ? Boolean(to) : form === 'deadline' ? Boolean(due) : Boolean(outcome) && long(words) && (!otherWords.trim() || long(otherWords));
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!ready) return;
    if (form === 'hand_over') void send({ action: 'hand_over', to }, 'Handed over.');
    else if (form === 'deadline') void send({ action: 'deadline', due_at: new Date(due).toISOString() }, `${row.reporter.name} can read the new time.`);
    else void send({ action: 'resolve', outcome, words: words.trim(), ...(otherWords.trim() ? { other_words: otherWords.trim() } : {}) }, otherWords.trim() ? 'The case is closed. Both are told.' : `The case is closed. ${row.reporter.name} is told.`);
  };

  return (
    <li className="rounded-xl border border-app-border bg-app-surface p-4" data-testid="admin-case" data-state={row.state}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h3 ref={heading} tabIndex={-1} className="min-w-0 break-words text-base font-semibold text-app-text outline-none">{row.title}{row.leg_text ? ` · ${row.leg_text}` : ''}</h3>
        <p className={`text-sm font-semibold ${!open ? 'text-app-text-secondary' : row.late ? 'text-app-error' : 'text-app-warning'}`}>{!open ? `Closed${row.closed_at ? ` ${when(row.closed_at)}` : ''}` : !row.due_at ? 'No deadline' : row.late ? `Late since ${when(row.due_at)}` : `Answer by ${when(row.due_at)}`}</p>
      </div>
      <p className="mt-1 text-sm text-app-text-secondary">{row.case_no}, opened {when(row.opened_at)} · <Link href={`/app/gigs/${row.gig_id}`} className={LINK}>See the task</Link></p>
      <p className="mt-2 whitespace-pre-wrap break-words text-sm text-app-text"><span className="font-semibold">{row.reporter.name}:</span> “{row.said}”</p>
      {row.photos.length ? <p className="mt-1 flex flex-wrap gap-x-4 text-sm">{row.photos.map((url, i) => <a key={url} href={url} target="_blank" rel="noopener noreferrer" className={`py-1 ${LINK}`}>Photo {i + 1}</a>)}</p> : null}
      <dl className="mt-2 space-y-1 text-sm text-app-text">
        <Person what={`Opened by the ${poster(row.reporter)}`} name={row.reporter.name} email={row.reporter.email} caseNo={row.case_no} />
        <Person what={`The ${poster(row.other)}`} name={row.other.name} email={row.other.email} caseNo={row.case_no} />
        <div><dt className="inline text-app-text-secondary">Money: </dt><dd className="inline">{row.money.text}</dd></div>
        {open ? <div><dt className="inline text-app-text-secondary">Who has it: </dt><dd className="inline font-semibold" data-testid="admin-case-owner">{row.owner ? (row.owner.you ? 'You' : row.owner.name) : 'Nobody yet'}</dd></div>
          : <div><dt className="inline text-app-text-secondary">Closed by: </dt><dd className="inline">{row.closed_by ?? 'Staff'}</dd></div>}
      </dl>
      {open && row.money.steps.length ? <ul className="mt-2 space-y-1 text-sm text-app-text-secondary">{row.money.steps.map((step) => <li key={step.text} className="break-words">{step.text}{step.href ? <> <Link href={step.href} className={LINK}>{step.label}</Link></> : null}</li>)}</ul> : null}
      {row.outcome ? (
        <div className="mt-3 space-y-1 border-t border-app-border-subtle pt-3 text-sm text-app-text" data-testid="admin-case-outcome">
          <p className="font-semibold">{row.outcome.text}</p>
          <p className="break-words">{row.reporter.name} read: “{row.outcome.words}”</p>
          <p className="break-words">{row.outcome.other_words ? `${row.other.name} read: “${row.outcome.other_words}”` : `${row.other.name} wasn’t told of this case.`}</p>
        </div>
      ) : null}
      {form && row.can.includes(form) ? (
        <form className="mt-3 space-y-3" onSubmit={submit} data-testid={`admin-case-form-${form}`}>
          {form === 'hand_over' ? (
            <label className="block text-sm font-semibold text-app-text">To whom?
              <select value={to} onChange={(event) => setTo(event.target.value)} className={INPUT}><option value="">Pick a person</option>{others.map((one) => <option key={one.id} value={one.id}>{one.name}</option>)}</select>
            </label>
          ) : form === 'deadline' ? (
            <div>
              <label htmlFor={`${id}-due`} className="block text-sm font-semibold text-app-text">Answer by</label>
              <input id={`${id}-due`} type="datetime-local" value={due} onChange={(event) => { setDue(event.target.value); setRefused(''); }} className={INPUT} />
              <p className="mt-1 text-xs text-app-text-secondary">By your own clock. {row.reporter.name} reads the new time.{row.owner ? '' : ' The case becomes yours.'}</p>
            </div>
          ) : (
            <>
              <fieldset className="space-y-1">
                <legend className="text-sm font-semibold text-app-text">How did it end?</legend>
                {row.outcomes.map((one) => (
                  <label key={one.key} className={`flex min-h-[44px] items-start gap-3 py-2 text-sm ${one.not_yet ? 'text-app-text-secondary' : 'cursor-pointer text-app-text'}`}>
                    <input type="radio" name={`${id}-outcome`} checked={outcome === one.key} disabled={Boolean(one.not_yet)} onChange={() => { setOutcome(one.key); setRefused(''); }} className="mt-0.5 h-4 w-4 shrink-0" />
                    <span>{one.label}{one.not_yet ? <span className="block text-xs">{one.not_yet}</span> : null}</span>
                  </label>
                ))}
              </fieldset>
              <div>
                <label htmlFor={`${id}-words`} className="block text-sm font-semibold text-app-text">What does {row.reporter.name} read?</label>
                <textarea id={`${id}-words`} rows={2} maxLength={500} value={words} onChange={(event) => { setWords(event.target.value); setRefused(''); }} className={INPUT} />
              </div>
              <div>
                <label htmlFor={`${id}-other`} className="block text-sm font-semibold text-app-text">What does {row.other.name} read?</label>
                <textarea id={`${id}-other`} rows={2} maxLength={500} value={otherWords} onChange={(event) => { setOtherWords(event.target.value); setRefused(''); }} className={INPUT} />
                <p className="mt-1 text-xs text-app-text-secondary">Leave it empty, and {row.other.name} isn’t told of this case.</p>
              </div>
              <p className="text-xs text-app-text-secondary">A closed case can’t be opened again. Nothing is charged or given back here.{row.owner ? '' : ' The case becomes yours.'}</p>
            </>
          )}
          <div className="flex flex-wrap gap-2">
            <button type="submit" disabled={busy || !ready} className={MAIN}>{busy ? 'Saving…' : form === 'hand_over' ? 'Hand it over' : form === 'deadline' ? 'Save the time' : 'Close the case'}</button>
            <button type="button" disabled={busy} onClick={() => { setForm(null); setRefused(''); }} className={QUIET}>Not now</button>
          </div>
        </form>
      ) : row.can.length ? (
        <div className="mt-3 flex flex-wrap gap-2">
          {row.can.includes('take') ? <button type="button" disabled={busy} onClick={() => void send({ action: 'take' }, 'You have it.')} className={MAIN}>Take it</button> : null}
          {row.can.includes('resolve') ? <button type="button" disabled={busy} onClick={() => openForm('resolve')} className={row.owner ? MAIN : BUTTON}>Close the case</button> : null}
          {row.can.includes('deadline') ? <button type="button" disabled={busy} onClick={() => openForm('deadline')} className={BUTTON}>Set a new time</button> : null}
          {row.can.includes('hand_over') ? <button type="button" disabled={busy} onClick={() => openForm('hand_over')} className={BUTTON}>Hand it over</button> : null}
        </div>
      ) : null}
      {refused ? <p role="alert" className="mt-2 text-sm text-app-error">{refused}</p> : null}
    </li>
  );
}

/** `only`: one of them, also when it is closed. */
export default function TaskCases({ only }: { only: string | null }) {
  const [found, setFound] = useState<{ cases: Case[]; staff: { id: string; name: string }[] } | null>(null);
  const [failed, setFailed] = useState(false);
  const reads = useRef(0);
  const load = useCallback(async () => {
    const read = ++reads.current;
    setFailed(false);
    try {
      const next = await api.admin.getTaskCases(only);
      if (read === reads.current) setFound(next);
    } catch (err) {
      if (read !== reads.current) return;
      // An older server has no such list, and the page above says who may read it.
      if (statusOf(err) === 404) setFound({ cases: [], staff: [] }); else if (statusOf(err) !== 403) setFailed(true);
    }
  }, [only]);
  useEffect(() => { setFound(null); void load(); }, [load]);
  return (
    <section aria-labelledby="task-cases" className="space-y-4">
      <h2 id="task-cases" className="pt-2 text-lg font-bold text-app-text">Support cases</h2>
      <p className="text-sm text-app-text-secondary">Somebody says that something went wrong with a task or a delivery. Take the case, write to them, then close it with what they read. Closing a case moves no money.</p>
      {only ? <Link href={PATH} className="inline-block py-2 text-sm font-semibold text-violet-700 hover:underline">See all of them</Link> : null}
      {failed ? <div role="alert" className="rounded-xl border border-app-border p-4 text-sm text-app-text">We couldn’t read these. <button type="button" onClick={() => void load()} className={LINK}>Try again</button></div> : null}
      {!found ? (failed ? null : <div role="status" aria-label="Loading" className="h-24 animate-pulse rounded-xl bg-app-surface-sunken motion-reduce:animate-none" />)
        : found.cases.length === 0 ? <p className="text-sm text-app-text">{only ? 'This case could not be found.' : 'No case is open.'}</p>
          : <ul className="space-y-4">{found.cases.map((row) => <OneCase key={row.id} row={row} staff={found.staff} onStale={() => void load()}
            onChanged={(next) => setFound((was) => was && { ...was, cases: was.cases.map((old) => (old.id === next.id ? next : old)) })} />)}</ul>}
    </section>
  );
}
