'use client';

import type { ReactNode } from 'react';
import type { crewDays } from '@pantopus/api';
import { Choice, Field, TextInput } from '../parts';

type Price = crewDays.CrewDayPriceInput;
const [LEAST, MOST] = [10, 600];

/** Whether each kind of home has minutes of its own. An emptied field is 0 here, and still one of them. */
export const hasOwn = (prices: Price[]) => prices.some((price) => typeof price.minutes === 'number');
export const longest = (prices: Price[]) => Math.max(...prices.map((price) => price.minutes ?? 0)) || null;
const nameOf = (price: Price, i: number) => price.label.trim() || `kind ${i + 1}`;

/**
 * The prices with their minutes in order, and the day's own number, which is always the longest: a day never takes more homes than fit. A kind that
 * was added meanwhile begins with it, and a single kind needs no number beside the day's.
 */
export function inOrder(prices: Price[]): { price_options: Price[]; minutes_per_home?: number | null } {
  if (!hasOwn(prices)) return { price_options: prices };
  const most = longest(prices);
  if (prices.length < 2) return { price_options: prices.map((price) => ({ ...price, minutes: null })), minutes_per_home: most };
  return { price_options: prices.map((price) => (typeof price.minutes === 'number' ? price : { ...price, minutes: most ?? 0 })), minutes_per_home: most };
}

/** The first kind whose minutes are missing or can't be, in words, or null. */
export function wrongKind(prices: Price[]): { index: number; text: string } | null {
  if (!hasOwn(prices)) return null;
  const index = prices.findIndex((price) => !(price.minutes && price.minutes >= LEAST && price.minutes <= MOST));
  return index < 0 ? null : { index, text: `Say the minutes for ${nameOf(prices[index], index)}, from ${LEAST} to ${MOST}.` };
}

/** "Some homes take longer": one number for each kind of home, for the crew alone. Only with two kinds or more. */
export default function KindMinutes({ prices, day, wrong, note, onChange }: {
  prices: Price[]; /** The day's number: what each kind begins with. */ day: number | null | undefined; /** Said beside one kind. */ wrong: { index: number; text: string } | null; note?: ReactNode; onChange: (prices: Price[]) => void;
}) {
  if (prices.length < 2) return null;
  const own = hasOwn(prices);
  return (
    <div className="space-y-3">
      <Choice crew type="checkbox" checked={own} onChange={() => onChange(prices.map((price) => ({ ...price, minutes: own ? null : price.minutes || day || 0 })))} title="Some homes take longer" detail="Say it for each kind of home. Homes never see it." />
      {own && (
        <div className="grid grid-cols-2 items-start gap-3">
          {prices.map((price, i) => (
            <Field key={price.id ?? i} label={`Minutes, ${nameOf(price, i)}`} error={wrong?.index === i ? wrong.text : null}>
              {(p) => <TextInput {...p} type="number" inputMode="numeric" min={LEAST} max={MOST} step={5} value={price.minutes || ''} onChange={(e) => onChange(prices.map((one, j) => (j === i ? { ...one, minutes: Number(e.target.value) || 0 } : one)))} />}
            </Field>
          ))}
        </div>
      )}
      {own && note && <p role="status" className="text-[0.8125rem] leading-5 text-app-text-secondary">{note}</p>}
    </div>
  );
}
