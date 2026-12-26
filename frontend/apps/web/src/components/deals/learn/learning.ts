'use client';

// What the learning pages share: the switch, the keys, and the few sentences the app holds itself (contract 10, section 11).

import { useCallback } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { needsYouChanged } from '@/components/takenCareOf/keys';
import { DEAL_KEY } from '../keys';

export const LEARNING_KEY = ['assistant', 'learning'] as const;

export const NOTHING_CHANGED = 'I couldn’t confirm that. Nothing changed yet.';
export const CHECK_MEMORY = 'I couldn’t confirm that. Check What Pantopus remembers.';
export const REMEMBERED = 'Remembered. You can change or forget it any time.';
export const NOT_AGAIN = 'Okay. I won’t ask again.';

/** Something about what is remembered changed: what is remembered, the rows on Taken care of, and every search that may use it. */
/** `gone`: a preference that was forgotten a moment ago, which nobody asks for again. */
export function useLearningChanged(): (gone?: string) => Promise<void> {
  const client = useQueryClient();
  return useCallback(async (gone?: string) => {
    void client.invalidateQueries({ queryKey: DEAL_KEY });
    needsYouChanged(client);
    // Taken care of, the list and the learning page all stand under this.
    await client.invalidateQueries({ queryKey: ['assistant'], predicate: (query) => !gone || !query.queryKey.includes(gone) });
  }, [client]);
}

/** A button that waited lost the keyboard: it goes back there once it can be pressed again, unless it went somewhere else meanwhile. */
export const backTo = (at: HTMLElement | null) => { setTimeout(() => { if (at?.isConnected && (!document.activeElement || document.activeElement === document.body)) at.focus({ preventScroll: true }); }, 80); };
