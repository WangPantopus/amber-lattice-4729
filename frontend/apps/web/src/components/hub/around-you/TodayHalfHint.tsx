'use client';

// The half of Today an address asks for (/app/today?half=around), told by the server's page, so Today's very first
// paint is already that half. The page itself reads the address only once it runs in the browser, and drawing At home
// first and then swapping in Around you moved the whole page (CLS about 0.22 at 1,440 px, 2026-12-03).
import { createContext, useContext, type ReactNode } from 'react';
import type { TodayHalf } from '@/lib/aroundYou';

const HalfHint = createContext<TodayHalf | null>(null);

export function TodayHalfHint({ half, children }: { half: TodayHalf | null; children: ReactNode }) {
  return <HalfHint.Provider value={half}>{children}</HalfHint.Provider>;
}

/** The half the address asked for, when the server's page said; null otherwise. */
export function useTodayHalfHint(): TodayHalf | null {
  return useContext(HalfHint);
}
