import type { PublicCatalogItem } from '@pantopus/api';
import type { ItemBatch, ShopItem } from '@pantopus/api/endpoints/storefrontOrders';
import { otherZone } from './storeWords';

// An item offered as one batch: so many, picked up in one window, ordered until a last moment. An item without one has none of this.

export const batchOf = (item: PublicCatalogItem | null | undefined): ItemBatch | null => (item as ShopItem | null | undefined)?.batch ?? null;

/** As it is by now: a page drawn before the last moment is told apart from one drawn after it. */
export function batchState(item: PublicCatalogItem | null | undefined, now = Date.now()): ItemBatch['state'] | null {
  const batch = batchOf(item);
  return !batch ? null : batch.state === 'open' && Date.parse(batch.order_until) <= now ? 'closed' : batch.state;
}

/** Why an item can't be ordered; null while it can. `closed`: its last moment to order has passed. `off`: the shop took the batch back. */
export type WhyNot = 'sold_out' | 'closed' | 'off';
export function whyNot(item: PublicCatalogItem): WhyNot | null {
  const state = batchState(item);
  // Every size of a choice that has to be made is sold out: so is the item.
  const none = item.modifiers?.some((group) => group.required && group.options.length > 0 && group.options.every((option) => option.sold_out));
  return state === 'closed' || state === 'off' ? state : item.in_stock === false || none ? 'sold_out' : null;
}
/** The same in a few words, on a card and in the bag. */
export const WHY_NOT_WORDS: Record<WhyNot, string> = { sold_out: 'Sold out', closed: 'Orders closed', off: 'Not offered right now' };

const zoneAt = (batch: ItemBatch, when: string) => { const zone = otherZone(batch.timezone, when); return zone ? ` (${zone})` : ''; };
/** "Pickup Sat, Jan 2, 9:00 AM – 12:00 PM", with the shop's time zone for somebody who reads another clock. */
export const pickupLine = (batch: ItemBatch) => `${batch.pickup_line}${zoneAt(batch, batch.pickup_from)}`;
/** "Order until Fri, Jan 1, 12:00 PM", the same way. */
export const orderLine = (batch: ItemBatch) => `${batch.order_line}${zoneAt(batch, batch.order_until)}`;
/** "Orders closed Fri, Jan 1, 12:00 PM", also where the page still has the words from before. */
export const closedLine = (batch: ItemBatch) => orderLine(batch).replace(/^Order until/, 'Orders closed');
