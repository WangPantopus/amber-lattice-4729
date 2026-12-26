// An offer on an item while it is written (docs/product/deal-agent/07-items-contract.md, section 5): the price of the item alone, how and when
// it changes hands, who loads. The delivery's price is the seller's, and the total is the server's: neither is worked out here.

import type { dealItems } from '@pantopus/api';
import { centsOf } from '../parts';
import { endOf, fromField, timeField, toField } from '../times';

const HOUR_MS = 60 * 60 * 1000;

export interface TermsDraft {
  price: string;
  way: 'pickup' | 'delivery';
  /** One of the seller's own days ("2027-01-02T18:00:00.000Z"), "other", or "any": no time is said. */
  when: string | null;
  day: string;
  from: string;
  to: string;
  loading: 'buyer' | 'seller' | 'open';
  /** For a datetime-local field; empty is as long as can be. */
  until: string;
}
export const wayOf = (choices: dealItems.ItemChoices, way: string) => choices.ways.find((one) => one.handoff === way) ?? null;

/** One of the seller's days, with its first hour. */
export function takeHours(hours: dealItems.ItemHours, zone: string): Partial<TermsDraft> {
  const [start, end] = [Date.parse(hours.starts_at), Date.parse(hours.ends_at)];
  return { when: hours.starts_at, day: toField(hours.starts_at, zone).slice(0, 10), from: timeField(hours.starts_at, zone), to: timeField(new Date(Math.min(start + HOUR_MS, end)), zone) };
}
export function termsDraft(choices: dealItems.ItemChoices, terms: Omit<dealItems.ItemTerms, 'expires_at'>): TermsDraft {
  const zone = choices.time_zone;
  const hours = wayOf(choices, terms.handoff)?.hours ?? [];
  const inside = terms.starts_at ? hours.find((one) => Date.parse(one.starts_at) <= Date.parse(terms.starts_at as string) && Date.parse(one.ends_at) >= Date.parse(terms.ends_at ?? (terms.starts_at as string))) : null;
  return {
    price: terms.item_cents ? String(terms.item_cents / 100) : '', way: terms.handoff, when: terms.starts_at ? inside?.starts_at ?? 'other' : null,
    day: toField(terms.starts_at, zone).slice(0, 10), from: timeField(terms.starts_at, zone), to: timeField(terms.ends_at, zone), loading: terms.loading ?? 'open', until: '',
  };
}

export function timesOf(draft: TermsDraft, zone: string): { from: Date; to: Date } | null {
  if (!draft.when || draft.when === 'any' || !draft.day || !draft.from || !draft.to) return null;
  const from = fromField(`${draft.day}T${draft.from}`, zone);
  const to = endOf(from, draft.to, zone);
  return from && to ? { from, to } : null;
}
export function termsOf(choices: dealItems.ItemChoices, version: number, draft: TermsDraft, { free }: { free: boolean }): dealItems.ItemTerms {
  const times = timesOf(draft, choices.time_zone);
  return {
    facts_version: version, item_cents: free ? 0 : centsOf(draft.price) ?? 0, handoff: draft.way, starts_at: times?.from.toISOString() ?? null, ends_at: times?.to.toISOString() ?? null,
    loading: draft.way === 'pickup' && choices.loading && draft.loading !== 'open' ? draft.loading : null,
  };
}

/** What has to be right before it can be looked at, or null. */
export function termsProblem(choices: dealItems.ItemChoices, draft: TermsDraft, { free, anyTime }: { free: boolean; anyTime: boolean }): string | null {
  const cents = centsOf(draft.price);
  if (!free && draft.price.trim() && centsOf(draft.price) === null) return 'Check the price: dollars and cents, like 350 or 352.50.';
  if (!free && (!cents || cents < 100)) return 'Name a price of $1 or more.';
  if (!wayOf(choices, draft.way)?.enabled) return 'Choose how you get it.';
  if (!draft.when) return anyTime && draft.way === 'pickup' ? 'Choose a time, or “Any time”.' : 'Choose a time first.';
  if (draft.when === 'any') return draft.way === 'delivery' || !anyTime ? 'Choose a time first.' : null;
  const times = timesOf(draft, choices.time_zone);
  if (!times) return 'Choose when it starts and when it ends.';
  if (draft.to <= draft.from) return 'It has to end after it starts, on the same day.';
  if (times.from <= new Date()) return 'That time has passed. Choose another one.';
  return null;
}
