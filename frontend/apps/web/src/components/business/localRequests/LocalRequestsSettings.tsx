'use client';

import { useEffect, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, ChevronLeft, Clock, LockKeyhole } from 'lucide-react';
import { getAuthToken, localRequests } from '@pantopus/api';
import { businessTabHref } from '@/components/business/workspaceTabs';
import { apiError, parseDollars } from '@/components/money/money';
import BottomSheet from '@/components/ui/BottomSheet';
import { toast } from '@/components/ui/toast-store';
import { useHydrated } from '@/hooks/useHydrated';
import { localRequestKeys, localRequestsPath } from '@/lib/localRequests';

type Settings = localRequests.LocalRequestSettings;
type Draft = { on: boolean; kinds: string[]; radius: number; perDay: number; smallest: string };

const CARD = 'rounded-2xl border border-app-border bg-app-surface p-4 sm:p-5';
const PRIMARY = 'min-h-12 w-full rounded-xl bg-primary-600 px-4 text-base font-semibold text-white hover:bg-primary-700 disabled:opacity-50';
const OUTLINE = 'min-h-12 w-full rounded-xl border border-app-border bg-app-surface px-4 text-base font-semibold text-primary-700 hover:bg-app-hover disabled:opacity-50';
const PAUSES: { until: localRequests.PauseUntil; label: string }[] = [
  { until: 'tomorrow', label: 'Tomorrow' }, { until: 'monday', label: 'Next Monday' }, { until: 'open', label: 'Until I start again' },
];
const NEEDS: Record<string, { words: string; link?: string; tab?: 'profile' | 'locations' | 'catalog' }> = {
  publish: { words: 'Publish your page first. Tasks are only shown to businesses people can look up.', link: 'Open your profile', tab: 'profile' },
  location: { words: 'Add a location first, so we know which tasks are near you.', link: 'Add a location', tab: 'locations' },
  service: { words: 'Add a service you offer first.', link: 'Add a service', tab: 'catalog' },
  turn_on_again: { words: 'Whoever turned this on can’t send quotes here any more, so no new tasks are shown. Save to turn it on yourself.' },
};

const draftOf = (s: Settings): Draft => ({
  on: s.on, kinds: s.kinds, radius: s.radius_miles, perDay: s.per_day,
  smallest: s.min_job_cents ? String(s.min_job_cents / 100) : '',
});

function Chip({ chosen, onClick, disabled, children }: { chosen: boolean; onClick: () => void; disabled?: boolean; children: ReactNode }) {
  return (
    <button type="button" aria-pressed={chosen} onClick={onClick} disabled={disabled}
      className={`inline-flex min-h-11 items-center gap-1.5 rounded-full border px-4 text-sm font-medium disabled:opacity-50 ${chosen
        ? 'border-primary-600 bg-primary-50 text-primary-800' : 'border-app-border bg-app-surface text-app-text hover:bg-app-hover'}`}>
      {chosen && <Check className="h-4 w-4" aria-hidden />}{children}
    </button>
  );
}

/** "Local requests": which new public tasks are shown to this business, how many, and a pause. */
export default function LocalRequestsSettings({ businessId }: { businessId: string }) {
  const router = useRouter();
  const client = useQueryClient();
  const hydrated = useHydrated();
  const signedIn = hydrated && Boolean(getAuthToken());
  useEffect(() => {
    if (hydrated && !signedIn) router.replace(`/login?redirectTo=${encodeURIComponent(localRequestsPath(businessId))}`);
  }, [hydrated, signedIn, router, businessId]);
  const key = localRequestKeys.settings(businessId);
  const read = useQuery({ queryKey: key, queryFn: () => localRequests.getSettings(businessId), enabled: signedIn, staleTime: 0, refetchOnWindowFocus: false, retry: false });
  const settings = read.data;
  // What is being changed, and the saved choice it started from.
  const [edit, setEdit] = useState<{ revision: number; draft: Draft } | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [needsLicense, setNeedsLicense] = useState<localRequests.LocalRequestKind | null>(null);
  const [example, setExample] = useState(false);
  const [pausing, setPausing] = useState(false);

  const back = (
    <Link href={businessTabHref(businessId, 'locations')} className="inline-flex min-h-11 items-center gap-1 text-sm font-semibold text-primary-700 hover:underline">
      <ChevronLeft className="h-4 w-4" aria-hidden /> Hours &amp; booking
    </Link>
  );
  const page = (children: ReactNode) => (
    <div className="mx-auto w-full max-w-5xl px-4 pb-10 pt-3 sm:px-6">
      {back}
      <h1 className="mb-4 text-2xl font-bold text-app-text">Local requests</h1>
      {children}
    </div>
  );

  if (!settings) {
    if (!read.isError) return page(<div className="h-48 animate-pulse rounded-2xl bg-app-surface-sunken" role="status" aria-label="Loading local requests" />);
    const error = apiError(read.error);
    if (error.status === 404) return page(<p className="text-sm text-app-text-secondary">This isn’t available yet.</p>);
    return page(
      <div role="alert">
        <p className="text-sm text-app-text">{error.message || 'We couldn’t load this.'}</p>
        {error.status !== 403 && <button type="button" onClick={() => void read.refetch()} className="mt-2 min-h-11 text-sm font-semibold text-primary-700 hover:underline">Try again</button>}
      </div>,
    );
  }

  const draft = edit?.draft ?? draftOf(settings);
  const change = (next: Partial<Draft>) => {
    setProblem(null);
    setEdit({ revision: edit?.revision ?? settings.revision, draft: { ...draft, ...next } });
  };
  const label = (kindKey: string) => settings.options.kinds.find((kind) => kind.key === kindKey)?.label ?? kindKey;
  const lapsed = settings.kinds_without_licence.filter((kindKey) => draft.kinds.includes(kindKey));

  const taken = (now: Settings) => {
    client.setQueryData(key, now);
    void client.invalidateQueries({ queryKey: localRequestKeys.open(businessId) });
    setEdit(null);
  };
  const run = async (work: () => Promise<Settings>, said: string) => {
    if (busy) return;
    setBusy(true);
    setProblem(null);
    try {
      taken(await work());
      toast.success(said);
    } catch (cause) {
      const error = apiError(cause);
      if (error.code === 'LOCAL_REQUESTS_CHANGED') {
        setEdit(null);
        await read.refetch();
        setProblem('Somebody else changed this first, so your change wasn’t saved. This is how it stands now.');
        return;
      }
      setProblem(error.message || 'We couldn’t save that. Please try again.');
    } finally {
      setBusy(false);
    }
  };
  const save = () => {
    const typed = draft.smallest.trim();
    const cents = typed ? parseDollars(typed) : null;
    if (typed && cents === null) { setProblem('Enter the smallest job as a dollar amount, or leave it empty.'); return; }
    if (draft.on && !draft.kinds.length) { setProblem('Choose at least one kind of work.'); return; }
    void run(() => localRequests.saveSettings(businessId, {
      expected_revision: edit?.revision ?? settings.revision, on: draft.on, kinds: draft.kinds, radius_miles: draft.radius,
      per_day: draft.perDay, min_job_cents: cents || null,
    }), draft.on ? 'Saved. New tasks that fit show in Quotes.' : 'Saved. Local requests are off.');
  };
  const pauseUntil = (until: localRequests.PauseUntil | null) => {
    setPausing(false);
    void run(() => localRequests.pause(businessId, { expected_revision: settings.revision, until }), until ? 'Paused.' : 'Started again.');
  };
  const toggleKind = (kind: localRequests.LocalRequestKind) => {
    const chosen = draft.kinds.includes(kind.key);
    if (!chosen && !kind.available) { setNeedsLicense(kind); return; }
    if (!chosen && draft.kinds.length >= settings.options.max_kinds) { setProblem(`Choose up to ${settings.options.max_kinds} kinds of work.`); return; }
    change({ kinds: chosen ? draft.kinds.filter((one) => one !== kind.key) : [...draft.kinds, kind.key] });
  };
  const alert = problem && <p role="alert" className="text-sm text-red-600" data-testid="local-requests-problem">{problem}</p>;
  const pauseChoices = (
    <div className="flex flex-wrap gap-2">
      {PAUSES.map(({ until, label: words }) => <Chip key={until} chosen={settings.paused && until === 'open' && !settings.paused_until} disabled={busy} onClick={() => pauseUntil(until)}>{words}</Chip>)}
    </div>
  );

  if (settings.on && settings.paused) {
    return page(
      <div className="grid items-start gap-4 lg:grid-cols-[5fr_4fr]" data-testid="local-requests-paused">
        <section className={`flex gap-3 ${CARD}`}>
          <Clock className="mt-0.5 h-5 w-5 shrink-0 text-app-text-secondary" aria-hidden />
          <div>
            <h2 className="font-semibold text-app-text">{settings.paused_until_text ? `Paused until ${settings.paused_until_text}` : 'Local requests are paused'}</h2>
            <p className="text-sm text-app-text-secondary">You get no new ones. Your visits and messages stay as they are.</p>
          </div>
        </section>
        <div className="space-y-4">
          <section className={CARD}>
            <h2 className="mb-3 font-semibold text-app-text">Until when?</h2>
            {pauseChoices}
          </section>
          {alert}
          <button type="button" className={PRIMARY} disabled={busy} onClick={() => pauseUntil(null)} data-testid="local-requests-resume">Start again now</button>
        </div>
      </div>,
    );
  }

  return page(
    <div className="grid items-start gap-4 lg:grid-cols-[5fr_4fr]" data-testid="local-requests-settings">
      <div className="space-y-4">
        {settings.needs.filter((need) => NEEDS[need]).slice(0, 1).map((need) => (
          <section key={need} className={CARD} data-testid={`local-requests-needs-${need}`}>
            <p className="text-sm text-app-text">{NEEDS[need].words}</p>
            {NEEDS[need].tab && <Link href={businessTabHref(businessId, NEEDS[need].tab)} className="mt-1 inline-flex min-h-11 items-center text-sm font-semibold text-primary-700 hover:underline">{NEEDS[need].link}</Link>}
          </section>
        ))}
        <section className={CARD}>
          <label className="flex cursor-pointer items-center justify-between gap-4">
            <span>
              <span className="block font-semibold text-app-text">Show me matching local tasks</span>
              <span className="block text-sm text-app-text-secondary">{`Up to ${draft.perDay} in 24 hours. They wait for you in Quotes.`}</span>
            </span>
            <input type="checkbox" role="switch" checked={draft.on} disabled={busy} onChange={(event) => change({ on: event.target.checked })}
              data-testid="local-requests-switch" className="peer sr-only" />
            <span aria-hidden className={`relative h-8 w-14 shrink-0 rounded-full transition peer-focus-visible:ring-2 peer-focus-visible:ring-primary-500 peer-focus-visible:ring-offset-2 ${draft.on ? 'bg-primary-600' : 'bg-gray-500'}`}>
              <span className={`absolute top-1 h-6 w-6 rounded-full bg-white transition-all ${draft.on ? 'left-7' : 'left-1'}`} />
            </span>
          </label>
        </section>
        <section className={CARD}>
          <h2 className="font-semibold text-app-text">Work you want</h2>
          <p className="mb-3 text-sm text-app-text-secondary">{`Up to ${settings.options.max_kinds} kinds.`}</p>
          <div className="flex flex-wrap gap-2" role="group" aria-label="Work you want">
            {[...settings.options.kinds].sort((x, y) => Number(y.available) - Number(x.available)).map((kind) => (
              <Chip key={kind.key} chosen={draft.kinds.includes(kind.key)} disabled={busy} onClick={() => toggleKind(kind)}>
                {kind.label}{!kind.available && <><LockKeyhole className="h-3.5 w-3.5" aria-hidden /><span className="sr-only"> (needs a license)</span></>}
              </Chip>
            ))}
          </div>
          {lapsed.length > 0 && <p className="mt-3 text-sm text-app-text" data-testid="local-requests-lapsed">{`${lapsed.map(label).join(', ')}: we can’t see a license in force, so none of these tasks are shown.`}</p>}
          <h2 className="mb-3 mt-5 font-semibold text-app-text">How far</h2>
          <div className="flex flex-wrap gap-2" role="group" aria-label="How far">
            {settings.options.radius_miles.map((miles) => <Chip key={miles} chosen={draft.radius === miles} disabled={busy} onClick={() => change({ radius: miles })}>{`${miles} mi`}</Chip>)}
          </div>
        </section>
      </div>
      <div className="space-y-4">
        <section className={CARD}>
          <h2 className="mb-3 font-semibold text-app-text">How many in 24 hours</h2>
          <div className="flex flex-wrap gap-2" role="group" aria-label="How many in 24 hours">
            {settings.options.per_day.map((count) => <Chip key={count} chosen={draft.perDay === count} disabled={busy} onClick={() => change({ perDay: count })}>{count}</Chip>)}
          </div>
          <label htmlFor="smallest-job" className="mt-5 block font-semibold text-app-text">Smallest job</label>
          <p className="text-sm text-app-text-secondary">Only for tasks with a set price. Nobody else sees this.</p>
          <div className="mt-2 flex min-h-12 items-center rounded-xl border border-app-border bg-app-surface px-3 focus-within:ring-2 focus-within:ring-primary-500">
            <span aria-hidden className="text-app-text-secondary">$</span>
            <input id="smallest-job" inputMode="decimal" value={draft.smallest} disabled={busy} placeholder="Any" autoComplete="off"
              onChange={(event) => change({ smallest: event.target.value })} className="min-w-0 flex-1 bg-transparent px-2 text-base text-app-text outline-none" />
          </div>
        </section>
        {alert}
        <button type="button" className={PRIMARY} disabled={busy || (!edit && !settings.needs.includes('turn_on_again'))} onClick={save} data-testid="local-requests-save">{busy ? 'Saving…' : 'Save'}</button>
        <div className={`grid gap-2 ${settings.on ? 'grid-cols-2' : ''}`}>
          <button type="button" className={OUTLINE} onClick={() => setExample(true)}>See an example</button>
          {settings.on && <button type="button" className={OUTLINE} disabled={busy || Boolean(edit)} onClick={() => setPausing(true)} data-testid="local-requests-pause">Pause</button>}
        </div>
      </div>

      <BottomSheet open={pausing} onClose={() => setPausing(false)} title="Until when?" subhead="You get no new ones. Your visits and messages stay as they are.">{pauseChoices}</BottomSheet>
      <BottomSheet open={example} onClose={() => setExample(false)} title="What a request looks like" subhead="An example, not a real task">
        <div className={CARD}>
          <p className="text-lg font-semibold text-app-text">Hedge trim and cleanup</p>
          <p className="text-sm text-app-text-secondary">Lawn &amp; landscaping · about 3 mi · Sat, Jan 16 · $95</p>
          <p className="mt-2 text-sm text-app-text">The hedge is about 30 feet long and chest high. Please take the cuttings with you.</p>
        </div>
        <p className="mt-3 text-sm text-app-text-secondary">You see the area, not the address. You answer with a quote or pass. Other businesses may have the same request.</p>
      </BottomSheet>
      <BottomSheet open={needsLicense !== null} onClose={() => setNeedsLicense(null)} title={`${needsLicense?.label ?? ''} needs a license`}>
        <p className="text-sm text-app-text">We can’t see a license in force for this work on your business. Add it, or leave this kind out.</p>
        <div className="mt-4 space-y-2">
          <Link href={businessTabHref(businessId, 'profile')} className={`flex items-center justify-center ${PRIMARY}`}>Add a license</Link>
          <button type="button" className={OUTLINE} onClick={() => setNeedsLicense(null)}>Leave it out</button>
        </div>
      </BottomSheet>
    </div>,
  );
}
