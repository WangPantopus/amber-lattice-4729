'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Search, MapPin } from 'lucide-react';
import type { SearchScope } from './discoverTypes';
import SearchElsewhere from './SearchElsewhere';
import { launchFeatures } from '@/lib/featureFlags';

// ── Empty State ──────────────────────────────────────────────
export function EmptyState({ category, scope, needsLocation = false, words = '', narrowed = false }: {
  category?: string;
  scope: SearchScope;
  /** No location yet, so no search ran: don't claim "No results found". */
  needsLocation?: boolean;
  /** What was typed: what isn't searched here is named, with the way to it. */
  words?: string;
  /** A filter or an intent is on, so there may be businesses that don't fit it. */
  narrowed?: boolean;
}) {
  const router = useRouter();
  const href = category ? `/app/gigs/new?category=${category}` : '/app/gigs-v2/new';
  const isBusinessScope = scope === 'businesses';
  // The way to what people sell themselves (founder, 2026-12-27). It never says there is something: this page hasn't looked.
  const marketplace = isBusinessScope && launchFeatures.marketplace;
  const asksForTask = isBusinessScope && launchFeatures.openGigs;
  const ways = [asksForTask && 'post a task to ask for quotes', marketplace && 'look in the Marketplace, where people sell their own things'].filter(Boolean).join(', or ');
  return (
    <div className="text-center py-16 px-6">
      <div className="mb-4 flex justify-center"><Search className="w-10 h-10 text-app-muted" /></div>
      <h3 className="text-lg font-semibold text-app-strong mb-1">
        {needsLocation ? 'Local businesses show up here' : isBusinessScope && !words && !narrowed ? 'No businesses nearby yet' : 'No results found'}
      </h3>
      <p className="text-sm text-app-muted max-w-sm mx-auto mb-6">
        {/* Launch cuts #3 and #4: the Marketplace and tasks are named only while they are on. */}
        {needsLocation
          ? `Add a location above to see providers near you${ways && `, or ${ways}`}.`
          : ways ? `${ways[0].toUpperCase()}${ways.slice(1)}.` : 'Try a different search term or category.'}
      </p>
      {(asksForTask || marketplace) && (
        <div className="flex flex-wrap justify-center gap-2">
          {asksForTask && (
            <button
              onClick={() => router.push(href)}
              className="px-5 py-2.5 bg-primary-600 text-white rounded-lg font-semibold text-sm hover:bg-primary-700 transition"
            >
              Post a Task
            </button>
          )}
          {marketplace && (
            <Link href={words ? `/app/marketplace?search=${encodeURIComponent(words)}` : '/app/marketplace'} data-testid="discover-marketplace"
              className="rounded-lg border border-app bg-surface px-5 py-2.5 text-sm font-semibold text-app-strong transition hover:bg-surface-raised">
              Browse the Marketplace
            </Link>
          )}
        </div>
      )}
      {words && !needsLocation && <SearchElsewhere className="mx-auto mt-4 max-w-sm text-app-muted" />}
    </div>
  );
}

// ── No Home Banner ───────────────────────────────────────────
export function NoHomeBanner() {
  const router = useRouter();
  return (
    <div className="bg-amber-50 border border-amber-200 rounded-xl px-4 py-3 mb-4 flex items-center justify-between gap-3">
      <div className="min-w-0">
        <p className="text-sm text-amber-800 font-medium">Add your home address to see who people near you trust</p>
      </div>
      <button
        onClick={() => router.push('/app/homes')}
        className="flex-shrink-0 px-3 py-1.5 text-xs font-semibold text-amber-700 bg-amber-100 hover:bg-amber-200 rounded-lg transition"
      >
        Set up
      </button>
    </div>
  );
}

// ── Worked Nearby Banner ─────────────────────────────────────
export function WorkedNearbyBanner() {
  return (
    <div className="bg-teal-50 border border-teal-200 rounded-xl px-4 py-2.5 mb-4">
      <p className="text-sm text-teal-800 font-medium">
        ✓ Showing businesses with verified local work history
      </p>
    </div>
  );
}

// ── No Location Banner ───────────────────────────────────────
export function NoLocationBanner({ onUseLocation, onChooseArea }: { onUseLocation: () => void; /** For somebody without a home here whose browser won't say where they are. */ onChooseArea?: () => void }) {
  const router = useRouter();
  return (
    <div className="bg-blue-50 border border-blue-200 rounded-xl px-5 py-4 mb-4">
      <div className="flex items-start gap-3">
        <MapPin className="w-6 h-6 text-blue-600 flex-shrink-0" aria-hidden="true" />
        <div className="flex-1 min-w-0">
          <p className="text-sm font-semibold text-blue-900 mb-1">Location needed to discover businesses</p>
          <p className="text-xs text-blue-700 mb-3">
            Add your home address so we can show you trusted local providers, {onChooseArea ? 'choose an area, ' : ''}or allow location access in your browser.
          </p>
          <div className="flex flex-wrap gap-2">
            <button
              onClick={() => router.push('/app/homes')}
              className="px-4 py-2 text-xs font-semibold text-white bg-primary-600 hover:bg-primary-700 rounded-lg transition"
            >
              Add Home Address
            </button>
            <button
              onClick={onUseLocation}
              className="px-4 py-2 text-xs font-semibold text-blue-700 bg-blue-100 hover:bg-blue-200 rounded-lg transition"
            >
              Use My Location
            </button>
            {onChooseArea && (
              <button
                onClick={onChooseArea}
                className="px-4 py-2 text-xs font-semibold text-blue-700 bg-blue-100 hover:bg-blue-200 rounded-lg transition"
              >
                Choose an Area
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
