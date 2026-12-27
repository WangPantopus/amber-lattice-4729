'use client';

import { useEffect, useState } from 'react';
import { ChevronRight } from 'lucide-react';
import { GIG_CATEGORIES } from '@pantopus/types';
import { FOCUS } from '@/components/takenCareOf/parts';

const MOST = 8;
/** The kinds of work, as one row of a form that opens in place. */
export default function Categories({ label = 'Categories', value, onChange, hint, open: first = false, testId }: { label?: string; value: string[]; onChange: (next: string[]) => void; hint?: string; open?: boolean; testId: string }) {
  const [open, setOpen] = useState(first);
  // Something is missing here: the list opens by itself.
  useEffect(() => { if (hint) setOpen(true); }, [hint]);
  return (
    <>
      <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className="flex min-h-[60px] w-full flex-wrap items-center justify-between gap-x-4 px-3.5 py-2 text-left transition hover:bg-app-hover focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary-500" data-testid={testId}>
        <span className="text-[15px] text-app-text">{label}</span>
        <span className="flex min-w-0 items-center gap-1 text-right text-[15px] font-semibold text-app-text"><span className="min-w-0 break-words">{value.join(' · ') || 'Choose'}</span><ChevronRight aria-hidden className={`h-4 w-4 shrink-0 text-app-text-muted ${open ? 'rotate-90' : ''}`} strokeWidth={2.25} /></span>
      </button>
      {open ? (
        <div className="space-y-2 px-3.5 py-3">
          <div role="group" aria-label={label} className="flex flex-wrap gap-2">
            {GIG_CATEGORIES.map((name) => {
              const on = value.includes(name);
              return <button key={name} type="button" aria-pressed={on} disabled={!on && value.length >= MOST} onClick={() => onChange(on ? value.filter((one) => one !== name) : [...value, name])}
                className={`min-h-[44px] rounded-full px-4 text-[14px] font-semibold transition disabled:opacity-50 ${on ? 'bg-primary-600 text-white hover:bg-primary-700' : 'bg-app-surface-sunken text-app-text hover:bg-app-hover dark:bg-app-surface-raised'} ${FOCUS}`}>{name}</button>;
            })}
          </div>
          <p className="text-[14px] text-app-text-secondary">Up to eight.</p>
        </div>
      ) : null}
      {hint ? <p role="alert" data-problem className="px-3.5 py-2 text-[14px] font-semibold text-app-warning">{hint}</p> : null}
    </>
  );
}
