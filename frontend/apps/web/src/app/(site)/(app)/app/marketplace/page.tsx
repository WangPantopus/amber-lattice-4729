'use client';

import React, { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { savedChanged, savedHref, savedToast } from '@/components/saved/saved';
import { toast } from '@/components/ui/toast-store';
import { keepPreviousData, useInfiniteQuery, useQuery, useQueryClient, useMutation, type InfiniteData } from '@tanstack/react-query';
import dynamic from 'next/dynamic';
import * as api from '@pantopus/api';
import { getAuthToken } from '@pantopus/api';
import MarketplaceSnapshotCard from '@/components/dashboard/MarketplaceSnapshotCard';
import type {
  Listing,
  ListingLayer,
  MarketplaceBrowseParams,
  MarketplaceBrowseResponse,
  MarketplaceDiscoverResponse,
} from '@pantopus/api';
import { queryKeys } from '@/lib/query-keys';

import { Store, ArrowUpDown, Bookmark, Clock, Navigation, TrendingDown, TrendingUp, Check, Maximize2, Minimize2, X } from 'lucide-react';
import ListingCard from './ListingCard';
import MarketplaceTabs from './MarketplaceTabs';
import FilterPillBar from './FilterPillBar';
import CreateListingModal from './CreateListingModal';
import SnapSellListingModal from './SnapSellListingModal';
import type { SnapSellListingBootstrap } from './snapSellTypes';
import MarketplaceDiscoveryFeed from '@/components/marketplace-browse/MarketplaceDiscoveryFeed';
import MarketplaceSearch from '@/components/marketplace-browse/MarketplaceSearch';
import NewListingsBanner from '@/components/marketplace-browse/NewListingsBanner';
import SaveSearch, { PRICE_RANGES, type ItemSearch } from '@/components/marketplace-browse/SaveSearch';
import FindItemLink from '@/components/deals/items/FindItemLink';
import { useSocketEvent } from '@/hooks/useSocket';
import { useRadiusSuggestion } from '@/hooks/useRadiusSuggestion';
import { CATEGORIES, LAYER_LABELS, type MarketplaceTab, type FilterPillKey } from './constants';
import { CategoryIcon } from './iconMap';
import EmptyState from '@/components/ui/EmptyState';
import ErrorState from '@/components/ui/ErrorState';
import LoadingSkeleton from '@/components/ui/LoadingSkeleton';
import ChangeLocationModal from '@/components/hub/ChangeLocationModal';

const MarketplaceMap = dynamic(() => import('./MarketplaceMap'), { ssr: false });

// ── Helpers ──────────────────────────────────────────────────

const DEFAULT_RADIUS_MILES = 100;
const GLOBAL_RADIUS_MILES = 25000;
const METERS_PER_MILE = 1609.344;
const WORLD_BOUNDS = { south: -90, west: -180, north: 90, east: 180 };

function clamp(value: number, min: number, max: number) {
  return Math.min(Math.max(value, min), max);
}

/** Convert center coords and radius to API bounds. */
function boundsFromCenter(lat: number, lng: number, radiusMiles = DEFAULT_RADIUS_MILES) {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return WORLD_BOUNDS;

  const radius = Number.isFinite(radiusMiles) && radiusMiles > 0
    ? radiusMiles
    : DEFAULT_RADIUS_MILES;
  if (radius >= GLOBAL_RADIUS_MILES) return WORLD_BOUNDS;

  const latDelta = radius / 69;
  const cosLat = Math.max(Math.abs(Math.cos((lat * Math.PI) / 180)), 0.01);
  const lngDelta = radius / (69 * cosLat);
  const west = lng - lngDelta;
  const east = lng + lngDelta;

  return {
    south: clamp(lat - latDelta, -90, 90),
    north: clamp(lat + latDelta, -90, 90),
    west: west < -180 || east > 180 || lngDelta >= 180 ? -180 : west,
    east: west < -180 || east > 180 || lngDelta >= 180 ? 180 : east,
  };
}

function formatRadiusLabel(miles: number): string {
  return miles === GLOBAL_RADIUS_MILES ? 'Global' : `${miles} mi`;
}

type Bounds = { south: number; west: number; north: number; east: number };
type NearestActivityCenter = { latitude: number; longitude: number };
type MarketplaceBrowseResponseWithNearest = MarketplaceBrowseResponse & {
  nearest_activity_center?: NearestActivityCenter | null;
};
type SortKey = 'newest' | 'nearest' | 'price_low' | 'price_high';
type NewListingEvent = {
  id: string;
  category?: string;
  layer?: string;
  listing_type?: string;
  latitude?: number | null;
  longitude?: number | null;
  is_free?: boolean;
  is_wanted?: boolean;
};

const MAX_DEDUP_IDS = 100;

const PRICE_PILL_KEYS: FilterPillKey[] = ['price_0_25', 'price_25_100', 'price_100_up'];

const SORT_OPTIONS: { key: SortKey; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { key: 'newest', label: 'Newest', icon: Clock },
  { key: 'nearest', label: 'Nearest', icon: Navigation },
  { key: 'price_low', label: 'Price: Low → High', icon: TrendingDown },
  { key: 'price_high', label: 'Price: High → Low', icon: TrendingUp },
];

/** A saved search opens here as it was saved: services/saved/savedList.js builds the address. */
function savedSearchFrom(params: URLSearchParams) {
  const asked = (key: string) => (Number(params.get(key)) > 0 ? Number(params.get(key)) : null);
  const layer = params.get('layer');
  const [min, max] = [asked('min_price'), asked('max_price')];
  const range = PRICE_PILL_KEYS.find((key) => {
    const price: { min_price?: number; max_price?: number } = PRICE_RANGES[key as keyof typeof PRICE_RANGES];
    return (min !== null || max !== null) && (price.min_price ?? null) === min && (price.max_price ?? null) === max;
  });
  const filters: FilterPillKey[] = [];
  if (params.get('free')) filters.push('free');
  if (params.get('wanted')) filters.push('wanted');
  if (range) filters.push(range);
  return {
    search: params.get('search') ?? '',
    category: CATEGORIES.find((known) => known.key === params.get('category'))?.key ?? 'all',
    tab: (layer === 'gigs' ? 'gigs' : 'near') as MarketplaceTab,
    layer: layer && layer !== 'gigs' && layer in LAYER_LABELS ? (layer as ListingLayer) : null,
    filters,
    within: asked('within'),
  };
}

export default function MarketplacePage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const queryClient = useQueryClient();
  const [opened] = useState(() => savedSearchFrom(searchParams));

  // ── View + filter state ──────────────────────────────────────
  // The map shows its own area; a saved search's distance is the grid's.
  const [viewMode, setViewMode] = useState<'grid' | 'map'>(opened.within ? 'grid' : 'map');
  const [searchQuery, setSearchQuery] = useState(opened.search);
  const [debouncedSearch, setDebouncedSearch] = useState(searchQuery);
  const [category, setCategory] = useState<string>(opened.category);
  const [activeTab, setActiveTab] = useState<MarketplaceTab>(opened.tab);
  const [activeFilters, setActiveFilters] = useState<FilterPillKey[]>(opened.filters);
  // Goods, Rentals or Vehicles: a phone saves a search with one, and nothing on this page picks one.
  const [layer, setLayer] = useState<ListingLayer | null>(opened.layer);
  const [sort, setSort] = useState<SortKey>('newest');
  const [selectedListingId, setSelectedListingId] = useState<string | null>(null);

  // ── Bounds (source of truth for Browse Mode queries) ─────────
  const [activeBounds, setActiveBounds] = useState<Bounds | null>(null);
  const [userLocation, setUserLocation] = useState<{ latitude: number; longitude: number } | null>(null);
  const [areaName, setAreaName] = useState<string | null>(null);
  /** The town alone: what a listing posted here says of its place. */
  const [town, setTown] = useState<string | null>(null);
  const [radiusMiles, setRadiusMiles] = useState(DEFAULT_RADIUS_MILES);

  const [locationResolved, setLocationResolved] = useState(false);
  const [locationVersion, setLocationVersion] = useState(0);
  const [choosingLocation, setChoosingLocation] = useState(false);
  const [askForPlace, setAskForPlace] = useState(false);

  // ── UI state ─────────────────────────────────────────────────
  const [showCategoryModal, setShowCategoryModal] = useState(false);
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [showSnapSellModal, setShowSnapSellModal] = useState(false);
  const [snapSellBootstrap, setSnapSellBootstrap] = useState<SnapSellListingBootstrap | null>(null);
  const [showSortDropdown, setShowSortDropdown] = useState(false);

  const sentinelRef = useRef<HTMLDivElement>(null);
  const searchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // ── Real-time new listings banner ──────────────────────────
  const [newListingCount, setNewListingCount] = useState(0);
  const newListingCountRef = useRef(0);
  const seenIdsRef = useRef(new Set<string>());

  useSocketEvent<NewListingEvent>('listing:new', useCallback((data: NewListingEvent) => {
    // Dedup: skip if already seen
    if (!data.id || seenIdsRef.current.has(data.id)) return;
    seenIdsRef.current.add(data.id);
    if (seenIdsRef.current.size > MAX_DEDUP_IDS) {
      const first = seenIdsRef.current.values().next().value;
      if (first !== undefined) seenIdsRef.current.delete(first);
    }

    // Check bounds: listing must be within activeBounds (or be remote when remote pill active)
    const isRemote = data.latitude == null || data.longitude == null;
    const remoteActive = activeFilters.includes('remote');

    if (remoteActive) {
      // Remote pill → only count NULL-coordinate listings
      if (!isRemote) return;
    } else if (activeBounds) {
      // Normal view → listing must be within current map bounds
      if (isRemote) return; // remote listings don't match bounded views
      if (
        data.latitude! < activeBounds.south || data.latitude! > activeBounds.north ||
        data.longitude! < activeBounds.west || data.longitude! > activeBounds.east
      ) return;
    }

    // Check category filter
    if (category !== 'all' && data.category !== category) return;

    // Check tab/layer filter
    if (activeTab === 'gigs' && data.layer !== 'gigs') return;
    if (layer && data.layer !== layer) return;

    // Check filter pills
    if (activeFilters.includes('free') && !data.is_free) return;
    if (activeFilters.includes('wanted') && !data.is_wanted) return;

    newListingCountRef.current += 1;
    setNewListingCount(newListingCountRef.current);
  }, [activeBounds, category, activeTab, activeFilters, layer]));

  const handleNewListingsDismiss = useCallback(() => {
    newListingCountRef.current = 0;
    setNewListingCount(0);
  }, []);

  // ── Derived mode ─────────────────────────────────────────────
  const hasActiveFilters = activeFilters.length > 0 || category !== 'all' || layer !== null || activeTab !== 'global';
  // "Discovery" uses GET /discover (curated sections). On the default Global Finds tab that hid the
  // real browse grid and showed an empty curated state while /browse had listings. Global must use
  // unified browse (with expanded bounds in buildBrowseParams), same as map view.
  const isDiscovery =
    !hasActiveFilters && !searchQuery && viewMode === 'grid' && activeTab !== 'global';
  const isMapView = viewMode === 'map';
  const isGridView = viewMode === 'grid';

  const activeCategory = CATEGORIES.find(c => c.key === category) || CATEGORIES[0];

  // ── Build filter params for /browse ──────────────────────────
  const buildBrowseParams = useCallback((bounds: Bounds, cursorValue?: string | null): MarketplaceBrowseParams => {
    const params: MarketplaceBrowseParams = {
      south: bounds.south,
      west: bounds.west,
      north: bounds.north,
      east: bounds.east,
      sort,
      limit: 40,
    };

    if (cursorValue) params.cursor = cursorValue;
    if (category !== 'all') params.category = category;
    if (debouncedSearch.trim().length >= 2) params.search = debouncedSearch.trim();

    // Tab-based params
    if (activeTab === 'gigs') params.layer = 'gigs';
    else if (layer) params.layer = layer;
    if (activeTab === 'global') {
      // Expand bounds significantly for global tab
      const latMid = (bounds.south + bounds.north) / 2;
      const lngMid = (bounds.west + bounds.east) / 2;
      const globalBounds = boundsFromCenter(latMid, lngMid, 25000);
      params.south = globalBounds.south;
      params.north = globalBounds.north;
      params.west = globalBounds.west;
      params.east = globalBounds.east;
    }

    // Filter pills
    for (const f of activeFilters) {
      switch (f) {
        case 'free': params.is_free = true; break;
        case 'wanted': params.is_wanted = true; break;
        case 'nearby':
          if (userLocation) {
            const nearBounds = boundsFromCenter(userLocation.latitude, userLocation.longitude, 1);
            params.south = nearBounds.south;
            params.north = nearBounds.north;
            params.west = nearBounds.west;
            params.east = nearBounds.east;
          }
          params.include_remote = false;
          break;
        case 'remote':
          params.remote_only = true;
          break;
        case 'new_today': {
          const startOfDay = new Date();
          startOfDay.setHours(0, 0, 0, 0);
          params.created_after = startOfDay.toISOString();
          break;
        }
        case 'price_0_25':
          params.min_price = 0;
          params.max_price = 25;
          break;
        case 'price_25_100':
          params.min_price = 25;
          params.max_price = 100;
          break;
        case 'price_100_up':
          params.min_price = 100;
          break;
      }
    }

    // Sort-specific: add ref_lat/ref_lng for nearest
    if (sort === 'nearest' && userLocation) {
      params.ref_lat = userLocation.latitude;
      params.ref_lng = userLocation.longitude;
    }

    return params;
  }, [sort, category, debouncedSearch, activeTab, activeFilters, layer, userLocation]);

  // ── Stable query filter object for cache keying ────────────
  const browseFilters = useMemo(() => ({
    bounds: activeBounds,
    category,
    search: debouncedSearch.trim(),
    tab: activeTab,
    filters: activeFilters,
    layer,
    sort,
    userLocation,
  }), [activeBounds, category, debouncedSearch, activeTab, activeFilters, layer, sort, userLocation]);

  // What "Save this search" keeps. "New Today" isn't part of it: its alerts are only about new items. "Remote" items are
  // nowhere, so no distance reaches them.
  const itemSearch = useMemo<ItemSearch | null>(() => {
    const query = debouncedSearch.trim().length >= 2 ? debouncedSearch.trim() : '';
    const range = PRICE_PILL_KEYS.find((key) => activeFilters.includes(key));
    const filters: ItemSearch['filters'] = {
      ...(category !== 'all' ? { category } : {}),
      ...(activeTab === 'gigs' ? { layer: 'gigs' } : layer ? { layer } : {}),
      ...(activeFilters.includes('free') ? { is_free: true } : {}),
      ...(activeFilters.includes('wanted') ? { is_wanted: true } : {}),
      ...(range ? PRICE_RANGES[range as keyof typeof PRICE_RANGES] : {}),
    };
    if (activeFilters.includes('remote') || (!query && !Object.keys(filters).length)) return null;
    return { query, filters };
  }, [debouncedSearch, category, activeTab, layer, activeFilters]);

  // ── Browse: useInfiniteQuery keyed by filters ──────────────
  const browseQuery = useInfiniteQuery<
    MarketplaceBrowseResponseWithNearest,
    Error,
    InfiniteData<MarketplaceBrowseResponseWithNearest>,
    ReturnType<typeof queryKeys.marketplace>,
    string | null
  >({
    queryKey: queryKeys.marketplace('browse', browseFilters as Record<string, any>),
    initialPageParam: null,
    queryFn: async ({ pageParam, signal }) => {
      if (!activeBounds) throw new Error('No bounds');
      const token = getAuthToken();
      if (!token) {
        router.push('/login');
        throw new Error('Not authenticated');
      }
      const params = buildBrowseParams(activeBounds, pageParam);
      const result = await api.listings.browseListings(params);
      if (signal.aborted) throw new Error('aborted');
      return result;
    },
    getNextPageParam: (lastPage) =>
      lastPage?.pagination?.has_more ? lastPage.pagination.next_cursor || null : undefined,
    enabled: !!activeBounds && !!userLocation && !isDiscovery,
    // The last listings stay until the next ones are here.
    placeholderData: keepPreviousData,
    staleTime: 30_000,
  });

  // ── Discover: curated sections ─────────────────────────────
  const discoverQuery = useQuery<MarketplaceDiscoverResponse>({
    queryKey: queryKeys.marketplace('discover', {
      lat: userLocation?.latitude ?? null,
      lng: userLocation?.longitude ?? null,
      radiusMiles,
    } as Record<string, any>),
    queryFn: async ({ signal }) => {
      if (!userLocation) throw new Error('No userLocation');
      const result = await api.listings.discoverListings({
        lat: userLocation.latitude,
        lng: userLocation.longitude,
        radius: Math.round(radiusMiles * METERS_PER_MILE),
      });
      if (signal.aborted) throw new Error('aborted');
      return result;
    },
    enabled: !!userLocation && isDiscovery,
    staleTime: 30_000,
  });

  // ── Derived state (preserves the old useState shape) ───────
  const browseListings = useMemo<Listing[]>(() => {
    const pages = browseQuery.data?.pages ?? [];
    const seen = new Set<string>();
    const out: Listing[] = [];
    for (const page of pages) {
      for (const l of page?.listings || []) {
        if (seen.has(l.id)) continue;
        seen.add(l.id);
        out.push(l);
      }
    }
    return out;
  }, [browseQuery.data]);

  const lastBrowsePage = browseQuery.data?.pages[browseQuery.data.pages.length - 1];
  const totalInBounds = lastBrowsePage?.meta?.total_in_bounds || browseListings.length;
  const nearestActivityCenter = lastBrowsePage?.nearest_activity_center ?? null;
  const hasMore = browseQuery.hasNextPage ?? false;
  const loading = isDiscovery ? discoverQuery.isPending : browseQuery.isPending;
  const loadingMore = browseQuery.isFetchingNextPage;
  const discoverData = discoverQuery.data ?? null;
  const visibleListingCount = Math.max(totalInBounds, browseListings.length);
  // How many the words found, once that answer is in: "No listings found" waits for it, and a failed read never says it.
  const foundCount = !isDiscovery && browseQuery.isSuccess && !browseQuery.isPlaceholderData && searchQuery.trim() === debouncedSearch.trim()
    ? browseListings.length : undefined;
  // A pending or failed first read has no count: it isn't "0 listings".
  const listingCountKnown = browseQuery.isSuccess || browseListings.length > 0;
  const radiusSuggestionEnabled =
    isGridView &&
    !isDiscovery &&
    activeTab !== 'global' &&
    activeFilters.length === 0 &&
    layer === null &&
    debouncedSearch.trim().length === 0 &&
    !loading &&
    !browseQuery.isError &&
    userLocation != null;
  const radiusSuggestion = useRadiusSuggestion(
    visibleListingCount,
    radiusMiles,
    setRadiusMiles,
    {
      enabled: radiusSuggestionEnabled,
      singularLabel: 'listing',
      pluralLabel: 'listings',
    }
  );

  // ── Snapshot stats ─────────────────────────────────────────
  // In view is the same total the map chip shows. New in 24h is counted from the loaded
  // pages, so it is only exact once nothing is left to load, or once newest-first pages
  // already reach listings older than a day; otherwise it is a floor ("N+").
  const marketplaceSnapshot = useMemo(() => {
    const cutoff = Date.now() - 24 * 60 * 60 * 1000;
    const isNew = (listing: { created_at?: string | null }) => {
      const created = Date.parse(listing.created_at ?? '');
      return Number.isFinite(created) && created >= cutoff;
    };
    const newCount = browseListings.filter(isNew).length;
    const oldestLoaded = browseListings[browseListings.length - 1];
    const complete = !hasMore || (sort === 'newest' && oldestLoaded != null && !isNew(oldestLoaded));
    return { inView: visibleListingCount, newIn24h: complete ? `${newCount}` : `${newCount}+` };
  }, [browseListings, hasMore, sort, visibleListingCount]);

  // ── New listings banner tap → refetch browse ──────────────
  const handleNewListingsTap = useCallback(() => {
    newListingCountRef.current = 0;
    setNewListingCount(0);
    void browseQuery.refetch();
  }, [browseQuery]);

  // Clear new-listings counter on fresh load (filter/bounds change → new key)
  useEffect(() => {
    newListingCountRef.current = 0;
    setNewListingCount(0);
  }, [activeBounds, category, activeTab, activeFilters, layer, sort, debouncedSearch]);

  // ── Viewing Location/geolocation → initial bounds ───────────
  useEffect(() => {
    let cancelled = false;

    const applyLocation = (loc: { latitude: number; longitude: number }, areaRadius = DEFAULT_RADIUS_MILES, name: string | null = null, itsTown: string | null = null) => {
      if (cancelled) return;
      // A saved search looks as far as it was saved to, until another area is chosen.
      const radius = (locationVersion === 0 && opened.within) || areaRadius;
      setAreaName(name);
      setTown(itsTown);
      setLocationResolved(true);
      setUserLocation(loc);
      setRadiusMiles(radius);
      setActiveBounds(boundsFromCenter(loc.latitude, loc.longitude, radius));
    };

    const applyFallbackLocation = () => {
      if (!cancelled) { setLocationResolved(true); setUserLocation(null); setActiveBounds(null); }
    };

    (async () => {
      try {
        const resolved = await api.location.resolveLocation();
        const vl = resolved?.viewingLocation;
        if (vl && Number.isFinite(vl.latitude) && Number.isFinite(vl.longitude) && vl.latitude != null && vl.longitude != null) {
          applyLocation(
            { latitude: vl.latitude, longitude: vl.longitude },
            vl.radiusMiles || DEFAULT_RADIUS_MILES,
            [vl.city, vl.state].filter(Boolean).join(', ') || vl.label || null,
            [vl.city, vl.state].filter(Boolean).join(', ') || null
          );
          return;
        }
      } catch {
        // Fall back to browser geolocation below.
      }

      // Where they are, when this browser shares it already, or on their tap ("Use my location"): it is never asked for by itself.
      const shared = askForPlace || (await navigator.permissions?.query({ name: 'geolocation' as PermissionName }).then((one) => one.state === 'granted', () => false));
      if (!navigator.geolocation || !shared) {
        applyFallbackLocation();
        return;
      }

      navigator.geolocation.getCurrentPosition(
        (pos) => {
          applyLocation({
            latitude: pos.coords.latitude,
            longitude: pos.coords.longitude,
          });
        },
        applyFallbackLocation,
        { enableHighAccuracy: false, timeout: 10000 }
      );
    })();

    return () => {
      cancelled = true;
    };
  }, [locationVersion, opened.within, askForPlace]);

  useEffect(() => {
    if (viewMode !== 'grid' || !userLocation || activeTab === 'global') return;
    setActiveBounds(boundsFromCenter(userLocation.latitude, userLocation.longitude, radiusMiles));
  }, [viewMode, userLocation, radiusMiles, activeTab]);

  // ── Auto-open create modal via ?create=true ──────────────────
  useEffect(() => {
    if (searchParams.get('create') === 'true') {
      setShowCreateModal(true);
      router.replace('/app/marketplace', { scroll: false });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ── Open create modal from AI draft ──────────────────────────
  useEffect(() => {
    const handler = () => setShowCreateModal(true);
    window.addEventListener('ai:open-listing-modal', handler);
    return () => window.removeEventListener('ai:open-listing-modal', handler);
  }, []);

  // ── Debounced search (key-driven refetch via React Query) ───
  // Updating debouncedSearch changes the query key, which triggers
  // a new fetch automatically. In-flight fetches for old keys are
  // discarded by React Query.
  useEffect(() => {
    if (searchTimerRef.current) clearTimeout(searchTimerRef.current);
    searchTimerRef.current = setTimeout(() => {
      setDebouncedSearch(searchQuery);
    }, 400);
    return () => { if (searchTimerRef.current) clearTimeout(searchTimerRef.current); };
  }, [searchQuery]);

  // ── Map bounds change → re-fetch browse ──────────────────────
  const handleBoundsChange = useCallback((bounds: Bounds) => {
    setActiveBounds(bounds);
    // Key change triggers browseQuery refetch automatically
  }, []);

  // ── Search submit (from autocomplete selection) ─────────────
  const handleSearchSubmit = useCallback((query: string) => {
    setSearchQuery(query);
    // The debounced search effect will handle the fetch
  }, []);

  // ── Expand bounds 2x (zero-results helper) ─────────────────
  const handleExpandBounds = useCallback(() => {
    if (!activeBounds) return;
    const latMid = (activeBounds.south + activeBounds.north) / 2;
    const lngMid = (activeBounds.west + activeBounds.east) / 2;
    const latSpan = activeBounds.north - activeBounds.south;
    const lngSpan = activeBounds.east - activeBounds.west;
    setActiveBounds({
      south: latMid - latSpan,
      north: latMid + latSpan,
      west: lngMid - lngSpan,
      east: lngMid + lngSpan,
    });
  }, [activeBounds]);

  // ── Infinite scroll (cursor pagination via fetchNextPage) ────
  useEffect(() => {
    const sentinel = sentinelRef.current;
    if (!sentinel) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0].isIntersecting && hasMore && !loading && !browseQuery.isFetching && !browseQuery.isError) {
          void browseQuery.fetchNextPage({ cancelRefetch: false });
        }
      },
      { threshold: 0.1 }
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [hasMore, loading, loadingMore, browseQuery]);

  // ── View mode toggle ────────────────────────────────────────
  const handleViewToggle = useCallback((mode: 'grid' | 'map') => {
    setViewMode(mode);
  }, []);

  // ── Optimistic save toggle ──────────────────────────────────
  const browseKey = queryKeys.marketplace('browse', browseFilters as Record<string, any>);

  // Mutate a single listing in the paginated cache.
  const updateListingInCache = useCallback((listingId: string, patch: (l: Listing) => Listing) => {
    queryClient.setQueryData<InfiniteData<MarketplaceBrowseResponseWithNearest>>(browseKey, (old) => {
      if (!old) return old;
      return {
        ...old,
        pages: old.pages.map((page) => ({
          ...page,
          listings: (page.listings || []).map((l) => (l.id === listingId ? patch(l) : l)),
        })),
      };
    });
  }, [queryClient, browseKey]);

  // ── Save listing (useMutation with optimistic + rollback) ──
  // What the tap asked for, kept past the card's own flip: a request sent twice changes nothing.
  const wantSaved = useRef(new Map<string, boolean>());
  const saveMutation = useMutation({
    mutationFn: (listingId: string) => api.listings.toggleSave(listingId, wantSaved.current.get(listingId)),
    onMutate: (listingId) => {
      const current = browseListings.find((l) => l.id === listingId);
      const wasSaved = current?.userHasSaved ?? false;
      const savedCount = current?.save_count ?? 0;
      updateListingInCache(listingId, (l) => ({
        ...l,
        userHasSaved: !l.userHasSaved,
        save_count: l.userHasSaved ? Math.max((l.save_count || 1) - 1, 0) : (l.save_count || 0) + 1,
      }));
      return { listingId, wasSaved, savedCount };
    },
    onSuccess: ({ saved, saveCount }, listingId) => {
      savedToast(saved, (path) => router.push(path), 'items');
      savedChanged(queryClient);
      updateListingInCache(listingId, (l) => ({
        ...l,
        userHasSaved: saved,
        save_count: saveCount ?? l.save_count,
      }));
    },
    onError: (_err, _listingId, context) => {
      if (!context) return;
      toast.error(context.wasSaved ? 'Couldn’t take it off Saved. Try again.' : 'Couldn’t save this item. Try again.');
      updateListingInCache(context.listingId, (l) => ({
        ...l,
        userHasSaved: context.wasSaved,
        save_count: context.savedCount,
      }));
    },
  });

  const handleSave = (listingId: string) => {
    wantSaved.current.set(listingId, !(browseListings.find((l) => l.id === listingId)?.userHasSaved ?? false));
    saveMutation.mutate(listingId);
  };

  // ── Filter pill toggle ──────────────────────────────────────
  const handleFilterToggle = (key: FilterPillKey) => {
    if (key === 'all') {
      setActiveFilters([]);
    } else {
      setActiveFilters(prev => {
        const isActive = prev.includes(key);
        if (isActive) return prev.filter(f => f !== key);
        // Price pills are mutually exclusive with each other and with 'free'
        const isPriceKey = PRICE_PILL_KEYS.includes(key);
        const isFreeKey = key === 'free';
        let base = prev;
        if (isPriceKey) {
          base = base.filter(f => !PRICE_PILL_KEYS.includes(f) && f !== 'free');
        } else if (isFreeKey) {
          base = base.filter(f => !PRICE_PILL_KEYS.includes(f));
        }
        return [...base, key];
      });
    }
  };

  // ── Tab change ──────────────────────────────────────────────
  const handleTabChange = (tab: MarketplaceTab) => {
    setActiveTab(tab);
    setActiveFilters([]);
    setLayer(null);
  };

  const handleSnapSellBootstrapConsumed = useCallback(() => {
    setSnapSellBootstrap(null);
  }, []);

  const handleSnapSellComplete = useCallback((bootstrap: SnapSellListingBootstrap) => {
    setSnapSellBootstrap(bootstrap);
    setShowSnapSellModal(false);
    setShowCreateModal(true);
  }, []);

  useEffect(() => {
    if (searchParams.get('snapSell') !== '1') return;
    setShowSnapSellModal(true);
    router.replace('/app/marketplace', { scroll: false });
  }, [searchParams, router]);

  // ── Handle listing created ──────────────────────────────────
  const handleListingCreated = () => {
    void browseQuery.refetch();
  };

  // ── Listing selection (map pin click → highlight in grid) ────
  const handleListingSelect = useCallback((id: string | null) => {
    setSelectedListingId(id);
  }, []);

  // ── View toggle buttons (shared between map/grid headers) ────
  const ViewToggle = (
    <div role="group" aria-label="View mode" className="flex rounded-lg border border-app-border overflow-hidden">
      <button
        onClick={() => handleViewToggle('grid')}
        aria-pressed={isGridView}
        className={`px-3 py-1.5 text-xs font-semibold transition ${
          isGridView ? 'bg-primary-600 text-white' : 'bg-app-surface-sunken text-app-text-secondary hover:bg-app-hover'
        }`}
      >
        Grid
      </button>
      <button
        onClick={() => handleViewToggle('map')}
        aria-pressed={isMapView}
        className={`px-3 py-1.5 text-xs font-semibold transition ${
          isMapView ? 'bg-primary-600 text-white' : 'bg-app-surface-sunken text-app-text-secondary hover:bg-app-hover'
        }`}
      >
        Map
      </button>
    </div>
  );

  // ── Sort selector ────────────────────────────────────────────
  const activeSortOption = SORT_OPTIONS.find(o => o.key === sort) || SORT_OPTIONS[0];

  // Saved items are in Saved, with everything else a person saved; this is the way to them.
  const SavedLink = (
    <button
      onClick={() => router.push(savedHref('items'))}
      className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-app-border bg-app-surface text-xs font-medium text-app-text-strong hover:bg-app-hover"
    >
      <Bookmark className="w-3.5 h-3.5 text-app-text-muted" />
      Saved
    </button>
  );

  // The filters, and saving what they and the words look for.
  const Filters = (
    <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
      <div className="flex min-w-0 gap-2 overflow-x-auto scrollbar-hide">
        {layer && (
          <button
            onClick={() => setLayer(null)}
            aria-label={`Remove the filter ${LAYER_LABELS[layer]}`}
            className="inline-flex flex-shrink-0 items-center gap-1 self-start rounded-full bg-app-text px-3 py-1.5 text-xs font-semibold text-app-surface dark:bg-white dark:text-gray-900"
          >
            {LAYER_LABELS[layer]}
            <X className="h-3 w-3" aria-hidden />
          </button>
        )}
        <FilterPillBar activeFilters={activeFilters} onToggle={handleFilterToggle} />
      </div>
      {userLocation && (
        <SaveSearch
          search={itemSearch}
          place={{ ...userLocation, label: areaName }}
          radiusMiles={activeFilters.includes('nearby') ? 1 : activeTab === 'global' ? GLOBAL_RADIUS_MILES : radiusMiles}
        />
      )}
      <FindItemLink search={itemSearch} />
    </div>
  );

  const SortSelector = !isDiscovery ? (
    <div className="relative">
      <button
        onClick={() => setShowSortDropdown(prev => !prev)}
        className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-app-border bg-app-surface text-xs font-medium text-app-text-strong hover:bg-app-hover"
        aria-label="Sort listings"
      >
        <ArrowUpDown className="w-3.5 h-3.5 text-app-text-muted" />
        {activeSortOption.label}
      </button>
      {showSortDropdown && (
        <>
          <div className="fixed inset-0 z-[999]" onClick={() => setShowSortDropdown(false)} />
          <div className="absolute right-0 top-full mt-1 bg-app-surface border border-app-border rounded-lg shadow-lg z-[1000] py-1 min-w-[200px]">
            {SORT_OPTIONS.map(opt => {
              const Icon = opt.icon;
              const isActive = sort === opt.key;
              return (
                <button
                  key={opt.key}
                  onClick={() => { setSort(opt.key); setShowSortDropdown(false); }}
                  className={`w-full flex items-center gap-2.5 px-4 py-2.5 text-sm hover:bg-app-hover ${isActive ? 'text-primary-600 font-semibold' : 'text-app-text-strong'}`}
                >
                  <Icon className={`w-4 h-4 ${isActive ? 'text-primary-600' : 'text-app-text-muted'}`} />
                  <span className="flex-1 text-left">{opt.label}</span>
                  {isActive && <Check className="w-4 h-4 text-primary-600" />}
                </button>
              );
            })}
          </div>
        </>
      )}
    </div>
  ) : null;

  // ── Category modal (shared) ──────────────────────────────────
  const CategoryModal = showCategoryModal ? (
    <div className="fixed inset-0 bg-black/30 z-[1000] flex items-end sm:items-center justify-center" onClick={() => setShowCategoryModal(false)} role="dialog" aria-modal="true" aria-label="Select category">
      <div className="bg-app-surface rounded-t-2xl sm:rounded-2xl w-full max-w-md p-6 max-h-[80vh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between mb-5">
          <h3 className="text-lg font-semibold text-app-text">Category</h3>
          <button onClick={() => setShowCategoryModal(false)} className="text-app-text-muted hover:text-app-text-secondary">
            <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg>
          </button>
        </div>
        <div className="grid grid-cols-4 gap-3">
          {CATEGORIES.map((c) => {
            const isActive = category === c.key;
            return (
              <button key={c.key} onClick={() => { setCategory(c.key); setShowCategoryModal(false); }} className="flex flex-col items-center gap-1.5 p-3 rounded-xl transition">
                <div className={`w-12 h-12 rounded-full flex items-center justify-center transition ${isActive ? 'bg-primary-600 text-white' : 'bg-app-surface-sunken text-app-text-secondary'}`}><CategoryIcon name={c.emoji} className="w-5 h-5" /></div>
                <span className={`text-xs font-medium ${isActive ? 'text-primary-600' : 'text-app-text-secondary'}`}>{c.label}</span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  ) : null;

  if (!userLocation && locationResolved) return (
    <div className="p-6 text-center text-app-text-secondary">
      <p>Choose a location to see nearby listings.</p>
      <div className="mt-3 flex flex-wrap justify-center gap-x-6 gap-y-2">
        <button className="min-h-[44px] text-primary-600 font-semibold" onClick={() => setChoosingLocation(true)}>Choose location</button>
        <button className="min-h-[44px] text-primary-600 font-semibold" onClick={() => { setAskForPlace(true); setLocationVersion((v) => v + 1); }}>Use my location</button>
      </div>
      {choosingLocation && <ChangeLocationModal onClose={() => setChoosingLocation(false)} onLocationChanged={() => setLocationVersion(v => v + 1)} />}
    </div>
  );

  // ── MAP VIEW ────────────────────────────────────────────────
  if (isMapView) {
    return (
      <div className="min-h-screen bg-app">
        <div>
          {/* Header */}
          <div className="bg-app-surface border-b border-app-border-subtle">
            <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2">
              <div className="flex items-center gap-3">
                <h1 className="text-lg font-bold text-app-text">Marketplace</h1>
                {ViewToggle}
              </div>
              <div className="flex items-center gap-2">
                {SavedLink}
                {SortSelector}
                <button
                  onClick={() => setShowCreateModal(true)}
                  className="px-3 py-1.5 bg-primary-600 text-white rounded-lg hover:bg-primary-700 font-medium text-sm"
                >
                  + Post
                </button>
              </div>
            </div>
            <div className="px-4 pb-2">
              <MarketplaceTabs activeTab={activeTab} onTabChange={handleTabChange} />
            </div>
            <div className="px-4 pb-2">{Filters}</div>
            <div className="px-4 pb-2">
              <MarketplaceSearch
                value={searchQuery}
                onChange={setSearchQuery}
                onSearch={handleSearchSubmit}
                onExpandBounds={handleExpandBounds}
                onCreateListing={() => setShowCreateModal(true)}
                resultCount={foundCount}
                userLocation={userLocation}
              />
            </div>
          </div>

          {/* New listings banner */}
          {newListingCount > 0 && (
            <div className="px-4 py-1">
              <NewListingsBanner count={newListingCount} onTap={handleNewListingsTap} onDismiss={handleNewListingsDismiss} />
            </div>
          )}

          {/* Map — prop-driven, receives shared listings */}
          <div className="relative h-[calc(100vh-160px)] w-full">
            <MarketplaceMap
              listings={browseListings}
              selectedId={selectedListingId}
              onBoundsChange={handleBoundsChange}
              onListingSelect={handleListingSelect}
              loading={loading}
              userLocation={userLocation}
              onOpenCategoryModal={() => setShowCategoryModal(true)}
              onOpenCreateModal={() => setShowCreateModal(true)}
              totalCount={listingCountKnown ? visibleListingCount : null}
              onSave={handleSave}
              nearestActivityCenter={nearestActivityCenter}
            />
            {browseQuery.isError && browseListings.length === 0 && (
              <div
                role="alert"
                className="absolute top-14 left-1/2 -translate-x-1/2 z-30 flex items-center gap-3 px-4 py-2 bg-app-surface rounded-full shadow-md border border-app-border text-sm text-app-text-strong"
              >
                Couldn&apos;t load listings.
                <button type="button" onClick={() => void browseQuery.refetch()} className="font-semibold text-primary-600 hover:underline">
                  Try again
                </button>
              </div>
            )}
          </div>
        </div>

        {CategoryModal}

        {showSnapSellModal && (
          <SnapSellListingModal
            userLocation={userLocation}
            onClose={() => setShowSnapSellModal(false)}
            onComplete={handleSnapSellComplete}
          />
        )}
        {showCreateModal && (
          <CreateListingModal
            onClose={() => setShowCreateModal(false)}
            onCreated={handleListingCreated}
            userLocation={userLocation}
            areaName={town}
            snapSellBootstrap={snapSellBootstrap}
            onSnapSellBootstrapConsumed={handleSnapSellBootstrapConsumed}
          />
        )}
      </div>
    );
  }

  // ── GRID VIEW ───────────────────────────────────────────────
  // In Discovery mode: show curated sections from /discover
  // In Browse mode: show flat browseListings grid

  const gridListings = isDiscovery ? [] : browseListings;

  return (
    <div className="min-h-[calc(100vh-64px)]">
      <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6">
        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 mb-4">
          <div>
            <h1 className="text-2xl font-bold text-app-text">Marketplace</h1>
            <p className="text-sm text-app-text-secondary mt-0.5">Buy, sell, give, hire, deliver</p>
          </div>
          <div className="flex flex-wrap items-center gap-2 sm:gap-3">
            {SavedLink}
            {SortSelector}
            {ViewToggle}
            <button onClick={() => setShowCreateModal(true)} className="px-4 py-2 bg-primary-600 text-white rounded-lg hover:bg-primary-700 font-medium text-sm">+ Post</button>
          </div>
        </div>

        {/* Tabs */}
        <div className="mb-4">
          <MarketplaceTabs activeTab={activeTab} onTabChange={handleTabChange} />
        </div>

        {/* Search + Category */}
        <div className="flex gap-3 mb-3">
          <div className="flex-1">
            <MarketplaceSearch
              value={searchQuery}
              onChange={setSearchQuery}
              onSearch={handleSearchSubmit}
              onExpandBounds={handleExpandBounds}
              onCreateListing={() => { setShowCreateModal(true); }}
              resultCount={foundCount}
              userLocation={userLocation}
            />
          </div>
          <button onClick={() => setShowCategoryModal(true)} className="flex items-center gap-2 px-4 py-2.5 rounded-lg border border-app-border bg-app-surface text-sm font-medium text-app-text-strong hover:bg-app-hover whitespace-nowrap self-start">
            <CategoryIcon name={activeCategory.emoji} className="w-4 h-4" />
            <span>{activeCategory.label}</span>
            <svg className="w-4 h-4 text-app-text-muted" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" /></svg>
          </button>
        </div>

        {/* Filter pills */}
        <div className="mb-4">{Filters}</div>

        {/* New listings banner */}
        {newListingCount > 0 && (
          <div className="mb-4">
            <NewListingsBanner count={newListingCount} onTap={handleNewListingsTap} onDismiss={handleNewListingsDismiss} />
          </div>
        )}

        {radiusSuggestionEnabled && radiusSuggestion.suggestion && (
          <div className="mb-4 flex items-center gap-3 rounded-lg border border-sky-200 bg-sky-50 px-4 py-3 text-sm text-sky-950 dark:border-sky-800 dark:bg-sky-950 dark:text-sky-100">
            {radiusSuggestion.suggestion.direction === 'expand' ? (
              <Maximize2 className="h-4 w-4 shrink-0 text-sky-600 dark:text-sky-300" />
            ) : (
              <Minimize2 className="h-4 w-4 shrink-0 text-violet-600 dark:text-violet-300" />
            )}
            <span className="min-w-0 flex-1">{radiusSuggestion.suggestion.reason}</span>
            <button
              type="button"
              onClick={radiusSuggestion.applySuggestion}
              className="shrink-0 rounded-md bg-primary-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-primary-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
            >
              {formatRadiusLabel(radiusSuggestion.suggestion.suggestedRadius)}
            </button>
            <button
              type="button"
              onClick={radiusSuggestion.dismiss}
              aria-label="Dismiss radius suggestion"
              className="shrink-0 rounded-md p-1 text-sky-700 transition hover:bg-sky-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 dark:text-sky-200 dark:hover:bg-sky-900"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        )}

        {/* ── Discovery Mode: curated sections ──────────────── */}
        {isDiscovery && discoverQuery.isError && !discoverData && (
          <ErrorState message="Couldn't load the marketplace." onRetry={() => void discoverQuery.refetch()} />
        )}
        {isDiscovery && !(discoverQuery.isError && !discoverData) && (
          <MarketplaceDiscoveryFeed
            data={discoverData}
            loading={loading}
            onSave={handleSave}
            onCategoryClick={(cat) => setCategory(cat)}
            onCreateListing={() => setShowCreateModal(true)}
            onSeeAllClick={() => handleViewToggle('map')}
          />
        )}

        {/* ── Browse Mode: flat grid (same data as map) ─────── */}
        {!isDiscovery && (
          <>
            {/* Snapshot card */}
            {listingCountKnown && (
              <div className="mb-6">
                <MarketplaceSnapshotCard inView={marketplaceSnapshot.inView} newIn24h={marketplaceSnapshot.newIn24h} />
              </div>
            )}

            {loading && gridListings.length === 0 ? (
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                <LoadingSkeleton variant="listing-card" count={8} />
              </div>
            ) : browseQuery.isError && gridListings.length === 0 ? (
              <ErrorState message="Couldn't load listings." onRetry={() => void browseQuery.refetch()} />
            ) : gridListings.length === 0 ? (
              <EmptyState
                icon={Store}
                title="No listings found"
                description={searchQuery ? 'Try a different search term or category' : 'Be the first to list something in your area!'}
                actionLabel="+ Create Listing"
                onAction={() => setShowCreateModal(true)}
              />
            ) : (
              <div role="feed" aria-label="Marketplace listings" className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-4">
                {gridListings.map((item) => (
                  <ListingCard
                    key={item.id}
                    item={item}
                    onSave={() => handleSave(item.id)}
                    onClick={() => router.push(`/app/marketplace/${item.id}`)}
                  />
                ))}
              </div>
            )}

            <div ref={sentinelRef} className="h-4" />
            {browseQuery.isError && gridListings.length > 0 && (
              <div role="alert" className="my-4 flex items-center justify-between gap-3 rounded-xl border border-app-border bg-app-surface px-4 py-3 text-sm text-app-text-strong">
                <p>{browseQuery.isFetchNextPageError ? "Couldn't load more listings." : "Couldn't refresh listings."}</p>
                <button
                  type="button"
                  disabled={browseQuery.isFetching}
                  onClick={() => {
                    if (browseQuery.isFetching) return;
                    if (browseQuery.isFetchNextPageError) {
                      void browseQuery.fetchNextPage({ cancelRefetch: false });
                    } else {
                      void browseQuery.refetch({ cancelRefetch: false });
                    }
                  }}
                  className="font-semibold text-primary-600 hover:underline disabled:opacity-50"
                >
                  Try again
                </button>
              </div>
            )}
            {loadingMore && (
              <div className="text-center py-6"><div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary-600 mx-auto" /></div>
            )}

            {!loading && !hasMore && gridListings.length > 0 && (
              <p className="text-center text-sm text-app-text-muted py-4">
                Showing {gridListings.length} listings
              </p>
            )}
          </>
        )}
      </main>

      {CategoryModal}

      {showSnapSellModal && (
        <SnapSellListingModal
          userLocation={userLocation}
          onClose={() => setShowSnapSellModal(false)}
          onComplete={handleSnapSellComplete}
        />
      )}
      {showCreateModal && (
        <CreateListingModal
          onClose={() => setShowCreateModal(false)}
          onCreated={handleListingCreated}
          userLocation={userLocation}
          areaName={town}
          snapSellBootstrap={snapSellBootstrap}
          onSnapSellBootstrapConsumed={handleSnapSellBootstrapConsumed}
        />
      )}
    </div>
  );
}
