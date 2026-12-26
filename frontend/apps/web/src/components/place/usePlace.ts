'use client';

// The home a Place page shows, and what the server says about it. The overview, the section pages and Pulse all ask
// here, so they agree on which home it is and what this viewer may see.
//
//   home      the switcher's pick, else `?home=` (PlaceHomeContext), else the primary home, else the person's own
//             private setup (public readings only until they share a household)
//   no home   the first claim in review: its address's public view (the server's, for an open claim)

import { useContext, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import * as api from '@pantopus/api';
import { getAuthToken } from '@pantopus/api';
import { PlaceHomeContext } from '@/components/archetypes/place';
import { useHydrated } from '@/hooks/useHydrated';
import { queryKeys } from '@/lib/query-keys';
import { usePrimaryHome } from '@/lib/primaryHome';
import { claimsInReview, myClaimsQuery, myHomesQuery } from '@/lib/myHomes';
import { PLACE_FRESH_MS, gatedStaleTime, placeCopyGate, useAfterRecheck } from '@/lib/householdCopy';
import { placeSlugsNotForViewer } from './detail/sections';

const GUEST_ROLES = new Set(['guest', 'service_provider']);

const KEPT_PLACE = 'pantopus.place.home';

function keptPlace(): string | null {
  try { return localStorage.getItem(KEPT_PLACE); } catch { return null; }
}

/** The home picked in the switcher, kept on this device; null goes back to the default one. */
export function keepPlace(homeId: string | null) {
  try {
    if (homeId) localStorage.setItem(KEPT_PLACE, homeId);
    else localStorage.removeItem(KEPT_PLACE);
  } catch { /* the pick then lasts for this page only */ }
}

export function usePlace({ enabled = true, picked = null }: {
  /** False asks for nothing (an address that names no Place page). */
  enabled?: boolean;
  /** The home just picked in the switcher, until the address says it too. */
  picked?: string | null;
} = {}) {
  const router = useRouter();
  const switchedHome = useContext(PlaceHomeContext);
  const mounted = useHydrated();

  // The proxy guards /app/* too; this is the browser's own check.
  const signedIn = mounted && !!getAuthToken();
  useEffect(() => {
    if (mounted && !getAuthToken()) {
      router.replace(`/login?redirectTo=${encodeURIComponent(window.location.pathname + window.location.search)}`);
    }
  }, [mounted, router]);
  const authed = signedIn && enabled;

  // The primary home is read from the same list, so both cost one request.
  const homeQuery = usePrimaryHome({ enabled: authed });
  const homesQuery = useQuery({ ...myHomesQuery(), enabled: authed });
  const homes = homesQuery.data?.homes ?? [];
  const primaryId = homeQuery.data?.home?.id ?? null;
  const privateSetupId = homes.find((home) => home.access_kind === 'private_setup')?.id ?? null;
  // Picked in the switcher earlier, also on another visit: Place stays on it until another is picked.
  const pickedBefore = mounted ? keptPlace() : null;
  const keptId = homes.find((home) => home.id === pickedBefore && home.has_home_access === true)?.id ?? null;
  const homeId = picked ?? switchedHome ?? keptId ?? primaryId ?? privateSetupId;

  // Your claims count only once the homes list says there is no home to open.
  const noHome = homeQuery.isSuccess && !homeId;
  const claimsQuery = useQuery({ ...myClaimsQuery(), enabled: authed && noHome && homesQuery.isFetched });
  const claims = claimsInReview(claimsQuery.data);
  const claim = noHome ? claims[0] ?? null : null;
  const shownHomeId = homeId ?? claim?.home_id ?? null;
  const shownHome = homes.find((home) => home.id === shownHomeId) ?? null;

  const showsCopy = placeCopyGate(shownHome ?? undefined);
  const intelQuery = useQuery({
    queryKey: shownHomeId ? queryKeys.placeIntelligence(shownHomeId) : ['place', 'intelligence', 'none'],
    queryFn: () => api.place.getPlaceIntelligence(shownHomeId as string),
    enabled: authed && !!shownHomeId,
    staleTime: gatedStaleTime(PLACE_FRESH_MS, showsCopy),
  });
  // A guest's or service provider's copy shows only once the re-check answers (decision 3).
  const { data: intelligence, waiting } = useAfterRecheck(intelQuery, showsCopy);

  const privateSetup = shownHome?.access_kind === 'private_setup';
  // What the section rail leaves out. Before the place answers, the homes list already says who is a guest.
  const hidden = [
    ...(intelligence ? placeSlugsNotForViewer(intelligence)
      : GUEST_ROLES.has(shownHome?.role_base ?? '') ? ['your-home', 'money'] : []),
    // Pulse is a household's; a private setup has its Today.
    ...(privateSetup ? ['pulse'] : []),
    // Your main home's Today is the Today tab, also while the address names that home.
    ...(switchedHome && switchedHome === primaryId ? ['today'] : []),
  ];

  return {
    mounted,
    authed,
    homeQuery,
    homesQuery,
    homes,
    primaryId,
    /** The home to open; null with none, or while a claim's address stands in for it. */
    homeId,
    /** The home for links from here: null when it is the primary one, which needs no `?home=`. */
    linkHomeId: homeId !== primaryId ? homeId : null,
    noHome,
    claimsQuery,
    claims,
    claim,
    /** The home the readings are about: `homeId`, else the claimed one. */
    shownHomeId,
    shownHome,
    privateSetup,
    intelQuery,
    intelligence,
    /** Something this tab may show at once; loading and errors are for when there is nothing. */
    kept: intelligence !== undefined,
    /** Its first answer, or the re-check a guest's copy waits for, is still on its way. */
    reading: intelQuery.isPending || waiting,
    /** This account can't see the place: a retry can't change it. */
    denied: (intelQuery.error as { statusCode?: number } | null)?.statusCode === 403,
    refresh: () => { void intelQuery.refetch(); },
    refreshing: intelQuery.isFetching,
    hidden,
    /** The rail's entries that aren't known yet to be for this viewer. */
    unsure: !intelligence && !shownHome && !noHome && !intelQuery.isError ? ['your-home', 'money'] : [],
  };
}
