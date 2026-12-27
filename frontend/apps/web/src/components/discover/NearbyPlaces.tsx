'use client';

// "More businesses nearby" on Order, book & shop (navigation simplification, L19): while the business map is on for the
// person, the nearest places of its catalog follow the businesses on Pantopus. What one of them takes isn't known, so its
// row says "View" and opens it on the map; it never says Order, Book or Ask quote. The first 20; the map has the rest.

import Link from 'next/link';
import { Map as MapIcon } from 'lucide-react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import * as api from '@pantopus/api';
import type { BusinessMapGroup, DiscoverySearchResult, SearchListing } from '@pantopus/api';
import { groupOf } from '@/components/businessMap/groups';
import { miles as milesWords } from '@/components/businessMap/format';
import { doorwayMapHref, listingMapHref } from '@/lib/doorway';
import type { DiscoveryFilters } from './DiscoveryFilterPanel';
import type { DoorwayIntent } from './doorwayIntents';

const FIRST = 20;
const METRES_A_MILE = 1609.344;

/** The kinds of place worth showing with an intent, since only its kind is known (the same on the phones). */
const INTENT_KINDS: Record<Exclude<DoorwayIntent, 'open'>, BusinessMapGroup[]> = {
  order: ['food_drink', 'coffee', 'groceries', 'shops'],
  book: ['beauty', 'fitness', 'pets', 'kids'],
  quote: ['home_services'],
};

/** The filter panel's categories as the catalog has them: a kind, and the word that finds the category within it. */
const CATEGORY_KINDS: Record<string, { kinds: BusinessMapGroup[]; word?: string }> = {
  lawn_care: { kinds: ['home_services'], word: 'lawn' },
  cleaning: { kinds: ['home_services'], word: 'cleaning' },
  plumbing: { kinds: ['home_services'], word: 'plumbing' },
  electrical: { kinds: ['home_services'], word: 'electrical' },
  handyman: { kinds: ['home_services'], word: 'handyman' },
  // Finds movers and moving companies both.
  moving: { kinds: ['home_services'], word: 'mov' },
  pet_care: { kinds: ['pets'] },
  childcare: { kinds: ['kids'], word: 'child' },
  tutoring: { kinds: ['kids'], word: 'tutoring' },
  beauty: { kinds: ['beauty'] },
  food_catering: { kinds: ['food_drink', 'coffee', 'groceries'] },
  photography: { kinds: ['professional'], word: 'photography' },
  other: { kinds: ['other'] },
};

/** A filter that only the businesses' own list can answer (rated, verified, new here): nothing else on the page can be said to fit it. */
export const onlyBusinessesFit = (filters: DiscoveryFilters): boolean =>
  filters.ratingMin != null || filters.workedNearby || filters.acceptsGigs || filters.newOnPantopus || filters.foundingOnly || filters.verifiedOnly;

/** What to look for; null when no place can fit: nobody rates or verifies them here, and an intent can rule out the category picked. */
function placesAsk(words: string, intent: DoorwayIntent | null, filters: DiscoveryFilters): { q: string; kinds: BusinessMapGroup[] } | null {
  if (onlyBusinessesFit(filters)) return null;
  const typed = words.trim();
  const picked = filters.categories.map((category) => CATEGORY_KINDS[category] ?? CATEGORY_KINDS.other);
  let kinds = [...new Set(picked.flatMap((category) => category.kinds))];
  // Typed words say what is wanted by themselves; without any, the intent does.
  if (!typed && intent && intent !== 'open') {
    const fits = INTENT_KINDS[intent];
    kinds = kinds.length ? kinds.filter((kind) => fits.includes(kind)) : fits;
    if (!kinds.length) return null;
  }
  return { q: typed || (picked.length === 1 && picked[0].word) || '', kinds };
}

/** Nothing near them holds the words: the closest that do, wherever they are. The businesses on Pantopus among them, and the town of the nearest. */
export interface Closest {
  near: { city: string | null };
  businesses: DiscoverySearchResult[];
}

/** The nearest places not on Pantopus: a read of their own, so a catalog that can't answer never takes the businesses away with it. */
export function useNearbyPlaces({ on, center, words, intent, filters }: {
  on: boolean;
  center: { lat: number; lng: number } | null;
  words: string;
  intent: DoorwayIntent | null;
  filters: DiscoveryFilters;
}): { places: SearchListing[]; /** None that near: the server looked farther. */ farther: boolean; closest: Closest | null; reading: boolean; failed: boolean; retry: () => void } {
  const ask = on && center ? placesAsk(words, intent, filters) : null;
  const read = useQuery({
    queryKey: ['businessMap', 'nearby', center?.lat, center?.lng, filters.radiusMiles, filters.openNow, ask],
    queryFn: async ({ signal }) => {
      const { lat, lng } = center!;
      const north = filters.radiusMiles / 69;
      const east = north / Math.cos((lat * Math.PI) / 180);
      const search = () => api.businesses.searchBusinessMap({
        ...(ask!.q ? { q: ask!.q } : {}),
        lat, lng, south: lat - north, north: lat + north, west: lng - east, east: lng + east,
        listings: 1,
        ...(ask!.kinds.length ? { groups: ask!.kinds.join(',') } : {}),
        ...(filters.openNow ? { open_now: true } : {}),
        page_size: FIRST,
      }, { signal });
      const first = await search();
      if (first.listings?.length || first.expanded_search) return first;
      // The catalog's first look at an area can run out of time and answer none; the next look has them.
      await new Promise((again) => setTimeout(again, 600));
      return search();
    },
    enabled: !!ask,
    // The last words' places stay until the next ones are here.
    placeholderData: ask ? keepPreviousData : undefined,
    staleTime: 2 * 60_000,
    // As the map's list: some of the places here are still being read, so it is asked again, quietly.
    refetchInterval: ({ state }) => (state.data?.listings_pending && state.dataUpdateCount + state.errorUpdateCount < 3 ? 1_500 : false),
    retry: 1,
  });
  const answer = ask ? read.data : undefined;
  const places = answer?.listings ?? [];
  // What the last words' search did (look farther) says nothing of these.
  const settled = read.isPlaceholderData ? undefined : answer;
  return {
    places,
    farther: settled?.expanded_search === true,
    // Their categories aren't what the panel's say, so with one picked only the places are shown.
    closest: settled?.expanded_search ? { near: settled.expanded_near ?? { city: null }, businesses: filters.categories.length ? [] : settled.results } : null,
    reading: !!ask && (read.isPending || (read.isPlaceholderData && places.length === 0)),
    failed: !!ask && read.isError,
    retry: () => void read.refetch(),
  };
}

/** How far the farthest of them is, in miles. */
export const placesReach = (places: SearchListing[]) => Math.max(0, ...places.map((place) => place.distance_m ?? 0)) / METRES_A_MILE;

function PlaceRow({ place, href }: { place: SearchListing; href: string }) {
  const kind = groupOf(place.group);
  const Icon = kind.icon;
  const where = place.serves_area ? (place.city ? `Serves ${place.city}` : 'Serves this area') : place.distance_m != null ? milesWords(place.distance_m) : place.city;
  return (
    <li>
      <Link href={href} data-testid="nearby-place"
        className="flex items-center gap-3 rounded-2xl border border-app bg-surface p-3 shadow-sm transition-shadow hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500">
        <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-white" style={{ background: kind.color }} aria-hidden="true"><Icon size={20} /></span>
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-semibold text-app [overflow-wrap:anywhere]">{place.name}</span>
          <span className="block text-xs text-app-secondary">{[place.category, where, place.open_now === true && 'Open now'].filter(Boolean).join(' · ')}</span>
        </span>
        <span className="shrink-0 rounded-full border border-app px-2.5 py-0.5 text-[11px] font-bold text-app-strong">View</span>
      </Link>
    </li>
  );
}

export default function NearbyPlaces({ places, farther, words, intent, openNow }: {
  places: SearchListing[];
  farther: boolean;
  words: string;
  intent: DoorwayIntent | null;
  openNow: boolean;
}) {
  if (!places.length) return null;
  return (
    <section className="mt-6 first:mt-0" aria-labelledby="nearby-places-title" data-testid="nearby-places">
      <h2 id="nearby-places-title" className="mb-3 text-sm font-semibold text-app-strong">{farther ? 'Farther away' : 'More businesses nearby'}</h2>
      <ul className="space-y-2">
        {places.map((place) => (
          <PlaceRow key={place.id} place={place}
            href={listingMapHref(place, { words, intent, openNow })} />
        ))}
      </ul>
      <Link href={doorwayMapHref({ words, intent, openNow, miles: Math.max(1, placesReach(places)) })} data-testid="nearby-places-map"
        className="mt-3 inline-flex min-h-[44px] items-center gap-1.5 text-sm font-semibold text-primary-600 hover:underline">
        <MapIcon className="h-4 w-4" aria-hidden="true" /> See all on the map
      </Link>
      <p className="mt-1 text-[11px] text-app-muted">Listings: Overture Maps Foundation, AllThePlaces, © OpenStreetMap contributors</p>
    </section>
  );
}
