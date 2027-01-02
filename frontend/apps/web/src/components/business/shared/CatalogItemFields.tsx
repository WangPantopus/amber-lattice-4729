import { useCallback, useId, useRef } from 'react';
import type { CatalogCategory } from '@pantopus/api';
import Field from './Field';
import PriceField from './PriceField';
import { CATALOG_KINDS, countedGroup, kindLabel, ORDERED_KINDS, type CatalogItemForm } from './catalogItemForm';
import ItemOptions from './ItemOptions';
import SizeCounts from './SizeCounts';
import ItemPhoto from './ItemPhoto';
import CategoryPicker from './CategoryPicker';
import SoldAt from './SoldAt';

const CONTROL = 'w-full rounded-lg border border-app-strong bg-surface px-3 py-2 text-sm focus:ring-2 focus:ring-violet-500 focus:border-violet-500';

/** A catalog item's fields, the same where one is added and where one is changed. */
export default function CatalogItemFields({ businessId, form, onChange, categories, ordering = false, onPhotoBusy, onCategoryAdded }: {
  businessId: string;
  form: CatalogItemForm;
  onChange: (change: Partial<CatalogItemForm>) => void;
  categories: CatalogCategory[];
  /** This server takes orders (Wave D): an item people buy can be ordered for pickup. */
  ordering?: boolean;
  onPhotoBusy?: (busy: boolean) => void;
  /** Given to someone who may add categories: a new one can be made right here. */
  onCategoryAdded?: () => void;
}) {
  const id = useId();
  const change = useRef(onChange);
  change.current = onChange;
  const setSoldAt = useCallback((sold_at: string[] | null) => change.current({ sold_at }), []);
  // Nobody times a loaf of bread: how long it takes is asked of what is done for people, or kept where it was filled in.
  const timed = !ORDERED_KINDS.has(form.kind) || Boolean(form.duration);
  // An item keeps a kind this list doesn't offer (a donation) until someone changes it.
  const kinds = CATALOG_KINDS.includes(form.kind) ? CATALOG_KINDS : [...CATALOG_KINDS, form.kind];
  return (
    <div className="space-y-3">
      <Field label="Name *" value={form.name} onChange={(v) => onChange({ name: v })} placeholder="e.g. Haircut, Large Pizza" maxLength={200} />
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <label htmlFor={`${id}-kind`} className="block text-sm font-medium text-app-strong mb-1">What it is</label>
          <select id={`${id}-kind`} value={form.kind} onChange={(e) => onChange({ kind: e.target.value })} className={CONTROL}>
            {kinds.map((kind) => <option key={kind} value={kind}>{kindLabel(kind)}</option>)}
          </select>
        </div>
        <CategoryPicker businessId={businessId} value={form.category_id} onChange={(category_id) => onChange({ category_id })} categories={categories} onAdded={onCategoryAdded} />
        <PriceField value={form.price} onChange={(v) => onChange({ price: v })} />
        <PriceField label="Max price" value={form.price_max} onChange={(v) => onChange({ price_max: v })} placeholder="For a price range" />
        <Field label="Price is per" value={form.price_unit} onChange={(v) => onChange({ price_unit: v })} placeholder="hour, person, lb" maxLength={30} hint="Empty for a price that isn’t per anything." />
        {timed && <Field label="Minutes it takes" value={form.duration} onChange={(v) => onChange({ duration: v })} placeholder="e.g. 60" inputMode="numeric" maxLength={5} />}
      </div>
      <ItemPhoto businessId={businessId} url={form.image_url} onChange={onChange} onBusy={onPhotoBusy} />
      <div>
        <label htmlFor={`${id}-description`} className="block text-sm font-medium text-app-strong mb-1">Description</label>
        <textarea id={`${id}-description`} value={form.description} onChange={(e) => onChange({ description: e.target.value })} rows={3} maxLength={5000} placeholder="What’s included, sizes, ingredients"
          className={`${CONTROL} resize-none`} />
      </div>
      {ordering && ORDERED_KINDS.has(form.kind) && (
        <fieldset className="space-y-3 rounded-xl border border-app bg-surface p-4" data-testid="item-ordering">
          <legend className="sr-only">Ordering</legend>
          <label className="flex items-center gap-2 text-sm font-medium text-app">
            <input type="checkbox" checked={form.is_orderable} onChange={(e) => onChange({ is_orderable: e.target.checked, orderable_auto: false })} className="h-4 w-4" />
            <span>People can order it for pickup<span className="block text-xs font-normal text-app-muted">It needs one price, not a range.</span></span>
          </label>
          {form.is_orderable && (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Field label="Minutes to make" value={form.prep_minutes} onChange={(v) => onChange({ prep_minutes: v })} placeholder="Your usual time" inputMode="numeric" maxLength={3} />
              {!countedGroup(form) && <Field label="How many are left" value={form.stock} onChange={(v) => onChange({ stock: v })} placeholder="Not counted" inputMode="numeric" maxLength={6} hint="Empty means you don’t count them." />}
            </div>
          )}
          {form.is_orderable && <SizeCounts form={form} onChange={onChange} />}
          {form.is_orderable && <ItemOptions groups={form.modifiers} onChange={(modifiers) => onChange({ modifiers })} counted={countedGroup(form)?.id ?? null} />}
        </fieldset>
      )}
      <SoldAt businessId={businessId} kind={form.kind} value={form.sold_at} onChange={setSoldAt} />
      <Field label="Tags" value={form.tags} onChange={(v) => onChange({ tags: v })} placeholder="wedding, same day" hint="Words people might search for. Separate them with commas." />
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:items-end">
        <div>
          <label htmlFor={`${id}-status`} className="block text-sm font-medium text-app-strong mb-1">Status</label>
          <select id={`${id}-status`} value={form.status} onChange={(e) => onChange({ status: e.target.value })} className={CONTROL}>
            <option value="active">On your page</option>
            <option value="draft">Draft, not on your page</option>
            {form.status === 'archived' && <option value="archived">Archived, not on your page</option>}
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
