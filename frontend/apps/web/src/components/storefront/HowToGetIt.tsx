'use client';

import { Clock, Package, Store, Truck, Undo2 } from 'lucide-react';
import type { PublicCatalogItem } from '@pantopus/api';
import type { ShopItem } from '@pantopus/api/endpoints/storefrontOrders';
import { streetLine } from '@/components/business/shared/streetLine';
import { soldAt } from './bag';
import { batchOf, whyNot } from './batch';
import { usePickupSlots } from './PickupTime';
import { commerceAt, noticeText, otherZone, pausedNow, pausedText } from './storeWords';
import type { StorefrontValue } from './Storefront';
import { useStillAhead } from './useStillAhead';

/**
 * "How you can get it", in an item's sheet: where and when it can be picked up, how far ahead it has to be ordered, and until
 * when an order can be called off; and what it costs brought or shipped, while the shop does that. All of it as the shop set it; what the shop doesn't say isn't here.
 */
export default function HowToGetIt({ item, store, pickupFromSearch }: { item: PublicCatalogItem; pickupFromSearch?: boolean; store: Pick<StorefrontValue, 'businessId' | 'businessName' | 'commerce' | 'places' | 'place'> }) {
  // Where the bag is, unless this isn't sold there.
  const place = store.place && soldAt(item, store.place.id) ? store.place : store.places.find((one) => soldAt(item, one.id)) ?? null;
  const commerce = commerceAt(store.commerce, place);
  const paused = pausedNow(commerce);
  // Only there while the shop really brings it: nothing of it while it takes no orders, or while this can't be had.
  const delivery = paused || whyNot(item) ? undefined : (item as ShopItem).delivery;
  const shipping = paused || whyNot(item) ? undefined : (item as ShopItem).shipping;
  const returns = paused || whyNot(item) ? undefined : (item as ShopItem).returns;
  // A first time goes the moment it can't be ordered for any more, also while this is open.
  const inTime = useStillAhead(delivery?.next.order_by);
  // A batch is picked up in its own window, which stands above this.
  const batch = batchOf(item);
  const later = commerce.scheduled_pickup_enabled === true && !paused && !batch;
  const prep = item.prep_minutes ?? commerce.default_prep_minutes;
  const slots = usePickupSlots(store.businessId, later, prep, place?.id ?? null);
  const day = slots.data?.days.find((one) => one.slots.some((slot) => slot.available));
  const slot = day?.slots.find((one) => one.available);
  const zone = slot ? otherZone(slots.data!.timezone, slot.start_at) : null;
  const next = slot ? `${day!.label}, ${slot.label}${zone ? ` (${zone})` : ''}` : null;

  // A shop may take orders without publishing hours. The main shop's hours cannot tell us when another branch is ready.
  const unknownHours = pickupFromSearch && place?.is_open_now == null;
  const when = batch ? (paused ? pausedText(commerce.paused_until) : 'You choose a time in that window when you order.') : [
    paused ? pausedText(commerce.paused_until) : unknownHours ? 'Pickup hours are unavailable. Check with the shop before you go.' : commerce.open_for_orders_now ? `Ready in about ${prep} min.` : null,
    paused ? null : next ? (!unknownHours && commerce.open_for_orders_now ? `Or choose a time, from ${next}.` : `Next time: ${next}.`)
      : later && slots.isSuccess ? 'No pickup times are open in the next few days.' : unknownHours || commerce.open_for_orders_now || (later && slots.isPending) ? null : 'Closed right now.',
  ].filter(Boolean).join(' ');
  const street = place ? [store.places.length > 1 ? place.label : null, streetLine(place), place.city].filter(Boolean).join(', ') : '';
  // A shop that accepts right away still looks first where the count is old or undated (backend stockCheck.js).
  const cancel = commerce.accepts_at_once && !(item as ShopItem).looks_first ? `${store.businessName} accepts card orders right away, so you can’t cancel after you pay.`
    : `Cancel free until ${store.businessName} accepts.`;
  // A delivery has a notice of its own.
  const ahead = later && commerce.min_schedule_lead_minutes ? `To choose a ${delivery ? 'pickup ' : ''}time, order at least ${noticeText(commerce.min_schedule_lead_minutes)} before it` : null;

  const comes = delivery && inTime ? delivery.next : null;
  const comesZone = comes && otherZone(comes.timezone, comes.scheduled_for_at);
  const brought = delivery && [
    comes && `${comes.text}${comesZone ? ` (${comesZone})` : ''}`,
    delivery.free_from_text && `Free from ${delivery.free_from_text}`, delivery.min_order_text && `${delivery.min_order_text} smallest order`,
  ].filter(Boolean).join(' · ');

  const row = (Icon: typeof Clock, title: string, lines: string[]) => (
    <li className="flex gap-3 py-3">
      <Icon className="mt-0.5 h-5 w-5 shrink-0 text-violet-700 dark:text-violet-300" aria-hidden />
      <div className="min-w-0">
        <p className="text-sm font-semibold text-app-text">{title}</p>
        {lines.filter(Boolean).map((line) => <p key={line} className="text-xs leading-5 text-app-text-secondary">{line}</p>)}
      </div>
    </li>
  );
  return (
    <section aria-labelledby={`get-${item.id}`} data-testid="how-to-get-it">
      <h4 id={`get-${item.id}`} className="mb-2 text-sm font-semibold text-app-text">How you can get it</h4>
      <ul className="divide-y divide-app-border-subtle rounded-xl border border-app-border px-3">
        {row(Store, 'Pickup, free', [when, street])}
        {delivery && row(Truck, `Delivery, ${delivery.is_free ? 'free' : delivery.fee_text}`, [brought || ''])}
        {shipping && row(Package, `Shipping, ${shipping.is_free ? 'free' : shipping.fee_text}`, [shipping.text])}
        {returns && row(Undo2, returns.title, [returns.line])}
        {row(Clock, ahead ?? 'Changed your mind?', [cancel])}
      </ul>
    </section>
  );
}
