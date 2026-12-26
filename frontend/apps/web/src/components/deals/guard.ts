'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { getAuthToken } from '@pantopus/api';
import { useHydrated } from '@/hooks/useHydrated';

/** For a page that shows something of theirs which stays when its switch goes off, like a held card: only signing in is asked for here. */
export const ALWAYS = { on: true, known: true };
/** One of the deal agent's pages: only for a signed-in person whose switch is on. Anyone else goes to `elsewhere`. True once it may draw. */
export function useDealPage({ on, known }: { on: boolean; known: boolean }, path: string, elsewhere: string): boolean {
  const router = useRouter();
  const hydrated = useHydrated();
  const signedIn = hydrated && !!getAuthToken();
  useEffect(() => {
    if (!hydrated) return;
    if (!signedIn) router.replace(`/login?redirectTo=${encodeURIComponent(path)}`);
    else if (known && !on) router.replace(elsewhere);
  }, [hydrated, signedIn, known, on, router, path, elsewhere]);
  return signedIn && on;
}
