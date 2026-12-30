'use client';

import { useId, useState } from 'react';
import { toast } from '@/components/ui/toast-store';
import BottomSheet from '@/components/ui/BottomSheet';
import { useAreaPicker } from '@/hooks/useAreaPicker';
import { launchFeatures } from '@/lib/featureFlags';
import ItemResults from './ItemResults';

/**
 * "Find it nearby" beside a thing somebody may bring to a plan: the search for things to buy, over the page they are on.
 * The words stand in the box as a draft: nothing is looked for until they press Search, and neither the page's address nor
 * the search says where the words came from. For somebody signed in; the caller leaves it out for anyone else.
 */
export default function FindNearby({ words }: { words: string }) {
  const [open, setOpen] = useState(false);
  if (!launchFeatures.businessDirectory) return null;
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} aria-label={`Find ${words} nearby`} data-testid="find-nearby"
        className="min-h-[36px] self-start text-left text-[13px] font-semibold leading-[18px] text-app-link">Find it nearby</button>
      {open && <Search draft={words} onClose={() => setOpen(false)} />}
    </>
  );
}

function Search({ draft, onClose }: { draft: string; onClose: () => void }) {
  const [text, setText] = useState(draft);
  const [asked, setAsked] = useState('');
  const box = useId();
  const area = useAreaPicker((message) => toast.error(message));
  const point = area.viewingLat != null && area.viewingLng != null ? { lat: area.viewingLat, lng: area.viewingLng } : null;
  return (
    <BottomSheet open onClose={onClose} title="Find it nearby" subhead="Nobody on the plan sees what you look for.">
      <form className="flex items-end gap-2" onSubmit={(event) => { event.preventDefault(); if (text.trim().length >= 2) setAsked(text.trim()); }}>
        <label htmlFor={box} className="sr-only">What to look for</label>
        <input id={box} type="search" value={text} maxLength={80} autoComplete="off" onChange={(event) => setText(event.target.value)}
          className="h-11 min-w-0 flex-1 rounded-xl border border-app-border bg-app-surface px-3 text-base text-app-text" />
        <button type="submit" disabled={text.trim().length < 2} className="h-11 flex-none rounded-xl bg-primary-600 px-4 text-sm font-semibold text-white hover:bg-primary-700 disabled:opacity-50">Search</button>
      </form>
      {asked && area.areaStatus !== 'resolving' && (
        <div className="-mx-3 mt-3"><ItemResults words={asked} point={point} source="search" useMyLocation={() => void area.refreshDeviceLocation()} /></div>
      )}
    </BottomSheet>
  );
}
