'use client';

import { Minus, Plus } from 'lucide-react';

/** How many of each item: the shop's "What isn't in it?" and the customer's "What was missing?". */
export default function CountLines({ lines, counts, word, less, more, disabled, onCount }: {
  lines: { id: string; name: string; modifiers_summary?: string | null; most: number; detail: string }[];
  counts: Record<string, number>;
  /** "left out", "missing": what the number is of. */
  word: string;
  less: string;
  more: string;
  disabled: boolean;
  onCount: (id: string, count: number) => void;
}) {
  const round = 'flex h-11 w-11 items-center justify-center rounded-full border border-app-border text-app-text hover:bg-app-hover disabled:opacity-40';
  return (
    <ul className="divide-y divide-app-border-subtle">
      {lines.map((line) => {
        const count = counts[line.id] ?? 0;
        return (
          <li key={line.id} className="flex items-center justify-between gap-3 py-2">
            <span className="min-w-0 text-sm text-app-text"><span className="font-semibold">{line.name}</span>{line.modifiers_summary && <span className="block text-xs text-app-text-secondary">{line.modifiers_summary}</span>}
              <span className="block text-xs text-app-text-secondary">{line.detail}</span></span>
            <span className="flex shrink-0 items-center gap-2" role="group" aria-label={`${line.name} ${word}`}>
              <button type="button" className={round} disabled={disabled || count === 0} onClick={() => onCount(line.id, count - 1)} aria-label={less.replace('%', line.name)}><Minus className="h-4 w-4" aria-hidden /></button>
              <span className="w-6 text-center text-sm font-bold tabular-nums text-app-text" aria-live="polite" data-testid={`gone-${line.name}`}>{count}</span>
              <button type="button" className={round} disabled={disabled || count >= line.most} onClick={() => onCount(line.id, count + 1)} aria-label={more.replace('%', line.name)}><Plus className="h-4 w-4" aria-hidden /></button>
            </span>
          </li>
        );
      })}
    </ul>
  );
}
