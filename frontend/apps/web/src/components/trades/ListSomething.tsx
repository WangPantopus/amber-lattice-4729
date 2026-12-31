'use client';

// "List something" from the trade form: the Marketplace's own form, opened over the offer sheet, so nothing typed there is lost.
// It is a dialog of its own, which the sheet under it leaves Escape and Tab to.

import dynamic from 'next/dynamic';
import { createPortal } from 'react-dom';
import { useQuery } from '@tanstack/react-query';
import { location } from '@pantopus/api';

const CreateListingModal = dynamic(() => import('@/app/(site)/(app)/app/marketplace/CreateListingModal'), { ssr: false });

export default function ListSomething({ onClose, onCreated }: { onClose: () => void; onCreated: () => void }) {
  // Where the new listing goes: the area they view the Marketplace from, as on that page. The browser is never asked.
  const read = useQuery({ queryKey: ['tradeListArea'], queryFn: async () => (await location.resolveLocation())?.viewingLocation ?? null, retry: false });
  if (read.isLoading) return null;
  const view = read.data;
  const town = view ? [view.city, view.state].filter(Boolean).join(', ') || null : null;
  return createPortal(
    <div role="dialog" aria-modal="true" aria-label="List something" className="relative z-[70]" data-testid="trade.list">
      <CreateListingModal
        onClose={onClose}
        onCreated={onCreated}
        userLocation={view && Number.isFinite(view.latitude) && Number.isFinite(view.longitude) ? { latitude: Number(view.latitude), longitude: Number(view.longitude) } : null}
        areaName={town}
      />
    </div>,
    document.body,
  );
}
