'use client';

import { useMemo } from 'react';

const button = (on: boolean) => `min-h-11 rounded-full border px-4 text-sm font-semibold ${on ? 'border-primary-600 bg-primary-600 text-white' : 'border-app-border-strong bg-app-surface text-app-text hover:bg-app-hover'}`;

/** The months the work would suit, up to six ahead. None picked: any month. */
export default function Months({ months, onMonths }: { months: string[]; onMonths: (months: string[]) => void }) {
  const choices = useMemo(() => Array.from({ length: 6 }, (_, i) => { const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() + i); return { key: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`, label: d.toLocaleString('en-US', { month: 'long' }) }; }), []);
  const picked = months.filter((month) => month !== 'any');
  return (
    <fieldset><legend className="mb-1.5 text-sm font-semibold leading-5 text-app-text">Which month?</legend>
      <div className="flex flex-wrap gap-2">
        {choices.map(({ key, label }) => { const on = picked.includes(key); return <button key={key} type="button" aria-pressed={on} onClick={() => onMonths(on ? picked.filter((k) => k !== key) : [...picked, key])} className={button(on)}>{label}</button>; })}
        <button type="button" aria-pressed={!picked.length} onClick={() => onMonths([])} className={button(!picked.length)}>Any month</button>
      </div>
      <p className="mt-1.5 text-[0.8125rem] leading-5 text-app-text-secondary">For a later month we save it, and ask you again when it&apos;s close.</p>
    </fieldset>
  );
}
