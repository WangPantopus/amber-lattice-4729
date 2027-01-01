'use client';

import { useEffect, useId } from 'react';
import type { crewDays } from '@pantopus/api';
import { Choice, dollars } from '../parts';

type Price = crewDays.CrewDayPriceInput;
type Said = NonNullable<Price['same_work']>;

/** The server's words, before it could say them. */
const TAX_ADDED = "Homes can't compare yet, because tax is added to your catalog price. We show it once tax is looked up for each home.";

/** The price or its name changed, or another service was picked: what was said of the old one goes, and the crew is asked again. */
export const askAgain = ({ same_work: _said, usual: _stood, ...price }: Price): Price => price;

/**
 * What the crew says once for each price before homes read a saving: that its catalog service is the same work, and whether
 * sales tax is in that price. It can be left open: the day is as good without a saving. Nothing is chosen for the crew.
 * All of it stands on the price itself, so a row that moves or goes takes its answer along.
 */
export default function SameWork({ item, price, untaxed, onChange }: { item: crewDays.CrewDayList['usual_prices'][number]; price: Price; /** The crew said that this work isn't taxed: then there is nothing to ask about tax. */ untaxed: boolean; onChange: (price: Price) => void }) {
  const group = useId();
  // What the server knows of this very price. A copy for another day has no id yet, and is asked anew.
  const stood = price.id && price.usual?.item_id === item.id ? price.usual : null;
  const said = price.same_work;
  // Said of a catalog price that isn't this one any more (a form kept from before): nobody said it of this one.
  const stale = Boolean(said && said.price_cents !== item.price_cents);
  useEffect(() => { if (stale) onChange(askAgain(price)); }, [stale, onChange, price]);
  // Confirmed, whether or not homes can compare yet.
  const stands = Boolean(stood && ['shown', 'tax_added'].includes(stood.state));
  const yes = said === undefined ? stands : Boolean(said) && !stale;
  const answer = said === undefined ? stood?.tax ?? null : said?.tax ?? null;
  const tax = untaxed ? 'none' : answer === 'none' ? null : answer;
  const amount = dollars(item.price_cents);
  const say = (now: Said['tax']) => onChange({ ...price, same_work: { price_cents: item.price_cents, tax: now } });
  const line = !yes ? (stood && !['shown', 'confirm'].includes(stood.state) ? stood.text : 'You can leave this open. Homes then see your price without a saving.')
    : !tax ? 'Say this, or untick the box above.' : tax === 'added' && stood?.state !== 'shown' ? TAX_ADDED : 'If a price or the work changes, we ask you again.';
  return (
    <div className="space-y-3">
      <Choice crew type="checkbox" checked={yes} onChange={() => (yes ? onChange({ ...price, same_work: null }) : say(untaxed ? 'none' : null))} title={`This is the same work as ${item.name}, ${amount}`} detail="The same kind of home, the same tasks, nothing left out." />
      {yes && !untaxed && (
        <fieldset><legend className="mb-1.5 text-sm font-semibold leading-5 text-app-text">Is sales tax in the {amount}?</legend>
          <div className="grid gap-2 sm:grid-cols-2">
            <Choice crew name={group} checked={tax === 'inside'} onChange={() => say('inside')} title="Yes, it's in it" detail={`A home pays ${amount}.`} />
            <Choice crew name={group} checked={tax === 'added'} onChange={() => say('added')} title="No, it's added" detail={`A home pays ${amount} and tax.`} />
          </div>
        </fieldset>
      )}
      <p role="status" className="text-sm leading-5 text-app-text-secondary">{line}</p>
    </div>
  );
}

/** On the day's own page: which prices wait for the crew's word, or lost it. Nothing where every saving stands or none was wanted. */
export function SavingsWaiting({ prices }: { prices: Price[] }) {
  const waiting = prices.filter((price) => price.usual && price.usual.state !== 'shown');
  return waiting.length ? <div className="mt-3 space-y-2">{waiting.map((price) => <p key={price.id} className="text-sm leading-5 text-app-text-secondary"><strong className="font-semibold text-app-text">{price.label}:</strong> {price.usual?.text}</p>)}</div> : null;
}
