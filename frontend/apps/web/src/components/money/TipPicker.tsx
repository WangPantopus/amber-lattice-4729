'use client';

import { useState } from 'react';
import type { businessMoney } from '@pantopus/api';
import { formatCents, parseDollars } from './money';

export type TipChoice = { key: string; tipCents: number } | null;

/**
 * The tip choices the server sent: 18%, 20%, 25%, Custom and No tip, all the same size, none chosen until the payer
 * taps one (the Pay button waits for a choice). A custom tip is checked by the server (onCustom asks it for the quote).
 */
export default function TipPicker({ quote, choice, onChoose, onCustom, disabled }: {
  quote: businessMoney.Quote;
  choice: TipChoice;
  onChoose: (choice: TipChoice) => void;
  onCustom: (tipCents: number) => void;
  disabled?: boolean;
}) {
  const [customText, setCustomText] = useState('');
  const [customError, setCustomError] = useState('');
  if (!quote.tips_on || !quote.tip_choices) return null;
  const min = quote.custom_tip?.min_cents ?? 50;
  const max = quote.custom_tip?.max_cents ?? 2000;
  const button = (active: boolean) =>
    `flex h-14 flex-col items-center justify-center rounded-xl border text-sm font-semibold transition ${
      active ? 'border-emerald-600 bg-emerald-50 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-100' : 'border-app-border text-app-text hover:bg-app-hover'
    } disabled:opacity-50`;
  return (
    <fieldset className="space-y-3" disabled={disabled}>
      <legend className="mb-2 text-sm font-semibold text-app-text">Add a tip</legend>
      <div className="grid grid-cols-5 gap-2">
        {quote.tip_choices.map((c) => (
          <button key={c.key} type="button" className={button(choice?.key === c.key)} aria-pressed={choice?.key === c.key}
            onClick={() => onChoose({ key: c.key, tipCents: c.tip_cents })}>
            <span>{c.label}</span>
            <span className={`text-xs font-normal ${choice?.key === c.key ? '' : 'text-app-text-secondary'}`}>{c.tip_text}</span>
          </button>
        ))}
        <button type="button" className={button(choice?.key === 'custom')} aria-pressed={choice?.key === 'custom'}
          onClick={() => onChoose(choice?.key === 'custom' ? choice : { key: 'custom', tipCents: -1 })}>
          Custom
        </button>
        <button type="button" className={button(choice?.key === 'none')} aria-pressed={choice?.key === 'none'}
          onClick={() => onChoose({ key: 'none', tipCents: 0 })}>
          No tip
        </button>
      </div>
      {choice?.key === 'custom' && (
        <form className="flex items-start gap-2" onSubmit={(e) => {
          e.preventDefault();
          const cents = parseDollars(customText);
          if (cents === null || cents < min || cents > max) {
            setCustomError(`Enter ${formatCents(min)} to ${formatCents(max)}.`);
            return;
          }
          setCustomError('');
          onCustom(cents);
        }}>
          <div className="flex-1">
            <label className="sr-only" htmlFor="custom-tip">Custom tip in dollars</label>
            <input id="custom-tip" inputMode="decimal" autoFocus placeholder="$0.00" value={customText}
              onChange={(e) => setCustomText(e.target.value)}
              className="h-11 w-full rounded-xl border border-app-border bg-app-surface px-3 text-sm text-app-text" />
            {customError && <p role="alert" className="mt-1 text-xs text-red-600">{customError}</p>}
          </div>
          <button type="submit" className="h-11 rounded-xl border border-app-border px-4 text-sm font-semibold text-app-text hover:bg-app-hover">Set tip</button>
        </form>
      )}
      {quote.tip_note && <p className="text-xs text-app-text-secondary">{quote.tip_note}</p>}
    </fieldset>
  );
}
