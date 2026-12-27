'use client';

import { useState } from 'react';
import { formatCents, parseDollars } from '@/components/money/money';

/** No tip until the buyer picks one. The amounts are worked out again as the bag changes. */
export type Tip = { kind: 'none' } | { kind: 'percent'; percent: number } | { kind: 'custom'; cents: number };

const PERCENTS = [10, 15, 20];
export const tipCentsOf = (tip: Tip, baseCents: number) => (tip.kind === 'percent' ? Math.round((baseCents * tip.percent) / 100) : tip.kind === 'custom' ? tip.cents : 0);

export default function TipChips({ tip, baseCents, onChange, disabled }: { tip: Tip; baseCents: number; onChange: (tip: Tip) => void; disabled?: boolean }) {
  const [typing, setTyping] = useState(tip.kind === 'custom');
  const [text, setText] = useState(tip.kind === 'custom' ? (tip.cents / 100).toFixed(2) : '');
  const [problem, setProblem] = useState('');
  // The most the server takes as a tip.
  const most = Math.max(2000, baseCents);
  const chip = (on: boolean) => `flex h-11 flex-col items-center justify-center rounded-lg border text-xs font-semibold disabled:opacity-50 ${
    on ? 'border-violet-600 bg-violet-50 text-violet-700' : 'border-app-border text-app-text hover:bg-app-hover'}`;
  return (
    <fieldset disabled={disabled} className="space-y-2">
      <legend className="mb-2 text-sm font-semibold text-app-text">Add a tip <span className="font-normal text-app-text-secondary">(optional)</span></legend>
      <div className="grid grid-cols-5 gap-1.5">
        <button type="button" aria-pressed={!typing && tip.kind === 'none'} className={chip(!typing && tip.kind === 'none')} onClick={() => { setTyping(false); onChange({ kind: 'none' }); }}>No tip</button>
        {PERCENTS.map((percent) => {
          const on = !typing && tip.kind === 'percent' && tip.percent === percent;
          return (
            <button key={percent} type="button" aria-pressed={on} className={chip(on)} onClick={() => { setTyping(false); onChange({ kind: 'percent', percent }); }}>
              <span>{percent}%</span>
              <span className="font-normal tabular-nums">{formatCents(Math.round((baseCents * percent) / 100))}</span>
            </button>
          );
        })}
        <button type="button" aria-pressed={typing} className={chip(typing)} onClick={() => setTyping(true)}>Custom</button>
      </div>
      {typing && (
        <form className="flex items-start gap-2" onSubmit={(e) => {
          e.preventDefault();
          const cents = parseDollars(text);
          if (cents === null || cents > most) { setProblem(`Enter an amount up to ${formatCents(most)}.`); return; }
          setProblem('');
          onChange(cents === 0 ? { kind: 'none' } : { kind: 'custom', cents });
        }}>
          <div className="flex-1">
            <label className="sr-only" htmlFor="bag-tip">Tip in dollars</label>
            <input id="bag-tip" inputMode="decimal" autoFocus placeholder="$0.00" value={text} onChange={(e) => setText(e.target.value)}
              className="h-11 w-full rounded-lg border border-app-border bg-app-surface px-3 text-base text-app-text sm:text-sm" />
            {problem && <p role="alert" className="mt-1 text-xs text-red-600">{problem}</p>}
          </div>
          <button type="submit" className="h-11 rounded-lg border border-app-border px-4 text-sm font-semibold text-app-text hover:bg-app-hover">Set tip</button>
        </form>
      )}
      <p className="text-xs text-app-text-secondary">Pantopus takes nothing from a tip.</p>
    </fieldset>
  );
}
