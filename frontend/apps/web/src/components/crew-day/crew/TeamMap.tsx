'use client';

import { useRef, useState } from 'react';
import type { Map } from 'leaflet';
import { Circle, CircleMarker, Polyline, useMapEvents } from 'react-leaflet';
import { BaseMap } from '@/components/map/BaseMap';
import AddressAutocomplete from '@/components/AddressAutocomplete';
import { Field, inputClass, quietButton } from '../parts';

type Point = [number, number];
function Pick({ add }: { add: (p: Point) => void }) {
  useMapEvents({ click: ({ latlng }) => add([latlng.lat, latlng.lng]) });
  return null;
}

export default function TeamMap({ line, radius, set }: { line: Point[]; radius?: number; set: (line: Point[]) => void }) {
  const map = useRef<Map | null>(null);
  const [street, setStreet] = useState('');
  const [focus, setFocus] = useState<Point | null>(line[0] ?? null);
  const area = radius !== undefined;
  const add = (point: Point) => {
    if (area) set([point]);
    else if (line.length < 20) set([...line, point]);
  };
  return <div className="space-y-2">
    <Field label="Find a street on the map">{(p) => <AddressAutocomplete id={p.id} value={street} streetOnly quietUntilTyped onChange={setStreet} inputClassName={inputClass}
      onSelectNormalized={(n) => { setStreet(n.address); if (n.latitude != null && n.longitude != null) setFocus([n.latitude, n.longitude]); }} />}</Field>
    <p className="text-sm text-app-text-secondary">{area ? 'Tap the center of the area this team covers.' : 'Tap 2 to 20 points in order along the barrier.'}</p>
    <div className="relative isolate h-72 overflow-hidden rounded-xl">
      <BaseMap mapRef={map} center={focus ?? [20, 0]} zoom={focus ? 13 : 2} recenterOnChange>
        <Pick add={add} />
        {area && line.length > 0 && radius > 0 && <Circle center={line[0]} radius={radius} interactive={false} />}
        {!area && line.length > 1 && <Polyline positions={line} interactive={false} />}
        {line.map((point, index) => <CircleMarker key={index} center={point} radius={5} interactive={false} />)}
      </BaseMap>
      <button type="button" className="absolute bottom-6 left-2 z-[500] rounded-lg bg-app-surface p-3 text-sm font-semibold text-app-business"
        onClick={() => { const p = map.current?.getCenter(); if (p) add([p.lat, p.lng]); }}>Use map center</button>
    </div>
    {!area && <div className="flex items-center justify-between text-sm"><span>{line.length} of 20 points</span>
      <button className={quietButton} type="button" disabled={!line.length} onClick={() => set(line.slice(0, -1))}>Undo last point</button></div>}
  </div>;
}
