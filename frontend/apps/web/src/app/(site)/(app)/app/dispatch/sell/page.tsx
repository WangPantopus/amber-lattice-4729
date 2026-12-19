'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { getAuthToken } from '@pantopus/api';
import SellItem from '@/components/dispatch/goods/SellItem';

// "Snap & Forget" (Track A 2C): sell, lend, rent out or give away something, shown privately to people near you who
// are looking for it. Never a public listing: no index, no cache (next.config.js headers for /app/dispatch).
export default function SellPage() {
  const router = useRouter();
  const signedIn = Boolean(getAuthToken());
  useEffect(() => { if (!signedIn) router.push('/login?redirectTo=%2Fapp%2Fdispatch%2Fsell'); }, [router, signedIn]);
  if (!signedIn) return null;
  return <SellItem />;
}
