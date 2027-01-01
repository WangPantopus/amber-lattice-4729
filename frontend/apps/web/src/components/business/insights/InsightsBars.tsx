'use client';

import { useCallback, useId, useRef, useState, type KeyboardEvent } from 'react';

export interface Bar { key: string; label: string; text: string; fraction: number }

const TONES = {
  primary: { bar: 'bg-sky-600 dark:bg-sky-500', on: 'bg-sky-800 dark:bg-sky-300' },
  business: { bar: 'bg-violet-600 dark:bg-violet-500', on: 'bg-violet-800 dark:bg-violet-300' },
};

/**
 * Bars over time, one for each point as it was given (never re-bucketed). Hover, a tap or the arrow keys pick one and show
 * its exact day and number.
 */
export default function InsightsBars({ bars, top, tone, from, middle, to, summary, hint }: {
  bars: Bar[];
  /** The number the axis ends at. */
  top: string;
  tone: keyof typeof TONES;
  from: string;
  middle?: string | null;
  to: string;
  /** The whole chart in one sentence, for a screen reader. */
  summary: string;
  /** What the line above says until a bar is picked. */
  hint: string;
}) {
  const [picked, setPicked] = useState<number | null>(null);
  const plot = useRef<HTMLDivElement>(null);
  const tip = useId();
  const color = TONES[tone];
  const pickAt = useCallback((clientX: number) => {
    const el = plot.current;
    if (!el || !bars.length) return;
    const rect = el.getBoundingClientRect();
    setPicked(Math.min(bars.length - 1, Math.max(0, Math.floor(((clientX - rect.left) / rect.width) * bars.length))));
  }, [bars.length]);
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!bars.length) return;
    const at = picked ?? bars.length - 1;
    const next = { ArrowLeft: Math.max(0, at - 1), ArrowRight: Math.min(bars.length - 1, at + 1), Home: 0, End: bars.length - 1 }[e.key];
    if (e.key === 'Escape') setPicked(null);
    else if (next !== undefined) { e.preventDefault(); setPicked(next); }
  };
  const shown = picked !== null ? bars[picked] : null;
  return (
    <div>
      <div id={tip} role="status" aria-live="polite" className="mb-1.5 flex h-5 items-baseline gap-2 text-[13px]">
        {shown ? <><span className="font-semibold tabular-nums text-app-text">{shown.text}</span><span className="truncate text-app-text-secondary">{shown.label}</span></>
          : <span className="text-app-text-secondary">{hint}</span>}
      </div>
      {/* The line is where a bar as high as the number ends. */}
      <div className="flex items-end gap-2" aria-hidden="true"><span className="-mb-1.5 text-[11px] leading-3 tabular-nums text-app-text-secondary">{top}</span><span className="h-px flex-1 bg-app-border" /></div>
      <div ref={plot} role="img" aria-label={summary} aria-describedby={tip} tabIndex={0} onKeyDown={onKeyDown}
        onPointerMove={(e) => pickAt(e.clientX)} onPointerDown={(e) => pickAt(e.clientX)} onPointerLeave={(e) => { if (e.pointerType === 'mouse') setPicked(null); }}
        onBlur={() => setPicked(null)}
        className={`flex h-28 touch-pan-y items-end rounded-md outline-none focus-visible:ring-2 focus-visible:ring-violet-500 ${bars.length > 45 ? 'gap-px' : 'gap-[3px]'}`}>
        {bars.map((bar, i) => (
          <div key={bar.key} aria-hidden="true" className={`flex h-full min-w-0 flex-1 items-end ${picked === i ? 'bg-app-surface-sunken' : ''}`}>
            <div className={`w-full rounded-t-[3px] ${picked === i ? color.on : color.bar}`} style={{ height: bar.fraction > 0 ? `${Math.max(2, bar.fraction * 100)}%` : 0 }} />
          </div>
        ))}
      </div>
      <div className="mt-1.5 flex justify-between text-[11px] text-app-text-secondary" aria-hidden="true"><span>{from}</span>{middle ? <span>{middle}</span> : null}<span>{to}</span></div>
    </div>
  );
}
