'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { Heart, MapPin } from 'lucide-react';
import * as api from '@pantopus/api';
import SupportTrainRow from '@/components/gig-browse/SupportTrainRow';
import { useAllowedPlace } from '@/components/reinvented/pulse/useAllowedPlace';
import EmptyState from '@/components/ui/EmptyState';
import ErrorState from '@/components/ui/ErrorState';
import { myHomesQuery, useMyHomeCenter } from '@/lib/myHomes';
import { queryKeys } from '@/lib/query-keys';
import { SUPPORT_TRAIN_FRESH_MS } from './supportTrainQueries';

/** As far as "People near you" reaches, in the words of the form that starts a train. */
const REACH_METERS = 40234;

/**
 * The trains whose organizer opened them to people near them, as on the phones. Looked for around where the person is when
 * the browser already shares it, else around their home; with neither, the browser is asked on a tap only.
 */
export default function NearbyTrains() {
  const router = useRouter();
  const homes = useQuery(myHomesQuery());
  const home = useMyHomeCenter();
  const allowed = useAllowedPlace(false);
  const [found, setFound] = useState<{ latitude: number; longitude: number } | null>(null);
  const [asking, setAsking] = useState(false);
  const [refused, setRefused] = useState(false);
  const at = found ?? allowed.here ?? (home ? { latitude: home.lat, longitude: home.lng } : null);

  const nearby = useQuery({
    queryKey: queryKeys.supportTrainsNearby(at ? `${at.latitude.toFixed(3)},${at.longitude.toFixed(3)}` : ''),
    queryFn: () => api.supportTrains.listNearbySupportTrains({ ...at!, radius_meters: REACH_METERS, limit: 50 }),
    enabled: !!at,
    staleTime: SUPPORT_TRAIN_FRESH_MS,
  });

  const useMyLocation = () => {
    if (!navigator.geolocation) { setRefused(true); return; }
    setAsking(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => { setFound({ latitude: pos.coords.latitude, longitude: pos.coords.longitude }); setAsking(false); setRefused(false); },
      () => { setAsking(false); setRefused(true); },
      { maximumAge: 5 * 60_000, timeout: 10_000 },
    );
  };

  const spinner = (
    <div className="flex justify-center py-20">
      <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary-600" />
    </div>
  );
  if (!at) {
    // Not asked for a location while a home or a position may still be on its way.
    if (homes.isPending || allowed.coming) return spinner;
    return (
      <EmptyState
        headingLevel={2}
        icon={MapPin}
        title="Turn on location to see trains nearby"
        description={refused
          ? 'Your browser didn’t share where you are. Allow it for this site, or add your home.'
          : 'Pantopus uses your location only to find Support Trains within 25 mi of you.'}
        actionLabel={asking ? 'Finding you…' : 'Use my location'}
        onAction={useMyLocation}
      />
    );
  }
  if (nearby.isPending) return spinner;
  if (nearby.isError) return <ErrorState message="Couldn’t load trains nearby." onRetry={() => { void nearby.refetch(); }} />;
  const trains = nearby.data.support_trains;
  if (trains.length === 0) {
    return (
      <EmptyState
        headingLevel={2}
        icon={Heart}
        title="No trains nearby right now"
        description="When someone near you starts a Support Train within 25 mi, you’ll see it here."
        actionLabel="Start a Train"
        onAction={() => router.push('/app/support-trains/new')}
      />
    );
  }
  return (
    <div className="overflow-hidden rounded-xl border border-app-border bg-app-surface">
      {trains.map((train) => <SupportTrainRow key={train.support_train_id} train={train} />)}
    </div>
  );
}
