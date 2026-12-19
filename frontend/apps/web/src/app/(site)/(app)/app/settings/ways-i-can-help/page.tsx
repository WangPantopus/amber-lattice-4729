'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { getAuthToken } from '@pantopus/api';
import WaysICanHelp from '@/components/dispatch/help/WaysICanHelp';

// "Ways I Can Help" (Track A 2B): the person's own, private helper settings. Never indexed (an /app page).
export default function WaysICanHelpPage() {
  const router = useRouter();
  const signedIn = Boolean(getAuthToken());
  useEffect(() => { if (!signedIn) router.push('/login?redirectTo=%2Fapp%2Fsettings%2Fways-i-can-help'); }, [router, signedIn]);
  if (!signedIn) return null;
  return <WaysICanHelp />;
}
