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

/** The same for `finding_things`. */
const FINDING_THINGS_KEPT = 'pantopus.findingThings';

function keptFor(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

/** Whether the switch is on, for code outside rendering (which notices to show): the last answer on this device. */
export const takenCareOfOn = (): boolean => typeof window !== 'undefined' && !!keptFor(TAKEN_CARE_OF_KEPT);
/** Both switches (contract 11, section 3): finding things shows only inside the simpler Today. */
export const findingThingsOn = (): boolean => takenCareOfOn() && !!keptFor(FINDING_THINGS_KEPT);

function useKeptSwitch(name: string, key: string, enabled: boolean): { on: boolean; known: boolean } {
  const hydrated = useHydrated();
  const account = useMe({ enabled: enabled && hydrated && !!getAuthToken() }).data?.id ?? null;
  const flag = useQuery({
    queryKey: ['featureFlag', name],
    queryFn: () => featureFlags.getFeatureFlag(name),
    enabled: enabled && hydrated && !!getAuthToken(),
    staleTime: 60_000,
    refetchOnWindowFocus: true,
    refetchInterval: 60_000,
    retry: false,
  });
  const answer = flag.data ? flag.data.enabled === true : undefined;
  useEffect(() => {
    if (!enabled || !account || answer === undefined) return;
    try {
      if (answer) localStorage.setItem(key, account);
      else localStorage.removeItem(key);
    } catch {
      // Storage refused (a private window): the server's answer still decides each time.
    }
  }, [enabled, account, answer, key]);
  if (!enabled || !hydrated) return { on: false, known: false };
  if (answer !== undefined) return { on: answer, known: true };
  const kept = keptFor(key);
  return { on: !!kept && (!account || kept === account), known: flag.isError };
}

/** `on`: whether to draw the new screens. `known`: the server has answered (or can't), so `on` is final. */
export const useTakenCareOf = (enabled = true): { on: boolean; known: boolean } => useKeptSwitch('taken_care_of', TAKEN_CARE_OF_KEPT, enabled);

/** Finding things (`finding_things`), read only while the simpler Today is on: with that off, nothing more is asked. */
export function useFindingThings(enabled = true): { on: boolean; known: boolean } {
  const simpler = useTakenCareOf(enabled);
  const finding = useKeptSwitch('finding_things', FINDING_THINGS_KEPT, enabled && simpler.on);
  return simpler.on ? finding : { on: false, known: simpler.known };
}
