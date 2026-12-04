'use client';

import dynamic from 'next/dynamic';
import { useEffect, type ReactNode } from 'react';
import ErrorBoundary from '@/components/ui/ErrorBoundary';
import { MAP_PUBLIC_TOKEN } from '@/components/map/constants';
import { useReinventedOn } from './useReinventedOn';
import { useMomentLinkBack } from './momentLinks';

// Loaded only for a person whose switch is on, so today's Pulse page carries none of it.
const ReinventedPulse = dynamic(() => import('./ReinventedPulse'), { ssr: false });

/**
 * /app/feed picks its screen (Pulse, reinvented, phase 1): the one Pulse tab while `pulse_reinvented` is on for the
 * person, today's Pulse (`children`, untouched) otherwise. Off, unknown or unread, it is today's at once. `kept`: the
 * server render saw the person's kept answer (a cookie), so a person whose switch was on starts on the new Pulse.
 */
export default function PulsePick({ children, kept = false }: { children: ReactNode; kept?: boolean }) {
  // A Moment's link that came here while the switch turns out to be off goes back to today's Moments page.
  useMomentLinkBack();
  const on = useReinventedOn(true, kept);
  // The globe's own script is asked for beside the page's, not after it: it was only asked for once the page's script had
  // loaded and drawn and the map had started, one download waiting on the other. Only where the globe can be tried (a map
  // key and WebGL 2, as pulseMapEngine's `globePossible`); a failed download here is tried again by the map itself.
  useEffect(() => {
    if (on && MAP_PUBLIC_TOKEN && typeof window.WebGL2RenderingContext !== 'undefined') void import('mapbox-gl').catch(() => undefined);
  }, [on]);
  if (!on) return <>{children}</>;
  // A fault in the new Pulse (a throw while it draws, its script failing to load after a release) shows today's Pulse, and
  // is reported, instead of the whole app giving way to its error page.
  return (
    <ErrorBoundary fallback={<>{children}</>}>
      <ReinventedPulse />
    </ErrorBoundary>
  );
}
