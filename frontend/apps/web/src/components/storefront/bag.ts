'use client';

import { claimBag, isSignedIn, mayOpenBag, meetOwner } from './bagOwner';
import { whyNot } from './batch';
import { useCallback, useEffect, useMemo, useSyncExternalStore } from 'react';
import { useMe } from '@/lib/me';
import { formatCents } from '@/components/money/money';
import type { BusinessLocation, PublicCatalogItem } from '@pantopus/api';
import type { BuyerOrder, ModifierGroup, OrderLineInput, OrderWayIn } from '@pantopus/api/endpoints/storefrontOrders';
import { AUTH_SESSION_CHANGE_KEY } from '@pantopus/api/client';
import { keepShown, signedInAs } from './originMark';

// The bag (Wave D): one for each business, kept in this browser so a reload, or coming back tomorrow, finds it as it was.
// It holds what was chosen, never what it costs: prices come from the business's page, and the total from the server.

export interface BagLine {
  /** One line per item, its options and its note. */
  key: string;
  itemId: string;
  name: string;
  quantity: number;
  optionIds: string[];
  note: string;
}

/** A slot to pick it up in (Phase C1), as the server's list gives it. `end` is null for one a link asked for, not yet looked up. */
export interface BagPickup {
  start: string;
  end: string | null;
  /** Chosen for a batch in the bag: gone with it, the time is never quietly dropped for "as soon as possible". */
  batch?: boolean;
  /** It can't be had any more, or was for another place. It stays until another is chosen or they say "as soon as possible": never dropped for that. */
  gone?: boolean;
}

/** "Saturday harvest box is $42.00 now", and what it was: as the server says it of a suggestion. */
export interface PriceMove { title: string; line: string | null }

export interface Bag {
  lines: BagLine[];
  /** A mail coupon brought here, or picked in the bag: its delivery. */
  offerDeliveryId: string | null;
  /** What opened the storefront when the bag was started, for whoever is signed in now. */
  wayIn: OrderWayIn | null;
  /** Null: as soon as it is ready. */
  pickup: BagPickup | null;
  /** The location chosen to pick it up at; null until someone chooses (`placeFor`). */
  locationId: string | null;
  /** Brought out to the car, where the shop does that. */
  toCar: boolean;
  /** What Pantopus said this bag costs when it suggested it, until something in the bag changes. */
  seenCents: number | null;
  /** What costs more or less than when it was ordered before ("Order again"), until something in the bag changes. */
  changed: PriceMove | null;
  /** They count on a coupon here: an offer brought them, or one came off this bag. Until they take it off themselves. */
  expectsLess: boolean;
  /** What they said yes to without their coupon: that total, place and pickup time. Anything else is asked again. */
  agreedTo: string | null;
}

const MAX_LINES = 40;
export const MAX_QUANTITY = 99;
const EMPTY: Bag = { lines: [], offerDeliveryId: null, wayIn: null, pickup: null, locationId: null, toCar: false, seenCents: null, changed: null, expectsLess: false, agreedTo: null };
// What was said of its price is over once the bag is another one.
const UNSAID = { seenCents: null, changed: null };
const PREFIX = 'pantopus.bag.';
const KEPT_FOR_MS = 14 * 24 * 60 * 60 * 1000;
const storageKey = (businessId: string) => `${PREFIX}${businessId}`;

const listeners = new Set<() => void>();
// The last text read for each business with what it says, so an unchanged bag is the same object to React.
const read = new Map<string, { text: string | null; by: string; bag: Bag }>();
// A browser that keeps nothing (storage off or full) still has a bag for as long as the page is open.
const inMemory = new Map<string, string>();

const lineKey = (itemId: string, optionIds: string[], note: string) => [itemId, [...optionIds].sort().join('+'), note.trim()].join('|');

/**
 * How the one before found this shop is not how the next one did: the way goes when its sign-in is over. A guest's bag stays theirs, way and all, when
 * they sign in to order. (One kept from before this was written down says nothing of whose it is.)
 */
const wayFor = (kept: { wayIn?: OrderWayIn | null; by?: unknown }, by: string) => (!kept.by || kept.by === by ? kept.wayIn ?? null : null);

function parse(text: string | null, by: string): Bag {
  try {
    const kept = JSON.parse(text || 'null') as (Partial<Bag> & { at?: number; by?: unknown }) | null;
    if (!kept || !Array.isArray(kept.lines) || !(Date.now() - Number(kept.at) < KEPT_FOR_MS)) return EMPTY;
    const lines = kept.lines.filter((line) => line && typeof line.itemId === 'string' && Number.isInteger(line.quantity) && line.quantity > 0).map((line) => ({
      key: String(line.key), itemId: line.itemId, name: String(line.name ?? ''), quantity: Math.min(line.quantity, MAX_QUANTITY),
      optionIds: Array.isArray(line.optionIds) ? line.optionIds.map(String) : [], note: String(line.note ?? ''),
    }));
    const start = typeof kept.pickup?.start === 'string' ? kept.pickup.start : null;
    const end = typeof kept.pickup?.end === 'string' ? kept.pickup.end : null;
    const startMs = start ? Date.parse(start) : Number.NaN;
    // Kept even once passed, so that the bag stays on Schedule and says so.
    const pickup = start && Number.isFinite(startMs) ? { start, end, ...(kept.pickup?.batch === true ? { batch: true } : {}), ...(kept.pickup?.gone === true ? { gone: true } : {}) } : null;
    return { lines, offerDeliveryId: typeof kept.offerDeliveryId === 'string' ? kept.offerDeliveryId : null, wayIn: wayFor(kept, by), pickup,
      locationId: typeof kept.locationId === 'string' ? kept.locationId : null, toCar: kept.toCar === true, seenCents: Number.isInteger(kept.seenCents) ? kept.seenCents! : null,
      changed: typeof kept.changed?.title === 'string' ? { title: kept.changed.title, line: typeof kept.changed.line === 'string' ? kept.changed.line : null } : null,
      // An offer brought them, also in a bag from before this was written down.
      expectsLess: kept.expectsLess === true || typeof kept.offerDeliveryId === 'string', agreedTo: typeof kept.agreedTo === 'string' ? kept.agreedTo : null };
  } catch {
    return EMPTY;
  }
}

function textOf(businessId: string): string | null {
  if (!mayOpenBag(businessId)) return null;
  const kept = inMemory.get(businessId);
  if (kept !== undefined) return kept;
  try {
    return window.localStorage.getItem(storageKey(businessId));
  } catch {
    return null;
  }
}

export function bagOf(businessId: string): Bag {
  const text = textOf(businessId);
  const by = signedInAs();
  const last = read.get(businessId);
  if (last && last.text === text && last.by === by) return last.bag;
  const bag = parse(text, by);
  read.set(businessId, { text, by, bag });
  return bag;
}

function save(businessId: string, bag: Bag): void {
  const text = JSON.stringify({ ...bag, at: Date.now(), by: signedInAs() });
  try {
    if (bag.lines.length === 0 && !bag.offerDeliveryId) window.localStorage.removeItem(storageKey(businessId));
    else window.localStorage.setItem(storageKey(businessId), text);
    claimBag(businessId, bag.lines.length === 0 && !bag.offerDeliveryId);
    inMemory.delete(businessId);
  } catch {
    inMemory.set(businessId, text);
  }
  listeners.forEach((tell) => tell());
}

const change = (businessId: string, next: (bag: Bag) => Bag) => save(businessId, next(bagOf(businessId)));

function subscribe(tell: () => void): () => void {
  // Another tab on the same page shares the bag.
  const onStorage = (event: StorageEvent) => { if (event.key === null || event.key.startsWith(PREFIX) || event.key === AUTH_SESSION_CHANGE_KEY) tell(); };
  listeners.add(tell);
  window.addEventListener('storage', onStorage);
  return () => {
    listeners.delete(tell);
    window.removeEventListener('storage', onStorage);
  };
}

/** The page knows who is signed in: their bag here is shown to them, somebody else's is gone. */
function bagIsFor(businessId: string, account: string): void {
  if (!meetOwner(businessId, account)) {
    inMemory.delete(businessId);
    try { window.localStorage.removeItem(storageKey(businessId)); } catch { /* Nothing was kept. */ }
    claimBag(businessId, true);
  } else if (textOf(businessId)) claimBag(businessId);
  listeners.forEach((tell) => tell());
}

export interface NewLine { itemId: string; name: string; quantity: number; optionIds?: string[]; note?: string }

/** Puts it in the bag, with a line that is already the same. False when the bag holds as many different things as it can. */
export function addToBag(businessId: string, line: NewLine, wayIn: OrderWayIn | null = null): boolean {
  const optionIds = line.optionIds ?? [];
  const note = (line.note ?? '').trim();
  const key = lineKey(line.itemId, optionIds, note);
  const now = bagOf(businessId);
  const same = now.lines.find((l) => l.key === key);
  if (!same && now.lines.length >= MAX_LINES) return false;
  const lines = same
    ? now.lines.map((l) => (l.key === key ? { ...l, quantity: Math.min(MAX_QUANTITY, l.quantity + line.quantity) } : l))
    : [...now.lines, { key, itemId: line.itemId, name: line.name, quantity: Math.min(MAX_QUANTITY, line.quantity), optionIds, note }];
  const from = now.lines.length ? now.wayIn ?? wayIn : wayIn;
  save(businessId, { ...now, lines, ...UNSAID, wayIn: from });
  keepShown(businessId, from);
  return true;
}

export function setQuantity(businessId: string, key: string, quantity: number): void {
  change(businessId, (bag) => ({
    ...bag,
    ...UNSAID,
    lines: quantity <= 0 ? bag.lines.filter((l) => l.key !== key) : bag.lines.map((l) => (l.key === key ? { ...l, quantity: Math.min(MAX_QUANTITY, quantity) } : l)),
  }));
}

/** Another coupon, or none, by their own hand: none is their choice to pay without one. `typed`: a code is tried in its place. */
export function setCoupon(businessId: string, offerDeliveryId: string | null, typed = false): void {
  change(businessId, (bag) => ({ ...bag, offerDeliveryId, expectsLess: offerDeliveryId !== null || (typed && bag.expectsLess), agreedTo: null }));
}

/** A coupon came off this bag: from here on they count on it. */
export function countOnCoupon(businessId: string): void {
  change(businessId, (bag) => ({ ...bag, expectsLess: true }));
}

/** Their coupon went somewhere else before the order was in: the total without it is asked about. */
export function loseCoupon(businessId: string): void {
  change(businessId, (bag) => ({ ...bag, offerDeliveryId: null, expectsLess: true, agreedTo: null }));
}

/** Yes to what is on screen without the coupon. */
export function agreeToTotal(businessId: string, asked: string): void {
  change(businessId, (bag) => ({ ...bag, agreedTo: asked }));
}

/** The same thing with other options, in its place in the bag: with a line that is already the same, they become one. */
export function changeLine(businessId: string, key: string, to: { quantity: number; optionIds: string[]; note: string }): void {
  change(businessId, (bag) => {
    const old = bag.lines.find((l) => l.key === key);
    if (!old) return bag;
    const note = to.note.trim();
    const next = { ...old, key: lineKey(old.itemId, to.optionIds, note), quantity: to.quantity, optionIds: to.optionIds, note };
    const twin = bag.lines.find((l) => l.key === next.key && l.key !== key);
    const quantity = Math.min(MAX_QUANTITY, to.quantity + (twin?.quantity ?? 0));
    return { ...bag, ...UNSAID, lines: bag.lines.filter((l) => l !== twin).map((l) => (l === old ? { ...next, quantity } : l)) };
  });
}

/** The time as one that has to be chosen again. */
export const goneOf = (pickup: BagPickup | null): BagPickup | null => (pickup ? { ...pickup, gone: true } : null);

export function setPickup(businessId: string, pickup: BagPickup | null): void {
  change(businessId, (bag) => ({ ...bag, pickup }));
}

export function setToCar(businessId: string, toCar: boolean): void {
  change(businessId, (bag) => ({ ...bag, toCar }));
}

/** Another location has hours and pickup times of its own, so the time is chosen again. */
export function setLocation(businessId: string, locationId: string): void {
  change(businessId, (bag) => ({ ...bag, locationId, pickup: goneOf(bag.pickup), ...UNSAID }));
}

/** The bag is what Pantopus suggested, whatever opened the page when it was begun. */
export function setWayIn(businessId: string, wayIn: OrderWayIn): void {
  change(businessId, (bag) => ({ ...bag, wayIn }));
}

/** The price a suggestion was shown with, once its things are in the bag. */
export function setSeen(businessId: string, seenCents: number | null): void {
  change(businessId, (bag) => ({ ...bag, seenCents }));
}

/** The prices that moved since these things were ordered before. */
export function setChanged(businessId: string, changed: PriceMove | null): void {
  change(businessId, (bag) => ({ ...bag, changed }));
}

/** Whether the bag already holds just these things. */
export function holdsJust(bag: Bag, lines: NewLine[]): boolean {
  return bag.lines.length === lines.length
    && lines.every((line) => bag.lines.some((mine) => mine.quantity === line.quantity && mine.key === lineKey(line.itemId, line.optionIds ?? [], line.note ?? '')));
}

export const emptyBag = (businessId: string) => save(businessId, EMPTY);

/**
 * A short mark of what would be ordered with this bag: the things in it and how many of each, however they are ordered, where, how and when
 * it is picked up, and its offer. Nothing can be read back from it (a line can hold a note).
 */
export function contentsOf(bag: Bag): string {
  const text = JSON.stringify([bag.lines.map((line) => `${line.quantity}x${line.key}`).sort(), bag.locationId, bag.pickup?.start ?? null, bag.offerDeliveryId, ...(bag.toCar ? ['car'] : [])]);
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (let i = 0; i < text.length; i += 1) {
    a = Math.imul(a ^ text.charCodeAt(i), 2654435761);
    b = Math.imul(b ^ text.charCodeAt(i), 1597334677);
  }
  return `${(a >>> 0).toString(36)}.${(b >>> 0).toString(36)}`;
}

/** An earlier order's things as "Order again" asks for them: by their names then, and what one of each cost. */
export interface AgainLine extends NewLine { optionIds: string[]; note: string; each: number }

const AGAIN = 'pantopus.again';
const AGAIN_FOR_MS = 10 * 60 * 1000;
let againHere: { businessId: string; at: number; lines: AgainLine[] } | null = null;

/** "Order again": the shop's page takes it up as it opens with `?bag=1`. The bag there stays as it is until its person says so. */
export function reorder(order: BuyerOrder): void {
  againHere = {
    businessId: order.business.id, at: Date.now(),
    // A thing that was deleted since has no id any more: it is still named.
    lines: order.items.map((line) => ({
      itemId: line.catalog_item_id ?? `gone-${line.id}`, name: line.name, quantity: line.quantity,
      optionIds: (line.selected_modifiers ?? []).map((option) => option.option_id), note: line.item_note ?? '',
      each: line.unit_price_cents + (line.modifiers_cents ?? 0),
    })),
  };
  // Also through a sign-in or a reload on the way there.
  try { window.sessionStorage.setItem(AGAIN, JSON.stringify(againHere)); } catch { /* This page still knows it. */ }
}

/** What "Order again" asked for at this shop, once. */
export function takeAgain(businessId: string): AgainLine[] | null {
  let asked = againHere;
  try { asked = JSON.parse(window.sessionStorage.getItem(AGAIN) || 'null') ?? asked; } catch { /* What this page knows. */ }
  if (asked?.businessId !== businessId) return null;
  againHere = null;
  try { window.sessionStorage.removeItem(AGAIN); } catch { /* It ends by itself. */ }
  return Date.now() - asked.at < AGAIN_FOR_MS && Array.isArray(asked.lines) && asked.lines.length ? asked.lines : null;
}

export const linesFor = (lines: BagLine[]): OrderLineInput[] => lines.map((line) => ({
  catalog_item_id: line.itemId,
  quantity: line.quantity,
  modifier_option_ids: line.optionIds,
  ...(line.note ? { item_note: line.note } : {}),
}));

export function useBag(businessId: string): Bag {
  const account = useMe({ enabled: isSignedIn() }).data?.id;
  useEffect(() => { if (account && isSignedIn()) bagIsFor(businessId, String(account)); }, [businessId, account]);
  const get = useCallback(() => bagOf(businessId), [businessId]);
  return useSyncExternalStore(subscribe, get, () => EMPTY);
}

// ---- A line against what the business sells now ----

export interface ShownLine extends BagLine {
  item: PublicCatalogItem | null;
  /** The options in words ("16 oz, Oat milk"). */
  optionsText: string;
  /** For the bag's own running figure, from the page; the server prices the order. Null when it has no price. */
  cents: number | null;
  /** Of its options, the one that is sold out by itself ("Large"). */
  optionOut: string | null;
  /** Why it can't be ordered as it is. */
  problem: 'gone' | 'not_here' | 'sold_out' | 'options_changed' | null;
}

/** Whether it is sold at this location; an item that names none is sold at all of them. */
export const soldAt = (item: PublicCatalogItem, locationId: string | null) => !item.sold_at_location_ids || locationId === null || item.sold_at_location_ids.includes(locationId);

/** Where a business's orders can be picked up, its main location first: the places with an address people go to. */
export function pickupPlaces(locations: BusinessLocation[]): BusinessLocation[] {
  const main = locations.find((one) => one.is_primary) ?? locations[0];
  const open = locations.filter((one) => one.address && !one.is_home_based);
  if (open.length === 0) return main ? [main] : [];
  return main && open.includes(main) ? [main, ...open.filter((one) => one !== main)] : open;
}

/** Where this bag is picked up: where they chose, else the first location that sells all of it, else the main one. */
export function placeFor(bag: Bag, catalog: PublicCatalogItem[], places: BusinessLocation[]): BusinessLocation | null {
  const chosen = places.find((place) => place.id === bag.locationId);
  if (chosen) return chosen;
  const items = bag.lines.flatMap((line) => catalog.find((item) => item.id === line.itemId) ?? []);
  return places.find((place) => items.every((item) => soldAt(item, place.id))) ?? places[0] ?? null;
}

export function optionsOk(groups: ModifierGroup[] | null | undefined, optionIds: string[]): boolean {
  const all = groups ?? [];
  const known = new Set(all.flatMap((group) => group.options.filter((option) => !option.sold_out).map((option) => option.id)));
  return optionIds.every((id) => known.has(id)) && all.every((group) => {
    const chosen = group.options.filter((option) => optionIds.includes(option.id)).length;
    return chosen <= Math.max(1, group.max_select) && (!group.required || chosen >= 1);
  });
}

export function shownLine(line: BagLine, catalog: PublicCatalogItem[], locationId: string | null = null): ShownLine {
  const item = catalog.find((candidate) => candidate.id === line.itemId) ?? null;
  const chosen = (item?.modifiers ?? []).flatMap((group) => group.options).filter((option) => line.optionIds.includes(option.id));
  const each = item?.price_cents == null ? null : item.price_cents + chosen.reduce((sum, option) => sum + option.price_delta_cents, 0);
  return {
    ...line,
    item,
    name: item?.name || line.name,
    optionsText: chosen.map((option) => option.name).join(', '),
    cents: each == null ? null : each * line.quantity,
    optionOut: chosen.find((option) => option.sold_out)?.name ?? null,
    problem: !item || item.is_orderable !== true ? 'gone' : !soldAt(item, locationId) ? 'not_here' : whyNot(item) ? 'sold_out' : !optionsOk(item.modifiers, line.optionIds) ? 'options_changed' : null,
  };
}

/** Which of an earlier order's things have another price by now, options included; null when none has. */
export function priceMoves(lines: AgainLine[], catalog: PublicCatalogItem[]): PriceMove | null {
  const moved = lines.flatMap((line) => {
    const now = shownLine({ ...line, key: '', quantity: 1 }, catalog);
    return !now.problem && now.cents !== null && now.cents !== line.each ? [{ name: now.name, now: formatCents(now.cents), was: formatCents(line.each) }] : [];
  });
  if (!moved.length) return null;
  if (moved.length === 1) return { title: `${moved[0].name} is ${moved[0].now} now`, line: `It was ${moved[0].was} when you ordered it.` };
  return { title: `${moved.length} prices changed since you ordered`, line: moved.map((one) => `${one.name} is ${one.now}, it was ${one.was}.`).join(' ') };
}

export function useShownLines(bag: Bag, catalog: PublicCatalogItem[], locationId: string | null): ShownLine[] {
  return useMemo(() => bag.lines.map((line) => shownLine(line, catalog, locationId)), [bag, catalog, locationId]);
}
