'use client';

// The price step both task composers share: how long, how to find someone, the price beside a typical range, and the
// card a Need now task is held on. Words and rules: docs/product/gigs-set-prices/README.md.

import { useCallback, useEffect, useRef, useState } from 'react';
import { CreditCard } from 'lucide-react';
import * as api from '@pantopus/api';
import { PRO_CATEGORIES } from '@pantopus/types';
import StripeProvider from '@/components/payments/StripeProvider';
import PaymentMethodForm from '@/components/payments/PaymentMethodForm';
import { money } from './priceWords';

export type GigWay = 'set_price' | 'need_now' | 'quotes';
export interface PriceChoice {
  way: GigWay;
  /** Hours, null for "Not sure", undefined until something is chosen. */
  hours: number | null | undefined;
  price: string;
  cardId: string | null;
  /** "Visa ···· 4242", to say it again before posting. */
  cardLabel?: string | null;
}

export const EMPTY_PRICE: PriceChoice = { way: 'set_price', hours: undefined, price: '', cardId: null };

const LENGTHS: { hours: number | null; label: string; words: string }[] = [
  { hours: 0.5, label: '30 min', words: 'about 30 minutes' },
  { hours: 1, label: '1 hour', words: 'about an hour' },
  { hours: 2, label: '2 hours', words: 'about 2 hours' },
  { hours: 4, label: 'Half a day', words: 'about half a day' },
  { hours: null, label: 'Not sure', words: '' },
];
const WAYS: { value: GigWay; label: string; line: string }[] = [
  { value: 'set_price', label: 'Set a price', line: 'People say yes to it and you pick.' },
  { value: 'need_now', label: 'Need now', line: 'The first person with a verified home who accepts gets it.' },
  { value: 'quotes', label: 'Get quotes', line: 'Each person names a price. Best for licensed or large work.' },
];

// The same three with what a job includes and Compare bids on (`gig_scope`; docs/product/deal-agent, screen 01A). Licensed work keeps "Get quotes".
const SCOPE_WAYS: typeof WAYS = [
  { value: 'set_price', label: 'Set a price', line: 'People say yes. You pick a helper.' },
  { value: 'need_now', label: 'Need now', line: 'The first eligible verified helper gets it. A card hold is required.' },
  { value: 'quotes', label: 'Get bids', line: 'Each helper names a price. You can compare and counter.' },
];

export const isLicensedCategory = (category?: string | null): boolean =>
  PRO_CATEGORIES.some((name) => name.toLowerCase() === (category || '').toLowerCase());

/** Licensed work starts on quotes, everything else on a set price, until the person chooses. */
export const usualWay = (category?: string | null): GigWay => (isLicensedCategory(category) ? 'quotes' : 'set_price');
/** The way that is theirs: they tapped it, or typed a price for it. null while it is only the usual one, which another kind of job may change. */
export const ownWay = (choice: PriceChoice, category?: string | null): GigWay | null => (choice.way !== usualWay(category) || (choice.way !== 'quotes' && choice.price.trim()) ? choice.way : null);

const amountOf = (choice: PriceChoice): number => {
  const amount = Number(choice.price);
  return choice.price.trim() && Number.isFinite(amount) ? amount : 0;
};

/** "Get bids", "$40", "Need now · $40": how a task was priced, in a word or two. */
export const priceSaid = (choice: PriceChoice, category?: string | null): string => (choice.way === 'quotes' ? (isLicensedCategory(category) ? 'Get quotes' : 'Get bids')
  : `${choice.way === 'need_now' ? 'Need now · ' : ''}${money(amountOf(choice))}`);
/** What is held for Need now, and on which card. null for the other ways. */
export const holdSaid = (choice: PriceChoice): string | null => (choice.way !== 'need_now' ? null
  : `${money(amountOf(choice))} will be held on ${choice.cardLabel || 'your card'} as soon as someone accepts. If nobody does, nothing is held. It’s charged when you confirm the work, or three days after it’s marked done if you don’t answer.`);

/** What is still missing before this can be posted, or null. */
export function priceProblem(choice: PriceChoice): string | null {
  if (choice.way === 'quotes') return null;
  if (!(amountOf(choice) > 0)) return 'Set a price first.';
  if (choice.way === 'need_now' && !choice.cardId) return 'Choose the card to hold the money on.';
  return null;
}

/** The fields of a new task that this step decides. */
export function priceFields(choice: PriceChoice) {
  const hours = choice.hours ? { estimated_duration: choice.hours } : {};
  if (choice.way === 'quotes') return { price: 0, pay_type: 'offers' as const, engagement_mode: 'quotes' as const, ...hours };
  return {
    price: amountOf(choice),
    pay_type: 'fixed' as const,
    ...(choice.way === 'need_now'
      ? { engagement_mode: 'instant_accept' as const, schedule_type: 'asap' as const, hold_payment_method_id: choice.cardId }
      : { engagement_mode: 'curated_offers' as const }),
    ...hours,
  };
}

const chip = (on: boolean) =>
  `rounded-full px-4 py-2 text-sm font-medium transition-colors ${on
    ? 'bg-primary-600 text-white' : 'bg-app-surface-sunken text-app-text-strong hover:bg-app-hover'}`;

interface PriceStepProps {
  value: PriceChoice;
  onChange: (next: PriceChoice) => void;
  category?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  /** An existing task keeps the way it was posted: only its length and price can change. */
  fixedWay?: boolean;
  /** `gig_scope` is on: the three ways in the deal agent's words. */
  scope?: boolean;
}

export default function PriceStep({ value, onChange, category, latitude, longitude, fixedWay = false, scope = false }: PriceStepProps) {
  const range = useTypicalPrice(value.way === 'quotes' ? null : category, value.hours, latitude, longitude);
  const words = LENGTHS.find((length) => length.hours === range?.duration_hours)?.words;
  const suggested = range?.suggested || [];
  const isSuggested = suggested.includes(amountOf(value));
  const priceInput = useRef<HTMLInputElement>(null);
  const typeOwnPrice = () => {
    if (isSuggested) onChange({ ...value, price: '' });
    priceInput.current?.focus();
  };

  return (
    <div className="space-y-5">
      <fieldset>
        <legend className="mb-2 text-sm font-medium text-app-text-strong">How long will it take?</legend>
        <div className="flex flex-wrap gap-2">
          {LENGTHS.map((length) => (
            <button key={length.label} type="button" aria-pressed={value.hours === length.hours}
              onClick={() => onChange({ ...value, hours: length.hours })} className={chip(value.hours === length.hours)}>
              {length.label}
            </button>
          ))}
        </div>
      </fieldset>

      {!fixedWay && (
        <fieldset>
          <legend className="mb-2 text-sm font-medium text-app-text-strong">{scope ? 'How to set the price' : 'How do you want to find someone?'}</legend>
          <div className="space-y-2">
            {(scope ? SCOPE_WAYS : WAYS).map((way) => (
              <label key={way.value} className={`flex cursor-pointer items-start gap-3 rounded-xl border p-3 ${value.way === way.value
                ? 'border-primary-500 bg-primary-50' : 'border-app-border bg-app-surface hover:bg-app-hover'}`}>
                <input type="radio" name="gig-way" className="mt-1" checked={value.way === way.value}
                  onChange={() => onChange({ ...value, way: way.value })} />
                <span>
                  <span className="block text-sm font-semibold text-app-text">{scope && way.value === 'quotes' && isLicensedCategory(category) ? 'Get quotes' : way.label}</span>
                  <span className="block text-sm text-app-text-secondary">{way.line}</span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>
      )}

      {value.way !== 'quotes' && (
        <div>
          <label htmlFor="gig-price" className="mb-2 block text-sm font-medium text-app-text-strong">Your price ($)</label>
          <input id="gig-price" ref={priceInput} type="number" inputMode="decimal" min="1" step="0.01" value={value.price}
            onChange={(event) => onChange({ ...value, price: event.target.value })}
            className="w-32 rounded-lg border border-app-border bg-app-surface px-3 py-2 text-app-text" />
          {suggested.length > 0 && (
            <div role="group" aria-label="Suggested prices" className="mt-3 flex flex-wrap gap-2">
              {suggested.map((amount) => (
                <button key={amount} type="button" aria-pressed={amountOf(value) === amount}
                  onClick={() => onChange({ ...value, price: String(amount) })} className={chip(amountOf(value) === amount)}>
                  {money(amount)}
                </button>
              ))}
              <button type="button" aria-pressed={amountOf(value) > 0 && !isSuggested} onClick={typeOwnPrice}
                className={chip(amountOf(value) > 0 && !isSuggested)}>
                Custom
              </button>
            </div>
          )}
          {range && (
            <p className="mt-2 text-sm text-app-text-secondary" data-testid="typical-price">
              {range.source === 'local'
                ? `Neighbors paid ${money(range.low)} to ${money(range.high)} for ${words}.`
                : `Typical: ${money(range.low)} to ${money(range.high)} for ${words}. Our estimate, not prices from your area.`}
              {range.source === 'estimate' && <span className="block">For one person. Materials and mileage are extra.</span>}
            </p>
          )}
        </div>
      )}

      {!fixedWay && value.way === 'need_now' && (
        <HoldCard amount={amountOf(value)} cardId={value.cardId} onPick={(cardId, cardLabel) => onChange({ ...value, cardId, ...(scope ? { cardLabel } : {}) })} />
      )}
    </div>
  );
}

function useTypicalPrice(category: string | null | undefined, hours: number | null | undefined, lat?: number | null, lng?: number | null) {
  const [range, setRange] = useState<api.gigs.PriceBenchmark | null>(null);
  useEffect(() => {
    setRange(null);
    if (!category || !hours) return undefined;
    let current = true;
    api.gigs.getTypicalGigPrice(category, hours, lat, lng)
      .then(({ benchmark }) => { if (current) setRange(benchmark); })
      .catch(() => { /* no range: the price stands on its own */ });
    return () => { current = false; };
  }, [category, hours, lat, lng]);
  return range;
}

interface SavedCard { id: string; label: string; isDefault: boolean }

function HoldCard({ amount, cardId, onPick }: { amount: number; cardId: string | null; onPick: (id: string | null, label?: string | null) => void }) {
  const [cards, setCards] = useState<SavedCard[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState<'list' | 'add' | null>(null);

  const load = useCallback(async (pickNewest = false) => {
    setFailed(false);
    try {
      const { paymentMethods } = await api.payments.getPaymentMethods();
      const rows = (paymentMethods as unknown as Record<string, unknown>[]).filter((row) => row.payment_method_type === 'card');
      const next = rows.map((row) => ({
        id: String(row.id),
        label: `${String(row.card_brand || 'Card').replace(/^./, (letter) => letter.toUpperCase())} ···· ${row.card_last4 || ''}`,
        isDefault: row.is_default === true,
      }));
      setCards(next);
      const newest = [...rows].sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))[0];
      const pick = pickNewest ? String(newest?.id || '') : (next.find((card) => card.isDefault) || next[0])?.id;
      if (pick && (pickNewest || !cardId || !next.some((card) => card.id === cardId))) onPick(pick, next.find((card) => card.id === pick)?.label);
      if (!pick) onPick(null);
    } catch {
      setFailed(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => { void load(); }, [load]);

  const chosen = cards?.find((card) => card.id === cardId);
  return (
    <div className="rounded-xl border border-app-border bg-app-surface p-4" data-testid="hold-card">
      {failed ? (
        <p className="text-sm text-app-text-secondary">
          Your cards could not be loaded. <button type="button" className="font-semibold underline" onClick={() => void load()}>Try again</button>
        </p>
      ) : !cards ? <p className="text-sm text-app-text-secondary">Loading your cards…</p> : open === 'add' ? (
        <StripeProvider>
          <PaymentMethodForm inline onCancel={() => setOpen(null)} onSuccess={() => { setOpen(null); void load(true); }} />
        </StripeProvider>
      ) : open === 'list' ? (
        <div className="space-y-2">
          {cards.map((card) => (
            <label key={card.id} className="flex items-center gap-2 text-sm text-app-text">
              <input type="radio" name="hold-card" checked={card.id === cardId} onChange={() => { onPick(card.id, card.label); setOpen(null); }} />
              {card.label}
            </label>
          ))}
          <button type="button" onClick={() => setOpen('add')} className="text-sm font-semibold text-primary-600 hover:underline">Add a card</button>
        </div>
      ) : (
        <div className="flex items-start justify-between gap-3">
          <p className="flex items-start gap-2 text-sm text-app-text-strong">
            <CreditCard className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
            {chosen
              ? `${amount > 0 ? money(amount) : 'The price'} will be held on ${chosen.label} as soon as someone accepts. If nobody does, nothing is held.`
              : 'The money is held on your card as soon as someone accepts. If nobody does, nothing is held.'}
          </p>
          <button type="button" onClick={() => setOpen(chosen ? 'list' : 'add')}
            className="shrink-0 text-sm font-semibold text-primary-600 hover:underline">{chosen ? 'Change' : 'Add a card'}</button>
        </div>
      )}
    </div>
  );
}
