'use client';

import { useId, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import * as api from '@pantopus/api';
import type { CatalogItem } from '@pantopus/api';
import { toast } from '@/components/ui/toast-store';
import { catalogKey } from '../shared/useBusinessCatalog';

const MOST = 100_000;

/** One size or extra sold out while the rest is still for sale: a line that says which, and opens to a tap for each. Nothing for an item without options. */
export default function OptionStock({ businessId, item, request = 0 }: {
  businessId: string;
  item: Pick<CatalogItem, 'id' | 'name' | 'modifiers' | 'option_counts'>;
  /** Counts up each time the sizes are to be opened from outside, with the first one that ran out asking how many. */
  request?: number;
}) {
  const queryClient = useQueryClient();
  const id = useId();
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState<string | null>(null);
  // None of this size is left: how many there are now is asked before it is for sale again.
  const [asking, setAsking] = useState<{ groupId: string; option: { id: string; name: string } } | null>(null);
  const [many, setMany] = useState('');
  const [served, setServed] = useState(0);
  const groups = item.modifiers ?? [];
  if (request !== served) {
    setServed(request);
    if (request) {
      const out = item.option_counts?.options.find((size) => size.left === 0);
      const group = groups.find((one) => one.id === item.option_counts?.group_id);
      const option = group?.options.find((one) => one.id === out?.option_id);
      setOpen(true);
      if (group && option) {
        setMany('');
        setAsking({ groupId: group.id, option });
      }
    }
  }
  if (!groups.length) return null;
  /** Its own count, where the shop counts this group one by one. */
  const sizeOf = (groupId: string, optionId: string) => (item.option_counts?.group_id === groupId ? item.option_counts.options.find((one) => one.option_id === optionId) : undefined);
  // Sold out by the shop's mark, or because none is left of it.
  const isOut = (groupId: string, option: { id: string; sold_out?: boolean }) => sizeOf(groupId, option.id)?.sold_out ?? Boolean(option.sold_out);
  const out = groups.flatMap((group) => group.options.filter((option) => isOut(group.id, option))).map((option) => option.name);
  const typed = /^\d{1,6}$/.test(many.trim()) && Number(many) <= MOST ? Number(many) : null;

  const mark = async (groupId: string, option: { id: string; name: string }, inStock: boolean, count?: number) => {
    setSaving(`${groupId}:${option.id}`);
    try {
      const { item: saved } = await api.storefrontOrders.setItemStock(businessId, item.id, {
        in_stock: inStock, option: { group_id: groupId, option_id: option.id },
        ...(count === undefined ? {} : { stock_quantity: count, seen_quantity: sizeOf(groupId, option.id)?.left ?? 0 }),
      });
      queryClient.setQueryData<CatalogItem[]>(catalogKey(businessId), (now) => now?.map((row) => (row.id === item.id
        ? { ...row, modifiers: saved.modifiers, in_stock: saved.in_stock, track_inventory: saved.track_inventory, stock_quantity: saved.stock_quantity, option_counts: saved.option_counts } : row)));
      setAsking(null);
      toast.success(count ? `${item.name}: ${option.name} is back, ${count} left.`
        : inStock && count === undefined ? `${item.name}: ${option.name} is back.` : `${item.name}: ${option.name} is marked sold out.`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'That didn’t go through. Please try again.');
      // It moved meanwhile: the list is read again.
      void queryClient.invalidateQueries({ queryKey: catalogKey(businessId) });
    } finally {
      setSaving(null);
    }
  };

  const tap = (groupId: string, option: { id: string; name: string; sold_out?: boolean }) => {
    const size = sizeOf(groupId, option.id);
    if (size && size.left === 0 && isOut(groupId, option)) {
      setMany('');
      setAsking({ groupId, option });
      return;
    }
    setAsking(null);
    void mark(groupId, option, isOut(groupId, option));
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
            {group.options.map((option) => {
              const soldOut = isOut(group.id, option);
              return (
                <button key={option.id} type="button" role="switch" aria-checked={!soldOut} aria-label={`${option.name} in stock`} disabled={saving !== null} onClick={() => tap(group.id, option)}
                  className={`inline-flex min-h-11 items-center gap-1.5 rounded-lg border px-3 text-xs font-semibold disabled:opacity-60 ${soldOut ? 'border-red-200 bg-red-50 text-red-700 hover:bg-red-100' : 'border-app-border text-app-text hover:bg-app-hover'}`}>
                  <span aria-hidden className={`h-2 w-2 rounded-full ${soldOut ? 'bg-red-600' : 'bg-green-600'}`} />
                  {option.name}{soldOut ? ' · sold out' : ''}
                </button>
              );
            })}
          </div>
          {asking?.groupId === group.id && (
            <form className="mt-2 flex flex-wrap items-center gap-2" onSubmit={(event) => { event.preventDefault(); if (typed !== null) void mark(group.id, asking.option, true, typed); }}>
              <label htmlFor={`${id}-many`} className="basis-full text-xs font-semibold text-app-text">How many {asking.option.name} do you have?</label>
              <input id={`${id}-many`} type="number" inputMode="numeric" min={0} max={MOST} step={1} autoFocus value={many} onChange={(event) => setMany(event.target.value)}
                className="h-11 w-20 rounded-lg border border-app-border-strong bg-app-surface px-3 text-sm text-app-text focus:border-violet-500 focus:ring-2 focus:ring-violet-500" />
              <button type="submit" disabled={typed === null || saving !== null} className="min-h-11 rounded-lg border border-violet-300 bg-app-surface px-4 text-xs font-semibold text-violet-700 hover:bg-violet-100 disabled:opacity-60">Save</button>
              <button type="button" onClick={() => setAsking(null)} className="min-h-11 px-1 text-xs font-semibold text-app-text-secondary hover:underline">Cancel</button>
            </form>
          )}
        </div>
      ))}
    </div>
  );
}
