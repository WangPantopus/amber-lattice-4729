'use client';

import { useState } from 'react';
import Drawer from '@/components/storefront/Drawer';
import { priceLine } from '@/components/businessMap/format';
import { matchesTyped } from '@/lib/searchText';
import OptionStock from '../catalog/OptionStock';
import SizeRestock, { asksBySize } from '../catalog/SizeRestock';
import StockSwitch, { SyncedPill } from '../shared/StockSwitch';
import { useBusinessCatalog, useStockSwitch } from '../shared/useBusinessCatalog';

/** What is sold out, from the counter: one tap takes an item off sale on the page, the map and any live Moment. */
export default function QuickStock({ businessId, canEdit, onClose }: {
  businessId: string;
  /** May change items (catalog.edit): only then can a count be given for every size at once. */
  canEdit: boolean;
  onClose: () => void;
}) {
  const list = useBusinessCatalog(businessId);
  const stock = useStockSwitch(businessId);
  const [words, setWords] = useState('');
  // The item whose sizes are being asked for.
  const [asking, setAsking] = useState<string | null>(null);
  // For someone who may not change items: the item whose sizes are opened one by one instead, and how often that was asked.
  const [oneByOne, setOneByOne] = useState<{ id: string; times: number } | null>(null);
  const sold = (list.data ?? []).filter((item) => item.is_orderable);
  const shown = sold.filter((item) => matchesTyped(words, item.name))
    // What is out comes first: it is what gets put back.
    .sort((a, b) => Number(a.in_stock !== false) - Number(b.in_stock !== false) || a.sort_order - b.sort_order);
  return (
    <Drawer title="In stock or sold out" onClose={onClose}>
      <p className="mb-3 text-sm text-app-text-secondary">A tap changes it on your page, on the map and on any live Moment within seconds.</p>
      {sold.length > 8 && (
        <input autoCorrect="off" type="search" value={words} onChange={(e) => setWords(e.target.value)} placeholder="Find an item" aria-label="Find an item"
          className="mb-2 h-11 w-full rounded-xl border border-app-border bg-app-surface px-3 text-base text-app-text sm:text-sm" />
      )}
      {list.isPending ? <p className="py-8 text-center text-sm text-app-text-secondary">Loading…</p>
        : list.isError && !list.data ? <p role="alert" className="py-8 text-center text-sm text-app-text-secondary">Your items didn’t load. <button type="button" onClick={() => void list.refetch()} className="font-semibold underline">Try again</button></p>
          : sold.length === 0 ? <p className="py-8 text-center text-sm text-app-text-secondary">Nothing in your catalog can be ordered yet.</p>
            : (
              <ul className="divide-y divide-app-border-subtle" data-testid="quick-stock">
                {shown.length === 0 && <li className="py-6 text-center text-sm text-app-text-secondary">No item by that name. Try another word.</li>}
                {shown.map((item) => (
                  <li key={item.id} className="py-3">
                    {/* The switch stays on the item's own line, whatever its options open under it. */}
                    <div className="flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold text-app-text">{item.name}</p>
                        <p className="flex items-center gap-2 text-xs text-app-text-secondary">{priceLine(item.price_cents, item.price_max_cents, item.price_unit, item.currency)} <SyncedPill item={item} /></p>
                      </div>
                      <StockSwitch item={item} busy={stock.saving === item.id} onToggle={(inStock) => {
                        if (!inStock || !asksBySize(item)) void stock.toggle(item, inStock);
                        else if (canEdit) setAsking(item.id);
                        else setOneByOne((now) => ({ id: item.id, times: (now?.times ?? 0) + 1 }));
                      }} />
                    </div>
                    <OptionStock businessId={businessId} item={item} request={oneByOne?.id === item.id ? oneByOne.times : 0} />
                    {asking === item.id && <SizeRestock businessId={businessId} item={item} onClose={() => setAsking(null)} />}
                  </li>
                ))}
              </ul>
            )}
    </Drawer>
  );
}
