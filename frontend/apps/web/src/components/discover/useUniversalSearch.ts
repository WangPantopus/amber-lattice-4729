'use client';

import { useQuery } from '@tanstack/react-query';
import * as api from '@pantopus/api';
import type { ItemSearchResult } from '@pantopus/api';
import type { SearchScope, UnifiedResult } from './discoverTypes';
import { SHOW_BEACON_RESULTS } from './discoverTypes';
import { queryKeys } from '@/lib/query-keys';
import { launchFeatures } from '@/lib/featureFlags';
import { listingMapHref } from '@/lib/doorway';
import { searchFailedText } from '@/lib/searchText';
import { businessPagePath } from '@/components/business/public/publicEvents';

const NONE: UnifiedResult[] = [];
const NONE_FOR_SALE: ItemSearchResult[] = [];

/**
 * Performs universal search across profile identities, businesses, tasks, and
 * listings based on the current scope and debounced query.
 *
 * Uses a composite useQuery so:
 *  - Rapid typing produces key changes → React Query cancels stale requests
 *    and only the latest query's result is applied.
 *  - The AbortSignal passed to queryFn is checked after Promise.allSettled,
 *    so even if the in-flight API calls can't be plumbed through to axios,
 *    stale results never reach the component.
 *  - The last words' results stay until the next words' are here; a search that
 *    found nothing because a source couldn't be read is a failure, not "no results".
 */
export function useUniversalSearch(
  debouncedQuery: string,
  scope: SearchScope,
  showUniversalUI: boolean,
  /** Where to look for things to buy or book; the person's home when there is none. */
  center: { lat: number; lng: number } | null = null,
) {
  const trimmed = debouncedQuery.trim();
  // The Items tab reads its own, longer list (ItemResults).
  const enabled = showUniversalUI && scope !== 'items' && trimmed.length >= 2;
  const withItems = scope === 'all';

  const query = useQuery<{ results: UnifiedResult[]; items: ItemSearchResult[]; itemsTotal: number; scope: SearchScope }>({
    queryKey: [...queryKeys.discover('universal', { query: trimmed, scope }), 'with-items', withItems && center ? [center.lat, center.lng] : null],
    enabled,
    staleTime: 30_000,
    // The last answer stays until the next is here: under the same tab only.
    placeholderData: (shown) => (enabled && shown?.scope === scope ? shown : undefined),
    queryFn: async ({ signal }) => {
      const unified: UnifiedResult[] = [];
      let items: ItemSearchResult[] = [];
      let itemsTotal = 0;
      const limit = scope === 'all' ? 5 : 20;

      const shouldSearchProfiles = scope === 'all' || scope === 'local_profiles' || scope === 'public_profiles';
      // Launch cuts #6, #4 and #3: no business, task or listing results.
      const shouldSearchBiz = scope === 'all' && launchFeatures.businessDirectory;
      const shouldSearchTasks = (scope === 'all' || scope === 'tasks') && launchFeatures.openGigs;
      const shouldSearchListings = (scope === 'all' || scope === 'listings') && launchFeatures.marketplace;

      const promises: Promise<void>[] = [];
      const failures: unknown[] = [];
      const missed = (error: unknown) => { failures.push(error); };

      if (shouldSearchProfiles) {
        promises.push(
          api.identitySearch.searchProfiles({
            q: trimmed,
            // Launch cuts #1 + #2: Beacons (public personas) are left out.
            scope: scope === 'local_profiles' || scope === 'public_profiles' ? scope : SHOW_BEACON_RESULTS ? 'all' : 'local_profiles',
            limit,
            ...(withItems ? { include_items: 1 as const, ...(center ? { lat: center.lat, lon: center.lng } : {}) } : {}),
          }).then((res) => {
            items = Array.isArray(res?.items) ? res.items : [];
            itemsTotal = res?.items_total ?? items.length;
            for (const profile of res?.results || []) {
              if (profile.type !== 'local_profile' && profile.type !== 'public_profile') continue;
              if (profile.type === 'public_profile' && !SHOW_BEACON_RESULTS) continue;
              unified.push({
                id: profile.id,
                type: profile.type,
                title: profile.title,
                subtitle: profile.subtitle ?? undefined,
                meta: profile.meta ?? undefined,
                imageUrl: profile.imageUrl ?? null,
                href: profile.href,
                badges: profile.badges ?? [],
                linkedProfile: profile.linkedProfile?.type === 'public_profile' && !SHOW_BEACON_RESULTS ? null : profile.linkedProfile ?? null,
              });
            }
          }).catch(missed),
        );
      }

      if (shouldSearchBiz) {
        promises.push(
          api.businesses.discoverBusinesses({
            q: trimmed,
            limit,
            include_listings: 1,
            ...(center ? { lat: center.lat, lon: center.lng } : {}),
          }).then((res) => {
            for (const b of res?.businesses || []) {
              unified.push({
                id: b.id,
                type: 'business',
                title: b.name || b.username || 'Business',
                subtitle: b.business_type || undefined,
                meta: [b.city, b.state].filter(Boolean).join(', ') || undefined,
                imageUrl: b.profile_picture_url || null,
                // A business result counts as Search. Items in search are linked separately by ItemResult.
                href: businessPagePath(b.username || b.id, 'search'),
              });
            }
            for (const l of res?.listings || []) {
              unified.push({
                id: `listing:${l.id}`,
                type: 'business',
                title: l.name,
                subtitle: l.category || undefined,
                meta: l.serves_area ? (l.city ? `Serves ${l.city}` : 'Serves this area') : l.city || undefined,
                imageUrl: null,
                href: listingMapHref(l, { words: trimmed }),
              });
            }
          }).catch(missed),
        );
      }

      if (shouldSearchTasks) {
        promises.push(
          api.gigs.searchGigs(trimmed, { limit } as Parameters<typeof api.gigs.searchGigs>[1]).then((res) => {
            for (const g of res?.gigs || []) {
              const gig = g as typeof g & { poster_profile_picture_url?: string | null };
              unified.push({
                id: g.id,
                type: 'task',
                title: g.title || 'Untitled Task',
                subtitle: g.category || undefined,
                meta: g.price ? `$${Number(g.price).toFixed(0)}` : undefined,
                imageUrl: gig.poster_profile_picture_url || g.poster?.profile_picture_url || null,
                href: `/app/gigs/${g.id}`,
              });
            }
          }).catch(missed),
        );
      }

      if (shouldSearchListings) {
        promises.push(
          api.listings.getListings({ q: trimmed, limit }).then((res) => {
            for (const l of res?.listings || []) {
              const legacyImages = (l as { images?: Array<{ url?: string | null }> }).images;
              unified.push({
                id: l.id,
                type: 'listing',
                title: l.title || 'Untitled Listing',
                subtitle: l.category || undefined,
                meta: l.price != null ? `$${Number(l.price).toFixed(0)}` : l.is_free ? 'Free' : undefined,
                imageUrl: legacyImages?.[0]?.url || l.media_urls?.[0] || null,
                href: `/app/marketplace/${l.id}`,
              });
            }
          }).catch(missed),
        );
      }

      await Promise.allSettled(promises);

      // Discard results from superseded queries.
      if (signal.aborted) throw new Error('aborted');
      if (failures.length > 0 && unified.length === 0 && items.length === 0) throw failures[0];
      return { results: unified, items, itemsTotal, scope };
    },
  });

  return {
    uniResults: query.data?.results ?? NONE,
    /** Things to buy or book nearby; empty when the server found none or is too old to look. */
    uniItems: query.data?.items ?? NONE_FOR_SALE,
    uniItemsTotal: query.data?.itemsTotal ?? 0,
    uniLoading: enabled && query.isPending,
    /** What is shown answers the words before these. */
    uniStale: enabled && query.isPlaceholderData,
    /** What a failed search says. */
    uniError: enabled && query.isError ? searchFailedText(query.error) : null,
    retryUni: () => void query.refetch(),
  };
}
