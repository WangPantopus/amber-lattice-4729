'use client';

import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { ShoppingBag } from 'lucide-react';
import { storefrontOrders } from '@pantopus/api';
import type { CatalogItem } from '@pantopus/api';
import type { CommerceSettings } from '@pantopus/api/endpoints/storefrontOrders';
import Drawer from '@/components/storefront/Drawer';
import { apiError } from '@/components/money/money';
import { priceLine } from '@/components/businessMap/format';
import { toast } from '@/components/ui/toast-store';
import { ORDERED_KINDS } from '../shared/catalogItemForm';
import { catalogKey, useBusinessCatalog } from '../shared/useBusinessCatalog';

// Items one change may name (the server's limit).
const MOST_AT_ONCE = 500;
const things = (n: number) => `${n} item${n === 1 ? '' : 's'}`;

/** On the page, one price, and not switched on: the server's own rule (businessCommerce/orderableItems.js). */
const couldBeOrdered = (item: CatalogItem) => item.status === 'active' && item.is_orderable !== true && ORDERED_KINDS.has(item.kind)
  && (item.price_cents ?? 0) >= 50 && !item.price_max_cents;

/** Which items people could order as they are, all ticked; nothing is switched on without the button. */
export function OrderableDrawer({ businessId, onClose, onSettings }: { businessId: string; onClose: () => void; onSettings: (settings: CommerceSettings) => void }) {
  const queryClient = useQueryClient();
  const list = useBusinessCatalog(businessId);
  const [left, setLeft] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const offered = (list.data ?? []).filter(couldBeOrdered);
  const chosen = offered.filter((item) => !left.has(item.id));
  const toggle = (id: string) => setLeft((now) => { const next = new Set(now); if (!next.delete(id)) next.add(id); return next; });
  const save = async () => {
    setBusy(true);
    setProblem(null);
    let updated = 0;
    try {
      for (let i = 0; i < chosen.length; i += MOST_AT_ONCE) {
        const saved = await storefrontOrders.makeItemsOrderable(businessId, chosen.slice(i, i + MOST_AT_ONCE).map((item) => item.id));
        updated += saved.updated;
        onSettings(saved.commerce_settings);
      }
      toast.success(`People can order ${things(updated)} now.`);
      onClose();
    } catch (error) {
      setProblem(apiError(error).message);
      setBusy(false);
    } finally {
      void queryClient.invalidateQueries({ queryKey: catalogKey(businessId) });
    }
  };
  return (
    <Drawer title="What people can order" onClose={onClose} locked={busy} footer={offered.length > 0 && (
      <div>
        {problem && <p role="alert" className="mb-2 text-sm text-red-600">{problem}</p>}
        <button type="button" disabled={busy || chosen.length === 0} onClick={() => void save()} data-testid="make-orderable"
          className="h-12 w-full rounded-xl bg-violet-600 text-sm font-bold text-white hover:bg-violet-700 disabled:opacity-50">
          {busy ? 'Saving…' : chosen.length === 0 ? 'Tick what people can order' : `Let people order ${chosen.length === 1 ? 'this item' : `these ${chosen.length}`}`}
        </button>
      </div>
    )}>
      <p className="mb-3 text-sm text-app-text-secondary">These have one price and are on your page. Leave out what you don’t sell for pickup.</p>
      {list.isPending ? <p className="py-8 text-center text-sm text-app-text-secondary">Loading…</p>
        : list.isError && !list.data ? <p role="alert" className="py-8 text-center text-sm text-app-text-secondary">Your items didn’t load. <button type="button" onClick={() => void list.refetch()} className="font-semibold underline">Try again</button></p>
          : offered.length === 0 ? <p className="py-8 text-center text-sm text-app-text-secondary">Nothing is left to switch on.</p>
            : (
              <ul className="divide-y divide-app-border-subtle" data-testid="orderable-items">
                {offered.map((item) => (
                  <li key={item.id}>
                    <label className="flex cursor-pointer items-center gap-3 py-3">
                      <input type="checkbox" checked={!left.has(item.id)} disabled={busy} onChange={() => toggle(item.id)} className="h-5 w-5 shrink-0 accent-violet-600" />
                      <span className="min-w-0 flex-1 truncate text-sm font-semibold text-app-text">{item.name}</span>
                      <span className="shrink-0 text-sm text-app-text-secondary">{priceLine(item.price_cents, item.price_max_cents, item.price_unit, item.currency)}</span>
                    </label>
                  </li>
                ))}
              </ul>
            )}
    </Drawer>
  );
}

/** While ordering is on: how much of the page can't be ordered, and one tap to choose. Nothing from a server that doesn't say. */
export default function OrderableNotice({ settings, canChoose, onChoose }: { settings: CommerceSettings | null; canChoose: boolean; onChoose: () => void }) {
  if (!settings?.ordering_enabled || settings.orderable_items === undefined) return null;
  const off = settings.items_to_turn_on ?? 0;
  const none = settings.orderable_items === 0;
  if (!none && !off) return null;
  const choose = off > 0 && canChoose && (
    <button type="button" onClick={onChoose} data-testid="choose-orderable"
      className={none ? 'h-11 rounded-xl bg-violet-600 px-4 text-sm font-bold text-white hover:bg-violet-700' : 'font-semibold text-violet-700 hover:underline'}>
      {none ? 'Choose what people can order' : 'Choose'}
    </button>
  );
  if (!none) {
    return (
      <p className="flex flex-wrap items-center gap-x-2 text-sm text-app-text-secondary" data-testid="orderable-notice">
        {things(off)} on your page can’t be ordered yet. {choose}
      </p>
    );
  }
  return (
    <section className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-amber-300 bg-amber-50 p-5" data-testid="orderable-notice">
      <div className="min-w-0 max-w-xl">
        <h3 className="flex items-center gap-2 font-semibold text-amber-900"><ShoppingBag className="h-5 w-5" aria-hidden /> Nothing on your page can be ordered yet</h3>
        <p className="mt-1 text-sm text-amber-900">
          {off > 0 ? `${off === 1 ? '1 item has one price and can' : `${off} items have one price and can`} be ordered as soon as you say so.${canChoose ? '' : ' Ask the owner or an admin to choose.'}`
            : 'People can order products and menu items that have one price of at least $0.50. Add one, or give an item one price.'}
        </p>
      </div>
      {choose}
    </section>
  );
}
