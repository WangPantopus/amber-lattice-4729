'use client';

import { useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import { featureFlags, getAuthToken } from '@pantopus/api';
import { useMe } from '@/lib/me';
import { useHydrated } from '@/hooks/useHydrated';

const KEPT = 'pantopus.businessMap.';

/**
 * The business map (founder, December 9, 2026): one server switch, `business_map` (off, chosen accounts or everyone), read
 * the way `pulse_reinvented` is (usePulseReinvented): from the server, kept a minute, and again when the window gets focus.
 * Anything but a clear `true` (not read yet, an error, an older server) is off, and off is today's Discover exactly.
 */
export function useBusinessMapFlag(enabled = true) {
  return useQuery({
    queryKey: ['featureFlag', 'business_map'],
    queryFn: () => featureFlags.getFeatureFlag('business_map'),
    enabled: enabled && typeof window !== 'undefined' && !!getAuthToken(),
    staleTime: 60_000,
    refetchOnWindowFocus: true,
    retry: false,
  });
}

/**
 * Whether the business map is on for this person: the server's answer when there is one; until then the account's last
 * answer kept on this device, so a person whose switch is on doesn't see today's Discover flash first. Someone with no kept
 * answer (everyone whose switch is off) gets `false` at once: today's screens never wait on this read.
 */
export function useBusinessMapOn(enabled = true): boolean {
  const account = useMe().data?.id ?? null;
  const flag = useBusinessMapFlag(enabled);
  const hydrated = useHydrated();
  const known = flag.data ? flag.data.enabled === true : undefined;
  useEffect(() => {
    if (!account || known === undefined) return;
    try {
      if (known) localStorage.setItem(KEPT + account, '1');
      else localStorage.removeItem(KEPT + account);
    } catch {
      // Storage refused (a private window): the server's answer still decides each time.
    }
  }, [account, known]);
  if (known !== undefined) return known;
  if (!hydrated || !account) return false;
  try {
    return localStorage.getItem(KEPT + account) === '1';
  } catch {
    return false;
  }
}

/** `/app/discover` opens the map, not the list: asked for by name (`view=map`), or with no words, no scope (the top bar's search) and no `view=list` in the address (lib/doorway.ts). */
export function opensBusinessMap(pathname: string, params: { get(name: string): string | null }): boolean {
  if (pathname !== '/app/discover') return false;
  const view = params.get('view');
  if (view === 'map' || view === 'list') return view === 'map';
  const scope = params.get('scope');
  return !params.get('q')?.trim() && (!scope || scope === 'businesses');
}
