'use client';

import { useRef, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { crewDays } from '@pantopus/api';
import { parseDollars } from '@/components/money/money';
import { Choice, DollarInput, Field, TextInput, dollars } from '../parts';
import { longest } from './KindMinutes';

type Price = crewDays.CrewDayPriceInput;
type Setup = Extract<crewDays.CrewDayPackages, { on: true }>;

export const usesPackages = (prices: Price[]) => prices.some((price) => Boolean(price.package));

export function usePackagePrices(businessId: string, service: string) {
  const { data } = useQuery({
    queryKey: ['crew-days', 'packages', businessId, service],
    queryFn: () => crewDays.packagePrices(businessId, service),
    enabled: Boolean(businessId && service),
    retry: false,
  });
  return data?.on ? data : null;
}

// Never offer a saved package as a hand-written price if the setup is no longer available.
export function packageProblem(prices: Price[], setup: Setup | null) {
  if (!usesPackages(prices)) return null;
  const other = prices.find((price) => price.package === 'other');
  if (!other || !setup || prices.some((price) => price !== other && !setup.packages.some((one) => one.package === price.package))) {
    return 'Packages are unavailable for this work. Try again or name your own prices.';
  }
  if (prices.length < 2) return 'Offer at least one package.';
  if (other.between === undefined || !Number.isInteger(other.between) || other.between < 0 || other.between > 120) return 'Say how many minutes it takes to get to the next stop, from 0 to 120.';
  if (setup.covered_ask && !other.covered) return 'Confirm that your insurance covers this work.';
  for (const price of prices) {
    if (price === other) continue;
    if (!price.price_cents) return `Set a price for “${price.label}”.`;
    if (price.work_minutes === undefined || !Number.isInteger(price.work_minutes) || price.work_minutes < 10 || price.work_minutes > 600) return `Say how long “${price.label}” takes, from 10 to 600 minutes.`;
    if (price.work_minutes + other.between > 600) return 'The work and trip to the next stop can take at most 600 minutes together.';
  }
  return null;
}

/** Preview only. The server calculates the actual minutes and picks the package from the home's answers. */
const withMinutes = (prices: Price[]) => {
  const between = prices.find((price) => price.package === 'other')?.between;
  const timed = prices.map((price) => ({ ...price, minutes: price.work_minutes && between !== undefined ? price.work_minutes + between : null }));
  return timed.map((price) => price.package === 'other' ? { ...price, minutes: longest(timed) } : price);
};

export default function PackagePrices({ setup, prices, onChange, keep, children }: {
  setup: Setup | null; prices: Price[]; onChange: (prices: Price[]) => void;
  keep: (cents: number) => number | null; children: ReactNode;
}) {
  const active = usesPackages(prices);
  const previous = useRef<Price[] | null>(null);
  if (!setup && !active) return children;
  const other = prices.find((price) => price.package === 'other');
  const change = (next: Price[]) => onChange(withMinutes(next));
  const update = (price: Price, fields: Partial<Price>) => change(prices.map((one) => one === price ? { ...one, ...fields } : one));
  const switchPrices = () => {
    const saved = previous.current;
    previous.current = prices;
    if (active) {
      onChange(saved ?? [{ label: '', price_cents: null, needs_look: false }]);
    } else if (setup) {
      change(saved ?? [
        ...setup.packages.map((one) => ({ ...one, price_cents: null, needs_look: false })),
        { package: 'other', label: setup.other.label, price_cents: null, needs_look: true },
      ]);
    }
  };
  return (
    <>
      <Choice crew type="checkbox" checked={active} onChange={switchPrices} title="Offer packages" detail="Homes answer a few questions to see which price fits. You quote other work privately." />
      {!active ? children : !setup || !other ? (
        <p role="status" className="text-sm text-app-text-secondary">Packages are unavailable. Reload to check again or turn off packages to name your own prices.</p>
      ) : (
        <>
          {setup.packages.map((one) => {
            const price = prices.find((row) => row.package === one.package);
            const kept = price?.price_cents ? keep(price.price_cents) : null;
            return (
              <div key={one.package} className="space-y-3 rounded-xl border border-app-border p-3">
                <Choice crew type="checkbox" checked={!!price} title={one.label} onChange={() => change(price ? prices.filter((row) => row !== price) : [
                  ...prices.filter((row) => row !== other), { ...one, price_cents: null, needs_look: false }, other,
                ])} />
                {price && <>
                  <div className="grid grid-cols-1 items-start gap-3 sm:grid-cols-2">
                    <Field label="Total with tax">{(p) => <DollarInput {...p} aria-label={`${one.label}, total with tax`} cents={price.price_cents} parse={parseDollars} onCents={(price_cents) => update(price, { price_cents })} />}</Field>
                    <Field label="Minutes of work">{(p) => <TextInput {...p} aria-label={`${one.label}, minutes of work`} type="number" inputMode="numeric" min={10} max={600} value={price.work_minutes ?? ''} onChange={(e) => update(price, { work_minutes: e.target.value ? Number(e.target.value) : undefined })} />}</Field>
                  </div>
                  {kept !== null && <p className="text-sm text-app-text-secondary">You keep <strong className="text-app-text">{dollars(kept)}</strong></p>}
                </>}
              </div>
            );
          })}
          <p className="text-sm leading-5 text-app-text-secondary"><strong className="text-app-text">{setup.other.label}</strong> · {setup.other.text}</p>
          <Field label="Minutes to the next stop">{(p) => <TextInput {...p} type="number" inputMode="numeric" min={0} max={120} value={other.between ?? ''} onChange={(e) => update(other, { between: e.target.value ? Number(e.target.value) : undefined })} />}</Field>
          {setup.can.map(({ key, ask }) => <Choice key={key} crew type="checkbox" checked={!!other.can?.[key]} onChange={() => update(other, { can: { ...other.can, [key]: !other.can?.[key] } })} title={ask} />)}
          {setup.covered_ask && <Choice crew type="checkbox" checked={!!other.covered} onChange={() => update(other, { covered: !other.covered })} title={setup.covered_ask} />}
          <p className="text-sm leading-5 text-app-text-secondary">Photos to take on the day: {setup.proof.map((item) => item.label).join(' · ')}.</p>
          {setup.tax_text && <p className="text-sm leading-5 text-app-text-secondary">{setup.tax_text}</p>}
        </>
      )}
    </>
  );
}
