'use client';

import { RefObject, useEffect, useState } from 'react';
import { Search, Map, MapPin, List, AlertTriangle, SlidersHorizontal } from 'lucide-react';
import type { DiscoverySearchResult, ItemSearchResult } from '@pantopus/api';
import SearchInput from '@/components/SearchInput';
import PageHeader from '@/components/PageHeader';
import TrustLensChips from './TrustLensChips';
import DiscoveryFilterPanel, { filtersOn } from './DiscoveryFilterPanel';
import type { DiscoveryFilters } from './DiscoveryFilterPanel';
import BusinessResultCard, { BusinessResultCardSkeleton } from './BusinessResultCard';
import InquiryChatDrawer from './InquiryChatDrawer';
import DiscoveryErrorBoundary from './DiscoveryErrorBoundary';
import { TRUST_LENS_OPTIONS, type DiscoverySort } from './constants';
import { ScopePills } from './ScopePills';
import { EmptyState, NoHomeBanner, WorkedNearbyBanner, NoLocationBanner } from './DiscoverBanners';
import { UnifiedResultCard, UnifiedResultSkeleton } from './UnifiedResultCard';
import type { SearchScope, UnifiedResult } from './discoverTypes';
import { isSearchScopeAvailable, searchableKindsLabel } from './discoverTypes';
import { launchFeatures } from '@/lib/featureFlags';
import ItemResults, { ItemResult, ItemsUnread, ResultKinds, useFirstItems } from '@/components/storefront/ItemResults';
import FewFound, { useNearbyShops } from '@/components/storefront/FewFound';
import AreaLine from '@/components/storefront/AreaLine';
import { sameText } from '@/components/saved/SaveSearchDialog';
import { plainText } from '@/lib/searchText';
import ChangeLocationModal from '@/components/hub/ChangeLocationModal';
import { useBusinessMapOn } from '@/components/businessMap/useBusinessMapOn';
import { closestNearLine } from '@/components/businessMap/format';
import CardAnswer, { useCardAnswer } from '@/components/mailbox/cards/CardAnswer';
import { DOORWAY_INTENTS, fitsIntent, itemFitsIntent, type DoorwayIntent } from './doorwayIntents';
import DoorwayShortcuts from './DoorwayShortcuts';
import { AskPantopusRow, GoToRows, useGoTo } from './GoTo';
import NearbyPlaces, { onlyBusinessesFit, placesReach, useNearbyPlaces } from './NearbyPlaces';

/** How many things show over the businesses. */
const FIRST_ITEMS = 4;

interface DiscoverListViewProps {
  // Search
  query: string;
  /** The words once the typing paused: what the lists are read for. */
  debouncedQuery?: string;
  setQuery: (q: string) => void;
  scope: SearchScope;
  setScope: (s: SearchScope) => void;
  /** "Order, book & shop" (navigation simplification, spec 2.1b): one intent at a time over the businesses. */
  intent: DoorwayIntent | null;
  setIntent: (intent: DoorwayIntent | null) => void;

  // View mode
  isListView: boolean;
  isMapView: boolean;
  setViewMode: (v: 'list' | 'map') => void;
  /** Opens the business map on what the list shows, wide enough for what is this many miles away; as it was left without. */
  openBusinessMap: (miles: number | null) => void;

  // Trust Lens
  sort: DiscoverySort;
  setSort: (s: DiscoverySort) => void;

  // Filters
  filters: DiscoveryFilters;
  setFilters: (f: DiscoveryFilters) => void;
  filtersCollapsed: boolean;
  setFiltersCollapsed: (fn: (prev: boolean) => boolean) => void;

  // Business results
  results: DiscoverySearchResult[];
  showLoading: boolean;
  loadingMore: boolean;
  hasMore: boolean;
  totalCount: number;
  banner: string | null;
  error: string | null;
  fetchBusinesses: (page: number, reset: boolean) => void;
  handleContact: (businessUserId: string) => void;

  // Universal results
  uniResults: UnifiedResult[];
  uniLoading: boolean;
  /** What is shown answers the words before these. */
  uniStale?: boolean;
  /** What a failed search says; its retry. */
  uniError?: string | null;
  retryUni?: () => void;
  /** Things to buy or book nearby that the words found (Phase C1), and how many in all. */
  uniItems?: ItemSearchResult[];
  uniItemsTotal?: number;
  showUniResults: boolean;
  groupedUniResults: { type: UnifiedResult['type']; label: string; items: UnifiedResult[] }[] | null;

  // Chat
  chatTarget: { id: string; name: string } | null;
  setChatTarget: (target: { id: string; name: string } | null) => void;

  // Derived
  showBusinessUI: boolean;
  showUniversalUI: boolean;
  noLocation: boolean;
  /** "Use My Location": the browser asks on this tap, never as the page opens. */
  useMyLocation: () => void;
  /** What the area looked in is called, and a read of it again once the person chose another. */
  areaLabel?: string | null;
  areaChanged: () => void;
  /** Where the businesses are looked for. */
  center?: { lat: number; lng: number } | null;
  homeLoading: boolean;
  hasHome: boolean;

  // Refs
  sentinelRef: RefObject<HTMLDivElement | null>;
}

/** Under a card's answer or a screen to go to, in place of "No results found": it is a result. */
const NothingElse = () => <p className="py-6 text-center text-sm text-app-secondary" data-testid="discover-nothing-else">Nothing else found for these words.</p>;

export default function DiscoverListView({
  query,
  debouncedQuery = query,
  setQuery,
  scope,
  setScope,
  intent,
  setIntent,
  isListView,
  isMapView,
  setViewMode,
  openBusinessMap,
  sort,
  setSort,
  filters,
  setFilters,
  filtersCollapsed,
  setFiltersCollapsed,
  results,
  showLoading,
  loadingMore,
  hasMore,
  totalCount,
  banner,
  error,
  fetchBusinesses,
  handleContact,
  uniResults,
  uniLoading,
  uniStale = false,
  uniError = null,
  retryUni,
  uniItems = [],
  uniItemsTotal = 0,
  showUniResults,
  groupedUniResults,
  chatTarget,
  setChatTarget,
  showBusinessUI,
  showUniversalUI,
  noLocation,
  useMyLocation,
  areaLabel = null,
  areaChanged,
  center = null,
  homeLoading,
  hasHome,
  sentinelRef,
}: DiscoverListViewProps) {
  // Wave D: with words searched, things to buy or book nearby. A server that searches items says on every business it
  // found which of its items matched; one that doesn't is older.
  const [asItems, setAsItems] = useState(false);
  const businessMapOn = useBusinessMapOn();
  const cardAnswer = useCardAnswer(debouncedQuery);
  // Pantopus's own screens ("my receipts"), among everything and among the businesses alike: 🔍 opens either.
  const goTo = useGoTo(scope === 'all' || showBusinessUI ? debouncedQuery : '');
  const answered = !!cardAnswer || goTo.places.length > 0;
  // "Open now" is the filter panel's own (the server filters by it).
  const pickIntent = (next: DoorwayIntent) => {
    if (next === 'open') { setFilters({ ...filters, openNow: !filters.openNow }); return; }
    setIntent(intent === next ? null : next);
  };
  const filterCount = filtersOn(filters);
  const orderLabel = TRUST_LENS_OPTIONS.find((option) => option.value === sort)?.label ?? '';
  const intentLabel = DOORWAY_INTENTS.find((option) => option.key === intent)?.label ?? '';
  const nearby = useNearbyPlaces({ on: businessMapOn && showBusinessUI && !homeLoading, center, words: debouncedQuery, intent, filters });
  // The things the words match come first, then the businesses (spec 2.1b); all of them are in the Items nearby tab. None
  // on top while a filter is on that says nothing about a thing (Verified only, a category): they may not fit it.
  // Nearby is around the point, or around the person's home; with neither there is nothing to ask for yet.
  const itemsFit = !onlyBusinessesFit(filters) && filters.categories.length === 0;
  const thing = useFirstItems({ words: debouncedQuery, point: center, radiusMiles: filters.radiusMiles }, showBusinessUI && !homeLoading && (!!center || hasHome) && itemsFit);
  const firstItems = thing.items.filter((item) => itemFitsIntent(item, intent) && (!filters.openNow || item.business.open_now === true)).slice(0, FIRST_ITEMS);
  // Little to buy near there: a few shops to try and "Watch for this" (storefront/FewFound). What it names isn't listed again.
  // Not for words that ask for businesses, a kind of them or one by its name: the lists here answer those.
  // However it was typed: "Tany's" is "TANY’S".
  const asked = plainText(sameText(debouncedQuery));
  const byName = [...results, ...nearby.places].map(({ name }) => plainText(sameText(name))).some((name) => name === asked || (asked.includes(' ') && name.startsWith(asked)));
  const few = !showLoading && !error && thing.few && !thing.namesBusiness && !byName && !intent && filterCount === 0 && !filters.openNow;
  const shops = useNearbyShops({ words: debouncedQuery, point: center, radiusMiles: filters.radiusMiles }, few);
  const places = nearby.places.filter((place) => !shops.shops.some((shop) => shop.id === place.id));
  const [choosingArea, setChoosingArea] = useState(false);
  const area = { label: !center ? null : areaLabel === 'Set area' || areaLabel === 'Current location' ? 'where you are' : areaLabel, change: () => setChoosingArea(true) };
  const reading = showLoading || (thing.waiting && !error);
  // Nothing near holds the words: the closest that do, and a line that says so.
  const closest = !reading && !error && results.length === 0 && firstItems.length === 0 ? nearby.closest : null;
  const listed = closest ? closest.businesses : results;
  const shownResults = listed.filter((result) => fitsIntent(result, intent));
  // With no business on Pantopus to show either, places that couldn't be read are a failure, never "No results found".
  const nearbyFailed = !error && !showLoading && listed.length === 0 && firstItems.length === 0 && places.length === 0 && nearby.failed;
  const failure = error ?? (nearbyFailed ? "Couldn't load businesses nearby. Try again." : null);
  const itemsKnown = showBusinessUI && query.trim().length >= 2 && !showLoading && !error && results.some((result) => Array.isArray(result.matched_items));
  const showItems = asItems && itemsKnown;
  // The words that found things nearby keep their Items tab while another tab is open. They are the words the things
  // were found for: what is typed since still shows the last words' things until the typing pauses.
  const words = query.trim();
  const searched = debouncedQuery.trim();
  const [itemsFor, setItemsFor] = useState('');
  const foundItems = scope === 'all' && uniItems.length > 0;
  useEffect(() => { if (foundItems) setItemsFor(searched); }, [foundItems, searched]);
  const universalPlaceholder =
    scope === 'local_profiles'
      ? 'Search Profiles...'
      : scope === 'public_profiles'
        ? 'Search Beacons...'
        : scope === 'items'
          ? 'Search items nearby...'
          // Launch cuts #3/#4: only the kinds still searchable.
          : `Search ${['profiles', launchFeatures.businessDirectory && 'businesses', launchFeatures.openGigs && 'tasks', launchFeatures.marketplace && 'listings'].filter(Boolean).join(', ')}...`;
  const scopeForGroup = (type: UnifiedResult['type']): SearchScope => {
    if (type === 'local_profile') return 'local_profiles';
    if (type === 'public_profile') return 'public_profiles';
    if (type === 'task') return 'tasks';
    if (type === 'listing') return 'listings';
    return 'businesses';
  };
  const itemsNearby = scope === 'all' && showUniResults && uniItems.length > 0 && (
    <section key="items" data-testid="items-section">
      <div className="flex items-center justify-between mb-2">
        <h3 className="text-sm font-semibold text-app-strong">Items nearby</h3>
        {uniItemsTotal > uniItems.length && (
          <button onClick={() => setScope('items')} className="text-xs font-semibold text-primary-600 hover:text-primary-700">See all →</button>
        )}
      </div>
      <ul className="overflow-hidden rounded-lg border border-app bg-surface [&>li:last-child>a]:border-b-0">
        {uniItems.map((item) => <ItemResult key={item.id} item={item} source="global_search" />)}
      </ul>
    </section>
  );
  // The words typed and the ones answered: while they differ the last results stay, dimmed, and "No results" waits.
  const uniShown = showUniResults && words.length >= 2;
  const uniNothing = uniResults.length === 0 && !itemsNearby;
  const uniWaiting = uniStale || words !== searched;
  const uniSearching = uniLoading || (uniShown && uniWaiting && uniNothing && scope !== 'items' && !uniError);
  // People and businesses first, then things, then the rest.
  const beforeItems = (groupedUniResults ?? []).filter((group) => ['local_profile', 'public_profile', 'business'].includes(group.type));
  const afterItems = (groupedUniResults ?? []).filter((group) => !beforeItems.includes(group));
  const resultGroup = (group: NonNullable<typeof groupedUniResults>[number]) => (
    <div key={group.type}>
      <div className="flex items-center justify-between mb-2">
        <h3 className="text-sm font-semibold text-app-strong">{group.label}</h3>
        <button
          onClick={() => setScope(scopeForGroup(group.type))}
          className="text-xs font-semibold text-primary-600 hover:text-primary-700"
        >
          See all →
        </button>
      </div>
      <div className="space-y-2">
        {group.items.map((item) => (
          <UnifiedResultCard key={`${item.type}-${item.id}`} item={item} />
        ))}
      </div>
    </div>
  );

  return (
    <div className="max-w-7xl mx-auto px-4 py-6">
      <PageHeader
        title={showBusinessUI ? 'Order, book & shop' : 'Discover'}
        subtitle={showBusinessUI ? 'Find trusted local providers near you' : `Search across ${searchableKindsLabel()}`}
      >
        {/* Search bar + View toggle row */}
        <div className="flex items-center gap-3">
          <SearchInput
            value={query}
            onChange={setQuery}
            placeholder={showBusinessUI ? 'Search food, items, services, or businesses…' : universalPlaceholder}
            className="max-w-lg flex-1"
          />

          {/* Map / List toggle (businesses only) */}
          {showBusinessUI && (
            <div className="flex bg-surface-muted rounded-lg p-0.5 flex-shrink-0" role="tablist" aria-label="View mode">
              <button
                role="tab"
                aria-selected={isListView}
                onClick={() => setViewMode('list')}
                className="px-3 py-1.5 text-xs font-semibold rounded-md transition bg-surface text-app shadow-sm"
              >
                <List className="w-3.5 h-3.5 inline-block" aria-hidden="true" /> List
              </button>
              <button
                role="tab"
                aria-selected={isMapView}
                // While the business map is on, Map opens it (the whole-window map); its List button comes back here.
                onClick={() => (businessMapOn ? openBusinessMap(words ? Math.max(1, placesReach(places), ...shownResults.map((result) => result.distance_miles)) : null) : setViewMode('map'))}
                className="px-3 py-1.5 text-xs font-semibold rounded-md transition text-app-secondary hover:text-app-strong"
              >
                <Map className="w-3.5 h-3.5 inline-block" aria-hidden="true" /> Map
              </button>
            </div>
          )}
        </div>

        {/* The four intents (businesses only) */}
        {showBusinessUI && (
          <div className="mt-3 flex gap-1.5 overflow-x-auto pb-1" role="group" aria-label="What you want to do" data-testid="doorway-intents">
            {/* On a phone the filters and the list's order wait behind this one button, so the first business isn't a screen down. */}
            <button type="button" onClick={() => setFiltersCollapsed((c) => !c)} aria-expanded={!filtersCollapsed} aria-controls="discovery-filter-content" data-testid="doorway-filters"
              className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-3.5 py-1.5 text-xs font-semibold transition md:hidden ${
                filterCount > 0 || !filtersCollapsed ? 'border-primary-600 bg-primary-50 text-primary-700' : 'border-app bg-surface text-app-strong hover:bg-surface-raised'
              }`}>
              <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" /> Filters{filterCount > 0 && ` · ${filterCount}`}
            </button>
            {DOORWAY_INTENTS.map((option) => {
              const on = option.key === 'open' ? filters.openNow : intent === option.key;
              return (
                <button key={option.key} type="button" aria-pressed={on} onClick={() => pickIntent(option.key)} data-testid={`doorway-intent-${option.key}`}
                  className={`shrink-0 whitespace-nowrap rounded-full border px-3.5 py-1.5 text-xs font-semibold transition ${
                    on ? 'border-violet-600 bg-violet-600 text-white' : 'border-app bg-surface text-app-strong hover:bg-surface-raised'
                  }`}>
                  {option.label}
                </button>
              );
            })}
          </div>
        )}

        {/* "Order again" and punch cards, only for someone who has them */}
        {showBusinessUI && <DoorwayShortcuts />}

        {/* Scope pills */}
        <div className="mt-3">
          <ScopePills value={scope} onChange={setScope} items={foundItems || (itemsFor !== '' && itemsFor === words)} />
        </div>

        {/* Trust Lens row (businesses only) */}
        {showBusinessUI && (
          <div className="mt-3 hidden items-center gap-3 flex-wrap md:flex">
            <TrustLensChips value={sort} onChange={setSort} />
          </div>
        )}
      </PageHeader>

      {/* Someone looking for a card to send ("birthday card"): that card, over whatever else the words find */}
      {cardAnswer ? <CardAnswer answer={cardAnswer} className="mb-4 max-w-lg" /> : null}

      {/* Someone looking for a screen of ours ("my receipts", "garbage day"): one tap from it */}
      <GoToRows places={goTo.places} className="mb-5 max-w-lg" />

      {/* ── Business scope results ─────────────────────── */}
      {showBusinessUI && (
        <>
          {/* No Location Banner */}
          {noLocation && <NoLocationBanner onUseLocation={useMyLocation} onChooseArea={area.change} />}

          {/* No Home Banner */}
          {!homeLoading && !hasHome && !noLocation && <NoHomeBanner />}
          {!homeLoading && !hasHome && showBusinessUI && <AreaLine area={area} />}

          {/* Worked Nearby Banner */}
          {banner && <WorkedNearbyBanner />}

          <DiscoveryErrorBoundary section="Search Results">
            <div className="flex flex-col gap-4 md:flex-row md:gap-6">
              {/* Filter panel (sidebar on desktop, collapsible on mobile) */}
              <div className={`${filtersCollapsed ? 'hidden md:block' : ''} w-full md:w-64 md:flex-shrink-0`}>
                <DiscoveryFilterPanel
                  filters={filters}
                  onChange={setFilters}
                  collapsed={filtersCollapsed}
                  onToggleCollapse={() => setFiltersCollapsed((c) => !c)}
                  bar={false}
                  lead={(
                    <>
                      <h3 className="mb-2 text-xs font-bold uppercase tracking-wider text-app-secondary">Sort by</h3>
                      <TrustLensChips value={sort} onChange={setSort} />
                    </>
                  )}
                />
              </div>

              {/* Results column */}
              <div className="flex-1 min-w-0">
                {itemsKnown && <ResultKinds items={showItems} onChange={setAsItems} />}
                {showItems && <div className="overflow-hidden rounded-2xl border border-app bg-surface"><ItemResults words={debouncedQuery} point={center} radiusMiles={filters.radiusMiles} area={area} useMyLocation={useMyLocation} /></div>}
                <div className={showItems ? 'hidden' : undefined}>
                {/* Not over shops that are near: what is farther says so under its own title. */}
                {closest && listed.length + places.length > 0 && (closest.businesses.length > 0 || (!shops.reading && shops.shops.length === 0)) && (
                  <p className="mb-3 flex items-start gap-2 rounded-xl bg-primary-50 px-4 py-3 text-sm font-semibold text-primary-700" role="status" data-testid="discover-closest">
                    <MapPin className="mt-0.5 h-4 w-4 flex-shrink-0" aria-hidden="true" />
                    {closestNearLine(closest.near)}
                  </p>
                )}

                {/* Things to buy or book first */}
                {!reading && !error && thing.unread && <ItemsUnread retry={thing.retry} />}
                {!reading && !error && firstItems.length > 0 && (
                  <section className="mb-5" aria-labelledby="doorway-items-title" data-testid="doorway-items">
                    <div className="mb-2 flex min-h-[28px] items-center justify-between gap-3">
                      <h2 id="doorway-items-title" className="text-sm font-semibold text-app-strong">Items nearby</h2>
                      {itemsKnown && thing.total > firstItems.length && (
                        <button type="button" onClick={() => setAsItems(true)} className="min-h-[28px] text-xs font-semibold text-primary-600 hover:underline">See all {thing.total}</button>
                      )}
                    </div>
                    <ul className="overflow-hidden rounded-2xl border border-app bg-surface [&>li:last-child>a]:border-b-0">
                      {firstItems.map((item) => <ItemResult key={item.id} item={item} />)}
                    </ul>
                  </section>
                )}

                {/* Result count */}
                {!reading && !error && results.length > 0 && (
                  <p className="text-xs text-app-muted mb-3">
                    {intent
                      ? `${shownResults.length} of ${results.length} shown fit “${intentLabel}”`
                      : `${totalCount} business${totalCount !== 1 ? 'es' : ''} found`}
                    <span className="md:hidden"> · {orderLabel}</span>
                  </p>
                )}
                {!reading && !error && listed.length > 0 && shownResults.length === 0 && (
                  <div className="mb-3 rounded-xl border border-app bg-surface px-4 py-3 text-sm text-app-secondary" data-testid="doorway-intent-none">
                    None of these businesses show “{intentLabel}” yet.{' '}
                    <button type="button" onClick={() => setIntent(null)} className="font-semibold text-primary-600 hover:underline">Show all</button>
                  </div>
                )}

                {/* Error state */}
                {failure && !showLoading && (
                  <div className="bg-amber-50 border border-amber-200 rounded-xl px-5 py-4 mb-4">
                    <div className="flex items-start gap-3">
                      <AlertTriangle className="w-5 h-5 text-amber-600 flex-shrink-0" aria-hidden="true" />
                      <div>
                        <p className="text-sm text-amber-800 font-medium">{failure}</p>
                        <button
                          onClick={() => (error ? fetchBusinesses(1, true) : nearby.retry())}
                          className="mt-2 px-3 py-1.5 text-xs font-semibold text-amber-700 bg-amber-100 hover:bg-amber-200 rounded-lg transition"
                        >
                          Retry Search
                        </button>
                      </div>
                    </div>
                  </div>
                )}

                {/* Loading skeletons (while there may still be places nearby, "No results" waits for them) */}
                {(reading || (nearby.reading && !error && results.length === 0 && firstItems.length === 0)) && (
                  <div className="space-y-3">
                    {Array.from({ length: 6 }).map((_, i) => (
                      <BusinessResultCardSkeleton key={i} />
                    ))}
                  </div>
                )}

                {/* Results */}
                {!reading && !error && listed.length > 0 && (
                  <div className="space-y-3">
                    {shownResults.map((result) => (
                      <BusinessResultCard
                        key={result.business_user_id}
                        result={result}
                        // The closest ones aren't among the results the page keeps.
                        onContact={closest ? () => setChatTarget({ id: result.business_user_id, name: result.name }) : handleContact}
                        intent={intent}
                      />
                    ))}
                  </div>
                )}

                {/* Empty state */}
                {!reading && !failure && !thing.unread && listed.length === 0 && firstItems.length === 0 && !nearby.reading && places.length === 0 && !shops.reading && shops.shops.length === 0 && (answered && !noLocation ? <NothingElse /> : (
                  <EmptyState
                    category={filters.categories.length === 1 ? filters.categories[0] : undefined}
                    scope={scope}
                    needsLocation={noLocation}
                    words={searched}
                    narrowed={!!intent || filterCount > 0}
                  />
                ))}

                {/* Loading more */}
                {loadingMore && (
                  <div className="space-y-3 mt-3">
                    {Array.from({ length: 3 }).map((_, i) => (
                      <BusinessResultCardSkeleton key={`more-${i}`} />
                    ))}
                  </div>
                )}

                {/* Infinite scroll sentinel */}
                <div ref={sentinelRef} className="h-px" />

                {/* End of results */}
                {!hasMore && !reading && results.length > 0 && places.length === 0 && (
                  <p className="text-center text-xs text-app-muted py-6">
                    You&apos;ve seen all {totalCount} results
                  </p>
                )}

                {/* Little to buy near there: where else to look */}
                {!hasMore && !reading && few && (
                  <div className="mt-6 first:mt-0"><FewFound words={debouncedQuery} point={center} radiusMiles={filters.radiusMiles} nearby={shops} area={area} found={firstItems.length + shownResults.length + places.length > 0} /></div>
                )}

                {/* The nearest places not on Pantopus, after all that are */}
                {!hasMore && !reading && <NearbyPlaces places={places} farther={nearby.farther} words={debouncedQuery} intent={intent} openNow={filters.openNow} />}
                </div>
                {/* Last, and quiet: the search across everything, with the words that are here */}
                {!hasMore && !reading && !nearby.reading && isSearchScopeAvailable('local_profiles') && (
                  <button type="button" onClick={() => setScope('all')} data-testid="doorway-everything"
                    className="mt-4 inline-flex min-h-[44px] items-center gap-2 text-sm font-semibold text-primary-600 hover:underline">
                    <Search className="h-4 w-4" aria-hidden="true" /> Search people and more
                  </button>
                )}
              </div>
            </div>
          </DiscoveryErrorBoundary>
        </>
      )}

      {/* ── Universal search results ──────────────────── */}
      {showUniversalUI && (
        <div className="mt-4">
          {/* Loading */}
          {uniSearching && (
            <div className="space-y-3">
              {Array.from({ length: 6 }).map((_, i) => (
                <UnifiedResultSkeleton key={i} />
              ))}
            </div>
          )}

          {/* Things to buy or book, all of them */}
          {scope === 'items' && uniShown && (
            <div className="overflow-hidden rounded-2xl border border-app bg-surface"><ItemResults words={debouncedQuery} point={center} source="global_search" area={area} useMyLocation={useMyLocation} /></div>
          )}

          {/* No query prompt */}
          {!uniSearching && !uniShown && (
            <div className="text-center py-16 px-6">
              <div className="mb-4 flex justify-center"><Search className="w-10 h-10 text-app-muted" /></div>
              <h3 className="text-lg font-semibold text-app-strong mb-1">Search Pantopus</h3>
              <p className="text-sm text-app-muted max-w-sm mx-auto">
                Type at least 2 characters to search across {scope === 'all' ? searchableKindsLabel() : scope.replace('_', ' ')}
                {scope === 'all' && <>, or to go somewhere in Pantopus: try “my receipts” or “garbage day”</>}
              </p>
            </div>
          )}

          {/* A search that couldn't be read is not "No results" */}
          {uniShown && uniError && (
            <div role="alert" className="bg-amber-50 border border-amber-200 rounded-xl px-5 py-4 mb-4">
              <p className="text-sm text-amber-800 font-medium">{uniError}</p>
              <button onClick={retryUni} className="mt-2 px-3 py-1.5 text-xs font-semibold text-amber-700 bg-amber-100 hover:bg-amber-200 rounded-lg transition">
                Retry Search
              </button>
            </div>
          )}

          {/* No results */}
          {!uniSearching && uniShown && !uniError && scope !== 'items' && uniNothing && (
            answered ? <NothingElse /> : <EmptyState scope={scope} words={searched} />
          )}

          {/* "All" scope: grouped sections */}
          {!uniSearching && uniShown && scope === 'all' && (itemsNearby || (groupedUniResults && groupedUniResults.length > 0)) && (
            <div className="kept-results space-y-6" aria-busy={uniWaiting}>
              {beforeItems.map(resultGroup)}
              {itemsNearby}
              {afterItems.map(resultGroup)}
            </div>
          )}

          {/* Last: the same words, asked of Pantopus AI, when they ask for no screen of ours */}
          {!uniSearching && uniShown && scope === 'all' && goTo.asked && !answered && <AskPantopusRow words={debouncedQuery} className="mt-6 max-w-lg" />}

          {/* Filtered scope: flat list */}
          {!uniSearching && uniShown && scope !== 'all' && uniResults.length > 0 && (
            <div className="kept-results space-y-2" aria-busy={uniWaiting}>
              <p className="text-xs text-app-muted mb-3">
                {uniResults.length} result{uniResults.length !== 1 ? 's' : ''} found
              </p>
              {uniResults.map((item) => (
                <UnifiedResultCard key={`${item.type}-${item.id}`} item={item} />
              ))}
            </div>
          )}
        </div>
      )}

      {choosingArea && <ChangeLocationModal onClose={() => setChoosingArea(false)} onLocationChanged={areaChanged} />}

      {/* Inline chat drawer */}
      {chatTarget && (
        <InquiryChatDrawer
          businessUserId={chatTarget.id}
          businessName={chatTarget.name}
          onClose={() => setChatTarget(null)}
        />
      )}
    </div>
  );
}
