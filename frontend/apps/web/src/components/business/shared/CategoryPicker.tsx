import { useId, useRef, useState } from 'react';
import * as api from '@pantopus/api';
import type { CatalogCategory } from '@pantopus/api';

const CONTROL = 'w-full rounded-lg border border-app-strong bg-surface px-3 py-2 text-sm focus:ring-2 focus:ring-violet-500 focus:border-violet-500';
const NEW = '__new__';

/** The item's category, and "New category…" without leaving the item (for someone who may add one). */
export default function CategoryPicker({ businessId, value, onChange, categories, onAdded }: {
  businessId: string;
  value: string;
  onChange: (categoryId: string) => void;
  categories: CatalogCategory[];
  onAdded?: () => void;
}) {
  const id = useId();
  const [name, setName] = useState<string | null>(null);
  const [made, setMade] = useState<CatalogCategory | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  // One id per intended category, reused when the same one is retried, so a lost reply can't add it twice.
  const pending = useRef<{ name: string; id: string } | null>(null);
  // The one just made shows before the list has been read again.
  const all = made && !categories.some((category) => category.id === made.id) ? [...categories, made] : categories;

  const add = async () => {
    const wanted = name?.trim();
    if (!wanted || saving) return;
    const same = all.find((category) => category.name.trim().toLowerCase() === wanted.toLowerCase());
    if (same) { onChange(same.id); setName(null); return; }
    if (pending.current?.name !== wanted) pending.current = { name: wanted, id: crypto.randomUUID() };
    setSaving(true);
    setError('');
    try {
      const { category } = await api.businesses.createCatalogCategory(businessId, {
        name: wanted, sort_order: Math.max(0, ...all.map((c) => c.sort_order || 0)) + 1, client_request_id: pending.current.id,
      });
      pending.current = null;
      setMade(category);
      onChange(category.id);
      setName(null);
      onAdded?.();
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'That didn’t go through. Please try again.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div>
      <label htmlFor={`${id}-category`} className="block text-sm font-medium text-app-strong mb-1">{name === null ? 'Category' : 'New category'}</label>
      {name === null ? (
        <select id={`${id}-category`} value={value} onChange={(e) => (e.target.value === NEW ? setName('') : onChange(e.target.value))} className={CONTROL}>
          <option value="">No category</option>
          {all.map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}
          {onAdded && <option value={NEW}>New category…</option>}
        </select>
      ) : (
        <div className="flex gap-2">
          <input id={`${id}-category`} autoFocus value={name} maxLength={100} onChange={(e) => setName(e.target.value)} placeholder="e.g. Haircuts, Breads" className={CONTROL}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void add(); } if (e.key === 'Escape') setName(null); }} />
          <button type="button" onClick={() => void add()} disabled={saving || !name.trim()} className="shrink-0 rounded-lg border border-app-strong px-3 text-sm font-medium text-app-strong hover:bg-surface-raised disabled:opacity-50">{saving ? 'Adding…' : 'Add'}</button>
          <button type="button" onClick={() => { setName(null); setError(''); }} disabled={saving} className="shrink-0 px-1 text-sm text-app-secondary hover:text-app-strong">Cancel</button>
        </div>
      )}
      {error && <p role="alert" className="mt-1 text-sm text-red-600">{error}</p>}
    </div>
  );
}
