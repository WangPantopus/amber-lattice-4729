'use client';

import { useCallback, useId, useMemo, useRef, useState } from 'react';
import { count, dayWords, plural, zoneCaption } from './insightsFormat';

/**
 * Page views per day (Wave F §5.2): one bar per server calendar day, drawn as the server sent them (zero-filled, oldest
 * first; never re-bucketed). Hover, tap or the arrow keys pick a day and show its exact date and count.
 */
export default function InsightsDailyChart({ days, periodLabel, timezone }: {
  days: Array<{ date: string; count: number }>;
  /** "last 30 days". */
  periodLabel: string;
  /** The server's timezone for its days, when it names one. */
  timezone?: string | null;
}) {
  const [picked, setPicked] = useState<number | null>(null);
  // Named only when the business's zone isn't the reader's (the server counts days in the business's zone).
  const zone = useMemo(() => zoneCaption(timezone), [timezone]);
  const plotRef = useRef<HTMLDivElement>(null);
  const tipId = useId();
  const max = useMemo(() => days.reduce((m, d) => Math.max(m, Number(d.count) || 0), 0), [days]);
  const total = useMemo(() => days.reduce((sum, d) => sum + (Number(d.count) || 0), 0), [days]);
  const busiest = useMemo(() => days.reduce<{ date: string; count: number } | null>(
    (best, d) => (!best || d.count > best.count ? d : best), null,
  ), [days]);
  // A rounded top for the axis just above the busiest day (labelled; the bars are drawn against it).
  const top = useMemo(() => {
    if (max <= 0) return 1;
    const step = 10 ** Math.floor(Math.log10(max));
    for (const k of [1, 1.5, 2, 3, 4, 5, 6, 8, 10]) if (k * step >= max) return k * step;
    return 10 * step;
  }, [max]);

  const pickAt = useCallback((clientX: number) => {
    const el = plotRef.current;
    if (!el || days.length === 0) return;
    const rect = el.getBoundingClientRect();
    const i = Math.floor(((clientX - rect.left) / rect.width) * days.length);
    setPicked(Math.min(days.length - 1, Math.max(0, i)));
  }, [days.length]);

  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (days.length === 0) return;
    const at = picked ?? days.length - 1;
    let next: number | null = null;
    if (e.key === 'ArrowLeft') next = Math.max(0, at - 1);
    else if (e.key === 'ArrowRight') next = Math.min(days.length - 1, at + 1);
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = days.length - 1;
    else if (e.key === 'Escape') { setPicked(null); return; }
    if (next != null) {
      e.preventDefault();
      setPicked(next);
    }
  };

  const shown = picked != null ? days[picked] : null;
  const summary = days.length
    ? `Page views per day, ${periodLabel}: ${plural(total, 'view', 'views')} in all${busiest && busiest.count > 0 ? `, most on ${dayWords(busiest.date, 'long')} (${count(busiest.count)})` : ''}. Use the left and right arrow keys to read each day.`
    : `No days to show for the ${periodLabel}.`;
  const first = days[0]?.date;
  const last = days[days.length - 1]?.date;
  const middle = days.length > 6 ? days[Math.floor((days.length - 1) / 2)]?.date : null;

  return (
    <div className="w-full">
      <div className="relative">
        {/* The exact day under the pointer or focus. */}
        <div id={tipId} role="status" aria-live="polite" className="mb-2 flex h-6 items-baseline gap-2 text-sm">
          {shown ? (
            <>
              <span className="font-semibold tabular-nums text-app-text">{plural(shown.count, 'view', 'views')}</span>
              <span className="text-app-text-secondary">{dayWords(shown.date, 'long')}</span>
            </>
          ) : (
            <span className="text-app-text-muted">Hover or tap a day for its exact count</span>
          )}
        </div>
        <div className="flex gap-2">
          <div className="flex h-36 w-7 flex-col justify-between text-right text-[10px] tabular-nums text-app-text-muted" aria-hidden>
            <span>{count(top)}</span>
            <span>0</span>
          </div>
          <div
            ref={plotRef}
            role="img"
            aria-label={summary}
            aria-describedby={tipId}
            tabIndex={0}
            onKeyDown={onKeyDown}
            onPointerMove={(e) => pickAt(e.clientX)}
            onPointerDown={(e) => pickAt(e.clientX)}
            onPointerLeave={(e) => { if (e.pointerType === 'mouse') setPicked(null); }}
            onBlur={() => setPicked(null)}
            className="relative flex h-36 flex-1 touch-pan-y items-end gap-px rounded-md border-b border-app-border outline-none focus-visible:ring-2 focus-visible:ring-violet-500"
          >
            <div className="pointer-events-none absolute inset-x-0 top-0 border-t border-dashed border-app-border-subtle" aria-hidden />
            {days.map((d, i) => {
              const h = top > 0 ? (Math.max(0, Number(d.count) || 0) / top) * 100 : 0;
              const on = picked === i;
              return (
                <div key={d.date} className="relative flex h-full min-w-0 flex-1 items-end" aria-hidden>
                  {on && <div className="absolute inset-0 rounded-sm bg-violet-500/10" />}
                  <div
                    className={`relative w-full rounded-t-sm transition-colors ${on ? 'bg-violet-700' : 'bg-violet-500'} ${d.count > 0 ? '' : 'opacity-0'}`}
                    style={{ height: `${d.count > 0 ? Math.max(h, 2) : 0}%` }}
                  />
                </div>
              );
            })}
          </div>
        </div>
        <div className="mt-1 flex justify-between pl-9 text-[11px] text-app-text-muted" aria-hidden>
          <span>{first ? dayWords(first) : ''}</span>
          {middle && <span>{dayWords(middle)}</span>}
          <span>{last ? dayWords(last) : ''}</span>
        </div>
      </div>
      {zone && <p className="mt-1 pl-9 text-[11px] text-app-text-muted">Days in {zone}</p>}
    </div>
  );
}
