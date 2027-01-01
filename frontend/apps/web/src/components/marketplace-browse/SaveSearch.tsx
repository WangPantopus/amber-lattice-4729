'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import * as api from '@pantopus/api';
import type { ItemSearchFilters, SavedSearch } from '@pantopus/api';
import { FILTER_PILLS, LAYER_LABELS, MARKETPLACE_CATEGORIES, MARKETPLACE_TABS } from '@pantopus/ui-utils';
import SaveSearchDialog, { SaveSearchButton, sameText, type SearchPlace } from '@/components/saved/SaveSearchDialog';

/** What the page shows now: its words and the filters a search is saved with. */
export interface ItemSearch {
  query: string;
  filters: ItemSearchFilters;
}

const DISTANCES = [2, 5, 10, 25, 50, 100];
const SEARCHES_KEY = ['item-searches'] as const;
const FILTER_KEYS = ['category', 'layer', 'is_free', 'is_wanted', 'min_price', 'max_price'] as const;

/** The price ranges the pills offer, as a saved search keeps them. */
export const PRICE_RANGES = {
  price_0_25: { max_price: 25 },
  price_25_100: { min_price: 25, max_price: 100 },
  price_100_up: { min_price: 100 },
} as const;

const isSame = (saved: SavedSearch, search: ItemSearch) =>
  sameText(saved.query) === sameText(search.query)
  && FILTER_KEYS.every((key) => (saved.filters?.[key] || null) === (search.filters[key] || null));

/** “bike” · Furniture · Free */
function inWords({ query, filters }: ItemSearch): string {
  const range = Object.entries(PRICE_RANGES).find(([, price]) =>
    (('min_price' in price ? price.min_price : null) === (filters.min_price || null)) && (('max_price' in price ? price.max_price : null) === (filters.max_price ?? null)))?.[0];
  return [
    query.trim() ? `“${query.trim()}”` : null,
    MARKETPLACE_CATEGORIES.find((category) => category.key === filters.category)?.label,
    filters.layer === 'gigs' ? MARKETPLACE_TABS.find((tab) => tab.key === 'gigs')?.label : LAYER_LABELS[filters.layer ?? ''],
    filters.is_free ? 'Free' : null,
    filters.is_wanted ? 'Wanted' : null,
    FILTER_PILLS.find((pill) => pill.key === range)?.label,
  ].filter(Boolean).join(' · ');
}

/**
 * "Save this search" beside the filters, once there is something to look for. A search saved before says so; both open the
 * same dialog: how far to look, and whether to tell of new items.
 */
export default function SaveSearch({ search, place, radiusMiles }: { search: ItemSearch | null; place: SearchPlace; radiusMiles: number }) {
  const [open, setOpen] = useState(false);
  const searches = useQuery({
    queryKey: SEARCHES_KEY,
    queryFn: async () => (await api.listings.getSavedSearches()).searches,
    enabled: search !== null,
    refetchOnMount: 'always',
  });
  if (!search) return null;

  const saved = searches.data?.find((one) => isSame(one, search)) ?? null;
  return (
    <>
      <SaveSearchButton saved={saved !== null} onClick={() => setOpen(true)} testId="marketplace.saveSearch" />
      {open && (
        <SaveSearchDialog
          words={inWords(search)}
          saved={saved && {
            id: saved.id, miles: Number(saved.radius_miles) || null, tells: saved.notify_new_matches, latitude: saved.latitude, longitude: saved.longitude,
          }}
          place={place}
          distances={DISTANCES}
          lookingWithin={radiusMiles}
          things="items"
          searchesKey={SEARCHES_KEY}
          onSave={(miles, tells) => api.listings.createSavedSearch({
            query: search.query.trim(), filters: search.filters, latitude: place.latitude, longitude: place.longitude, radius_miles: miles, notify: tells,
          })}
          onDelete={api.listings.deleteSavedSearch}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}
