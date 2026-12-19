import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import dynamic from 'next/dynamic';
import { useQuery } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, Sparkles } from 'lucide-react';
import * as api from '@pantopus/api';
import type { CommerceSettings } from '@pantopus/api/endpoints/storefrontOrders';
import type { PosConnectionSummary } from '@pantopus/api/endpoints/posSync';
import { toast } from '@/components/ui/toast-store';
import { confirmStore } from '@/components/ui/confirm-store';
import { priceLine } from '@/components/businessMap/format';
import CatalogItemFields from '../shared/CatalogItemFields';
import CatalogCategories from '../shared/CatalogCategories';
import { catalogItemFields, catalogItemForm, kindLabel } from '../shared/catalogItemForm';
import { launchFeatures, webFeatureFlags } from '@/lib/featureFlags';
import StockSwitch, { SyncedPill } from '../shared/StockSwitch';
import { useBusinessCatalog, useStockSwitch } from '../shared/useBusinessCatalog';
import { keptImport, LanePicker } from '../catalog/ImportCatalog';
import type { Lane } from '../catalog/importWords';
import type { PosReturn } from '../catalog/PosPanel';
import { useRegisters } from '../catalog/posCache';

const ServiceBookingSheet = dynamic(() => import('../booking/ServiceBookingSheet'), { ssr: false });
const ImportCatalog = dynamic(() => import('../catalog/ImportCatalog'), { ssr: false });
const POS_NAME: Record<string, string> = { square: 'Square', shopify: 'Shopify', stripe_products: 'Stripe Products' };

// Launch cut #5 (Public scheduling): while it is off, no service offers online booking.
const bookingAvailable = launchFeatures.publicScheduling && webFeatureFlags.scheduling;
// What customers can book a time for.
const BOOKABLE = new Set(['service', 'class', 'rental']);

const QUIET = 'px-3 py-1.5 rounded-lg border border-app-strong text-sm font-medium text-app-strong hover:bg-surface-raised transition disabled:opacity-50';

type CatalogStockRow = Parameters<typeof StockSwitch>[0]['item'];

interface CatalogTabProps {
  catalog: Record<string, any>[];
  businessId: string;
  onUpdate: () => void;
  canEdit: boolean;
  canManage: boolean;
  /** How the business takes orders (Wave D); null from an older server, and then nothing of ordering or importing shows. */
  commerce?: CommerceSettings | null;
  /** May mark an item sold out: the counter's staff may, without changing the catalog. */
  canStock?: boolean;
  /** Null from a server that connects no registers: that way of importing isn't offered. */
  posConnections?: PosConnectionSummary[] | null;
  website?: string | null;
  pageHref?: string | null;
  payoutsHref?: string | null;
  /** What a link asks for: an import to start, or the way back from a register's own page. */
  startImport?: Lane | null;
  /** Read the website at once: the tap that asked for it has been made. */
  readNow?: boolean;
  posReturn?: PosReturn | null;
  onLinkRead?: () => void;
}

export default function CatalogTab({ catalog: initialCatalog, businessId, onUpdate, canEdit, canManage, commerce = null, canStock = false, posConnections = null, website, pageHref = null, payoutsHref = null, startImport = null, readNow = false, posReturn = null, onLinkRead }: CatalogTabProps) {
  const [showAdd, setShowAdd] = useState(false);
  const [showCategories, setShowCategories] = useState(false);
  const [addForm, setAddForm] = useState(() => catalogItemForm());
  const [saving, setSaving] = useState(false);
  // One id per intended item, reused when the same item is retried, so a lost reply can't add it twice.
  const pendingCreate = useRef<{ draft: string; id: string } | null>(null);

  // Which services are booked online comes with the same list, while scheduling is on.
  const [bookingFor, setBookingFor] = useState<{ id: string; name: string } | null>(null);
  const list = useBusinessCatalog(businessId);
  const categoriesQuery = useQuery({
    queryKey: ['business-catalog-categories', businessId],
    queryFn: async () => (await api.businesses.getCatalogCategories(businessId)).categories || [],
    staleTime: 0,
    retry: false,
  });
  const categories = categoriesQuery.data || [];
  // The dashboard's rows stand in until the whole list is read, and if it can't be.
  const items: Record<string, any>[] = list.data || initialCatalog;
  const bookable = bookingAvailable && items.some((item) => BOOKABLE.has(item.kind));
  const bookingOf = (item: Record<string, any>) => item.booking as { on: boolean; pay_text: string | null } | null | undefined;
  const categoryName = (id: string | null | undefined) => categories.find((category) => category.id === id)?.name;

  const readAgain = () => { void list.refetch(); onUpdate(); };

  // Wave D: bringing a catalog in, and what is sold out.
  const importOn = canEdit && commerce !== null;
  const stock = useStockSwitch(businessId);
  const registers = useRegisters(businessId, posConnections);
  const [importing, setImporting] = useState<{ lane: Lane | null; resume: string | null } | null>(null);
  useEffect(() => {
    if (importOn && (startImport || posReturn)) setImporting({ lane: posReturn ? 'pos' : startImport, resume: null });
  }, [importOn, startImport, posReturn]);
  const [unfinished, setUnfinished] = useState<string | null>(() => (importOn ? keptImport(businessId) : null));
  const { refetch: readItems } = list;
  const { refetch: readCategories } = categoriesQuery;
  const importedSome = useCallback(() => { void readItems(); void readCategories(); }, [readItems, readCategories]);
  const closeImport = () => { setImporting(null); setUnfinished(keptImport(businessId)); onLinkRead?.(); };

  // Putting the items in order: moved here first, saved together with Done.
  const [order, setOrder] = useState<string[] | null>(null);
  const shown = order ? order.map((id) => items.find((item) => item.id === id)).filter((item): item is Record<string, any> => Boolean(item)) : items;
  const move = (index: number, by: 1 | -1) => setOrder((now) => {
    if (!now || !now[index + by]) return now;
    const next = [...now];
    [next[index], next[index + by]] = [next[index + by], next[index]];
    return next;
  });
  const saveOrder = async () => {
    if (!order) return;
    const changed = order.some((id, index) => items[index]?.id !== id);
    if (!changed) { setOrder(null); return; }
    setSaving(true);
    try {
      await api.businesses.reorderCatalogItems(businessId, shown.map((item, index) => ({ id: item.id, sort_order: index + 1 })));
      await list.refetch();
      onUpdate();
      setOrder(null);
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'Failed to save the order');
    } finally {
      setSaving(false);
    }
  };

  const addItem = async () => {
    const checked = catalogItemFields(addForm, commerce !== null);
    if (!checked.fields) { toast.error(checked.error); return; }
    setSaving(true);
    try {
      const last = Math.max(0, ...items.map((item) => item.sort_order || 0));
      const draft = JSON.stringify(checked.fields);
      if (pendingCreate.current?.draft !== draft) pendingCreate.current = { draft, id: crypto.randomUUID() };
      // A new item goes last. Fields left empty are left out.
      const filled = Object.fromEntries(Object.entries(checked.fields).filter(([, value]) => value !== null && value !== ''));
      await api.businesses.createCatalogItem(businessId, { ...filled, name: checked.fields.name, sort_order: last + 1, client_request_id: pendingCreate.current.id });
      pendingCreate.current = null;
      setShowAdd(false);
      setAddForm(catalogItemForm());
      readAgain();
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : 'Failed';
      toast.error(msg);
    } finally {
      setSaving(false);
    }
  };

  const removeItem = async (itemId: string) => {
    const yes = await confirmStore.open({ title: 'Archive this item?', confirmLabel: 'Archive', variant: 'destructive' });
    if (!yes) return;
    try {
      await api.businesses.deleteCatalogItem(businessId, itemId);
      readAgain();
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : 'Failed';
      toast.error(msg);
    }
  };

  return (
    <div className="space-y-4">
      {!canManage && !canEdit && <p className="text-sm text-app-secondary">You have view-only access to this section.</p>}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-semibold text-app">Catalog</h2>
        <div className="flex flex-wrap items-center gap-2">
          {order ? (
            <>
              <button onClick={() => setOrder(null)} disabled={saving} className={QUIET}>Cancel</button>
              <button onClick={() => void saveOrder()} disabled={saving} className="px-3 py-1.5 rounded-lg bg-violet-600 text-white text-sm font-semibold hover:bg-violet-700 transition disabled:opacity-50">
                {saving ? 'Saving…' : 'Done'}
              </button>
            </>
          ) : (
            <>
              {/* Until the whole list is read its order isn't known. */}
              {canEdit && list.data && items.length > 1 && <button onClick={() => { setShowAdd(false); setOrder(items.map((item) => item.id)); }} className={QUIET}>Reorder</button>}
              {canManage && <button onClick={() => setShowCategories(!showCategories)} aria-expanded={showCategories} className={QUIET}>Categories</button>}
              {importOn && items.length > 0 && <button onClick={() => setImporting({ lane: null, resume: null })} className={QUIET} data-testid="open-import">Import</button>}
              {canEdit && <button
                onClick={() => setShowAdd(!showAdd)}
                className="px-3 py-1.5 rounded-lg bg-violet-600 text-white text-sm font-semibold hover:bg-violet-700 transition"
              >
                {showAdd ? 'Cancel' : 'Add item'}
              </button>}
            </>
          )}
        </div>
      </div>

      {importOn && !order && unfinished && !importing && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-violet-200 bg-violet-50 p-4" data-testid="import-unfinished">
          <p className="text-sm font-semibold text-app">You have an import to check and publish.</p>
          <button onClick={() => setImporting({ lane: null, resume: unfinished })} className="px-3 py-1.5 rounded-lg bg-violet-600 text-white text-sm font-semibold hover:bg-violet-700">Go on with it</button>
        </div>
      )}
      {importOn && !order && list.data && items.length === 0 && !showAdd && (
        <section className="rounded-2xl border border-violet-200 bg-app-business-bg p-5" aria-labelledby="import-card" data-testid="import-card">
          <h3 id="import-card" className="flex items-center gap-2 text-base font-bold text-app"><Sparkles className="h-5 w-5 text-app-business" aria-hidden /> Import your catalog in 60 seconds</h3>
          <p className="mb-4 mt-1 max-w-2xl text-sm text-app-secondary">Pick anything you already have. Pantopus reads the items, prices, options and photos, and you check them once before they go on your page.</p>
          <LanePicker registers={posConnections !== null} onPick={(lane) => setImporting({ lane, resume: null })} />
        </section>
      )}
      {importOn && !order && registers.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-app bg-surface px-4 py-3 text-sm" data-testid="pos-summary">
          <span className="text-app">
            {registers.map((row) => `${POS_NAME[row.provider] ?? row.provider}${row.status === 'needs_reauth' ? ' needs you to sign in again' : ` is connected · ${row.synced_items_count ?? 0} items`}`).join(' · ')}
          </span>
          <button onClick={() => setImporting({ lane: 'pos', resume: null })} className="font-semibold text-violet-600 hover:underline">Manage</button>
        </div>
      )}

      {canManage && showCategories && !order && (
        <CatalogCategories businessId={businessId} categories={categories} countOf={(id) => items.filter((item) => item.category_id === id).length}
          onChanged={() => { void categoriesQuery.refetch(); void list.refetch(); }} />
      )}

      {canEdit && showAdd && !order && (
        <div className="rounded-xl border border-violet-200 bg-violet-50 p-5 space-y-3">
          <CatalogItemFields form={addForm} onChange={(change) => setAddForm((now) => ({ ...now, ...change }))} categories={categories} ordering={commerce !== null} />
          <button onClick={addItem} disabled={saving} className="px-4 py-2 rounded-lg bg-violet-600 text-white text-sm font-semibold hover:bg-violet-700 disabled:opacity-50">
            {saving ? 'Adding…' : 'Add Item'}
          </button>
        </div>
      )}

      {items.length === 0 ? (
        <div className="rounded-xl border border-app bg-surface p-6 text-center text-app-secondary">
          No catalog items yet.{canEdit ? ' Add services, products, or menu items.' : ''}
        </div>
      ) : (
        <div className="rounded-xl border border-app bg-surface divide-y divide-app">
          {shown.map((item, index) => (
            <div key={item.id} className={`p-4 flex gap-x-3 gap-y-2 ${order ? 'items-center justify-between' : 'flex-col sm:flex-row sm:items-center sm:justify-between'}`} data-testid={`catalog-item-${item.id}`}>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="text-sm font-medium text-app">{item.name}</span>
                  {item.is_featured && (
                    <span className="text-[10px] font-semibold text-amber-700 bg-amber-50 border border-amber-200 rounded-full px-2 py-0.5">
                      Featured
                    </span>
                  )}
                  <SyncedPill item={item} />
                  {item.status === 'draft' && (
                    <span className="text-[10px] font-semibold text-app-secondary bg-surface-muted border border-app rounded-full px-2 py-0.5">
                      Draft
                    </span>
                  )}
                </div>
                <div className="text-xs text-app-secondary">
                  <span className="capitalize">{kindLabel(item.kind)}</span>
                  {categoryName(item.category_id) && <span> · {categoryName(item.category_id)}</span>}
                  {item.duration_minutes ? <span> · {item.duration_minutes} min</span> : null}
                  {bookable && bookingOf(item)?.on && <span className="text-emerald-700"> · Booked online{bookingOf(item)?.pay_text && <span className="hidden sm:inline">, {bookingOf(item)?.pay_text}</span>}</span>}
                </div>
              </div>
              {order ? (
                <div className="flex items-center gap-1">
                  <button type="button" onClick={() => move(index, -1)} disabled={saving || index === 0} aria-label={`Move ${item.name} up`}
                    className="rounded-lg border border-app p-2 text-app-strong hover:bg-surface-raised disabled:opacity-30"><ArrowUp className="h-4 w-4" aria-hidden /></button>
                  <button type="button" onClick={() => move(index, 1)} disabled={saving || index === shown.length - 1} aria-label={`Move ${item.name} down`}
                    className="rounded-lg border border-app p-2 text-app-strong hover:bg-surface-raised disabled:opacity-30"><ArrowDown className="h-4 w-4" aria-hidden /></button>
                </div>
              ) : (
              <div className="flex flex-wrap items-center justify-end gap-x-3 gap-y-1">
                {item.price_cents != null && (
                  <span className="text-sm font-semibold text-app-strong">{priceLine(item.price_cents, item.price_max_cents, item.price_unit, item.currency)}</span>
                )}
                {commerce && item.is_orderable && (canStock || canEdit) && (
                  <StockSwitch item={item as CatalogStockRow} busy={stock.saving === item.id} onToggle={(inStock) => void stock.toggle(item as CatalogStockRow, inStock)} />
                )}
                {bookable && BOOKABLE.has(item.kind) && (
                  <button type="button" onClick={() => setBookingFor({ id: item.id, name: item.name })} data-testid={`service-booking-${item.id}`}
                    className="text-xs text-violet-600 hover:text-violet-700" aria-label={`Online booking for ${item.name}`}>
                    Booking
                  </button>
                )}
                {canEdit && <Link
                  href={`/app/business/${businessId}/catalog/${item.id}/edit`}
                  className="text-xs text-violet-600 hover:text-violet-700"
                  aria-label={`Edit ${item.name}`}
                >
                  Edit
                </Link>}
                {canManage && <button onClick={() => removeItem(item.id)} className="text-xs text-red-500 hover:text-red-700">
                  Archive
                </button>}
              </div>
              )}
            </div>
          ))}
        </div>
      )}
      {bookingFor && (
        <ServiceBookingSheet businessId={businessId} item={bookingFor} onClose={() => setBookingFor(null)} onChanged={() => { void list.refetch(); }} />
      )}
      {importing && (
        <ImportCatalog businessId={businessId} website={website} startLane={importing.lane} readNow={readNow} resumeJobId={importing.resume} settings={commerce} pageHref={pageHref} payoutsHref={payoutsHref}
          registers={posConnections !== null} canManage={canManage} posReturn={posReturn} onClose={closeImport} onPublished={importedSome} />
      )}
    </div>
  );
}
