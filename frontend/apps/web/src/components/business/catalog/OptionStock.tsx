'use client';

import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import * as api from '@pantopus/api';
import type { CatalogItem } from '@pantopus/api';
import { toast } from '@/components/ui/toast-store';
import { catalogKey } from '../shared/useBusinessCatalog';

/** One size or extra sold out while the rest is still for sale: a line that says which, and opens to a tap for each. Nothing for an item without options. */
export default function OptionStock({ businessId, item }: { businessId: string; item: Pick<CatalogItem, 'id' | 'name' | 'modifiers'> }) {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState<string | null>(null);
  const groups = item.modifiers ?? [];
  if (!groups.length) return null;
  const out = groups.flatMap((group) => group.options).filter((option) => option.sold_out).map((option) => option.name);

  const mark = async (groupId: string, option: { id: string; name: string }, inStock: boolean) => {
    setSaving(`${groupId}:${option.id}`);
    try {
      const { item: saved } = await api.storefrontOrders.setItemStock(businessId, item.id, { in_stock: inStock, option: { group_id: groupId, option_id: option.id } });
      queryClient.setQueryData<CatalogItem[]>(catalogKey(businessId), (now) => now?.map((row) => (row.id === item.id ? { ...row, modifiers: saved.modifiers, in_stock: saved.in_stock } : row)));
      toast.success(inStock ? `${item.name}: ${option.name} is back.` : `${item.name}: ${option.name} is marked sold out.`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'That didn’t go through. Please try again.');
    } finally {
      setSaving(null);
    }
  };

  return (
    <div className="mt-1" data-testid={`option-stock-${item.id}`}>
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} aria-label={`Which options of ${item.name} are sold out`} className="min-h-9 text-left text-xs font-semibold text-violet-600 hover:underline">
        {out.length ? <span className="text-red-700">{`Sold out: ${out.join(', ')}`}</span> : 'One option sold out?'} <span aria-hidden>{open ? '▴' : '▾'}</span>
      </button>
      {open && groups.map((group) => (
        <div key={group.id} role="group" aria-label={group.name} className="mt-1">
          <p className="text-xs text-app-text-secondary">{group.name}</p>
          <div className="mt-1 flex flex-wrap gap-2">
            {group.options.map((option) => (
              <button key={option.id} type="button" role="switch" aria-checked={!option.sold_out} aria-label={`${option.name} in stock`} disabled={saving !== null} onClick={() => void mark(group.id, option, Boolean(option.sold_out))}
                className={`inline-flex min-h-11 items-center gap-1.5 rounded-lg border px-3 text-xs font-semibold disabled:opacity-60 ${option.sold_out ? 'border-red-200 bg-red-50 text-red-700 hover:bg-red-100' : 'border-app-border text-app-text hover:bg-app-hover'}`}>
                <span aria-hidden className={`h-2 w-2 rounded-full ${option.sold_out ? 'bg-red-600' : 'bg-green-600'}`} />
                {option.name}{option.sold_out ? ' · sold out' : ''}
              </button>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
