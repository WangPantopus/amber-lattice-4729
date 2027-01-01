'use client';

// A section page's leaves (the Fridge card, a residency letter, the ballot…) are views of that page, named in its
// address as `?view=`. The browser's Back closes one, a link can open one, and nothing is asked of the server to show it.

import { useLayoutEffect, useRef } from 'react';
import { useSearchParams } from 'next/navigation';

function addressWith(view: string | null): string {
  const params = new URLSearchParams(window.location.search);
  if (view) params.set('view', view); else params.delete('view');
  const query = params.toString();
  return `${window.location.pathname}${query ? `?${query}` : ''}`;
}

export function useLeaf<View extends string>(views: readonly View[]) {
  const asked = useSearchParams().get('view');
  const view = views.find((name) => name === asked) ?? null;
  // Opened from this page: Back is one step, and the page returns to where the person left it.
  const openedAt = useRef<number | null>(null);
  const shown = useRef(view);

  useLayoutEffect(() => {
    if (shown.current === view) return;
    shown.current = view;
    if (view) window.scrollTo(0, 0);
    else if (openedAt.current !== null) {
      window.scrollTo(0, openedAt.current);
      openedAt.current = null;
    }
  }, [view]);

  return {
    view,
    open: (next: View) => {
      openedAt.current = window.scrollY;
      window.history.pushState(null, '', addressWith(next));
    },
    close: () => {
      if (openedAt.current !== null) window.history.back();
      // Opened by its address: there is no page behind it to go back to.
      else window.history.replaceState(null, '', addressWith(null));
    },
  };
}
