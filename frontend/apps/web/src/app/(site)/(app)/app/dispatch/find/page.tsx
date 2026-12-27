'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { getAuthToken } from '@pantopus/api';
import FindItem from '@/components/dispatch/goods/FindItem';
import { useHydrated } from '@/hooks/useHydrated';

// "Looking for something?" (Track A 2C): private matching and Demand Watch. Never indexed, never cached.
export default function FindPage() {
  const router = useRouter();
  // The sign-in lives in this browser: read only after hydration, so the server's HTML and the first render agree.
  const hydrated = useHydrated();
  const signedIn = hydrated && Boolean(getAuthToken());
  useEffect(() => { if (hydrated && !signedIn) router.push('/login?redirectTo=%2Fapp%2Fdispatch%2Ffind'); }, [router, hydrated, signedIn]);
  if (!signedIn) return null;
  return <FindItem />;
}
