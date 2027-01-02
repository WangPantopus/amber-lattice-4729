'use client';

// "Help needed right away" (T06): a helper's own yes to being asked, for a short time, about tasks somebody needs done
// now. Apart from every other choice on this page, it ends by itself, and Stop works whatever else has changed.

import { useEffect, useId, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Timer } from 'lucide-react';
import { dispatch, type homes as homesApi } from '@pantopus/api';
import { apiError } from '@/components/money/money';
import { homeLine } from '@/components/homeAway/AwayDates';
import BottomSheet from '@/components/ui/BottomSheet';
import { toast } from '@/components/ui/toast-store';
import { useFeatureFlag } from '@/hooks/useFeatureFlag';
import { useMe } from '@/lib/me';
import { myHomesQuery } from '@/lib/myHomes';

type Option = { key: string; label: string };
interface Usual { categories: string[]; radius?: number }

const CARD = 'rounded-xl border border-app bg-surface p-6';
const PRIMARY = 'min-h-11 rounded-lg bg-primary-600 px-4 text-sm font-semibold text-white hover:bg-primary-700 disabled:opacity-50';
const OUTLINE = 'min-h-11 rounded-lg border border-app px-4 text-sm font-semibold text-app hover:bg-app-hover disabled:opacity-50';
const MILES = [1, 3, 5, 10, 15, 25];
// The server takes two hours at most, by its own clock. Shorter choices leave room for a device whose clock is ahead.
const LENGTHS = [{ minutes: 30, label: '30 minutes' }, { minutes: 60, label: '1 hour' }, { minutes: 90, label: '1½ hours' }];

const clock = (at: number) => new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit' }).format(at);
const windowKey = (accountId: string) => ['dispatch', 'urgent-window', accountId] as const;

/** Nothing while the server says it is off for this person. */
export default function NeedNowWindow({ options, usual }: { options: Option[]; usual: Usual }) {
  const on = useFeatureFlag('urgent_help_window');
  const me = useMe().data;
  return on && me?.id ? <Window key={me.id} accountId={me.id} options={options} usual={usual} /> : null;
}

function Window({ accountId, options, usual }: { accountId: string; options: Option[]; usual: Usual }) {
  const client = useQueryClient();
  const key = windowKey(accountId);
  const read = useQuery({ queryKey: key, queryFn: () => dispatch.getUrgentWindow(), staleTime: 0, refetchOnWindowFocus: 'always', retry: false });
  const homes = useQuery(myHomesQuery());
  const mine = (homes.data?.homes ?? []).filter((home) => home.occupancy?.verification_status === 'verified'
    && ['address', 'legacy'].includes(home.occupancy.verification_source ?? 'legacy'));
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const now = read.data;
  const until = now?.active && now.until ? Date.parse(now.until) : null;
  const { refetch } = read;
  // It ends by itself: the page says so at that moment, without a tap.
  useEffect(() => {
    if (!until) return undefined;
    const timer = window.setTimeout(() => void refetch(), Math.max(0, until - Date.now()) + 1000);
    return () => window.clearTimeout(timer);
  }, [until, refetch]);

  const change = async (data: Parameters<typeof dispatch.putUrgentWindow>[0], said: string) => {
    setBusy(true);
    setProblem(null);
    let words: string | null = null;
    try {
      await dispatch.putUrgentWindow(data);
    } catch (error) {
      const refused = apiError(error);
      words = refused.code === 'URGENT_WINDOW_CHANGED' ? 'This changed somewhere else. Here is how it is now.'
        : refused.code === 'URGENT_NOT_ELIGIBLE' ? 'This needs a home you verified and an account of somebody 18 or older. If both are right, look at Payment settings.'
          : data.enabled ? 'We couldn’t confirm that it’s on. Look at how it is now before you try again.'
            : 'We couldn’t confirm that it stopped. Look at how it is now and try again.';
    }
    // What the server has now, never what was asked for.
    const after = await refetch();
    setBusy(false);
    if (words) {
      // An answer that got lost on the way may still have done it.
      const done = !after.isError && after.data && after.data.revision === data.expected_revision + 1 && after.data.enabled === data.enabled;
      if (!done) { setProblem(words); return false; }
    }
    void client.invalidateQueries({ queryKey: ['dispatch', 'helper-preferences'] });
    toast.success(said);
    return true;
  };
  const stop = () => now && void change({ enabled: false, expected_account_id: accountId, expected_revision: now.revision }, 'Stopped. You won’t be asked about these.');
  const label = (kind: string) => options.find((option) => option.key === kind)?.label ?? kind;

  let body;
  if (!now) {
    body = read.isError ? (
      <div role="alert" className="mt-3 text-sm text-app">
        {apiError(read.error).message}{' '}
        <button type="button" onClick={() => void refetch()} className="min-h-11 font-semibold text-primary-600 hover:underline">Try again</button>
      </div>
    ) : <div className="mt-3 h-11 animate-pulse rounded-lg bg-app-surface-sunken" role="status" aria-label="Loading" />;
  } else if (now.enabled) {
    const home = homes.data?.homes.find((one) => one.id === now.home_id);
    body = (
      <div className="mt-4 rounded-lg border border-app bg-app-surface-sunken p-4" data-testid="help.now.on" data-active={now.active}>
        <p className="flex items-center gap-2 font-semibold text-app"><Timer className="h-5 w-5 shrink-0 text-primary-600" aria-hidden />
          {until ? `On until ${clock(until)}` : now.eligibility_unknown ? 'On, but we can’t check it right now' : 'On, but you aren’t being asked'}</p>
        {until ? (
          <p className="mt-1 text-sm text-app-secondary">
            {[(now.categories ?? []).map(label).join(', '), `within ${now.radius_miles} mi${home ? ` of ${homeLine(home)}` : ''}`,
              now.channels?.includes('push') ? 'in Pantopus and by notification' : 'in Pantopus'].filter(Boolean).join(' · ')}
          </p>
        ) : (
          <p className="mt-1 text-sm text-app-secondary">
            {now.eligibility_unknown ? 'You can still stop it.' : 'Something about your home or your account changed since you turned it on.'}
          </p>
        )}
        <div className="mt-3 flex flex-wrap gap-2">
          <button type="button" className={PRIMARY} disabled={busy} onClick={stop} data-testid="help.now.stop">{busy ? 'Saving…' : 'Stop now'}</button>
          {until ? <button type="button" className={OUTLINE} disabled={busy} onClick={() => { setProblem(null); setOpen(true); }}>Change</button>
            : <button type="button" className={OUTLINE} disabled={busy || read.isFetching} onClick={() => void refetch()}>Check again</button>}
        </div>
      </div>
    );
  } else if (now.paused) {
    body = <p className="mt-3 text-sm text-app-secondary">“Pause everything” is on. Turn it off first.</p>;
  } else if (!now.configured) {
    body = <p className="mt-3 text-sm text-app-secondary">Turn on free favors or paid help above first.</p>;
  } else if (homes.isSuccess && mine.length === 0) {
    body = <p className="mt-3 text-sm text-app-secondary">Verify your home first: you’re asked only about tasks near it.</p>;
  } else {
    body = <button type="button" className={`mt-4 ${OUTLINE}`} disabled={!homes.isSuccess} onClick={() => { setProblem(null); setOpen(true); }} data-testid="help.now.open">Turn on for a while</button>;
  }

  return (
    <div className={CARD} data-testid="help.now">
      <h2 className="text-lg font-semibold text-app">Help needed right away</h2>
      <p className="text-sm text-app-secondary">For a short time, be asked about paid tasks that somebody needs done within a few hours.</p>
      {body}
      {problem && !open ? <p role="alert" className="mt-3 text-sm text-red-600 dark:text-red-400" data-testid="help.now.problem">{problem}</p> : null}
      {open && now ? (
        <Consent options={options} homes={mine} busy={busy} problem={problem} onClose={() => { if (!busy) setOpen(false); }}
          start={{
            categories: now.active ? now.categories ?? [] : usual.categories, radius: (now.active ? now.radius_miles : usual.radius) ?? 5,
            home: now.home_id ?? mine[0]?.id ?? '', push: now.channels?.includes('push') ?? false,
          }}
          onAgree={async (choice) => {
            const end = Date.now() + choice.minutes * 60_000;
            const done = await change({
              enabled: true, expected_account_id: accountId, expected_revision: now.revision, home_id: choice.home, until: new Date(end).toISOString(),
              radius_miles: choice.radius, categories: choice.categories, channels: choice.push ? ['in_app', 'push'] : ['in_app'],
            }, `On until ${clock(end)}.`);
            if (done) setOpen(false);
          }} />
      ) : null}
    </div>
  );
}

interface Choice { categories: string[]; radius: number; minutes: number; home: string; push: boolean }

/** What is agreed to, in one place and before the button: the kinds, how far and from where, until when, and how. */
function Consent({ options, homes, start, busy, problem, onAgree, onClose }: {
  options: Option[]; homes: homesApi.MyHome[]; start: Omit<Choice, 'minutes'>; busy: boolean; problem: string | null;
  onAgree: (choice: Choice) => Promise<void>; onClose: () => void;
}) {
  const [choice, setChoice] = useState<Choice>({ ...start, categories: start.categories.filter((kind) => options.some((one) => one.key === kind)), minutes: 60 });
  const field = useId();
  const change = (next: Partial<Choice>) => setChoice((was) => ({ ...was, ...next }));
  const chip = (key: string, chosen: boolean, words: string, pick: () => void) => (
    <button key={key} type="button" aria-pressed={chosen} disabled={busy} onClick={pick}
      className={`inline-flex min-h-11 items-center gap-1.5 rounded-full border px-4 text-sm font-semibold disabled:opacity-50 ${chosen ? 'border-primary-600 bg-primary-600 text-white' : 'border-app-border text-app-text hover:bg-app-hover'}`}>
      {chosen ? <Check className="h-4 w-4" aria-hidden /> : null}{words}
    </button>
  );
  const miles = [...new Set([...MILES, choice.radius])].sort((a, b) => a - b);
  const ready = choice.categories.length > 0 && choice.home !== '';
  return (
    <BottomSheet open onClose={onClose} title="Help needed right away" subhead="You choose what you’re asked about, and for how long." tall
      footer={(
        <div className="space-y-2">
          {problem ? <p role="alert" className="text-sm text-red-600 dark:text-red-400" data-testid="help.now.sheetProblem">{problem}</p> : null}
          {!choice.categories.length ? <p className="text-sm text-app-secondary">Pick at least one kind of work.</p> : null}
          <button type="button" className={`w-full ${PRIMARY}`} disabled={busy || !ready} onClick={() => void onAgree(choice)} data-testid="help.now.agree">
            {busy ? 'Saving…' : `Turn on for ${LENGTHS.find((one) => one.minutes === choice.minutes)?.label ?? 'a while'}`}
          </button>
        </div>
      )}>
      <div className="space-y-5">
        <div role="group" aria-labelledby={`${field}-kinds`}>
          <p id={`${field}-kinds`} className="mb-2 text-sm font-medium text-app-strong">What you’d do</p>
          <div className="flex flex-wrap gap-2">
            {options.map((option) => {
              const chosen = choice.categories.includes(option.key);
              return chip(option.key, chosen, option.label, () => change({ categories: chosen ? choice.categories.filter((one) => one !== option.key) : [...choice.categories, option.key] }));
            })}
          </div>
        </div>
        <div role="group" aria-labelledby={`${field}-long`}>
          <p id={`${field}-long`} className="mb-2 text-sm font-medium text-app-strong">For how long</p>
          <div className="flex flex-wrap gap-2">{LENGTHS.map((one) => chip(String(one.minutes), choice.minutes === one.minutes, one.label, () => change({ minutes: one.minutes })))}</div>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="block text-sm font-medium text-app-strong">How far
            <select value={choice.radius} disabled={busy} onChange={(event) => change({ radius: Number(event.target.value) })} className="mt-1 block min-h-11 w-full rounded-lg border border-app-strong bg-app-surface px-3 text-base font-normal text-app">
              {miles.map((one) => <option key={one} value={one}>{`Within ${one} mi`}</option>)}
            </select>
          </label>
          <label className="block text-sm font-medium text-app-strong">From
            <select value={choice.home} disabled={busy || homes.length < 2} onChange={(event) => change({ home: event.target.value })} className="mt-1 block min-h-11 w-full rounded-lg border border-app-strong bg-app-surface px-3 text-base font-normal text-app">
              {homes.map((home) => <option key={home.id} value={home.id}>{homeLine(home)}</option>)}
            </select>
          </label>
        </div>
        <label className="flex min-h-11 cursor-pointer items-center gap-3 text-sm text-app">
          <input type="checkbox" checked={choice.push} disabled={busy} onChange={(event) => change({ push: event.target.checked })} className="h-5 w-5 accent-primary-600" />
          Send a notification to my phone, too
        </label>
        <ul className="list-disc space-y-1 pl-5 text-sm text-app-secondary">
          <li>It ends by itself. You can stop it any time.</li>
          <li>Being asked is not a yes: you decide about each task.</li>
          <li>Nobody sees that this is on, or where you live.</li>
        </ul>
      </div>
    </BottomSheet>
  );
}
