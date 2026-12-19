'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import * as api from '@pantopus/api';
import type { CatalogCategory } from '@pantopus/api';
import CatalogItemFields from '@/components/business/shared/CatalogItemFields';
import { catalogItemFields, catalogItemForm } from '@/components/business/shared/catalogItemForm';

export default function BusinessCatalogEditPage() {
  const params = useParams();
  const router = useRouter();
  const businessId = String(params.id || '');
  const itemId = String(params.itemId || '');
  // Items are edited from the business dashboard's Catalog tab, so saving and Back return there.
  const catalogHref = `/app/businesses/${businessId}/dashboard?tab=catalog`;
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [form, setForm] = useState(() => catalogItemForm());
  const [categories, setCategories] = useState<CatalogCategory[]>([]);
  // Without the item read there is nothing to change: saving this empty form would wipe it.
  const [found, setFound] = useState(false);
  // The server says of each item whether it can be ordered (Wave D); one that doesn't takes no orders.
  const [ordering, setOrdering] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [item, groups] = await Promise.all([readItem(businessId, itemId), api.businesses.getCatalogCategories(businessId)]);
      if (!item) throw new Error('Catalog item not found');
      setForm(catalogItemForm(item));
      setOrdering(typeof item.is_orderable === 'boolean');
      setCategories(groups.categories || []);
      setFound(true);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Failed to load item');
    } finally {
      setLoading(false);
    }
  }, [businessId, itemId]);

  useEffect(() => {
    void load();
  }, [load]);

  const save = async () => {
    const checked = catalogItemFields(form, ordering);
    if (!checked.fields) {
      setError(checked.error);
      return;
    }
    setSaving(true);
    setError('');
    try {
      await api.businesses.updateCatalogItem(businessId, itemId, checked.fields);
      router.push(catalogHref);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Failed to update item');
    } finally {
      setSaving(false);
    }
  };

  if (loading) return <div className="p-6 text-app-text-secondary">Loading...</div>;

  return (
    <div className="max-w-2xl mx-auto px-4 sm:px-6 py-6">
      <div className="flex items-center justify-between mb-6">
        <h1 className="text-xl font-semibold text-app-text">Edit Catalog Item</h1>
        <Link href={catalogHref} className="px-3 py-1.5 rounded-lg border border-app-border text-sm text-app-text-strong hover:bg-app-hover">
          Back
        </Link>
      </div>
      <div className="bg-app-surface border border-app-border rounded-xl p-5 space-y-4">
        {found && <CatalogItemFields form={form} onChange={(change) => setForm((now) => ({ ...now, ...change }))} categories={categories} ordering={ordering} />}
        {error && <div className="text-sm text-red-600">{error}</div>}
        {found && <button onClick={save} disabled={saving} className="px-4 py-2 rounded-lg bg-violet-600 text-white text-sm font-semibold hover:bg-violet-700 disabled:opacity-50">
          {saving ? 'Saving...' : 'Save Changes'}
        </button>}
      </div>
    </div>
  );
}

/** One item, wherever it is in a long catalog: the list comes 100 at a time. */
async function readItem(businessId: string, itemId: string) {
  for (let offset = 0; ; offset += 100) {
    const { items } = await api.businesses.getCatalogItems(businessId, { limit: 100, offset });
    const item = (items || []).find((candidate) => candidate.id === itemId);
    if (item || (items || []).length < 100) return item;
  }
}
