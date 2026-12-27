import { useState } from 'react';

// What was picked on one made-up screen, for the next one: each is a page of its own, and starts again.
const kept: Record<string, unknown> = {};

export function useKept<T>(key: string, first: T): [T, (next: T | ((was: T) => T)) => void] {
  const [value, setValue] = useState<T>(() => (key in kept ? (kept[key] as T) : first));
  return [value, (next) => setValue((was) => { const now = typeof next === 'function' ? (next as (was: T) => T)(was) : next; kept[key] = now; return now; })];
}
