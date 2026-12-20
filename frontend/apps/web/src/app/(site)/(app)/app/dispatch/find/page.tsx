'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { getAuthToken } from '@pantopus/api';
import FindItem from '@/components/dispatch/goods/FindItem';

// "Looking for something?" (Track A 2C): private matching and Demand Watch. Never indexed, never cached.
export default function FindPage() {
  const router = useRouter();
  const signedIn = Boolean(getAuthToken());
  useEffect(() => { if (!signedIn) router.push('/login?redirectTo=%2Fapp%2Fdispatch%2Ffind'); }, [router, signedIn]);
  if (!signedIn) return null;
  return <FindItem />;
}
