'use client';

import { useEffect } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { getAuthToken } from '@pantopus/api';
import DispatchView from '@/components/dispatch/DispatchView';

// A private quote request, or the job it became, for a business (Track A, Real-World Dispatch Stage 2): the area and
// the allowed facts until the business is chosen, the address only while the job is on. Private: never indexed,
// never cached (next.config.js headers).
export default function BusinessDispatchPage() {
  const router = useRouter();
  const { id, dispatchId } = useParams<{ id: string; dispatchId: string }>();
  const signedIn = Boolean(getAuthToken());
  useEffect(() => {
    if (!signedIn) router.push(`/login?redirectTo=${encodeURIComponent(`/app/businesses/${id}/dispatch/${dispatchId}`)}`);
  }, [router, signedIn, id, dispatchId]);
  if (!signedIn || !id || !dispatchId) return null;
  return <DispatchView id={dispatchId} businessId={id} />;
}
