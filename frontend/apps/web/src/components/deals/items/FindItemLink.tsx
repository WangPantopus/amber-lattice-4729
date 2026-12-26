'use client';

import { Sparkles } from 'lucide-react';
import Link from '@/components/takenCareOf/OnlineLink';
import { useItemDeals } from '@/lib/takenCareOf';
import { FIND_ITEM_PATH } from '../paths';
import { handOver } from './find';

/** Beside "Save this search" in the Marketplace: the same words, looked for until one fits. They never go into the address. */
export default function FindItemLink({ search }: { search: { query: string; filters: { category?: string } } | null }) {
  if (!useItemDeals().on) return null;
  return (
    <Link href={FIND_ITEM_PATH} onClick={() => handOver({ query: search?.query.trim() ?? '', category: search?.filters.category ?? null })} data-testid="marketplace.findItem"
      className="inline-flex flex-shrink-0 items-center gap-1.5 self-start whitespace-nowrap rounded-full border border-app-border bg-app-surface px-3 py-1.5 text-xs font-semibold text-primary-600 transition hover:bg-app-hover dark:text-primary-400"><Sparkles className="h-3.5 w-3.5" aria-hidden />Buy with Pantopus</Link>
  );
}
