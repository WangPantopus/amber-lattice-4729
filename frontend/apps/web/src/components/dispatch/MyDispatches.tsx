'use client';

import { useEffect } from 'react';
import Link from 'next/link';
import { ChevronRight, MessageSquareQuote } from 'lucide-react';
import type { dispatch } from '@pantopus/api';
import { dispatchPath, dispatchWaits, useFinishedDispatches, useMyDispatches } from '@/lib/dispatch';

/**
 * "Your requests" in Orders & payments (spec §4 2A step 6): the person's open "What do you need?" asks, those that
 * wait on them first, each opening its page with the quotes side by side. Nothing at all while dispatch is off or
 * nothing is open: never an empty list (D2-INV-4).
 */
export default function MyDispatches({ enabled, onRows }: {
  enabled: boolean;
  /** How many requests it draws (0: none; null: still reading), so the page can leave out its own "nothing yet" line. */
  onRows?: (count: number | null) => void;
}) {
  const { list: rows, known } = useMyDispatches(enabled);
  const drawn = known ? rows.length : null;
  useEffect(() => {
    onRows?.(drawn);
    return () => onRows?.(null);
  }, [drawn, onRows]);
  if (rows.length === 0) return null;
  const ordered = [...rows.filter((d) => dispatchWaits(d)), ...rows.filter((d) => !dispatchWaits(d))];
  return (
    <section className="mb-6" data-testid="orders-dispatches">
      <h2 className="mb-2 text-xs font-bold uppercase tracking-wide text-app-text-secondary">Your requests</h2>
      <ul className="space-y-2">{ordered.map((d) => <Row key={d.id} value={d} />)}</ul>
    </section>
  );
}

/** Their finished requests, under Receipts > Everything: what was agreed, paid and said stays readable on each one's page. */
export function FinishedDispatches({ enabled, onRows }: { enabled: boolean; onRows?: (count: number | null) => void }) {
  const { list: rows, known, hasMore, loadingMore, more } = useFinishedDispatches(enabled);
  const drawn = known ? rows.length : null;
  useEffect(() => {
    onRows?.(drawn);
    return () => onRows?.(null);
  }, [drawn, onRows]);
  if (rows.length === 0) return null;
  return (
    <section className="mt-6" data-testid="finished-dispatches">
      <h2 className="mb-2 text-xs font-bold uppercase tracking-wide text-app-text-secondary">Finished requests</h2>
      <ul className="space-y-2">{rows.map((d) => <Row key={d.id} value={d} finished />)}</ul>
      {hasMore ? (
        <button type="button" disabled={loadingMore} onClick={more} className="mt-3 h-10 w-full rounded-xl border border-app-border text-sm font-semibold text-app-text transition hover:bg-app-hover disabled:opacity-60">
          {loadingMore ? 'Loading…' : 'Show more'}
        </button>
      ) : null}
    </section>
  );
}

/** The day it was for, or the day it was asked: "Sun, Dec 27", with the year once that is another one. */
function dayOf(value: dispatch.DispatchDTO) {
  const at = new Date(value.scheduled_window?.start_at || value.created_at || NaN);
  if (Number.isNaN(at.getTime())) return null;
  return at.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', ...(at.getFullYear() === new Date().getFullYear() ? {} : { year: 'numeric' }) });
}

/** An open request says what it waits for; a finished one what it was, how it ended, with whom and when. */
function Row({ value, finished = false }: { value: dispatch.DispatchDTO; finished?: boolean }) {
  const title = (finished && value.scope?.summary) || value.scope?.category_label || 'Your request';
  const waiting = !finished && dispatchWaits(value) !== null;
  const line = finished ? [value.status_text, value.fulfiller?.name, dayOf(value)].filter(Boolean).join(' · ') : value.status_text || value.fulfiller?.name;
  return (
    <li data-testid={`orders-dispatch-${value.id}`} className={`rounded-xl border bg-app-surface ${waiting ? 'border-primary-200' : 'border-app-border'}`}>
      <Link href={dispatchPath(value.id)} className="flex w-full items-center gap-3 rounded-xl p-4 transition hover:bg-app-hover">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary-50 text-primary-700 dark:bg-primary-900/30 dark:text-primary-300" aria-hidden>
          <MessageSquareQuote className="h-5 w-5" />
        </span>
        <span className="min-w-0 flex-1 text-left">
          <span className="block truncate text-sm font-semibold text-app-text">{title}</span>
          {line ? <span className="mt-0.5 block break-words text-xs text-app-text-secondary">{line}</span> : null}
        </span>
        {waiting ? <span className="shrink-0 rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-700">Needs you</span> : null}
        <ChevronRight className="h-4 w-4 shrink-0 text-app-text-muted" aria-hidden />
      </Link>
    </li>
  );
}
