'use client';

// A search of the home, for somebody who joined it (drawings 49 to 51; contract 11, section 5): whose it is, what is looked for, and what was
// found with each thing's own asking price, first. No badge and no progress: they would tell what the owner does. Never a limit, an agreed price, an offer or a discussion. Whatever ends it reads the same, and nothing of
// what was loaded stays.

import { useEffect, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { getAuthToken, homeSearches } from '@pantopus/api';
import { useOnlineStatus } from '@/components/map/OfflineIndicator';
import AgeLine from '@/components/takenCareOf/AgeLine';
import { needsYouChanged } from '@/components/takenCareOf/keys';
import Link from '@/components/takenCareOf/OnlineLink';
import { CouldNotLoad, DANGER_BUTTON, FOCUS, PageFrame, RowsWaiting } from '@/components/takenCareOf/parts';
import { useBeside } from '@/components/takenCareOf/useTwoColumns';
import { askFirst } from '@/components/takenCareOf/useSettling';
import { toast } from '@/components/ui/toast-store';
import { webPathForAppLink } from '@/lib/appLinks';
import { TAKEN_CARE_OF_PATH, useHomeSearches } from '@/lib/takenCareOf';
import { useDealPage } from '../guard';
import { HOME_SEARCH_KEY } from '../keys';
import { Caption, InfoCard, Lines } from '../parts';
import PrivateLabel from '../private/PrivateLabel';
import { NOT_CONFIRMED, NOT_LOADED, codeOf, isRefusal, reasonOf, statusOf } from '../words';

const GONE = 'This isn’t here any more.';

function Found({ one }: { one: homeSearches.HomeSearch['found'][number] }) {
  const href = webPathForAppLink(one.link);
  const inside = (
    <>
      {one.audience_line ? <PrivateLabel>{one.audience_line}</PrivateLabel> : null}
      <span className="block text-[22px] font-bold leading-7 text-app-text [overflow-wrap:anywhere]">{one.price_line}</span>
      <span className="block break-words text-[16px] font-semibold leading-6 text-app-text">{one.title}{href ? <span aria-hidden> ›</span> : null}</span>
      {one.condition ? <span className="block text-[14px] leading-5 text-app-text-secondary">{one.condition}</span> : null}
    </>
  );
  const box = 'block rounded-xl border border-app-border bg-app-surface px-3.5 py-3';
  return <li data-testid="homeSearch.found">{href ? <Link href={href} className={`${box} transition hover:bg-app-hover ${FOCUS}`}>{inside}</Link> : <div className={box}>{inside}</div>}</li>;
}

function Body({ search, readAt, updating, onLeft }: { search: homeSearches.HomeSearch; readAt: number; updating: boolean; onLeft: () => void }) {
  const wide = useBeside();
  const offline = !useOnlineStatus().isOnline;
  const [leaving, setLeaving] = useState(false);
  const over = search.state === 'over';
  const leave = search.controls.find((control) => control.kind === 'home_leave');
  const go = async () => {
    if (!leave || leaving) return;
    if (leave.confirm && !(await askFirst({ title: leave.confirm.title, description: leave.confirm.body, confirmLabel: leave.confirm.yes, cancelLabel: leave.confirm.no, variant: 'destructive' }))) return;
    setLeaving(true);
    try {
      await homeSearches.leaveHomeSearch(search.id);
      toast.success(over ? 'Removed.' : 'You don’t follow it any more.');
      onLeft();
    } catch (error) {
      if (statusOf(error) === 404) onLeft(); else { toast.error(isRefusal(error) ? reasonOf(error) : NOT_CONFIRMED); setLeaving(false); }
    }
  };
  const status = (
    <div>
      <p className="text-[13px] font-bold uppercase tracking-wide text-app-text-secondary" data-testid="homeSearch.status">{search.status_line}</p>
      {/* It changes in place when it ends or when something is reserved, and is said then. */}
      <p role="status" className={`mt-0.5 break-words leading-6 text-app-text ${search.reserved ? 'text-[19px] font-bold' : 'text-[16px]'}`} data-testid="homeSearch.line">{search.line}</p>
    </div>
  );
  const whose = search.shared_line ? <div className="px-1" data-testid="homeSearch.whose"><p className="break-words text-[16px] font-semibold leading-6 text-app-text">{search.shared_line}</p>{search.note ? <p className="break-words text-[15px] leading-6 text-app-text-secondary">{search.note}</p> : null}</div> : null;
  const fits = search.found.length ? (
    <section aria-label="What fits" className="space-y-2.5">
      <Caption>What fits</Caption>
      <ul className="space-y-2.5">{search.found.map((one) => <Found key={`${one.ref.type}:${one.ref.id}`} one={one} />)}</ul>
    </section>
  ) : null;
  const wanted = search.looking_for.length ? <section aria-label="What is looked for" className="space-y-2.5"><Caption>What is looked for</Caption><Lines rows={search.looking_for} testId="homeSearch.lookingFor" /></section> : null;
  const buttons = (
    <div className="flex flex-wrap gap-2.5">
      {leave ? <button type="button" onClick={() => { void go(); }} disabled={leaving || offline} className={`flex-1 basis-40 ${DANGER_BUTTON}`} data-testid="homeSearch.leave">{leaving ? 'Saving…' : leave.label}</button> : null}
    </div>
  );
  return (
    <div className="space-y-4" data-testid="homeSearch" data-state={search.state}>
      <AgeLine readAt={readAt} updating={updating} />
      {wide && fits ? (
        <div className="grid grid-cols-[minmax(0,6fr)_minmax(0,5fr)] items-start gap-6">
          <div className="space-y-4">{status}{fits}</div>
          <div className="space-y-4">{whose}{wanted}{buttons}</div>
        </div>
      ) : <>{status}{whose}{fits}{wanted}{buttons}</>}
    </div>
  );
}

export default function HomeSearchPage({ id }: { id: string }) {
  const client = useQueryClient();
  const router = useRouter();
  const allowed = useDealPage(useHomeSearches(), usePathname(), '/app/today');
  const read = useQuery({
    queryKey: [...HOME_SEARCH_KEY, id], queryFn: () => homeSearches.getHomeSearch(id), enabled: allowed && !!getAuthToken(), staleTime: 0, gcTime: 0, refetchOnWindowFocus: true, refetchInterval: 60_000,
    retry: (count, error) => count < 1 && (statusOf(error) ?? 500) >= 500,
  });
  const code = codeOf(read.error);
  useEffect(() => { if (code === 'HOUSEHOLD_OFF') void client.invalidateQueries({ queryKey: ['featureFlag', 'deal_household'] }); }, [code, client]);
  // Not theirs to see any more: what was loaded goes with it.
  const gone = statusOf(read.error) === 404;
  const search = gone ? undefined : read.data;
  const left = () => {
    client.removeQueries({ queryKey: [...HOME_SEARCH_KEY, id] });
    void client.invalidateQueries({ queryKey: ['assistant'] });
    needsYouChanged(client);
    router.replace(TAKEN_CARE_OF_PATH);
  };
  return (
    <PageFrame title={search?.title ?? 'A search of your home'} back={TAKEN_CARE_OF_PATH} testId="homeSearch.screen" width={search?.found.length ? 'max-w-2xl lg:max-w-5xl' : undefined}>
      {search ? <Body search={search} readAt={read.dataUpdatedAt} updating={read.isFetching} onLeft={left} />
        : gone ? <InfoCard tone="plain" title={GONE} status testId="homeSearch.gone" />
          : read.isError ? <CouldNotLoad title={NOT_LOADED} body="It may be your connection, or it may be us." trying={read.isFetching} onRetry={() => { void read.refetch(); }} testId="homeSearch.error" />
            : <RowsWaiting rows={3} label="Loading" />}
    </PageFrame>
  );
}
