'use client';

import { useEffect } from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { ChevronRight, Package } from 'lucide-react';
import * as api from '@pantopus/api';
import { dispatchPath, useDispatchOn } from '@/lib/dispatch';
import { modeWords, priceLine } from './itemParts';

/**
 * "Your things" in Orders & payments (2C): what the person is selling, lending, renting out or giving away, what they
 * offered on, and what they asked to be told about. Nothing while dispatch is off or nothing is open.
 */
export default function MyThings({ enabled, onRows }: {
  enabled: boolean;
  /** How many it draws (0: none; null: still reading), so the page can leave out its own "nothing yet" line. */
  onRows?: (count: number | null) => void;
}) {
  const on = useDispatchOn(enabled);
  const list = useQuery({
    queryKey: ['dispatch', 'goods', 'mine', 'active'],
    queryFn: async () => {
      const sides = ['offer', 'offers', 'want'] as const;
      const pages = await Promise.all(sides.map((side) => api.dispatchGoods.listMine({ side, status: 'active' }).catch(() => null)));
      const seen = new Set<string>();
      return pages.flatMap((page) => page?.dispatches ?? page?.items ?? []).filter((d) => (d?.id && !seen.has(d.id) ? (seen.add(d.id), true) : false));
    },
    enabled: enabled && on,
    staleTime: 30_000,
    retry: false,
  });
  const rows = (list.data ?? []).filter((d) => d?.id);
  const drawn = !on ? 0 : list.isPending ? null : rows.length;
  useEffect(() => {
    onRows?.(drawn);
    return () => onRows?.(null);
  }, [drawn, onRows]);
  if (!on || rows.length === 0) return null;
  return (
    <section className="mb-6" data-testid="orders-things">
      <h2 className="mb-2 text-xs font-bold uppercase tracking-wide text-app-text-secondary">Your things</h2>
      <ul className="space-y-2">
        {rows.map((d) => {
          const want = d.scope?.side === 'want';
          const title = want ? `Looking for: ${d.scope?.item_want?.query || 'something'}` : d.scope?.item_specs?.title || 'Item';
          const line = [want ? null : modeWords(d.route_mode), want ? null : priceLine(d), d.status_text].filter(Boolean).join(' · ');
          return (
            <li key={d.id} data-testid={`orders-thing-${d.id}`} className="rounded-xl border border-app-border bg-app-surface">
              <Link href={dispatchPath(d.id)} className="flex w-full items-center gap-3 rounded-xl p-4 transition hover:bg-app-hover">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-primary-50 text-primary-700 dark:bg-primary-900/30 dark:text-primary-300" aria-hidden>
                  {d.scope?.item_specs?.photos?.[0]?.url
                    // eslint-disable-next-line @next/next/no-img-element
                    ? <img src={d.scope.item_specs.photos[0].url} alt="" className="h-full w-full object-cover" />
                    : <Package className="h-5 w-5" />}
                </span>
                <span className="min-w-0 flex-1 text-left">
                  <span className="block truncate text-sm font-semibold text-app-text">{title}</span>
                  {line ? <span className="mt-0.5 block break-words text-xs text-app-text-secondary">{line}</span> : null}
                </span>
                <ChevronRight className="h-4 w-4 shrink-0 text-app-text-muted" aria-hidden />
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
