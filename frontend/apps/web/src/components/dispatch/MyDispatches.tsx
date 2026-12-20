'use client';

import { useEffect } from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { ChevronRight, MessageSquareQuote } from 'lucide-react';
import { dispatch as dispatchApi } from '@pantopus/api';
import type { dispatch } from '@pantopus/api';
import { dispatchKeys, dispatchPath, useDispatchOn } from '@/lib/dispatch';

const NEEDS_YOU = new Set(['offers_ready', 'changed', 'reported_done']);

/**
 * "Your requests" in Orders & payments (spec §4 2A step 6): the person's open "What do you need?" asks, those that
 * wait on them first, each opening its page with the quotes side by side. Nothing at all while dispatch is off or
 * nothing is open: never an empty list (D2-INV-4).
 */
export default function MyDispatches({ enabled, onRows }: {
  enabled: boolean;
  /** How many requests it draws (0 while it draws none), so the page can leave out its own "nothing yet" line. */
  onRows?: (count: number) => void;
}) {
  const on = useDispatchOn(enabled);
  const list = useQuery({
    queryKey: dispatchKeys.mine('active'),
    queryFn: () => dispatchApi.listMine({ status: 'active' }),
    enabled: enabled && on,
    staleTime: 30_000,
    refetchOnWindowFocus: true,
    retry: false,
  });
  const rows = (list.data?.dispatches ?? []).filter((d) => d?.id && d.status !== 'drafting');
  const drawn = on ? rows.length : 0;
  useEffect(() => {
    onRows?.(drawn);
    return () => onRows?.(0);
  }, [drawn, onRows]);
  if (!on || rows.length === 0) return null;
  const ordered = [...rows.filter((d) => NEEDS_YOU.has(d.status ?? '')), ...rows.filter((d) => !NEEDS_YOU.has(d.status ?? ''))];
  return (
    <section className="mb-6" data-testid="orders-dispatches">
      <h2 className="mb-2 text-xs font-bold uppercase tracking-wide text-app-text-secondary">Your requests</h2>
      <ul className="space-y-2">{ordered.map((d) => <Row key={d.id} value={d} />)}</ul>
    </section>
  );
}

function Row({ value }: { value: dispatch.DispatchDTO }) {
  const title = value.scope?.category_label || 'Your request';
  const waiting = NEEDS_YOU.has(value.status ?? '');
  return (
    <li data-testid={`orders-dispatch-${value.id}`} className={`rounded-xl border bg-app-surface ${waiting ? 'border-primary-200' : 'border-app-border'}`}>
      <Link href={dispatchPath(value.id)} className="flex w-full items-center gap-3 rounded-xl p-4 transition hover:bg-app-hover">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary-50 text-primary-700 dark:bg-primary-900/30 dark:text-primary-300" aria-hidden>
          <MessageSquareQuote className="h-5 w-5" />
        </span>
        <span className="min-w-0 flex-1 text-left">
          <span className="block truncate text-sm font-semibold text-app-text">{title}</span>
          {value.status_text || value.fulfiller?.name ? (
            <span className="mt-0.5 block break-words text-xs text-app-text-secondary">{value.status_text || value.fulfiller?.name}</span>
          ) : null}
        </span>
        {waiting ? <span className="shrink-0 rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-700">Needs you</span> : null}
        <ChevronRight className="h-4 w-4 shrink-0 text-app-text-muted" aria-hidden />
      </Link>
    </li>
  );
}
