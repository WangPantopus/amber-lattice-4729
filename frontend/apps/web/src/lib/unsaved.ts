'use client';

import { useCallback, useEffect, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { confirmStore } from '@/components/ui/confirm-store';

export interface UnsavedWords { title: string; description: string; confirmLabel: string; cancelLabel: string }

export const POST_WORDS: UnsavedWords = { title: 'Throw away what you wrote?', description: 'Your post isn’t sent yet, and it won’t be kept.',
  confirmLabel: 'Throw away', cancelLabel: 'Keep writing' };
export const PLAN_WORDS: UnsavedWords = { title: 'Leave this plan?', description: 'What you filled in here won’t be kept.', confirmLabel: 'Leave', cancelLabel: 'Keep going' };

/** Asks before something typed is thrown away. True when it may go. */
export function askToDiscard(words: UnsavedWords): Promise<boolean> {
  return Promise.resolve(confirmStore.open({ ...words, variant: 'destructive' })).then(Boolean);
}

/** While `dirty`, the browser asks before a reload or closing the tab. */
export function useWarnOnUnload(dirty: boolean): void {
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);
}

/**
 * For a page that holds what somebody typed: a reload asks (the browser's own words), and so does any link that leads away
 * from it, and any entry of the app's menus (`data-leaves`). The browser's Back isn't covered.
 */
export function useAskBeforeLeaving(dirty: boolean, words: UnsavedWords): void {
  const router = useRouter();
  const { title, description, confirmLabel, cancelLabel } = words;
  useWarnOnUnload(dirty);
  const follow = useCallback(async (href: string) => {
    if (await askToDiscard({ title, description, confirmLabel, cancelLabel })) router.push(href);
  }, [router, title, description, confirmLabel, cancelLabel]);
  // They said it may go: the menu entry they pressed is pressed again, and this time let through.
  const allowed = useRef(false);
  useEffect(() => {
    if (!dirty) return;
    const click = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      // The app's own menu is made of buttons that open a page, marked data-leaves.
      const leaves = (event.target as Element | null)?.closest?.('[data-leaves]') as HTMLElement | null;
      if (leaves) {
        if (allowed.current) return;
        event.preventDefault();
        event.stopPropagation();
        void askToDiscard({ title, description, confirmLabel, cancelLabel }).then((yes) => {
          if (!yes) return;
          allowed.current = true;
          leaves.click();
        });
        return;
      }
      const link = (event.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null;
      if (!link || (link.target && link.target !== '_self') || link.hasAttribute('download') || link.origin !== window.location.origin
        || (link.pathname === window.location.pathname && link.search === window.location.search)) return;
      event.preventDefault();
      event.stopPropagation();
      void follow(link.pathname + link.search + link.hash);
    };
    document.addEventListener('click', click, true);
    return () => document.removeEventListener('click', click, true);
  }, [dirty, follow, title, description, confirmLabel, cancelLabel]);
}
