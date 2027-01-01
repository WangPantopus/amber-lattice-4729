import { useState } from 'react';
import * as api from '@pantopus/api';
import type { BusinessLocation, CatalogCategory } from '@pantopus/api';
import { toast } from '@/components/ui/toast-store';
import { confirmStore } from '@/components/ui/confirm-store';
import { PlaceList } from '../shared/SoldAt';
import { onlyAt } from '../shared/placeNames';
import type { ItemRow } from './ItemList';

type Changes = Parameters<typeof api.businesses.changeCatalogItems>[2];

const BUTTON = 'h-9 rounded-lg border border-app-strong bg-surface px-3 text-sm font-medium text-app-strong hover:bg-surface-raised disabled:opacity-50';
const ROUNDING = [[1, 'the cent'], [5, '5¢'], [25, '25¢'], [50, '50¢'], [100, 'the dollar']] as const;
const count = (n: number) => `${n} ${n === 1 ? 'item' : 'items'}`;

/** What to do with the items picked: one change to all of them, saved whole or not at all. */
export default function BulkBar({ businessId, chosen, categories, places, archived, canManage, allPicked, allCount, onAll, onDone }: {
  businessId: string;
  chosen: ItemRow[];
  categories: CatalogCategory[];
  /** The locations it sells at. */
  places: BusinessLocation[];
  archived: boolean;
  canManage: boolean;
  allPicked: boolean;
  allCount: number;
  onAll: () => void;
  onDone: () => void;
}) {
  const [saving, setSaving] = useState(false);
  const [pricing, setPricing] = useState(false);
  const [placing, setPlacing] = useState(false);
  const [soldAt, setSoldAt] = useState<string[]>(() => places.map((place) => place.id));
  const [percent, setPercent] = useState('');
  const [round, setRound] = useState(1);
  const none = chosen.length === 0 || saving;

  const change = async (changes: Changes, said: (answer: { updated: number; prices_kept: number }) => string) => {
    setSaving(true);
    try {
      const answer = await api.businesses.changeCatalogItems(businessId, chosen.map((item) => item.id), changes);
      toast.success(said(answer));
      onDone();
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'That didn’t go through. Nothing was changed.');
    } finally {
      setSaving(false);
    }
  };
  const archive = async () => {
    if (!(await confirmStore.open({
      title: `Archive ${count(chosen.length)}?`, description: 'They go off your page. You can put them back from Archived.', confirmLabel: 'Archive', variant: 'destructive',
    }))) return;
    await change({ status: 'archived' }, (a) => `${count(a.updated)} archived.`);
  };
  const by = Number(percent);
  const wrong = !/^-?\d+(\.\d{1,2})?$/.test(percent.trim()) || by === 0 || by < -90 || by > 500;
  const example = chosen.find((item) => item.price_cents != null && !item.external_provider);
  const after = example && !wrong ? Math.max(0, Math.round((example.price_cents! * (100 + by)) / 100 / round) * round) : null;
  const dollars = (cents: number) => `$${(cents / 100).toFixed(2)}`;

  return (
    <div className="space-y-3 rounded-xl border border-violet-200 bg-violet-50 p-3" role="group" aria-label="Change the selected items" data-testid="catalog-bulk">
      <div className="flex flex-wrap items-center gap-2">
        <label className="mr-2 inline-flex items-center gap-2 text-sm font-semibold text-app">
          <input type="checkbox" checked={allPicked} onChange={onAll} className="h-4 w-4" aria-label={`Select all ${allCount}`} />
          {chosen.length ? `${chosen.length} selected` : `Select all ${allCount}`}
        </label>
        {archived ? (
          <button type="button" disabled={none} onClick={() => void change({ status: 'active' }, (a) => `${count(a.updated)} back on your page.`)} className={BUTTON}>Put back</button>
        ) : (
          <>
            <button type="button" disabled={none} onClick={() => void change({ status: 'active' }, (a) => `${count(a.updated)} on your page.`)} className={BUTTON}>Show</button>
            <button type="button" disabled={none} onClick={() => void change({ status: 'draft' }, (a) => `${count(a.updated)} off your page, kept as drafts.`)} className={BUTTON}>Hide</button>
            {categories.length > 0 && (
              <select value="" disabled={none} aria-label="Move to a category" className={BUTTON}
                onChange={(e) => {
                  const id = e.target.value;
                  if (id) void change({ category_id: id === 'none' ? null : id }, (a) => (id === 'none' ? `${count(a.updated)} without a category.` : `${count(a.updated)} moved to ${categories.find((c) => c.id === id)?.name}.`));
                }}>
                <option value="">Move to…</option>
                {categories.map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}
                <option value="none">No category</option>
              </select>
            )}
            <button type="button" disabled={none} onClick={() => { setPlacing(false); setPricing(!pricing); }} aria-expanded={pricing} className={BUTTON}>Change prices</button>
            {places.length > 1 && <button type="button" disabled={none} onClick={() => { setPricing(false); setPlacing(!placing); }} aria-expanded={placing} className={BUTTON}>Where they’re sold</button>}
            {canManage && <button type="button" disabled={none} onClick={() => void archive()} className={`${BUTTON} text-red-600`}>Archive</button>}
          </>
        )}
      </div>
      {placing && !archived && (
        <form className="space-y-3" data-testid="bulk-sold-at" onSubmit={(e) => {
          e.preventDefault();
          if (none || soldAt.length === 0) return;
          const every = soldAt.length === places.length;
          void change({ available_at_location_ids: every ? [] : soldAt }, (a) => `${count(a.updated)} sold ${every ? 'at every location' : onlyAt(soldAt, places)?.replace('Only', 'only')}.`);
        }}>
          <PlaceList places={places} value={soldAt} onChange={setSoldAt} disabled={saving} />
          <div className="flex flex-wrap items-center gap-3">
            <button type="submit" disabled={none || soldAt.length === 0} className="h-9 rounded-lg bg-violet-600 px-4 text-sm font-semibold text-white hover:bg-violet-700 disabled:opacity-50">Change {count(chosen.length)}</button>
            <p className="text-xs text-app-secondary" role="status">{soldAt.length === 0 ? 'Tick at least one location.' : soldAt.length === places.length ? 'At every location, and any you open later.' : `${onlyAt(soldAt, places)}.`}</p>
          </div>
        </form>
      )}
      {pricing && !archived && (
        <form className="flex flex-wrap items-end gap-3" onSubmit={(e) => {
          e.preventDefault();
          if (wrong || none) return;
          void change({ price_percent: by, price_round_cents: round }, (a) => {
            const changed = a.updated - a.prices_kept;
            return a.prices_kept ? `${count(changed)} repriced. ${count(a.prices_kept)} kept as they were: no price, or a price your register sets.` : `${count(changed)} repriced.`;
          });
        }}>
          <label className="text-sm text-app">Up or down by
            <span className="mt-1 flex items-center gap-1"><input value={percent} onChange={(e) => setPercent(e.target.value)} placeholder="5 or -10" inputMode="text" maxLength={7} aria-label="Percent" className="h-9 w-24 rounded-lg border border-app-strong bg-surface px-3 text-sm" />%</span>
          </label>
          <label className="text-sm text-app">Round to
            <select value={round} onChange={(e) => setRound(Number(e.target.value))} className="mt-1 block h-9 rounded-lg border border-app-strong bg-surface px-3 text-sm">
              {ROUNDING.map(([cents, label]) => <option key={cents} value={cents}>{label}</option>)}
            </select>
          </label>
          <button type="submit" disabled={none || wrong} className="h-9 rounded-lg bg-violet-600 px-4 text-sm font-semibold text-white hover:bg-violet-700 disabled:opacity-50">Change {count(chosen.length)}</button>
          <p className="basis-full text-xs text-app-secondary" role="status">
            {percent.trim() && wrong ? 'Enter a percentage from -90 to 500, like 5 or -10.' : example && after !== null ? `${example.name}: ${dollars(example.price_cents!)} becomes ${dollars(after)}.` : 'Use a minus sign to lower prices.'}
          </p>
        </form>
      )}
    </div>
  );
}
