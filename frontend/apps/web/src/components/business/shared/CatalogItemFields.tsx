import { useId } from 'react';
import type { CatalogCategory } from '@pantopus/api';
import Field from './Field';
import PriceField from './PriceField';
import { CATALOG_KINDS, kindLabel, ORDERED_KINDS, type CatalogItemForm } from './catalogItemForm';
import ItemOptions from './ItemOptions';

const CONTROL = 'w-full rounded-lg border border-app-strong bg-surface px-3 py-2 text-sm focus:ring-2 focus:ring-violet-500 focus:border-violet-500';

/** A catalog item's fields, the same where one is added and where one is changed. */
export default function CatalogItemFields({ form, onChange, categories, ordering = false }: {
  form: CatalogItemForm;
  onChange: (change: Partial<CatalogItemForm>) => void;
  categories: CatalogCategory[];
  /** This server takes orders (Wave D): an item people buy can be ordered for pickup. */
  ordering?: boolean;
}) {
  const id = useId();
  // An item keeps a kind this list doesn't offer (a donation) until someone changes it.
  const kinds = CATALOG_KINDS.includes(form.kind) ? CATALOG_KINDS : [...CATALOG_KINDS, form.kind];
  return (
    <div className="space-y-3">
      <Field label="Name *" value={form.name} onChange={(v) => onChange({ name: v })} placeholder="e.g. Haircut, Large Pizza" maxLength={200} />
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <label htmlFor={`${id}-kind`} className="block text-sm font-medium text-app-strong mb-1">Type</label>
          <select id={`${id}-kind`} value={form.kind} onChange={(e) => onChange({ kind: e.target.value })} className={CONTROL}>
            {kinds.map((kind) => <option key={kind} value={kind}>{kindLabel(kind)}</option>)}
          </select>
        </div>
        <div>
          <label htmlFor={`${id}-category`} className="block text-sm font-medium text-app-strong mb-1">Category</label>
          <select id={`${id}-category`} value={form.category_id} onChange={(e) => onChange({ category_id: e.target.value })} className={CONTROL}>
            <option value="">No category</option>
            {categories.map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}
          </select>
        </div>
        <PriceField value={form.price} onChange={(v) => onChange({ price: v })} />
        <PriceField label="Max price" value={form.price_max} onChange={(v) => onChange({ price_max: v })} placeholder="For a price range" />
        <Field label="Price unit" value={form.price_unit} onChange={(v) => onChange({ price_unit: v })} placeholder="e.g. hour, day, visit" maxLength={30} />
        <Field label="Duration (minutes)" value={form.duration} onChange={(v) => onChange({ duration: v })} placeholder="e.g. 60" inputMode="numeric" maxLength={5} />
      </div>
      <div>
        <label htmlFor={`${id}-description`} className="block text-sm font-medium text-app-strong mb-1">Description</label>
        <textarea id={`${id}-description`} value={form.description} onChange={(e) => onChange({ description: e.target.value })} rows={3} maxLength={5000}
          className={`${CONTROL} resize-none`} />
      </div>
      {ordering && ORDERED_KINDS.has(form.kind) && (
        <fieldset className="space-y-3 rounded-xl border border-app bg-surface p-4" data-testid="item-ordering">
          <legend className="sr-only">Ordering</legend>
          <label className="flex items-center gap-2 text-sm font-medium text-app">
            <input type="checkbox" checked={form.is_orderable} onChange={(e) => onChange({ is_orderable: e.target.checked })} className="h-4 w-4" />
            <span>People can order it for pickup<span className="block text-xs font-normal text-app-muted">It needs one price, not a range.</span></span>
          </label>
          {form.is_orderable && (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Field label="Minutes to make" value={form.prep_minutes} onChange={(v) => onChange({ prep_minutes: v })} placeholder="Your usual time" inputMode="numeric" maxLength={3} />
              <Field label="How many are left" value={form.stock} onChange={(v) => onChange({ stock: v })} placeholder="Not counted" inputMode="numeric" maxLength={6} hint="Empty means you don’t count them." />
            </div>
          )}
          {form.is_orderable && <ItemOptions groups={form.modifiers} onChange={(modifiers) => onChange({ modifiers })} />}
        </fieldset>
      )}
      <Field label="Tags" value={form.tags} onChange={(v) => onChange({ tags: v })} placeholder="wedding, same day" hint="Separate them with commas." />
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:items-end">
        <div>
          <label htmlFor={`${id}-status`} className="block text-sm font-medium text-app-strong mb-1">Status</label>
          <select id={`${id}-status`} value={form.status} onChange={(e) => onChange({ status: e.target.value })} className={CONTROL}>
            <option value="active">Active</option>
            <option value="draft">Draft, not on your page</option>
            {form.status === 'archived' && <option value="archived">Archived</option>}
          </select>
        </div>
        <label className="flex items-center gap-2 py-2 text-sm text-app">
          <input type="checkbox" checked={form.is_featured} onChange={(e) => onChange({ is_featured: e.target.checked })} className="h-4 w-4" />
          <span>Featured<span className="block text-xs text-app-muted">Pin this to the top of your public page.</span></span>
        </label>
      </div>
    </div>
  );
}
