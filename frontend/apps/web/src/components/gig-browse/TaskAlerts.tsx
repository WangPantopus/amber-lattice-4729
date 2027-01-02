'use client';

// "Task alerts": up to eight kinds of work, or any task, with one area and one distance. Each kind is a saved search of
// its own (the list in Saved shows them), and they are saved together or not at all. Nothing that is saved already moves,
// or starts again after a pause, before the person has read what changes.

import { useCallback, useEffect, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell, Check, ChevronLeft, MapPin } from 'lucide-react';
import * as api from '@pantopus/api';
import { getAuthToken, type SavedTaskSearch } from '@pantopus/api';
import { GIG_BROWSE_CATEGORIES } from '@pantopus/ui-utils';
import ChangeLocationModal from '@/components/hub/ChangeLocationModal';
import type { SearchPlace } from '@/components/saved/SaveSearchDialog';
import { savedChanged } from '@/components/saved/saved';
import { toast } from '@/components/ui/toast-store';
import { useHydrated } from '@/hooks/useHydrated';

const SEARCHES_KEY = ['task-searches'] as const;
const CARD = 'rounded-2xl border border-app-border bg-app-surface p-4 sm:p-5';
const ASKS = 'rounded-2xl border border-app-warning-light bg-app-warning-bg p-4 sm:p-5';
const PRIMARY = 'min-h-12 w-full rounded-xl bg-primary-600 px-4 text-base font-semibold text-white hover:bg-primary-700 disabled:opacity-50';
const LINK = 'inline-flex min-h-11 items-center text-sm font-semibold text-primary-700 hover:underline disabled:opacity-50';
const MILES = [5, 10, 25, 50];
const MOST = 8;
/** About 300 feet: an area read again is the same one. */
const SAME_PLACE = 0.001;

interface Choice { kinds: string[]; any: boolean; miles: number; tells: boolean; place: SearchPlace | null }

/** Saved by kind only. One with words, a price, a schedule or a pay type is another search and stays in Saved. */
const isPlain = (one: SavedTaskSearch) => !one.search && one.min_price == null && one.max_price == null && !one.schedule_type && !one.pay_type;
const near = (one: { latitude: number; longitude: number }, other: { latitude: number; longitude: number }) =>
  Math.abs(one.latitude - other.latitude) < SAME_PLACE && Math.abs(one.longitude - other.longitude) < SAME_PLACE;
const together = (one: SavedTaskSearch, other: SavedTaskSearch) =>
  near(one, other) && Number(one.radius_miles) === Number(other.radius_miles) && one.notify === other.notify;
const nameOf = (one: { category: string | null }) => one.category || 'Any task';
/** In the order the kinds are offered. */
const rank = (one: SavedTaskSearch) => (GIG_BROWSE_CATEGORIES as readonly string[]).indexOf(one.category ?? '');
const list = (words: string[]) => new Intl.ListFormat('en-US', { type: 'conjunction' }).format(words);

/** One alert is every kind saved with the same area, distance and setting. */
function groupsOf(searches: SavedTaskSearch[]): SavedTaskSearch[][] {
  const groups: SavedTaskSearch[][] = [];
  for (const one of searches.filter(isPlain)) {
    const group = groups.find((other) => together(other[0], one));
    if (group) group.push(one);
    else groups.push([one]);
  }
  return groups.map((group) => group.sort((a, b) => rank(a) - rank(b)));
}

function Chip({ chosen, disabled, onClick, children }: { chosen: boolean; disabled?: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" aria-pressed={chosen} disabled={disabled} onClick={onClick}
      className={`inline-flex min-h-11 items-center gap-1.5 rounded-full border px-4 text-sm font-medium disabled:opacity-50 ${chosen
        ? 'border-primary-600 bg-primary-50 text-primary-800' : 'border-app-border bg-app-surface text-app-text hover:bg-app-hover'}`}>
      {chosen && <Check className="h-4 w-4" aria-hidden />}{children}
    </button>
  );
}

export default function TaskAlerts({ alertId }: { alertId: string | null }) {
  const router = useRouter();
  const hydrated = useHydrated();
  const signedIn = hydrated && Boolean(getAuthToken());
  useEffect(() => { if (hydrated && !signedIn) router.replace('/login?redirectTo=%2Fapp%2Fgigs%2Falerts'); }, [hydrated, signedIn, router]);
  const read = useQuery({ queryKey: SEARCHES_KEY, queryFn: async () => (await api.gigs.getSavedTaskSearches()).searches, enabled: signedIn, refetchOnMount: 'always' });
  return (
    <div className="mx-auto w-full max-w-5xl px-4 pb-10 pt-3 sm:px-6">
      <Link href="/app/gigs" className={`gap-1 ${LINK}`}><ChevronLeft className="h-4 w-4" aria-hidden /> Tasks</Link>
      <h1 className="mb-4 text-2xl font-bold text-app-text">Task alerts</h1>
      {read.data ? <Alerts key={alertId ?? 'new'} searches={read.data} alertId={alertId} reading={read.isFetching} /> : read.isError ? (
        <p role="alert" className="text-sm text-app-text">We couldn’t load your alerts. <button type="button" onClick={() => void read.refetch()} className={LINK}>Try again</button></p>
      ) : <div className="h-64 animate-pulse rounded-2xl bg-app-surface-sunken" role="status" aria-label="Loading your alerts" />}
    </div>
  );
}

function Alerts({ searches, alertId, reading }: { searches: SavedTaskSearch[]; alertId: string | null; reading: boolean }) {
  const router = useRouter();
  const client = useQueryClient();
  const groups = groupsOf(searches);
  // The alert being changed, as it was when it was opened.
  const [opened] = useState<SavedTaskSearch[]>(() => groups.find((group) => group.some((one) => one.id === alertId)) ?? []);
  const [choice, setChoice] = useState<Choice>(() => ({
    kinds: opened.flatMap((one) => (one.category ? [one.category] : [])), any: opened.some((one) => !one.category),
    miles: Number(opened[0]?.radius_miles) || 10, tells: opened[0]?.notify ?? true,
    place: opened[0] ? { latitude: opened[0].latitude, longitude: opened[0].longitude, label: null } : null,
  }));
  const [choosingPlace, setChoosingPlace] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  // What is saved already and would change: read by the person before it does.
  const [asking, setAsking] = useState<{ kept: SavedTaskSearch[]; all: (SavedTaskSearch | null)[] } | null>(null);
  const change = (next: Partial<Choice>) => { setProblem(null); setAsking(null); setChoice((was) => ({ ...was, ...next })); };

  const findPlace = useCallback(async () => {
    const area = (await api.location.resolveLocation().catch(() => null))?.viewingLocation;
    if (area?.latitude == null || area.longitude == null) return;
    const place = { latitude: area.latitude, longitude: area.longitude, label: [area.city, area.state].filter(Boolean).join(', ') || area.label || null };
    setAsking(null);
    setChoice((was) => ({ ...was, place }));
  }, []);
  const isNew = opened.length === 0;
  useEffect(() => { if (isNew) void findPlace(); }, [isNew, findPlace]);

  const settings = choice.place && { latitude: choice.place.latitude, longitude: choice.place.longitude, radius_miles: choice.miles, notify: choice.tells };
  const categories = choice.any ? null : choice.kinds;
  const ready = Boolean(settings) && (choice.any || choice.kinds.length > 0);
  const offered = [...new Set<string>([...GIG_BROWSE_CATEGORIES, ...choice.kinds])];
  const changed = () => { void client.invalidateQueries({ queryKey: SEARCHES_KEY }); savedChanged(client); };

  const apply = async (now: (SavedTaskSearch | null)[]) => {
    if (!settings) return;
    await api.gigs.saveSeveralTaskSearches({
      ...settings, categories,
      previous: now.flatMap((one) => (one?.version ? [{
        id: one.id, version: one.version, category: one.category, latitude: one.latitude, longitude: one.longitude, radius_miles: one.radius_miles, notify: one.notify,
      }] : [])),
    });
    // The kinds taken out of this alert go once the rest is safe.
    const wanted = new Set(categories ?? [null]);
    const left = opened.filter((one) => !wanted.has(one.category));
    const kept = (await Promise.allSettled(left.map((one) => api.gigs.deleteSavedTaskSearch(one.id)))).filter((one) => one.status === 'rejected').length;
    changed();
    if (kept) toast.error('Saved, but a kind you took out is still on. You can delete it in Saved.');
    else toast.success(choice.tells ? 'Alert saved. We’ll tell you when a match is posted.' : 'Saved, without notifications.');
    router.push('/app/gigs');
  };
  const save = async () => {
    if (!settings || !ready || busy) return;
    setBusy(true);
    setProblem(null);
    try {
      if (asking) { await apply(asking.all); return; }
      const { searches: now } = await api.gigs.saveSeveralTaskSearches({ ...settings, categories });
      // Saved with other settings, and not as part of the alert this page opened just as it is.
      const kept = now.filter((one): one is SavedTaskSearch => one !== null
        && !(near(one, settings) && Number(one.radius_miles) === settings.radius_miles && one.notify === settings.notify)
        && !opened.some((was) => was.id === one.id && together(was, one)));
      if (kept.length) { setAsking({ kept, all: now }); return; }
      await apply(now);
    } catch (cause) {
      const error = cause as { statusCode?: number; code?: string; message?: string };
      setAsking(null);
      if (error.code === 'TASK_SEARCH_CHANGED') changed();
      setProblem(error.code === 'TASK_SEARCH_CHANGED' ? 'Your alerts changed somewhere else. Look at them below, then save again.'
        : error.code === 'TASK_SEARCH_LIMIT' ? 'Nothing was saved. You can keep up to 20 saved searches, and these would be more. Choose fewer, or delete some in Saved.'
          : error.statusCode && error.statusCode < 500 && error.message ? error.message
            : 'We couldn’t save your alert. Your choices are still here.');
    } finally {
      setBusy(false);
    }
  };
  const setNotify = async (group: SavedTaskSearch[], notify: boolean) => {
    setBusy(true);
    const answers = await Promise.allSettled(group.map((one) => api.gigs.setTaskSearchNotify(one.id, notify)));
    setBusy(false);
    changed();
    if (answers.some((one) => one.status === 'rejected')) toast.error(notify ? 'We couldn’t start all of it again. Try once more.' : 'We couldn’t pause all of it. Try once more.');
    else toast.success(notify ? 'On again.' : 'Paused.');
  };

  const others = groups.filter((group) => !group.some((one) => opened.some((was) => was.id === one.id)));
  const switchRow = (
    <label className="flex min-h-11 cursor-pointer items-center justify-between gap-4">
      <span><span className="block font-semibold text-app-text">Notifications</span><span className="block text-sm text-app-text-secondary">In Pantopus and on your phone</span></span>
      <input type="checkbox" role="switch" checked={choice.tells} disabled={busy} onChange={(event) => change({ tells: event.target.checked })} className="peer sr-only" />
      <span aria-hidden className={`relative h-8 w-14 shrink-0 rounded-full peer-focus-visible:ring-2 peer-focus-visible:ring-primary-500 peer-focus-visible:ring-offset-2 ${choice.tells ? 'bg-primary-600' : 'bg-gray-500'}`}>
        <span className={`absolute top-1 h-6 w-6 rounded-full bg-white transition-all ${choice.tells ? 'left-7' : 'left-1'}`} />
      </span>
    </label>
  );
  return (
    <div className="grid items-start gap-4 lg:grid-cols-[5fr_4fr]" data-testid="task-alerts">
      <div className="space-y-4">
        <section className={CARD} aria-labelledby="alert-kinds">
          <h2 id="alert-kinds" className="font-semibold text-app-text">Pick the work you want</h2>
          <p className="mb-3 text-sm text-app-text-secondary">{`Up to ${MOST} kinds, or any task. We’ll let you know when something matches.`}</p>
          <div className="flex flex-wrap gap-2">
            <Chip chosen={choice.any} disabled={busy} onClick={() => change({ any: !choice.any, kinds: [] })}>Any task</Chip>
            {offered.map((kind) => {
              const chosen = choice.kinds.includes(kind);
              return (
                <Chip key={kind} chosen={chosen} disabled={busy || (!chosen && choice.kinds.length >= MOST)}
                  onClick={() => change({ any: false, kinds: chosen ? choice.kinds.filter((one) => one !== kind) : [...choice.kinds, kind] })}>{kind}</Chip>
              );
            })}
          </div>
          {choice.kinds.length >= MOST && <p className="mt-3 text-sm text-app-text-secondary">That’s {MOST}. Take one out to add another.</p>}
        </section>
        <section className={CARD}>
          <div className="flex items-center gap-3">
            <MapPin className="h-5 w-5 shrink-0 text-primary-600" aria-hidden />
            <p className="min-w-0 flex-1">
              <span className="block font-semibold text-app-text">{!choice.place ? 'Choose an area' : choice.place.label ?? (isNew ? 'Your area' : 'The area you saved')}</span>
              <span className="block text-sm text-app-text-secondary">The center of your search</span>
            </p>
            <button type="button" className={LINK} disabled={busy} onClick={() => setChoosingPlace(true)}>{choice.place ? 'Change' : 'Choose'}<span className="sr-only"> the center of your search</span></button>
          </div>
          <h2 className="mb-3 mt-4 font-semibold text-app-text">Within</h2>
          <div className="flex flex-wrap gap-2" role="group" aria-label="Within">
            {[...new Set([...MILES, choice.miles])].sort((a, b) => a - b).map((miles) => <Chip key={miles} chosen={choice.miles === miles} disabled={busy} onClick={() => change({ miles })}>{`${miles} mi`}</Chip>)}
          </div>
        </section>
      </div>
      <div className="space-y-4">
        <section className={CARD}><h2 className="mb-2 font-semibold text-app-text">How we tell you</h2>{switchRow}</section>
        {asking && (
          <section className={ASKS} role="status" data-testid="task-alerts-asking">
            <h2 className="font-semibold text-app-text">You have {asking.kept.length === 1 ? 'an alert' : 'alerts'} for this already</h2>
            <ul className="mt-1 list-disc space-y-1 pl-5 text-sm text-app-text">
              {asking.kept.map((one) => (
                <li key={one.id}>{[nameOf(one), `${Number(one.radius_miles)} mi`, settings && !near(one, settings) ? 'another area' : null, one.notify ? null : 'paused'].filter(Boolean).join(' · ')}</li>
              ))}
            </ul>
            <p className="mt-2 text-sm text-app-text-secondary">{`Saving changes ${asking.kept.length === 1 ? 'it' : 'them'} to what you chose here${choice.tells && asking.kept.some((one) => !one.notify) ? ', and turns notifications on again' : ''}.`}</p>
          </section>
        )}
        {problem && <p role="alert" className="text-sm text-red-600 dark:text-red-400" data-testid="task-alerts-problem">{problem}</p>}
        <p className="text-sm text-app-text-secondary">Saving an alert never makes an offer for you. You can save one with notifications off.</p>
        <button type="button" className={PRIMARY} disabled={busy || reading || !ready} onClick={() => void save()} data-testid="task-alerts-save">{busy ? 'Saving…' : asking ? 'Change and save' : 'Save alert'}</button>
        {others.length > 0 && (
          <section aria-labelledby="other-alerts">
            <h2 id="other-alerts" className="mb-2 mt-2 text-lg font-semibold text-app-text">{isNew ? 'Your alerts' : 'Your other alerts'}</h2>
            <ul className="space-y-2">
              {others.map((group) => (
                <li key={group[0].id} className={`flex items-center gap-3 ${CARD}`}>
                  <Bell className="h-5 w-5 shrink-0 text-app-text-secondary" aria-hidden />
                  <span className="min-w-0 flex-1">
                    <span className="block font-semibold text-app-text [overflow-wrap:anywhere]">{list(group.map(nameOf))}</span>
                    <span className="block text-sm text-app-text-secondary">{[`${Number(group[0].radius_miles)} mi`, group[0].notify ? null : 'Paused'].filter(Boolean).join(' · ')}</span>
                  </span>
                  {group.length <= MOST && <Link href={`/app/gigs/alerts?alert=${group[0].id}`} className={LINK}>Edit<span className="sr-only"> {list(group.map(nameOf))}</span></Link>}
                  <button type="button" className={LINK} disabled={busy} onClick={() => void setNotify(group, !group[0].notify)}>{group[0].notify ? 'Pause' : 'Resume'}<span className="sr-only"> {list(group.map(nameOf))}</span></button>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
      {choosingPlace && <ChangeLocationModal onClose={() => setChoosingPlace(false)} onLocationChanged={() => void findPlace()} />}
    </div>
  );
}
