'use client';

import { useState } from 'react';
import { ChevronDown } from 'lucide-react';
import type { crewDays } from '@pantopus/api';
import { useQuestions } from '../HomeFit';

type Takes = NonNullable<crewDays.CrewDayPriceInput['takes']>;

/** Which homes a listed price is for, by what homes answer about themselves. Left alone, the server reads it from the price's name. */
export default function PriceFor({ service, index, price, onChange }: { service: string; index: number; price: crewDays.CrewDayPriceInput; onChange: (takes: Takes | null) => void }) {
  const [open, setOpen] = useState(false);
  const questions = useQuestions(service);
  if (!questions?.length || price.needs_look) return null;
  const takes = price.takes ?? {};
  const picked = questions.flatMap(({ key, ask, options }) => (takes[key]?.length ? [`${ask.replace(/\?$/, '')}: ${options.filter((one) => takes[key].some((value) => value === one.value)).map((one) => one.label).join(' or ').toLowerCase()}`] : []));
  const toggle = (key: string, value: string | number | boolean) => {
    const before = takes[key] ?? [];
    const { [key]: _was, ...others } = takes;
    const now = before.some((one) => one === value) ? before.filter((one) => one !== value) : [...before, value];
    const next = now.length ? { ...others, [key]: now } : others;
    onChange(Object.keys(next).length ? next : null);
  };
  return (
    <div className="rounded-xl bg-app-surface-sunken px-3">
      <button type="button" aria-expanded={open} aria-controls={`crew-day-price-for-${index}`} onClick={() => setOpen(!open)} className="flex min-h-11 w-full items-center gap-2 text-left"><span className="min-w-0 flex-1 text-sm leading-5 text-app-text"><span className="font-semibold">For which homes?</span> {picked.length ? picked.join('. ') : 'As its name says.'}</span><ChevronDown className={`h-4 w-4 flex-none text-app-text-muted ${open ? 'rotate-180' : ''}`} aria-hidden /></button>
      <div id={`crew-day-price-for-${index}`} hidden={!open} className="space-y-3 pb-3">
        {questions.map(({ key, ask, options }) => (
          <fieldset key={key}><legend className="mb-1.5 text-sm font-semibold leading-5 text-app-text">{ask}</legend>
            <div className="flex flex-wrap gap-2">{options.filter((one) => one.value !== null).map((one) => { const on = (takes[key] ?? []).some((value) => value === one.value); return (
              <label key={one.label} className={`flex min-h-11 cursor-pointer items-center rounded-full border px-4 text-sm font-semibold focus-within:outline focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-app-business ${on ? 'border-app-business bg-app-business-solid text-white' : 'border-app-border-strong bg-app-surface text-app-text hover:bg-app-hover'}`}>
                <input type="checkbox" className="sr-only" checked={on} onChange={() => toggle(key, one.value as string | number | boolean)} />{one.label}</label>); })}</div></fieldset>
        ))}
        <p className="text-[0.8125rem] leading-5 text-app-text-secondary">Pick all it covers. Only you see this: it tells you how many homes that want the work really fit. Leave a question empty when it doesn&apos;t matter. With nothing picked, the price&apos;s name counts.</p>
      </div>
    </div>
  );
}
