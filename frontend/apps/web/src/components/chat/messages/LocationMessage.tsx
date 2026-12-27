'use client';

import { useState } from 'react';
import dynamic from 'next/dynamic';
import MapsButton from '@/components/map/MapsMenu';
import { MapSkeleton } from '@/components/map/MapSkeleton';
import BottomSheet from '@/components/ui/BottomSheet';
import { plainFields } from './plainFields';
import type { ChatMessageView } from './types';

const LocationMap = dynamic(() => import('./LocationMap'), { ssr: false, loading: () => <MapSkeleton /> });

/** The sender's app writes the numbers: ones that are no place on Earth, or 0, 0 for none, have no map. */
function pointOf(meta: Record<string, any>): { latitude: number; longitude: number } | null {
  const latitude = parseFloat(meta.latitude ?? meta.lat);
  const longitude = parseFloat(meta.longitude ?? meta.lng ?? meta.lon);
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude) || (!latitude && !longitude)) return null;
  return Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180 ? { latitude, longitude } : null;
}

/** A place someone sent. It opens on Pantopus's own map; a maps app opens only from there, when asked for. */
export default function LocationMessage({ view: { metadata, text: msgText, isMine } }: { view: ChatMessageView }) {
  const [open, setOpen] = useState(false);
  const meta = plainFields(metadata);
  const address = String(meta.address || msgText || 'Shared location');
  const point = pointOf(meta);
  const shape = `block rounded-2xl overflow-hidden border text-left ${
    isMine ? 'bg-primary-600 border-primary-500 rounded-br-md' : 'bg-surface border-app rounded-bl-md'
  }`;
  const words = (
    <div className="px-3.5 py-2.5">
      <div className="flex items-center gap-2 mb-1">
        <span className="text-lg">📍</span>
        <span className={`text-xs font-semibold ${isMine ? 'text-white' : 'text-app'}`}>Location</span>
      </div>
      <div className={`text-sm ${isMine ? 'text-blue-100' : 'text-app-text-secondary'}`}>{address}</div>
    </div>
  );
  if (!point) return <div className={shape}>{words}</div>;
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} aria-haspopup="dialog" className={shape} data-testid="chat-location">
        {words}
        <div className={`px-3.5 py-2 border-t ${isMine ? 'border-primary-400' : 'border-app'} flex items-center gap-1.5`}>
          <span className="text-xs">🧭</span>
          <span className={`text-xs font-medium ${isMine ? 'text-white' : 'text-primary-600'}`}>View on map</span>
        </div>
      </button>
      <BottomSheet open={open} onClose={() => setOpen(false)} title="Location" tall className="sm:!max-w-3xl">
        <div className="space-y-4" data-testid="chat-location-map">
          <div className="h-[55dvh] min-h-[220px] overflow-hidden rounded-xl border border-app-border"><LocationMap {...point} /></div>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="min-w-0 flex-1 basis-56 break-words text-[15px] font-semibold leading-5 text-app-text">{address}</p>
            <MapsButton place={{ ...point, name: address, pinOnly: true }}
              className="inline-flex min-h-11 flex-1 basis-44 items-center justify-center rounded-xl bg-primary-600 px-4 text-sm font-semibold text-white hover:bg-primary-700 sm:flex-none">
              Open in a maps app
            </MapsButton>
          </div>
        </div>
      </BottomSheet>
    </>
  );
}
