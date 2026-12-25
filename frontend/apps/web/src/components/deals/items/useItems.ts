'use client';

import { useEffect, useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { dealItems, getAuthToken } from '@pantopus/api';
import { statusOf } from '../words';

const signedIn = () => typeof window !== 'undefined' && !!getAuthToken();
const again = (count: number, error: unknown) => count < 1 && (statusOf(error) ?? 500) >= 500;

/** What stays the same for a moment: while somebody types, the list isn't read for every letter. */
export function useCalm<T>(value: T, ms = 700): T {
  const [calm, setCalm] = useState(value);
  useEffect(() => { const timer = setTimeout(() => setCalm(value), ms); return () => clearTimeout(timer); }, [value, ms]);
  return calm;
}

/** What a seller of this category can confirm, with what their words suggest. `kind`: the one they chose. */
export function useFactList({ category, kind, text, enabled }: { category: string; kind: string | null; text: string; enabled: boolean }) {
  const words = useCalm(text);
  return useQuery({
    queryKey: ['items', 'facts', category, kind, words], queryFn: () => dealItems.getFactList(category, { kind, text: words }), enabled: enabled && signedIn(),
    staleTime: 60_000, retry: again,
    // Another word in the title changes nothing that is on the screen; another category does.
    placeholderData: (before, query) => (query?.queryKey[2] === category ? keepPreviousData(before) : undefined),
  });
}
