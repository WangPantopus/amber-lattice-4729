'use client';

import { Trash2 } from 'lucide-react';

// The rows of a bill being written: what, the price of one, how many. The invoice form, the quote form and a quote's
// final bill share them; what is typed stays text until it is sent.

export interface LineDraft {
  description: string;
  amount: string;
  quantity: string;
}

export const emptyLine = (): LineDraft => ({ description: '', amount: '', quantity: '1' });

const INPUT = 'w-full min-w-0 text-sm px-3 py-2 border border-app-border rounded-lg bg-app-surface text-app-text placeholder:text-app-text-muted focus:outline-none focus:ring-1 focus:ring-violet-500';

interface Labels {
  what: string;
  price: string;
  quantity: string;
}

/** A row may carry more than its three fields (a quote's line knows the service it came from): edits keep it. */
export default function LineItemRows<Line extends LineDraft = LineDraft>({ lines, onChange, idPrefix, inputClassName = INPUT, labels, placeholder = 'Description', quantity = 'always', canRemoveAll = false, badField }: {
  lines: Line[];
  onChange: (lines: Line[]) => void;
  idPrefix: string;
  inputClassName?: string;
  /** Written over the first row; the rows are otherwise named for screen readers only. */
  labels?: Labels;
  placeholder?: string;
  /** "several": how many appears once there is more than one row, or a row already has more than one. */
  quantity?: 'always' | 'several';
  /** Every row may go (lines added to a bill that has its own), not all but one. */
  canRemoveAll?: boolean;
  /** The field a message is about: "line-0-what", "line-0-price", "line-0-quantity". */
  badField?: string | null;
}) {
  const set = (index: number, patch: Partial<LineDraft>) => onChange(lines.map((line, i) => (i === index ? { ...line, ...patch } : line)));
  const showQuantity = quantity === 'always' || lines.length > 1 || lines.some((line) => line.quantity !== '1');

  return lines.map((line, i) => {
    const field = (key: 'what' | 'price' | 'quantity', spoken: string) => {
      const id = `${idPrefix}-line-${i}-${key}`;
      const written = i === 0 && labels;
      return {
        label: written ? <label htmlFor={id} className="mb-1 block text-xs text-app-text-secondary">{labels[key]}</label> : null,
        props: { id, 'data-field': `line-${i}-${key}`, type: 'text', autoComplete: 'off', 'aria-label': written ? undefined : `Line ${i + 1} ${spoken}`, 'aria-invalid': badField === `line-${i}-${key}` || undefined },
      };
    };
    const what = field('what', 'description');
    const price = field('price', 'unit amount');
    const count = field('quantity', 'quantity');
    return (
      <div key={i} className={`flex flex-wrap sm:flex-nowrap gap-2 mb-2 ${i === 0 && labels ? 'items-end' : 'items-center'}`}>
        <div className="w-full min-w-0 sm:flex-[2]">
          {what.label}
          <input {...what.props} maxLength={255} value={line.description} onChange={(e) => set(i, { description: e.target.value })} placeholder={placeholder} className={inputClassName} />
        </div>
        <div className="min-w-0 flex-1">
          {price.label}
          <input {...price.props} inputMode="decimal" value={line.amount} onChange={(e) => set(i, { amount: e.target.value })} placeholder="$0.00" className={inputClassName} />
        </div>
        {showQuantity && (
          <div className="w-12 shrink-0">
            {count.label}
            <input {...count.props} inputMode="numeric" value={line.quantity} onChange={(e) => set(i, { quantity: e.target.value })} placeholder="1" className={`${inputClassName} px-2 text-center`} />
          </div>
        )}
        {(canRemoveAll || lines.length > 1) && (
          // Beside its field, not the label over it.
          <div className={`flex shrink-0 items-center ${i === 0 && labels ? 'h-[42px] sm:h-[38px]' : ''}`}>
            <button type="button" aria-label="Remove line item" onClick={() => onChange(lines.filter((_, j) => j !== i))}
              className="-m-2 p-2 text-red-500 hover:text-red-700"><Trash2 className="w-4 h-4" aria-hidden /></button>
          </div>
        )}
      </div>
    );
  });
}
