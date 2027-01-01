'use client';

import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { onTokenChange } from '@pantopus/api';
import { apiError } from '@/components/money/money';
import { askingAs, isPerson, personOf } from '../lostTap';

/** A private board or visit belongs to the signed-in person at mount. A refusal closes it even
 * if a poll or an earlier action is still in flight. Only a new mount can start over. */
export function useCrewAccess(onDenied: () => void) {
  const [actor] = useState(() => personOf(null));
  const live = useRef(false);
  const denied = useRef(false);
  const revoke = useCallback(() => {
    if (!live.current || denied.current) return;
    denied.current = true;
    onDenied();
  }, [onDenied]);
  const current = useCallback(() => {
    if (!live.current || denied.current) return false;
    if (isPerson(null, actor)) return true;
    revoke();
    return false;
  }, [actor, revoke]);
  useLayoutEffect(() => {
    live.current = true;
    const changed = () => { current(); };
    const unsubscribe = onTokenChange(changed);
    window.addEventListener('storage', changed);
    document.addEventListener('visibilitychange', changed);
    return () => {
      live.current = false;
      unsubscribe();
      window.removeEventListener('storage', changed);
      document.removeEventListener('visibilitychange', changed);
    };
  }, [current]);
  const ask = useCallback(async <T,>(call: () => Promise<T>) => {
    try { return await askingAs(current)(call); }
    catch (error) {
      const { status } = apiError(error);
      if (status === 401 || status === 403 || status === 404 || status === 410) revoke();
      throw error;
    }
  }, [current, revoke]);
  return { ask, current, revoke };
}
