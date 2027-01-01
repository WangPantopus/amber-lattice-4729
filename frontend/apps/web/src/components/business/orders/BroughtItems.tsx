'use client';

import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { storefrontOrders } from '@pantopus/api';
import type { CatalogItem } from '@pantopus/api';
import type { DeliverySettings } from '@pantopus/api/endpoints/storefrontOrders';
import Drawer from '@/components/storefront/Drawer';
import { apiError } from '@/components/money/money';
import { priceLine } from '@/components/businessMap/format';
import { toast } from '@/components/ui/toast-store';
import { catalogKey, useBusinessCatalog } from '../shared/useBusinessCatalog';

// Items one change may name (the server's limit).
const MOST_AT_ONCE = 500;
const isBrought = (item: CatalogItem) => item.fulfillment_modes?.includes('local_delivery') === true;

/** Which of the items people can order the shop brings itself. The rest can only be picked up. */
export default function BroughtItems({ businessId, onClose, onSaved }: { businessId: string; onClose: () => void; onSaved: (items: DeliverySettings['items'] | null) => void }) {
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
  const tick = (which: CatalogItem[], on: boolean) => setTapped((now) => { const next = new Map(now); for (const item of which) next.set(item.id, on); return next; });

  const save = async () => {
    setBusy(true);
    setProblem(null);
    try {
      let now: DeliverySettings['items'] | null = null;
      for (let i = 0; i < changed.length; i += MOST_AT_ONCE) {
        const some = changed.slice(i, i + MOST_AT_ONCE);
        now = (await storefrontOrders.chooseBroughtItems(businessId, { add: some.filter(ticked).map((item) => item.id), remove: some.filter((item) => !ticked(item)).map((item) => item.id) })).items;
      }
      onSaved(now);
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
    <Drawer title="Items you bring" onClose={onClose} locked={busy} footer={items.length > 0 && (
      <div>
        {problem && <p role="alert" className="mb-2 text-sm text-red-600">{problem}</p>}
        <button type="button" disabled={busy || changed.length === 0} onClick={() => void save()} data-testid="save-brought"
          className="h-12 w-full rounded-xl bg-violet-600 text-sm font-bold text-white hover:bg-violet-700 disabled:opacity-50">{busy ? 'Saving…' : 'Save'}</button>
      </div>
    )}>
      <p className="mb-3 text-sm text-app-text-secondary">Tick what you or your staff can bring to somebody. Everything else is for pickup only. An order with something you don’t bring can’t be delivered.</p>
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
                    </li>
                  ))}
                </ul>
              </>
            )}
    </Drawer>
  );
}
