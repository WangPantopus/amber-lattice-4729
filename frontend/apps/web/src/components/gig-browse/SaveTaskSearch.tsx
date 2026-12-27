'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import * as api from '@pantopus/api';
import type { SavedTaskSearch } from '@pantopus/api';
import ChangeLocationModal from '@/components/hub/ChangeLocationModal';
import SaveSearchDialog, { SaveSearchButton, sameText, type SearchPlace } from '@/components/saved/SaveSearchDialog';
import { priceWords, TIME_LABELS, type FilterState } from './FilterChipBar';

// The chips' own distances first, so a search saved from one opens with that chip on.
const DISTANCES = [1, 3, 5, 10, 25, 50, 100];
const METERS_PER_MILE = 1609.344;
const SEARCHES_KEY = ['task-searches'] as const;

/** The same words, kind and price. One saved in an app with a schedule or a pay type looks for less: another search. */
const isSame = (saved: SavedTaskSearch, words: string, filters: FilterState) =>
  sameText(saved.search) === sameText(words)
  && sameText(saved.category) === sameText(filters.categories?.[0])
  && (Number(saved.min_price) || null) === (filters.minPrice || null)
  && (Number(saved.max_price) || null) === (filters.maxPrice || null)
  && !saved.schedule_type && !saved.pay_type;

/**
 * "Save this search" beside the task filters, once there is something to look for: words, a kind, a price or a distance.
 * It opens the dialog Marketplace has. Without a place to measure from, it asks for an area first.
 */
export default function SaveTaskSearch({ words, filters, place, radiusMiles, findPlace }: {
  words: string;
  filters: FilterState;
  place: SearchPlace | null;
  /** How far the page looks with no distance picked. */
  radiusMiles: number;
  /** Reads the person's area again, once they chose one. */
  findPlace: () => Promise<boolean>;
}) {
  const [open, setOpen] = useState(false);
  const [choosingPlace, setChoosingPlace] = useState(false);
  const kind = filters.categories?.[0];
  const looks = Boolean(words.trim() || kind || filters.minPrice || filters.maxPrice || filters.max_distance);
  const searches = useQuery({
    queryKey: SEARCHES_KEY,
    queryFn: async () => (await api.gigs.getSavedTaskSearches()).searches,
    enabled: looks,
    refetchOnMount: 'always',
  });
  if (!looks) return null;

  const saved = searches.data?.find((one) => isSame(one, words, filters)) ?? null;
  const miles = filters.max_distance ? Math.round((filters.max_distance / METERS_PER_MILE) * 10) / 10 : radiusMiles;
  return (
    <>
      <SaveSearchButton saved={saved !== null} onClick={() => (place ? setOpen(true) : setChoosingPlace(true))} testId="gigs.saveSearch" />
      {choosingPlace && (
        <ChangeLocationModal
          onClose={() => setChoosingPlace(false)}
          onLocationChanged={() => void findPlace().then((found) => { if (found) setOpen(true); })}
        />
      )}
      {open && place && (
        <SaveSearchDialog
          words={[words.trim() ? `“${words.trim()}”` : null, kind, priceWords(filters)].filter(Boolean).join(' · ') || 'All tasks'}
          note={filters.deadline ? `“${TIME_LABELS[filters.deadline] ?? 'When'}” isn’t kept: a saved search looks at every day.` : undefined}
          saved={saved && {
            id: saved.id, miles: Number(saved.radius_miles) || null, tells: saved.notify, latitude: saved.latitude, longitude: saved.longitude,
          }}
          place={place}
          distances={DISTANCES}
          lookingWithin={miles}
          things="tasks"
          searchesKey={SEARCHES_KEY}
          onSave={(within, tells) => api.gigs.saveTaskSearch({
            search: words.trim() || null, category: kind ?? null, min_price: filters.minPrice ?? null, max_price: filters.maxPrice ?? null,
            latitude: place.latitude, longitude: place.longitude, radius_miles: within, notify: tells,
          })}
          onDelete={api.gigs.deleteSavedTaskSearch}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}
