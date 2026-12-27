// What a seller confirms about an item and how it changes hands, while it is typed (docs/product/deal-agent/07-items-contract.md, sections 3
// and 4), and what goes out. A suggestion never gets in here by itself: only a tap does.

import type { dealItems } from '@pantopus/api';
import { centsOf, dollarsOf } from '../parts';
import { windowText, windowsProblem, type DayWindow } from '../WindowFields';

export interface SizeText { w: string; d: string; h: string }
export interface ItemDraft {
  /** null: as the words say, until one is chosen. */
  kind: string | null;
  /** Yes and no as they are; a number and a size as typed. */
  answers: Record<string, string | SizeText>;
  pickup: boolean;
  pickupTimes: DayWindow[];
  delivery: boolean;
  miles: string;
  price: string;
  deliveryTimes: DayWindow[];
  loading: 'buyer' | 'seller' | null;
}
const AFTER_WORK: DayWindow = { days: [1, 2, 3, 4, 5], from: '16:00', to: '18:00' };
const SATURDAY: DayWindow = { days: [6], from: '10:00', to: '12:00' };
export const ANOTHER: DayWindow = { days: [], from: '10:00', to: '12:00' };
/** Nothing is said until the seller says it: both ways start off. */
export const EMPTY_ITEM: ItemDraft = { kind: null, answers: {}, pickup: false, pickupTimes: [AFTER_WORK], delivery: false, miles: '10', price: '', deliveryTimes: [SATURDAY], loading: null };

/** A listing's facts and hours, while the switch is on. Without them it is drawn as it was. */
export const itemOf = (listing: unknown): dealItems.ItemBlock | null => (listing as { item?: dealItems.ItemBlock } | null)?.item ?? null;

const typedValue = (value: dealItems.FactValue): string | SizeText => (typeof value === 'object' ? { w: String(value.w), d: String(value.d), h: String(value.h) } : String(value));
/** As the listing has it now. */
export function itemDraft(item: dealItems.ItemBlock | null | undefined): ItemDraft {
  if (!item) return EMPTY_ITEM;
  const { handoff } = item;
  return {
    kind: item.kind, answers: Object.fromEntries(item.facts.map((fact) => [fact.key, typedValue(fact.value)])),
    pickup: !!handoff?.pickup, pickupTimes: handoff?.pickup?.windows ?? EMPTY_ITEM.pickupTimes, delivery: !!handoff?.delivery, miles: String(handoff?.delivery?.miles ?? 10),
    price: handoff?.delivery?.price_cents ? String(handoff.delivery.price_cents / 100) : '', deliveryTimes: handoff?.delivery?.windows ?? EMPTY_ITEM.deliveryTimes, loading: handoff?.loading ?? null,
  };
}

export const emptySize = (value: string | SizeText | undefined): boolean => typeof value !== 'object' || !(value.w.trim() || value.d.trim() || value.h.trim());
/** One typed answer as the server takes it: undefined while nothing is said, null when it can't be right. */
export function factValue(fact: dealItems.FactRow, typed: string | SizeText | undefined): dealItems.FactValue | null | undefined {
  if (fact.type === 'size') {
    if (emptySize(typed)) return undefined;
    const sides = (['w', 'd', 'h'] as const).map((side) => Number((typed as SizeText)[side].trim()));
    if (sides.some((side) => !(side > 0) || side > (fact.max ?? 240) || Math.round(side * 10) !== Number((side * 10).toFixed(4)))) return null;
    return { w: sides[0], d: sides[1], h: sides[2] };
  }
  if (typeof typed !== 'string' || !typed.trim()) return undefined;
  if (fact.type === 'count') { const n = Number(typed); return Number.isInteger(n) && n >= (fact.min ?? 1) && n <= (fact.max ?? 99) ? n : null; }
  return typed;
}
export const factProblem = (fact: dealItems.FactRow, typed: string | SizeText | undefined): string | null => (factValue(fact, typed) !== null ? null
  : fact.type === 'size' ? `Fill in all three, up to ${fact.max ?? 240} inches each.` : `From ${fact.min ?? 1} to ${fact.max ?? 99}.`);

/** The part of a listing that says when and how. null: the seller says nothing about it. */
export function handoffOf(draft: ItemDraft, { big, free }: { big: boolean; free: boolean }): dealItems.Handoff | null {
  if (!draft.pickup && !draft.delivery) return null;
  return {
    pickup: draft.pickup ? { windows: draft.pickupTimes } : null,
    delivery: draft.delivery ? { miles: Number(draft.miles) || 0, price_cents: free ? 0 : centsOf(draft.price) ?? 0, windows: draft.deliveryTimes } : null,
    loading: draft.pickup && big ? draft.loading : null,
  };
}
export const milesProblem = (draft: ItemDraft): string | null => (draft.delivery && !(/^\d+$/.test(draft.miles) && Number(draft.miles) >= 1 && Number(draft.miles) <= 50) ? 'From 1 to 50 miles.' : null);
export const priceProblem = (draft: ItemDraft, free: boolean): string | null => (draft.delivery && !free && draft.price.trim() && Number(draft.price) !== 0 && (centsOf(draft.price) === null || (centsOf(draft.price) as number) > 100000) ? 'Up to $1,000.' : null);
/** What has to be right before the listing can go out, or null. */
export function itemProblem(draft: ItemDraft, list: dealItems.FactList | null, free: boolean): string | null {
  for (const fact of list?.facts ?? []) { const wrong = factProblem(fact, draft.answers[fact.key]); if (wrong) return `Check “${fact.label}”. ${wrong}`; }
  return (draft.pickup ? windowsProblem(draft.pickupTimes, 'Say when it can be picked up.') : null) ?? (draft.delivery ? windowsProblem(draft.deliveryTimes, 'Say when you can bring it.') : null) ?? milesProblem(draft) ?? priceProblem(draft, free);
}

/** What was confirmed, to save with a listing. `before`: what it says now, so that what was taken back is taken back there. */
export function factsOf(draft: ItemDraft, list: dealItems.FactList | null, before: dealItems.ItemBlock | null = null): dealItems.ItemFacts | null {
  if (!list?.kind || !list.facts.length) return null;
  const facts: Record<string, dealItems.FactValue | null> = {};
  for (const fact of list.facts) {
    const value = factValue(fact, draft.answers[fact.key]);
    if (value !== undefined && value !== null) facts[fact.key] = value;
    else if (before?.facts.some((one) => one.key === fact.key)) facts[fact.key] = null;
  }
  // Only a kind the words suggest and nothing confirmed: that says nothing yet, but lets people ask.
  return { kind: list.kind, facts };
}

/** The listing as everyone will read it, before the server has it: what was typed and tapped, in the form's own words. */
export function listingLines({ price, condition, category, draft, facts, photos }: { price: string; condition: string; category: string; draft: ItemDraft; facts: dealItems.FactList | null; photos: number }): { label: string; value: string }[] {
  const said = (facts?.facts ?? []).flatMap((fact) => {
    const value = factValue(fact, draft.answers[fact.key]);
    if (value === undefined || value === null) return [];
    const text = typeof value === 'object' ? `${value.w} × ${value.d} × ${value.h} in` : fact.type === 'count' ? `${value} ${fact.unit ?? ''}`.trim() : fact.choices?.find((one) => one.value === value)?.label ?? String(value);
    return [{ label: fact.label, value: text }];
  });
  const cents = centsOf(price);
  const delivery = centsOf(draft.price);
  return [
    { label: 'Who can see it', value: 'Public listing' }, { label: 'Asking price', value: cents ? dollarsOf(cents) : 'Not said' }, { label: 'Category', value: category }, { label: 'Condition', value: condition }, { label: 'Photos', value: photos ? String(photos) : 'None' }, ...said,
    ...(draft.pickup ? [{ label: 'Pickup', value: draft.pickupTimes.map(windowText).join('; ') }] : []),
    ...(draft.delivery ? [{ label: `Delivery within ${draft.miles} miles`, value: `${delivery ? dollarsOf(delivery) : 'Free'} · ${draft.deliveryTimes.map(windowText).join('; ')}` }] : []),
  ];
}

/** What was changed on the form since the listing was read, and nothing else. null: nothing. */
export function itemChange(draft: ItemDraft, list: dealItems.FactList | null, before: dealItems.ItemBlock, free: boolean): { item?: dealItems.ItemFacts; handoff?: dealItems.Handoff | null } | null {
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  const now = factsOf(draft, list, before);
  const was = Object.fromEntries(before.facts.map((fact) => [fact.key, typedValue(fact.value)]));
  const facts = Object.fromEntries(Object.entries(now?.facts ?? {}).filter(([key, value]) => (value === null ? key in was : !same(was[key], typedValue(value)))));
  const item = now && (now.kind !== before.kind || Object.keys(facts).length) ? { kind: now.kind, ...(Object.keys(facts).length ? { facts } : {}) } : undefined;
  const big = !!list?.needs_loading;
  const [handoff, had] = [handoffOf(draft, { big, free }), handoffOf(itemDraft(before), { big, free })];
  const moved = !same(handoff, had);
  return item || moved ? { ...(item ? { item } : {}), ...(moved ? { handoff } : {}) } : null;
}
