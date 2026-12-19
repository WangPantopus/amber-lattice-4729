'use client';

import { useEffect } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { getAuthToken } from '@pantopus/api';
import CrewDayView from '@/components/dispatch/help/CrewDay';

// A Crew Day for the crew (Track A 2B): its day, its homes, the weather move. Private: no index, no cache.
export default function CrewDayPage() {
  const router = useRouter();
  const { id, groupId } = useParams<{ id: string; groupId: string }>();
  const signedIn = Boolean(getAuthToken());
  useEffect(() => {
    if (!signedIn) router.push(`/login?redirectTo=${encodeURIComponent(`/app/businesses/${id}/crew-days/${groupId}`)}`);
  }, [router, signedIn, id, groupId]);
  if (!signedIn || !id || !groupId) return null;
  return <CrewDayView groupId={groupId} businessId={id} />;
}
