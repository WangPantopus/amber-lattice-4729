import Field from './Field';
import { countableGroups, countedGroup, sizeTotal, type CatalogItemForm } from './catalogItemForm';

/**
 * "Count each Size by itself" (docs/product/stock-by-size/api.md): one number for each size in place of the one count, with what
 * they add up to. Offered for a group everybody chooses one of, never for an item a register counts or one offered as a batch.
 */
export default function SizeCounts({ form, onChange }: { form: CatalogItemForm; onChange: (change: Partial<CatalogItemForm>) => void }) {
  const groups = countableGroups(form.modifiers);
  const group = countedGroup(form);
  if (form.one_count_only || (!groups.length && !group)) return null;
  // The shop's own word: "Size", "Flavor".
  const word = (group ?? groups[0]).name.trim() || 'one';
  return (
    <div className="space-y-2">
      <label className="flex items-center gap-2 text-sm text-app">
        <input type="checkbox" checked={group !== null} onChange={(e) => onChange({ count_by: e.target.checked ? groups[0].id : null })} className="h-4 w-4" />
        <span>Count each {word} by itself</span>
      </label>
      {group && (
        <>
          {groups.length > 1 && (
            <label className="flex flex-wrap items-center gap-2 text-sm text-app">
              <span>Which one is counted</span>
              <select value={group.id} onChange={(e) => onChange({ count_by: e.target.value })} className="h-10 rounded-lg border border-app-strong bg-surface px-3 text-sm focus:border-violet-500 focus:ring-2 focus:ring-violet-500">
                {groups.map((row) => <option key={row.id} value={row.id}>{row.name.trim()}</option>)}
              </select>
            </label>
          )}
          <fieldset data-testid="size-counts">
            <legend className="mb-1 text-sm font-medium text-app-strong">How many are left of each {word}</legend>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              {group.options.filter((option) => option.name.trim()).map((option) => (
                <Field key={option.id} label={option.name.trim()} value={form.size_counts[option.id] ?? ''} inputMode="numeric" maxLength={6}
                  onChange={(value) => onChange({ size_counts: { ...form.size_counts, [option.id]: value } })} />
              ))}
            </div>
            <p className="mt-1 text-sm font-semibold text-app" data-testid="size-counts-total">Total: {sizeTotal(form, group)}</p>
            {form.sizes_was?.doubtful && form.sizes_was.group_id === group.id && <p role="status" className="mt-1 text-sm font-medium text-amber-700">Count each {word} again.</p>}
          </fieldset>
        </>
      )}
    </div>
  );
}
