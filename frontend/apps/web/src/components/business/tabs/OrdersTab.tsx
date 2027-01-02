import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { PackageCheck, Settings2, Store, Tags, X } from 'lucide-react';
import { storefrontOrders } from '@pantopus/api';
import type { CommerceSettings, QueueOrder } from '@pantopus/api/endpoints/storefrontOrders';
import { businessTabHref } from '@/components/business/workspaceTabs';
import { useNow } from '@/components/business/insights/useBusinessInsights';
import { apiError } from '@/components/money/money';
import Drawer from '@/components/storefront/Drawer';
import { clockTime } from '@/components/storefront/storeWords';
import DeclineSheet from '../orders/DeclineSheet';
import DayCount from '../orders/DayCount';
import type { OpenAddresses } from '../orders/DeliverySteps';
import DeliverySettings from '../orders/DeliverySettings';
import ReturnSettings from '../orders/ReturnSettings';
import ShippingSettings from '../orders/ShippingSettings';
import OrderingSettings from '../orders/OrderingSettings';
import OrderTicket, { type TicketChange } from '../orders/OrderTicket';
import PauseMenu from '../orders/PauseMenu';
import PrintOrders from '../orders/PrintOrders';
import QuickStock from '../orders/QuickStock';
import OrderableNotice, { OrderableDrawer } from '../orders/WhatPeopleCanOrder';
import RefundSheet from '../orders/RefundSheet';
import { mayNotSee, queueKey, useActiveQueue, useClosedQueue, useAsksQueue, useScheduledQueue, type useBusinessOrdersLive } from '../orders/useOrderQueue';

type View = 'refunds' | 'returns' | 'new' | 'scheduled' | 'progress' | 'ready' | 'out' | 'completed';
const VIEWS: { key: View; label: string; empty: [string, string] }[] = [
  { key: 'refunds', label: 'Refunds asked for', empty: ['Nobody is waiting for a refund', 'When a customer asks for their money back, it shows here.'] },
  { key: 'returns', label: 'Returns', empty: ['No returns are waiting', 'When a customer wants to send something back, it shows here.'] },
  { key: 'new', label: 'New', empty: ['No new orders', 'New ones show up here by themselves.'] },
  { key: 'scheduled', label: 'Scheduled', empty: ['No orders for later', 'Orders with a pickup time still to come wait here, the next one first.'] },
  { key: 'progress', label: 'In progress', empty: ['Nothing being made', 'Orders you accept move here.'] },
  { key: 'ready', label: 'Ready', empty: ['Nothing waiting for pickup', 'Orders you mark ready wait here for their customer.'] },
  { key: 'out', label: 'On its way', empty: ['Nothing is on its way', 'Orders you deliver or ship show here from when they leave until they arrive.'] },
  { key: 'completed', label: 'Completed', empty: ['No finished orders yet', 'Orders that were picked up, declined or cancelled are kept here.'] },
];
// One that left the shop, or came back, isn't waiting at the counter for its customer.
const isOut = (order: QueueOrder) => order.status === 'ready' && ['out', 'back', 'lost'].includes((order.delivery ?? order.shipping)?.state ?? '');
// An order for later that was accepted waits under Scheduled until it is nearly time to make it.
const viewOf = (order: QueueOrder): View => (order.status === 'placed' ? 'new' : isOut(order) ? 'out' : order.status === 'ready' ? 'ready' : order.scheduled_hold ? 'scheduled' : order.status === 'accepted' || order.status === 'preparing' ? 'progress' : 'completed');

/** Of those that left: one that came back or is late waits for somebody to decide. */
const needs = (order: QueueOrder) => { const sent = order.delivery ?? order.shipping; return Number(['back', 'lost'].includes(sent?.state ?? '') || sent?.is_late || sent?.is_called_off); };

/** The counter: every order as it comes in, and what to do with it next (orders.manage). */
export default function OrdersTab({ businessId, username, settings: seen, onSettings, live, isOwner, canEditItems, payoutsHref, openOrderId, openView = null, openSettings = false, onOrderClosed }: {
  businessId: string;
  username?: string | null;
  settings: CommerceSettings | null;
  /** The settings as they are by now, for what else on the page shows them (the menu's line). */
  onSettings?: (settings: CommerceSettings) => void;
  live: ReturnType<typeof useBusinessOrdersLive>;
  isOwner: boolean;
  /** May choose what people can order (catalog.edit). */
  canEditItems: boolean;
  /** Where card payments are set up; null for someone who can't. */
  payoutsHref: string | null;
  /** An order a notice links to. */
  openOrderId?: string | null;
  /** Opens on the "refunds" that are asked for, or the "returns". */
  openView?: string | null;
  /** Opens with the ordering settings on top (a mail campaign's suggestion). */
  openSettings?: boolean;
  onOrderClosed?: () => void;
}) {
  const queue = useActiveQueue(businessId, live.live);
  // The shop's own delivery, and what it ships: a page of its own each within Orders.
  const ownPage = useSearchParams().get('panel');
  const [view, setView] = useState<View | null>(openView === 'refunds' || openView === 'returns' ? openView : null);
  const closed = useClosedQueue(businessId, view === 'completed');
  // Nothing on a server that takes no orders for later, nor for a business that doesn't and has none.
  const laterCount = queue.data?.counts.scheduled;
  const [changed, setChanged] = useState<CommerceSettings | null>(null);
  useEffect(() => setChanged(null), [queue.data?.commerce_settings]);
  // Saved here just now, else what the queue answered since this opened (a pause made on a phone, or one that ran out):
  // an answer kept from an earlier look may be older than what the page knows.
  const newest = changed ?? (queue.isSuccess && queue.isFetchedAfterMount ? queue.data.commerce_settings : null) ?? null;
  const settings = newest ?? seen;
  useEffect(() => { if (newest) onSettings?.(newest); }, [newest, onSettings]);
  const [panel, setPanel] = useState<'stock' | 'settings' | 'items' | null>(openSettings ? 'settings' : null);
  // The link said it once: closing the settings and reading the page again doesn't open them again.
  useEffect(() => {
    if (!openSettings) return;
    const url = new URL(window.location.href);
    url.searchParams.delete('panel');
    window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}`);
  }, [openSettings]);
  /** A ticket where a photo was just taken stays, in the list it is in, whatever comes in meanwhile. */
  const [hold, setHold] = useState<{ id: string; view: View } | null>(null);
  const [declining, setDeclining] = useState<QueueOrder | null>(null);
  const [refunding, setRefunding] = useState<{ order: QueueOrder; askId?: string } | null>(null);
  const [offerCards, setOfferCards] = useState(false);
  const queryClient = useQueryClient();
  // The chosen list's name is on the screen, also where they don't all fit.
  const tabs = useRef<HTMLDivElement>(null);
  const addresses = useRef<OpenAddresses>(new Map());
  const now = useNow(10_000) + (queue.data?.clockAhead ?? 0);

  const orders = queue.data?.orders ?? [];
  const counts: Record<View, number | null> = {
    new: orders.filter((order) => viewOf(order) === 'new').length,
    progress: orders.filter((order) => viewOf(order) === 'progress').length,
    ready: orders.filter((order) => viewOf(order) === 'ready').length,
    out: orders.filter((order) => viewOf(order) === 'out').length,
    scheduled: laterCount ?? null,
    completed: null,
    refunds: queue.data?.counts.refund_asks ?? null,
    returns: queue.data?.counts.return_asks ?? null,
  };
  const waiting = orders.filter((order) => viewOf(order) === 'ready' && order.car_side?.here_at).length;
  const views = VIEWS.filter((row) => (row.key === 'refunds' || row.key === 'returns'
    // It stays while it is looked at, also when the last one was just answered.
    ? !!counts[row.key] || (view === row.key && counts[row.key] !== null)
    : row.key === 'out' ? !!counts.out || view === 'out' || hold?.view === 'out'
    : row.key !== 'scheduled' || (laterCount !== undefined && (laterCount > 0 || settings?.scheduled_pickup_enabled === true))));
  // Opens on whatever has something to do: new orders first, then what is being made, then what is waiting, then what is for later.
  const opening: View = hold?.view ?? (view && views.some((row) => row.key === view) ? view : null) ?? (counts.new ? 'new' : counts.progress ? 'progress' : counts.ready ? 'ready' : counts.out ? 'out' : counts.scheduled ? 'scheduled' : 'new');
  const shownView: View = views.some((row) => row.key === opening) ? opening : 'new';
  const scheduled = useScheduledQueue(businessId, shownView === 'scheduled');
  // A list of its own, read as it is opened; the rest come from the one read of everything still to finish.
  const refunds = useAsksQueue(businessId, 'refund_asks', shownView === 'refunds');
  const returns = useAsksQueue(businessId, 'return_asks', shownView === 'returns');
  const list = shownView === 'refunds' ? refunds : shownView === 'returns' ? returns : shownView === 'completed' ? closed : shownView === 'scheduled' ? scheduled : null;
  const shown = list ? (list.data?.pages ?? []).flatMap((page) => page.orders) : orders.filter((order) => (hold?.view === shownView && hold.id === order.id) || viewOf(order) === shownView)
    // Of those on their way, what waits for a decision; at the counter, whoever waits in a car, the longest waiting at the top.
    .sort((a, b) => (shownView === 'out' ? needs(b) - needs(a) : 0) || (a.car_side?.here_at ?? '9').localeCompare(b.car_side?.here_at ?? '9'));

  useEffect(() => {
    const row = tabs.current;
    const chosen = row?.querySelector<HTMLElement>('[aria-selected=true]');
    if (row && chosen) row.scrollTo?.({ left: chosen.offsetLeft - row.offsetLeft - 16 });
  }, [shownView]);

  const barred = mayNotSee(queue.error);
  // The orders went from this screen, with a role that ended: an address that was open goes in the same moment, before any answer.
  const nothingRead = barred || !queue.data;
  useEffect(() => { if (nothingRead) addresses.current.clear(); }, [nothingRead]);

  const refresh = () => { void live.readAgain(); };
  const onChanged = ({ order, offerCards: offer }: TicketChange) => {
    if (offer && isOwner) setOfferCards(true);
    if (['completed', 'cancelled'].includes(order.status)) addresses.current.delete(order.id);
    // It left from here, or never did after all: its ticket is followed to the list it is in now, and is there before that is read again.
    if (order.delivery || order.shipping) {
      queryClient.setQueryData([...queueKey(businessId), 'active'], (was: typeof queue.data) => was && { ...was, orders: was.orders.map((row) => (row.id === order.id ? order : row)) });
      const next = viewOf(order);
      if (shownView !== 'refunds' && shownView !== 'returns' && (next === 'out' || (next === 'ready' && shownView === 'out'))) setView(next);
    }
    // The count in the tab bar follows at once; the lists are read again for everyone's sake.
    if (order.status !== 'placed') live.setPending(Math.max(0, orders.filter((row) => row.status === 'placed' && row.id !== order.id).length));
    refresh();
  };

  // The order a notice opened, wherever it is in the queue by now.
  const linked = useQuery({
    queryKey: ['business-orders', businessId, 'one', openOrderId],
    queryFn: async () => (await storefrontOrders.getQueueOrder(businessId, openOrderId!)).order,
    enabled: Boolean(openOrderId),
    staleTime: 0,
    // One that is being brought moves on without this screen; with an address open on it, that has to be seen here as on the lists.
    refetchInterval: (query) => (query.state.data?.delivery || query.state.data?.shipping ? (live.live ? 60_000 : 10_000) : false),
    retry: false,
  });

  const ticket = (order: QueueOrder) => (
    <OrderTicket key={order.id} businessId={businessId} order={order} now={now} defaultPrep={settings?.default_prep_minutes ?? 15} addresses={addresses.current}
      onChanged={onChanged} onStale={refresh} onHold={(held) => setHold(held ? { id: order.id, view: shownView } : null)} onDecline={setDeclining} onRefund={(one, askId) => setRefunding({ order: one, askId })} />
  );
  // They handled orders until a moment ago: nothing of a customer stays, on the lists or on a sheet over them.
  if (barred) {
    return (
      <div className="rounded-2xl border border-app-border bg-app-surface p-8 text-center" role="alert" data-testid="orders-gone">
        <p className="text-sm text-app-text-secondary">{apiError(queue.error).message}</p>
        <button type="button" onClick={() => void queue.refetch()} className="mt-3 text-sm font-semibold text-violet-700 hover:underline">Try again</button>
      </div>
    );
  }
  const quiet = 'inline-flex h-10 items-center gap-1.5 rounded-lg border border-app-border-strong px-3 text-sm font-medium text-app-text hover:bg-app-hover';
  const empty = VIEWS.find((row) => row.key === shownView)!.empty;
  // Ordering is on and nothing on the page can be ordered: that is not taking orders.
  const nothingToOrder = settings?.ordering_enabled === true && settings.orderable_items === 0;

  if (ownPage === 'delivery') return <DeliverySettings businessId={businessId} />;
  if (ownPage === 'returns') return <ReturnSettings businessId={businessId} />;
  if (ownPage === 'shipping') return <ShippingSettings businessId={businessId} />;

  return (
    <div className="space-y-4" data-testid="orders-tab">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-app-text">Orders</h2>
          {settings && (
            <p className={`text-sm ${settings.paused || nothingToOrder ? 'text-amber-700' : settings.ordering_enabled ? 'text-green-700' : 'text-app-text-secondary'}`} data-testid="orders-state">
              {!settings.ordering_enabled ? 'Not taking orders' : nothingToOrder ? 'Nothing can be ordered yet' : settings.paused ? `New orders are paused${clockTime(settings.pause_orders_until) ? ` until ${clockTime(settings.pause_orders_until)}` : ''}` : 'Taking orders'}
            </p>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {settings?.ordering_enabled && settings.can_pause && <PauseMenu businessId={businessId} settings={settings} onChanged={setChanged} />}
          <PrintOrders orders={orders} now={now} waiting={counts.new ?? 0} />
          <button type="button" onClick={() => setPanel('stock')} className={quiet} data-testid="open-stock"><Tags className="h-4 w-4" aria-hidden /> Sold out items</button>
          {settings && <button type="button" onClick={() => setPanel('settings')} className={quiet} data-testid="open-ordering-settings"><Settings2 className="h-4 w-4" aria-hidden /> Settings</button>}
        </div>
      </div>

      {/* Without card payments only people who can pay at pickup may order: "Taking orders" alone hid that. */}
      {settings?.ordering_enabled && !nothingToOrder && !settings.paused && !settings.prepaid_available && settings.pay_at_pickup_available && settings.pay_at_pickup_needs && (
        <p className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-200" data-testid="who-can-order">
          Only people who confirmed their {settings.pay_at_pickup_needs === 'phone_or_home' ? 'phone number or home' : 'home'} on Pantopus can order now, and they pay you at pickup.{' '}
          {payoutsHref ? <><Link href={payoutsHref} className="font-semibold underline">Set up card payments</Link> and anybody can order.</> : 'With card payments set up, anybody can order.'}
        </p>
      )}

      {settings && !settings.ordering_enabled && (
        <section className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-violet-200 bg-app-business-bg p-5" data-testid="turn-on-ordering">
          <div className="min-w-0 max-w-xl">
            <h3 className="flex items-center gap-2 font-semibold text-app-text"><Store className="h-5 w-5 text-app-business" aria-hidden /> Take pickup orders from your page</h3>
            <p className="mt-1 text-sm text-app-text-secondary">People add things to a bag on your page and order ahead. They can pay at your counter from day one, or by card once your payments are set up.</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Link href={businessTabHref(businessId, 'catalog')} className="inline-flex h-11 items-center rounded-xl border border-app-border bg-app-surface px-4 text-sm font-semibold text-app-text hover:bg-app-hover">Your catalog</Link>
            {settings.can_edit && <button type="button" onClick={() => setPanel('settings')} className="h-11 rounded-xl bg-violet-600 px-4 text-sm font-bold text-white hover:bg-violet-700">Turn on ordering</button>}
          </div>
        </section>
      )}

      <OrderableNotice settings={settings} canChoose={canEditItems} onChoose={() => setPanel('items')} />

      {offerCards && payoutsHref && (
        <section className="relative rounded-2xl border border-green-200 bg-green-50 p-5 pr-12" data-testid="card-payments-offer">
          <button type="button" aria-label="Not now" onClick={() => setOfferCards(false)} className="absolute right-3 top-3 rounded-lg p-1.5 text-app-text-secondary hover:bg-app-hover"><X className="h-4 w-4" aria-hidden /></button>
          <h3 className="font-semibold text-app-text">You just finished a local order!</h3>
          <p className="mt-1 max-w-2xl text-sm text-app-text">Turn on card and Apple Pay checkout in about 2 minutes: no {settings ? settings.pay_at_pickup_cap_text.replace(/\.00$/, '') : '$50'} limit, and nobody forgets to pick up what they paid for.</p>
          <Link href={payoutsHref} className="mt-3 inline-flex h-10 items-center rounded-lg bg-violet-600 px-4 text-sm font-semibold text-white hover:bg-violet-700">Turn on card payments</Link>
        </section>
      )}

      <div ref={tabs} role="tablist" aria-label="Orders by where they are" className="flex gap-2 overflow-x-auto">
        {views.map((row) => (
          <button key={row.key} type="button" role="tab" aria-selected={shownView === row.key} onClick={() => setView(row.key)} data-testid={`orders-view-${row.key}`}
            className={`h-10 shrink-0 rounded-full border px-4 text-sm font-semibold ${shownView === row.key ? 'border-violet-600 bg-violet-600 text-white' : 'border-app-border bg-app-surface text-app-text hover:bg-app-hover'}`}>
            {row.label}{counts[row.key] ? ` (${counts[row.key]})` : ''}
            {row.key === 'ready' && waiting > 0 && <span className={`ml-1.5 rounded-full px-2 py-0.5 text-xs font-bold ${shownView === 'ready' ? 'bg-white text-violet-700' : 'bg-green-600 text-white'}`} data-testid="ready-in-car">{waiting} in a car</span>}
          </button>
        ))}
      </div>

      {shownView === 'completed' && <DayCount key={businessId} businessId={businessId} />}

      {(list ?? queue).isPending ? (
        <div className="grid gap-4 lg:grid-cols-2" aria-busy="true" aria-label="Loading orders">{[0, 1].map((n) => <div key={n} className="h-56 animate-pulse rounded-2xl bg-app-surface-sunken" />)}</div>
      ) : (list ?? queue).isError && !(list ?? queue).data ? (
        <div className="rounded-2xl border border-app-border bg-app-surface p-8 text-center" role="alert">
          <p className="text-sm text-app-text-secondary">{apiError((list ?? queue).error).message}</p>
          <button type="button" onClick={() => void (list ?? queue).refetch()} className="mt-3 text-sm font-semibold text-violet-700 hover:underline">Try again</button>
        </div>
      ) : shown.length === 0 ? (
        <div className="rounded-2xl border border-app-border bg-app-surface p-10 text-center" data-testid="orders-empty">
          <PackageCheck className="mx-auto mb-2 h-10 w-10 text-app-text-muted" aria-hidden />
          <p className="text-sm font-semibold text-app-text">{empty[0]}</p>
          <p className="mt-1 text-sm text-app-text-secondary">{empty[1]}</p>
          {shownView === 'new' && settings?.ordering_enabled && username && <Link href={`/b/${encodeURIComponent(username)}`} target="_blank" className="mt-3 inline-block text-sm font-semibold text-violet-700 hover:underline">See what customers see</Link>}
        </div>
      ) : (
        <>
          <div className="grid items-stretch gap-4 lg:grid-cols-2">{shown.map(ticket)}</div>
          {list?.hasNextPage && (
            <button type="button" disabled={list.isFetchingNextPage} onClick={() => void list.fetchNextPage()} className="h-11 w-full rounded-xl border border-app-border text-sm font-semibold text-app-text hover:bg-app-hover disabled:opacity-60">{list.isFetchingNextPage ? 'Loading…' : 'Show more'}</button>
          )}
        </>
      )}

      {openOrderId && (
        <Drawer title={linked.data ? `Order ${linked.data.order_number}` : 'Order'} onClose={() => { addresses.current.delete(openOrderId); onOrderClosed?.(); }}>
          {linked.data ? ticket(linked.data)
            : linked.isError ? <p role="alert" className="text-sm text-app-text-secondary">{apiError(linked.error).status === 404 ? 'This order isn’t here any more.' : apiError(linked.error).message}</p>
              : <div className="h-56 animate-pulse rounded-2xl bg-app-surface-sunken" aria-label="Loading the order" />}
        </Drawer>
      )}
      {panel === 'stock' && <QuickStock businessId={businessId} canEdit={canEditItems} onClose={() => setPanel(null)} />}
      {panel === 'items' && <OrderableDrawer businessId={businessId} onClose={() => setPanel(null)} onSettings={(next) => { setChanged(next); refresh(); }} />}
      {panel === 'settings' && settings && (
        <OrderingSettings businessId={businessId} settings={settings} payoutsHref={payoutsHref} onClose={() => setPanel((now) => (now === 'settings' ? null : now))}
          onChanged={(next) => {
            setChanged(next);
            refresh();
            // Just turned on with nothing to order: which items, straight away.
            if (!settings.ordering_enabled && next.ordering_enabled && next.orderable_items === 0 && (next.items_to_turn_on || next.items_needing_choices) && canEditItems) setPanel('items');
          }} />
      )}
      {declining && <DeclineSheet businessId={businessId} order={declining} onClose={() => setDeclining(null)} onStale={refresh} onDone={(order) => { setDeclining(null); onChanged({ order }); }} />}
      {refunding && <RefundSheet businessId={businessId} order={refunding.order} askId={refunding.askId} onStale={refresh} onClose={() => setRefunding(null)} onDone={(order) => { setRefunding(null); onChanged({ order }); }} />}
    </div>
  );
}
