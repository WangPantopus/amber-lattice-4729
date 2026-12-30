'use client';

import { useState } from 'react';
import type { crewDays } from '@pantopus/api';
import { Choice, dollars } from '../parts';

type Price = crewDays.CrewDayPriceInput;
type Tax = 'inside' | 'added';

/** The price or its name changed, or another service was picked: what was said of the old one goes, and the crew is asked again. */
export const askAgain = ({ same_work: _said, usual: _stood, ...price }: Price): Price => price;

/**
 * What the crew says once for each price before homes read a saving: that its catalog service is the same work, and whether
 * sales tax is in that price. It can be left open: the day is as good without a saving. Nothing is chosen for the crew.
 */
export default function SameWork({ item, price, onChange }: { item: crewDays.CrewDayList['usual_prices'][number]; price: Price; onChange: (price: Price) => void }) {
  // What the server knows of this very price. A copy for another day has no id yet, and is asked anew.
  const stood = price.id ? price.usual ?? null : null;
  const [yes, setYes] = useState(price.same_work ? true : price.same_work === undefined && stood?.state === 'shown');
  const tax: Tax | null = price.same_work?.tax ?? (price.same_work === undefined ? stood?.tax ?? null : null);
  const amount = dollars(item.price_cents);
  const say = (now: Tax) => onChange({ ...price, same_work: { price_cents: item.price_cents, tax: now } });
  const line = !yes ? (stood && !['shown', 'confirm'].includes(stood.state) ? stood.text : 'Not now is fine. Homes then see your price without a saving.')
    : !tax ? 'Homes see no saving until you say this.' : 'If either price or its words change, we ask you again.';
  return (
    <div className="space-y-3">
      <Choice crew type="checkbox" checked={yes} onChange={() => { setYes(!yes); onChange({ ...price, same_work: null }); }} title={`This is the same work as ${item.name}, ${amount}`} detail="The same kind of home, the same tasks, nothing left out." />
      {yes && (
        <fieldset><legend className="mb-1.5 text-sm font-semibold leading-5 text-app-text">Is sales tax in the {amount}?</legend>
          <div className="grid gap-2 sm:grid-cols-2">
            <Choice crew name={`same-work-tax-${item.id}-${price.label}`} checked={tax === 'inside'} onChange={() => say('inside')} title="Yes, or it isn't taxed" detail={`A home pays ${amount}.`} />
            <Choice crew name={`same-work-tax-${item.id}-${price.label}`} checked={tax === 'added'} onChange={() => say('added')} title="No, it's added" detail={`A home pays ${amount} and tax.`} />
          </div>
        </fieldset>
      )}
      <p role="status" className="text-sm leading-5 text-app-text-secondary">{line}</p>
    </div>
  );
}
