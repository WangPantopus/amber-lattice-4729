// ============================================================
// PlaceDashboard — the authed container for /app/place.
//
// Resolves the resident's primary home, then fetches its
// PlaceIntelligence and hands it to the presentational view. Owns the
// page states: auth gate, shimmer skeleton (loading), error (retry),
// and the no-place empty state. Responsive single column, mobile-web
// first with a comfortable desktop max-width.
// ============================================================

'use client';

import { useContext, useEffect, useMemo, useState } from 'react';
import dynamic from 'next/dynamic';
import { useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import * as api from '@pantopus/api';
import { getAuthToken } from '@pantopus/api';
import { queryKeys } from '@/lib/query-keys';
import type { PlaceSwitcherHome } from '@/components/archetypes/place';
import { PlaceHomeContext, placeHomeQuery } from '@/components/archetypes/place';
import ErrorState from '@/components/ui/ErrorState';
import ClaimsInReview from './ClaimsInReview';
import { placeSlugsNotForViewer } from './detail/sections';
import PlaceDashboardView from './PlaceDashboardView';
import VerifiedNeighborsGroup from './VerifiedNeighborsGroup';
import PlaceDashboardSkeleton from './PlaceDashboardSkeleton';
import PlaceShell from './PlaceShell';
import SetupBanner from '@/components/hub/SetupBanner';
import GuidanceScreen from '@/components/guidance/GuidanceScreen';
import { usePrimaryHome } from '@/lib/primaryHome';
import { claimsInReview, myClaimsQuery, myHomesQuery as sharedMyHomesQuery } from '@/lib/myHomes';
import { PLACE_FRESH_MS, gatedStaleTime, placeCopyGate, useAfterRecheck } from '@/lib/householdCopy';
import { useVerifyOptions } from './fastVerify/useVerifyOptions';
import AskPlaceRow from './AskPlaceRow';


// Only an account without a home shows its saved addresses here, and they bring the address
// preview from the start funnel with them: loaded on demand, so a home's dashboard leaves both
// out of its first scripts. The download starts as soon as the account turns out to have no home.
const SavedPlaceContext = dynamic(() => import('./SavedPlaceContext'), {
  ssr: false,
  loading: () => <p role="status">Loading your saved places…</p>,
});

const REDIRECT_TO = encodeURIComponent('/app/place');

// Comfortable reading column on mobile; at lg+ the shared PlaceShell
// adds the persistent section rail beside a wider content column.
function Shell({ hidden, children }: { hidden?: string[]; children: React.ReactNode }) {
  return (
    <PlaceShell active="overview" hidden={hidden}>
      <div className="px-4 sm:px-5 py-5 sm:py-6">{children}</div>
    </PlaceShell>
  );
}

export default function PlaceDashboard({ openVerify = false }: {
  /** `?verify=1` (Add Home in two steps): open the verify sheet once the place is shown. */
  openVerify?: boolean;
} = {}) {
  const router = useRouter();
  const [mounted, setMounted] = useState(false);
  // The place the dashboard is showing — null until the resident picks
  // one in the switcher, then it overrides the primary home. The pick is
  // kept in the URL as ?home= so the section pages, Pulse and the rail
  // follow it; the URL is the source of truth once it catches up.
  const switchedHome = useContext(PlaceHomeContext);
  const [pickedHomeId, setPickedHomeId] = useState<string | null>(null);
  useEffect(() => { setPickedHomeId(null); }, [switchedHome]);
  const selectedHomeId = pickedHomeId ?? switchedHome;

  useEffect(() => {
    setMounted(true);
  }, []);

  // getAuthToken gate (middleware also guards /app/*; this is the client guard).
  useEffect(() => {
    if (mounted && !getAuthToken()) {
      router.replace(`/login?redirectTo=${REDIRECT_TO}`);
    }
  }, [mounted, router]);

  const authed = mounted && !!getAuthToken();

  // The setup checklist (Hub absorption): read from the hub payload, shown
  // above the dashboard until every step is done. Best effort — a hub
  // failure never blocks the place page.
  const hubQuery = useQuery({
    queryKey: ['hub', 'setup'],
    queryFn: () => api.hub.getHub(),
    enabled: authed,
    staleTime: 5 * 60_000,
    retry: false,
  });
  const setupSteps = hubQuery.data?.setup?.steps ?? [];

  // 1) Resolve the resident's primary home (the default place).
  const homeQuery = usePrimaryHome({ enabled: authed });

  // 1b) The resident's full list of places powers the multi-home switcher.
  // The primary-home query shares this read on current servers.
  const myHomesQuery = useQuery({ ...sharedMyHomesQuery(), enabled: authed });

  // The resident's own private setup is their place too until they share a
  // household: the server answers it with public readings only (tier T1).
  const privateSetupId = useMemo(
    () => (myHomesQuery.data?.homes ?? []).find((h) => h.access_kind === 'private_setup')?.id ?? null,
    [myHomesQuery.data],
  );

  // The active home: an explicit switch wins, then the primary home, then
  // the private setup.
  const homeId = selectedHomeId ?? homeQuery.data?.home?.id ?? privateSetupId;

  // With no Home to open, your claims in review (a claim makes a Home yours only once it's approved).
  // The first one's address shows its public view (the server's for an open claim), its status on top.
  const noHome = homeQuery.isSuccess && !homeId;
  const claimsQuery = useQuery({ ...myClaimsQuery(), enabled: authed && noHome && myHomesQuery.isFetched });
  // Fetched alongside the claims, so the no-home view does not wait for its script afterwards.
  useEffect(() => { if (noHome) void import('./SavedPlaceContext'); }, [noHome]);
  const claim = noHome ? claimsInReview(claimsQuery.data)[0] ?? null : null;
  const shownHomeId = homeId ?? claim?.home_id ?? null;
  // Links carry the place only when it isn't the primary home.
  const linkHomeId = homeId !== homeQuery.data?.home?.id ? homeId : null;

  // 2) Fetch its PlaceIntelligence (dependent on the active home id).
  // Switching homes changes the key, which re-queries the contract.
  const showsCopy = placeCopyGate(myHomesQuery.data?.homes.find((home) => home.id === shownHomeId));
  const intelQuery = useQuery({
    queryKey: shownHomeId ? queryKeys.placeIntelligence(shownHomeId) : ['place', 'intelligence', 'none'],
    queryFn: async () => api.place.getPlaceIntelligence(shownHomeId as string),
    enabled: authed && !!shownHomeId,
    staleTime: gatedStaleTime(PLACE_FRESH_MS, showsCopy),
  });
  // A guest's or service provider's copy shows only once the re-check answers (decision 3).
  const { data: intelligence, waiting: intelWaiting } = useAfterRecheck(intelQuery, showsCopy);
  // FASTVERIFY: the verify sheet's choices and the fast-check mark, for a claimed or verified place
  // of your own (null while the faster verification is off, which keeps today's sheet and group).
  // Asked beside the Place answer, not after it, so a verified place doesn't wait a round trip to know how.
  const verify = useVerifyOptions(shownHomeId, { enabled: authed && !claim });
  const verifyOptions = verify.data;

  // Places for the switcher. Verified mirrors the dashboard tier (T4):
  // an address-verified occupancy or a verified owner; everything else is
  // claimed, including household consent and an instant claim.
  const fastVerifiedHomeId = verifyOptions?.level === 'fast' ? shownHomeId : null;
  const switchHomes = useMemo<PlaceSwitcherHome[]>(
    () =>
      (myHomesQuery.data?.homes ?? []).filter(h => h.has_home_access === true).map((h) => {
        const unit = h.unit_number?.replace(/^#/, '').trim();
        const verified = (h.occupancy?.verification_status === 'verified'
          && !['household', 'claim'].includes(h.occupancy?.verification_source ?? '')) || h.ownership_status === 'verified'
          // FASTVERIFY: a claim with a standing fast check is verified, as the dashboard's tier says.
          || (h.id === fastVerifiedHomeId);
        return {
          id: h.id,
          line1: unit && h.address ? `${h.address} #${unit}` : h.address || h.name || 'Home',
          city: [h.city, h.state].filter(Boolean).join(', '),
          status: verified ? 'verified' : 'claimed',
        };
      }),
    [myHomesQuery.data, fastVerifiedHomeId],
  );

  // ── States ───────────────────────────────────────────────
  // Coming back to Place shows what this tab already loaded in the first frame; the skeleton is
  // only for nothing at all (a fresh page load starts with an empty cache, like the server).
  const kept = intelligence !== undefined;
  if (!kept && (!mounted || !authed)) {
    return <Shell><PlaceDashboardSkeleton /></Shell>;
  }

  // A failed refresh keeps the place on screen (contract §3); errors show only with nothing to show.
  if (homeQuery.isError && !kept) {
    return (
      <Shell>
        <ErrorState message="We couldn't load your place. Check your connection and try again." onRetry={() => homeQuery.refetch()} />
      </Shell>
    );
  }

  // No home yet: a claim in review's address (below), else your claims, saved addresses, or a pointer
  // to adding one (the funnel claims/verifies elsewhere). Wait for the Home list and your claims first,
  // so a private setup or a claim doesn't flash the no-home view; if the claims can't be read, the page
  // goes on without them. A claim whose address can't be read (an older server, a closed Home) keeps
  // the claim card.
  const claimWaiting = !!claim && !kept && (intelQuery.isPending || intelWaiting);
  if (noHome && (!claim || !kept)) {
    const claims = claimsInReview(claimsQuery.data);
    return (
      <Shell>
        {myHomesQuery.isPending || claimsQuery.isPending || claimWaiting ? <PlaceDashboardSkeleton /> : (
          <div className="space-y-4">
            {claims.length > 0 ? <ClaimsInReview claims={claims} /> : null}
            <SavedPlaceContext claimInReview={claims.length > 0} />
          </div>
        )}
      </Shell>
    );
  }

  if (!kept && (homeQuery.isPending || intelQuery.isPending || intelWaiting)) {
    return <Shell><PlaceDashboardSkeleton /></Shell>;
  }

  if (!intelligence) {
    // A 403 means this account can't see the place (e.g. ?home= from another
    // account): not a connection problem, and a retry can't change it.
    const denied = (intelQuery.error as { statusCode?: number } | null)?.statusCode === 403;
    return (
      <Shell>
        {denied ? (
          <ErrorState title="This place isn't available" message="You don't have permission to view this place." />
        ) : (
          <ErrorState message="We couldn't load your place. Check your connection and try again." onRetry={() => intelQuery.refetch()} />
        )}
      </Shell>
    );
  }

  // Guidance cards: a home set up and not verified shows “Verify address”; someone whose every home came by a
  // household invitation never typed an address.
  const homes = myHomesQuery.data?.homes ?? [];
  const invited = homes.length > 0 && homes.every((h) => h.occupancy?.verification_source === 'household');
  const verifiable = !claim && intelligence.tier === 'T3' && intelligence.verify_available !== false;
  const shownHome = homes.find((h) => h.id === shownHomeId);
  // “Your home is set up” offers “Set pickup day” while the calendar still runs on a general schedule.
  const calendarSection = intelligence.groups.flatMap((g) => g.sections).find((s) => s.id === 'address_calendar');
  const needsPickupDay = calendarSection?.status === 'ready' && !!(calendarSection.data as { needs_pickup_day?: boolean } | null)?.needs_pickup_day;
  const home = !claim && shownHomeId ? {
    id: shownHomeId,
    tier: intelligence.tier,
    verified: intelligence.tier === 'T4',
    setUpAt: shownHome?.occupancy?.start_at ?? shownHome?.created_at ?? null,
    privateSetup: shownHome?.access_kind === 'private_setup',
    needsPickupDay,
  } : undefined;

  return (
    <Shell hidden={placeSlugsNotForViewer(intelligence)}>
      <GuidanceScreen name="place" facts={{ verifiable, invited, home }} />
      {/* Hub absorption (Phase 1 follow-up): the setup checklist lives on the
          place page now, in wedge order (claim → verify → profile). A claim in
          review has its own status instead. */}
      {!claim && setupSteps.length > 0 && !setupSteps.every((s) => s.done) ? (
        <div className="px-4 pt-4"><SetupBanner steps={setupSteps} /></div>
      ) : null}
      <div className="mb-4"><button className="text-sm text-primary-700 dark:text-primary-300" onClick={() => router.push('/app/place?savedPlace=all')}>Saved address previews</button></div>
      <PlaceDashboardView
        intelligence={intelligence}
        homeId={shownHomeId as string}
        claim={claim}
        onOpenClaimStatus={() => router.push('/app/homes')}
        // Your main home's Today is the Today tab (one Today, 2026-12-03); another home's stays on Place.
        onOpenSection={(slug) => router.push(slug === 'today' && !linkHomeId ? '/app/today' : `/app/place/${slug}${placeHomeQuery(linkHomeId)}`)}
        onOpenPulse={() => router.push(`/app/place/pulse${placeHomeQuery(linkHomeId)}`)}
        onRetry={() => { void intelQuery.refetch(); }}
        retrying={intelQuery.isFetching}
        switchHomes={switchHomes}
        activeHomeId={shownHomeId}
        moveInDate={intelligence.move_in_date ?? null}
        onSwitchHome={(id) => {
          setPickedHomeId(id);
          router.replace(`/app/place${placeHomeQuery(id === homeQuery.data?.home?.id ? null : id)}`);
        }}
        onAddPlace={() => router.push('/app/homes/new')}
        onVerifyByMail={() => router.push(`/app/homes/${homeId}/verify-postcard?return=place`)}
        neighbors={<VerifiedNeighborsGroup />}
        verifyOptions={verifyOptions}
        verifyLoading={verify.loading}
        autoOpenVerify={openVerify && !verify.loading}
        onAutoOpened={() => router.replace(`/app/place${placeHomeQuery(switchedHome)}`)}
      />
      {/* As on the phones: the assistant about this home, at the end of the page (LOOKUPORDER SPEC 2). */}
      {home ? (
        <div className="mt-2 mb-4">
          <AskPlaceRow
            label="Ask Pantopus about your home"
            onOpen={() => router.push(`/app/chat/ai-assistant?surface=place&home_id=${encodeURIComponent(home.id)}`)}
          />
        </div>
      ) : null}
    </Shell>
  );
}
