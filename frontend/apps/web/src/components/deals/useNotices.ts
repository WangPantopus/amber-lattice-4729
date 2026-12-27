import { useEffect, useRef } from 'react';
import { useBadges } from '@/contexts/BadgeContext';

const NONE: readonly string[] = [];

/** What the other one does, and what Pantopus does by itself, comes with a notification: the page is read again then. `events`: others that say the same, without one. */
export function useNotices(on: boolean, again: () => void, events: readonly string[] = NONE) {
  const { socket } = useBadges();
  const latest = useRef(again);
  useEffect(() => { latest.current = again; });
  useEffect(() => {
    if (!on || !socket) return undefined;
    const heard = () => latest.current();
    const all = ['notification:new', ...events];
    for (const name of all) socket.on(name, heard);
    return () => { for (const name of all) socket.off(name, heard); };
  }, [on, socket, events]);
}
