'use client';

import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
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
  // Keep the settings the person saw even if the query refreshes while editing.
  const [dialog, setDialog] = useState<{ saved: SavedTaskSearch | null } | null>(null);
  const [conflict, setConflict] = useState<'changed' | 'limit' | null>(null);
  const [choosingPlace, setChoosingPlace] = useState(false);
  const kind = filters.categories?.[0];
  const looks = Boolean(words.trim() || kind || filters.minPrice || filters.maxPrice || filters.max_distance);
  const searches = useQuery({
    queryKey: SEARCHES_KEY,
    queryFn: async () => (await api.gigs.getSavedTaskSearches()).searches,
    enabled: looks,
    refetchOnMount: 'always',
  });
  // Read once per explicit edit. A background refresh must never renew consent.
  const review = useMutation({
    mutationFn: async (id: string) => {
      const result = await api.gigs.getSavedTaskSearches(id);
      const current = result.searches.find((one) => one.id === id);
      if (!current) throw new Error('Saved search changed');
      return current;
    },
    networkMode: 'always',
    retry: false,
    gcTime: 0,
  });
  if (!looks) return null;

  const saved = searches.data?.find((one) => isSame(one, words, filters)) ?? null;
  const previous = dialog?.saved;
  const stale = previous && !isSame(previous, words, filters);
  const open = () => {
    setConflict(null);
    review.reset();
    if (!saved) return setDialog({ saved: null });
    setDialog(null);
    review.mutate(saved.id, {
      onSuccess: (current) => setDialog({ saved: current }),
      onError: () => { void searches.refetch(); },
    });
  };
  const miles = filters.max_distance ? Math.round((filters.max_distance / METERS_PER_MILE) * 10) / 10 : radiusMiles;
  return (
    <>
      <SaveSearchButton saved={saved !== null} onClick={() => (place ? open() : setChoosingPlace(true))} testId="gigs.saveSearch" />
      {choosingPlace && (
        <ChangeLocationModal
          onClose={() => setChoosingPlace(false)}
          onLocationChanged={() => void findPlace().then((found) => { if (found) open(); })}
        />
      )}
      {review.isPending && <p role="status" className="text-sm text-app-text-secondary">Checking your saved search…</p>}
      {review.isError && (
        <p role="alert" className="text-sm text-app-text-secondary">
          {(review.error as { statusCode?: number }).statusCode === 422
            ? 'This search can’t have alerts. You can remove it in Saved.'
            : 'We couldn’t check your saved search. Try opening it again.'}
        </p>
      )}
      {(conflict || stale) && (
        <p role="alert" className="text-sm text-app-text-secondary">
          {conflict === 'limit'
            ? 'Remove a search in Saved before adding another.'
            : 'This search changed. Open it again to review the latest settings.'}
        </p>
      )}
      {dialog && !stale && place && (
        <SaveSearchDialog
          words={[words.trim() ? `“${words.trim()}”` : null, kind, priceWords(filters)].filter(Boolean).join(' · ') || 'All tasks'}
          note={filters.deadline ? `“${TIME_LABELS[filters.deadline] ?? 'When'}” isn’t kept: a saved search looks at every day.` : undefined}
          saved={previous ? {
            id: previous.id, miles: Number(previous.radius_miles) || null, tells: previous.notify,
            latitude: previous.latitude, longitude: previous.longitude,
          } : null}
          place={place}
          distances={DISTANCES}
          lookingWithin={miles}
          things="tasks"
          searchesKey={SEARCHES_KEY}
          onSave={async (within, tells) => {
            const params = {
              search: words.trim() || null, category: kind ?? null,
              min_price: filters.minPrice ?? null, max_price: filters.maxPrice ?? null,
              latitude: place.latitude, longitude: place.longitude, radius_miles: within, notify: tells,
              previous: previous ? {
                id: previous.id, version: previous.version, name: previous.name, notify: previous.notify,
                latitude: previous.latitude, longitude: previous.longitude, radius_miles: previous.radius_miles,
              } : undefined,
            };
            try {
              return await api.gigs.saveTaskSearch(params);
            } catch (err) {
              const error = err as { statusCode?: number; code?: string };
              if (error.statusCode === 409) {
                setDialog(null);
                setConflict(error.code === 'TASK_SEARCH_LIMIT' ? 'limit' : 'changed');
                void searches.refetch();
              }
              throw err;
            }
          }}
          onDelete={api.gigs.deleteSavedTaskSearch}
          onClose={() => setDialog(null)}
        />
      )}
    </>
  );
}
