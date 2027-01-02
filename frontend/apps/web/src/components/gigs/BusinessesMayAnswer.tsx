'use client';

import { getAuthToken } from '@pantopus/api';
import { useHydrated } from '@/hooks/useHydrated';
import { useLocalRequestsOn } from '@/lib/localRequests';

/** Said before a person posts and on their own open task, while businesses can be shown tasks. */
export default function BusinessesMayAnswer({ className = '' }: { className?: string }) {
  const hydrated = useHydrated();
  const on = useLocalRequestsOn(hydrated && Boolean(getAuthToken()));
  if (!on) return null;
  return (
    <p data-testid="businesses-may-answer" className={`text-sm text-app-text-secondary ${className}`}>
      A few local businesses that do this work may see your task and send you a quote. They see your area, never your address.
    </p>
  );
}
