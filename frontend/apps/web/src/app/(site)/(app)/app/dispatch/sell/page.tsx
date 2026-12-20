'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { getAuthToken } from '@pantopus/api';
import SellItem from '@/components/dispatch/goods/SellItem';
import { useHydrated } from '@/hooks/useHydrated';

// "Snap & Forget" (Track A 2C): sell, lend, rent out or give away something, shown privately to people near you who
// are looking for it. Never a public listing: no index, no cache (next.config.js headers for /app/dispatch).
export default function SellPage() {
  const router = useRouter();
  // The sign-in lives in this browser: read only after hydration, so the server's HTML and the first render agree.
  const hydrated = useHydrated();
  const signedIn = hydrated && Boolean(getAuthToken());
  useEffect(() => { if (hydrated && !signedIn) router.push('/login?redirectTo=%2Fapp%2Fdispatch%2Fsell'); }, [router, hydrated, signedIn]);
  if (!signedIn) return null;
  return <SellItem />;
}
