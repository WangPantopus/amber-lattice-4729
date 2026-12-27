'use client';

import { Suspense } from 'react';
import { useParams, useSearchParams } from 'next/navigation';
import InsightsScreen from '@/components/insights/InsightsScreen';

/** /app/insights/<path>: a person's own insights, by the address the server knows them by (/api/insights/<path>). */
function InsightsRoute() {
  const { path } = useParams<{ path: string[] }>();
  const query = useSearchParams()?.toString();
  return <InsightsScreen path={`${path.map(encodeURIComponent).join('/')}${query ? `?${query}` : ''}`} />;
}

export default function InsightsPage() {
  return <Suspense><InsightsRoute /></Suspense>;
}
