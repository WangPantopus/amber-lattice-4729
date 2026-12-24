'use client';

// The simpler Today (founder, 2026-12-24) behind one switch, `taken_care_of`: the Ask bar, one thing at a time in
// "Needs you", and the pages Taken care of and What Pantopus remembers. It is read as `pulse_reinvented` is: from the
// server, again when the window gets focus and once a minute. Off is the website as it was.

import { useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import { featureFlags, getAuthToken } from '@pantopus/api';
import { useMe } from '@/lib/me';
import { useHydrated } from '@/hooks/useHydrated';

export const TAKEN_CARE_OF_PATH = '/app/taken-care-of';
export const NEEDS_YOU_PATH = '/app/today/needs-you';
export const MEMORY_PATH = '/app/settings/memory';

/** The account the switch was last on for, on this device: its Today starts on the new screen instead of changing to it. */
export const TAKEN_CARE_OF_KEPT = 'pantopus.takenCareOf';

function keptFor(): string | null {
  try {
    return localStorage.getItem(TAKEN_CARE_OF_KEPT);
  } catch {
    return null;
  }
}

/** Whether the switch is on, for code outside rendering (which notices to show): the last answer on this device. */
export const takenCareOfOn = (): boolean => typeof window !== 'undefined' && !!keptFor();

/** `on`: whether to draw the new screens. `known`: the server has answered (or can't), so `on` is final. */
export function useTakenCareOf(enabled = true): { on: boolean; known: boolean } {
  const hydrated = useHydrated();
  const account = useMe({ enabled: enabled && hydrated && !!getAuthToken() }).data?.id ?? null;
  const flag = useQuery({
    queryKey: ['featureFlag', 'taken_care_of'],
    queryFn: () => featureFlags.getFeatureFlag('taken_care_of'),
    enabled: enabled && hydrated && !!getAuthToken(),
    staleTime: 60_000,
    refetchOnWindowFocus: true,
    refetchInterval: 60_000,
    retry: false,
  });
  const answer = flag.data ? flag.data.enabled === true : undefined;
  useEffect(() => {
    if (!account || answer === undefined) return;
    try {
      if (answer) localStorage.setItem(TAKEN_CARE_OF_KEPT, account);
      else localStorage.removeItem(TAKEN_CARE_OF_KEPT);
    } catch {
      // Storage refused (a private window): the server's answer still decides each time.
    }
  }, [account, answer]);
  if (!enabled || !hydrated) return { on: false, known: false };
  if (answer !== undefined) return { on: answer, known: true };
  const kept = keptFor();
  return { on: !!kept && (!account || kept === account), known: flag.isError };
}
