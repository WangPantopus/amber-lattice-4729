'use client';

import { useEffect, useState } from 'react';
import { Loader2, WifiOff } from 'lucide-react';
import { useOnlineStatus } from '@/components/map/OfflineIndicator';
import { useSaysOffline } from './offlineSaid';

const SLOW_MS = 2000;

/** How old the page is, once it matters: a refresh that takes more than a moment, or no connection. */
export default function AgeLine({ readAt, updating, className = '', always = false, offline = false }: {
  readAt: number; updating: boolean; className?: string;
  /** Without the wait, and as if offline: for looking at it. */
  always?: boolean; offline?: boolean;
}) {
  const isOnline = useOnlineStatus().isOnline && !offline;
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (!updating) { setSlow(false); return; }
    const timer = setTimeout(() => setSlow(true), SLOW_MS);
    return () => clearTimeout(timer);
  }, [updating]);
  useSaysOffline(!!readAt && !isOnline);
  if (!readAt || (isOnline && !((slow || always) && updating))) return null;
  const at = new Date(readAt);
  // With the day when it isn't today's: "Tuesday, 8:02 AM".
  const time = at.toLocaleString('en-US', { ...(at.toDateString() === new Date().toDateString() ? {} : { weekday: 'long' }), hour: 'numeric', minute: '2-digit' }).replace(/^(\w+day),? (?:at )?/, '$1, ');
  const Icon = isOnline ? Loader2 : WifiOff;
  return (
    <p role="status" className={`${className} mb-3 flex items-center gap-2 text-[14px] ${isOnline ? 'justify-center text-app-text-secondary' : 'sticky top-16 z-30 rounded-xl border border-amber-300 bg-amber-50 px-4 py-2.5 font-semibold text-app-warning'}`} data-testid="ageLine">
      <Icon aria-hidden className={`h-4 w-4 shrink-0 ${isOnline ? 'animate-spin motion-reduce:animate-none' : ''}`} />
      {isOnline ? `Updating. This is from ${time}.` : `You’re offline. This is from ${time}.`}
    </p>
  );
}
