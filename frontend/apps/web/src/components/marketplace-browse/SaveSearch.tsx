'use client';

import { useId, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Bookmark, BookmarkCheck, Trash2 } from 'lucide-react';
import * as api from '@pantopus/api';
import type { ItemSearchFilters, SavedSearch } from '@pantopus/api';
import { FILTER_PILLS, LAYER_LABELS, MARKETPLACE_CATEGORIES, MARKETPLACE_TABS } from '@pantopus/ui-utils';
import ModalShell from '@/components/ui/ModalShell';
import { toast } from '@/components/ui/toast-store';
import { savedChanged, savedHref } from '@/components/saved/saved';

/** What the page shows now: its words and the filters a search is saved with. */
export interface ItemSearch {
  query: string;
  filters: ItemSearchFilters;
}

export interface SearchPlace {
  latitude: number;
  longitude: number;
  /** "Camas, WA"; null for wherever the browser says you are. */
  label: string | null;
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

const sameText = (text?: string | null) => (text ?? '').trim().replace(/\s+/g, ' ').toLowerCase();

const isSame = (saved: SavedSearch, search: ItemSearch) =>
  sameText(saved.query) === sameText(search.query)
  && FILTER_KEYS.every((key) => (saved.filters?.[key] || null) === (search.filters[key] || null));

/** The next distance on offer from the one the page looks in. */
const offered = (miles: number) => DISTANCES.find((distance) => distance >= miles) ?? DISTANCES[DISTANCES.length - 1];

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

const MILE_DEGREES = 1 / 69;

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
  const Icon = saved ? BookmarkCheck : Bookmark;
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-haspopup="dialog"
        data-testid="marketplace.saveSearch"
        className={`inline-flex flex-shrink-0 items-center gap-1.5 self-start whitespace-nowrap rounded-full border px-3 py-1.5 text-xs font-semibold transition ${
          saved
            ? 'border-primary-600 bg-primary-50 text-primary-700 hover:bg-primary-100 dark:bg-primary-900/30 dark:text-primary-300 dark:hover:bg-primary-900/50'
            : 'border-app-border bg-app-surface text-primary-600 hover:bg-app-hover dark:text-primary-400'
        }`}
      >
        <Icon className="h-3.5 w-3.5" aria-hidden />
        {saved ? 'Search saved' : 'Save this search'}
      </button>
      {open && <SaveSearchDialog search={search} saved={saved} place={place} radiusMiles={radiusMiles} onClose={() => setOpen(false)} />}
    </>
  );
}

function SaveSearchDialog({ search, saved, place, radiusMiles, onClose }: {
  search: ItemSearch;
  saved: SavedSearch | null;
  place: SearchPlace;
  radiusMiles: number;
  onClose: () => void;
}) {
  const router = useRouter();
  const client = useQueryClient();
  const nameId = useId();
  const [miles, setMiles] = useState(() => Number(saved?.radius_miles) || offered(radiusMiles));
  const [tells, setTells] = useState(saved?.notify_new_matches ?? true);
  const [busy, setBusy] = useState(false);

  const around = place.label ?? 'where you are now';
  const elsewhere = saved?.latitude != null && saved.longitude != null
    && (Math.abs(saved.latitude - place.latitude) > MILE_DEGREES || Math.abs(saved.longitude - place.longitude) > MILE_DEGREES);

  const changed = () => {
    void client.invalidateQueries({ queryKey: SEARCHES_KEY });
    savedChanged(client);
    onClose();
  };

  const save = async () => {
    setBusy(true);
    try {
      await api.listings.createSavedSearch({
        query: search.query.trim(), filters: search.filters, latitude: place.latitude, longitude: place.longitude, radius_miles: miles, notify: tells,
      });
      toast.success(tells ? 'Search saved. We’ll tell you when a match is posted.' : 'Search saved.', 6000, {
        label: 'View', onClick: () => router.push(savedHref('searches')),
      });
      changed();
    } catch (err) {
      toast.error((err as { statusCode?: number }).statusCode === 400 && err instanceof Error ? err.message : 'Couldn’t save this search. Try again.');
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!saved) return;
    setBusy(true);
    try {
      await api.listings.deleteSavedSearch(saved.id);
      toast.info('Search and its alerts deleted.');
      changed();
    } catch {
      toast.error('Couldn’t delete this search. Try again.');
      setBusy(false);
    }
  };

  const distances = DISTANCES.includes(miles) ? DISTANCES : [...DISTANCES, miles].sort((a, b) => a - b);
  return (
    <ModalShell
      open
      onClose={onClose}
      onCancel={onClose}
      cancelLabel="Cancel"
      title={saved ? 'Saved search' : 'Save this search'}
      subtitle={inWords(search)}
      submitLabel={saved ? 'Save changes' : 'Save search'}
      onSubmit={() => void save()}
      submitting={busy}
      maxWidth="max-w-md"
    >
      <fieldset>
        <legend className="text-sm font-semibold text-app-text">How far to look</legend>
        <div className="mt-2 flex flex-wrap gap-2">
          {distances.map((distance) => (
            <label key={distance} className="cursor-pointer">
              <input type="radio" name="saved-search-distance" value={distance} checked={miles === distance} onChange={() => setMiles(distance)} className="peer sr-only" />
              <span className="block rounded-full border border-app-border bg-app-surface px-3.5 py-2 text-sm font-medium text-app-text-strong transition hover:bg-app-hover peer-checked:border-primary-600 peer-checked:bg-primary-600 peer-checked:text-white peer-focus-visible:ring-2 peer-focus-visible:ring-primary-500 peer-focus-visible:ring-offset-2">
                {distance} mi
              </span>
            </label>
          ))}
        </div>
        <p className="mt-2 text-sm text-app-text-secondary">
          Within {miles} miles of {around}.{elsewhere ? ' It looks around another area now; saving moves it here.' : ''}
        </p>
      </fieldset>
      <div className="mt-5 flex items-center justify-between gap-4 border-t border-app-border-subtle pt-4">
        <div className="min-w-0">
          <p id={nameId} className="text-sm font-semibold text-app-text">Tell me about new items</p>
          <p className="mt-0.5 text-sm text-app-text-secondary">A notification when somebody posts a match in this distance.</p>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={tells}
          aria-labelledby={nameId}
          onClick={() => setTells(!tells)}
          className={`relative h-6 w-11 flex-shrink-0 rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:ring-offset-2 ${tells ? 'bg-primary-600' : 'bg-gray-300 dark:bg-gray-600'}`}
        >
          <span className={`absolute left-0.5 top-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform ${tells ? 'translate-x-5' : 'translate-x-0'}`} />
        </button>
      </div>
      {saved && (
        <button
          type="button"
          onClick={() => void remove()}
          disabled={busy}
          className="mt-5 inline-flex items-center gap-1.5 text-sm font-semibold text-red-600 hover:underline disabled:opacity-50 dark:text-red-400"
        >
          <Trash2 className="h-4 w-4" aria-hidden />
          Delete this search
        </button>
      )}
    </ModalShell>
  );
}
