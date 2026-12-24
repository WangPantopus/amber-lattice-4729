'use client';

import type { ReactNode } from 'react';
import { useHydrated } from '@/hooks/useHydrated';
import { useKeptHeight } from '@/hooks/useKeptHeight';
import { TAKEN_CARE_OF_KEPT } from '@/lib/takenCareOf';
import type { Settling } from './useNeedsYou';

/** The height "Needs you" and the line under it came to last time on this device, at this width of the window. */
const HEIGHT_KEY = 'pantopus_today_one_need_height';
const holdScript = (id: string) => `(function(){try{if(!localStorage.getItem('${TAKEN_CARE_OF_KEPT}'))return;var v=(localStorage.getItem('${HEIGHT_KEY}')||'').split(':'),e=document.getElementById('${id}');e.hidden=false;if(+v[0]===innerWidth&&+v[1]>0)e.style.minHeight=+v[1]+'px'}catch(_){}})()`;

/** Before the page's scripts have started: room for the card, on a device whose person had the switch on. */
export function NeedsYouHeld({ id, className = '' }: { id: string; className?: string }) {
  return (
    <div className={className}>
      <div id={id} hidden suppressHydrationWarning className="min-h-[196px] rounded-2xl bg-surface-muted" />
      <script dangerouslySetInnerHTML={{ __html: holdScript(id) }} />
    </div>
  );
}

/** Where the card goes. Until it is read, as tall as last time, so what is under it stays where it is. */
export default function NeedsYouPlace({ reading, failed, settling, children }: { reading: boolean; failed: boolean; settling: Settling; children: ReactNode }) {
  const hydrated = useHydrated();
  const { box, height } = useKeptHeight(HEIGHT_KEY, { reading, failed });
  return <div ref={box} {...settling} style={hydrated && height ? { minHeight: height } : undefined} className="space-y-2">{children}</div>;
}
