'use client';

// The list of what customers can add to one service, inside its "Online booking" sheet. Saved with the rest of the sheet.

import { Plus, X } from 'lucide-react';
import type { serviceBooking } from '@pantopus/api';
import { parseDollars } from '@/components/money/money';

/** An add-on as it is typed: the price stays text until it is saved. */
export interface AddOnRow {
  /** Only for the list on screen. */
  key: string;
  id: string | null;
  name: string;
  minutes: number;
  price: string;
  paused: boolean;
}

type Sheet = NonNullable<serviceBooking.ServiceBooking['add_ons']>;
const INPUT = 'w-full rounded-lg border border-app-border bg-app-surface px-3 py-2 text-base text-app-text placeholder:text-app-text-muted focus:outline-none focus:ring-1 focus:ring-violet-500 sm:text-sm';
const LENGTHS = [0, 5, 10, 15, 20, 30, 45, 60, 90, 120];

export const rowsOf = (sheet: Sheet | null | undefined): AddOnRow[] =>
  (sheet?.list ?? []).map((one) => ({ key: one.id, id: one.id, name: one.name, minutes: one.minutes, price: (one.price_cents / 100).toFixed(2), paused: one.paused }));

/** What is sent, or the sentence about what is missing. Free is a typed 0: a price left empty is asked for. */
export function draftsOf(rows: AddOnRow[]): { list: serviceBooking.AddOnDraft[]; problem: null } | { list: null; problem: string } {
  const list: serviceBooking.AddOnDraft[] = [];
  for (const row of rows) {
    const name = row.name.trim();
    if (!name) return { list: null, problem: 'Give each add-on a name, or remove it.' };
    const cents = /^\s*\$?\s*(0+(\.0{0,2})?|\.0{1,2})\s*$/.test(row.price) ? 0 : parseDollars(row.price);
    if (cents === null) return { list: null, problem: row.price.trim() ? `Enter the price of ${name} as a dollar amount.` : `Enter the price of ${name}, or 0 if it’s free.` };
    list.push({ id: row.id, name, minutes: row.minutes, price_cents: cents, paused: row.paused });
  }
  return { list, problem: null };
}

export default function AddOnsEditor({ sheet, rows, onChange }: {
  sheet: Sheet;
  rows: AddOnRow[];
  onChange: (rows: AddOnRow[]) => void;
}) {
  if (sheet.why_not && !rows.length) return null;
  const change = (key: string, now: Partial<AddOnRow>) => onChange(rows.map((row) => (row.key === key ? { ...row, ...now } : row)));
  return (
    <fieldset disabled={!sheet.can_change} className="min-w-0" data-testid="add-ons-editor">
      <legend className="mb-1.5 text-xs text-app-text-secondary">What they can add</legend>
      <p className="mb-2 text-xs text-app-text-secondary">{sheet.why_not || 'Customers choose these when they book. Each one adds its time and its price to the visit.'}</p>
      <div className="space-y-2">
        {rows.map((row) => (
          <div key={row.key} className={`space-y-2 rounded-lg border border-app-border p-3 ${row.paused ? 'bg-app-surface-sunken' : ''}`}>
            <div className="flex items-center gap-2">
              <input aria-label="Name of the add-on" value={row.name} maxLength={60} autoComplete="off" placeholder="Beard trim" onChange={(e) => change(row.key, { name: e.target.value })} className={INPUT} />
              <button type="button" aria-label={`Remove ${row.name.trim() || 'this add-on'}`} onClick={() => onChange(rows.filter((one) => one.key !== row.key))}
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-app-text-secondary hover:bg-app-hover"><X className="h-4 w-4" aria-hidden /></button>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <label className="min-w-0 text-xs text-app-text-secondary">Extra time
                <select value={row.minutes} onChange={(e) => change(row.key, { minutes: Number(e.target.value) })} className={`mt-1 ${INPUT}`}>
                  {[...new Set([...LENGTHS, row.minutes])].filter((m) => m <= sheet.most_minutes).sort((a, b) => a - b).map((m) => <option key={m} value={m}>{m ? `${m} min` : 'None'}</option>)}
                </select>
              </label>
              <label className="min-w-0 text-xs text-app-text-secondary">Price
                <input type="text" inputMode="decimal" autoComplete="off" value={row.price} placeholder="$15.00" onChange={(e) => change(row.key, { price: e.target.value })} className={`mt-1 ${INPUT}`} />
              </label>
            </div>
            <label className="flex min-h-8 items-center gap-2.5 text-sm text-app-text">
              <input type="checkbox" checked={!row.paused} onChange={(e) => change(row.key, { paused: !e.target.checked })} className="h-4 w-4 accent-violet-600" />
              Customers can choose it
            </label>
          </div>
        ))}
      </div>
      {rows.length < sheet.most && sheet.can_change && (
        <button type="button" onClick={() => onChange([...rows, { key: crypto.randomUUID(), id: null, name: '', minutes: 0, price: '', paused: false }])} data-testid="add-on-new"
          className="mt-2 flex min-h-11 items-center gap-1 text-sm font-semibold text-violet-700 hover:underline"><Plus className="h-4 w-4" aria-hidden /> {rows.length ? 'Add another' : 'Add something'}</button>
      )}
    </fieldset>
  );
}
