'use client';

import { useEffect, useState, useCallback, useRef, useMemo } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { keepPreviousData, useInfiniteQuery, useQueryClient, type InfiniteData } from '@tanstack/react-query';
import * as api from '@pantopus/api';
import { getAuthToken } from '@pantopus/api';
import type { DiscoverySearchResult, DiscoverySearchResponse, MapBusinessMarker } from '@pantopus/api';
import { toast } from '@/components/ui/toast-store';
import useViewerHome from '@/hooks/useViewerHome';
import { useAreaPicker } from '@/hooks/useAreaPicker';
import { DEFAULT_FILTERS } from './DiscoveryFilterPanel';
import { LS_TRUST_LENS_KEY } from './constants';
import { queryKeys } from '@/lib/query-keys';
import type { DiscoveryFilters } from './DiscoveryFilterPanel';
import type { DiscoverySort } from './constants';
import type { MapLayerKey, MeasureFrom } from './DiscoverMap';
import type { ViewMode, SearchScope, UnifiedResult } from './discoverTypes';
import { PAGE_SIZE, isSearchScopeAvailable } from './discoverTypes';
import { launchFeatures } from '@/lib/featureFlags';
import { DISCOVER_PATH, doorwayHref, doorwayListHref, doorwayMapHref } from '@/lib/doorway';
import { useUniversalSearch } from './useUniversalSearch';
import { DOORWAY_INTENTS, type DoorwayIntent } from './doorwayIntents';

// "Use My Location" that brought no place: refused, or off.
const sayNoLocation = () => { toast.warning('Couldn’t get your location. Allow it in your browser settings, or add a home address instead.'); };

const URL_SEARCH_SCOPES: SearchScope[] = ['all', 'local_profiles', 'public_profiles', 'businesses', 'items', 'tasks', 'listings'];
// Launch cuts: a link to a hidden scope opens the search across the rest.
const isUrlSearchScope = (scope: string) =>
  URL_SEARCH_SCOPES.includes(scope as SearchScope) && isSearchScopeAvailable(scope as SearchScope);

/** What the page shows that its address says too: the words, where they are looked for, and (over the businesses) the doorway's chips. */
interface Shown {
  words: string;
  scope: SearchScope;
  intent: DoorwayIntent | null;
  openNow: boolean;
}

function shownBy(params: { get(name: string): string | null }): Shown {
  const words = params.get('q')?.trim() ?? '';
  const asked = params.get('scope') ?? '';
  // Words alone are looked for everywhere; in a map's address (opened with the map switched off) they are for businesses.
  const everywhere = !!words && params.get('view') !== 'map';
  // Launch cut #6 (Business directory): without it the page opens on people search.
  const scope = isUrlSearchScope(asked) ? (asked as SearchScope) : everywhere || !launchFeatures.businessDirectory ? 'all' : 'businesses';
  if (scope !== 'businesses') return { words, scope, intent: null, openNow: false };
  const intent = DOORWAY_INTENTS.find((option) => option.key !== 'open' && option.key === params.get('intent'))?.key ?? null;
  return { words, scope, intent, openNow: params.get('open') === '1' };
}

function hrefOf({ words, scope, intent, openNow }: Shown): string {
  if (scope === 'businesses') return doorwayListHref(words, { intent, openNow });
  if (scope === 'all' && words) return doorwayHref(words);
  return `${DISCOVER_PATH}?scope=${scope}${words ? `&q=${encodeURIComponent(words)}` : ''}`;
}

function loadTrustLens(): DiscoverySort {
  if (typeof window === 'undefined') return 'relevance';
  try {
    const saved = localStorage.getItem(LS_TRUST_LENS_KEY);
    if (saved && ['relevance', 'distance', 'rating', 'fastest_response'].includes(saved)) {
      return saved as DiscoverySort;
    }
  } catch {}
  return 'relevance';
}

export function useDiscoverData() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const searchParams = useSearchParams();
  const asked = shownBy(searchParams);
  const { viewerHome, loading: homeLoading, hasHome } = useViewerHome();

  // ── Search ────────────────────────────────────────────────
  const [query, setQuery] = useState(asked.words);
  const [debouncedQuery, setDebouncedQuery] = useState(asked.words);
  const [scope, setScope] = useState<SearchScope>(asked.scope);
  // "Order, book & shop": one intent at a time over the businesses ("Open now" is the filter panel's own, below).
  const [intent, setIntent] = useState<DoorwayIntent | null>(asked.intent);

  // ── Trust Lens ────────────────────────────────────────────
  const [sort, setSort] = useState<DiscoverySort>('relevance');

  // ── Filters ───────────────────────────────────────────────
  const [filters, setFilters] = useState<DiscoveryFilters>({ ...DEFAULT_FILTERS, openNow: asked.openNow });
  const [filtersCollapsed, setFiltersCollapsed] = useState(true);

  const area = useAreaPicker(sayNoLocation);

  const [measureFrom, setMeasureFrom] = useState<MeasureFrom>('home');

  // ── GPS fallback ──────────────────────────────────────────
  const gpsLat = area.userLat;
  const gpsLng = area.userLng;
  // Measuring from "here" asks for the place on this tap, where the page hasn't got it.
  const readHere = area.refreshDeviceLocation;
  const pickMeasureFrom = useCallback(async (from: MeasureFrom) => {
    if (from === 'here' && gpsLat == null && !(await readHere())) { sayNoLocation(); return; }
    setMeasureFrom(from);
  }, [gpsLat, readHere]);

  // ── Inline chat drawer ───────────────────────────────────
  const [chatTarget, setChatTarget] = useState<{ id: string; name: string } | null>(null);

  // ── View Mode ─────────────────────────────────────────────
  const [viewMode, setViewMode] = useState<ViewMode>('list');
  const isMapView = viewMode === 'map';
  const isListView = viewMode === 'list';

  // ── Map state ─────────────────────────────────────────────
  // Launch cut #6 (Business directory): the map opens on Posts.
  const [mapLayers, setMapLayers] = useState<Set<MapLayerKey>>(() => new Set([launchFeatures.businessDirectory ? 'businesses' : 'posts']));

  const sentinelRef = useRef<HTMLDivElement>(null);

  // Determine whether we're in "business discovery" mode vs "universal search" mode
  const isBusinessMode = scope === 'businesses' && !debouncedQuery.trim();
  const showBusinessUI = scope === 'businesses';
  const showUniversalUI = scope !== 'businesses';

  // When query is typed while in a non-business scope, search universally
  const showUniResults = showUniversalUI && debouncedQuery.trim().length >= 2;

  // Load Trust Lens from localStorage on mount
  useEffect(() => {
    setSort(loadTrustLens());
  }, []);

  // The page and its address say the same. A door tapped or a search made while the page is up (the menu's Order, book &
  // shop, the top bar's search, Back to an earlier one) changes the page; what is typed or picked here goes in the address,
  // so Back from the map or a business's page, and a reload, bring the page back as it was.
  const askedKey = JSON.stringify(asked);
  const inStep = useRef(askedKey);
  useEffect(() => {
    if (askedKey === inStep.current) return;
    // Behind the address bar: an earlier change of the page's own, still on its way through the router.
    if (searchParams.toString() !== new URLSearchParams(window.location.search).toString()) return;
    inStep.current = askedKey;
    const next: Shown = JSON.parse(askedKey);
    setQuery(next.words);
    setDebouncedQuery(next.words);
    setScope(next.scope);
    setIntent(next.intent);
    setFilters((was) => (was.openNow === next.openNow ? was : { ...was, openNow: next.openNow }));
  }, [askedKey, searchParams]);

  const keepAddress = useCallback((words: string) => {
    const shown: Shown = scope === 'businesses'
      ? { words: words.trim(), scope, intent, openNow: filters.openNow }
      : { words: words.trim(), scope, intent: null, openNow: false };
    const key = JSON.stringify(shown);
    // The older map page (/app/map) reads its businesses here too, and keeps its own address.
    if (key === inStep.current || window.location.pathname !== DISCOVER_PATH) return;
    inStep.current = key;
    window.history.replaceState(null, '', hrefOf(shown));
  }, [scope, intent, filters.openNow]);
  useEffect(() => { keepAddress(debouncedQuery); }, [keepAddress, debouncedQuery]);
  // Before a tap, with the words typed a moment ago: written after it, the address would call off the page the tap opens.
  useEffect(() => {
    const beforeTap = () => keepAddress(query);
    window.addEventListener('pointerdown', beforeTap, true);
    return () => window.removeEventListener('pointerdown', beforeTap, true);
  }, [keepAddress, query]);

  // Debounce search query 300ms
  useEffect(() => {
    const t = setTimeout(() => setDebouncedQuery(query), 300);
    return () => clearTimeout(t);
  }, [query]);

  // Resolve center coordinates
  const centerLat = measureFrom === 'here' ? gpsLat ?? area.viewingLat : area.viewingLat;
  const centerLng = measureFrom === 'here' ? gpsLng ?? area.viewingLng : area.viewingLng;

  // The business map opened from here (Map, a place's View) looks around the same point.
  useEffect(() => {
    if (centerLat != null && centerLng != null) queryClient.setQueryData(queryKeys.discoverCenter(), { lat: centerLat, lng: centerLng });
  }, [centerLat, centerLng, queryClient]);

  // Map center helpers
  const homeCenter = useMemo<[number, number] | null>(
    () => (area.viewingLat != null && area.viewingLng != null ? [area.viewingLat, area.viewingLng] : null),
    [area.viewingLat, area.viewingLng],
  );
  const gpsCenter = useMemo<[number, number] | null>(
    () => (gpsLat != null && gpsLng != null ? [gpsLat, gpsLng] : null),
    [gpsLat, gpsLng],
  );

  // ── Universal search (extracted hook) ──────────────────────
  const searchCenter = useMemo(() => (homeCenter ? { lat: homeCenter[0], lng: homeCenter[1] } : null), [homeCenter]);
  const { uniResults, uniLoading, uniStale, uniError, retryUni, uniItems, uniItemsTotal } = useUniversalSearch(debouncedQuery, scope, showUniversalUI, searchCenter);

  // Resolve no-location state
  const noLocation = !homeLoading && area.areaStatus !== 'resolving' && (centerLat == null || centerLng == null);

  // ── Fetch businesses via useInfiniteQuery ─────────────────
  // Stable filter object for the query key — each combination caches independently.
  const discoverFilters = useMemo(() => ({
    centerLat,
    centerLng,
    radiusMiles: filters.radiusMiles,
    sort,
    query: debouncedQuery.trim(),
    categories: filters.categories.join(','),
    openNow: !!filters.openNow,
    workedNearby: !!filters.workedNearby,
    acceptsGigs: !!filters.acceptsGigs,
    newOnPantopus: !!filters.newOnPantopus,
    ratingMin: filters.ratingMin ?? null,
    foundingOnly: !!filters.foundingOnly,
    verifiedOnly: !!filters.verifiedOnly,
    viewerHomeId: viewerHome?.homeId ?? null,
  }), [centerLat, centerLng, filters, sort, debouncedQuery, viewerHome]);

  const enabled =
    showBusinessUI &&
    !homeLoading &&
    centerLat != null &&
    centerLng != null;

  const businessesQuery = useInfiniteQuery<
    DiscoverySearchResponse,
    Error,
    InfiniteData<DiscoverySearchResponse>,
    ReturnType<typeof queryKeys.discover>,
    number
  >({
    queryKey: queryKeys.discover('businesses', discoverFilters as Record<string, unknown>),
    initialPageParam: 1,
    queryFn: async ({ pageParam, signal }) => {
      const token = getAuthToken();
      if (!token) {
        router.push('/login');
        throw new Error('Not authenticated');
      }

      const params: Parameters<typeof api.businesses.searchNearbyBusinesses>[0] = {
        lat: centerLat as number,
        lng: centerLng as number,
        radius_miles: filters.radiusMiles,
        sort,
        page: pageParam,
        page_size: PAGE_SIZE,
        viewer_home_id: viewerHome?.homeId,
        open_now: filters.openNow || undefined,
        worked_nearby: filters.workedNearby || undefined,
        accepts_gigs: filters.acceptsGigs || undefined,
        new_on_pantopus: filters.newOnPantopus || undefined,
        rating_min: filters.ratingMin ?? undefined,
        founding_only: filters.foundingOnly || undefined,
        verified_only: filters.verifiedOnly || undefined,
      };

      if (filters.categories.length > 0) {
        params.categories = filters.categories.join(',');
      }
      if (debouncedQuery.trim()) {
        params.q = debouncedQuery.trim();
      }

      const res = await api.businesses.searchNearbyBusinesses(params);
      if (signal.aborted) throw new Error('aborted');
      return res;
    },
    getNextPageParam: (lastPage) =>
      lastPage?.pagination?.has_more ? (lastPage.pagination.page + 1) : undefined,
    enabled,
    staleTime: 30_000,
    // The last words' businesses stay until the next ones are here.
    placeholderData: keepPreviousData,
  });

  // Derived state (preserves the old useState shape consumed below)
  const results = useMemo<DiscoverySearchResult[]>(() => {
    const pages = businessesQuery.data?.pages ?? [];
    const seen = new Set<string>();
    const out: DiscoverySearchResult[] = [];
    for (const page of pages) {
      for (const r of page.results || []) {
        if (seen.has(r.business_user_id)) continue;
        seen.add(r.business_user_id);
        out.push(r);
      }
    }
    return out;
  }, [businessesQuery.data]);

  const lastPage = businessesQuery.data?.pages[businessesQuery.data.pages.length - 1];
  const totalCount = lastPage?.pagination.total_count ?? 0;
  const banner = lastPage?.banner ?? null;
  const hasMore = businessesQuery.hasNextPage ?? false;
  const loading = enabled && businessesQuery.isPending;
  const loadingMore = businessesQuery.isFetchingNextPage;
  // A failed search isn't an empty result; "no businesses" is the list's EmptyState.
  const error = businessesQuery.error
    ? (businessesQuery.error instanceof TypeError && businessesQuery.error.message.includes('fetch')
        ? 'Unable to reach the server. Check your connection and try again.'
        : "Couldn't load businesses. Try again.")
    : null;

  // Imperative refetch shim (preserves external API)
  const fetchBusinesses = useCallback(
    async (_pageNum: number, reset: boolean) => {
      if (reset) await businessesQuery.refetch();
      else await businessesQuery.fetchNextPage();
    },
    [businessesQuery],
  );

  // Infinite scroll
  useEffect(() => {
    if (!sentinelRef.current || !hasMore || !showBusinessUI) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0].isIntersecting && !loading && !loadingMore && hasMore) {
          void businessesQuery.fetchNextPage();
        }
      },
      { rootMargin: '300px' },
    );
    observer.observe(sentinelRef.current);
    return () => observer.disconnect();
  }, [businessesQuery, loading, loadingMore, hasMore, showBusinessUI]);

  // ── The business map, on what the list shows ──────────────
  const openBusinessMap = (miles: number | null) => router.push(doorwayMapHref({ words: query, intent, openNow: filters.openNow, miles }));

  // ── Contact handler ───────────────────────────────────────
  const handleContact = (businessUserId: string) => {
    const biz = results.find((r) => r.business_user_id === businessUserId);
    setChatTarget({ id: businessUserId, name: biz?.name || '' });
  };

  // ── Map pin handlers ──────────────────────────────────────
  const handleMapBusinessSelect = useCallback((marker: MapBusinessMarker) => {
    setChatTarget({ id: marker.business_user_id, name: marker.name });
  }, []);

  const handleMapGigSelect = useCallback(
    (gig: { id: string }) => {
      router.push(`/app/gigs/${gig.id}`);
    },
    [router],
  );

  // ── Grouped uni results for "All" scope ────────────────────
  const groupedUniResults = useMemo(() => {
    if (scope !== 'all') return null;
    const groups: { type: UnifiedResult['type']; label: string; items: UnifiedResult[] }[] = [
      { type: 'local_profile', label: 'Profiles', items: [] },
      { type: 'public_profile', label: 'Beacons', items: [] },
      { type: 'business', label: 'Businesses', items: [] },
      { type: 'task', label: 'Tasks', items: [] },
      { type: 'listing', label: 'Listings', items: [] },
    ];
    for (const r of uniResults) {
      const g = groups.find((g) => g.type === r.type);
      if (g) g.items.push(r);
    }
    return groups.filter((g) => g.items.length > 0);
  }, [scope, uniResults]);

  // Finding where the person is counts too: "No results found" showed until it was known.
  // With none on screen from the last words, neither is "No results" said for the ones still being looked for.
  const looking = query.trim() !== debouncedQuery.trim() || businessesQuery.isPlaceholderData;
  const showLoading = showBusinessUI && (loading || (looking && results.length === 0 && !error) || homeLoading || (area.areaStatus === 'resolving' && centerLat == null));

  // When switching scope, force map to list for non-business scopes
  useEffect(() => {
    if (showUniversalUI && viewMode === 'map') {
      setViewMode('list');
    }
  }, [showUniversalUI, viewMode]);

  return {
    // Viewer / location
    viewerHome,
    homeLoading,
    hasHome,
    noLocation,
    useMyLocation: area.useCurrentArea,
    homeCenter,
    areaLabel: area.viewingLabel,
    areaChanged: area.retryResolveArea,
    gpsCenter,

    // Search
    query,
    setQuery,
    debouncedQuery,
    scope,
    setScope,
    intent,
    setIntent,

    // Trust Lens
    sort,
    setSort,

    // Filters
    filters,
    setFilters,
    filtersCollapsed,
    setFiltersCollapsed,

    // Business results
    results,
    loading,
    loadingMore,
    hasMore,
    totalCount,
    banner,
    error,
    fetchBusinesses,

    // Universal results
    uniResults,
    uniLoading,
    uniStale,
    uniError,
    retryUni,
    uniItems,
    uniItemsTotal,
    showUniResults,
    groupedUniResults,

    // Chat target
    chatTarget,
    setChatTarget,
    handleContact,

    // View mode
    viewMode,
    setViewMode,
    isMapView,
    isListView,

    // Map
    mapLayers,
    setMapLayers,
    measureFrom,
    setMeasureFrom: pickMeasureFrom,
    handleMapBusinessSelect,
    handleMapGigSelect,
    openBusinessMap,

    // Derived
    isBusinessMode,
    showBusinessUI,
    showUniversalUI,
    showLoading,

    // Refs
    sentinelRef,
  };
}
