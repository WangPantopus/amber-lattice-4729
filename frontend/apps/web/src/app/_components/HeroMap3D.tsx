'use client';

// ============================================================
// "Explore on 3D map": the block around an address the visitor looked up, in Mapbox's 3D Standard style.
//
// The one place on the homepage that loads Mapbox, and only after that click: HeroLookup imports this module lazily
// (next/dynamic), so mapbox-gl and its stylesheet are fetched then and never on a plain visit (CONTRACT.md, section 1:
// $0 per homepage visit). Without WebGL, a token or a style within 8 s, it says so and the photo from above stays.
// ============================================================

import { useEffect, useRef } from 'react';
import mapboxgl from 'mapbox-gl';
import 'mapbox-gl/dist/mapbox-gl.css';
import { MAPBOX_STANDARD, MAP_PUBLIC_TOKEN, MAP_STYLE_TIMEOUT_MS } from '@/components/map/constants';
import styles from './homeShell.module.css';

export default function HeroMap3D({ lat, lon, label, onUnavailable }: { lat: number; lon: number; label: string; onUnavailable: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  const gaveUpRef = useRef(onUnavailable);
  gaveUpRef.current = onUnavailable;

  useEffect(() => {
    const container = box.current;
    if (!container) return;
    if (!MAP_PUBLIC_TOKEN || !mapboxgl.supported()) {
      gaveUpRef.current();
      return;
    }
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let map: mapboxgl.Map;
    try {
      map = new mapboxgl.Map({
        container,
        accessToken: MAP_PUBLIC_TOKEN,
        ...MAPBOX_STANDARD,
        center: [lon, lat],
        zoom: reduced ? 16.4 : 15.2,
        pitch: reduced ? 58 : 20,
        bearing: reduced ? -24 : 0,
        cooperativeGestures: true,
        performanceMetricsCollection: false,
      });
    } catch {
      gaveUpRef.current();
      return;
    }
    map.addControl(new mapboxgl.NavigationControl({ showZoom: true, visualizePitch: true }), 'top-right');
    new mapboxgl.Marker({ color: '#ffc867' }).setLngLat([lon, lat]).addTo(map);

    let styled = false;
    const timeout = window.setTimeout(() => {
      if (!styled) gaveUpRef.current();
    }, MAP_STYLE_TIMEOUT_MS);
    map.on('error', () => {
      if (!styled) gaveUpRef.current();
    });
    map.once('style.load', () => {
      styled = true;
      window.clearTimeout(timeout);
      if (!reduced) map.easeTo({ zoom: 16.4, pitch: 58, bearing: -24, duration: 1600 });
    });
    const resize = new ResizeObserver(() => map.resize());
    resize.observe(container);
    return () => {
      window.clearTimeout(timeout);
      resize.disconnect();
      map.remove();
    };
  }, [lat, lon]);

  return <div ref={box} className={styles.map3d} role="region" aria-label={`3D map around ${label}`} />;
}
