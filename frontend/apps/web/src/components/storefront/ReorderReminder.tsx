'use client';

// "Remind me to order this again" (docs/product/order-again-reminder/api.md), on an order somebody picked up: how often, which day and until when.
// On that day one notice leads back here. Nothing is ordered by itself. Every answer is the whole state, so the card shows what came back.

import { useEffect, useId, useRef, useState } from 'react';
import Link from 'next/link';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell, ChevronRight } from 'lucide-react';
import { storefrontOrders } from '@pantopus/api';
import type { ReorderChoice, ReorderReminderAnswer } from '@pantopus/api/endpoints/storefrontOrders';
import { needsYouChanged } from '@/components/takenCareOf/keys';
import { confirmStore } from '@/components/ui/confirm-store';
import { authPageHref } from '@/lib/auth-utils';
import { TAKEN_CARE_OF_PATH } from '@/lib/takenCareOf';
import { asMyself } from './asMyself';
import { orderProblem } from './storeWords';

const EVERY = [{ days: 7, words: 'Every week' }, { days: 14, words: 'Every two weeks' }, { days: 28, words: 'Every four weeks' }] as const;
/** In the server's order: 1 is Monday. */
const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const AGAIN = 'We couldn’t do that right now. Please try again.';
/** A plain day, said as the server's own lines say it. */
const said = (day: string) => new Date(`${day}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
/** The day of the week they picked it up, where the shop is: the day they are likely to want again. */
const weekdayOf = (at: string | null | undefined, zone: string | null | undefined) =>
  DAYS.indexOf(new Date(at || Date.now()).toLocaleDateString('en-US', { weekday: 'long', timeZone: zone || undefined })) + 1 || 1;

interface Problem { code: string; words: string; retry?: () => void }

export default function ReorderReminder({ orderId, pickedUpAt, zone }: { orderId: string; pickedUpAt?: string | null; zone?: string | null }) {
  const id = useId();
  const key = ['storefront', 'reorder-reminder', orderId];
  const client = useQueryClient();
  const read = useQuery({ queryKey: key, queryFn: () => asMyself(() => storefrontOrders.getReorderReminder(orderId)), staleTime: 0, refetchOnWindowFocus: true, retry: 1 });
  const [open, setOpen] = useState(false);
  // A focus refetch changes the card, never the version the person started editing.
  const [editVersion, setEditVersion] = useState<string | null>(null);
  const [every, setEvery] = useState<ReorderChoice['every_days']>(7);
  const [weekday, setWeekday] = useState(() => weekdayOf(pickedUpAt, zone));
  /** Empty: as late as it may be. */
  const [end, setEnd] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [ended, setEnded] = useState(false);
  const home = useRef<HTMLHeadingElement>(null);
  const five = useQuery({
    queryKey: ['storefront', 'reorder-reminders'], queryFn: () => asMyself(() => storefrontOrders.listReorderReminders()),
    enabled: problem?.code === 'REMINDER_LIMIT', staleTime: 0, retry: 1,
  });

  // Opened or refused near the foot of the screen, what matters is brought into view (clear of the tab bar).
  const form = useRef<HTMLFormElement>(null);
  const refusal = useRef<HTMLDivElement>(null);
  useEffect(() => { if (open) form.current?.scrollIntoView({ block: 'nearest' }); }, [open]);
  useEffect(() => { if (problem) refusal.current?.scrollIntoView({ block: 'nearest' }); }, [problem]);

  // A read that failed shows nothing of this: the order's page stays whole.
  if (!read.data?.can || !read.data.offer) return null;
  const { reminder, offer, version, everything_paused: allPaused } = read.data;

  /** One change. `work` is kept as it was first asked, so "Try again" after a lost answer sends the very same. */
  const act = async (work: () => Promise<ReorderReminderAnswer>) => {
    if (busy) return;
    setBusy(true);
    setProblem(null);
    setEnded(false);
    try {
      const answer = await asMyself(work);
      await client.cancelQueries({ queryKey: key });
      client.setQueryData(key, answer);
      setOpen(false);
      setEnded(Boolean(answer.ended));
      needsYouChanged(client);
      home.current?.focus();
    } catch (error) {
      const { code, text, status } = orderProblem(error);
      const now = (error as { data?: { details?: ReorderReminderAnswer } } | null)?.data?.details;
      if (code === 'REMINDER_CHANGED' && now) {
        await client.cancelQueries({ queryKey: key });
        client.setQueryData(key, now);
        if (open) setEditVersion(now.version);
      }
      if (code === 'NOT_FOUND') void client.resetQueries({ queryKey: key });
      if (status === 401) setProblem({ code: 'SIGN_IN', words: 'Sign in again to change your reminder.' });
      else if (!status || status >= 500 || status === 408) setProblem({ code, words: AGAIN, retry: () => void act(work) });
      else setProblem({ code, words: text });
    }
    setBusy(false);
  };

  const change = () => {
    setEditVersion(version);
    if (reminder) {
      setEvery(reminder.every_days);
      setWeekday(reminder.weekday);
    }
    // Without one, the end starts as late as it may be again: an old one is often before the first date.
    setEnd(reminder?.ends_on ?? '');
    setProblem(null);
    setEnded(false);
    setOpen(true);
    home.current?.focus();
  };
  const close = () => {
    setOpen(false);
    setProblem(null);
    home.current?.focus();
  };
  // Changing only the end keeps the date that comes next.
  const keeps = reminder !== null && reminder.every_days === every && reminder.weekday === weekday;
  const first = keeps ? reminder.next_on : offer.first_on[String(every)][String(weekday)];
  const ends = end || offer.latest_end;
  // How often and the day always have a value: what the server's "choose … an end within 90 days" is about is the end.
  const wrongEnd = problem?.code === 'REMINDER_TERMS';
  // "Try again" sends what was asked before, so it goes away once the choice is another.
  const edited = () => setProblem((now) => (now?.retry ? null : now));
  const remind = () => {
    const choice = { every_days: every, weekday, ends_on: ends, version: editVersion };
    void act(() => storefrontOrders.setReorderReminder(orderId, choice));
  };
  const skip = () => {
    const date = reminder?.next_on ?? null;
    void act(() => storefrontOrders.skipReorderReminder(orderId, date));
  };
  const stop = async () => {
    if (!(await confirmStore.open({
      title: 'End this reminder?', description: 'Pantopus won’t remind you to order this again.', confirmLabel: 'End it', cancelLabel: 'Keep it', variant: 'destructive',
    }))) return;
    void act(() => storefrontOrders.endReorderReminder(orderId));
  };

  const action = 'inline-flex min-h-[44px] items-center justify-center rounded-xl border border-app-border px-4 py-2 text-sm font-semibold text-app-text hover:bg-app-hover disabled:opacity-50';
  /** In the row under a reminder: narrow enough that four stand side by side on a phone. */
  const inRow = action.replace('px-4', 'px-3');
  const primary = 'inline-flex min-h-[44px] items-center justify-center rounded-xl bg-violet-600 px-4 py-2 text-sm font-bold text-white hover:bg-violet-700 disabled:opacity-50';
  const field = 'min-h-[44px] w-full rounded-xl border bg-app-surface px-3 py-2 text-base text-app-text sm:text-sm';

  const refused = problem && (
    <div ref={refusal} className="mt-3 scroll-mb-40">
      <div role="alert" className="text-sm text-red-600" data-testid="reorder-problem">
        <p>{problem.words}</p>
        {/* Over the form, "this is how it stands now" needs the lines themselves. */}
        {problem.code === 'REMINDER_CHANGED' && open && (
          <p className="mt-1 text-app-text">{reminder ? <>{reminder.line}<br />{reminder.next_line}</> : 'This reminder has ended.'}</p>
        )}
        {problem.retry && <button type="button" onClick={problem.retry} disabled={busy} className="inline-flex min-h-[44px] items-center font-semibold text-app-link hover:underline disabled:opacity-50">Try again</button>}
        {problem.code === 'SIGN_IN' && <Link href={authPageHref('/login', `/order/${orderId}`)} className="inline-flex min-h-[44px] items-center font-semibold text-app-link hover:underline">Sign in</Link>}
      </div>
    </div>
  );

  const fiveList = problem?.code === 'REMINDER_LIMIT' && five.data && (
    <ul className="mt-3 divide-y divide-app-border-subtle border-t border-app-border-subtle" data-testid="reorder-five">
      {five.data.reminders.map((one) => (
        <li key={one.id}>
          <Link href={`/order/${one.order_id}`} className="flex items-center gap-3 py-2.5 hover:bg-app-hover">
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-semibold text-app-link">{one.shop_name}</span>
              {one.what && <span className="block text-sm text-app-text">{one.what}</span>}
              <span className="block text-sm text-app-text-secondary">{one.line}</span>
            </span>
            <ChevronRight className="h-4 w-4 shrink-0 text-app-text-secondary" aria-hidden />
          </Link>
        </li>
      ))}
    </ul>
  );

  return (
    <section aria-labelledby={`${id}-title`} className="rounded-2xl border border-app-border bg-app-surface p-5" data-testid="reorder-reminder" data-state={open ? 'choosing' : reminder?.state ?? 'none'}>
      <div className="flex flex-wrap items-center gap-3">
        <div className="flex min-w-0 flex-1 basis-40 items-start gap-3">
          <Bell className="mt-0.5 h-5 w-5 shrink-0 text-violet-700" aria-hidden />
          <h2 ref={home} tabIndex={-1} id={`${id}-title`} className="min-w-0 flex-1 text-base font-semibold text-app-text outline-none">Remind me to order this again</h2>
        </div>
        {!reminder && !open && <button type="button" onClick={change} data-testid="reorder-choose" className={`${action} shrink-0`}>Choose</button>}
      </div>
      <div role="status">
        {ended && !reminder && <p className="mt-1 text-sm text-app-text-secondary">That was the last one.</p>}
        {reminder && !open && (
          <>
            <p className="mt-2 text-sm text-app-text">{reminder.line}</p>
            <p className={`mt-0.5 text-sm ${reminder.state === 'paused' || allPaused ? 'font-semibold text-app-text' : 'text-app-text-secondary'}`}>{reminder.next_line}</p>
          </>
        )}
      </div>
      {reminder && !open && allPaused && <Link href={TAKEN_CARE_OF_PATH} className="inline-flex min-h-[44px] items-center text-sm font-semibold text-app-link hover:underline">Open Taken care of</Link>}

      {reminder && !open && (
        <div className="mt-4 flex flex-wrap gap-2">
          {reminder.state === 'paused'
            ? <button type="button" onClick={() => void act(() => storefrontOrders.resumeReorderReminder(orderId))} disabled={busy} data-testid="reorder-resume" className={inRow}>Resume</button>
            : (
              <>
                <button type="button" onClick={skip} disabled={busy} data-testid="reorder-skip" className={inRow}>Skip once</button>
                <button type="button" onClick={() => void act(() => storefrontOrders.pauseReorderReminder(orderId))} disabled={busy} data-testid="reorder-pause" className={inRow}>Pause</button>
              </>
            )}
          <button type="button" onClick={change} disabled={busy} data-testid="reorder-change" className={inRow}>Change</button>
          <button type="button" onClick={() => void stop()} disabled={busy} data-testid="reorder-end" className={`${inRow} text-red-600`}>End</button>
        </div>
      )}

      {open && (
        <form ref={form} noValidate onSubmit={(event) => { event.preventDefault(); remind(); }} className="mt-4 scroll-mb-24 space-y-4 border-t border-app-border-subtle pt-4">
          <fieldset>
            <legend className="mb-1 text-sm font-semibold text-app-text">How often</legend>
            <div className="flex flex-wrap gap-2">
              {EVERY.map(({ days, words }) => (
                <label key={days} className={`flex min-h-[44px] cursor-pointer items-center rounded-xl border px-3 py-2 text-sm focus-within:ring-2 focus-within:ring-violet-600 ${every === days ? 'border-violet-600 bg-violet-50 font-semibold text-app-text' : 'border-app-border text-app-text hover:bg-app-hover'}`}>
                  <input type="radio" name={`${id}-every`} checked={every === days} onChange={() => { setEvery(days); edited(); }} className="sr-only" /> {words}
                </label>
              ))}
            </div>
          </fieldset>
          <div className="flex flex-wrap gap-3">
            <label className="min-w-0 flex-1 basis-36">
              <span className="mb-1 block text-sm font-semibold text-app-text">Day</span>
              <select value={weekday} onChange={(e) => { setWeekday(Number(e.target.value)); edited(); }} data-testid="reorder-day" className={`${field} border-app-border`}>
                {DAYS.map((day, index) => <option key={day} value={index + 1}>{day}</option>)}
              </select>
            </label>
            <label className="min-w-0 flex-1 basis-36">
              <span className="mb-1 block text-sm font-semibold text-app-text">Until</span>
              <input type="date" value={ends} min={first ?? undefined} max={offer.latest_end} onChange={(e) => { setEnd(e.target.value); edited(); if (wrongEnd) setProblem(null); }} data-testid="reorder-until" aria-invalid={wrongEnd || undefined} className={`${field} ${wrongEnd ? 'border-red-500' : 'border-app-border'}`} />
            </label>
          </div>
          <div>
            <p className="text-sm font-semibold text-app-text" role="status" data-testid="reorder-first">
              {reminder?.state === 'paused' || !first ? 'It stays paused until you resume it.' : `${keeps ? 'Next' : 'First'} notice: ${said(first)}`}
            </p>
            <p className="mt-0.5 text-sm text-app-text-secondary">One notice each time. Nothing is ordered by itself.</p>
          </div>
          {refused}
          <div className="flex flex-wrap gap-2">
            <button type="submit" disabled={busy} data-testid="reorder-remind" className={`${primary} flex-1 sm:flex-none`}>
              {problem?.code !== 'REMINDER_CHANGED' ? 'Remind me' : reminder ? 'Apply my changes' : 'Restart reminder'}
            </button>
            <button type="button" onClick={close} className="inline-flex min-h-[44px] items-center justify-center rounded-xl px-4 py-2 text-sm font-semibold text-app-text hover:bg-app-hover">Cancel</button>
          </div>
          {fiveList}
        </form>
      )}

      {!open && refused}
      {!open && fiveList}
    </section>
  );
}
