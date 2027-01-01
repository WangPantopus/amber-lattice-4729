'use client';

import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import * as api from '@pantopus/api';
import type { CatalogItem } from '@pantopus/api';
import { toast } from '@/components/ui/toast-store';
import { catalogKey } from '../shared/useBusinessCatalog';
import type { ItemRow } from './ItemList';

// Shown at once; the rest with a tap.
const FIRST = 5;
const AT_ONCE = 4;
const MOST = 100_000;

const isAsked = (item: ItemRow, undatedToo: boolean) => (item.old_count?.by_hand === true || (undatedToo && item.count_undated === true)) && item.status === 'active' && item.is_orderable === true && Number.isSafeInteger(item.stock_quantity);

/** "December 19", with the year where it is another one. */
const dayText = (at: string) => {
  const day = new Date(at);
  return day.toLocaleDateString('en-US', { month: 'long', day: 'numeric', ...(day.getFullYear() === new Date().getFullYear() ? {} : { year: 'numeric' }) });
};

/**
 * What was counted by hand over a week ago, and at a shop that accepts by itself what nobody has dated: "Still right", or the number there is now. Nothing where every count is fresh. A register's count isn't here:
 * that one is the register's to renew.
 */
export default function OldCounts({ businessId, items, waits, notice = null }: {
  businessId: string;
  items: ItemRow[];
  /** The shop accepts card orders by itself, and not one with an old count. */
  waits: boolean;
  /** The weekly notice about these, for whoever may change the shop's settings; null for anyone else, and from an older server. */
  notice?: { on: boolean; set: (on: boolean) => Promise<void> } | null;
}) {
  const queryClient = useQueryClient();
  const [typed, setTyped] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState<Set<string>>(new Set());
  const [all, setAll] = useState(false);
  const [switching, setSwitching] = useState(false);
  const old = items.filter((item) => isAsked(item, waits));
  const undated = old.some((item) => item.count_undated);
  if (!old.length) return null;

  const numberOf = (item: ItemRow) => {
    const text = typed[item.id];
    if (text === undefined) return item.stock_quantity as number;
    const n = Number(text);
    return text.trim() && Number.isSafeInteger(n) && n >= 0 && n <= MOST ? n : null;
  };

  /** Answers whether it was kept. A number that changed meanwhile is read again, never written over. */
  const keep = async (item: ItemRow, count: number, quiet = false) => {
    setSaving((now) => new Set(now).add(item.id));
    try {
      const { item: saved } = await api.storefrontOrders.setItemStock(businessId, item.id, { in_stock: count > 0, stock_quantity: count, seen_quantity: item.stock_quantity as number });
      queryClient.setQueryData<CatalogItem[]>(catalogKey(businessId), (now) => now?.map((row) => (row.id === item.id
        ? { ...row, in_stock: saved.in_stock, track_inventory: saved.track_inventory, stock_quantity: saved.stock_quantity, old_count: undefined, count_undated: undefined } as ItemRow : row)));
      setTyped(({ [item.id]: _gone, ...rest }) => rest);
      if (!quiet) toast.success(count === 0 ? `${item.name} is marked sold out.` : count === item.stock_quantity ? `${item.name}: ${count}, still right.` : `${item.name}: ${count} now.`);
      return true;
    } catch (error) {
      if (!quiet) toast.error(error instanceof Error ? error.message : 'That didn’t go through. Please try again.');
      void queryClient.invalidateQueries({ queryKey: catalogKey(businessId) });
      return false;
    } finally {
      setSaving((now) => { const next = new Set(now); next.delete(item.id); return next; });
    }
  };

  const keepAll = async () => {
    // Only what was looked at: the rows that are shown, each with the number it shows.
    const rows = shown.filter((item) => typed[item.id] === undefined);
    let kept = 0;
    for (let i = 0; i < rows.length; i += AT_ONCE) {
      const done = await Promise.all(rows.slice(i, i + AT_ONCE).map((item) => keep(item, item.stock_quantity as number, true)));
      kept += done.filter(Boolean).length;
    }
    if (kept) toast.success(`${kept === 1 ? '1 count is' : `${kept} counts are`} still right.`);
    if (kept < rows.length) toast.error(`${rows.length - kept === 1 ? 'One' : rows.length - kept} didn’t go through or changed meanwhile. Please look again.`);
  };

  const shown = all ? old : old.slice(0, FIRST);
  const untouched = shown.filter((item) => typed[item.id] === undefined).length;
  const busy = saving.size > 0;
  return (
    <section className="rounded-xl border border-violet-200 bg-violet-50 p-4" aria-labelledby="old-counts" data-testid="old-counts">
      <h3 id="old-counts" className="text-sm font-semibold text-app">Do you still have these?</h3>
      <p className="mt-0.5 max-w-2xl text-sm text-app-secondary">
        {old.length === 1 ? 'One count is' : `${old.length} counts are`} {undated ? 'old, or nobody has said when it was made' : 'over a week old'}. {waits ? 'Until you answer, orders for them wait for your yes instead of being accepted right away.' : `Until you answer, customers read that ${old.length === 1 ? 'it' : 'they'} may have run out.`}
      </p>
      <ul className="mt-2 divide-y divide-violet-200">
        {shown.map((item) => {
          const count = numberOf(item);
          const same = count === item.stock_quantity;
          // Only a day somebody counted on is called one.
          const at = (item.details as { counted_at?: string } | null)?.counted_at;
          return (
            <li key={item.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-2.5" data-testid={`old-count-${item.id}`}>
              <div className="min-w-0 flex-1 basis-40">
                <p className="truncate text-sm font-semibold text-app">{item.name}</p>
                <p className="text-xs text-app-secondary">{item.stock_quantity} left{at ? ` · counted ${dayText(at)}` : ' · not confirmed yet'}</p>
              </div>
              <form className="flex items-center gap-2" onSubmit={(event) => { event.preventDefault(); if (count !== null) void keep(item, count); }}>
                <input type="number" inputMode="numeric" min={0} max={MOST} step={1} aria-label={`How many of ${item.name} you have`} value={typed[item.id] ?? String(item.stock_quantity)}
                  onChange={(event) => setTyped((now) => ({ ...now, [item.id]: event.target.value }))} onFocus={(event) => event.currentTarget.select()} disabled={saving.has(item.id)}
                  className="h-11 w-20 rounded-lg border border-app-strong bg-surface px-3 text-sm text-app focus:border-violet-500 focus:ring-2 focus:ring-violet-500" />
                <button type="submit" disabled={count === null || saving.has(item.id)}
                  className="min-h-11 min-w-28 rounded-lg border border-violet-300 bg-surface px-3 text-sm font-semibold text-violet-700 hover:bg-violet-100 disabled:opacity-60">
                  {saving.has(item.id) ? 'Saving…' : count === 0 ? 'Sold out' : same || count === null ? 'Still right' : `Save ${count}`}
                </button>
              </form>
            </li>
          );
        })}
      </ul>
      <div className="mt-1 flex flex-wrap items-center gap-4">
        {untouched > 1 && <button type="button" disabled={busy} onClick={() => void keepAll()} className="min-h-11 text-sm font-semibold text-violet-700 hover:underline disabled:opacity-60">{`All ${untouched} are still right`}</button>}
        {!all && old.length > FIRST && <button type="button" onClick={() => setAll(true)} className="min-h-11 text-sm font-semibold text-violet-700 hover:underline">{`Show all ${old.length}`}</button>}
      </div>
      {notice && (
        <p className="mt-1 text-xs text-app-secondary">
          {notice.on ? 'We ask about these in one notice a week at most.' : 'You get no notice about these.'}{' '}
          <button type="button" disabled={switching} className="min-h-9 font-semibold text-violet-700 hover:underline disabled:opacity-60" data-testid="old-counts-notice"
            onClick={() => { setSwitching(true); void notice.set(!notice.on).finally(() => setSwitching(false)); }}>{notice.on ? 'Turn it off' : 'Ask me once a week'}</button>
        </p>
      )}
    </section>
  );
}
