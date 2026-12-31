import { Plus, X } from 'lucide-react';
import type { OptionGroupForm } from './catalogItemForm';

const FIELD = 'h-10 w-full rounded-lg border border-app-strong bg-surface px-3 text-sm focus:ring-2 focus:ring-violet-500 focus:border-violet-500';
const newId = () => crypto.randomUUID().slice(0, 13);
const MOST_GROUPS = 8;
const MOST_OPTIONS = 20;

/** What a customer picks with an item: "Size" (one of them), "Extras" (as many as they like), each with what it adds. */
export default function ItemOptions({ groups, onChange, counted = null }: {
  groups: OptionGroupForm[];
  onChange: (groups: OptionGroupForm[]) => void;
  /** The group counted one by one: it stays chosen by everybody, one at a time. */
  counted?: string | null;
}) {
  const set = (id: string, change: Partial<OptionGroupForm>) => onChange(groups.map((group) => (group.id === id ? { ...group, ...change } : group)));
  return (
    <div className="space-y-3">
      {groups.map((group, index) => (
        <div key={group.id} className="space-y-2 rounded-lg border border-app p-3" role="group" aria-label={group.name || `Options ${index + 1}`}>
          <div className="flex items-center gap-2">
            <input value={group.name} maxLength={60} onChange={(e) => set(group.id, { name: e.target.value })} placeholder="Size" aria-label="Name of these options" className={FIELD} />
            <button type="button" onClick={() => onChange(groups.filter((row) => row.id !== group.id))} aria-label={`Remove ${group.name || 'these options'}`} className="shrink-0 rounded-lg p-2 text-app-secondary hover:bg-surface-raised"><X className="h-4 w-4" aria-hidden /></button>
          </div>
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-app">
            <label className="inline-flex items-center gap-2"><input type="checkbox" className="h-4 w-4" checked={group.required} disabled={counted === group.id} onChange={(e) => set(group.id, { required: e.target.checked })} /> They have to choose</label>
            <label className="inline-flex items-center gap-2"><input type="checkbox" className="h-4 w-4" checked={group.many} disabled={counted === group.id} onChange={(e) => set(group.id, { many: e.target.checked })} /> More than one</label>
          </div>
          {counted === group.id && <p className="text-xs text-app-muted">Each {group.name.trim()} has its own count, so people have to choose exactly one.</p>}
          {group.options.map((option) => (
            <div key={option.id} className="flex items-center gap-2">
              <input value={option.name} maxLength={60} placeholder="16 oz" aria-label="Option" className={FIELD}
                onChange={(e) => set(group.id, { options: group.options.map((row) => (row.id === option.id ? { ...row, name: e.target.value } : row)) })} />
              <div className="relative w-28 shrink-0">
                <span aria-hidden className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-sm text-app-muted">+$</span>
                <input value={option.price} inputMode="decimal" placeholder="0" aria-label={`What ${option.name || 'this option'} adds`} className={`${FIELD} pl-8 text-right`}
                  onChange={(e) => set(group.id, { options: group.options.map((row) => (row.id === option.id ? { ...row, price: e.target.value } : row)) })} />
              </div>
              <button type="button" onClick={() => set(group.id, { options: group.options.filter((row) => row.id !== option.id) })} aria-label={`Remove ${option.name || 'this option'}`} className="shrink-0 rounded-lg p-2 text-app-secondary hover:bg-surface-raised"><X className="h-4 w-4" aria-hidden /></button>
            </div>
          ))}
          {group.options.length < MOST_OPTIONS && <button type="button" onClick={() => set(group.id, { options: [...group.options, { id: newId(), name: '', price: '' }] })} className="inline-flex items-center gap-1 text-sm font-semibold text-violet-600 hover:underline"><Plus className="h-4 w-4" aria-hidden /> Add an option</button>}
        </div>
      ))}
      {groups.length < MOST_GROUPS && (
        <button type="button" onClick={() => onChange([...groups, { id: newId(), name: '', required: false, many: false, options: [{ id: newId(), name: '', price: '' }] }])}
          className="inline-flex items-center gap-1 text-sm font-semibold text-violet-600 hover:underline"><Plus className="h-4 w-4" aria-hidden /> Add options, like sizes or extras</button>
      )}
    </div>
  );
}
