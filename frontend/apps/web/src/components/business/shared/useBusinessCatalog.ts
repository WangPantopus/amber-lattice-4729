'use client';

import { useCallback, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import * as api from '@pantopus/api';
import type { CatalogItem } from '@pantopus/api';
import { toast } from '@/components/ui/toast-store';
import { isServerBehind } from '@/lib/optionalRead';

const PAGE = 500;
/** The whole catalog, or what was archived: the dashboard's own answer stops at 50 items and leaves out most fields. */
async function readCatalog(businessId: string, archived = false) {
  const all: CatalogItem[] = [];
  for (let offset = 0; ; offset += PAGE) {
    // No status asked for the list itself: a server not updated yet takes "active,draft" for one status and answers with
    // an empty list, and it sends what was archived along with the rest.
    const { items } = await api.businesses.getCatalogItems(businessId, { ...(archived ? { status: 'archived' } : {}), limit: PAGE, offset });
    all.push(...(items || []).filter((item) => archived || item.status !== 'archived'));
    if ((items || []).length < PAGE) break;
  }
  return [...new Map(all.map((item) => [item.id, item])).values()];
}

/** One item to edit. A server not updated yet has no address for it: then it is looked up in the catalog. */
export async function readCatalogItem(businessId: string, itemId: string): Promise<CatalogItem> {
  try {
    return (await api.businesses.getCatalogItem(businessId, itemId)).item;
  } catch (error) {
    if (!isServerBehind(error)) throw error;
    const item = [...await readCatalog(businessId), ...await readCatalog(businessId, true)].find((row) => row.id === itemId);
    if (!item) throw new Error('This item isn’t in your catalog any more.');
    return item;
  }
}

/** One item shown, hidden, archived or put back. */
export async function setCatalogItemStatus(businessId: string, itemId: string, status: 'active' | 'draft' | 'archived'): Promise<void> {
  try {
    await api.businesses.changeCatalogItems(businessId, [itemId], { status });
  } catch (error) {
    if (!isServerBehind(error)) throw error;
    await api.businesses.updateCatalogItem(businessId, itemId, { status });
  }
}

export const catalogKey = (businessId: string) => ['business-catalog', businessId] as const;

export function useBusinessCatalog(businessId: string, enabled = true) {
  return useQuery({ queryKey: catalogKey(businessId), queryFn: () => readCatalog(businessId), staleTime: 0, retry: false, enabled });
}

/** What was archived, read only when someone looks for it. */
export function useArchivedItems(businessId: string, enabled: boolean) {
  return useQuery({ queryKey: [...catalogKey(businessId), 'archived'], queryFn: () => readCatalog(businessId, true), staleTime: 0, retry: false, enabled });
}

/** "Sold out" and back, in one tap: shown at once, put back if the server refuses. */
export function useStockSwitch(businessId: string) {
  const queryClient = useQueryClient();
  const [saving, setSaving] = useState<string | null>(null);
  const toggle = useCallback(async (item: Pick<CatalogItem, 'id' | 'name'>, inStock: boolean) => {
    const put = (change: Partial<CatalogItem>) => queryClient.setQueryData<CatalogItem[]>(catalogKey(businessId),
      (now) => now?.map((row) => (row.id === item.id ? { ...row, ...change } : row)));
    setSaving(item.id);
    put({ in_stock: inStock });
    try {
      const answer = await api.storefrontOrders.setItemStock(businessId, item.id, { in_stock: inStock });
      // Its sizes too: the switch can end their count, or give back the ones that were marked.
      put({ in_stock: answer.item.in_stock, track_inventory: answer.item.track_inventory, stock_quantity: answer.item.stock_quantity, modifiers: answer.item.modifiers, option_counts: answer.item.option_counts });
      toast.success(inStock ? `${item.name} is back in stock.` : `${item.name} is marked sold out everywhere.`);
    } catch (error) {
      put({ in_stock: !inStock });
      toast.error(error instanceof Error ? error.message : 'That didn’t go through. Please try again.');
    } finally {
      setSaving(null);
    }
  }, [businessId, queryClient]);
  return { toggle, saving };
}
