'use client';

import { useRef } from 'react';
import L from 'leaflet';
import { Marker } from 'react-leaflet';
import { LocateFixed, Minus, Plus } from 'lucide-react';
import { BaseMap } from '@/components/map/BaseMap';
import { RETINA_TILE_URL } from '@/components/map/constants';

const ZOOM = 16;
const PIN = L.divIcon({
  html: '<span style="display:block;width:24px;height:24px;border-radius:9999px;background:#0284c7;border:3px solid #fff;box-shadow:0 0 0 10px rgba(2,132,199,.2),0 2px 6px rgba(0,0,0,.3)"></span>',
  className: '',
  iconSize: [24, 24],
  iconAnchor: [12, 12],
});

/** A sent location on Pantopus's own map: move it, zoom it, and come back to the place. */
export default function LocationMap({ latitude, longitude }: { latitude: number; longitude: number }) {
  const map = useRef<L.Map | null>(null);
  const at: [number, number] = [latitude, longitude];
  const tools = [
    { label: 'Zoom in', icon: Plus, press: () => map.current?.zoomIn() },
    { label: 'Zoom out', icon: Minus, press: () => map.current?.zoomOut() },
    { label: 'Center on the location', icon: LocateFixed, press: () => map.current?.flyTo(at, ZOOM, { duration: 0.6 }) },
  ];
  return (
    <div className="relative isolate h-full w-full">
      <BaseMap center={at} zoom={ZOOM} mapRef={map} tileUrl={RETINA_TILE_URL}>
        <Marker position={at} icon={PIN} interactive={false} keyboard={false} />
      </BaseMap>
      <div className="absolute right-3 top-3 z-[2] flex flex-col gap-2">
        {tools.map(({ label, icon: Icon, press }) => (
          <button key={label} type="button" onClick={press} aria-label={label}
            className="flex h-11 w-11 items-center justify-center rounded-full border border-app-border bg-app-surface text-app-text shadow-md hover:bg-app-hover">
            <Icon className="h-5 w-5" aria-hidden />
          </button>
        ))}
      </div>
    </div>
  );
}
