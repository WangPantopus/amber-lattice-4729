'use client';

import { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import '@/components/map/leaflet-setup';
import { MAP_PUBLIC_TOKEN, RETINA_TILE_URL, TILE_ATTRIBUTION } from '@/components/map/constants';
import { createCachedTileLayer } from '@/components/map/CachedTileLayer';

const METERS_PER_MILE = 1609.344;

/**
 * Where a mail campaign reaches (Wave E): the storefront and one translucent ring around it. It never draws a home:
 * no pins, no dots, no counts on the map. The map is a picture, not a control (the ring's size is chosen beside it).
 */
export default function CoverageMap({ center, radiusMiles, className = '', thumbnail = false }: {
  center: { latitude: number; longitude: number };
  /** Null for a campaign by ZIP code: the storefront alone. */
  radiusMiles: number | null;
  className?: string;
  /** A small picture beside the reach: no caption, no attribution line. */
  thumbnail?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const ringRef = useRef<L.Circle | null>(null);
  const [tileError, setTileError] = useState(!MAP_PUBLIC_TOKEN);

  useEffect(() => {
    if (!ref.current) return;
    const map = L.map(ref.current, {
      zoomControl: false, dragging: false, keyboard: false, scrollWheelZoom: false, doubleClickZoom: false, touchZoom: false,
      boxZoom: false, attributionControl: Boolean(MAP_PUBLIC_TOKEN) && !thumbnail, zoomSnap: 0.25,
    });
    mapRef.current = map;
    const here: L.LatLngTuple = [center.latitude, center.longitude];
    map.setView(here, 13);
    if (MAP_PUBLIC_TOKEN) {
      createCachedTileLayer(RETINA_TILE_URL, TILE_ATTRIBUTION)
        .on('tileerror', () => setTileError(true))
        .on('tileload', () => setTileError(false))
        .addTo(map);
    }
    L.circleMarker(here, { radius: 6, color: '#fff', weight: 3, fillColor: '#0284c7', fillOpacity: 1, interactive: false }).addTo(map);
    // The ring is fitted to the picture again whenever the picture changes size.
    const resize = new ResizeObserver(() => {
      map.invalidateSize();
      if (ringRef.current) map.fitBounds(ringRef.current.getBounds(), { padding: [14, 14], maxZoom: 15, animate: false });
    });
    resize.observe(ref.current);
    return () => {
      resize.disconnect();
      ringRef.current = null;
      mapRef.current = null;
      map.remove();
    };
  }, [center.latitude, center.longitude, thumbnail]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (ringRef.current) { ringRef.current.remove(); ringRef.current = null; }
    const here: L.LatLngTuple = [center.latitude, center.longitude];
    if (radiusMiles) {
      const ring = L.circle(here, {
        radius: radiusMiles * METERS_PER_MILE, color: '#0284c7', weight: 2, fillColor: '#0284c7', fillOpacity: 0.16, interactive: false,
      }).addTo(map);
      ringRef.current = ring;
      map.fitBounds(ring.getBounds(), { padding: [14, 14], maxZoom: 15, animate: false });
    } else {
      map.setView(here, 12, { animate: false });
    }
  }, [center.latitude, center.longitude, radiusMiles, thumbnail]);

  return (
    <div className={`relative isolate overflow-hidden rounded-xl border border-app-border ${className}`}>
      <div
        ref={ref}
        role="img"
        aria-label={radiusMiles ? `A ${radiusMiles}-mile ring around your storefront. No homes are shown.` : 'Your storefront. No homes are shown.'}
        className="h-full w-full"
        style={{ background: '#e8eef3' }}
      />
      {tileError && !thumbnail ? (
        <span className="pointer-events-none absolute bottom-1.5 left-2 z-[500] rounded bg-white/85 px-1.5 py-0.5 text-[10px] text-slate-600" role="status">
          Street map unavailable here. The ring is to scale.
        </span>
      ) : null}
    </div>
  );
}
