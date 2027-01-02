'use client';

// ============================================================
// /app/place — the address-led Place dashboard (authed). Its page
// (page.tsx) adds the first content read on the server.
//
// Thin route. Normally renders the PlaceDashboard container (which owns
// fetching, the auth gate, and the page states). When the verification
// flow returns here with `?verified=1`, it shows the B3 success reveal
// first; "Go to your place" clears the flag, refreshes the Place
// queries, and drops the resident onto the now T4-verified dashboard.
// ============================================================

import { useEffect, useRef } from 'react';
import dynamic from 'next/dynamic';
import { useRouter, useSearchParams } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import PlaceDashboard from '@/components/place/PlaceDashboard';
import PlaceDashboardSkeleton from '@/components/place/PlaceDashboardSkeleton';
import { PlaceHomeContext, placeHomeParam, placeHomeQuery } from '@/components/archetypes/place';
import { fetchMe, refreshMe, useMe } from '@/lib/me';
import { forgetWayBack, wayBack } from '@/components/verify/wayBack';
import PrerenderSuspense from '@/components/first-content/PrerenderSuspense';

// Shown once, after a verification: loaded on demand.
const VerifiedSuccess = dynamic(() => import('@/components/place/VerifiedSuccess'), {
  ssr: false,
  loading: () => <p role="status" className="sr-only">Checking your verification…</p>,
});
// Only a ?preview= or ?savedPlace= link shows a saved address, and it brings the address
// preview from the start funnel with it: loaded on demand, so the dashboard's first scripts
// leave both out.
const SavedPlaceContext = dynamic(() => import('@/components/place/SavedPlaceContext'), {
  ssr: false,
  loading: () => <p role="status">Loading your places…</p>,
});

function PlaceRoute() {
  const router = useRouter();
  const params = useSearchParams();
  const queryClient = useQueryClient();
  const justVerified = params?.get('verified') === '1';
  const me = useMe({ enabled: justVerified }).data?.id;
  /** Pressed once: a second press would find the way back forgotten. */
  const leaving = useRef(false);
  useEffect(() => { leaving.current = false; }, [justVerified]);
  const previewId = params?.get('preview');
  const savedPlaceId = params?.get('savedPlace');
  const switchedHome = placeHomeParam(params?.get('home'));

  if (justVerified) {
    return (
      <VerifiedSuccess
        homeId={switchedHome}
        onContinue={async () => {
          if (leaving.current) return;
          leaving.current = true;
          // The way back is kept under their account: whose it is has to be known first.
          const user = me ?? (await fetchMe().catch(() => null))?.id;
          // Refetch the now-verified tier (T4) before showing the dashboard,
          // and your profile, whose residency summary changed.
          queryClient.invalidateQueries({ queryKey: ['place'] });
          void refreshMe();
          // They came from something that needs a verified home: back to that.
          const back = wayBack(user);
          if (user) forgetWayBack();
          router.replace(back ?? `/app/place${placeHomeQuery(switchedHome)}`);
        }}
      />
    );
  }

  return (
    <>
      {previewId || savedPlaceId ? (
        <div className="mx-auto max-w-[760px] px-4 py-6"><SavedPlaceContext previewId={previewId ?? undefined} savedPlaceId={savedPlaceId ?? undefined} /></div>
      ) : <PlaceHomeContext.Provider value={switchedHome}><PlaceDashboard openVerify={params?.get('verify') === '1'} /></PlaceHomeContext.Provider>}
    </>
  );
}

export default function PlaceScreen() {
  return (
    <PrerenderSuspense fallback={<div className="mx-auto w-full max-w-[640px] px-4 sm:px-5 py-5 sm:py-6"><PlaceDashboardSkeleton /></div>}>
      <PlaceRoute />
    </PrerenderSuspense>
  );
}
