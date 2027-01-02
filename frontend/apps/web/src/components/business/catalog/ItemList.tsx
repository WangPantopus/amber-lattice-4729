import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { Search } from 'lucide-react';
import * as api from '@pantopus/api';
import type { CatalogCategory, CatalogItem } from '@pantopus/api';
import type { TeamBatch } from '@pantopus/api/endpoints/storefrontOrders';
import { toast } from '@/components/ui/toast-store';
import { confirmStore } from '@/components/ui/confirm-store';
import { matchesTyped } from '@/lib/searchText';
import { priceLine } from '@/components/businessMap/format';
import { kindLabel } from '../shared/catalogItemForm';
import { setCatalogItemStatus } from '../shared/useBusinessCatalog';
import { useSellingLocations } from '../shared/SoldAt';
import { onlyAt } from '../shared/placeNames';
import OptionStock from './OptionStock';
import SizeRestock, { asksBySize } from './SizeRestock';
import StockSwitch, { SizeLine, SyncedPill } from '../shared/StockSwitch';
import BulkBar from './BulkBar';
import ItemShare from './ItemShare';
import { canBeBatch } from './batchTimes';

/** An item as the catalog lists it, with how it is booked online (serviceBooking.attachOwnerBooking). */
export type ItemRow = CatalogItem & { booking?: { on: boolean; pay_text: string | null } | null; batch?: TeamBatch;
  /** Its count is too old to go by; `by_hand`: the shop can say itself that it is still right (OldCounts). */
  old_count?: { note: string; by_hand: boolean };
  /** Counted by hand, and nobody has said when. */
  count_undated?: boolean };

// A catalog this long gets a search box and filters; a shorter one is read at a glance.
const LONG = 8;
// Rows drawn at a time: a shop's thousand items would hold the page up.
const STEP = 100;
// Items one change may name (the server's limit).
const MOST_AT_ONCE = 500;
const FIELD = 'h-10 rounded-lg border border-app-strong bg-surface px-3 text-sm text-app focus:ring-2 focus:ring-violet-500 focus:border-violet-500';
const LINK = 'py-1.5 text-xs text-violet-600 hover:text-violet-700';

type Shown = 'all' | 'active' | 'draft' | 'sold_out' | 'archived';

/** Where the list was when an item was opened to edit: coming back finds the same search and the same place, once. */
interface Place { words: string; state: Exclude<Shown, 'archived'>; category: string; limit: number; top: number }
const placeKey = (businessId: string) => `pantopus_catalog_place_${businessId}`;
function keepPlace(businessId: string, place: Place) {
  try { sessionStorage.setItem(placeKey(businessId), JSON.stringify(place)); } catch { /* the list opens at its top */ }
}
function keptPlace(businessId: string): Place | null {
  try { return JSON.parse(sessionStorage.getItem(placeKey(businessId)) || 'null') as Place | null; } catch { return null; }
}

export default function ItemList({ businessId, items, categories, canEdit, canManage, archived, onChanged, onDuplicate, onBatch = null, stock, booking, pageHref = null, ordering = false }: {
  businessId: string;
  items: ItemRow[];
  categories: CatalogCategory[];
  canEdit: boolean;
  canManage: boolean;
  /** What was archived is read only when asked for. */
  archived: { shown: boolean; items: ItemRow[]; loading: boolean; failed: boolean; show: (on: boolean) => void; retry: () => void };
  onChanged: () => void;
  onDuplicate: (item: ItemRow) => void;
  /** Opens an item's batch; null where nobody orders, or for someone who may not change items. */
  onBatch?: ((item: ItemRow) => void) | null;
  /** Null where nobody orders, or for someone who may not change it. */
  stock: { saving: string | null; toggle: (item: ItemRow, inStock: boolean) => void } | null;
  booking: { offered: (item: ItemRow) => boolean; open: (item: ItemRow) => void } | null;
  /** The business's public page, once it is published, and whether people order there: an item's own link. */
  pageHref?: string | null;
  ordering?: boolean;
}) {
  const [sharing, setSharing] = useState<ItemRow | null>(null);
  const [place] = useState(() => keptPlace(businessId));
  const [words, setWords] = useState(place?.words ?? '');
  const [state, setState] = useState<Exclude<Shown, 'archived'>>(place?.state ?? 'all');
  const [category, setCategory] = useState(place?.category ?? '');
  const [limit, setLimit] = useState(place?.limit ?? STEP);
  useEffect(() => {
    if (!place) return;
    try { sessionStorage.removeItem(placeKey(businessId)); } catch { /* read once more at worst */ }
    const frame = requestAnimationFrame(() => window.scrollTo(0, place.top));
    return () => cancelAnimationFrame(frame);
  }, [place, businessId]);
  const [picking, setPicking] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  // The item whose sizes are being asked for.
  const [asking, setAsking] = useState<string | null>(null);
  // For someone who may not change items: the item whose sizes are opened one by one instead, and how often that was asked.
  const [oneByOne, setOneByOne] = useState<{ id: string; times: number } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const showing: Shown = archived.shown ? 'archived' : state;
  const places = useSellingLocations(businessId);
  const categoryName = useMemo(() => new Map(categories.map((row) => [row.id, row.name])), [categories]);
  const source = archived.shown ? archived.items : items;
  const shown = useMemo(() => {
    return source.filter((item) => {
      if ((showing === 'active' || showing === 'draft') && item.status !== showing) return false;
      if (showing === 'sold_out' && !(item.is_orderable && item.in_stock === false)) return false;
      if (category && (item.category_id || 'none') !== category) return false;
      return matchesTyped(words, item.name, item.description, categoryName.get(item.category_id ?? ''), kindLabel(item.kind), ...(item.tags ?? []));
    });
  }, [source, showing, category, words, categoryName]);

  const drafts = items.filter((item) => item.status === 'draft').length;
  const soldOut = items.filter((item) => item.is_orderable && item.in_stock === false).length;
  const filtered = Boolean(words.trim() || category || showing !== 'all');
  const show = (next: Shown) => {
    archived.show(next === 'archived');
    if (next !== 'archived') setState(next);
    setPicked(new Set());
    setLimit(STEP);
  };
  const stopPicking = () => { setPicking(false); setPicked(new Set()); };

  /** One item shown, hidden, archived or put back, said by name. */
  const setStatus = async (item: ItemRow, status: 'active' | 'draft' | 'archived') => {
    if (busy) return;
    if (status === 'archived' && !(await confirmStore.open({
      title: `Archive ${item.name}?`, description: 'It goes off your page. You can put it back from Archived.', confirmLabel: 'Archive', variant: 'destructive',
    }))) return;
    setBusy(item.id);
    try {
      await setCatalogItemStatus(businessId, item.id, status);
      toast.success(status === 'archived' ? `${item.name} is archived.` : status === 'draft' ? `${item.name} is a draft now, off your page.` : `${item.name} is on your page.`);
      onChanged();
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'That didn’t go through. Please try again.');
    } finally {
      setBusy(null);
    }
  };

  const toggle = (id: string) => setPicked((now) => {
    const next = new Set(now);
    if (!next.delete(id)) next.add(id);
    return next;
  });
  // What is picked and still on the list: a search narrowed since then never changes what can't be seen.
  const chosen = shown.filter((item) => picked.has(item.id));
  const allShown = shown.slice(0, MOST_AT_ONCE);
  const everyOne = allShown.length > 0 && allShown.every((item) => picked.has(item.id));
  const options: { key: Shown; label: string }[] = [
    { key: 'all', label: `All (${items.length})` },
    { key: 'active', label: `On your page (${items.length - drafts})` },
    ...(drafts || state === 'draft' ? [{ key: 'draft' as const, label: `Drafts (${drafts})` }] : []),
    ...(soldOut || state === 'sold_out' ? [{ key: 'sold_out' as const, label: `Sold out (${soldOut})` }] : []),
    { key: 'archived', label: 'Archived' },
  ];

  return (
    <div className="space-y-3">
      {(items.length > 0 || archived.shown || archived.items.length > 0) && (
        <div className="flex flex-wrap items-center gap-2" data-testid="catalog-filters">
          {(source.length > LONG || words) && (
            <div className="relative min-w-[200px] flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-app-muted" aria-hidden />
              <input autoCorrect="off" type="search" value={words} onChange={(e) => { setWords(e.target.value); setLimit(STEP); }} placeholder="Search your items" aria-label="Search your items" className={`${FIELD} w-full pl-9`} />
            </div>
          )}
          <select value={showing} onChange={(e) => show(e.target.value as Shown)} aria-label="Which items" className={FIELD}>
            {options.map((option) => <option key={option.key} value={option.key}>{option.label}</option>)}
          </select>
          {categories.length > 0 && (
            <select value={category} onChange={(e) => { setCategory(e.target.value); setLimit(STEP); }} aria-label="Category" className={FIELD}>
              <option value="">Every category</option>
              {categories.map((row) => <option key={row.id} value={row.id}>{row.name}</option>)}
              <option value="none">No category</option>
            </select>
          )}
          {canEdit && source.length > 1 && (
            <button type="button" onClick={() => (picking ? stopPicking() : setPicking(true))} aria-pressed={picking}
              className="ml-auto h-10 rounded-lg border border-app-strong px-3 text-sm font-medium text-app-strong hover:bg-surface-raised">{picking ? 'Done selecting' : 'Select'}</button>
          )}
        </div>
      )}

      {picking && (
        <BulkBar businessId={businessId} chosen={chosen} categories={categories} places={places ?? []} archived={archived.shown} canManage={canManage}
          allPicked={everyOne} allCount={allShown.length} onAll={() => setPicked(everyOne ? new Set() : new Set(allShown.map((item) => item.id)))}
          onDone={() => { stopPicking(); onChanged(); }} />
      )}

      {archived.shown && archived.loading ? (
        <p role="status" className="rounded-xl border border-app bg-surface p-6 text-center text-sm text-app-secondary">Loading archived items…</p>
      ) : archived.shown && archived.failed ? (
        <div role="alert" className="rounded-xl border border-app bg-surface p-6 text-center text-sm text-app-secondary">
          We couldn’t load your archived items. <button type="button" onClick={archived.retry} className="font-semibold text-violet-600 hover:underline">Try again</button>
        </div>
      ) : shown.length === 0 ? (
        <div className="rounded-xl border border-app bg-surface p-6 text-center text-app-secondary">
          {archived.shown && !archived.items.length ? 'Nothing is archived. Items you archive wait here, and you can put them back.'
            : filtered ? 'No items match.' : `No catalog items yet.${canEdit ? ' Add services, products, or menu items.' : ''}`}
        </div>
      ) : (
        <div className="rounded-xl border border-app bg-surface divide-y divide-app">
          {shown.slice(0, limit).map((item) => {
            const off = item.status !== 'active';
            const soldAt = item.available_at_location_ids?.length && places ? item.available_at_location_ids : null;
            const nowhere = Boolean(soldAt && places?.length && !places.some((row) => soldAt.includes(row.id)));
            const only = soldAt && places && !nowhere ? onlyAt(soldAt, places) : null;
            const price = priceLine(item.price_cents, item.price_max_cents, item.price_unit, item.currency);
            return (
              <div key={item.id} className="p-4" data-testid={`catalog-item-${item.id}`}>
              <div className="flex items-start gap-3">
                {picking && <input type="checkbox" checked={picked.has(item.id)} onChange={() => toggle(item.id)} aria-label={`Select ${item.name}`} className="mt-4 h-4 w-4 shrink-0" />}
                {item.image_url
                  /* eslint-disable-next-line @next/next/no-img-element */
                  ? <img src={item.image_url} alt="" loading="lazy" className={`h-12 w-12 shrink-0 rounded-lg border border-app object-cover ${off ? 'opacity-60' : ''}`} />
                  : <span aria-hidden className="flex h-12 w-12 shrink-0 items-center justify-center rounded-lg bg-surface-muted text-sm font-semibold text-app-muted">{item.name.trim().charAt(0).toUpperCase()}</span>}
                <div className="flex min-w-0 flex-1 flex-col gap-x-3 gap-y-2 sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span className="text-sm font-medium text-app">{item.name}</span>
                      {item.is_featured && <span className="text-[10px] font-semibold text-amber-700 bg-amber-50 border border-amber-200 rounded-full px-2 py-0.5">Featured</span>}
                      <SyncedPill item={item} />
                      {item.status === 'draft' && <span className="text-[10px] font-semibold text-app-secondary bg-surface-muted border border-app rounded-full px-2 py-0.5">Draft</span>}
                    </div>
                    <div className="text-xs text-app-secondary">
                      <span>{kindLabel(item.kind)}</span>
                      {categoryName.get(item.category_id ?? '') && <span> · {categoryName.get(item.category_id ?? '')}</span>}
                      {item.duration_minutes ? <span> · {item.duration_minutes} min</span> : null}
                      {only && <span> · {only}</span>}
                      {nowhere && <span className="font-medium text-amber-700"> · Its location was removed. Edit it to choose where it’s sold.</span>}
                      {booking && item.booking?.on && <span className="text-emerald-700"> · Booked online{item.booking.pay_text && <span className="hidden sm:inline">, {item.booking.pay_text}</span>}</span>}
                    </div>
                    {item.batch && <div className={`text-xs ${item.batch.state === 'open' ? 'text-app-strong' : 'text-app-muted'}`} data-testid={`batch-line-${item.id}`}>
                      <span className="block">Batch: {item.batch.pickup_line}</span><span className="block">{item.batch.state === 'off' ? 'Orders stopped' : item.batch.order_line}</span></div>}
                    <SizeLine item={item} />
                    {!picking && !archived.shown && stock && item.is_orderable && (!item.batch || item.batch.state === 'open') && <OptionStock businessId={businessId} item={item} request={oneByOne?.id === item.id ? oneByOne.times : 0} />}
                  </div>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 sm:justify-end">
                    {price && <span className="text-sm font-semibold text-app-strong">{price}</span>}
                    {!picking && !archived.shown && stock && item.is_orderable && (!item.batch || item.batch.state === 'open') && (
                      <StockSwitch item={item} busy={stock.saving === item.id} onToggle={(inStock) => {
                        // A batch is so many: back in stock, it asks how many. Counted by size, it asks how many of each.
                        if (inStock && onBatch && item.batch?.state === 'open' && !((item.stock_quantity ?? 0) > 0)) onBatch(item);
                        else if (!inStock || !asksBySize(item)) stock.toggle(item, inStock);
                        // Who may change items gives every size at once; who may only switch stock counts them one by one.
                        else if (canEdit) setAsking(item.id);
                        else setOneByOne((now) => ({ id: item.id, times: (now?.times ?? 0) + 1 }));
                      }} />
                    )}
                    {!picking && !archived.shown && booking?.offered(item) && (
                      <button type="button" onClick={() => booking.open(item)} data-testid={`service-booking-${item.id}`} className={LINK} aria-label={`Online booking for ${item.name}`}>Booking</button>
                    )}
                    {!picking && !archived.shown && onBatch && (item.batch || canBeBatch(item)) && (
                      <button type="button" onClick={() => onBatch(item)} data-testid={`batch-${item.id}`} className={LINK} aria-label={item.batch ? `The batch of ${item.name}` : `Offer a batch of ${item.name}`}>Batch</button>
                    )}
                    {!picking && !archived.shown && (
                      <button type="button" onClick={() => setSharing(item)} className={LINK} aria-label={`Link and code for ${item.name}`}>Link</button>
                    )}
                    {!picking && canEdit && !archived.shown && (
                      <>
                        <Link href={`/app/business/${businessId}/catalog/${item.id}/edit`} onClick={() => keepPlace(businessId, { words, state, category, limit, top: window.scrollY })}
                          className={LINK} aria-label={`Edit ${item.name}`}>Edit</Link>
                        <button type="button" onClick={() => onDuplicate(item)} className={LINK} aria-label={`Copy ${item.name} into a new item`}>Copy</button>
                        <button type="button" disabled={busy === item.id} onClick={() => void setStatus(item, off ? 'active' : 'draft')} className={`${LINK} disabled:opacity-50`} aria-label={off ? `Show ${item.name} on your page` : `Hide ${item.name} from your page`}>{off ? 'Show' : 'Hide'}</button>
                      </>
                    )}
                    {!picking && canEdit && archived.shown && (
                      <button type="button" disabled={busy === item.id} onClick={() => void setStatus(item, 'active')} className={`${LINK} font-semibold disabled:opacity-50`} aria-label={`Put ${item.name} back on your page`}>Put back</button>
                    )}
                    {!picking && canManage && !archived.shown && (
                      <button type="button" disabled={busy === item.id} onClick={() => void setStatus(item, 'archived')} aria-label={`Archive ${item.name}`} className="py-1.5 text-xs text-red-500 hover:text-red-700 disabled:opacity-50">Archive</button>
                    )}
                  </div>
                </div>
              </div>
              {asking === item.id && !picking && <SizeRestock businessId={businessId} item={item} onClose={() => setAsking(null)} />}
              </div>
            );
          })}
        </div>
      )}
      {sharing && <ItemShare item={items.find((row) => row.id === sharing.id) ?? sharing} pageHref={pageHref} ordering={ordering} onClose={() => setSharing(null)} />}
      {shown.length > limit && (
        <button type="button" onClick={() => setLimit(limit + STEP)} className="w-full rounded-xl border border-app bg-surface py-3 text-sm font-semibold text-violet-600 hover:bg-surface-raised">
          Show more ({shown.length - limit} left)
        </button>
      )}
    </div>
  );
}
