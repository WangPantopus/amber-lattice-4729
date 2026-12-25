// ============================================================
// PlaceSectionDetail — the authed container for /app/place/[section].
//
// Reads the home to show and its PlaceIntelligence (usePlace: the same
// entries the dashboard uses, so it's a warm cache hit on tap-through),
// owns the page states (shimmer, error, no-place), then dispatches the
// matching group-detail view. Mobile-web-first single column with a
// comfortable desktop max-width.
// ============================================================

'use client';

import { Suspense, useContext, useEffect, useMemo } from 'react';
import { useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import * as api from '@pantopus/api';
import { Clock, MapPinned } from 'lucide-react';
import type { PlaceGroup, PlaceViewer } from '@pantopus/types';
import { queryKeys } from '@/lib/query-keys';
import { useMe } from '@/lib/me';
import ErrorState from '@/components/ui/ErrorState';
import EmptyState from '@/components/ui/EmptyState';
import { ShimmerBlock } from '@/components/ui/Shimmer';
import { DetailHeader, PlaceHomeContext, placeHomeQuery } from '@/components/archetypes/place';
import PlaceShell from '../PlaceShell';
import { usePlace } from '../usePlace';
import { PLACE_DETAIL_BY_SLUG, detailAddress } from './sections';
import { PlaceRefreshContext } from './SectionGap';
import { BlockDetail, CivicDetail, IdentityDetail, MoneyDetail, RiskDetail, TodayDetail, YourHomeDetail } from './sectionViews';
import { claimInReviewNote } from '@/lib/myHomes';

// What a viewer is told on a page that isn't part of their view of a Home.
function notForViewer(group: PlaceGroup, role: PlaceViewer['role']): { title: string; description: string } {
  if (role === 'nonresident') {
    return {
      title: group === 'money_signals' ? 'Money signals are for the household' : 'Home records are for the household',
      description: "Guests and service providers see this address's public information: today, risk and readiness, the block and civic details.",
    };
  }
  return {
    title: 'Money signals are for the owner or renter',
    description: "Bill comparisons, rent and property-tax checks belong to whoever owns or rents this home. Your Place still shows the home's details, its risks and today's conditions.",
  };
}

function DetailSkeleton() {
  return (
    <div className="px-4 sm:px-5 pt-1 pb-16" role="status">
      <span className="sr-only">Loading section details…</span>
      <div aria-hidden="true">
        <div className="h-3 w-24 mt-6 mb-2"><ShimmerBlock className="h-3 w-24" /></div>
        <div className="flex flex-col gap-2.5">
          {[0, 1, 2].map((i) => (
            <div key={i} className="bg-app-surface border border-app-border rounded-2xl shadow-sm p-[18px]">
              <div className="flex items-center gap-3 mb-3">
                <ShimmerBlock className="w-11 h-11 rounded-xl" />
                <div className="flex-1 flex flex-col gap-2">
                  <ShimmerBlock className="h-4 w-1/3" />
                  <ShimmerBlock className="h-3 w-1/2" />
                </div>
              </div>
              <ShimmerBlock className="h-3 w-5/6" />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

export default function PlaceSectionDetail({ section }: { section: string }) {
  const router = useRouter();
  const meta = PLACE_DETAIL_BY_SLUG[section];
  const valid = !!meta;
  const switchedHome = useContext(PlaceHomeContext);
  const place = usePlace({ enabled: valid });
  const { authed, mounted, homeQuery, homesQuery, claimsQuery, claim, homeId, primaryId, shownHomeId, intelligence, kept,
    reading, refreshing, refresh, hidden } = place;

  // Without any home, a saved address still deserves a straight answer.
  const saves = authed && place.noHome && homesQuery.isFetched;
  // Whose saved addresses; Identity also names the resident.
  const me = useMe({ enabled: saves || (authed && section === 'identity') });
  const userId = me.data?.id;
  const savedQuery = useQuery({
    queryKey: queryKeys.savedPlaces(userId ?? null),
    queryFn: () => api.savedPlaces.getSavedPlaces(),
    enabled: saves && !!userId,
    staleTime: 60_000,
  });
  const savedPlace = savedQuery.data?.savedPlaces?.[0] ?? null;

  // One Today (founder, 2026-12-03): your main home's Today is Today's At home, so this page's address (an old link or
  // bookmark, an app link that names the main home) opens Today; another of your homes keeps its own Today here.
  const toToday = section === 'today' && authed
    && (!switchedHome || (homeQuery.isSuccess && switchedHome === primaryId));
  useEffect(() => {
    if (toToday) router.replace(`/app/today${window.location.hash}`);
  }, [toToday, router]);

  const intelRefetch = place.intelQuery.refetch;
  const placeRefresh = useMemo(() => ({ refresh: () => { void intelRefetch(); }, refreshing }), [intelRefetch, refreshing]);

  const back = () => router.push(`/app/place${placeHomeQuery(switchedHome)}`);
  const page = (children: React.ReactNode) => (
    <PlaceShell active={section} hidden={hidden} unsure={place.unsure}>{children}</PlaceShell>
  );
  const titled = (children: React.ReactNode) => page(
    <>
      <DetailHeader title={meta?.title ?? 'Not found'} />
      <div className="px-4 sm:px-5">{children}</div>
    </>,
  );
  const skeleton = (address?: string) => <><DetailHeader title={meta.title} address={address} addressPending /><DetailSkeleton /></>;

  // ── Unknown section ───────────────────────────────────────
  if (!valid) {
    return titled(
      <EmptyState
        icon={MapPinned}
        title="That section doesn't exist"
        description="Head back to your Place to pick up where you left off."
        actionLabel="Back to your Place"
        onAction={back}
      />,
    );
  }

  // Coming back shows what this tab already loaded in the first frame; the skeleton is only for
  // nothing at all (a fresh page load starts with an empty cache, like the server).
  if (toToday || (!kept && (!mounted || !authed))) return page(skeleton());

  // A failed refresh keeps the section on screen (contract §3); errors show only with nothing to show.
  if (homeQuery.isError && !kept) {
    return titled(
      <ErrorState message="We couldn't load your place. Check your connection and try again." onRetry={() => homeQuery.refetch()} />,
    );
  }

  // A claim whose address can't be read (an older server, a closed Home) keeps the claim's note.
  if (place.noHome && !(claim && kept)) {
    if (homesQuery.isError || me.isError || savedQuery.isError || claimsQuery.isError) {
      return titled(
        <ErrorState
          message="We couldn't load your place. Check your connection and try again."
          onRetry={() => {
            if (homesQuery.isError) { void homesQuery.refetch(); return; }
            if (me.isError) void me.refetch();
            if (savedQuery.isError) void savedQuery.refetch();
            if (claimsQuery.isError) void claimsQuery.refetch();
          }}
        />,
      );
    }
    if (homesQuery.isPending || savedQuery.isPending || claimsQuery.isPending || (claim && reading)) return page(skeleton());
    return titled(
      claim ? (
        <EmptyState
          icon={Clock}
          {...claimInReviewNote(claim, meta.title)}
          actionLabel="Check status"
          headingLevel={2}
          onAction={() => router.push('/app/homes')}
        />
      ) : savedPlace ? (
        <EmptyState
          icon={MapPinned}
          title="Set up this home to see this"
          description={`You saved ${savedPlace.label}. Its public information is on the overview; ${meta.title} needs the home set up.`}
          actionLabel="Set up this home"
          headingLevel={2}
          onAction={() => router.push(`/app/homes/new?savedPlace=${encodeURIComponent(savedPlace.id)}`)}
        />
      ) : (
        <EmptyState
          icon={MapPinned}
          title="You haven't added a place yet"
          description="Claim your address to see flood risk, today's air, your home's value, and the verified homes near you."
          actionLabel="Add your place"
          headingLevel={2}
          onAction={() => router.push('/app/homes')}
        />
      ),
    );
  }

  if (!kept && (homeQuery.isPending || reading)) return page(skeleton());

  if (!intelligence) {
    return titled(
      place.denied ? (
        <ErrorState title="This place isn't available" message="You don't have permission to view this place." />
      ) : (
        <ErrorState message="We couldn't load your place. Check your connection and try again." onRetry={refresh} />
      ),
    );
  }

  // The server leaves out the groups that don't apply to this viewer; a
  // link or bookmark to one gets a straight answer, not empty cards.
  if (hidden.includes(section) && intelligence.viewer) {
    const copy = notForViewer(meta.group, intelligence.viewer.role);
    return titled(
      <EmptyState
        icon={MapPinned}
        title={copy.title}
        description={copy.description}
        actionLabel="Back to your Place"
        headingLevel={2}
        onAction={back}
      />,
    );
  }

  const residentName = me.data?.name || me.data?.firstName || '';
  // The claimed address's public view keeps its household parts out: no `homeId` for the sections below.
  // Keyed by home, so nothing typed for one home stays on the page of another.
  const props = { intelligence, homeId };
  return page(
    <PlaceRefreshContext.Provider value={placeRefresh}>
      <Suspense key={shownHomeId ?? ''} fallback={skeleton(detailAddress(intelligence.place))}>
        {meta.group === 'today' && <TodayDetail {...props} todayShowsThisHome={!!homeId && homeId === primaryId} />}
        {meta.group === 'your_home' && <YourHomeDetail {...props} />}
        {meta.group === 'risk_readiness' && <RiskDetail {...props} />}
        {meta.group === 'your_block' && <BlockDetail {...props} />}
        {meta.group === 'money_signals' && <MoneyDetail {...props} />}
        {meta.group === 'civic' && <CivicDetail intelligence={intelligence} />}
        {meta.group === 'identity' && <IdentityDetail {...props} residentName={residentName} />}
      </Suspense>
    </PlaceRefreshContext.Provider>,
  );
}
