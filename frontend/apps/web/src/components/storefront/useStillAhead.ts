import { useEffect, useState } from 'react';

/** Whether a moment is still to come, and it stops being so on the minute, without a new read of the page. Nothing asked: false. */
export function useStillAhead(at: string | undefined): boolean {
  const [passed, setPassed] = useState<string | null>(null);
  useEffect(() => {
    if (!at) return undefined;
    // Asked again on coming back: a computer that slept, or a tab that was put away, may have missed it.
    const look = () => { if (Date.parse(at) <= Date.now()) setPassed(at); };
    const timer = window.setTimeout(look, Math.max(0, Date.parse(at) - Date.now()) + 50);
    document.addEventListener('visibilitychange', look);
    return () => { window.clearTimeout(timer); document.removeEventListener('visibilitychange', look); };
  }, [at]);
  return at !== undefined && passed !== at;
}
