'use client';

import { Choice, Field, TextInput } from '../parts';

/** What a crew says of its sales tax: a rate as typed, or its own word that there is none. */
export interface Tax { rate: string; none: boolean }

export const TAX_ASK = 'Enter the sales tax inside your prices, or choose "This work isn\'t taxed".';
/** The typed percent in hundredths, 0 for an empty field, null for anything that isn't a percent from 0 to 15, the most the server takes. */
export const rateOf = (typed: string) => { const rate = typed.trim() === '' ? 0 : Math.round(Number(typed) * 100); return Number.isFinite(rate) && rate >= 0 && rate <= 1500 ? rate : null; };
/** Nothing was said yet: an empty field or a 0 is no answer. */
export const taxOpen = (tax: Tax) => !tax.none && rateOf(tax.rate) === 0;

/** The rate, and beside it the crew's own word. One takes the other back, and neither is chosen for them. */
export default function TaxSaid({ tax, onTax, asked = false, note = null }: { tax: Tax; onTax: (tax: Tax) => void; /** It is what is missing now. */ asked?: boolean; /** Who reports and pays it, in the server's words. Nothing is said without them. */ note?: string | null }) {
  return (
    <fieldset><legend className="mb-1.5 text-sm font-semibold leading-5 text-app-text">Sales tax</legend>
      <div className="grid items-start gap-3 sm:grid-cols-2">
        <Field label="Rate inside your prices, %" error={rateOf(tax.rate) === null ? 'Enter a percent from 0 to 15, like 8.7.' : asked && taxOpen(tax) ? TAX_ASK : null} hint={note ?? undefined}>{(p) => <TextInput {...p} inputMode="decimal" autoComplete="off" value={tax.rate} onChange={(e) => onTax({ rate: e.target.value, none: tax.none && !e.target.value.trim() })} />}</Field>
        <div className="sm:pt-[1.625rem]"><Choice crew type="checkbox" checked={tax.none} onChange={() => onTax({ rate: '', none: !tax.none })} title="This work isn't taxed" detail="That's yours to say. Pantopus doesn't decide what is taxed." /></div>
      </div>
    </fieldset>
  );
}
