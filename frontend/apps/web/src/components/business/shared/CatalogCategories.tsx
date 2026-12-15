import { useRef, useState } from 'react';
import { Pencil, Trash2 } from 'lucide-react';
import * as api from '@pantopus/api';
import type { CatalogCategory } from '@pantopus/api';
import { confirmStore } from '@/components/ui/confirm-store';
import { toast } from '@/components/ui/toast-store';

const INPUT = 'min-w-0 flex-1 rounded-lg border border-app-strong bg-surface px-3 py-2 text-sm focus:ring-2 focus:ring-violet-500 focus:border-violet-500';
const SMALL = 'px-3 py-2 rounded-lg border border-app-strong text-sm font-medium text-app-strong hover:bg-surface-raised disabled:opacity-50';

/** The catalog's own groups ("Bouquets", "Workshops"): add, rename and remove (catalog.manage). */
export default function CatalogCategories({ businessId, categories, countOf, onChanged }: {
  businessId: string;
  categories: CatalogCategory[];
  countOf: (categoryId: string) => number;
  onChanged: () => void;
}) {
  const [name, setName] = useState('');
  const [editing, setEditing] = useState<{ id: string; name: string } | null>(null);
  const [busy, setBusy] = useState(false);
  // One id per intended category, reused when the same one is retried, so a lost reply can't add it twice.
  const pending = useRef<{ name: string; id: string } | null>(null);

  const run = async (work: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await work();
      onChanged();
      return true;
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'That didn’t go through. Please try again.');
      return false;
    } finally {
      setBusy(false);
    }
  };
  const taken = (text: string, except?: string) => categories.some((c) => c.id !== except && c.name.trim().toLowerCase() === text.toLowerCase());

  const add = async () => {
    const wanted = name.trim();
    if (!wanted || busy) return;
    if (taken(wanted)) { toast.error('You already have this category.'); return; }
    if (pending.current?.name !== wanted) pending.current = { name: wanted, id: crypto.randomUUID() };
    const { id } = pending.current;
    const last = Math.max(0, ...categories.map((c) => c.sort_order || 0));
    if (await run(() => api.businesses.createCatalogCategory(businessId, { name: wanted, sort_order: last + 1, client_request_id: id }))) {
      pending.current = null;
      setName('');
    }
  };

  const rename = async () => {
    const wanted = editing?.name.trim();
    if (!editing || !wanted || busy) return;
    if (taken(wanted, editing.id)) { toast.error('You already have this category.'); return; }
    if (await run(() => api.businesses.updateCatalogCategory(businessId, editing.id, { name: wanted }))) setEditing(null);
  };

  const remove = async (category: CatalogCategory) => {
    const inside = countOf(category.id);
    if (!(await confirmStore.open({
      title: `Remove ${category.name}?`,
      description: inside ? `Its ${inside === 1 ? 'item stays' : `${inside} items stay`} in your catalog without a category.` : 'No items use it.',
      confirmLabel: 'Remove', variant: 'destructive',
    }))) return;
    await run(() => api.businesses.deleteCatalogCategory(businessId, category.id));
  };

  return (
    <section aria-label="Catalog categories" className="rounded-xl border border-app bg-surface p-5 space-y-3" data-testid="catalog-categories">
      <h3 className="text-sm font-semibold text-app">Categories</h3>
      {categories.length === 0 ? (
        <p className="text-sm text-app-secondary">Group your items, like “Bouquets” or “Workshops”.</p>
      ) : (
        <ul className="divide-y divide-app">
          {categories.map((category) => (
            <li key={category.id} className="flex items-center gap-2 py-2">
              {editing?.id === category.id ? (
                <form className="flex min-w-0 flex-1 gap-2" onSubmit={(e) => { e.preventDefault(); void rename(); }}>
                  <input autoFocus value={editing.name} maxLength={100} aria-label={`New name for ${category.name}`} onChange={(e) => setEditing({ ...editing, name: e.target.value })}
                    onKeyDown={(e) => { if (e.key === 'Escape') setEditing(null); }} className={INPUT} />
                  <button type="submit" disabled={busy || !editing.name.trim()} className={SMALL}>Save</button>
                  <button type="button" disabled={busy} onClick={() => setEditing(null)} className={SMALL}>Cancel</button>
                </form>
              ) : (
                <>
                  <span className="min-w-0 flex-1 truncate text-sm text-app">{category.name} <span className="text-app-muted">({countOf(category.id)})</span></span>
                  <button type="button" disabled={busy} onClick={() => setEditing({ id: category.id, name: category.name })} aria-label={`Rename ${category.name}`}
                    className="rounded p-2 text-app-secondary hover:bg-surface-raised disabled:opacity-50"><Pencil className="h-4 w-4" aria-hidden /></button>
                  <button type="button" disabled={busy} onClick={() => void remove(category)} aria-label={`Remove ${category.name}`}
                    className="rounded p-2 text-red-600 hover:bg-surface-raised disabled:opacity-50"><Trash2 className="h-4 w-4" aria-hidden /></button>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); void add(); }}>
        <input value={name} onChange={(e) => setName(e.target.value)} maxLength={100} placeholder="New category" aria-label="New category" className={INPUT} />
        <button type="submit" disabled={busy || !name.trim()} className={SMALL}>Add</button>
      </form>
    </section>
  );
}
