import { useCallback, useEffect, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { useQuery } from '@tanstack/react-query';
import { Sparkles } from 'lucide-react';
import * as api from '@pantopus/api';
import type { CatalogItem } from '@pantopus/api';
import type { CommerceSettings } from '@pantopus/api/endpoints/storefrontOrders';
import type { PosConnectionSummary } from '@pantopus/api/endpoints/posSync';
import { toast } from '@/components/ui/toast-store';
import CatalogItemFields from '../shared/CatalogItemFields';
import CatalogCategories from '../shared/CatalogCategories';
import { catalogItemCopy, catalogItemFields, catalogItemForm } from '../shared/catalogItemForm';
import { launchFeatures, webFeatureFlags } from '@/lib/featureFlags';
import { useArchivedItems, useBusinessCatalog, useStockSwitch } from '../shared/useBusinessCatalog';
import ItemList, { type ItemRow } from '../catalog/ItemList';
import ItemOrder from '../catalog/ItemOrder';
import OrderableNotice, { OrderableDrawer } from '../orders/WhatPeopleCanOrder';
import OldCounts from '../catalog/OldCounts';
import { keptImport, LanePicker } from '../catalog/ImportCatalog';
import type { Lane } from '../catalog/importWords';
import type { PosReturn } from '../catalog/PosPanel';
import { useRegisters } from '../catalog/posCache';

const ServiceBookingSheet = dynamic(() => import('../booking/ServiceBookingSheet'), { ssr: false });
const OfferBatch = dynamic(() => import('../catalog/OfferBatch'), { ssr: false });
const ImportCatalog = dynamic(() => import('../catalog/ImportCatalog'), { ssr: false });
const POS_NAME: Record<string, string> = { square: 'Square', shopify: 'Shopify', stripe_products: 'Stripe Products' };

// Launch cut #5 (Public scheduling): while it is off, no service offers online booking.
const bookingAvailable = launchFeatures.publicScheduling && webFeatureFlags.scheduling;
// What customers can book a time for.
const BOOKABLE = new Set(['service', 'class', 'rental']);

const QUIET = 'px-3 py-1.5 rounded-lg border border-app-strong text-sm font-medium text-app-strong hover:bg-surface-raised transition disabled:opacity-50';

interface CatalogTabProps {
  catalog: Record<string, any>[];
  businessId: string;
  onUpdate: () => void;
  canEdit: boolean;
  canManage: boolean;
  /** How the business takes orders (Wave D); null from an older server, and then nothing of ordering or importing shows. */
  commerce?: CommerceSettings | null;
  /** The settings as they are by now, after items were switched on here. */
  onCommerce?: (settings: CommerceSettings) => void;
  /** May mark an item sold out: the counter's staff may, without changing the catalog. */
  canStock?: boolean;
  /** Null from a server that connects no registers: that way of importing isn't offered. */
  posConnections?: PosConnectionSummary[] | null;
  website?: string | null;
  /** What a first item is taken to be: a café's is on its menu. */
  firstKind?: string;
  pageHref?: string | null;
  payoutsHref?: string | null;
  /** What a link asks for: an import to start, or the way back from a register's own page. */
  startImport?: Lane | null;
  /** Read the website at once: the tap that asked for it has been made. */
  readNow?: boolean;
  posReturn?: PosReturn | null;
  onLinkRead?: () => void;
}

export default function CatalogTab({ catalog: initialCatalog, businessId, onUpdate, canEdit, canManage, commerce = null, onCommerce, canStock = false, posConnections = null, website, firstKind = 'service', pageHref = null, payoutsHref = null, startImport = null, readNow = false, posReturn = null, onLinkRead }: CatalogTabProps) {
  const [showAdd, setShowAdd] = useState(false);
  const [showCategories, setShowCategories] = useState(false);
  const [addForm, setAddForm] = useState(() => catalogItemForm({ kind: firstKind as CatalogItem['kind'] }));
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
  const items = (list.data || initialCatalog) as ItemRow[];
  const [showArchived, setShowArchived] = useState(false);
  // Read too when nothing is listed: when everything was archived, that is where it all is.
  const archived = useArchivedItems(businessId, showArchived || (list.data?.length === 0));
  const bookable = bookingAvailable && items.some((item) => BOOKABLE.has(item.kind));

  /** A new item starts as what this business sells most of. */
  const blankForm = () => {
    const kinds = new Map<string, number>();
    for (const item of items) kinds.set(item.kind, (kinds.get(item.kind) || 0) + 1);
    const [most] = [...kinds].sort((a, b) => b[1] - a[1]);
    const form = catalogItemForm({ kind: (most?.[0] || firstKind) as CatalogItem['kind'] });
    // Where people order, what is added can be ordered: the box starts ticked, and counts once there is one price.
    return commerce?.ordering_enabled ? { ...form, is_orderable: true, orderable_auto: true } : form;
  };

  const readAgain = () => { void list.refetch(); if (showArchived) void archived.refetch(); onUpdate(); };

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

  // Putting the items in order: moved on a list of its own, saved together with Done.
  const [ordering, setOrdering] = useState(false);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [choosing, setChoosing] = useState(false);
  // "Offer a batch": of one item, or with the item still to be chosen.
  const [batchOf, setBatchOf] = useState<{ item: ItemRow | null } | null>(null);
  const addPanel = useRef<HTMLDivElement>(null);
  const duplicate = (item: ItemRow) => {
    setAddForm(catalogItemCopy(item));
    setShowAdd(true);
    requestAnimationFrame(() => addPanel.current?.scrollIntoView({ block: 'start', behavior: 'smooth' }));
  };

  const setNotice = async (on: boolean) => {
    try {
      onCommerce?.((await api.storefrontOrders.updateCommerceSettings(businessId, { old_count_notice: on })).commerce_settings);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'That didn’t go through. Please try again.');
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
      setAddForm(blankForm());
      toast.success(`${checked.fields.name} is added${checked.fields.status === 'draft' ? ' as a draft' : ''}.`);
      readAgain();
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : 'Failed';
      toast.error(msg);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      {!canManage && !canEdit && <p className="text-sm text-app-secondary">You have view-only access to this section.</p>}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-semibold text-app">Catalog</h2>
        <div className="flex flex-wrap items-center gap-2">
          {!ordering && (
            <>
              {/* Until the whole list is read its order isn't known. */}
              {canEdit && list.data && items.length > 1 && <button onClick={() => { setShowAdd(false); setShowArchived(false); setOrdering(true); }} className={QUIET}>Reorder</button>}
              {canManage && <button onClick={() => setShowCategories(!showCategories)} aria-expanded={showCategories} className={QUIET}>Categories</button>}
              {importOn && items.length > 0 && <button onClick={() => setImporting({ lane: null, resume: null })} className={QUIET} data-testid="open-import">Import</button>}
              {importOn && <button onClick={() => setBatchOf({ item: null })} className={QUIET} data-testid="offer-batch">Offer a batch</button>}
              {canEdit && <button
                onClick={() => { setAddForm(blankForm()); setShowAdd(!showAdd); }}
                className="px-3 py-1.5 rounded-lg bg-violet-600 text-white text-sm font-semibold hover:bg-violet-700 transition"
              >
                {showAdd ? 'Cancel' : 'Add item'}
              </button>}
            </>
          )}
        </div>
      </div>

      {canEdit && !ordering && <OrderableNotice settings={commerce} canChoose onChoose={() => setChoosing(true)} />}
      {importOn && !ordering && unfinished && !importing && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-violet-200 bg-violet-50 p-4" data-testid="import-unfinished">
          <p className="text-sm font-semibold text-app">You have an import to check and publish.</p>
          <button onClick={() => setImporting({ lane: null, resume: unfinished })} className="px-3 py-1.5 rounded-lg bg-violet-600 text-white text-sm font-semibold hover:bg-violet-700">Go on with it</button>
        </div>
      )}
      {importOn && !ordering && list.data && items.length === 0 && !showAdd && (
        <section className="rounded-2xl border border-violet-200 bg-app-business-bg p-5" aria-labelledby="import-card" data-testid="import-card">
          <h3 id="import-card" className="flex items-center gap-2 text-base font-bold text-app"><Sparkles className="h-5 w-5 text-app-business" aria-hidden /> Import your catalog in 60 seconds</h3>
          <p className="mb-4 mt-1 max-w-2xl text-sm text-app-secondary">Pick anything you already have. Pantopus reads the items, prices, options and photos, and you check them once before they go on your page.</p>
          <LanePicker registers={posConnections !== null} onPick={(lane) => setImporting({ lane, resume: null })} />
        </section>
      )}
      {commerce?.ordering_enabled && !ordering && (canStock || canEdit) && <OldCounts businessId={businessId} items={items} waits={commerce.auto_accept_prepaid === true && commerce.prepaid_enabled === true}
        notice={commerce.can_edit && commerce.old_count_notice !== undefined ? { on: commerce.old_count_notice, set: setNotice } : null} />}
      {importOn && !ordering && registers.length > 0 && (
        <div className="flex items-center justify-between gap-3 rounded-xl border border-app bg-surface px-4 py-3 text-sm" data-testid="pos-summary">
          <span className="min-w-0 text-app">
            {registers.map((row) => `${POS_NAME[row.provider] ?? row.provider}${row.status === 'needs_reauth' ? ' needs you to sign in again' : ` is connected · ${row.synced_items_count ?? 0} items`}`).join(' · ')}
            {registers.map((row) => row.place_problem && <span key={row.provider} role="status" className="mt-1 block text-amber-700" data-testid="pos-place-closed">{row.place_problem}</span>)}
          </span>
          <button onClick={() => setImporting({ lane: 'pos', resume: null })} className="font-semibold text-violet-600 hover:underline">Manage</button>
        </div>
      )}

      {canManage && showCategories && !ordering && (
        <CatalogCategories businessId={businessId} categories={categories} countOf={(id) => items.filter((item) => item.category_id === id).length}
          onChanged={() => { void categoriesQuery.refetch(); void list.refetch(); }} />
      )}

      {canEdit && showAdd && !ordering && (
        <div ref={addPanel} className="scroll-mt-20 rounded-xl border border-violet-200 bg-violet-50 p-5 space-y-3">
          <CatalogItemFields businessId={businessId} form={addForm} onChange={(change) => setAddForm((now) => ({ ...now, ...change }))} categories={categories} ordering={commerce !== null}
            onPhotoBusy={setPhotoBusy} onCategoryAdded={canManage ? () => { void categoriesQuery.refetch(); } : undefined} />
          <button onClick={addItem} disabled={saving || photoBusy} className="px-4 py-2 rounded-lg bg-violet-600 text-white text-sm font-semibold hover:bg-violet-700 disabled:opacity-50">
            {saving ? 'Adding…' : 'Add item'}
          </button>
        </div>
      )}

      {/* The dashboard's own rows are the first 50: said, so nobody takes them for the whole catalog. */}
      {list.isError && (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900" data-testid="catalog-unread">
          <span>We couldn’t load your whole catalog{initialCatalog.length ? ', so some items may be missing here' : ''}.</span>
          <button type="button" onClick={() => void list.refetch()} className="font-semibold underline">Try again</button>
        </div>
      )}
      {ordering ? (
        <ItemOrder businessId={businessId} items={items} categories={categories} onClose={() => setOrdering(false)}
          onSaved={async () => { await list.refetch(); onUpdate(); setOrdering(false); }} />
      ) : (
        <ItemList businessId={businessId} items={items} categories={categories} canEdit={canEdit} canManage={canManage}
          archived={{ shown: showArchived, items: (archived.data || []) as ItemRow[], loading: archived.isLoading, failed: archived.isError, show: setShowArchived, retry: () => void archived.refetch() }}
          onChanged={readAgain} onDuplicate={duplicate} onBatch={importOn ? (item) => setBatchOf({ item }) : null} pageHref={pageHref} ordering={commerce?.ordering_enabled === true}
          stock={commerce && (canStock || canEdit) ? { saving: stock.saving, toggle: (item, inStock) => void stock.toggle(item, inStock) } : null}
          booking={bookable ? { offered: (item) => BOOKABLE.has(item.kind), open: (item) => setBookingFor({ id: item.id, name: item.name }) } : null} />
      )}
      {batchOf && <OfferBatch businessId={businessId} items={items} start={batchOf.item} firstKind={firstKind} pageHref={pageHref} ordering={commerce?.ordering_enabled === true}
        onChanged={readAgain} onClose={() => setBatchOf(null)} />}
      {choosing && <OrderableDrawer businessId={businessId} onClose={() => setChoosing(false)} onSettings={(next) => onCommerce?.(next)} />}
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
