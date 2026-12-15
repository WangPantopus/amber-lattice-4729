'use client';

// The directory's map: the business map's own map (components/businessMap/BusinessMapView) with only the businesses on
// Pantopus that customers come to. Nothing here is an unclaimed listing, and a home-based business is never on it: the
// server sends neither (GET /api/public/businesses/map).

import '@/components/reinvented/pulse/pulse.css';
import '@/components/businessMap/businessMap.css';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useMemo, useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { BadgeCheck, X } from 'lucide-react';
import * as api from '@pantopus/api';
import type { MapBusinessMarker, publicBusinesses } from '@pantopus/api';
import type { MapState } from '@/components/businessMap/BusinessMapView';
import { formatCategoryLabel } from '@/lib/site/business';
import { fromDirectory } from './ExploreCard';

const BusinessMapView = dynamic(() => import('@/components/businessMap/BusinessMapView'), { ssr: false, loading: () => <div className="rp-map" /> });

// The middle of the country, when no business listed beside the map has a point.
const COUNTRY = { center: { latitude: 39.5, longitude: -98.35 }, zoom: 4 };
const NO_LISTINGS = { listings: [], cells: [], chosen: null };
const round = (n: number) => Math.round(n * 1e4) / 1e4;

/** Where the map opens: around the businesses in the list, or around most of them when they are states apart. */
function startFor(listed: { latitude: number; longitude: number }[]) {
  if (listed.length === 0) return COUNTRY;
  const groups = listed.map((p) => listed.filter((other) => Math.abs(other.latitude - p.latitude) < 0.75 && Math.abs(other.longitude - p.longitude) < 1));
  const points = groups.reduce((most, group) => (group.length > most.length ? group : most));
  const lats = points.map((p) => p.latitude), lngs = points.map((p) => p.longitude);
  const [south, north, west, east] = [Math.min(...lats), Math.max(...lats), Math.min(...lngs), Math.max(...lngs)];
  const span = Math.max(north - south, (east - west) / 1.4, 0.02);
  return {
    center: { latitude: (south + north) / 2, longitude: (west + east) / 2 },
    zoom: Math.min(14, Math.floor(Math.log2(360 / span)) - 1),
  };
}

export default function ExploreMap({ points, category, openNow, areaHref }: {
  points: { latitude: number; longitude: number }[];
  category: string;
  openNow: boolean;
  /** The list for the area in view: this address, then the box. */
  areaHref: string;
}) {
  const [start] = useState(() => startFor(points));
  const [view, setView] = useState<MapState | null>(null);
  const [chosen, setChosen] = useState<string | null>(null);
  const box = view && ([round(view.box.south), round(view.box.west), round(view.box.north), round(view.box.east)] as publicBusinesses.DirectoryBox);
  // The server takes a box up to about a state across.
  const tooFar = !box || box[2] - box[0] > 12 || box[3] - box[1] > 20;
  const read = useQuery({
    queryKey: ['public-directory-map', box?.join(','), category, openNow],
    queryFn: () => api.publicBusinesses.getMap({ bbox: box!, category: category || undefined, open_now: openNow }),
    enabled: !tooFar,
    placeholderData: keepPreviousData,
    staleTime: 60_000,
    retry: false,
  });
  const pins = useMemo(() => (tooFar ? [] : read.data?.pins || []), [tooFar, read.data]);
  const markers = useMemo<MapBusinessMarker[]>(() => pins.map((pin) => ({
    business_user_id: pin.username, username: pin.username, name: pin.name, latitude: pin.latitude, longitude: pin.longitude,
    categories: pin.category ? [pin.category] : [], average_rating: pin.average_rating, review_count: pin.review_count, completed_gigs: 0,
    is_open_now: pin.is_open_now, is_new_business: false, pin_tier: 'medium', verified: pin.verified,
  })), [pins]);
  const shown = pins.find((pin) => pin.username === chosen);

  return (
    <div className="rp-board bm-board !absolute inset-0" data-testid="explore-map">
      <BusinessMapView start={start} markers={markers} layer={NO_LISTINGS} chosenBusiness={chosen} gather={false} flyTo={null} layoutKey="explore"
        onState={setView} onPickListing={() => {}} onPickBusiness={(marker) => setChosen(marker.business_user_id)} />
      <div className="pointer-events-none absolute inset-x-0 top-3 z-[500] flex justify-center px-3">
        {view && tooFar ? <p className="m-0 rounded-full bg-app-surface px-4 py-2 text-sm font-medium text-app-text shadow">Zoom in to see businesses</p>
          : read.isError ? (
            <button type="button" onClick={() => void read.refetch()} className="pointer-events-auto rounded-full bg-app-surface px-4 py-2 text-sm font-semibold text-app-text shadow">Couldn&apos;t load the map. Try again</button>
          ) : box && !tooFar ? (
            <Link href={`${areaHref}${areaHref.includes('?') ? '&' : '?'}area=${box.join(',')}`} prefetch={false} scroll={false}
              className="pointer-events-auto rounded-full bg-app-surface px-4 py-2 text-sm font-semibold text-violet-700 shadow hover:bg-app-hover">List this area</Link>
          ) : null}
      </div>
      {shown && (
        <div className="absolute inset-x-3 bottom-6 z-[500] rounded-2xl border border-app-border bg-app-surface p-4 shadow-lg" role="dialog" aria-label={shown.name} data-testid="explore-pin-card">
          <button type="button" onClick={() => setChosen(null)} aria-label="Close" className="absolute right-2 top-2 rounded p-1.5 text-app-text-secondary hover:bg-app-hover"><X className="h-4 w-4" aria-hidden /></button>
          <p className="m-0 flex items-center gap-1.5 pr-8 text-base font-semibold text-app-text">
            <span className="truncate">{shown.name}</span>{shown.verified && <BadgeCheck className="h-4 w-4 shrink-0 text-blue-600" aria-label="Verified" role="img" />}
          </p>
          <p className="m-0 mt-0.5 text-sm text-app-text-secondary">
            {[shown.category && formatCategoryLabel(shown.category), shown.average_rating != null && shown.review_count > 0 && `${Number(shown.average_rating).toFixed(1)} ★ (${shown.review_count.toLocaleString('en-US')})`,
              shown.is_open_now === true ? 'Open now' : shown.is_open_now === false ? 'Closed now' : null].filter(Boolean).join(' · ')}
          </p>
          <Link href={fromDirectory(shown.username)} prefetch={false} className="mt-3 inline-flex h-9 items-center rounded-lg bg-violet-600 px-4 text-sm font-semibold text-white hover:bg-violet-700">See the page</Link>
        </div>
      )}
    </div>
  );
}
