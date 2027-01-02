'use client';

/**
 * CachedTileLayer — Leaflet TileLayer wrapper that caches loaded tiles
 * using the browser Cache API. When offline, serves cached tiles instead
 * of showing blank white squares.
 *
 * Strategy:
 *  - On every tile load, store the image blob in a Cache Storage bucket.
 *  - On fetch failure (offline), serve from cache if available.
 *  - No external dependencies; uses standard Cache API (all modern browsers).
 */

import { useEffect, useRef, useCallback } from 'react';
import { useMap } from 'react-leaflet';
import L from 'leaflet';
import { TILE_CACHE_NAME } from './constants';

const MAX_CACHED_TILES = 500;
const PRUNE_EVERY_PUTS = 40;
let tilePutsSincePrune = 0;
let pruningTiles = false;

function maybePruneTileCache(cache: Cache) {
  tilePutsSincePrune += 1;
  if (pruningTiles || tilePutsSincePrune < PRUNE_EVERY_PUTS) return;
  tilePutsSincePrune = 0;
  pruningTiles = true;
  void cache
    .keys()
    .then(async (keys) => {
      const overflow = keys.length - MAX_CACHED_TILES;
      if (overflow <= 0) return;
      await Promise.all(keys.slice(0, overflow).map((req) => cache.delete(req).catch(() => false)));
    })
    .catch(() => {})
    .finally(() => {
      pruningTiles = false;
    });
}

function openTileCache(): Promise<Cache | null> {
  if (typeof caches === 'undefined') return Promise.resolve(null);
  return caches.open(TILE_CACHE_NAME).catch(() => null);
}

/**
 * Custom Leaflet TileLayer that intercepts tile loading to cache/serve
 * tiles via the Cache API, with bounded cache size and abort/blob cleanup on unload.
 */
class CachedMapTiles extends L.TileLayer {
  private inflight = new Map<HTMLImageElement, AbortController>();
  private objectUrls = new Map<HTMLImageElement, string>();

  constructor(urlTemplate: string, options?: L.TileLayerOptions) {
    super(urlTemplate, options);
    this.on('tileunload', (e: L.TileEvent) => {
      const img = e.tile as HTMLImageElement | undefined;
      if (img) this.cleanupTile(img);
    });
  }

  private cleanupTile(tile: HTMLImageElement) {
    const controller = this.inflight.get(tile);
    if (controller) {
      controller.abort();
      this.inflight.delete(tile);
    }
    const objUrl = this.objectUrls.get(tile);
    if (objUrl) {
      URL.revokeObjectURL(objUrl);
      this.objectUrls.delete(tile);
    }
  }

  override onRemove(map: L.Map): this {
    for (const controller of this.inflight.values()) controller.abort();
    this.inflight.clear();
    for (const objUrl of this.objectUrls.values()) URL.revokeObjectURL(objUrl);
    this.objectUrls.clear();
    return super.onRemove(map);
  }

  createTile(coords: L.Coords, done: L.DoneCallback): HTMLImageElement {
    const tile = document.createElement('img');
    const url = this.getTileUrl(coords);
    const controller = new AbortController();
    this.inflight.set(tile, controller);

    tile.alt = '';
    tile.setAttribute('role', 'presentation');

    // Crossorigin needed for CORS tiles from Mapbox CDN
    tile.crossOrigin = 'anonymous';

    const attachBlob = (blob: Blob, onErrorMessage: string) => {
      if (controller.signal.aborted) {
        done(undefined, tile);
        return;
      }
      const objUrl = URL.createObjectURL(blob);
      this.objectUrls.set(tile, objUrl);
      tile.onload = () => {
        this.cleanupTile(tile);
        done(undefined, tile);
      };
      tile.onerror = () => {
        this.cleanupTile(tile);
        done(new Error(onErrorMessage), tile);
      };
      tile.src = objUrl;
    };

    openTileCache().then(async (cache) => {
      if (controller.signal.aborted) return;
      if (!cache) {
        this.inflight.delete(tile);
        // Cache API unavailable — fall through to normal load
        tile.onload = () => done(undefined, tile);
        tile.onerror = () => done(new Error('Tile load error'), tile);
        tile.src = url;
        return;
      }

      try {
        // Try network first
        const resp = await fetch(url, { signal: controller.signal });
        if (controller.signal.aborted) return;
        if (resp.ok) {
          // Store a clone in cache with bounded eviction, use original for tile
          cache
            .put(url, resp.clone())
            .then(() => maybePruneTileCache(cache))
            .catch(() => {});
          const blob = await resp.blob();
          attachBlob(blob, 'Tile load error');
          return;
        }
        throw new Error('Network response not ok');
      } catch {
        if (controller.signal.aborted) return;
        // Network failed — try cache
        try {
          const cached = await cache.match(url);
          if (controller.signal.aborted) return;
          if (cached) {
            const blob = await cached.blob();
            attachBlob(blob, 'Cached tile load error');
            // Signal that we served from cache (component listens)
            this.fire('tilecachehit');
            return;
          }
        } catch {
          // Cache miss too
        }
        if (controller.signal.aborted) return;
        this.cleanupTile(tile);
        // Nothing available — show error tile
        done(new Error('Tile unavailable offline'), tile);
        this.fire('tilecachemiss');
      }
    });

    return tile;
  }
}

export function createCachedTileLayer(url: string, attribution: string): L.TileLayer {
  return new CachedMapTiles(url, { attribution, maxZoom: 19, tileSize: 512, zoomOffset: -1 });
}

interface CachedTileLayerProps {
  url: string;
  attribution: string;
  onOfflineTileServed?: () => void;
}

export function CachedTileLayer({ url, attribution, onOfflineTileServed }: CachedTileLayerProps) {
  const map = useMap();
  const layerRef = useRef<L.TileLayer | null>(null);
  const callbackRef = useRef(onOfflineTileServed);
  callbackRef.current = onOfflineTileServed;

  const handleCacheHit = useCallback(() => {
    callbackRef.current?.();
  }, []);

  useEffect(() => {
    const layer = createCachedTileLayer(url, attribution);

    layer.on('tilecachehit', handleCacheHit);
    layer.addTo(map);
    layerRef.current = layer;

    return () => {
      layer.off('tilecachehit', handleCacheHit);
      map.removeLayer(layer);
      layerRef.current = null;
    };
  }, [map, url, attribution, handleCacheHit]);

  return null;
}
