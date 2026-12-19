'use client';

import { Suspense, useEffect } from 'react';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import { getAuthToken } from '@pantopus/api';
import DispatchView from '@/components/dispatch/DispatchView';

// One "What do you need?" request (Track A, Real-World Dispatch Stage 2): its draft and picker, the quotes side by
// side, the job, and its close. Private: never indexed, never cached (next.config.js headers).
function DispatchPageContent() {
  const router = useRouter();
  const { id } = useParams<{ id: string }>();
  // A team member's link carries the business it acts for.
  const businessId = useSearchParams().get('business_id');
  const signedIn = Boolean(getAuthToken());
  useEffect(() => {
    if (!signedIn) router.push(`/login?redirectTo=${encodeURIComponent(`/app/dispatch/${id}`)}`);
  }, [router, signedIn, id]);
  if (!signedIn || !id) return null;
  return <DispatchView id={id} businessId={businessId} />;
}

export default function DispatchPage() { return <Suspense><DispatchPageContent /></Suspense>; }
