'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { getAuthToken } from '@pantopus/api';
import WaysICanHelp from '@/components/dispatch/help/WaysICanHelp';
import { useHydrated } from '@/hooks/useHydrated';

// "Ways I Can Help" (Track A 2B): the person's own, private helper settings. Never indexed (an /app page).
export default function WaysICanHelpPage() {
  const router = useRouter();
  // The sign-in lives in this browser: read only after hydration, so the server's HTML and the first render agree.
  const hydrated = useHydrated();
  const signedIn = hydrated && Boolean(getAuthToken());
  useEffect(() => { if (hydrated && !signedIn) router.push('/login?redirectTo=%2Fapp%2Fsettings%2Fways-i-can-help'); }, [router, hydrated, signedIn]);
  if (!signedIn) return null;
  return <WaysICanHelp />;
}
