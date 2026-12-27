// ============================================================
// PlaceDashboard — the authed container for /app/place.
//
// Reads the home to show and its PlaceIntelligence (usePlace) and hands
// them to the presentational view. Owns the page states: shimmer
// skeleton (loading), error (retry), a claim in review, saved addresses,
// and no place yet. Responsive single column, mobile-web first with a
// comfortable desktop max-width.
// ============================================================

'use client';

import { useContext, useEffect, useMemo, useRef, useState } from 'react';
import DocumentInReviewNote from '@/components/homes/DocumentInReviewNote';
import dynamic from 'next/dynamic';
import { useRouter } from 'next/navigation';
import { chatFromHere } from '@/lib/chatReturn';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import * as api from '@pantopus/api';
import type { PlaceSwitcherHome } from '@/components/archetypes/place';
import { HIT_AREA, PlaceHomeContext, placeHomeQuery } from '@/components/archetypes/place';
import ErrorState from '@/components/ui/ErrorState';
import ClaimsInReview from './ClaimsInReview';
import { PICKUP_EDITOR_HASH } from './detail/pickupSaved';
import PlaceDashboardView from './PlaceDashboardView';
import VerifiedNeighborsGroup from './VerifiedNeighborsGroup';
import PlaceDashboardSkeleton from './PlaceDashboardSkeleton';
import PlaceShell from './PlaceShell';
import { queryKeys } from '@/lib/query-keys';
import SetupBanner from '@/components/hub/SetupBanner';
import GuidanceScreen from '@/components/guidance/GuidanceScreen';
import { useVerifyOptions } from './fastVerify/useVerifyOptions';
import AskPlaceRow from './AskPlaceRow';
import { keepPlace, usePlace } from './usePlace';
import { warmPlacePages } from './detail/sectionViews';

// Only an account without a home shows its saved addresses here, and they bring the address
// preview from the start funnel with them: loaded on demand, so a home's dashboard leaves both
// out of its first scripts. The download starts as soon as the account turns out to have no home.
const SavedPlaceContext = dynamic(() => import('./SavedPlaceContext'), {
  ssr: false,
  loading: () => <p role="status">Loading your saved places…</p>,
});

// Comfortable reading column on mobile; at lg+ the shared PlaceShell
// adds the persistent section rail beside a wider content column.
function Shell({ hidden, unsure, children }: { hidden?: string[]; unsure?: string[]; children: React.ReactNode }) {
  return (
    <PlaceShell active="overview" hidden={hidden} unsure={unsure}>
      <div className="px-4 sm:px-5 py-5 sm:py-6">{children}</div>
    </PlaceShell>
  );
}

export default function PlaceDashboard({ openVerify = false }: {
  /** `?verify=1` (Add Home in two steps, the setup checklist): open the verify sheet once the place is shown. */
  openVerify?: boolean;
} = {}) {
  const router = useRouter();
  const queryClient = useQueryClient();
  // The place the dashboard is showing — null until the resident picks
  // one in the switcher, then it overrides the primary home. The pick is
  // kept in the URL as ?home= so the section pages, Pulse and the rail
  // follow it; the URL is the source of truth once it catches up.
  const switchedHome = useContext(PlaceHomeContext);
  const [pickedHomeId, setPickedHomeId] = useState<string | null>(null);
  useEffect(() => { setPickedHomeId(null); }, [switchedHome]);

  const place = usePlace({ picked: pickedHomeId });
  const { authed, mounted, homeQuery, homesQuery, homes, noHome, claims, claim, claimsQuery, homeId, shownHomeId, shownHome,
    linkHomeId, primaryId, privateSetup, intelligence, kept, reading, hidden } = place;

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
  // It leads the page when it is known by the time the place is first drawn. One that comes later ends the page on this
  // visit: at the top it would push down what the person is already reading.
  const checklistInTime = useRef<boolean | null>(null);
  if (kept && checklistInTime.current === null) checklistInTime.current = hubQuery.data !== undefined;

  // Fetched alongside the claims, so the no-home view does not wait for its script afterwards.
  useEffect(() => { if (noHome) void import('./SavedPlaceContext'); }, [noHome]);
  // The pages a card opens, once this one is drawn.
  useEffect(() => (kept ? warmPlacePages(router) : undefined), [kept, router]);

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
      (homesQuery.data?.homes ?? []).filter(h => h.has_home_access === true).map((h) => {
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
    [homesQuery.data, fastVerifiedHomeId],
  );

  // ── States ───────────────────────────────────────────────
  // Coming back to Place shows what this tab already loaded in the first frame; the skeleton is
  // only for nothing at all (a fresh page load starts with an empty cache, like the server).
  const loading = <Shell hidden={hidden} unsure={place.unsure}><PlaceDashboardSkeleton /></Shell>;
  if (!kept && (!mounted || !authed)) return loading;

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
  if (noHome && (!claim || !kept)) {
    if (homesQuery.isPending || claimsQuery.isPending || (claim && reading)) return loading;
    return (
      <Shell>
        <div className="space-y-4">
          {claims.length > 0 ? <ClaimsInReview claims={claims} /> : null}
          <SavedPlaceContext claimInReview={claims.length > 0} />
        </div>
      </Shell>
    );
  }

  if (!kept && (homeQuery.isPending || reading)) return loading;

  if (!intelligence) {
    return (
      <Shell>
        {place.denied ? (
          <ErrorState title="This place isn't available" message="You don't have permission to view this place." />
        ) : (
          <ErrorState message="We couldn't load your place. Check your connection and try again." onRetry={place.refresh} />
        )}
      </Shell>
    );
  }

  // Guidance cards: a home set up and not verified shows “Verify address”; someone whose every home came by a
  // household invitation never typed an address.
  const invited = homes.length > 0 && homes.every((h) => h.occupancy?.verification_source === 'household');
  const verifiable = !claim && intelligence.tier === 'T3' && intelligence.verify_available !== false;
  // “Your home is set up” offers “Set pickup day” while the calendar still runs on a general schedule.
  const calendarSection = intelligence.groups.flatMap((g) => g.sections).find((s) => s.id === 'address_calendar');
  const needsPickupDay = calendarSection?.status === 'ready' && !!(calendarSection.data as { needs_pickup_day?: boolean } | null)?.needs_pickup_day;
  const home = !claim && shownHomeId ? {
    id: shownHomeId,
    tier: intelligence.tier,
    verified: intelligence.tier === 'T4',
    setUpAt: shownHome?.occupancy?.start_at ?? shownHome?.created_at ?? null,
    privateSetup,
    needsPickupDay,
  } : undefined;

  const verifyByMail = () => router.push(`/app/homes/${homeId}/verify-postcard?return=place`);
  // The checklist's verify step does what this home's own verify button does: the sheet for a claimed home, the
  // postcard for one that is only set up. Someone who can't verify it (a guest) has no such step.
  const checklist = setupSteps.filter((step) => step.key !== 'verify' || step.done || verifiable || intelligence.tier === 'T1');
  const onVerifyStep = intelligence.tier === 'T1' ? verifyByMail
    : () => router.replace(`/app/place?${linkHomeId ? `home=${encodeURIComponent(linkHomeId)}&` : ''}verify=1`);
  const checklistCard = !claim && checklist.length > 0 && !checklist.every((s) => s.done)
    ? <div className="mb-4"><SetupBanner steps={checklist} onVerify={onVerifyStep} /></div> : null;
  // Your main home's Today is the Today tab (one Today, 2026-12-03); another home's stays on Place.
  const openSection = (slug: string) => router.push(slug === 'today' && !linkHomeId ? '/app/today' : `/app/place/${slug}${placeHomeQuery(linkHomeId)}`);

  return (
    <Shell hidden={hidden}>
      <GuidanceScreen name="place" facts={{ verifiable, invited, home }} />
      {/* Hub absorption (Phase 1 follow-up): the setup checklist lives on the
          place page now, in wedge order (claim → verify → profile). A claim in
          review has its own status instead. */}
      {!claim && shownHomeId ? <DocumentInReviewNote homeId={shownHomeId} className="mb-4" /> : null}
      {checklistInTime.current ? checklistCard : null}
      <div className="mb-4"><button className={`text-sm text-primary-700 dark:text-primary-300 ${HIT_AREA.text}`} onClick={() => router.push('/app/place?savedPlace=all')}>Saved address previews</button></div>
      <PlaceDashboardView
        intelligence={intelligence}
        homeId={shownHomeId as string}
        linkHomeId={linkHomeId}
        claim={claim}
        onOpenClaimStatus={() => router.push('/app/homes')}
        onOpenSection={openSection}
        onSetPickupDay={() => router.push(`${linkHomeId ? `/app/place/today${placeHomeQuery(linkHomeId)}` : '/app/today'}${PICKUP_EDITOR_HASH}`)}
        // Pulse is a household's: a private setup's hero opens its Today, as a claimed address's does.
        onOpenPulse={claim || privateSetup ? () => openSection('today') : () => router.push(`/app/place/pulse${placeHomeQuery(linkHomeId)}`)}
        onRetry={place.refresh}
        retrying={place.refreshing}
        switchHomes={switchHomes}
        activeHomeId={shownHomeId}
        moveInDate={intelligence.move_in_date ?? null}
        defaultHomeId={primaryId}
        onMakeDefaultHome={async (id) => {
          await api.homes.setDefaultHome(id);
          keepPlace(null);
          await Promise.all([queryKeys.placeMyHomes(), queryKeys.placePrimaryHome()].map((queryKey) => queryClient.invalidateQueries({ queryKey })));
          router.replace('/app/place');
        }}
        onSwitchHome={(id) => {
          setPickedHomeId(id);
          keepPlace(id === primaryId ? null : id);
          router.replace(`/app/place${placeHomeQuery(id === primaryId ? null : id)}`);
        }}
        onAddPlace={() => router.push('/app/homes/new')}
        onVerifyByMail={verifyByMail}
        neighbors={<VerifiedNeighborsGroup messages={intelligence.tier === 'T4'} homeId={linkHomeId} />}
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
            onOpen={() => router.push(chatFromHere(`/app/chat/ai-assistant?surface=place&home_id=${encodeURIComponent(home.id)}`))}
          />
        </div>
      ) : null}
      {checklistInTime.current ? null : checklistCard}
    </Shell>
  );
}
