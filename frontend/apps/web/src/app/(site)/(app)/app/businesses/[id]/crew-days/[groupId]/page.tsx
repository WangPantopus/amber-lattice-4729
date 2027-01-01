'use client';

import { useEffect } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { getAuthToken } from '@pantopus/api';
import CrewDayView from '@/components/dispatch/help/CrewDay';
import { useHydrated } from '@/hooks/useHydrated';

// A Crew Day for the crew (Track A 2B): its day, its homes, the weather move. Private: no index, no cache.
export default function CrewDayPage() {
  const router = useRouter();
  const { id, groupId } = useParams<{ id: string; groupId: string }>();
  // The sign-in lives in this browser: read only after hydration, so the server's HTML and the first render agree.
  const hydrated = useHydrated();
  const signedIn = hydrated && Boolean(getAuthToken());
  useEffect(() => {
    if (hydrated && !signedIn) router.push(`/login?redirectTo=${encodeURIComponent(`/app/businesses/${id}/crew-days/${groupId}`)}`);
  }, [router, hydrated, signedIn, id, groupId]);
  if (!signedIn || !id || !groupId) return null;
  return <CrewDayView groupId={groupId} businessId={id} />;
}
