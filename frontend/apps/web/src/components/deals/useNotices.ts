import { useEffect, useRef } from 'react';
import { useBadges } from '@/contexts/BadgeContext';

/** What the other one does, and what Pantopus does by itself, comes with a notification: the page is read again then. */
export function useNotices(on: boolean, again: () => void) {
  const { socket } = useBadges();
  const latest = useRef(again);
  useEffect(() => { latest.current = again; });
  useEffect(() => {
    if (!on || !socket) return undefined;
    const heard = () => latest.current();
    socket.on('notification:new', heard);
    return () => { socket.off('notification:new', heard); };
  }, [on, socket]);
}
