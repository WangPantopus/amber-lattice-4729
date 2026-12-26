// "Find it for me" while it is written (docs/product/deal-agent/07-items-contract.md, section 7), and what goes out. Whatever isn't touched
// is left to the server, which says it back: the kind the words mean, and until when to look.

import type { dealItems, deals } from '@pantopus/api';
import { centsOf } from '../parts';
import { fromField, toField } from '../times';
import { emptySize, factValue, type SizeText } from './draft';

export interface FindDraft {
  searchId: string | null;
  /** The quiet heads-up this search was begun from. */
  watchId: string | null;
  query: string;
  category: string | null;
  /** null: what the words mean. */
  kind: string | null;
  /** By the fact: "yes" or "no", at least a number, at most a size. */
  must: Record<string, string | SizeText>;
  condition: string;
  way: 'delivery' | 'pickup' | 'either';
  by: string;
  radius: string;
  limit: string;
  /** Empty: as the server fills it in. */
  until: string;
  priority: 'best_value' | 'soonest' | 'lowest_cost';
  /** Whether sellers are asked by themselves. null: not touched, and the level decides. */
  ask: boolean | null;
  level: dealItems.ItemLevel;
  aim: string;
  last: string;
  sameDay: string;
  /** "Worth to you": how much more it may cost and still come first. */
  worthDelivery: string;
  worthToday: string;
  canLoad: boolean;
  perDay: string;
  /** At the same total, what goes first. undefined: not touched, and a remembered preference may stand in. */
  prefer: 'delivery' | 'pickup' | null | undefined;
  learned: deals.Learned[];
}
export const WAY_LABELS = { delivery: 'Delivery', pickup: 'Pickup', either: 'Either' } as const;
export const CONDITION_CHOICES = [{ value: '', label: 'Any' }, { value: 'new', label: 'New' }, { value: 'like_new', label: 'Like new or better' }, { value: 'good', label: 'Good or better' }, { value: 'fair', label: 'Fair or better' }];

const dollars = (cents: number | null | undefined) => (cents ? String(cents / 100) : '');
const mustText = (must: dealItems.Must): string | SizeText => (must.max ? { w: String(must.max.w ?? ''), d: String(must.max.d ?? ''), h: String(must.max.h ?? '') } : must.min != null ? String(must.min) : must.value ?? '');
/** As it is saved, or as a saved search fills it in. `saved`: this goal runs already, so its end is its own. */
export function findDraft(terms: dealItems.BuyerTerms, saved: boolean, zone: string | null): FindDraft {
  return {
    searchId: terms.saved_search_id ?? null, watchId: terms.watch_id ?? null, query: terms.query ?? '', category: terms.category ?? null, kind: saved || !terms.query ? terms.kind ?? null : null, must: Object.fromEntries((terms.must ?? []).map((one) => [one.key, mustText(one)])), condition: terms.condition ?? '',
    way: terms.handoff ?? 'either', by: toField(terms.by, zone), radius: String(terms.radius_miles ?? 10), limit: dollars(terms.limit_cents), until: saved ? toField(terms.until, zone) : '', priority: terms.priority ?? 'best_value', ask: saved ? terms.ask ?? null : null,
    level: terms.level === 'negotiate' ? 'negotiate' : 'assist', aim: dollars(terms.target_cents), last: dollars(terms.last_cents), sameDay: dollars(terms.same_day_cents), worthDelivery: dollars(terms.worth_delivery_cents), worthToday: dollars(terms.worth_today_cents), canLoad: terms.can_load ?? false, perDay: String(terms.per_day ?? 3),
    prefer: saved ? terms.prefer : undefined, learned: saved ? terms.learned ?? [] : [],
  };
}

/** At most a size: one side is enough. undefined while none is typed, null when one can't be right. */
function sizeMax(typed: SizeText, most: number): Partial<dealItems.Size> | null | undefined {
  if (emptySize(typed)) return undefined;
  const sides = (['w', 'd', 'h'] as const).filter((side) => typed[side].trim());
  if (sides.some((side) => !(Number(typed[side]) > 0) || Number(typed[side]) > most)) return null;
  return Object.fromEntries(sides.map((side) => [side, Number(typed[side])]));
}
/** The musts of the kind that is shown: what was said about another kind isn't sent. null: one of them can't be right. */
export function mustsOf(draft: FindDraft, facts: dealItems.FactRow[]): dealItems.Must[] | null {
  const out: dealItems.Must[] = [];
  for (const fact of facts) {
    const typed = draft.must[fact.key];
    if (typed === undefined || typed === '') continue;
    if (fact.type === 'size') {
      const max = typeof typed === 'object' ? sizeMax(typed, fact.max ?? 240) : undefined;
      if (max === null) return null;
      if (max) out.push({ key: fact.key, max });
      continue;
    }
    const value = factValue(fact, typed);
    if (value === null) return null;
    if (value !== undefined) out.push(fact.type === 'count' ? { key: fact.key, min: Number(value) } : { key: fact.key, value: String(value) });
  }
  return out;
}
const money = (typed: string) => (typed.trim() ? centsOf(typed) : null);
/** `zone`: the clock at their home, which the server reads times back in. */
export function findTerms(draft: FindDraft, must: dealItems.Must[], zone: string | null): dealItems.BuyerTerms {
  return {
    level: draft.level, saved_search_id: draft.searchId, ...(draft.watchId ? { watch_id: draft.watchId } : {}), query: draft.query.trim() || null, category: draft.category, kind: draft.kind, must, condition: draft.condition || null, handoff: draft.way, by: fromField(draft.by, zone)?.toISOString() ?? null,
    radius_miles: Number(draft.radius) || null, limit_cents: money(draft.limit), priority: draft.priority, until: fromField(draft.until, zone)?.toISOString() ?? null, ...(draft.ask === null ? {} : { ask: draft.ask }),
    ...(draft.priority === 'best_value' ? { worth_delivery_cents: draft.way === 'either' ? money(draft.worthDelivery) : null, worth_today_cents: money(draft.worthToday) } : {}),
    ...(draft.prefer === undefined ? {} : { prefer: draft.way === 'either' ? draft.prefer : null, learned: draft.learned }),
    ...(negotiates(draft) ? { target_cents: money(draft.aim), last_cents: money(draft.last), same_day_cents: money(draft.sameDay), can_load: draft.canLoad, per_day: Number(draft.perDay) || 3 } : {}),
  };
}
/** "Handle everything" negotiates too: what it may reserve and hold is allowed on a page of its own, after this one. */
export const negotiates = (draft: Pick<FindDraft, 'level'>): boolean => draft.level !== 'assist';
/** Fields that can't be read as they are typed, by their name. */
export function findWrong(draft: FindDraft): Partial<Record<'radius' | 'limit' | 'aim' | 'last' | 'sameDay' | 'worthDelivery' | 'worthToday', string>> {
  const bad = (typed: string) => typed.trim() && (centsOf(typed) ?? 0) < 100;
  return {
    ...(!/^\d+$/.test(draft.radius) || Number(draft.radius) < 1 || Number(draft.radius) > 50 ? { radius: 'From 1 to 50 miles.' } : {}),
    ...(bad(draft.limit) ? { limit: 'Check this amount.' } : {}),
    ...(draft.priority === 'best_value' ? { ...(draft.way === 'either' && bad(draft.worthDelivery) ? { worthDelivery: 'Check this amount.' } : {}), ...(bad(draft.worthToday) ? { worthToday: 'Check this amount.' } : {}) } : {}),
    ...(negotiates(draft) ? { ...(bad(draft.aim) ? { aim: 'Check this amount.' } : {}), ...(bad(draft.last) ? { last: 'Check this amount.' } : {}), ...(bad(draft.sameDay) ? { sameDay: 'Check this amount.' } : {}) } : {}),
  };
}

/** Words that were typed elsewhere, such as in the Marketplace's search. They are handed over here, never in the address. */
let handed: { query: string; category: string | null; at: number } | null = null;
export const handOver = (search: { query: string; category: string | null }) => { handed = { ...search, at: Date.now() }; };
/** Only for the page the press leads to: a later visit starts empty. */
export const takeHanded = () => (handed && Date.now() - handed.at < 15_000 ? { query: handed.query, category: handed.category } : null);
