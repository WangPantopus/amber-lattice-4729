'use client';

import { useEffect, useRef, useState } from 'react';
import { ChevronDown, Printer } from 'lucide-react';
import type { QueueOrder } from '@pantopus/api/endpoints/storefrontOrders';
import { leftOf } from './DeliverySteps';
import { plural } from '@/components/business/insights/insightsFormat';
import { clockTime } from '@/components/storefront/storeWords';
import { toast } from '@/components/ui/toast-store';

// Accepted and not handed over yet. A new order isn't on the paper: it may still be declined.
const TO_HAND_OVER = new Set(['accepted', 'preparing', 'ready']);
/** One that has left the shop, or is being cancelled, isn't there to pack. */
const isGone = (order: QueueOrder) => { const sent = order.delivery ?? order.shipping; return ['out', 'lost'].includes(sent?.state ?? '') || sent?.is_called_off === true; };

interface Day { label: string; orders: { order: QueueOrder; time: string }[] }

/** "Sat, Jan 2" at the business, as the server writes a pickup day. */
const dayOf = (at: number, timeZone?: string | null) => new Date(at).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', ...(timeZone ? { timeZone } : {}) });

/** The orders to hand over, by pickup day and time. One for now belongs to today. */
export function pickupDays(orders: QueueOrder[], now: number): Day[] {
  const rows = orders.filter((order) => TO_HAND_OVER.has(order.status) && !isGone(order)).map((order) => {
    // "Sat, Jan 2 · 9:00 AM – 10:00 AM", the business's own day and time.
    const [day, time] = (order.scheduled_pickup_text ?? '').split(' · ');
    const at = Date.parse(order.scheduled_for_at ?? order.ready_by_at ?? order.placed_at ?? '') || now;
    return { order, at, label: time ? day : dayOf(now, order.pickup_timezone), time: time ?? (order.status === 'ready' ? (order.delivery || order.shipping ? 'Packed' : 'Ready now') : order.shipping?.leaves_by_text ?? `By ${clockTime(order.ready_by_at, new Date(now)) ?? 'now'}`) };
  }).sort((a, b) => a.at - b.at);
  const days = new Map<string, Day>();
  for (const { order, label, time } of rows) {
    if (!days.has(label)) days.set(label, { label, orders: [] });
    days.get(label)!.orders.push({ order, time });
  }
  return [...days.values()];
}

/** "Paid", or what is to be paid at the counter. */
const moneyOf = (order: QueueOrder) => (order.payment_mode === 'pay_at_pickup' && order.payment_state === 'due_at_pickup' ? `To pay: ${order.total_text}` : order.payment_state_text || 'Paid');

const STYLE = `
  @page { margin: 14mm; }
  body { font: 14px/1.4 system-ui, sans-serif; color: #000; margin: 24px; }
  h1 { font-size: 20px; margin: 0; }
  .count { margin: 2px 0 14px; }
  table { width: 100%; border-collapse: collapse; }
  thead { display: table-header-group; }
  th { text-align: left; font-size: 12px; border-bottom: 2px solid #000; padding: 4px 10px 4px 0; }
  td { vertical-align: top; border-bottom: 1px solid #999; padding: 9px 10px 9px 0; }
  tr { break-inside: avoid; }
  .box { width: 14px; height: 14px; border: 1.5px solid #000; margin-top: 3px; }
  .number { font-weight: 700; font-size: 17px; white-space: nowrap; }
  .small { font-size: 12px; }
  .pay { font-weight: 700; }
`;

/** One sheet for a pickup day, in a window of its own. The words come from people: they are set as text, never as markup. */
function printDay(day: Day): boolean {
  const sheet = window.open('', '_blank', 'width=840,height=900');
  if (!sheet) return false;
  const page = sheet.document;
  page.write('<!doctype html><meta charset="utf-8"><title></title><body></body>');
  page.close();
  const add = (to: Element, tag: string, text = '', name = '') => {
    const made = page.createElement(tag);
    if (text) made.textContent = text;
    if (name) made.className = name;
    to.append(made);
    return made;
  };
  add(page.head, 'style', STYLE);
  // With one to deliver among them, they aren't all picked up.
  const heading = day.orders.some(({ order }) => order.delivery || order.shipping) ? 'Orders' : 'Pickup orders';
  page.title = `${heading}, ${day.label}`;
  add(page.body, 'h1', `${heading} · ${day.label}`);
  add(page.body, 'p', plural(day.orders.length, 'order', 'orders'), 'count');
  const table = add(page.body, 'table');
  const head = add(add(table, 'thead'), 'tr');
  for (const words of ['', 'Order', 'What', 'When', 'Payment']) add(head, 'th', words);
  const rows = add(table, 'tbody');
  for (const { order, time } of day.orders) {
    const row = add(rows, 'tr');
    add(add(row, 'td'), 'div', '', 'box');
    const who = add(row, 'td');
    add(who, 'div', order.order_number, 'number');
    add(who, 'div', order.customer.first_name || 'Guest');
    const what = add(row, 'td');
    for (const line of order.items.filter(({ id }) => leftOf(order, id) > 0)) {
      add(what, 'div', `${leftOf(order, line.id)} × ${line.name}${line.modifiers_summary ? `, ${line.modifiers_summary}` : ''}`);
      if (line.item_note) add(what, 'div', `Note: ${line.item_note}`, 'small');
    }
    if (order.customer_note) add(what, 'div', `Note for the order: ${order.customer_note}`, 'small');
    const when = add(row, 'td', time);
    if (order.delivery) add(when, 'div', 'To deliver', 'pay');
    if (order.shipping) add(when, 'div', 'To ship', 'pay');
    if (order.pickup_place) add(when, 'div', order.pickup_place, 'small');
    if (order.car_side) add(when, 'div', 'To the car', 'small');
    add(row, 'td', moneyOf(order), 'pay');
  }
  sheet.focus();
  sheet.print();
  return true;
}

/** "Print": a pickup day's orders on paper, for the counter. Not there while nothing is to be handed over. */
export default function PrintOrders({ orders, now, waiting }: {
  orders: QueueOrder[];
  /** The server's clock. */
  now: number;
  /** New orders nobody has answered yet: they aren't on the paper. */
  waiting: number;
}) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return undefined;
    const away = (event: MouseEvent) => { if (!box.current?.contains(event.target as Node)) setOpen(false); };
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', away);
    document.addEventListener('keydown', key);
    return () => { document.removeEventListener('mousedown', away); document.removeEventListener('keydown', key); };
  }, [open]);
  const days = pickupDays(orders, now);
  if (!days.length) return null;
  const print = (day: Day) => {
    setOpen(false);
    if (!printDay(day)) toast.error('Your browser stopped the page to print. Allow pop-ups for Pantopus and try again.');
  };
  return (
    <div ref={box} className="relative">
      <button type="button" onClick={() => setOpen(!open)} aria-haspopup="menu" aria-expanded={open} data-testid="print-orders"
        className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-app-border-strong px-3 text-sm font-medium text-app-text hover:bg-app-hover">
        <Printer className="h-4 w-4" aria-hidden /> Print <ChevronDown className="h-4 w-4" aria-hidden />
      </button>
      {open && (
        <div role="menu" aria-label="Print the orders of" className="absolute right-0 z-20 mt-1 max-h-80 w-64 max-w-[calc(100vw-2rem)] overflow-y-auto rounded-xl border border-app-border bg-app-surface p-1 shadow-lg">
          {days.map((day) => (
            <button key={day.label} type="button" role="menuitem" onClick={() => print(day)} className="flex min-h-10 w-full items-center justify-between gap-3 rounded-lg px-3 py-2 text-left text-sm text-app-text hover:bg-app-hover">
              <span>{day.label}</span><span className="text-app-text-secondary">{plural(day.orders.length, 'order', 'orders')}</span>
            </button>
          ))}
          {waiting > 0 && <p className="px-3 py-2 text-xs text-app-text-secondary">New orders are printed once you accept them.</p>}
        </div>
      )}
    </div>
  );
}
