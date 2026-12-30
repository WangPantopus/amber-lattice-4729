'use client';

import { useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import { crewDays } from '@pantopus/api';
import { apiError } from '@/components/money/money';
import { isRefusal } from '@/lib/optionalRead';
import { Chip, Field, TextInput, dollars } from '../parts';

type Form = crewDays.CrewDayForm;
type Trip = NonNullable<crewDays.CrewDayPriceInput['trip']>;
const TONE = { better: 'good', worse: 'warn', unknown: 'neutral' } as const;
const WAY: Record<string, string> = { by_itself: 'By itself', route_before: 'On this trip, catalog price', route_after: 'On this trip, your price' };
const compared = (form: Form) => form.price_options.filter((price) => price.usual_item_id && price.price_cents && !price.needs_look);

/**
 * For the crew alone, under its prices: what an hour leaves it by itself and on this trip, before and after the discount. It is
 * worked out by the server while the form is filled in and kept nowhere. What nobody said is named, and nothing here has to be said.
 */
export default function WorthIt({ businessId, form, taxBp, onPrices }: { businessId: string; form: Form; taxBp: number; onPrices: (prices: Form['price_options']) => void }) {
  const params = useParams<{ dayId?: string }>();
  const [worth, setWorth] = useState<crewDays.CrewDayWorth | null>(null);
  const [problem, setProblem] = useState('');
  const prices = compared(form);
  const said = prices.find((price) => price.trip)?.trip ?? null;
  // One trip for the whole day: a price that is added later gets the minutes the crew said already.
  const missesTrip = Boolean(said) && prices.some((price) => price.trip === undefined);
  useEffect(() => { if (missesTrip) onPrices(form.price_options.map((price) => (price.usual_item_id && price.trip === undefined ? { ...price, trip: said } : price))); }, [missesTrip, form.price_options, said, onPrices]);
  // Only what counts for it: a changed street or note asks for nothing again.
  const asked = JSON.stringify({ service: form.service, tax_rate_bp: taxBp, not_taxed: form.not_taxed === true, commitment: form.commitment, min_homes: form.min_homes, capacity: form.capacity, minutes_per_home: form.minutes_per_home, price_options: prices, ...(params?.dayId ? { crew_day_id: params.dayId } : {}) });
  const any = prices.length > 0;
  useEffect(() => {
    if (!any) return undefined;
    let live = true;
    const timer = setTimeout(() => crewDays.worthOf(businessId, JSON.parse(asked)).then((r) => { if (live) { setWorth(r); setProblem(''); } },
      // A server without it yet, or somebody who may not see money: nothing is shown.
      (error) => { if (!live) return; if (isRefusal(error)) { setWorth(null); setProblem(''); } else setProblem(apiError(error).message); }), 700);
    return () => { live = false; clearTimeout(timer); };
  }, [any, asked, businessId]);
  if (!any || (!worth && !problem)) return null;
  const minutes = (key: keyof Trip, typed: string) => {
    const value = /^\d{1,3}$/.test(typed.trim()) ? Math.min(240, Number(typed)) : null;
    const trip = { drive_minutes: said?.drive_minutes ?? null, setup_minutes: said?.setup_minutes ?? null, [key]: value };
    const none = trip.drive_minutes === null && trip.setup_minutes === null;
    onPrices(form.price_options.map((price) => (price.usual_item_id ? { ...price, trip: none ? null : trip } : price)));
  };
  return (
    <section className="space-y-4 rounded-xl bg-app-business-bg p-4" aria-labelledby="worth-it">
      <div><h3 id="worth-it" className="text-base font-bold leading-6 text-app-text">Is this discount worth it?</h3>
        <p className="text-[0.8125rem] leading-5 text-app-text-strong">{worth ? `${worth.homes_text} ${worth.text}` : problem}</p>
        {worth && problem && <p role="status" className="mt-1 text-[0.8125rem] font-medium leading-5 text-app-text">{problem} What you see may be old.</p>}</div>
      {worth?.prices.map((price, i) => (
        <div key={price.option_id ?? i} className="space-y-2">
          <div role="status" className="flex flex-wrap items-center gap-2"><strong className="text-[0.9375rem] font-semibold leading-6 text-app-text">{price.label}</strong><Chip tone={TONE[price.verdict.key] ?? 'neutral'}>{price.verdict.title}</Chip></div>
          <table className="w-full text-left text-sm leading-5 text-app-text"><caption className="sr-only">What {price.label} leaves you</caption>
            <thead><tr className="text-[0.8125rem] text-app-text-strong"><th scope="col" className="py-1 pr-2 font-medium"><span className="sr-only">Way</span></th><th scope="col" className="py-1 pr-2 text-right font-medium">A home</th><th scope="col" className="py-1 text-right font-medium">An hour</th></tr></thead>
            <tbody>{price.ways.map((way) => <tr key={way.key} className="border-t border-app-border"><th scope="row" className="py-2 pr-2 font-normal">{WAY[way.key] ?? way.text}</th><td className="py-2 pr-2 text-right tabular-nums">{dollars(way.home_cents)}</td><td className="py-2 text-right font-semibold tabular-nums">{way.hour_cents === null ? <span className="font-normal text-app-text-strong">Not known</span> : dollars(way.hour_cents)}</td></tr>)}</tbody></table>
          <p className="text-sm leading-5 text-app-text-strong">{price.verdict.text}</p>
          {price.change.length > 0 && <p className="text-sm leading-5 text-app-text"><strong className="font-semibold">What would change that:</strong> {price.change.join('. Or: ')}.</p>}
        </div>
      ))}
      {worth && <div className="grid grid-cols-2 items-start gap-3">
        <Field label="Driving, minutes" hint="There and back.">{(p) => <TextInput {...p} inputMode="numeric" maxLength={3} value={said?.drive_minutes ?? ''} placeholder="Optional" onChange={(e) => minutes('drive_minutes', e.target.value)} />}</Field>
        <Field label="Set-up, minutes" hint="Once a trip.">{(p) => <TextInput {...p} inputMode="numeric" maxLength={3} value={said?.setup_minutes ?? ''} placeholder="Optional" onChange={(e) => minutes('setup_minutes', e.target.value)} />}</Field>
      </div>}
      {worth && worth.missing.length > 0 && <div><p className="text-[0.8125rem] font-semibold leading-5 text-app-text">What we don&apos;t know</p><ul className="mt-1 list-disc space-y-1 pl-5 text-[0.8125rem] leading-5 text-app-text-strong">{worth.missing.map((one) => <li key={one}>{one}</li>)}</ul></div>}
      {worth && worth.counted.length > 0 && <details className="text-[0.8125rem] leading-5 text-app-text-strong"><summary className="min-h-11 cursor-pointer content-center font-semibold text-app-text">What it goes by</summary><ul className="mt-1 list-disc space-y-1 pl-5">{worth.counted.map((one) => <li key={one}>{one}</li>)}</ul></details>}
    </section>
  );
}
