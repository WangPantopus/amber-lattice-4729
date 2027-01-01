'use client';

import dynamic from 'next/dynamic';
import { useEffect, useState, type ComponentProps, type ReactNode } from 'react';
import ErrorBoundary from '@/components/ui/ErrorBoundary';
import type ExploreMapType from './ExploreMap';

const ExploreMap = dynamic(() => import('./ExploreMap'), { ssr: false, loading: () => <div className="absolute inset-0 animate-pulse bg-app-surface-sunken" /> });

/**
 * The list beside the map on a wide screen, and one or the other under a List | Map switch on a phone. The list is the
 * server's own; the map's code is loaded only where it is shown.
 */
export default function ExploreLayout({ children, map }: { children: ReactNode; map: ComponentProps<typeof ExploreMapType> }) {
  const [wide, setWide] = useState(false);
  const [onMap, setOnMap] = useState(false);
  useEffect(() => {
    const query = window.matchMedia('(min-width: 1024px)');
    const read = () => setWide(query.matches);
    read();
    query.addEventListener('change', read);
    return () => query.removeEventListener('change', read);
  }, []);
  const tab = (active: boolean) => `h-9 flex-1 rounded-full text-sm font-semibold ${active ? 'bg-app-surface text-app-text shadow-sm' : 'text-app-text-secondary'}`;
  // A new list opens its own map where its businesses are.
  const key = JSON.stringify(map);
  return (
    <div>
      <div className="mb-4 flex rounded-full bg-app-surface-sunken p-1 lg:hidden" role="group" aria-label="Show as">
        <button type="button" aria-pressed={!onMap} onClick={() => setOnMap(false)} className={tab(!onMap)}>List</button>
        <button type="button" aria-pressed={onMap} onClick={() => setOnMap(true)} className={tab(onMap)}>Map</button>
      </div>
      <div className="lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] lg:gap-6">
        <div className={onMap ? 'max-lg:hidden' : ''}>{children}</div>
        <div className={`relative overflow-hidden rounded-2xl border border-app-border ${onMap ? 'h-[70vh]' : 'max-lg:hidden'} lg:sticky lg:top-20 lg:h-[calc(100vh-7rem)]`}>
          {(wide || onMap) && (
            <ErrorBoundary fallback={<p className="p-6 text-sm text-app-text-secondary">The map can&apos;t load here. The list has every business.</p>}>
              <ExploreMap key={key} {...map} />
            </ErrorBoundary>
          )}
        </div>
      </div>
    </div>
  );
}
