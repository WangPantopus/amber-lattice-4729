import { useState } from 'react';
import { ArrowDown, ArrowDownToLine, ArrowUp, ArrowUpToLine } from 'lucide-react';
import * as api from '@pantopus/api';
import type { CatalogCategory } from '@pantopus/api';
import { toast } from '@/components/ui/toast-store';
import type { ItemRow } from './ItemList';

const STEP = 'rounded-lg border border-app p-2 text-app-strong hover:bg-surface-raised disabled:opacity-30';
const QUIET = 'px-3 py-1.5 rounded-lg border border-app-strong text-sm font-medium text-app-strong hover:bg-surface-raised transition disabled:opacity-50';

/** Putting the items in the order customers see them: a step at a time, straight to an end, or all at once by name or category. */
export default function ItemOrder({ businessId, items, categories, onClose, onSaved }: {
  businessId: string;
  items: ItemRow[];
  categories: CatalogCategory[];
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const [order, setOrder] = useState(items);
  const [saving, setSaving] = useState(false);

  const move = (from: number, to: number) => setOrder((now) => {
    if (to < 0 || to >= now.length) return now;
    const next = [...now];
    next.splice(to, 0, ...next.splice(from, 1));
    return next;
  });
  const place = new Map(categories.map((category, index) => [category.id, index]));
  // The same sort keeps what is equal in the order it was, so items stay as they were inside their category.
  const byCategory = () => setOrder((now) => [...now].sort((a, b) => (place.get(a.category_id ?? '') ?? Infinity) - (place.get(b.category_id ?? '') ?? Infinity) || 0));
  const byName = () => setOrder((now) => [...now].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' })));

  const save = async () => {
    if (order.every((item, index) => items[index]?.id === item.id)) { onClose(); return; }
    setSaving(true);
    try {
      await api.businesses.reorderCatalogItems(businessId, order.map((item, index) => ({ id: item.id, sort_order: index + 1 })));
      await onSaved();
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'Failed to save the order');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-3" data-testid="catalog-order">
      <div className="sticky top-0 z-10 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-app bg-surface p-3">
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={byName} disabled={saving} className={QUIET}>Sort A to Z</button>
          {categories.length > 1 && <button type="button" onClick={byCategory} disabled={saving} className={QUIET}>Group by category</button>}
        </div>
        <div className="flex gap-2">
          <button type="button" onClick={onClose} disabled={saving} className={QUIET}>Cancel</button>
          <button type="button" onClick={() => void save()} disabled={saving} className="px-3 py-1.5 rounded-lg bg-violet-600 text-white text-sm font-semibold hover:bg-violet-700 transition disabled:opacity-50">{saving ? 'Saving…' : 'Done'}</button>
        </div>
      </div>
      <ol className="rounded-xl border border-app bg-surface divide-y divide-app">
        {order.map((item, index) => (
          <li key={item.id} className="flex items-center justify-between gap-3 p-3">
            <span className="min-w-0 flex-1 text-sm text-app"><span className="mr-2 text-xs tabular-nums text-app-muted">{index + 1}</span>{item.name}</span>
            <span className="flex shrink-0 items-center gap-1">
              <button type="button" onClick={() => move(index, 0)} disabled={saving || index === 0} aria-label={`Move ${item.name} to the top`} className={STEP}><ArrowUpToLine className="h-4 w-4" aria-hidden /></button>
              <button type="button" onClick={() => move(index, index - 1)} disabled={saving || index === 0} aria-label={`Move ${item.name} up`} className={STEP}><ArrowUp className="h-4 w-4" aria-hidden /></button>
              <button type="button" onClick={() => move(index, index + 1)} disabled={saving || index === order.length - 1} aria-label={`Move ${item.name} down`} className={STEP}><ArrowDown className="h-4 w-4" aria-hidden /></button>
              <button type="button" onClick={() => move(index, order.length - 1)} disabled={saving || index === order.length - 1} aria-label={`Move ${item.name} to the end`} className={STEP}><ArrowDownToLine className="h-4 w-4" aria-hidden /></button>
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
}
