'use client';

import dynamic from 'next/dynamic';
import { usePathname, useSearchParams } from 'next/navigation';
import {
  InquiryChatDrawer,
  DiscoverMapView,
  DiscoverListView,
  useDiscoverData,
} from '@/components/discover';
import { opensBusinessMap, useBusinessMapOn } from '@/components/businessMap/useBusinessMapOn';

// The business map (founder, December 9): the whole screen is a map, read in the browser only (Mapbox GL and Leaflet touch
// `window` as they load).
const BusinessMapScreen = dynamic(() => import('@/components/businessMap/BusinessMapScreen'), { ssr: false });

// While `business_map` is on for the person, a bare /app/discover is the business map; Order, book & shop's own address
// (lib/doorway.ts) and the top bar's search (words or a scope in the link) are the list. With the switch off, always the list.
export default function DiscoverPage() {
  const on = useBusinessMapOn();
  const map = opensBusinessMap(usePathname(), useSearchParams());
  if (on && map) return <BusinessMapScreen />;
  return <DiscoverBusinessesPage />;
}

// ═══════════════════════════════════════════════════════════════
// MAIN DISCOVER PAGE
// ═══════════════════════════════════════════════════════════════
function DiscoverBusinessesPage() {
  const data = useDiscoverData();

  const {
    // Viewer / location
    viewerHome,
    homeLoading,
    hasHome,
    noLocation,
    useMyLocation,
    homeCenter,
    areaLabel,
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
    showLoading,
    loadingMore,
    hasMore,
    totalCount,
    banner,
    error,
    fetchBusinesses,
    handleContact,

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

    // Chat
    chatTarget,
    setChatTarget,

    // View mode
    viewMode,
    setViewMode,
    isMapView,
    isListView,

    // Map
    mapLayers,
    setMapLayers,
    measureFrom,
    setMeasureFrom,
    handleMapBusinessSelect,
    handleMapGigSelect,
    openBusinessMap,
    areaChanged,

    // Derived
    showBusinessUI,
    showUniversalUI,

    // Refs
    sentinelRef,
  } = data;

  return (
    <>
      {/* ── MAP VIEW (full-page, business scope only) ─────────── */}
      {isMapView && showBusinessUI && (
        <DiscoverMapView
          scope={scope}
          setScope={setScope}
          viewMode={viewMode}
          setViewMode={setViewMode}
          isMapView={isMapView}
          isListView={isListView}
          sort={sort}
          setSort={setSort}
          filters={filters}
          setFilters={setFilters}
          filtersCollapsed={filtersCollapsed}
          setFiltersCollapsed={setFiltersCollapsed}
          measureFrom={measureFrom}
          setMeasureFrom={setMeasureFrom}
          mapLayers={mapLayers}
          setMapLayers={setMapLayers}
          hasHome={hasHome}
          homeLoading={homeLoading}
          noLocation={noLocation}
          useMyLocation={useMyLocation}
          homeCenter={homeCenter}
          areaLabel={areaLabel}
          gpsCenter={gpsCenter}
          viewerHome={viewerHome}
          onSelectBusiness={handleMapBusinessSelect}
          onSelectGig={handleMapGigSelect}
        />
      )}

      {/* ── LIST VIEW (standard layout) ──────────────────────── */}
      {isListView && (
        <DiscoverListView
          query={query}
          debouncedQuery={debouncedQuery}
          setQuery={setQuery}
          scope={scope}
          setScope={setScope}
          intent={intent}
          setIntent={setIntent}
          isListView={isListView}
          isMapView={isMapView}
          setViewMode={setViewMode}
          openBusinessMap={openBusinessMap}
          sort={sort}
          setSort={setSort}
          filters={filters}
          setFilters={setFilters}
          filtersCollapsed={filtersCollapsed}
          setFiltersCollapsed={setFiltersCollapsed}
          results={results}
          showLoading={showLoading}
          loadingMore={loadingMore}
          hasMore={hasMore}
          totalCount={totalCount}
          banner={banner}
          error={error}
          fetchBusinesses={fetchBusinesses}
          handleContact={handleContact}
          uniResults={uniResults}
          uniLoading={uniLoading}
          uniStale={uniStale}
          uniError={uniError}
          retryUni={retryUni}
          uniItems={uniItems}
          uniItemsTotal={uniItemsTotal}
          showUniResults={showUniResults}
          groupedUniResults={groupedUniResults}
          chatTarget={chatTarget}
          setChatTarget={setChatTarget}
          showBusinessUI={showBusinessUI}
          showUniversalUI={showUniversalUI}
          noLocation={noLocation}
          useMyLocation={useMyLocation}
          areaLabel={areaLabel}
          areaChanged={areaChanged}
          center={homeCenter ? { lat: homeCenter[0], lng: homeCenter[1] } : null}
          homeLoading={homeLoading}
          hasHome={hasHome}
          sentinelRef={sentinelRef}
        />
      )}

      {/* Inline chat drawer (map mode) */}
      {viewMode === 'map' && chatTarget && (
        <InquiryChatDrawer
          businessUserId={chatTarget.id}
          businessName={chatTarget.name}
          onClose={() => setChatTarget(null)}
        />
      )}
    </>
  );
}
