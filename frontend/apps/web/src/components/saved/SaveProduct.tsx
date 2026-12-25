'use client';

import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Bookmark } from 'lucide-react';
import { saved as savedApi } from '@pantopus/api';
import { toast } from '@/components/ui/toast-store';
import { authPageHref } from '@/lib/auth-utils';
import { savedChanged, savedToast } from './saved';

// Saving one thing a business sells, from its page. The page reads once which of them are saved; every bookmark on it, in a
// block or in the menu, works through this. Where there is no provider (the page editor's preview) there are no bookmarks.

interface SavedProducts {
  isSaved: (id: string) => boolean;
  toggle: (item: { id: string; name: string }) => void;
}

const SavedProductsContext = createContext<SavedProducts | null>(null);

export function SavedProductsProvider({ businessId, viewerId, children }: { businessId: string; viewerId?: string; children: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const client = useQueryClient();
  // The business's own account keeps nothing of its own page.
  const own = viewerId === businessId;
  const read = useQuery({
    queryKey: ['saved-products', businessId, viewerId ?? null],
    queryFn: () => savedApi.productsAt(businessId).then(({ ids }) => ids),
    enabled: Boolean(viewerId) && !own,
    staleTime: 0,
    refetchOnMount: 'always',
  });
  // The person's own last answers, over what was read.
  const [mine, setMine] = useState<Record<string, boolean>>({});
  const ids = useMemo(() => new Set(read.data ?? []), [read.data]);
  const isSaved = useCallback((id: string) => mine[id] ?? ids.has(id), [mine, ids]);
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set());

  const toggle = useCallback(async (item: { id: string; name: string }) => {
    if (!viewerId) { router.push(authPageHref('/login', `${pathname}?item=${item.id}`)); return; }
    if (busy.has(item.id)) return;
    const was = isSaved(item.id);
    setBusy((now) => new Set(now).add(item.id));
    setMine((now) => ({ ...now, [item.id]: !was }));
    try {
      if (was) await savedApi.remove('product', item.id);
      else await savedApi.saveProduct(item.id);
      savedToast(!was, (path) => router.push(path), 'products');
      savedChanged(client);
    } catch {
      setMine((now) => ({ ...now, [item.id]: was }));
      toast.error(was ? 'Couldn’t take it off Saved. Try again.' : `Couldn’t save ${item.name}. Try again.`);
    } finally {
      setBusy((now) => new Set([...now].filter((id) => id !== item.id)));
    }
  }, [viewerId, busy, isSaved, router, pathname, client]);

  const value = useMemo<SavedProducts | null>(() => (own ? null : { isSaved, toggle: (item) => void toggle(item) }), [own, isSaved, toggle]);
  return <SavedProductsContext.Provider value={value}>{children}</SavedProductsContext.Provider>;
}

/** The bookmark on the corner of a product's or service's card (the card is `relative`). */
export default function SaveProductButton({ item }: { item: { id: string; name: string } }) {
  const products = useContext(SavedProductsContext);
  if (!products) return null;
  const on = products.isSaved(item.id);
  return (
    <button type="button" aria-pressed={on} aria-label={on ? `Remove ${item.name} from Saved` : `Save ${item.name}`} title={on ? 'Remove from Saved' : 'Save'}
      onClick={() => products.toggle(item)} data-testid={`save-product-${item.id}`}
      className={`absolute right-2 top-2 z-10 flex h-11 w-11 items-center justify-center rounded-full border border-app-border bg-app-surface shadow-sm transition hover:bg-app-hover ${on ? 'text-violet-600' : 'text-app-text-secondary'}`}>
      <Bookmark className={`h-5 w-5 ${on ? 'fill-current' : ''}`} aria-hidden="true" />
    </button>
  );
}
