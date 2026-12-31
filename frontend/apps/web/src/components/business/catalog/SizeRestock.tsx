'use client';

import { useId, useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import * as api from '@pantopus/api';
import type { CatalogItem } from '@pantopus/api';
import { toast } from '@/components/ui/toast-store';
import { catalogKey } from '../shared/useBusinessCatalog';

const MOST = 100_000;

/** Counted by size with none left: the item's own switch can't say how many, so it asks here, size by size. */
export const asksBySize = (item: Pick<CatalogItem, 'option_counts' | 'stock_quantity'>) => Boolean(item.option_counts) && item.stock_quantity === 0;

/** "How many are left of each Size": one field each, saved as the item's counts by size. A field left empty stays as it is. */
export default function SizeRestock({ businessId, item, onClose }: { businessId: string; item: Pick<CatalogItem, 'id' | 'name' | 'option_counts'>; onClose: () => void }) {
  const queryClient = useQueryClient();
  const id = useId();
  const [typed, setTyped] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [refused, setRefused] = useState('');
  const counts = item.option_counts;
  if (!counts) return null;
  const rows = counts.options.map((size) => ({ size, text: (typed[size.option_id] ?? '').trim() }));
  const ready = rows.some((row) => row.text) && rows.every((row) => !row.text || (/^\d{1,6}$/.test(row.text) && Number(row.text) <= MOST));

  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (!ready) return;
    setSaving(true);
    setRefused('');
    try {
      const { item: saved } = await api.businesses.updateCatalogItem(businessId, item.id, {
        option_counts: { group_id: counts.group_id, counts: rows.map(({ size, text }) => ({ option_id: size.option_id, left: text ? Number(text) : size.left, seen: size.left })) },
      });
      queryClient.setQueryData<CatalogItem[]>(catalogKey(businessId), (now) => now?.map((row) => (row.id === item.id
        ? { ...row, in_stock: saved.in_stock, track_inventory: saved.track_inventory, stock_quantity: saved.stock_quantity, option_counts: saved.option_counts, modifiers: saved.modifiers } : row)));
      toast.success(saved.in_stock === false ? `${item.name} is still sold out.` : `${item.name} is back in stock.`);
      onClose();
    } catch (error) {
      setRefused(error instanceof Error ? error.message : 'That didn’t go through. Please try again.');
      void queryClient.invalidateQueries({ queryKey: catalogKey(businessId) });
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={save} aria-labelledby={`${id}-asks`} className="mt-2 rounded-xl border border-app-border bg-app-surface p-3" data-testid={`size-restock-${item.id}`}>
      <p id={`${id}-asks`} className="text-sm font-semibold text-app-text">How many are left of each {counts.group_name || 'one'}</p>
      <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-3">
        {rows.map(({ size }, at) => (
          <label key={size.option_id} className="block text-xs font-medium text-app-text">
            {size.name}
            <input type="number" inputMode="numeric" min={0} max={MOST} step={1} autoFocus={at === 0} placeholder={String(size.left)} value={typed[size.option_id] ?? ''}
              onChange={(e) => setTyped((now) => ({ ...now, [size.option_id]: e.target.value }))}
              className="mt-1 h-11 w-full rounded-lg border border-app-border bg-app-surface px-3 text-base text-app-text focus:border-violet-500 focus:ring-2 focus:ring-violet-500 sm:text-sm" />
          </label>
        ))}
      </div>
      {refused && <p role="alert" className="mt-2 text-sm font-medium text-red-700">{refused}</p>}
      <div className="mt-2 flex gap-2">
        <button type="submit" disabled={!ready || saving} className="min-h-11 rounded-lg bg-violet-600 px-4 text-sm font-semibold text-white hover:bg-violet-700 disabled:opacity-50">{saving ? 'Saving…' : 'Save'}</button>
        <button type="button" onClick={onClose} className="min-h-11 rounded-lg px-3 text-sm font-semibold text-app-text-secondary hover:underline">Cancel</button>
      </div>
    </form>
  );
}
