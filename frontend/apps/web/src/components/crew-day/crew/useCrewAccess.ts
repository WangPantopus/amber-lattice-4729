'use client';

import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { confirmStore, type ConfirmState } from '@/components/ui/confirm-store';
import { onTokenChange } from '@pantopus/api';
import { apiError } from '@/components/money/money';
import { askingAs, isPerson, personOf } from '../lostTap';

export type CrewScope = { current: () => boolean; revoke: () => void; /** No longer on this route: the homes close, and the day is read again as this person may see it. */ offRoute?: (message: string) => void };

/** A private board or visit belongs to the signed-in person at mount. A refusal closes it even
 * if a poll or an earlier action is still in flight. Only a new mount can start over. */
export function useCrewAccess(onDenied: () => void, boardCurrent?: () => boolean, offRoute?: (message: string) => void) {
  const [actor] = useState(() => personOf(null));
  const live = useRef(false);
  const modal = useRef<ConfirmState | null>(null);
  const denied = useRef(false);
  const revoke = useCallback(() => {
    if (!live.current || denied.current) return;
    denied.current = true;
    onDenied();
  }, [onDenied]);
  const current = useCallback(() => {
    if (!live.current || denied.current) return false;
    if (boardCurrent && !boardCurrent()) return false;
    if (isPerson(null, actor)) return true;
    revoke();
    return false;
  }, [actor, revoke, boardCurrent]);
  useLayoutEffect(() => {
    live.current = true;
    const changed = () => { current(); };
    const unsubscribe = onTokenChange(changed);
    window.addEventListener('storage', changed);
    document.addEventListener('visibilitychange', changed);
    return () => {
      live.current = false;
      if (modal.current && modal.current === confirmStore.getSnapshot()) confirmStore.close(false);
      modal.current = null;
      unsubscribe();
      window.removeEventListener('storage', changed);
      document.removeEventListener('visibilitychange', changed);
    };
  }, [current]);
  // The prompt may be global. Retire only the one opened by this stop or visit.
  const prompt = async (open: () => Promise<boolean>) => {
    if (!current()) return false;
    const before = confirmStore.getSnapshot();
    const result = open();
    const shown = confirmStore.getSnapshot();
    if (before !== shown) modal.current = shown;
    return await result && current();
  };
  const ask = useCallback(async <T,>(call: () => Promise<T>, missingEndpoint?: (error: unknown) => boolean) => {
    try { return await askingAs(current)(call); }
    catch (error) {
      const { status, code, message } = apiError(error);
      // May still read the day, and not open its homes.
      if (status === 403 && code === 'NOT_ON_ROUTE_TEAM' && offRoute) { if (current()) offRoute(message); } else if (status === 401 || status === 403 || (status === 404 && !missingEndpoint?.(error)) || status === 410) revoke();
      throw error;
    }
  }, [current, revoke, offRoute]);
  return { ask, current, revoke, prompt };
}
