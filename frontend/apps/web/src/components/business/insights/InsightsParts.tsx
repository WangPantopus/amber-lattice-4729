'use client';

import type { ReactNode } from 'react';
import { ArrowDownRight, ArrowRight, ArrowUpRight, RotateCw } from 'lucide-react';
import type { InsightsPeriod } from '@pantopus/api';
import { trendWords } from './insightsFormat';

/** The server's trend for the window: nothing at all when it sent none (never a made-up 0% or 100%). */
export function TrendPill({ trend, period }: { trend: number | null; period: InsightsPeriod | string }) {
  if (trend == null) return null;
  const words = trendWords(trend, period);
  const up = trend > 0;
  const down = trend < 0;
  const Icon = up ? ArrowUpRight : down ? ArrowDownRight : ArrowRight;
  const tone = up
    ? 'bg-green-50 text-green-700 dark:bg-green-950/40'
    : down
      ? 'bg-rose-50 text-rose-700 dark:bg-rose-950/40'
      : 'bg-app-surface-sunken text-app-text-secondary';
  return (
    <span className={`inline-flex items-center gap-0.5 rounded-full px-1.5 py-0.5 text-xs font-semibold tabular-nums ${tone}`} title={words}>
      <Icon className="h-3 w-3" aria-hidden />
      <span aria-hidden>{Math.abs(trend)}%</span>
      <span className="sr-only">{words}</span>
    </span>
  );
}

export function KpiTile({ label, value, sub, trend, period, onOpen, openLabel, unavailable }: {
  label: string;
  value: ReactNode;
  sub?: ReactNode;
  trend?: number | null;
  period: InsightsPeriod | string;
  onOpen?: () => void;
  /** What a tap opens, for screen readers ("Open Insights"). */
  openLabel?: string;
  /** The server couldn't count this one: a quiet word instead of a number. */
  unavailable?: boolean;
}) {
  const body = (
    <>
      <span className="flex items-start justify-between gap-2">
        <span className="text-xs font-medium text-app-text-secondary">{label}</span>
        {!unavailable && <TrendPill trend={trend ?? null} period={period} />}
      </span>
      <span className="mt-1 block text-2xl font-bold tabular-nums text-app-text">{unavailable ? '—' : value}</span>
      <span className="mt-0.5 block min-h-[1rem] text-xs text-app-text-secondary">{unavailable ? 'Couldn’t load this just now' : sub}</span>
    </>
  );
  // A column from the top: a stretched button would centre its words, below those of the tile beside it.
  const cls = 'flex h-full min-h-[104px] w-full flex-col justify-start rounded-xl border border-app-border bg-app-surface p-4 text-left';
  return onOpen ? (
    <button type="button" onClick={onOpen}
      className={`${cls} transition hover:border-violet-300 hover:bg-app-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500`}>
      {body}
      {openLabel && <span className="sr-only">. {openLabel}</span>}
    </button>
  ) : (
    <div className={cls}>{body}</div>
  );
}

export function InsightCard({ title, eyebrow, children, className = '', action }: {
  title: string;
  eyebrow?: string;
  children: ReactNode;
  className?: string;
  action?: ReactNode;
}) {
  return (
    <section className={`rounded-xl border border-app-border bg-app-surface p-5 ${className}`} aria-label={title}>
      <div className="mb-3 flex items-start justify-between gap-3">
        <div>
          {eyebrow && <p className="text-[11px] font-semibold uppercase tracking-wider text-app-business">{eyebrow}</p>}
          <h3 className="text-sm font-semibold text-app-text">{title}</h3>
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}

/** One section the server couldn't count this time (it answered null): the rest of the page carries on. */
export function SectionUnavailable({ what, onRetry, retrying }: { what: string; onRetry?: () => void; retrying?: boolean }) {
  return (
    <div className="flex items-center justify-between gap-3 rounded-lg bg-app-surface-sunken px-3 py-2.5 text-sm text-app-text-secondary" role="status">
      <span>Couldn’t load {what} just now.</span>
      {onRetry && (
        <button type="button" onClick={onRetry} disabled={retrying}
          className="inline-flex items-center gap-1 text-xs font-semibold text-violet-700 hover:underline disabled:opacity-60">
          <RotateCw className={`h-3.5 w-3.5 ${retrying ? 'animate-spin' : ''}`} aria-hidden />
          {retrying ? 'Trying…' : 'Try again'}
        </button>
      )}
    </div>
  );
}

/** A label and its count on one line. */
export function StatRow({ label, value, hint }: { label: ReactNode; value: ReactNode; hint?: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-1.5 text-sm">
      <span className="text-app-text-secondary">
        {label}
        {hint && <span className="block text-xs text-app-text-muted">{hint}</span>}
      </span>
      <span className="font-semibold tabular-nums text-app-text">{value}</span>
    </div>
  );
}

/** A horizontal bar for one share of a total (where people found the page). */
export function ShareBar({ label, value, max }: { label: string; value: number; max: number }) {
  const width = max > 0 ? Math.max(2, (value / max) * 100) : 0;
  return (
    <div className="py-1">
      <div className="flex items-baseline justify-between gap-3 text-sm">
        <span className="truncate text-app-text">{label}</span>
        <span className="font-semibold tabular-nums text-app-text">{value.toLocaleString('en-US')}</span>
      </div>
      <div className="mt-1 h-1.5 w-full rounded-full bg-app-surface-sunken" aria-hidden>
        <div className="h-1.5 rounded-full bg-violet-500" style={{ width: `${value > 0 ? width : 0}%` }} />
      </div>
    </div>
  );
}

export function Pill({ children, tone = 'plain' }: { children: ReactNode; tone?: 'plain' | 'violet' }) {
  return (
    <span className={`inline-flex items-center rounded-full px-2.5 py-1 text-xs font-medium ${
      tone === 'violet' ? 'bg-app-business-bg text-app-business' : 'bg-app-surface-sunken text-app-text-secondary'
    }`}>
      {children}
    </span>
  );
}

const shimmer = 'animate-pulse rounded bg-app-surface-sunken';

/** Placeholders the same size as what replaces them, so nothing moves when the numbers arrive. */
export function KpiSkeleton() {
  return (
    <div className="min-h-[104px] rounded-xl border border-app-border bg-app-surface p-4" aria-hidden>
      <div className={`h-3 w-16 ${shimmer}`} />
      <div className={`mt-3 h-7 w-20 ${shimmer}`} />
      <div className={`mt-2 h-3 w-24 ${shimmer}`} />
    </div>
  );
}

export function CardSkeleton({ height, className = '' }: { height: number; className?: string }) {
  return (
    <div className={`rounded-xl border border-app-border bg-app-surface p-5 ${className}`} style={{ minHeight: height }} aria-hidden>
      <div className={`h-3 w-32 ${shimmer}`} />
      <div className={`mt-4 h-4 w-3/4 ${shimmer}`} />
      <div className={`mt-2 h-4 w-1/2 ${shimmer}`} />
      <div className={`mt-2 h-4 w-2/3 ${shimmer}`} />
    </div>
  );
}

export function ChartSkeleton() {
  return (
    <div aria-hidden>
      <div className="mb-2 h-6" />
      <div className="flex gap-2">
        <div className="w-7" />
        <div className={`h-36 flex-1 ${shimmer}`} />
      </div>
      <div className="mt-1 h-4" />
    </div>
  );
}
