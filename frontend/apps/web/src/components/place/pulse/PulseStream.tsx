// ============================================================
// PulseStream — the authed container for /app/place/pulse (W2.5).
//
// The feed sibling to the structured dashboard. Reads the home to show
// (usePlace), then its NeighborhoodPulse (the ranked signal stream), and
// hands it to the presentational view. The PlaceIntelligence that comes
// with the home only sharpens the header address and says who gets the
// verify nudge, so it never gates the stream (and is a warm cache hit on
// tap-through from the dashboard).
//
// Owns the page states: shimmer skeleton, error (retry), and the no-place
// empty state. Mobile-web-first single column with a comfortable desktop
// max-width.
// ============================================================

'use client';

import { useContext, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import * as api from '@pantopus/api';
import { Clock, MapPinned } from 'lucide-react';
import { queryKeys } from '@/lib/query-keys';
import ErrorState from '@/components/ui/ErrorState';
import EmptyState from '@/components/ui/EmptyState';
import { ShimmerBlock } from '@/components/ui/Shimmer';
import { DetailHeader, PlaceHomeContext, placeHomeQuery } from '@/components/archetypes/place';
import { detailAddress } from '@/components/place/detail/sections';
import PulseStreamView from './PulseStreamView';
import PlaceShell from '../PlaceShell';
import { useVerifyOptions } from '../fastVerify/useVerifyOptions';
import { usePlace } from '../usePlace';
import { claimInReviewNote } from '@/lib/myHomes';

function StreamSkeleton() {
  return (
    <div className="px-4 sm:px-5 pt-1 pb-16" role="status">
      <span className="sr-only">Loading your pulse…</span>
      <div aria-hidden="true">
      <div className="bg-app-surface border border-app-border rounded-2xl shadow-sm p-[18px] mt-1">
        <div className="flex items-center gap-3">
          <ShimmerBlock className="w-[46px] h-[46px] rounded-[14px]" />
          <div className="flex-1 flex flex-col gap-2">
            <ShimmerBlock className="h-4 w-1/3" />
            <ShimmerBlock className="h-3 w-3/4" />
          </div>
        </div>
      </div>
      <div className="h-3 w-28 mt-6 mb-2.5"><ShimmerBlock className="h-3 w-28" /></div>
      <div className="flex flex-col gap-2.5">
        {[0, 1, 2].map((i) => (
          <div key={i} className="bg-app-surface border border-app-border rounded-2xl shadow-sm p-[15px]">
            <div className="flex items-start gap-3">
              <ShimmerBlock className="w-[38px] h-[38px] rounded-[10px]" />
              <div className="flex-1 flex flex-col gap-2">
                <ShimmerBlock className="h-4 w-2/3" />
                <ShimmerBlock className="h-3 w-5/6" />
              </div>
            </div>
          </div>
        ))}
      </div>
      </div>
    </div>
  );
}

/** The page before there is a stream, also while its route loads. */
export function PulseStreamLoading({ address }: { address?: string }) {
  return (
    <>
      <DetailHeader title="Your address today" address={address} addressPending />
      <StreamSkeleton />
    </>
  );
}

export default function PulseStream() {
  const router = useRouter();
  const switchedHome = useContext(PlaceHomeContext);
  const place = usePlace();
  const { mounted, authed, homeQuery, homesQuery, claimsQuery, claim, privateSetup, intelligence } = place;

  // Pulse is a household's. A home the person only set up for themself has its readings under Today.
  const homeId = privateSetup ? null : place.homeId;
  useEffect(() => {
    if (privateSetup && place.homeId) router.replace(`/app/place/today${placeHomeQuery(place.homeId)}`);
  }, [privateSetup, place.homeId, router]);

  // The ranked signal stream (the primary content) — gates the page.
  const pulseQuery = useQuery({
    queryKey: homeId ? queryKeys.placePulse(homeId) : ['place', 'pulse', 'none'],
    queryFn: async () => api.ai.getNeighborhoodPulse(homeId as string),
    // A home named by the address waits for the homes list to say it isn't a private setup.
    enabled: authed && !!homeId && (!switchedHome || homesQuery.isFetched),
    staleTime: 60_000,
  });

  const home = homeQuery.data?.home;
  const homeAddress = !switchedHome && home ? [home.address, home.city].filter(Boolean).join(' · ') : undefined;
  const address = intelligence ? detailAddress(intelligence.place) : homeAddress;
  // Guests and service providers aren't residents, so they get no verify nudge (as on the dashboard).
  const showVerify = intelligence?.tier === 'T3' && intelligence.verify_available !== false;
  const verifyOptions = useVerifyOptions(homeId, { enabled: authed && showVerify }).data;

  const page = (children: React.ReactNode) => (
    <PlaceShell active="pulse" hidden={place.hidden} unsure={place.unsure}>{children}</PlaceShell>
  );
  const titled = (children: React.ReactNode, withAddress = false) => page(
    <>
      <DetailHeader title="Your address today" address={withAddress ? address : undefined} />
      <div className="px-4 sm:px-5">{children}</div>
    </>,
  );

  // ── States ───────────────────────────────────────────────
  // Coming back shows what this tab already loaded in the first frame; the skeleton is only for
  // nothing at all (a fresh page load starts with an empty cache, like the server).
  const kept = pulseQuery.data !== undefined;
  if (privateSetup || (!kept && (!mounted || !authed))) return page(<PulseStreamLoading />);

  // A failed refresh keeps the stream on screen (contract §3); errors show only with nothing to show.
  if (homeQuery.isError && !kept) {
    return titled(<ErrorState message="We couldn't load your pulse. Check your connection and try again." onRetry={() => homeQuery.refetch()} />);
  }

  // With no place, a claim in review says so: the claim makes the Home yours only once it's approved.
  if (place.noHome) {
    if (claimsQuery.isError) {
      return titled(<ErrorState message="We couldn't load your place. Check your connection and try again." onRetry={() => claimsQuery.refetch()} />);
    }
    if (claimsQuery.isPending) return page(<PulseStreamLoading />);
    return titled(
      claim ? (
        <EmptyState
          icon={Clock}
          {...claimInReviewNote(claim, "Your address today")}
          actionLabel="Check status"
          onAction={() => router.push('/app/homes')}
        />
      ) : (
        <EmptyState
          icon={MapPinned}
          title="You haven't added a place yet"
          description="Claim your address to see today's air, local alerts, and what's happening on your block."
          actionLabel="Add your place"
          onAction={() => router.push('/app/homes')}
        />
      ),
    );
  }

  if (!kept && (homeQuery.isPending || pulseQuery.isPending)) return page(<PulseStreamLoading address={address} />);

  if (!pulseQuery.data) {
    // A 403 means this account can't see the place: say so, without a retry.
    const denied = (pulseQuery.error as { statusCode?: number } | null)?.statusCode === 403;
    return titled(
      denied ? (
        <ErrorState title="This place isn't available" message="You don't have permission to view this place." />
      ) : (
        <ErrorState message="We couldn't load your pulse. Check your connection and try again." onRetry={() => pulseQuery.refetch()} />
      ),
      true,
    );
  }

  return page(
    <PulseStreamView
      pulse={pulseQuery.data.pulse}
      address={address}
      homeId={homeId as string}
      verifyAddress={intelligence?.place.label ?? homeAddress}
      showVerify={showVerify}
      verifyOptions={verifyOptions}
    />,
  );
}
