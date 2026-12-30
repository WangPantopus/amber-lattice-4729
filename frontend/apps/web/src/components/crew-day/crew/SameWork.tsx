'use client';

import type { crewDays } from '@pantopus/api';
import { Choice, dollars } from '../parts';

type Usual = crewDays.CrewDayList['usual_prices'][number];
type Said = NonNullable<crewDays.CrewDayPriceInput['same_work']>;
export type SameWorkDraft = { yes: boolean; tax: Said['tax'] | null };

/**
 * What the crew says once for each price before homes read a saving: that its catalog service is the same work, and whether
 * sales tax is in that price. Nothing is chosen for it, and a changed price or word asks again (backend compare.js).
 */
export default function SameWork({ item, name, said, taxed, state, onSaid }: {
  item: Usual; /** Tells the answers of several prices apart. */ name: string; said: SameWorkDraft; /** Whether the day's prices have tax in them: without, there is nothing to ask about it. */ taxed: boolean;
  /** The server's line on how it stands, for a day that exists. */ state?: string | null; onSaid: (said: SameWorkDraft) => void;
}) {
  return (
    <div className="space-y-3">
      <Choice crew type="checkbox" checked={said.yes} onChange={() => onSaid({ yes: !said.yes, tax: said.tax })} title={`Same work as ${item.name}, ${dollars(item.price_cents)}`} detail="The same home, the same tasks, the same extras. Homes see no saving until you say so." />
      {said.yes && taxed && (
        <fieldset><legend className="mb-1.5 text-sm font-semibold leading-5 text-app-text">Is sales tax in the {dollars(item.price_cents)}?</legend>
          <div className="grid gap-2 sm:grid-cols-2">
            <Choice crew name={name} checked={said.tax === 'inside'} onChange={() => onSaid({ yes: true, tax: 'inside' })} title="Yes, it's in it" />
            <Choice crew name={name} checked={said.tax === 'added'} onChange={() => onSaid({ yes: true, tax: 'added' })} title="No, it's added" />
          </div>
        </fieldset>
      )}
      {state && <p className="text-sm leading-5 text-app-text-secondary">{state}</p>}
    </div>
  );
}

/** What goes with the price: the answers once they are whole, null when the crew took them back. */
export function sameWorkOf(item: Usual | undefined, said: SameWorkDraft, taxed: boolean): Said | null {
  if (!item || !said.yes) return null;
  const tax = taxed ? said.tax : 'inside';
  return tax ? { price_cents: item.price_cents, tax } : null;
}
