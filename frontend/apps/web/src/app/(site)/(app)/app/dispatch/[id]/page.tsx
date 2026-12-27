'use client';

import { Suspense, useEffect } from 'react';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import { getAuthToken } from '@pantopus/api';
import DispatchView from '@/components/dispatch/DispatchView';
import { useHydrated } from '@/hooks/useHydrated';

// One "What do you need?" request (Track A, Real-World Dispatch Stage 2): its draft and picker, the quotes side by
// side, the job, and its close. Private: never indexed, never cached (next.config.js headers).
function DispatchPageContent() {
  const router = useRouter();
  const { id } = useParams<{ id: string }>();
  // A team member's link carries the business it acts for.
  const businessId = useSearchParams().get('business_id');
  // The sign-in lives in this browser: read only after hydration, so the server's HTML and the first render agree.
  const hydrated = useHydrated();
  const signedIn = hydrated && Boolean(getAuthToken());
  useEffect(() => {
    if (!hydrated || signedIn) return;
    // Back to this same page after signing in, a team member's business included; replace keeps Back off the login page.
    const back = `/app/dispatch/${id}${businessId ? `?business_id=${encodeURIComponent(businessId)}` : ''}`;
    router.replace(`/login?redirectTo=${encodeURIComponent(back)}`);
  }, [router, hydrated, signedIn, id, businessId]);
  if (!signedIn || !id) return null;
  return <DispatchView id={id} businessId={businessId} />;
}

export default function DispatchPage() { return <Suspense><DispatchPageContent /></Suspense>; }
