'use client';

// The map hero's map (loaded only in the browser): the app's Leaflet stack with the Mapbox tiles the other maps use,
// the story's pin and, when the story covers an area, its ring. It doesn't pan: the reader's buttons zoom it, and a
// click on it asks for directions.
import { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import '@/components/map/leaflet-setup';
import { MAP_PUBLIC_TOKEN, TILE_ATTRIBUTION } from '@/components/map/constants';
import { createCachedTileLayer } from '@/components/map/CachedTileLayer';
import type { Paper } from './readerSettings';

export const TONE_COLOR = { primary: '#0369A1', amber: '#B45309', red: '#B91C1C' } as const;

/** Light and sepia papers read the streets style; dark ink reads Mapbox's dark style. */
function tileUrl(paper: Paper): string {
  const style = paper === 'dark' ? 'dark-v11' : 'streets-v12';
  return `https://api.mapbox.com/styles/v1/mapbox/${style}/tiles/{z}/{x}/{y}{r}?access_token=${MAP_PUBLIC_TOKEN}`;
}

export default function StoryMap({
  lat, lng, radius, tone, paper, zoomed, onTilesFailed, credit, decorative = false,
}: {
  lat: number;
  lng: number;
  radius?: number;
  tone: keyof typeof TONE_COLOR;
  paper: Paper;
  zoomed: boolean;
  onTilesFailed: () => void;
  /** The pin's own credit, beside the tiles' ("© OpenStreetMap contributors" for an OSM landmark). */
  credit?: string | null;
  /** A card's map (the card is itself a link): seen, not read or tabbed to; the reader's map has the credit links. */
  decorative?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const baseZoom = useRef(14);
  const failed = useRef(onTilesFailed);
  failed.current = onTilesFailed;
  const [ready, setReady] = useState(false);

  useEffect(() => {
    if (!ref.current) return undefined;
    const map = L.map(ref.current, {
      zoomControl: false, dragging: false, keyboard: false, scrollWheelZoom: false, doubleClickZoom: false,
      touchZoom: false, boxZoom: false, attributionControl: true,
    });
    mapRef.current = map;
    map.attributionControl.setPrefix(false);
    if (credit) {
      const text = credit.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
      map.attributionControl.addAttribution(`<span>Place ${text}</span>`);
    }
    const here: L.LatLngTuple = [lat, lng];
    const color = TONE_COLOR[tone] ?? TONE_COLOR.primary;
    let errors = 0;
    let loads = 0;
    createCachedTileLayer(tileUrl(paper), TILE_ATTRIBUTION)
      .on('tileerror', () => { errors += 1; if (errors >= 3 && loads === 0) failed.current(); })
      .on('tileload', () => { loads += 1; })
      .addTo(map);
    // A view first: a ring can't measure itself on a map that has none.
    map.setView(here, 15);
    if (radius && radius > 0) {
      L.circle(here, { radius, color, weight: 1.5, dashArray: '4 3', fillColor: color, fillOpacity: 0.12 }).addTo(map);
      map.fitBounds(L.latLng(here).toBounds(radius * 2.6), { padding: [24, 24], maxZoom: 16 });
    }
    baseZoom.current = map.getZoom();
    // The picture is for the eye (the place and distance are written over it); the credit stays text and links.
    map.getPane('mapPane')?.setAttribute('aria-hidden', 'true');
    L.marker(here, {
      interactive: false,
      keyboard: false,
      icon: L.divIcon({
        className: '',
        html: `<div class="aym-pin" style="--aym-pin:${color}"><span></span><span></span></div>`,
        iconSize: [0, 0],
      }),
    }).addTo(map);
    if (decorative) {
      map.attributionControl.getContainer()?.querySelectorAll('a').forEach((link) => { link.tabIndex = -1; });
    }
    const resize = new ResizeObserver(() => map.invalidateSize());
    resize.observe(ref.current);
    setReady(true);
    return () => {
      resize.disconnect();
      map.remove();
      mapRef.current = null;
    };
  }, [lat, lng, radius, tone, paper, credit, decorative]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    map.setView([lat, lng], zoomed ? Math.min(18, baseZoom.current + 2) : baseZoom.current, { animate: true });
  }, [zoomed, ready, lat, lng]);

  return <div ref={ref} className="absolute inset-0" aria-hidden={decorative ? 'true' : undefined} />;
}
