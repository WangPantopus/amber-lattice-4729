'use client';

// The Story Reader's Aa settings, kept in this browser: the paper (Light, Warm Sepia, Dark Ink) and the text size
// (S, M, L, XL = 14, 16, 18, 20 px body). Until the person picks a paper, the reader follows the app's light or dark
// look. The paper colours the reader only; the magazine follows the app.
import { useCallback, useSyncExternalStore } from 'react';

export type Paper = 'light' | 'sepia' | 'dark';
export const PAPERS: { id: Paper; label: string }[] = [
  { id: 'light', label: 'Light' },
  { id: 'sepia', label: 'Warm Sepia' },
  { id: 'dark', label: 'Dark Ink' },
];
export const SIZES = [
  { px: 14, label: 'S', name: 'Small' },
  { px: 16, label: 'M', name: 'Medium' },
  { px: 18, label: 'L', name: 'Large' },
  { px: 20, label: 'XL', name: 'Extra large' },
] as const;

const PAPER_KEY = 'pantopus.reader.paper';
const SIZE_KEY = 'pantopus.reader.size';
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((listener) => listener());

function subscribe(listener: () => void) {
  listeners.add(listener);
  const onStorage = (event: StorageEvent) => {
    if (event.key === PAPER_KEY || event.key === SIZE_KEY) listener();
  };
  const scheme = typeof window !== 'undefined' && window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
  window.addEventListener('storage', onStorage);
  scheme?.addEventListener?.('change', listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', onStorage);
    scheme?.removeEventListener?.('change', listener);
  };
}

function read(key: string): string | null {
  try { return window.localStorage.getItem(key); } catch { return null; }
}

function paperSnapshot(): string {
  const chosen = read(PAPER_KEY);
  if (chosen === 'light' || chosen === 'sepia' || chosen === 'dark') return `${chosen}:chosen`;
  const dark = typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)').matches;
  return dark ? 'dark:auto' : 'light:auto';
}

function sizeSnapshot(): number {
  const value = Number(read(SIZE_KEY));
  return SIZES.some((size) => size.px === value) ? value : 16;
}

/**
 * The reader's paper and size, and setters that keep them in this browser. `paper` is what shows (the app's look
 * until one is picked); `attribute` is the paper's data-paper value ('auto' until one is picked, so a page drawn on the
 * server follows the system's light or dark look with no flash).
 */
export function useReaderSettings() {
  const paperState = useSyncExternalStore(subscribe, paperSnapshot, () => 'light:auto');
  const size = useSyncExternalStore(subscribe, sizeSnapshot, () => 16);
  const [shown, how] = paperState.split(':');
  const paper = shown as Paper;
  const attribute: Paper | 'auto' = how === 'chosen' ? paper : 'auto';
  const setPaper = useCallback((next: Paper) => {
    try { window.localStorage.setItem(PAPER_KEY, next); } catch { /* not kept */ }
    emit();
  }, []);
  const setSize = useCallback((next: number) => {
    try { window.localStorage.setItem(SIZE_KEY, String(next)); } catch { /* not kept */ }
    emit();
  }, []);
  return { paper, attribute, size, setPaper, setSize };
}

/** The app's own look as a paper (light or dark), for the magazine's cards and maps. */
export function useAppPaper(): Paper {
  return useSyncExternalStore(subscribe, () => (window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'), () => 'light');
}
