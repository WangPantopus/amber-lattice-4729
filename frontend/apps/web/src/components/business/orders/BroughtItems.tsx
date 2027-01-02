'use client';

import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { storefrontOrders } from '@pantopus/api';
import type { CatalogItem } from '@pantopus/api';
import type { DeliverySettings, ShippingSettings } from '@pantopus/api/endpoints/storefrontOrders';
import Drawer from '@/components/storefront/Drawer';
import { apiError, formatCents, parseDollars } from '@/components/money/money';
import { priceLine } from '@/components/businessMap/format';
import { toast } from '@/components/ui/toast-store';
import { catalogKey, useBusinessCatalog } from '../shared/useBusinessCatalog';

// Items one change may name (the server's limit).
const MOST_AT_ONCE = 500;
type Counted = DeliverySettings['items'] | ShippingSettings['items'] | null;
const WORDS = {
  local_delivery: { title: 'Items you bring', all: 'brought', about: 'Tick what you or your staff can bring to somebody. Everything else is for pickup only. An order with something you don’t bring can’t be delivered.' },
  shipping: { title: 'Items you ship', all: 'shipped', about: 'Tick what you can send in a parcel. Fresh food and anything that breaks or spoils on the way stays out. An order with something you don’t ship can’t be shipped.' },
};

/** Which of the items people can order the shop brings itself, or ships; and what a big one costs more to ship. The rest can only be picked up. */
export default function BroughtItems({ businessId, way = 'local_delivery', mayPrice = false, onClose, onSaved }: { businessId: string; way?: 'local_delivery' | 'shipping'; /** May say what a big item costs more. */ mayPrice?: boolean; onClose: () => void; onSaved: (items: Counted) => void }) {
  const isBrought = (item: CatalogItem) => item.fulfillment_modes?.includes(way) === true;
  const words = WORDS[way];
  const queryClient = useQueryClient();
  const list = useBusinessCatalog(businessId);
  // Only what was tapped here: an item somebody else changed meanwhile isn't put back.
  const [tapped, setTapped] = useState<Map<string, boolean>>(new Map());
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const items = (list.data ?? []).filter((item) => item.status === 'active' && item.is_orderable === true);
  const ticked = (item: CatalogItem) => tapped.get(item.id) ?? isBrought(item);
  const every = items.length > 0 && items.every(ticked);
  const changed = items.filter((item) => ticked(item) !== isBrought(item));
  // What a big item costs more, as it is typed here.
  const [more, setMore] = useState<Map<string, string>>(new Map());
  const moreOf = (item: CatalogItem) => more.get(item.id) ?? (item.big_item_cents ? formatCents(item.big_item_cents) : '');
  /** Null: nothing more. Undefined: what is typed is no such amount. */
  const centsOf = (item: CatalogItem) => { const typed = moreOf(item).trim(); if (!typed) return null; const cents = parseDollars(typed); return cents === 0 ? null : cents && cents <= 1000000 ? cents : undefined; };
  const priced = items.filter((item) => more.has(item.id) && ticked(item) && centsOf(item) !== (item.big_item_cents ?? null));
  const tick = (which: CatalogItem[], on: boolean) => setTapped((now) => { const next = new Map(now); for (const item of which) next.set(item.id, on); return next; });

  const save = async () => {
    const wrong = priced.find((item) => centsOf(item) === undefined);
    if (wrong) { setProblem(`Enter $0.01 to $10,000.00 for ${wrong.name}, or leave it empty.`); return; }
    setBusy(true);
    setProblem(null);
    try {
      let now: Counted = null;
      for (let i = 0; i < changed.length; i += MOST_AT_ONCE) {
        const some = changed.slice(i, i + MOST_AT_ONCE);
        now = (await (way === 'shipping' ? storefrontOrders.chooseShippedItems : storefrontOrders.chooseBroughtItems)(businessId, { add: some.filter(ticked).map((item) => item.id), remove: some.filter((item) => !ticked(item)).map((item) => item.id) })).items;
      }
      for (const item of priced) await storefrontOrders.setBigItem(businessId, item.id, centsOf(item) ?? null);
      if (changed.length) onSaved(now);
      toast.success('Saved.');
      onClose();
    } catch (error) {
      setProblem(apiError(error).message);
      setBusy(false);
    } finally {
      void queryClient.invalidateQueries({ queryKey: catalogKey(businessId) });
    }
  };

  return (
    <Drawer title={words.title} onClose={onClose} locked={busy} footer={items.length > 0 && (
      <div>
        {problem && <p role="alert" className="mb-2 text-sm text-red-600">{problem}</p>}
        <button type="button" disabled={busy || (changed.length === 0 && priced.length === 0)} onClick={() => void save()} data-testid="save-brought"
          className="h-12 w-full rounded-xl bg-violet-600 text-sm font-bold text-white hover:bg-violet-700 disabled:opacity-50">{busy ? 'Saving…' : 'Save'}</button>
      </div>
    )}>
      <p className="mb-3 text-sm text-app-text-secondary">{words.about}{way === 'shipping' && mayPrice ? ' What a big item costs more is always charged, also when shipping is free.' : ''}</p>
      {list.isPending ? <p className="py-8 text-center text-sm text-app-text-secondary">Loading…</p>
        : list.isError && !list.data ? <p role="alert" className="py-8 text-center text-sm text-app-text-secondary">Your items didn’t load. <button type="button" onClick={() => void list.refetch()} className="font-semibold text-violet-700 hover:underline">Try again</button></p>
          : items.length === 0 ? <p className="py-8 text-center text-sm text-app-text-secondary">Nothing on your page can be ordered yet. Choose what people can order in Orders first.</p>
            : (
              <>
                {items.length > 1 && (
                  <button type="button" disabled={busy} onClick={() => tick(items, !every)} data-testid="tick-all-brought" className="mb-1 min-h-11 text-sm font-semibold text-violet-700 hover:underline disabled:opacity-50 dark:text-violet-300">{every ? 'Untick all' : `Tick all ${items.length}`}</button>
                )}
                <ul className="divide-y divide-app-border-subtle" data-testid="brought-items">
                  {items.map((item) => (
                    <li key={item.id}>
                      <label className="flex min-h-11 cursor-pointer items-center gap-3 py-3">
                        <input type="checkbox" checked={ticked(item)} disabled={busy} onChange={(event) => tick([item], event.target.checked)} className="h-5 w-5 shrink-0 accent-violet-600" />
                        <span className="min-w-0 flex-1 text-sm font-semibold text-app-text">{item.name}</span>
                        <span className="shrink-0 text-sm text-app-text-secondary">{priceLine(item.price_cents, item.price_max_cents, item.price_unit, item.currency)}</span>
                      </label>
                      {way === 'shipping' && ticked(item) && (mayPrice || item.big_item_cents) && (
                        <label className="flex flex-wrap items-center gap-x-3 gap-y-1 pb-3 pl-8 text-sm text-app-text-secondary">
                          <span className="min-w-0 flex-1 basis-40">Big item: costs more to ship</span>
                          <input inputMode="decimal" placeholder="Nothing more" value={moreOf(item)} disabled={busy || !mayPrice} aria-label={`What ${item.name} costs more to ship`} data-testid="big-item"
                            onChange={(event) => { const { value } = event.target; setProblem(null); setMore((was) => new Map(was).set(item.id, value)); }}
                            onBlur={() => { const cents = centsOf(item); if (cents && more.has(item.id)) setMore((was) => new Map(was).set(item.id, formatCents(cents))); }}
                            className="h-11 w-36 rounded-xl border border-app-border bg-app-surface px-3 text-base text-app-text disabled:opacity-60 sm:text-sm" />
                        </label>
                      )}
                    </li>
                  ))}
                </ul>
              </>
            )}
    </Drawer>
  );
}
