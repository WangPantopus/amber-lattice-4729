'use client';

import { useMemo } from 'react';
import InsightsBars from './InsightsBars';
import { count, dayWords, plural, zoneCaption } from './insightsFormat';

/** A round number just above the busiest day. */
function roundTop(max: number): number {
  if (max <= 0) return 1;
  const step = 10 ** Math.floor(Math.log10(max));
  return [1, 1.5, 2, 3, 4, 5, 6, 8, 10].map((k) => k * step).find((n) => n >= max) ?? 10 * step;
}

/** Page views per day: one bar for each of the server's calendar days, drawn as sent (zero-filled, oldest first). */
export default function InsightsDailyChart({ days, periodLabel, timezone }: {
  days: Array<{ date: string; count: number }>;
  /** "last 30 days". */
  periodLabel: string;
  /** The server's timezone for its days, when it names one. */
  timezone?: string | null;
}) {
  // Named only when the business's zone isn't the reader's (the server counts days in the business's zone).
  const zone = useMemo(() => zoneCaption(timezone), [timezone]);
  const total = days.reduce((sum, d) => sum + (Number(d.count) || 0), 0);
  const busiest = days.reduce<{ date: string; count: number } | null>((best, d) => (!best || d.count > best.count ? d : best), null);
  const top = roundTop(busiest?.count ?? 0);
  const summary = days.length
    ? `Page views per day, ${periodLabel}: ${plural(total, 'view', 'views')} in all${busiest && busiest.count > 0 ? `, most on ${dayWords(busiest.date, 'long')} (${count(busiest.count)})` : ''}. Use the left and right arrow keys to read each day.`
    : `No days to show for the ${periodLabel}.`;
  return (
    <div>
      <InsightsBars tone="primary" top={count(top)} summary={summary} hint="Hover or tap a day for its exact count"
        bars={days.map((d) => ({ key: d.date, label: dayWords(d.date, 'long'), text: plural(d.count, 'view', 'views'), fraction: Math.max(0, Number(d.count) || 0) / top }))}
        from={days[0] ? dayWords(days[0].date) : ''} middle={days.length > 6 ? dayWords(days[Math.floor((days.length - 1) / 2)].date) : null}
        to={days.length ? dayWords(days[days.length - 1].date) : ''} />
      {zone && <p className="mt-1 text-[11px] text-app-text-secondary">Days in {zone}</p>}
    </div>
  );
}
