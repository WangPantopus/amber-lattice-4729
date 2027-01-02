'use client';

import { useState } from 'react';
import { Copy, ExternalLink, Package } from 'lucide-react';
import { storefrontOrders } from '@pantopus/api';
import type { BuyerOrder } from '@pantopus/api/endpoints/storefrontOrders';
import { confirmStore } from '@/components/ui/confirm-store';
import { toast } from '@/components/ui/toast-store';
import { asMyself } from './asMyself';
import { orderProblem } from './storeWords';

const day = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' }) : null);

/** Where a shipped order is, in a sentence. When it arrives isn't known, and isn't said. */
export function shippingSaid(order: BuyerOrder): string | null {
  const shipping = order.shipping!;
  const shop = order.business.name;
  if (shipping.is_called_off) return null;
  if (order.status === 'completed') return day(shipping.delivered_at) ? `It arrived ${day(shipping.delivered_at)}.` : null;
  if (shipping.state === 'out') return [`${shop} shipped it${day(shipping.shipped_at) ? ` ${day(shipping.shipped_at)}` : ''}.`, shipping.carrier_name && shipping.carrier !== 'other' ? `${shipping.carrier_name} has it.` : null].filter(Boolean).join(' ');
  if (shipping.state === 'here' && order.status !== 'placed' && !shipping.line) return [shipping.leaves_by_text && `${shipping.leaves_by_text}.`, 'You’ll hear when it ships.'].filter(Boolean).join(' ');
  return null;
}

/** The parcel: who carries it, its number and the carrier's own page for it; and, for whoever ordered it, whether it arrived. */
export default function ShippingCard({ order, guest, onOrder, onStale, onHelp }: {
  order: BuyerOrder;
  guest: { token: string; proof?: string } | null;
  onOrder: (order: BuyerOrder) => void;
  onStale: () => void;
  /** Opens what can be done when something is wrong with it; only with an account. */
  onHelp?: () => void;
}) {
  const shipping = order.shipping!;
  const [busy, setBusy] = useState(false);
  const over = ['declined', 'expired', 'cancelled'].includes(order.status);
  const shown = !over && Boolean(shipping.shipped_at);
  if (!shown && !shipping.can_confirm) return null;
  const known = shipping.carrier_name && shipping.carrier !== 'other' ? shipping.carrier_name : null;
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(shipping.tracking_number!);
      toast.success('Tracking number copied.');
    } catch {
      toast.error('Your browser didn’t copy it. Select the number and copy it.');
    }
  };
  const arrived = async () => {
    if (busy || !(await confirmStore.open({ title: 'Did everything arrive?', description: `${order.business.name} is paid 48 hours after this.`, confirmLabel: 'Yes, it arrived', cancelLabel: 'Not yet' }))) return;
    setBusy(true);
    try {
      onOrder((await asMyself(() => storefrontOrders.confirmArrived(order.id, guest?.token, guest?.proof))).order);
      toast.success('Thanks. Your order is finished.');
    } catch (error) {
      const problem = orderProblem(error);
      // It came back, or somebody called it off, a moment ago: the page shows how it stands.
      if (problem.status === 409) toast.info(problem.text); else toast.error(problem.text);
      onStale();
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="rounded-2xl border border-app-border bg-app-surface p-5" data-testid="shipping-card">
      {shown && (
        <div className="flex items-start gap-3">
          <Package className="mt-0.5 h-5 w-5 shrink-0 text-app-business" aria-hidden />
          <div className="min-w-0 flex-1">
            <h2 className="text-xs font-semibold text-app-text-secondary">{known ? `${known} tracking number` : 'Tracking number'}</h2>
            {shipping.tracking_number ? <p className="break-all font-semibold tabular-nums text-app-text" data-testid="tracking-number">{shipping.tracking_number}</p>
              : <p className="text-sm text-app-text" data-testid="no-tracking">{order.business.name} didn’t add one. Ask them if it takes too long.</p>}
          </div>
        </div>
      )}
      {shown && shipping.tracking_number && (
        <div className="mt-3 flex flex-wrap gap-2">
          {shipping.tracking_url && <a href={shipping.tracking_url} target="_blank" rel="noopener noreferrer" data-testid="track-parcel" className="inline-flex h-11 items-center gap-2 rounded-xl border border-app-border px-4 text-sm font-semibold text-app-text hover:bg-app-hover"><ExternalLink className="h-4 w-4" aria-hidden /> Track {known ? `on ${known}` : 'it'}<span className="sr-only"> (opens a new tab)</span></a>}
          <button type="button" onClick={() => void copy()} className="inline-flex h-11 items-center gap-2 rounded-xl border border-app-border px-4 text-sm font-semibold text-app-text hover:bg-app-hover"><Copy className="h-4 w-4" aria-hidden /> Copy number</button>
        </div>
      )}
      {shipping.can_confirm && (
        <div className={shown ? 'mt-4 border-t border-app-border-subtle pt-4' : ''}>
          <h2 className="font-semibold text-app-text">Did it arrive?</h2>
          <div className="mt-2 flex flex-wrap gap-2">
            <button type="button" disabled={busy} onClick={() => void arrived()} data-testid="parcel-arrived" className="inline-flex h-11 items-center rounded-xl bg-violet-600 px-4 text-sm font-bold text-white hover:bg-violet-700 disabled:opacity-50">{busy ? 'One moment…' : 'Yes, it arrived'}</button>
            {onHelp && <button type="button" disabled={busy} onClick={onHelp} data-testid="parcel-missing" className="inline-flex h-11 items-center rounded-xl border border-app-border px-4 text-sm font-semibold text-app-text hover:bg-app-hover disabled:opacity-50">It didn’t arrive</button>}
          </div>
        </div>
      )}
    </section>
  );
}
